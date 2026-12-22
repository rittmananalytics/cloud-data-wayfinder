"""Transform: a script of steps compiled to BigQuery SQL.

A script is an ordered list of steps. Each step reads the output of the step
before it and either changes an attribute in place, adds a new attribute,
removes an attribute or removes records. ``compile_script`` turns the script
into one SELECT with a CTE per step, so the same SQL can be previewed on the
sample, committed to the sample, or written to a Dataform SQLX file and run
against the full source table.

Column types are tracked here rather than read back from BigQuery, so the
SQL builders stay pure and testable. Custom expressions must say what type
they return.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any

from . import partitions
from . import profiling as prof
from .explore import ExploreError, Refinement, literal, where_sql


class TransformError(ValueError):
    def __init__(self, message: str, step: int | None = None) -> None:
        super().__init__(message)
        self.step = step


# Output types a step may produce.
TYPES = ("STRING", "INT64", "FLOAT64", "NUMERIC", "BOOL", "DATE", "DATETIME", "TIMESTAMP", "TIME",
         "GEOGRAPHY")
DATE_GRAINS = ("HOUR", "DAY", "WEEK", "MONTH", "QUARTER", "YEAR")
DATE_PARTS = ("YEAR", "QUARTER", "MONTH", "WEEK", "DAY", "DAYOFWEEK", "DAYOFYEAR", "HOUR",
              "MONTH_NAME", "DAY_NAME")
NAME_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]{0,127}$")
TRUE_WORDS = ("true", "t", "yes", "y", "1")
FALSE_WORDS = ("false", "f", "no", "n", "0")

KINDS = ("convert", "trim", "case", "replace", "split", "group", "bin", "date_trunc", "date_part",
         "fill_null", "round", "custom", "rename", "delete_attribute", "filter",
         "flatten", "unnest", "dedupe", "aggregate", "validate", "predict", "extract", "join",
         "enrich")
# Steps that change the shape of the data (records or attributes), not one value.
SHAPE_KINDS = ("flatten", "unnest", "dedupe", "aggregate", "validate", "predict", "extract", "join",
               "enrich")
JOIN_TYPES = {"left": "LEFT JOIN", "inner": "INNER JOIN", "full": "FULL OUTER JOIN"}
MAX_JOIN_KEYS = 4
# Steps that call a model in BigQuery; their output on the sample is saved to a table.
AI_KINDS = ("predict", "extract")


def uses_model(step: "Step") -> bool:
    """Steps that call a model: Predict, Extract, and Enrich other than key terms."""
    return step.kind in AI_KINDS or (step.kind == "enrich" and step.params.get("method") != "keywords")
# Steps that remove or add records; their effect is a record count.
RECORD_KINDS = ("filter", "validate", "dedupe", "aggregate", "unnest", "join")
AGG_FUNCTIONS = ("count", "count_distinct", "sum", "avg", "min", "max")
PATH_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*$")
# Types that can be compared directly in PARTITION BY and GROUP BY.
KEY_TYPES = {"STRING", "INT64", "INTEGER", "BOOL", "BOOLEAN", "DATE", "DATETIME", "TIMESTAMP", "TIME",
             "NUMERIC", "BIGNUMERIC", "BYTES"}
# Types AI.PREDICT accepts for features and labels.
PREDICT_TYPES = {"STRING", "BOOL", "BOOLEAN", "INT64", "INTEGER", "FLOAT64", "FLOAT", "NUMERIC", "BIGNUMERIC"}


@dataclass
class Step:
    kind: str
    attribute: str = ""
    params: dict[str, Any] = field(default_factory=dict)
    # Name of a new attribute to write to. Empty means change the attribute in place.
    new_attribute: str = ""
    # Only change values in records that match these refinements (custom steps)
    # or the records to keep or delete (filter steps).
    condition: list[Refinement] = field(default_factory=list)

    @classmethod
    def from_dict(cls, d: dict[str, Any]) -> "Step":
        cond = [r if isinstance(r, Refinement) else Refinement(**r) for r in d.get("condition") or []]
        return cls(kind=d["kind"], attribute=d.get("attribute") or "",
                   params=dict(d.get("params") or {}), new_attribute=d.get("new_attribute") or "",
                   condition=cond)


@dataclass
class Compiled:
    sql: str
    columns: list[prof.Column]
    # One CTE name per step; ctes[0] is the source.
    ctes: list[str]
    labels: list[str]
    # Condition SQL of each validation step, by step index.
    conditions: dict[int, str] = field(default_factory=dict)


def _q(name: str) -> str:
    return prof.quote(name)


def _string_literal(value: Any) -> str:
    return literal(str(value))


def _number(value: Any, what: str, step: int) -> float:
    try:
        n = float(value)
    except (TypeError, ValueError):
        raise TransformError(f"{what} must be a number", step) from None
    if n != n or n in (float("inf"), float("-inf")):
        raise TransformError(f"{what} must be a finite number", step)
    return n


def _num_literal(n: float) -> str:
    return str(int(n)) if n == int(n) and abs(n) < 1e15 else repr(n)


def _check_expression(expr: str, step: int) -> str:
    expr = (expr or "").strip()
    if not expr:
        raise TransformError("The expression is empty", step)
    # One expression only. A semicolon outside a string would end the statement.
    stripped = re.sub(r"'(?:\\.|[^'\\])*'|\"(?:\\.|[^\"\\])*\"", "''", expr)
    if ";" in stripped:
        raise TransformError("Write one expression, without semicolons", step)
    if "${" in expr:
        raise TransformError("'${' is not allowed because Dataform reads it as code", step)
    if "--" in stripped or "#" in stripped:
        raise TransformError("Comments are not allowed in expressions", step)
    return expr


def describe(step: Step) -> str:
    """Short label for the list of steps and for SQLX comments."""
    p = step.params
    a = step.attribute
    target = f" as {step.new_attribute}" if step.new_attribute else ""
    k = step.kind
    if k == "convert":
        return f"Convert {a} to {p.get('to')}{target}"
    if k == "trim":
        return f"Trim {a}{target}"
    if k == "case":
        return f"{str(p.get('mode', 'upper')).title()} case {a}{target}"
    if k == "replace":
        return f"Replace '{p.get('find', '')}' in {a}{target}"
    if k == "split":
        return f"Split {a} on '{p.get('delimiter', ',')}', part {p.get('part', 1)}{target}"
    if k == "group":
        names = [g.get("name", "") for g in p.get("groups") or []]
        return f"Group {a}: {', '.join(names[:3])}{'…' if len(names) > 3 else ''}{target}"
    if k == "bin":
        if p.get("method", "width") == "width":
            return f"Group {a} into bands of {p.get('width')}{target}"
        edges = ", ".join(str(e) for e in p.get("edges") or [])
        return f"Group {a} into bands at {edges}{target}"
    if k == "date_trunc":
        return f"Move {a} to the start of the {str(p.get('grain', '')).lower()}{target}"
    if k == "date_part":
        return f"Extract {str(p.get('part', '')).lower().replace('_', ' ')} from {a}{target}"
    if k == "fill_null":
        return f"Fill empty {a} with {p.get('value')}{target}"
    if k == "round":
        return f"Round {a} to {p.get('digits', 0)} places{target}"
    if k == "custom":
        return f"Add {step.new_attribute}" if step.new_attribute else f"Change {a}"
    if k == "rename":
        return f"Rename {a} to {step.new_attribute}"
    if k == "delete_attribute":
        return f"Delete column {a}"
    if k == "flatten":
        n = len(p.get("fields") or [])
        return f"Flatten {a} into {n} column{'' if n == 1 else 's'}"
    if k == "unnest":
        if p.get("delimiter"):
            return f"Split {a} on '{p.get('delimiter')}' into rows"
        return f"Make a row for each item in {a}"
    if k == "dedupe":
        keys = p.get("keys") or []
        on = ", ".join(keys[:3]) + ("…" if len(keys) > 3 else "") if keys else "all columns"
        keep = {"first": f", keep first by {p.get('order_by')}", "last": f", keep last by {p.get('order_by')}"}
        return f"Remove duplicates on {on}{keep.get(str(p.get('keep')), '')}"
    if k == "aggregate":
        by = ", ".join(p.get("group_by") or [])
        names = ", ".join(m.get("name", "") for m in p.get("measures") or [])
        return f"Group by {by}: {names}" if by else f"Summarise all rows: {names}"
    if k == "validate":
        return f"Check: {str(p.get('rule') or 'rule').strip()[:80]}"
    if k == "predict":
        target = step.new_attribute or f"predicted_{p.get('label')}"
        if p.get("mode") == "fill":
            return f"Predict empty {p.get('label')}"
        return f"Predict {p.get('label')} as {target}"
    if k == "join":
        keys = ", ".join(str(x.get("left")) for x in p.get("keys") or [])
        how = {"inner": "matching rows only", "full": "all rows from both"}.get(str(p.get("how")), "")
        return f"Join {p.get('name') or str(p.get('dataset', '')).split('.')[-1]} on {keys}" + (f" ({how})" if how else "")
    if k == "enrich":
        label = {"keywords": "key terms", "language": "language", "sentiment": "sentiment",
                 "places": "places"}.get(str(p.get("method")), "values")
        return f"Enrich {p.get('source')}: {label}"
    if k == "extract":
        what = str(p.get("what") or "").strip()[:80]
        if p.get("mode") == "fill":
            return f"Extract {what} from {p.get('source')} into empty {p.get('target')}"
        return f"Extract {what} from {p.get('source')} as {step.new_attribute}"
    if k == "filter":
        verb = "Keep" if p.get("mode") == "keep" else "Remove"
        if not step.condition:
            return f"{verb} rows where {str(p.get('expression') or '').strip()[:80]}"
        names = ", ".join(sorted({r.attribute for r in step.condition}))
        return f"{verb} rows matching filters on {names}"
    return k


def step_expression(step: Step, columns: dict[str, prof.Column], index: int) -> tuple[str, str]:
    """SQL expression and output type for a step that writes a value."""
    p = step.params
    col = columns.get(step.attribute)
    if col is None and step.kind != "custom":
        raise TransformError(f"Unknown column: {step.attribute}", index)
    if col is not None and col.repeated and step.kind != "custom":
        raise TransformError(f"{col.name} is a list; use a custom transform", index)
    c = _q(step.attribute) if col else ""
    k = step.kind

    def need_string() -> None:
        if not col or col.bq_type != "STRING":
            raise TransformError(f"{step.attribute} must be text for this step", index)

    def need(kind_ok: bool, what: str) -> None:
        if not kind_ok:
            raise TransformError(f"{step.attribute} must be {what} for this step", index)

    if k == "convert":
        to = str(p.get("to", "")).upper()
        if to not in TYPES or to == "GEOGRAPHY":
            raise TransformError(f"Cannot convert to {to or 'that type'}", index)
        assert col
        fmt = str(p.get("format") or "")
        if col.bq_type == "STRING":
            if to == "BOOL":
                t = ", ".join(_string_literal(w) for w in TRUE_WORDS)
                f = ", ".join(_string_literal(w) for w in FALSE_WORDS)
                return (f"CASE WHEN LOWER(TRIM({c})) IN ({t}) THEN TRUE "
                        f"WHEN LOWER(TRIM({c})) IN ({f}) THEN FALSE END"), to
            if fmt and to in ("DATE", "DATETIME", "TIMESTAMP", "TIME"):
                return f"SAFE.PARSE_{to}({_string_literal(fmt)}, TRIM({c}))", to
            if to in ("INT64", "FLOAT64", "NUMERIC"):
                # Allow thousands separators and currency symbols.
                cleaned = f"REGEXP_REPLACE(TRIM({c}), r'[,£$€[:space:]]', '')"
                return f"SAFE_CAST({cleaned} AS {to})", to
            return f"SAFE_CAST(TRIM({c}) AS {to})", to
        if to == "STRING" and fmt and col.bq_type in ("DATE", "DATETIME", "TIMESTAMP", "TIME"):
            return f"FORMAT_{col.bq_type}({_string_literal(fmt)}, {c})", to
        return f"SAFE_CAST({c} AS {to})", to

    if k == "trim":
        need_string()
        if p.get("collapse", True):
            return f"NULLIF(REGEXP_REPLACE(TRIM({c}), r'[[:space:]]+', ' '), '')", "STRING"
        return f"NULLIF(TRIM({c}), '')", "STRING"

    if k == "case":
        need_string()
        fn = {"upper": "UPPER", "lower": "LOWER", "title": "INITCAP"}.get(str(p.get("mode")))
        if not fn:
            raise TransformError("Case must be upper, lower or title", index)
        return f"{fn}({c})", "STRING"

    if k == "replace":
        need_string()
        find = str(p.get("find") or "")
        if not find:
            raise TransformError("Enter the text to find", index)
        repl = _string_literal(p.get("replace") or "")
        if p.get("regex"):
            return f"REGEXP_REPLACE({c}, {_string_literal(find)}, {repl})", "STRING"
        return f"REPLACE({c}, {_string_literal(find)}, {repl})", "STRING"

    if k == "split":
        need_string()
        delim = str(p.get("delimiter") or ",")
        part = int(_number(p.get("part", 1), "Part", index))
        if part == 0:
            raise TransformError("Part counts from 1, or -1 for the last part", index)
        parts = f"SPLIT({c}, {_string_literal(delim)})"
        if part < 0:
            parts = f"ARRAY_REVERSE({parts})"
        return f"NULLIF(TRIM({parts}[SAFE_OFFSET({abs(part) - 1})]), '')", "STRING"

    if k == "group":
        assert col
        groups = p.get("groups") or []
        if not groups:
            raise TransformError("Add at least one group", index)
        src = c if col.bq_type == "STRING" else f"CAST({c} AS STRING)"
        whens = []
        seen: set[str] = set()
        for g in groups:
            name = str(g.get("name") or "").strip()
            values = [str(v) for v in g.get("values") or []]
            if not name or not values:
                raise TransformError("Each group needs a name and at least one value", index)
            dup = seen.intersection(values)
            if dup:
                raise TransformError(f"{sorted(dup)[0]} is in more than one group", index)
            seen.update(values)
            vals = ", ".join(_string_literal(v) for v in values)
            whens.append(f"WHEN {src} IN ({vals}) THEN {_string_literal(name)}")
        other = p.get("other", "pass")
        if other == "other":
            tail = _string_literal(p.get("other_label") or "Other")
            fallback = f"ELSE {tail} "
            # Missing values stay missing.
            whens.insert(0, f"WHEN {src} IS NULL THEN NULL")
        elif other == "null":
            fallback = ""
        else:
            fallback = f"ELSE {src} "
        return f"CASE {' '.join(whens)} {fallback}END", "STRING"

    if k == "bin":
        assert col
        need(col.is_numeric, "a number")
        method = p.get("method", "width")
        if method == "width":
            width = _number(p.get("width"), "Bin width", index)
            if width <= 0:
                raise TransformError("Bin width must be above 0", index)
            start = _number(p.get("start", 0), "Start", index)
            w, s = _num_literal(width), _num_literal(start)
            return f"{s} + FLOOR(({c} - {s}) / {w}) * {w}", "FLOAT64"
        edges = sorted({_number(e, "Bin edge", index) for e in p.get("edges") or []})
        if not edges:
            raise TransformError("Add at least one bin edge", index)
        labels = p.get("labels") or []
        if labels and len(labels) != len(edges) + 1:
            raise TransformError(f"Give {len(edges) + 1} labels for {len(edges)} edges", index)
        fmt = [_num_literal(e) for e in edges]
        auto = [f"Under {fmt[0]}"] + [f"{a} to {b}" for a, b in zip(fmt, fmt[1:])] + [f"{fmt[-1]} and over"]
        names = [str(x) for x in labels] if labels else auto
        whens = [f"WHEN {c} IS NULL THEN NULL"]
        for e, name in zip(fmt, names):
            whens.append(f"WHEN {c} < {e} THEN {_string_literal(name)}")
        return f"CASE {' '.join(whens)} ELSE {_string_literal(names[-1])} END", "STRING"

    if k == "date_trunc":
        assert col
        need(col.is_date, "a date or time")
        grain = str(p.get("grain", "")).upper()
        if grain not in DATE_GRAINS:
            raise TransformError("Pick a grain: hour, day, week, month, quarter or year", index)
        if col.bq_type == "DATE" and grain == "HOUR":
            raise TransformError("A date has no hours", index)
        fn = {"DATE": "DATE_TRUNC", "DATETIME": "DATETIME_TRUNC", "TIMESTAMP": "TIMESTAMP_TRUNC"}[col.bq_type]
        g = "WEEK(MONDAY)" if grain == "WEEK" else grain
        return f"{fn}({c}, {g})", col.bq_type

    if k == "date_part":
        assert col
        need(col.is_date, "a date or time")
        part = str(p.get("part", "")).upper()
        if part not in DATE_PARTS:
            raise TransformError("Unknown date part", index)
        if part in ("MONTH_NAME", "DAY_NAME"):
            fmt = "%B" if part == "MONTH_NAME" else "%A"
            return f"FORMAT_{col.bq_type}('{fmt}', {c})", "STRING"
        if part == "HOUR" and col.bq_type == "DATE":
            raise TransformError("A date has no hours", index)
        p_sql = "ISOWEEK" if part == "WEEK" else part
        return f"EXTRACT({p_sql} FROM {c})", "INT64"

    if k == "fill_null":
        assert col
        value = p.get("value")
        if value is None or value == "":
            raise TransformError("Enter a value to fill with", index)
        if col.is_numeric:
            lit = _num_literal(_number(value, "Fill value", index))
            return f"COALESCE({c}, {lit})", col.bq_type
        if col.bq_type == "STRING":
            return f"COALESCE({c}, {_string_literal(value)})", "STRING"
        return f"COALESCE({c}, SAFE_CAST({_string_literal(value)} AS {col.bq_type}))", col.bq_type

    if k == "round":
        assert col
        need(col.is_numeric, "a number")
        digits = int(_number(p.get("digits", 0), "Digits", index))
        return f"ROUND({c}, {digits})", "FLOAT64" if col.bq_type != "NUMERIC" else "NUMERIC"

    if k == "custom":
        expr = _check_expression(str(p.get("expression") or ""), index)
        to = str(p.get("type") or "STRING").upper()
        if to not in TYPES:
            raise TransformError(f"Unknown data type: {to}", index)
        # GEOGRAPHY cannot be cast to; trust the expression's own type.
        out = f"({expr})" if to == "GEOGRAPHY" else f"SAFE_CAST(({expr}) AS {to})"
        if step.condition:
            cond = where_sql(step.condition, columns)
            if step.new_attribute and step.new_attribute not in columns:
                otherwise = "NULL"
            else:
                otherwise = _q(step.new_attribute or step.attribute)
                if to != "GEOGRAPHY":
                    otherwise = f"SAFE_CAST({otherwise} AS {to})"
            out = f"IF(COALESCE({cond}, FALSE), {out}, {otherwise})"
        return out, to

    raise TransformError(f"Unknown transform: {k}", index)


def _path_sql(attribute: str, path: str) -> str:
    return ".".join([_q(attribute)] + [_q(part) for part in path.split(".")])


def _key_sql(col: prof.Column) -> str:
    """A column as a PARTITION BY key. Other types are compared as JSON text."""
    if not col.repeated and col.bq_type in KEY_TYPES:
        return _q(col.name)
    return f"TO_JSON_STRING({_q(col.name)})"


def _condition(step: Step, by_name: dict[str, prof.Column], i: int) -> str:
    if step.condition:
        try:
            return where_sql(step.condition, by_name)
        except ExploreError as exc:
            raise TransformError(str(exc), i) from exc
    return _check_expression(str(step.params.get("expression") or ""), i)


def shape_step(step: Step, cols: list[prof.Column], prev: str,
               i: int) -> tuple[str, list[prof.Column]]:
    """SELECT body and output columns for a step that changes the shape of the data."""
    p = step.params
    k = step.kind
    by_name = {c.name: c for c in cols}
    col = by_name.get(step.attribute)

    if k == "flatten":
        if col is None:
            raise TransformError(f"Unknown column: {step.attribute}", i)
        record = col.bq_type in ("RECORD", "STRUCT") and not col.repeated
        if not record and col.bq_type not in ("JSON", "STRING"):
            raise TransformError(f"{col.name} must be a record, JSON or text to flatten", i)
        fields = p.get("fields") or []
        if not fields:
            raise TransformError("Choose at least one field", i)
        keep = bool(p.get("keep"))
        taken = {c.lower() for c in by_name} - ({col.name.lower()} if not keep else set())
        out, new_cols = [], []
        for f in fields:
            path, name = str(f.get("path") or ""), str(f.get("name") or "")
            ftype = str(f.get("type") or "STRING").upper()
            if not PATH_RE.match(path):
                raise TransformError(f"Field paths use names separated by dots: {path or '(empty)'}", i)
            if not NAME_RE.match(name):
                raise TransformError(f"{name or '(empty)'} is not a valid column name", i)
            if name.lower() in taken:
                raise TransformError(f"There is already a column called {name}", i)
            taken.add(name.lower())
            mode = "REPEATED" if f.get("repeated") else "NULLABLE"
            if record:
                expr = _path_sql(col.name, path)
                if ftype == "STRING" and mode != "REPEATED":
                    # Steps saved before field types came from the schema may call a number
                    # text. The cast keeps the values in line with the attribute's type.
                    expr = f"SAFE_CAST({expr} AS STRING)"
            else:
                json_path = _string_literal("$." + path)
                if f.get("nested"):
                    expr, ftype = f"JSON_QUERY({_q(col.name)}, {json_path})", "STRING"
                else:
                    if ftype not in TYPES or ftype == "GEOGRAPHY":
                        raise TransformError(f"Cannot read a JSON value as {ftype}", i)
                    expr = f"JSON_VALUE({_q(col.name)}, {json_path})"
                    if ftype != "STRING":
                        expr = f"SAFE_CAST({expr} AS {ftype})"
                mode = "NULLABLE"
            out.append(f"{expr} AS {_q(name)}")
            new_cols.append(prof.Column(name, ftype, mode))
        if keep:
            body = f"SELECT *, {', '.join(out)} FROM {prev}"
            return body, cols + new_cols
        body = f"SELECT * EXCEPT ({_q(col.name)}), {', '.join(out)} FROM {prev}"
        return body, [c for c in cols if c.name != col.name] + new_cols

    if k == "unnest":
        if col is None:
            raise TransformError(f"Unknown column: {step.attribute}", i)
        delimiter = str(p.get("delimiter") or "")
        if col.repeated:
            items, out_type = f"t.{_q(col.name)}", col.bq_type
        elif col.bq_type == "STRING" and delimiter:
            items, out_type = f"SPLIT(t.{_q(col.name)}, {_string_literal(delimiter)})", "STRING"
        else:
            raise TransformError(f"{col.name} must be a list, or text with a delimiter", i)
        sel = [f"t.* EXCEPT ({_q(col.name)})", f"item AS {_q(col.name)}"]
        new_cols = [c for c in cols if c.name != col.name] + [prof.Column(col.name, out_type)]
        if p.get("position"):
            pos_name = f"{col.name}_position"
            if pos_name.lower() in {c.lower() for c in by_name}:
                raise TransformError(f"There is already a column called {pos_name}", i)
            sel.append(f"pos + 1 AS {_q(pos_name)}")
            new_cols.append(prof.Column(pos_name, "INT64"))
        body = (f"SELECT {', '.join(sel)} FROM {prev} AS t "
                f"LEFT JOIN UNNEST({items}) AS item WITH OFFSET AS pos")
        return body, new_cols

    if k == "dedupe":
        keys = p.get("keys") or []
        for key in keys:
            if key not in by_name:
                raise TransformError(f"Unknown column: {key}", i)
        key_cols = [by_name[key] for key in keys] if keys else cols
        partition = ", ".join(_key_sql(c) for c in key_cols)
        keep = str(p.get("keep") or "any")
        order = ""
        if keep in ("first", "last"):
            ob = str(p.get("order_by") or "")
            if ob not in by_name:
                raise TransformError("Choose the column that orders the rows", i)
            if by_name[ob].repeated or by_name[ob].bq_type not in KEY_TYPES | {"FLOAT64", "FLOAT"}:
                raise TransformError(f"Records cannot be ordered by {ob}", i)
            order = f" ORDER BY {_q(ob)} {'ASC' if keep == 'first' else 'DESC'}"
        elif keep != "any":
            raise TransformError("Keep must be any, first or last", i)
        body = (f"SELECT * FROM {prev} WHERE TRUE\n  "
                f"QUALIFY ROW_NUMBER() OVER (PARTITION BY {partition}{order}) = 1")
        return body, cols

    if k == "aggregate":
        group_by = p.get("group_by") or []
        measures = p.get("measures") or []
        if not measures:
            raise TransformError("Add at least one measure", i)
        sel, out_cols, names = [], [], set()
        for g in group_by:
            c = by_name.get(g)
            if c is None:
                raise TransformError(f"Unknown column: {g}", i)
            if not c.is_groupable:
                raise TransformError(f"Cannot group by {g}", i)
            sel.append(_q(g))
            out_cols.append(c)
            names.add(g.lower())
        for m in measures:
            fn, attr, name = str(m.get("fn") or ""), str(m.get("attribute") or ""), str(m.get("name") or "")
            if fn not in AGG_FUNCTIONS:
                raise TransformError(f"Unknown measure: {fn}", i)
            if not NAME_RE.match(name):
                raise TransformError(f"{name or '(empty)'} is not a valid column name", i)
            if name.lower() in names:
                raise TransformError(f"There is already a column called {name}", i)
            names.add(name.lower())
            if fn == "count" and not attr:
                sel.append(f"COUNT(*) AS {_q(name)}")
                out_cols.append(prof.Column(name, "INT64"))
                continue
            c = by_name.get(attr)
            if c is None:
                raise TransformError(f"Unknown column: {attr}", i)
            if fn in ("sum", "avg") and not c.is_numeric:
                raise TransformError(f"{attr} must be a number to {fn}", i)
            if fn in ("min", "max", "count_distinct") and not c.is_groupable:
                raise TransformError(f"Cannot {fn.replace('_', ' ')} {attr}", i)
            expr = {"count": f"COUNT({_q(attr)})", "count_distinct": f"COUNT(DISTINCT {_q(attr)})",
                    "sum": f"SUM({_q(attr)})", "avg": f"AVG({_q(attr)})",
                    "min": f"MIN({_q(attr)})", "max": f"MAX({_q(attr)})"}[fn]
            if fn in ("count", "count_distinct"):
                t = "INT64"
            elif fn == "sum":
                t = c.bq_type if c.bq_type in ("INT64", "INTEGER", "NUMERIC", "BIGNUMERIC") else "FLOAT64"
            elif fn == "avg":
                t = c.bq_type if c.bq_type in ("NUMERIC", "BIGNUMERIC") else "FLOAT64"
            else:
                t = c.bq_type
            sel.append(f"{expr} AS {_q(name)}")
            out_cols.append(prof.Column(name, t))
        group = f" GROUP BY {', '.join(str(n + 1) for n in range(len(group_by)))}" if group_by else ""
        return f"SELECT {', '.join(sel)} FROM {prev}{group}", out_cols

    if k == "validate":
        if not str(p.get("rule") or "").strip():
            raise TransformError("Name the rule", i)
        cond = _condition(step, by_name, i)
        return f"SELECT * FROM {prev} WHERE COALESCE({cond}, FALSE)", cols

    if k == "predict":
        label = str(p.get("label") or "")
        lc = by_name.get(label)
        if lc is None:
            raise TransformError("Choose the column to predict", i)
        if lc.repeated or lc.bq_type not in PREDICT_TYPES:
            raise TransformError(f"{label} must be text, a number or true/false to predict it", i)
        features = [f for f in (p.get("features") or []) if f != label]
        if not features:
            raise TransformError("Choose at least one column to predict from", i)
        if len(features) > 50:
            raise TransformError("Choose at most 50 columns to predict from", i)
        for f in features:
            fc = by_name.get(f)
            if fc is None:
                raise TransformError(f"Unknown column: {f}", i)
            if fc.repeated or fc.bq_type not in PREDICT_TYPES:
                raise TransformError(f"{f} cannot be used to predict (use text, numbers or true/false)", i)
        classify = lc.bq_type in ("STRING", "BOOL", "BOOLEAN")
        out = f"predicted_{label}"
        drop = [out] + ([f"{out}_probs"] if classify else [])
        if out.lower() in {c.lower() for c in by_name} or (classify and f"{out}_probs".lower() in {c.lower() for c in by_name}):
            raise TransformError(f"There is already a column called {out}", i)
        train = (f"SELECT {', '.join(_q(f) for f in features)}, {_q(label)} FROM {prev} "
                 f"WHERE {_q(label)} IS NOT NULL")
        source = f"AI.PREDICT(\n    ({train}),\n    (SELECT * FROM {prev}),\n    label_col => {_string_literal(label)})"
        except_ = ", ".join(_q(d) for d in drop)
        out_type = lc.bq_type if classify else "FLOAT64"
        if p.get("mode") == "fill":
            fill = f"SAFE_CAST({_q(out)} AS {lc.bq_type})" if lc.bq_type != out_type else _q(out)
            body = (f"SELECT * EXCEPT ({except_}) REPLACE (COALESCE({_q(label)}, {fill}) AS {_q(label)})"
                    f" FROM {source}")
            return body, cols
        target = step.new_attribute or out
        if target.lower() in {c.lower() for c in by_name}:
            raise TransformError(f"There is already a column called {target}", i)
        _check_new_name(target, by_name, i)
        body = f"SELECT * EXCEPT ({except_}), {_q(out)} AS {_q(target)} FROM {source}"
        return body, cols + [prof.Column(target, out_type)]

    if k == "extract":
        source, what = str(p.get("source") or ""), str(p.get("what") or "").strip()
        sc = by_name.get(source)
        if sc is None:
            raise TransformError("Choose the column to extract from", i)
        if sc.repeated or sc.bq_type != "STRING":
            raise TransformError(f"{source} must be text to extract from it", i)
        if not what:
            raise TransformError("Describe what to extract, for example \"customer name\"", i)
        if len(what) > MAX_EXTRACT_WHAT:
            raise TransformError(f"Keep the description under {MAX_EXTRACT_WHAT} characters", i)
        value = extract_expression(source, what)
        if p.get("mode") == "fill":
            target = str(p.get("target") or "")
            tc = by_name.get(target)
            if tc is None:
                raise TransformError("Choose the column to fill", i)
            if tc.repeated or tc.bq_type != "STRING":
                raise TransformError(f"{target} must be text to fill it with extracted values", i)
            if target == source:
                raise TransformError("Fill a different column from the one you extract from", i)
            body = (f"SELECT * REPLACE (IF({_q(target)} IS NULL, {value}, {_q(target)}) AS {_q(target)}) "
                    f"FROM {prev}")
            return body, cols
        name = step.new_attribute or ""
        _check_new_name(name, by_name, i)
        return f"SELECT *, {value} AS {_q(name)} FROM {prev}", cols + [prof.Column(name, "STRING")]

    if k == "join":
        return _join_step(step, cols, by_name, prev, i)

    if k == "enrich":
        return _enrich_step(step, cols, by_name, prev, i)

    raise TransformError(f"Unknown transform: {k}", i)


def _join_step(step: Step, cols: list[prof.Column], by_name: dict[str, prof.Column], prev: str,
               i: int) -> tuple[str, list[prof.Column]]:
    """Add attributes from another data set, matched on one or more key attributes.

    ``params``: dataset (table ID), how (left, inner, full), keys [{left, right}],
    columns (right attributes to add; default all but the keys), prefix for the new
    names, one_match (keep one record of the other data set per key, so the join
    cannot multiply records; default true). ``schema`` ({name: {type, mode}}) is the
    other data set's columns, filled in by the service before compiling, with
    ``partition`` and ``since`` when it is partitioned by time (see partitions.py).
    """
    p = step.params
    right = str(p.get("dataset") or "")
    schema: dict[str, dict[str, str]] = p.get("schema") or {}
    if not right:
        raise TransformError("Choose the data set to join", i)
    if not schema:
        raise TransformError(f"Cannot read the columns of {right}", i)
    how = str(p.get("how") or "left")
    if how not in JOIN_TYPES:
        raise TransformError("Choose how to join: left, inner or full", i)
    keys = [k for k in p.get("keys") or [] if k.get("left") or k.get("right")]
    if not keys:
        raise TransformError("Choose the columns to join on", i)
    if len(keys) > MAX_JOIN_KEYS:
        raise TransformError(f"Join on at most {MAX_JOIN_KEYS} columns", i)
    on = []
    for key in keys:
        left, rname = str(key.get("left") or ""), str(key.get("right") or "")
        lc, rc = by_name.get(left), schema.get(rname)
        if lc is None:
            raise TransformError(f"Unknown column: {left}", i)
        if rc is None:
            raise TransformError(f"{rname or 'The key'} is not a column of {right}", i)
        if not lc.is_groupable or rc.get("mode") == "REPEATED":
            raise TransformError(f"Cannot join on {left}", i)
        a, b = f"l.{_q(left)}", f"r.{_q(rname)}"
        if lc.bq_type != rc.get("type"):
            a, b = f"CAST({a} AS STRING)", f"CAST({b} AS STRING)"
        on.append(f"{a} = {b}")
    right_keys = [str(k.get("right")) for k in keys]
    wanted = p.get("columns")
    if wanted is None:
        wanted = [c for c in schema if c not in right_keys]
    wanted = [str(c) for c in dict.fromkeys(wanted)]
    if not wanted:
        raise TransformError("Choose at least one column to add", i)
    prefix = str(p.get("prefix") or "")
    taken = {c.lower() for c in by_name}
    added: list[prof.Column] = []
    sel = []
    for c in wanted:
        info = schema.get(c)
        if info is None:
            raise TransformError(f"{c} is not a column of {right}", i)
        name = prefix + c
        if not NAME_RE.match(name):
            raise TransformError(f"{name} is not a valid column name", i)
        if name.lower() in taken:
            raise TransformError(f"There is already a column called {name}. Add a prefix for the new columns", i)
        taken.add(name.lower())
        sel.append(f"r.{_q(c)} AS {_q(name)}")
        added.append(prof.Column(name, str(info.get("type") or "STRING"), str(info.get("mode") or "NULLABLE")))
    inner_cols = ", ".join(_q(c) for c in dict.fromkeys(right_keys + wanted))
    source = _q(right)
    if p.get("partition"):
        source = f"({partitions.read_sql(right, partitions.Partition(**p['partition']), str(p.get('since') or ''))})"
    inner = f"SELECT {inner_cols} FROM {source}"
    if p.get("one_match", True):
        part = ", ".join(_q(k) for k in dict.fromkeys(right_keys))
        inner += f" WHERE TRUE QUALIFY ROW_NUMBER() OVER (PARTITION BY {part}) = 1"
    body = (f"SELECT l.*, {', '.join(sel)} FROM {prev} AS l {JOIN_TYPES[how]} ({inner}) AS r "
            f"ON {' AND '.join(on)}")
    return body, cols + added


ENRICH_METHODS = ("keywords", "language", "sentiment", "places")
MAX_KEYWORDS = 20
SENTIMENTS = ("positive", "negative", "neutral", "mixed")
# Common English words left out of key terms.
STOP_WORDS = sorted(set("""
a about above after again against all also am an and any are as at be because been before being
below between both but by can could did do does doing down during each else ever few for from
further get got had has have having he her here hers herself him himself his how i if in into is it
its itself just let like made make many may me might more most much must my myself no nor not now
of off on once one only or other our ours ourselves out over own same say said see she should since
so some still such than that the their theirs them themselves then there these they this those
through to too two under until up upon us use used very was way we well were what when where which
while who whom why will with within without would yet you your yours yourself yourselves
""".split()))


def enrich_outputs(method: str, name: str) -> list[prof.Column]:
    """The attributes an Enrich step adds, named from ``name``."""
    if method == "keywords":
        return [prof.Column(f"{name}_key_terms", "STRING", "REPEATED")]
    if method == "language":
        return [prof.Column(f"{name}_language", "STRING")]
    if method == "sentiment":
        return [prof.Column(f"{name}_sentiment", "STRING"), prof.Column(f"{name}_sentiment_score", "FLOAT64")]
    return [prof.Column(f"{name}_place", "STRING"), prof.Column(f"{name}_country", "STRING"),
            prof.Column(f"{name}_location", "GEOGRAPHY")]


def _enrich_step(step: Step, cols: list[prof.Column], by_name: dict[str, prof.Column], prev: str,
                 i: int) -> tuple[str, list[prof.Column]]:
    """Add attributes found in a text attribute.

    ``params``: method (keywords, language, sentiment, places), source (a text
    attribute), name (start of the new attribute names; default the source),
    top (keywords only: terms per record, default 5).

    Key terms are scored with TF-IDF over the records in plain SQL. The other
    methods call a Gemini model in BigQuery with AI.GENERATE, once per record.
    """
    p = step.params
    method, source = str(p.get("method") or ""), str(p.get("source") or "")
    if method not in ENRICH_METHODS:
        raise TransformError("Choose what to find: key terms, language, sentiment or places", i)
    sc = by_name.get(source)
    if sc is None:
        raise TransformError("Choose the text column to enrich", i)
    if sc.repeated or sc.bq_type != "STRING":
        raise TransformError(f"{source} must be text to enrich it", i)
    name = str(p.get("name") or source)
    out = enrich_outputs(method, name)
    taken = dict(by_name)
    for c in out:
        _check_new_name(c.name, taken, i)
        taken[c.name] = c
    src = _q(source)
    if method == "keywords":
        try:
            top = int(p.get("top") or 5)
        except (TypeError, ValueError):
            top = 0
        if not 1 <= top <= MAX_KEYWORDS:
            raise TransformError(f"Choose between 1 and {MAX_KEYWORDS} key terms per row", i)
        return _keywords_sql(prev, src, top, _q(out[0].name)), cols + out
    prompt = {
        "language": ("Detect the language of the text below. Reply with its name in English, for example "
                     "English, French or Japanese.\n\nText: ", "value STRING"),
        "sentiment": ("Rate the sentiment of the text below. label is positive, negative, neutral or mixed. "
                      "score is from -1 (most negative) to 1 (most positive).\n\nText: ",
                      "label STRING, score FLOAT64"),
        "places": ("Find the main place named in the text below. place is its name as written, country is the "
                   "country's name in English, latitude and longitude are its coordinates in decimal degrees. "
                   "If the text names no place, reply with empty values.\n\nText: ",
                   "place STRING, country STRING, latitude FLOAT64, longitude FLOAT64"),
    }[method]
    call = (f"IF({src} IS NULL, NULL, AI.GENERATE(CONCAT({_string_literal(prompt[0])}, {src}), "
            f"output_schema => {_string_literal(prompt[1])}))")
    if method == "language":
        return (f"SELECT *, NULLIF(TRIM(({call}).value), '') AS {_q(out[0].name)} FROM {prev}"), cols + out
    g = "_wf_enrich"
    if method == "sentiment":
        label = f"LOWER(TRIM({g}.label))"
        sel = (f"IF({label} IN ({', '.join(_string_literal(x) for x in SENTIMENTS)}), {label}, NULL) "
               f"AS {_q(out[0].name)}, GREATEST(-1, LEAST(1, {g}.score)) AS {_q(out[1].name)}")
    else:
        sel = (f"NULLIF(TRIM({g}.place), '') AS {_q(out[0].name)}, NULLIF(TRIM({g}.country), '') AS {_q(out[1].name)}, "
               f"IF({g}.latitude BETWEEN -90 AND 90 AND {g}.longitude BETWEEN -180 AND 180 "
               f"AND NULLIF(TRIM({g}.place), '') IS NOT NULL, ST_GEOGPOINT({g}.longitude, {g}.latitude), NULL) "
               f"AS {_q(out[2].name)}")
    return f"SELECT * EXCEPT ({g}), {sel} FROM (SELECT *, {call} AS {g} FROM {prev})", cols + out


# Words of two or more letters, in any alphabet, with hyphens inside. As a BigQuery string literal.
TERM_PATTERN = r"'\\p{L}[\\p{L}-]*\\p{L}'"


def _keywords_sql(prev: str, src: str, top: int, target: str) -> str:
    """TF-IDF key terms for each text: words frequent in the text and rare in the others.

    Each distinct text is scored once. A term's document frequency counts records,
    so a text repeated in many records counts as many documents.
    """
    stop = ", ".join(_string_literal(w) for w in STOP_WORDS)
    return f"""SELECT l.*, kw.terms AS {target} FROM {prev} AS l LEFT JOIN (
    WITH docs AS (
      SELECT {src} AS doc, COUNT(*) AS n_rec FROM {prev} WHERE {src} IS NOT NULL GROUP BY 1
    ), tokens AS (
      SELECT doc, n_rec, term FROM docs, UNNEST(REGEXP_EXTRACT_ALL(LOWER(doc), {TERM_PATTERN})) AS term
      WHERE LENGTH(term) >= 3 AND term NOT IN ({stop})
    ), tf AS (
      SELECT doc, term, COUNT(*) AS c, ANY_VALUE(n_rec) AS n_rec FROM tokens GROUP BY doc, term
    ), lens AS (
      SELECT doc, SUM(c) AS total FROM tf GROUP BY doc
    ), df AS (
      SELECT term, SUM(n_rec) AS n_df FROM tf GROUP BY term
    ), n AS (
      SELECT SUM(n_rec) AS n_all FROM docs
    ), ranked AS (
      SELECT tf.doc, tf.term,
        ROW_NUMBER() OVER (PARTITION BY tf.doc ORDER BY tf.c / lens.total * LN(n.n_all / df.n_df) DESC, tf.term) AS rn
      FROM tf JOIN lens ON tf.doc = lens.doc JOIN df ON tf.term = df.term CROSS JOIN n
    )
    SELECT doc, ARRAY_AGG(term ORDER BY rn) AS terms FROM ranked WHERE rn <= {top} GROUP BY doc
  ) AS kw ON l.{src} = kw.doc"""


MAX_EXTRACT_WHAT = 300
MAX_EXTRACT_ROWS = 10_000


def extract_expression(source: str, what: str) -> str:
    """BigQuery AI.GENERATE call that pulls a described value out of a text attribute.

    The model is called only for records where the text has a value. An empty
    answer, or a failed call, gives NULL.
    """
    instruction = (f"Extract this from the text below: {what}. Reply with the value only, exactly as "
                   "it appears in the text where possible, with no other words. If the text does not "
                   "contain it, reply with an empty string.\n\nText: ")
    call = (f"AI.GENERATE(CONCAT({_string_literal(instruction)}, {_q(source)}), "
            "output_schema => 'value STRING').value")
    return f"IF({_q(source)} IS NULL, NULL, NULLIF(TRIM({call}), ''))"


def check_extract(rows: int, index: int) -> None:
    """Refuse to call the model for more sample records than the limit."""
    if rows > MAX_EXTRACT_ROWS:
        raise TransformError(
            f"This step calls the model once for each row, and {rows:,} rows in the sample need it. "
            f"The limit is {MAX_EXTRACT_ROWS:,}: filter the rows first, or lower the sample size", index)


MIN_TRAINING_ROWS = 20
MIN_ROWS_PER_VALUE = 3


def check_training(label: str, classify: bool, total: int, labelled: int, distinct: int, index: int) -> None:
    """Refuse a prediction whose training data is too small to give useful results.

    AI.PREDICT learns from the records that have a value for the label. With a few
    labelled records it returns the same value for almost every record, and a
    text label can only be predicted as a value that is already in the data.
    """
    if labelled == 0:
        raise TransformError(f"No rows have a value for {label}, so there is nothing to learn from", index)
    have = f"Only {labelled:,} of {total:,} rows have a value for {label}"
    if labelled < MIN_TRAINING_ROWS:
        raise TransformError(
            f"{have}. Predict learns from rows that have a value, and needs at least {MIN_TRAINING_ROWS}", index)
    if classify and distinct < 2:
        raise TransformError(f"Every row with a value for {label} has the same value, so there is nothing to predict",
                             index)
    if classify and labelled < MIN_ROWS_PER_VALUE * distinct:
        raise TransformError(
            f"{labelled:,} rows have a value for {label}, with {distinct:,} different values. "
            f"Predict can only choose one of the values it has seen, and needs at least "
            f"{MIN_ROWS_PER_VALUE} rows for each value on average", index)


def errors_sql(compiled: "Compiled", steps: list[Step]) -> str | None:
    """Records that fail each validation rule, as JSON text, or None when there are no rules."""
    sources = compiled.sql.rsplit("\n", 1)[0]  # The WITH clause, without the final SELECT.
    parts = []
    for i, step in enumerate(steps):
        if step.kind != "validate":
            continue
        prev = compiled.ctes[i]
        cond = compiled.conditions[i]
        rule = _string_literal(str(step.params.get("rule") or "").strip())
        parts.append(f"SELECT {rule} AS rule, {i + 1} AS step, TO_JSON_STRING(t) AS record "
                     f"FROM {prev} AS t WHERE NOT COALESCE({cond}, FALSE)")
    if not parts:
        return None
    return sources + "\n" + "\nUNION ALL\n".join(parts)


def _check_new_name(name: str, columns: dict[str, prof.Column], index: int,
                    replacing: str = "") -> None:
    if not NAME_RE.match(name):
        raise TransformError("Attribute names use letters, numbers and _, and start with a letter or _",
                             index)
    clash = {n.lower() for n in columns} - {replacing.lower()}
    if name.lower() in clash:
        raise TransformError(f"There is already a column called {name}", index)


def compile_script(source_table: str, source_columns: list[prof.Column],
                   steps: list[Step], refinements: list[Refinement] | None = None,
                   materialized: dict[int, str] | None = None, read: str = "") -> Compiled:
    """Compile a script to one SELECT over ``source_table``.

    ``read`` is the SELECT that reads it, when it is not every column of every row.

    ``refinements`` (on the output attributes) are applied after the last
    step, for previews only.
    """
    cols: list[prof.Column] = [prof.Column(c.name, c.bq_type, c.mode) for c in source_columns]
    ctes = ["s0"]
    parts = [f"s0 AS (\n  {read or f'SELECT * FROM {_q(source_table)}'}\n)"]
    labels = []
    conditions: dict[int, str] = {}
    for i, step in enumerate(steps):
        if step.kind not in KINDS:
            raise TransformError(f"Unknown transform: {step.kind}", i)
        by_name = {c.name: c for c in cols}
        prev, name = ctes[-1], f"s{i + 1}"
        label = re.sub(r"[\r\n]+", " ", describe(step))[:200]
        labels.append(label)
        k = step.kind
        if k in SHAPE_KINDS:
            body, cols = shape_step(step, cols, prev, i)
            if k == "validate":
                conditions[i] = _condition(step, by_name, i)
            if materialized and i in materialized:
                # The output of this step was saved to a table (for example a prediction).
                body = f"SELECT * FROM {_q(materialized[i])}"
        elif k == "delete_attribute":
            if step.attribute not in by_name:
                raise TransformError(f"Unknown column: {step.attribute}", i)
            if len(cols) == 1:
                raise TransformError("Cannot delete the last column", i)
            body = f"SELECT * EXCEPT ({_q(step.attribute)}) FROM {prev}"
            cols = [c for c in cols if c.name != step.attribute]
        elif k == "rename":
            if step.attribute not in by_name:
                raise TransformError(f"Unknown column: {step.attribute}", i)
            _check_new_name(step.new_attribute, by_name, i, replacing=step.attribute)
            select = ", ".join(
                f"{_q(c.name)} AS {_q(step.new_attribute)}" if c.name == step.attribute else _q(c.name)
                for c in cols)
            body = f"SELECT {select} FROM {prev}"
            cols = [prof.Column(step.new_attribute, c.bq_type, c.mode) if c.name == step.attribute else c
                    for c in cols]
        elif k == "filter":
            if step.condition:
                cond = where_sql(step.condition, by_name)
            else:
                cond = _check_expression(str(step.params.get("expression") or ""), i)
            if not cond:
                raise TransformError("Add a condition: filter the data first", i)
            if step.params.get("mode") == "keep":
                body = f"SELECT * FROM {prev} WHERE COALESCE({cond}, FALSE)"
            else:
                body = f"SELECT * FROM {prev} WHERE NOT COALESCE({cond}, FALSE)"
        else:
            if k != "custom" and step.attribute not in by_name:
                raise TransformError(f"Unknown column: {step.attribute}", i)
            if k == "custom" and not step.new_attribute and step.attribute not in by_name:
                raise TransformError("Name the new column", i)
            expr, out_type = step_expression(step, by_name, i)
            target = step.new_attribute
            if target and target in by_name and target != step.attribute and k != "custom":
                raise TransformError(f"There is already a column called {target}", i)
            if target and target not in by_name:
                _check_new_name(target, by_name, i)
                body = f"SELECT *, {expr} AS {_q(target)} FROM {prev}"
                cols = cols + [prof.Column(target, out_type)]
            else:
                dest = target or step.attribute
                body = f"SELECT * REPLACE ({expr} AS {_q(dest)}) FROM {prev}"
                cols = [prof.Column(dest, out_type) if c.name == dest else c for c in cols]
        parts.append(f"-- {i + 1}. {label}\n{name} AS (\n  {body}\n)")
        ctes.append(name)
    final = f"SELECT * FROM {ctes[-1]}"
    if refinements:
        by_name = {c.name: c for c in cols}
        usable = [r for r in refinements if r.attribute in by_name]
        try:
            w = where_sql(usable, by_name)
        except ExploreError as exc:
            raise TransformError(str(exc)) from exc
        if w:
            final += f" WHERE {w}"
    sql = "WITH " + ",\n".join(parts) + "\n" + final
    return Compiled(sql=sql, columns=cols, ctes=ctes, labels=labels, conditions=conditions)


def effect_sql(source_table: str, source_columns: list[prof.Column], steps: list[Step],
               materialized: dict[int, str] | None = None) -> str | None:
    """SQL that measures what the last step did: values changed, added or records removed."""
    if not steps:
        return None
    last = steps[-1]
    before = compile_script(source_table, source_columns, steps[:-1], materialized=materialized)
    after = compile_script(source_table, source_columns, steps, materialized=materialized)
    by_name = {c.name: c for c in before.columns}
    if last.kind in ("filter", "validate", "dedupe"):
        return (f"WITH a AS ({before.sql}), b AS ({after.sql})\n"
                "SELECT (SELECT COUNT(*) FROM a) - (SELECT COUNT(*) FROM b) AS removed")
    if last.kind in ("aggregate", "unnest", "join"):
        return (f"WITH a AS ({before.sql}), b AS ({after.sql})\n"
                "SELECT (SELECT COUNT(*) FROM a) AS records_before, (SELECT COUNT(*) FROM b) AS records_after")
    if last.kind in ("delete_attribute", "rename", "flatten", "predict", "extract", "enrich"):
        return None
    expr, _ = step_expression(last, by_name, len(steps) - 1)
    target = last.new_attribute
    if target and target not in by_name:
        return f"WITH a AS ({before.sql})\nSELECT COUNTIF(({expr}) IS NOT NULL) AS filled FROM a"
    dest = _q(target or last.attribute)
    # Compare as strings so a type change still counts as a change only when the value differs.
    return (f"WITH a AS ({before.sql})\n"
            f"SELECT COUNTIF(CAST(({expr}) AS STRING) IS DISTINCT FROM CAST({dest} AS STRING)) "
            "AS changed FROM a")


def column_stats_sql(sql: str, columns: list[prof.Column]) -> str:
    """Rows, missing values and approximate distinct values per column of a query."""
    sel = ["COUNT(*) AS _rows"]
    for i, c in enumerate(columns):
        q = _q(c.name)
        sel.append(f"COUNTIF({q} IS NULL) AS n{i}")
        if not c.repeated and c.bq_type not in ("GEOGRAPHY", "RECORD", "STRUCT", "JSON"):
            sel.append(f"APPROX_COUNT_DISTINCT({q}) AS d{i}")
    return f"WITH t AS (\n{sql}\n)\nSELECT {', '.join(sel)} FROM t"


def sqlx(compiled: Compiled, schema: str, name: str, description: str, source_table: str,
         errors: str | None = None, errors_table: str = "",
         latest: dict[str, tuple[str, str]] | None = None) -> str:
    """Dataform SQLX for a script run against the full source table.

    ``errors`` is SQL for records that fail validation rules; Dataform writes it
    to ``errors_table`` after the main table. ``latest`` holds variables set before
    it, so each run finds the newest partition for itself: name -> (type, query).
    """
    if "${" in compiled.sql:
        raise TransformError("A step contains '${', which Dataform reads as code")
    desc = (description or f"Created by Wayfinder from {source_table}").replace("\\", "\\\\").replace('"', '\\"')
    header = (
        "config {\n"
        '  type: "table",\n'
        f'  schema: "{schema}",\n'
        f'  name: "{name}",\n'
        f'  description: "{desc}",\n'
        '  tags: ["wayfinder"],\n'
        '  bigquery: { labels: { created_by: "wayfinder" } }\n'
        "}\n\n"
        f"-- Source: {source_table}\n"
        f"-- Steps: {len(compiled.labels)}\n\n"
    )
    out = header
    if latest:
        # A variable, not a subquery in the WHERE: BigQuery then reads only that partition.
        out += "pre_operations {\n" + "".join(
            f"  DECLARE {name} {kind} DEFAULT ({sql});\n" for name, (kind, sql) in latest.items()) + "}\n\n"
    out += compiled.sql + "\n"
    if errors and errors_table:
        if "${" in errors:
            raise TransformError("A step contains '${', which Dataform reads as code")
        out += ("\npost_operations {\n"
                f"  CREATE OR REPLACE TABLE {_q(errors_table)} AS\n{errors}\n"
                "}\n")
    return out
