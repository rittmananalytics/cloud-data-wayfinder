"""Dashboard items as an assistant describes them, turned into what the dashboard page draws.

The chart rules match ``frontend/src/analyze/chartPick.ts``, so an item made here can be edited there.
"""

from __future__ import annotations

import uuid
from typing import Any, Literal

from pydantic import BaseModel, Field

Function = Literal["count", "sum", "avg", "median", "min", "max", "count_distinct"]
Period = Literal["day", "week", "month", "quarter", "year"]
CHARTS = ("column", "bar", "line", "area", "timeline", "scatter", "box", "pie", "map", "table")
QUARTILES = ("min", "q1", "median", "q3", "max")
WORDS = {"count": "Number of rows", "sum": "Total", "avg": "Average", "median": "Median", "min": "Lowest",
         "max": "Highest", "count_distinct": "Different values"}
MAX_WIDE = 3


class ItemError(ValueError):
    pass


class MeasureSpec(BaseModel):
    function: Function = "count"
    column: str = Field("", description="Leave empty with count to count rows. sum, avg and median need a number column")


class GroupSpec(BaseModel):
    column: str
    period: Period | None = Field(None, description="For a date column. Chosen from the range of dates when left out")


class ItemSpec(BaseModel):
    """One item on a dashboard page."""
    type: Literal["chart", "numbers", "table", "pivot", "words", "map"]
    data_set: str = Field(description="Id of a data set on this dashboard")
    title: str = Field("", max_length=200, description="Made from the measure and groups when left out")
    chart: Literal[CHARTS] | None = Field(None, description=(  # type: ignore[valid-type]
        "For a chart. Best fit when left out. column and bar: one or two groups. line and area: first group is a date "
        "or number. timeline: one measure by one date. scatter: two number columns as measures, and optionally one "
        "group for the colour. box: one number, and optionally one group. pie: count or sum by one text column. "
        "map: one group holding countries, US states or UK nations"))
    measures: list[MeasureSpec] = Field([], max_length=8, description="For chart, numbers, pivot and map. Counts rows when left out")
    group_by: list[GroupSpec] = Field([], max_length=2, description="For a chart: the columns to group by")
    columns: list[str] = Field([], description="For a table: columns to show, in order. Every column when left out")
    down: str = Field("", description="For a pivot: the column down the side")
    across: str = Field("", description="For a pivot: the column across the top, or empty")
    column: str = Field("", description="For words: a text column. For map: a column of regions or locations")
    beside_previous: bool = Field(False, description="Put it in the same row as the item before it. Up to 3 items share a row")


def _text(m: dict[str, Any]) -> str:
    if not m["attribute"]:
        return "number of rows"
    if m["agg"] == "count":
        return f"rows with {m['attribute']}"
    word = WORDS[m["agg"]].lower()
    return f"{word} of {m['attribute']}" if m["agg"] == "count_distinct" else f"{word} {m['attribute']}"


def _capital(s: str) -> str:
    return s[:1].upper() + s[1:]


def _measure(m: MeasureSpec, kinds: dict[str, str]) -> dict[str, Any]:
    if not m.column:
        if m.function != "count":
            raise ItemError(f"{m.function} needs a column")
        return {"agg": "count", "attribute": None}
    _known(m.column, kinds)
    if m.function in ("sum", "avg", "median") and kinds[m.column] != "number":
        raise ItemError(f"{m.function} needs a number column, and {m.column} is not one")
    return {"agg": m.function, "attribute": m.column}


def _known(name: str, kinds: dict[str, str]) -> None:
    if name not in kinds:
        raise ItemError(f"There is no column called {name}. The columns are {', '.join(list(kinds)[:60])}")


def _group(name: str, kinds: dict[str, str]) -> None:
    _known(name, kinds)
    if kinds[name] not in ("string", "boolean", "date", "number"):
        raise ItemError(f"{name} cannot be used to group rows")


def _chart(spec: ItemSpec, kinds: dict[str, str]) -> tuple[dict[str, Any], str]:
    measures = [_measure(m, kinds) for m in spec.measures] or [{"agg": "count", "attribute": None}]
    for g in spec.group_by:
        _group(g.column, kinds)
    groups = [{"attribute": g.column, "grain": g.period if kinds[g.column] == "date" else None} for g in spec.group_by]
    names = [g["attribute"] for g in groups]
    first = kinds[names[0]] if names else ""
    ordered = first in ("date", "number")
    numbers = list(dict.fromkeys(m["attribute"] for m in measures if m["attribute"] and kinds[m["attribute"]] == "number"))
    additive = measures[0]["agg"] in ("count", "sum")
    if len({*names, *(m["attribute"] for m in measures if m["attribute"])}) > 4:
        raise ItemError("A chart can use up to 4 columns")
    kind = spec.chart
    if kind is None:
        kind = "line" if first == "date" else "column" if names else "scatter" if len(numbers) > 1 else \
            "box" if numbers and len(measures) == 1 else "table"
    need = {
        "column": "" if names else "Choose a column in group_by",
        "bar": "" if names else "Choose a column in group_by",
        "line": "" if ordered else "The first group must be a date or number column",
        "area": "The first group must be a date or number column" if not ordered else
                "" if len(names) < 2 or additive else "With two groups, an area chart needs count or sum",
        "timeline": "" if first == "date" and len(names) == 1 and len(measures) == 1 else
                    "A timeline takes one measure and one date column",
        "scatter": "Give two number columns as measures" if len(numbers) < 2 else
                   "" if len(names) < 2 else "A scatter takes one group, for the colour",
        "box": "" if len(numbers) == 1 and len(measures) == 1 and len(names) < 2 and first != "number" else
               "A box plot takes one number column, and at most one group that is not a number",
        "pie": "" if len(names) == 1 and not ordered and len(measures) == 1 and additive else
               "A pie takes count or sum, by one text column",
        "map": "" if len(names) == 1 else "A map takes one group: countries, US states or UK nations",
        "table": "",
    }[kind]
    if need:
        raise ItemError(f"{kind}: {need}")
    dims: list[dict[str, Any]] = [{"attribute": g["attribute"], **({"grain": g["grain"]} if g["grain"] else {})} for g in groups]
    query: dict[str, Any] = {"type": "grouped", "dimensions": dims, "measures": measures}
    text = " and ".join(_text(m) for m in measures)
    if kind == "scatter":
        used = [*numbers, *names][:4]
        query = {"type": "scatter", "dimensions": [{"attribute": a} for a in used], "measures": []}
        title = f"{used[1]} against {used[0]}" + (f", by {used[2]}" if len(used) > 2 else "")
    else:
        if kind == "box":
            query["measures"] = [{"agg": q, "attribute": numbers[0]} for q in QUARTILES]
            text = f"spread of {numbers[0]}"
        title = _capital(f"{text} by {' and '.join(names)}" if names else text)
    return {"chart_type": kind, "spec": query, "measures": measures, "groups": groups}, title


def build_item(spec: ItemSpec, kinds: dict[str, str], item_id: str = "") -> dict[str, Any]:
    """The stored form of an item. ``kinds`` maps the data set's columns to their kinds."""
    def one() -> dict[str, Any]:
        if len(spec.measures) > 1:
            raise ItemError(f"A {spec.type} item takes one measure")
        return _measure(spec.measures[0], kinds) if spec.measures else {"agg": "count", "attribute": None}

    kind: str = spec.type
    if spec.type == "chart":
        config, title = _chart(spec, kinds)
    elif spec.type == "numbers":
        kind, title = "summary", "Key numbers"
        config = {"metrics": [_measure(m, kinds) for m in spec.measures] or [{"agg": "count", "attribute": None}]}
    elif spec.type == "table":
        for c in spec.columns:
            _known(c, kinds)
        config, title = {"columns": spec.columns, "page_size": 25}, "Rows"
    elif spec.type == "pivot":
        for c in (spec.down, spec.across):
            if c or c == spec.down:
                _group(c, kinds)
        m = one()
        config = {"rows": spec.down, "columns": spec.across or None, "measure": m}
        title = _capital(f"{_text(m)} by {spec.down}" + (f" and {spec.across}" if spec.across else ""))
    elif spec.type == "words":
        _known(spec.column, kinds)
        if kinds[spec.column] not in ("string", "text"):
            raise ItemError(f"{spec.column} is not a text column")
        kind, config, title = "tagcloud", {"attribute": spec.column, "limit": 40}, f"Common values of {spec.column}"
    else:
        _known(spec.column, kinds)
        m = one()
        config, title = {"attribute": spec.column, "measure": m}, _capital(f"{_text(m)} by {spec.column}")
    return {"id": item_id or uuid.uuid4().hex[:12], "type": kind, "title": spec.title.strip() or title,
            "dataset_id": spec.data_set, "span": 1, "beside": spec.beside_previous, "config": config}


def rows_of(items: list[dict[str, Any]], per_row: int) -> list[list[dict[str, Any]]]:
    """Items in rows, as the page draws them. Pages from before rows are packed by width."""
    rows: list[list[dict[str, Any]]] = []
    old = all(c.get("beside") is None for c in items)
    used = 0
    for c in items:
        span = min(max(int(c.get("span") or 1), 1), per_row)
        join = bool(rows) and (used + span <= per_row if old else bool(c.get("beside")))
        if join:
            rows[-1].append(c)
        else:
            rows.append([c])
        used = used + span if join else span
    return [r[i:i + per_row] for r in rows for i in range(0, len(r), per_row)]


def lay_out(items: list[dict[str, Any]], added: list[dict[str, Any]], per_row: int) -> tuple[list[dict[str, Any]], int]:
    """``items`` with ``added`` at the end, and the page's items per row, raised to fit up to three."""
    rows = rows_of(items, per_row)
    for c in added:
        if c["beside"] and rows and len(rows[-1]) < MAX_WIDE:
            rows[-1].append(c)
        else:
            rows.append([c])
    out = [{**c, "beside": i > 0} for r in rows for i, c in enumerate(r)]
    return out, max([per_row, *(len(r) for r in rows)])


def describe_item(c: dict[str, Any]) -> dict[str, Any]:
    """A stored item in the words of ItemSpec, for the assistant to read."""
    cfg = c.get("config") or {}
    names = {"summary": "numbers", "tagcloud": "words", "container": "tabs"}
    out: dict[str, Any] = {"item_id": c["id"], "type": names.get(c["type"], c["type"]), "title": c.get("title") or ""}
    if c["type"] == "container":
        out["tabs"] = [{"title": t.get("title") or "", "items": [describe_item(x) for x in t.get("components") or []]}
                       for t in cfg.get("tabs") or []]
        return out
    out["data_set"] = c.get("dataset_id")

    def measure(m: Any) -> dict[str, Any]:
        m = m if isinstance(m, dict) else {}
        return {"function": m.get("agg") or "count", "column": m.get("attribute") or ""}

    if c["type"] == "chart":
        spec = cfg.get("spec") or {}
        out["chart"] = cfg.get("chart_type") or "column"
        out["measures"] = [measure(m) for m in cfg.get("measures") or spec.get("measures") or []]
        out["group_by"] = [{"column": g["attribute"], "period": g.get("grain")}
                           for g in cfg.get("groups") or spec.get("dimensions") or []]
    elif c["type"] == "summary":
        out["measures"] = [measure(m) for m in cfg.get("metrics") or [{}]]
    elif c["type"] == "table":
        out["columns"] = cfg.get("columns") or []
    elif c["type"] == "pivot":
        out.update(down=cfg.get("rows") or "", across=cfg.get("columns") or "", measures=[measure(cfg.get("measure"))])
    else:
        out["column"] = cfg.get("attribute") or ""
        if c["type"] == "map":
            out["measures"] = [measure(cfg.get("measure"))]
    return out
