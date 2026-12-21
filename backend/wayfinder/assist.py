"""Language-model features: Ask, suggested transform steps and suggested descriptions.

Each feature sends the model metadata only (names, types, descriptions, tags and the
most common values of each attribute), never whole records. The answer is checked
against the catalog before it is returned: unknown data sets and attributes are
dropped, and transform steps must compile.
"""

from __future__ import annotations

import datetime as dt
import json
import re
from typing import Any

from . import profiling as prof
from .explore import Refinement, column_from_profile
from .llm import Client, LLMError, obj
from .meta import MetaStore
from .transform import KINDS, Step, TransformError, compile_script, describe as describe_step

MAX_DATASETS = 25
TOP_VALUES = 8
MAX_ATTRIBUTES = 80
OPS = ("in", "contains", "range", "null", "not_null")
# Steps the model may propose. Predict and flatten need choices the model cannot see.
ASSIST_KINDS = ("convert", "trim", "case", "replace", "split", "group", "bin", "date_trunc",
                "date_part", "fill_null", "round", "custom", "rename", "delete_attribute",
                "filter", "dedupe", "aggregate", "unnest")
WORD_RE = re.compile(r"[a-z0-9]+")


def _words(text: str) -> set[str]:
    return {w for w in WORD_RE.findall((text or "").lower()) if len(w) > 2}


def _attribute_summary(p: dict[str, Any]) -> dict[str, Any]:
    out: dict[str, Any] = {"name": p["name"], "type": p["bq_type"]}
    top = [t["value"] for t in (p.get("top_values") or [])[:TOP_VALUES] if t.get("value") is not None]
    if p.get("kind") in ("string", "boolean") or p["bq_type"] in ("STRING", "BOOL"):
        if top:
            out["common_values"] = [str(v)[:60] for v in top]
        if p.get("distinct") is not None:
            out["distinct"] = p["distinct"]
    else:
        if p.get("min") is not None:
            out["min"] = str(p["min"])
        if p.get("max") is not None:
            out["max"] = str(p["max"])
    if p.get("semantic_type"):
        out["meaning"] = p["semantic_type"]
    return out


def _dataset_summary(store: MetaStore, ds: dict[str, Any]) -> dict[str, Any]:
    profiles = store.get_profiles(ds["id"])[:MAX_ATTRIBUTES]
    return {
        "id": ds["id"], "name": ds["name"], "description": ds.get("description") or "",
        "tags": ds.get("tags") or [], "records": ds.get("num_rows"),
        "attributes": [_attribute_summary(p) for p in profiles],
    }


# Ask

ASK_SYSTEM = """You help people find data in Wayfinder, a data discovery tool.
You get a question and a list of data sets with their attributes and common values.
Pick the one data set that best answers the question and the refinements (filters)
that narrow it to the records the question is about.

Rules:
- Use only data set ids and attribute names from the list, spelled exactly.
- Refinement ops: "in" (attribute equals one of values), "contains" (text contains one of
  values), "range" (lo <= value < hi; numbers, or ISO dates like 2024-01-31 for dates and
  times; use "" for an open end), "null", "not_null".
- For "in", use values as they appear in common_values when one matches.
- Add no refinement you cannot justify from the question. None is fine.
- If no data set fits, set dataset_id to "" and say why in explanation.
- explanation: one or two plain sentences for the user on what you picked and why.
  Say column, row and filter there, not attribute, record or refinement.
- attributes_to_look_at: up to 5 attribute names in that data set that help answer the question."""

ASK_SCHEMA = obj({
    "dataset_id": {"type": "string"},
    "explanation": {"type": "string"},
    "refinements": {"type": "array", "items": obj({
        "attribute": {"type": "string"},
        "op": {"type": "string", "enum": list(OPS)},
        "values": {"type": "array", "items": {"type": "string"}},
        "lo": {"type": "string"},
        "hi": {"type": "string"},
    })},
    "attributes_to_look_at": {"type": "array", "items": {"type": "string"}},
})


def _candidates(store: MetaStore, question: str,
                datasets: list[dict[str, Any]]) -> list[dict[str, Any]]:
    ready = [d for d in datasets if d.get("status") == "ready"]
    if len(ready) <= MAX_DATASETS:
        return ready
    q = _words(question)

    def score(d: dict[str, Any]) -> int:
        text = " ".join([d["name"], d.get("description") or "", " ".join(d.get("tags") or [])])
        names = " ".join(p["name"].replace("_", " ") for p in store.get_profiles(d["id"]))
        return 3 * len(q & _words(text)) + len(q & _words(names))

    return sorted(ready, key=score, reverse=True)[:MAX_DATASETS]


def _number(col: prof.Column, value: str) -> float | None:
    value = (value or "").strip()
    if not value:
        return None
    try:
        if col.bq_type == "DATE":
            return prof.to_number(col, dt.date.fromisoformat(value[:10]))
        if col.bq_type in ("DATETIME", "TIMESTAMP"):
            return prof.to_number(col, dt.datetime.fromisoformat(value.replace("Z", "+00:00")))
        return float(value)
    except ValueError:
        return None


def check_refinements(raw: list[dict[str, Any]], profiles: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Refinements from a model, keeping only ones that name real attributes and make sense."""
    by_name = {p["name"]: p for p in profiles}
    lower = {p["name"].lower(): p for p in profiles}
    out: list[dict[str, Any]] = []
    for r in raw or []:
        p = by_name.get(str(r.get("attribute"))) or lower.get(str(r.get("attribute", "")).lower())
        op = r.get("op")
        if p is None or op not in OPS:
            continue
        col = column_from_profile(p)
        ref: dict[str, Any] = {"attribute": p["name"], "op": op}
        if op in ("in", "contains"):
            if col.repeated:
                continue
            values = [str(v) for v in r.get("values") or [] if str(v).strip()]
            known = {str(t["value"]).lower(): str(t["value"]) for t in p.get("top_values") or []
                     if t.get("value") is not None}
            values = [known.get(v.lower(), v) for v in values]
            if not values:
                continue
            ref["values"] = values
        elif op == "range":
            if not (col.is_numeric or col.is_date):
                continue
            lo, hi = _number(col, str(r.get("lo") or "")), _number(col, str(r.get("hi") or ""))
            if lo is None and hi is None:
                continue
            ref["lo"], ref["hi"] = lo, hi
        out.append(ref)
    return out


def _label(ref: dict[str, Any], profiles: list[dict[str, Any]]) -> str:
    """Plain words for a refinement, e.g. "ride_date from 2025-06-01"."""
    a, op = ref["attribute"], ref["op"]
    if op == "null":
        return f"{a} is missing"
    if op == "not_null":
        return f"{a} is present"
    if op in ("in", "contains"):
        verb = "is" if op == "in" else "contains"
        return f"{a} {verb} {' or '.join(ref['values'])}"
    p = next(p for p in profiles if p["name"] == a)
    bq = p["bq_type"]

    def show(n: float | None) -> str:
        if n is None:
            return ""
        if bq == "DATE":
            return (dt.date(1970, 1, 1) + dt.timedelta(days=int(n))).isoformat()
        if bq in ("DATETIME", "TIMESTAMP"):
            return dt.datetime.fromtimestamp(n, dt.timezone.utc).strftime("%Y-%m-%d %H:%M")
        return f"{n:g}"

    lo, hi = show(ref.get("lo")), show(ref.get("hi"))
    if lo and hi:
        return f"{a} from {lo} to before {hi}"
    return f"{a} from {lo}" if lo else f"{a} before {hi}"


def ask(client: Client, store: MetaStore, question: str,
        datasets: list[dict[str, Any]]) -> dict[str, Any]:
    question = question.strip()
    if not question:
        raise LLMError("Type a question first.")
    cands = _candidates(store, question, datasets)
    if not cands:
        return {"dataset": None, "refinements": [], "labels": [], "attributes": [],
                "explanation": "There are no profiled data sets to search yet."}
    catalog = [_dataset_summary(store, d) for d in cands]
    prompt = (f"Data sets:\n{json.dumps(catalog, default=str)}\n\n"
              f"Question: {question}")
    out = client.complete_json(ASK_SYSTEM, prompt, ASK_SCHEMA)
    ds = next((d for d in cands if d["id"] == out.get("dataset_id")), None)
    if ds is None:
        return {"dataset": None, "refinements": [], "labels": [], "attributes": [],
                "explanation": str(out.get("explanation") or "No data set fits that question.")}
    profiles = store.get_profiles(ds["id"])
    names = {p["name"] for p in profiles}
    refinements = check_refinements(out.get("refinements") or [], profiles)
    return {
        "dataset": {"id": ds["id"], "name": ds["name"]},
        "refinements": refinements,
        "labels": [_label(r, profiles) for r in refinements],
        "attributes": [a for a in out.get("attributes_to_look_at") or [] if a in names][:5],
        "explanation": str(out.get("explanation") or ""),
    }


# Suggested transform steps

STEP_REFERENCE = """Step kinds and their params (params is a JSON object):
- convert: {"to": "STRING|INT64|FLOAT64|NUMERIC|BOOL|DATE|DATETIME|TIMESTAMP|TIME", "format": optional strptime format when parsing text dates, e.g. "%d/%m/%Y"}
- trim: {} removes leading, trailing and repeated spaces (text)
- case: {"mode": "upper|lower|title"} (text)
- replace: {"find": "text", "replace": "text", "regex": false}
- split: {"delimiter": ",", "part": 1} keeps one part, counted from 1
- group: {"groups": [{"name": "Group label", "values": ["a", "b"]}], "other": "pass|other|null", "other_label": "Other"}
- bin: {"method": "width", "width": 10, "start": 0} or {"method": "edges", "edges": [0, 10, 100], "labels": []} (numbers)
- date_trunc: {"grain": "HOUR|DAY|WEEK|MONTH|QUARTER|YEAR"} (dates and times)
- date_part: {"part": "YEAR|QUARTER|MONTH|WEEK|DAY|DAYOFWEEK|DAYOFYEAR|HOUR|MONTH_NAME|DAY_NAME"}
- fill_null: {"value": "replacement"}
- round: {"digits": 0} (numbers)
- custom: {"expression": "BigQuery SQL expression using attribute names", "type": "STRING|INT64|FLOAT64|NUMERIC|BOOL|DATE|DATETIME|TIMESTAMP"}; set new_attribute to make a new attribute
- rename: {} and new_attribute is the new name
- delete_attribute: {}
- filter: {"mode": "keep|delete", "expression": "BigQuery SQL condition"}; attribute is ""
- dedupe: {"keys": ["attr"], "keep": "any|first|last", "order_by": "attr"}; attribute is ""
- aggregate: {"group_by": ["attr"], "measures": [{"name": "new_name", "fn": "count|count_distinct|sum|avg|min|max", "attribute": "attr or empty for count"}]}; attribute is ""
- unnest: {} for an ARRAY attribute, or {"delimiter": ","} to split text into one record per part

attribute is the attribute the step changes. new_attribute is empty to change it in place,
or a new name (letters, digits and underscores) to write the result to a new attribute."""

TRANSFORM_SYSTEM = f"""You help people clean and reshape data in Wayfinder, a data preparation tool
that runs on BigQuery. You get the data set's attributes (with types and common values),
the steps already in the script, and a request. Propose the fewest steps that do what the
request asks, in order. Use only attribute names that exist at that point in the script
(steps can make new ones). Expressions are single BigQuery SQL expressions, with no
semicolons or comments; quote attribute names with backticks when they need it.
If the request cannot be done with these steps, return no steps and say why in explanation.

{STEP_REFERENCE}

explanation: one or two plain sentences for the user. Each step's reason: a short phrase.
In both, say column and row, not attribute and record."""

TRANSFORM_SCHEMA = obj({
    "explanation": {"type": "string"},
    "steps": {"type": "array", "items": obj({
        "kind": {"type": "string", "enum": list(ASSIST_KINDS)},
        "attribute": {"type": "string"},
        "new_attribute": {"type": "string"},
        "params_json": {"type": "string"},
        "reason": {"type": "string"},
    })},
})


def transform_steps(client: Client, profiles: list[dict[str, Any]], table: str,
                    columns: list[prof.Column], steps: list[Step], request: str) -> dict[str, Any]:
    request = request.strip()
    if not request:
        raise LLMError("Describe the change first.")
    compiled = compile_script(table, columns, steps)
    by_name = {p["name"]: p for p in profiles}
    attrs = []
    for c in compiled.columns[:MAX_ATTRIBUTES]:
        a = _attribute_summary(by_name[c.name]) if c.name in by_name else {"name": c.name}
        a["type"] = c.bq_type + ("[]" if c.repeated else "")
        attrs.append(a)
    existing = [{"kind": s.kind, "attribute": s.attribute, "new_attribute": s.new_attribute,
                 "params": s.params} for s in steps]
    prompt = (f"Attributes now:\n{json.dumps(attrs, default=str)}\n\n"
              f"Steps already in the script:\n{json.dumps(existing, default=str)}\n\n"
              f"Request: {request}")
    out = client.complete_json(TRANSFORM_SYSTEM, prompt, TRANSFORM_SCHEMA)
    proposed: list[dict[str, Any]] = []
    problems: list[str] = []
    accepted: list[Step] = []
    for raw in out.get("steps") or []:
        kind = raw.get("kind")
        if kind not in ASSIST_KINDS or kind not in KINDS:
            problems.append(f"Skipped an unknown step: {kind}")
            continue
        try:
            params = json.loads(raw.get("params_json") or "{}")
            if not isinstance(params, dict):
                raise ValueError
        except ValueError:
            problems.append(f"Skipped a {kind} step with unreadable settings")
            continue
        step = Step(kind=kind, attribute=str(raw.get("attribute") or ""), params=params,
                    new_attribute=str(raw.get("new_attribute") or ""))
        try:
            compile_script(table, columns, steps + accepted + [step])
        except TransformError as exc:
            problems.append(f"Skipped a {kind} step: {exc}")
            continue
        accepted.append(step)
        proposed.append({"kind": step.kind, "attribute": step.attribute, "params": step.params,
                         "new_attribute": step.new_attribute, "condition": [],
                         "label": describe_step(step), "reason": str(raw.get("reason") or "")})
    return {"steps": proposed, "explanation": str(out.get("explanation") or ""),
            "problems": problems}


# Suggested description and tags

DESCRIBE_SYSTEM = """You write catalog entries for Wayfinder, a data discovery tool.
From a data set's name, attributes and common values, write:
- description: one or two plain sentences on what each row is and what the data covers.
  No marketing words. Do not guess at facts the metadata does not show.
- tags: up to 5 short lower-case tags for the subject area (for example "transport", "sales").
- attribute_notes: for up to 10 attributes whose meaning is not obvious from the name, a short
  plain description."""

DESCRIBE_SCHEMA = obj({
    "description": {"type": "string"},
    "tags": {"type": "array", "items": {"type": "string"}},
    "attribute_notes": {"type": "array", "items": obj({
        "attribute": {"type": "string"}, "note": {"type": "string"}})},
})


def describe(client: Client, store: MetaStore, ds: dict[str, Any]) -> dict[str, Any]:
    summary = _dataset_summary(store, ds)
    out = client.complete_json(DESCRIBE_SYSTEM, json.dumps(summary, default=str),
                               DESCRIBE_SCHEMA, effort="low")
    names = {a["name"] for a in summary["attributes"]}
    tags = []
    for t in out.get("tags") or []:
        t = re.sub(r"\s+", " ", str(t).strip().lower())[:40]
        if t and t not in tags:
            tags.append(t)
    return {
        "description": str(out.get("description") or "").strip()[:1000],
        "tags": tags[:5],
        "attribute_notes": [{"attribute": n["attribute"], "note": str(n.get("note") or "")[:300]}
                            for n in out.get("attribute_notes") or [] if n.get("attribute") in names][:10],
    }
