"""Analyze service: refinements, refined profiles, attribute relationships and chart data.

All queries run against a dataset's sample table, made during profiling.
Refinements are filters the user adds by clicking values or ranges. Every
Explore query takes the current refinements and turns them into a WHERE clause.
"""

from __future__ import annotations

import datetime as dt
import json
import math
from collections import OrderedDict
from dataclasses import asdict, dataclass, field, replace
from typing import Any

from .bq import Warehouse
from .meta import MetaStore
from . import profiling as prof

# q1 and q3 are the lower and upper quartiles, used by box plots.
AGGREGATES = ("count", "count_distinct", "sum", "avg", "min", "max", "median", "q1", "q3")
SCATTER_LIMIT = 2000
CHART_LIMIT = 2000
POINT_LIMIT = 2000
TERM_LIMIT = 20
# Full value counts for string attributes with up to this many values, so place names can be mapped.
VALUE_LIMIT = 300
VALUE_ATTRIBUTES = 20
CACHE_SIZE = 64
# Strings with more distinct values than this are left out of relationship sorting, as a target or
# as a compared attribute: their top values cover too little of the data for the score to mean much.
RELATIONSHIP_MAX_DISTINCT = 200
STOPWORDS = {
    "that", "this", "with", "from", "have", "were", "they", "their", "there", "which",
    "would", "about", "been", "into", "than", "then", "them", "these", "what", "when",
    "will", "your", "just", "also", "more", "some", "other", "only", "very", "over",
}
LAT_NAMES = ("lat", "latitude")
LON_NAMES = ("lon", "lng", "long", "longitude")


class ExploreError(ValueError):
    pass


@dataclass
class Refinement:
    attribute: str
    # in: value is one of ``values``; contains: text contains one of ``values``;
    # range: lo <= value < hi (<= hi if inclusive);
    # null / not_null: value is or is not missing;
    # linked: value is a key of the records of ``link_dataset`` that match ``link_refinements``,
    # where ``link_attribute`` is the key in that data set.
    op: str = "in"
    values: list[Any] = field(default_factory=list)
    lo: float | None = None
    hi: float | None = None
    inclusive: bool = False
    link_dataset: str | None = None
    link_attribute: str | None = None
    link_refinements: list["Refinement"] = field(default_factory=list)
    # Set by Explorer.resolve for linked refinements: the cast type and the SELECT of keys.
    subquery: str | None = None
    cast: str = "STRING"


def literal(value: Any) -> str:
    """SQL literal for a refinement value. Only strings, numbers and booleans are allowed."""
    if isinstance(value, bool):
        return "TRUE" if value else "FALSE"
    if isinstance(value, (int, float)):
        if isinstance(value, float) and not math.isfinite(value):
            raise ExploreError("Numbers must be finite")
        return repr(value)
    if isinstance(value, str):
        escaped = value.replace("\\", "\\\\").replace("'", "\\'").replace("\n", "\\n").replace("\r", "\\r")
        return f"'{escaped}'"
    raise ExploreError(f"Unsupported value: {value!r}")


def column_from_profile(p: dict[str, Any]) -> prof.Column:
    t = p["bq_type"]
    if t.endswith("[]"):
        return prof.Column(p["name"], t[:-2], "REPEATED")
    return prof.Column(p["name"], t)


def where_sql(refinements: list[Refinement], columns: dict[str, prof.Column]) -> str:
    """AND of all refinements. Values on the same attribute are ORed by using one ``in`` list."""
    parts = []
    for r in refinements:
        col = columns.get(r.attribute)
        if col is None:
            raise ExploreError(f"Unknown column: {r.attribute}")
        c = prof.quote(col.name)
        if r.op == "null":
            parts.append(f"{c} IS NULL")
        elif r.op == "not_null":
            parts.append(f"{c} IS NOT NULL")
        elif r.op == "in":
            if not r.values:
                continue
            if col.repeated:
                raise ExploreError(f"Cannot filter on list column {col.name}")
            if col.is_numeric:
                vals = ", ".join(literal(float(v)) for v in r.values)
                parts.append(f"CAST({c} AS FLOAT64) IN ({vals})")
            elif col.is_string:
                parts.append(f"{c} IN ({', '.join(literal(str(v)) for v in r.values)})")
            else:
                vals = ", ".join(literal(str(v).lower() if isinstance(v, bool) else str(v))
                                 for v in r.values)
                parts.append(f"CAST({c} AS STRING) IN ({vals})")
        elif r.op == "contains":
            # Records whose text contains any of the words (used by tag clouds).
            words = [str(v).lower() for v in r.values if str(v).strip()]
            if not words:
                continue
            if col.repeated:
                raise ExploreError(f"Cannot filter on list column {col.name}")
            text = f"LOWER(CAST({c} AS STRING))"
            parts.append(" OR ".join(f"STRPOS({text}, {literal(w)}) > 0" for w in words))
        elif r.op == "linked":
            if r.subquery is None:
                raise ExploreError("Linked filters must be resolved first")
            if col.repeated:
                raise ExploreError(f"Cannot link on list column {col.name}")
            parts.append(f"CAST({c} AS {r.cast}) IN ({r.subquery})")
        elif r.op == "range":
            if not (col.is_numeric or col.is_date):
                raise ExploreError(f"Range filters need a number or date: {col.name}")
            expr = prof.to_number_sql(col)
            if r.lo is not None:
                parts.append(f"{expr} >= {literal(float(r.lo))}")
            if r.hi is not None:
                parts.append(f"{expr} {'<=' if r.inclusive else '<'} {literal(float(r.hi))}")
        else:
            raise ExploreError(f"Unknown filter: {r.op}")
    return " AND ".join(f"({p})" for p in parts)


def trail_sql(source: str, parts: list[str]) -> str | None:
    """Counts of the records that pass the first condition, the first two, and so on."""
    if not any(parts):
        return None
    counts = ["COUNT(*) AS _rows"]
    for i in range(len(parts)):
        used = [f"({p})" for p in parts[:i + 1] if p]
        counts.append(f"COUNTIF({' AND '.join(used)}) AS n{i}" if used else f"COUNT(*) AS n{i}")
    return f"SELECT {', '.join(counts)} FROM {source}"


# Relationships between attributes

def bucket_expr(col: prof.Column, profile: dict[str, Any]) -> str | None:
    """Expression that puts each value in one of at most about 21 groups, as a string."""
    if col.repeated or not col.is_groupable:
        return None
    if not (col.is_numeric or col.is_date) and (profile.get("distinct") or 0) > RELATIONSHIP_MAX_DISTINCT:
        return None
    c = prof.quote(col.name)
    if (col.is_numeric or col.is_date) and profile.get("histogram"):
        lo = profile["histogram"][0]["from"]
        hi = profile["histogram"][-1]["to"]
        bounds = prof.bucket_bounds(lo, hi)
        if bounds:
            arr = "[" + ", ".join(repr(float(b)) for b in bounds) + "]"
            return f"IFNULL(CAST(RANGE_BUCKET({prof.to_number_sql(col)}, {arr}) AS STRING), '~null')"
    top = [t["value"] for t in profile.get("top_values") or [] if t["value"] is not None]
    if not top:
        return None
    vals = ", ".join(literal(str(v).lower() if isinstance(v, bool) else str(v)) for v in top)
    s = f"CAST({c} AS STRING)"
    return f"IFNULL(IF({s} IN ({vals}), {s}, '~other'), '~null')"


def relationship_sql(table: str, target: tuple[prof.Column, str],
                     others: list[tuple[prof.Column, str]], where: str = "") -> str:
    tcol, texpr = target
    cond = f" WHERE {where}" if where else ""
    branches = []
    for col, expr in others:
        name = col.name.replace("\\", "\\\\").replace("'", "\\'")
        branches.append(
            f"SELECT '{name}' AS attribute, {texpr} AS t, {expr} AS v, COUNT(*) AS n "
            f"FROM {prof.quote(table)}{cond} GROUP BY t, v"
        )
    return "\nUNION ALL\n".join(branches)


def information_gain(cells: list[tuple[str, str, int]]) -> float:
    """Share of the target's uncertainty that knowing the other attribute removes.

    ``cells`` holds (target group, other group, count). The result is the mutual
    information divided by the target's entropy, from 0 (unrelated) to 1.
    """
    total = sum(n for _, _, n in cells)
    if total <= 0:
        return 0.0
    pt: dict[str, int] = {}
    pv: dict[str, int] = {}
    for t, v, n in cells:
        pt[t] = pt.get(t, 0) + n
        pv[v] = pv.get(v, 0) + n
    ht = -sum((n / total) * math.log(n / total) for n in pt.values() if n)
    if ht <= 0:
        return 0.0
    mi = 0.0
    for t, v, n in cells:
        if n:
            p = n / total
            mi += p * math.log(p / ((pt[t] / total) * (pv[v] / total)))
    return max(0.0, min(1.0, mi / ht))


# Charts

def date_grain(lo: dt.date | None, hi: dt.date | None) -> str:
    if lo is None or hi is None:
        return "MONTH"
    days = (hi - lo).days
    if days <= 62:
        return "DAY"
    if days <= 550:
        return "WEEK"
    if days <= 3650:
        return "MONTH"
    return "YEAR"


def _as_date(value: Any) -> dt.date | None:
    if value is None:
        return None
    if isinstance(value, dt.datetime):
        return value.date()
    if isinstance(value, dt.date):
        return value
    try:
        return dt.date.fromisoformat(str(value)[:10])
    except ValueError:
        return None


@dataclass
class Dimension:
    attribute: str
    grain: str | None = None   # DAY, WEEK, MONTH, QUARTER, YEAR for dates


@dataclass
class Measure:
    agg: str = "count"
    attribute: str | None = None


def dimension_grain(col: prof.Column, dim: Dimension, profiles: dict[str, dict[str, Any]]) -> str:
    grain = (dim.grain or "").upper()
    if grain in ("DAY", "WEEK", "MONTH", "QUARTER", "YEAR"):
        return grain
    p = profiles.get(col.name, {})
    return date_grain(_as_date(p.get("min")), _as_date(p.get("max")))


def numeric_bins(profile: dict[str, Any]) -> tuple[float, float, int] | None:
    """Start, width and count of the bins a number is grouped into on a chart."""
    h = profile.get("histogram")
    if not h:
        return None
    lo, hi = h[0]["from"], h[-1]["to"]
    return lo, ((hi - lo) / len(h) or 1), len(h)


def dimension_info(columns: dict[str, prof.Column], profiles: dict[str, dict[str, Any]],
                   dims: list[Dimension]) -> list[dict[str, Any]]:
    """How each chart dimension groups its values, so a click on a group can become a refinement."""
    out: list[dict[str, Any]] = []
    for d in dims:
        c = columns.get(d.attribute)
        if c is None:
            raise ExploreError(f"Unknown column: {d.attribute}")
        if c.is_date:
            out.append({"attribute": d.attribute, "kind": "date", "bq_type": c.bq_type,
                        "grain": dimension_grain(c, d, profiles)})
        elif c.is_numeric and numeric_bins(profiles.get(c.name, {})):
            lo, step, n = numeric_bins(profiles[c.name])  # type: ignore[misc]
            out.append({"attribute": d.attribute, "kind": "number", "from": lo, "step": step,
                        "to": lo + step * n})
        else:
            out.append({"attribute": d.attribute, "kind": "value"})
    return out


def records_sql(table: str, columns: dict[str, prof.Column], names: list[str], where: str = "",
                sort: str | None = None, descending: bool = False, limit: int = 50, offset: int = 0) -> str:
    """Records for a results table, with the total count of matching records on every row."""
    for n in [*names, *([sort] if sort else [])]:
        if n not in columns:
            raise ExploreError(f"Unknown column: {n}")
    if sort and columns[sort].repeated:
        raise ExploreError(f"Cannot sort by list column {sort}")
    cols = ", ".join(prof.quote(n) for n in names) if names else "*"
    sql = f"SELECT {cols}, COUNT(*) OVER () AS _total FROM {prof.quote(table)}"
    if where:
        sql += f" WHERE {where}"
    if sort:
        sql += f" ORDER BY {prof.quote(sort)} {'DESC' if descending else 'ASC'} NULLS LAST"
    return sql + f" LIMIT {int(limit)} OFFSET {int(offset)}"


def chart_sql(table: str, columns: dict[str, prof.Column], profiles: dict[str, dict[str, Any]],
              dims: list[Dimension], measures: list[Measure], chart_type: str,
              where: str = "") -> tuple[str, list[str]]:
    """SQL for a scratchpad chart, and the output column names in order."""
    def col(name: str) -> prof.Column:
        if name not in columns:
            raise ExploreError(f"Unknown column: {name}")
        if columns[name].repeated:
            raise ExploreError(f"Cannot chart list column {name}")
        return columns[name]

    names: list[str] = []
    if chart_type == "scatter":
        exprs = []
        conds = [where] if where else []
        for i, d in enumerate([*[x.attribute for x in dims], *[m.attribute for m in measures if m.attribute]]):
            c = col(d)
            exprs.append(f"{prof.quote(c.name)} AS a{i}")
            names.append(d)
            if c.is_numeric:
                conds.append(f"{prof.quote(c.name)} IS NOT NULL")
        cond = f" WHERE {' AND '.join(f'({x})' for x in conds)}" if conds else ""
        return (f"SELECT {', '.join(exprs)} FROM {prof.quote(table)}{cond} "
                f"ORDER BY FARM_FINGERPRINT(TO_JSON_STRING(STRUCT({', '.join(exprs)}))) LIMIT {SCATTER_LIMIT}",
                names)

    select, group = [], []
    for i, d in enumerate(dims):
        c = col(d.attribute)
        q = prof.quote(c.name)
        if c.is_date:
            expr = f"DATE_TRUNC(DATE({q}), {dimension_grain(c, d, profiles)})"
        elif c.is_numeric and numeric_bins(profiles.get(c.name, {})):
            lo, step, n = numeric_bins(profiles[c.name])  # type: ignore[misc]
            expr = (f"{lo!r} + {step!r} * LEAST({n - 1}, GREATEST(0, "
                    f"CAST(FLOOR((CAST({q} AS FLOAT64) - {lo!r}) / {step!r}) AS INT64)))")
        elif c.is_groupable:
            expr = f"CAST({q} AS STRING)"
        else:
            raise ExploreError(f"Cannot group by {c.name}")
        select.append(f"{expr} AS d{i}")
        group.append(f"d{i}")
        names.append(d.attribute)
    for i, m in enumerate(measures):
        if m.agg not in AGGREGATES:
            raise ExploreError(f"Unknown aggregate: {m.agg}")
        if m.attribute is None:
            if m.agg != "count":
                raise ExploreError(f"{m.agg} needs a column")
            select.append(f"COUNT(*) AS m{i}")
            names.append("count")
            continue
        c = col(m.attribute)
        q = prof.quote(c.name)
        if m.agg in ("sum", "avg", "median", "q1", "q3") and not c.is_numeric:
            raise ExploreError(f"{m.agg} needs a number: {c.name}")
        expr = {
            "count": f"COUNT({q})",
            "count_distinct": f"COUNT(DISTINCT {q})",
            "sum": f"SUM({q})",
            "avg": f"AVG({q})",
            "min": f"MIN({q})",
            "max": f"MAX({q})",
            "median": f"APPROX_QUANTILES({q}, 2)[OFFSET(1)]",
            "q1": f"APPROX_QUANTILES({q}, 4)[OFFSET(1)]",
            "q3": f"APPROX_QUANTILES({q}, 4)[OFFSET(3)]",
        }[m.agg]
        select.append(f"{expr} AS m{i}")
        names.append(f"{m.agg}({m.attribute})")
    cond = f" WHERE {where}" if where else ""
    sql = f"SELECT {', '.join(select)} FROM {prof.quote(table)}{cond}"
    if group:
        sql += f" GROUP BY {', '.join(group)}"
        first = columns[dims[0].attribute]
        if (first.is_date or first.is_numeric) and len(dims) <= 2:
            sql += f" ORDER BY {', '.join(group)}"
        elif measures:
            sql += " ORDER BY m0 DESC"
    sql += f" LIMIT {CHART_LIMIT}"
    return sql, names


# Text terms and map points

def terms_sql(table: str, cols: list[prof.Column], where: str = "") -> str | None:
    extra = f" AND ({where})" if where else ""
    stop = ", ".join(literal(w) for w in sorted(STOPWORDS))
    branches = []
    for c in cols:
        name = c.name.replace("\\", "\\\\").replace("'", "\\'")
        branches.append(
            f"(SELECT '{name}' AS attribute, w AS term, COUNT(*) AS n FROM {prof.quote(table)}, "
            f"UNNEST(REGEXP_EXTRACT_ALL(LOWER({prof.quote(c.name)}), r\"[a-z][a-z']{{3,}}\")) AS w "
            f"WHERE w NOT IN ({stop}){extra} GROUP BY w ORDER BY n DESC LIMIT {TERM_LIMIT})"
        )
    return "\nUNION ALL\n".join(branches) or None


def values_sql(table: str, cols: list[prof.Column], where: str = "") -> str | None:
    """Value counts for low-cardinality string attributes (used for region maps)."""
    cond = f" WHERE {where}" if where else ""
    branches = []
    for c in cols:
        name = c.name.replace("\\", "\\\\").replace("'", "\\'")
        branches.append(
            f"(SELECT '{name}' AS attribute, {prof.quote(c.name)} AS value, COUNT(*) AS n "
            f"FROM {prof.quote(table)}{cond} GROUP BY value ORDER BY n DESC LIMIT {VALUE_LIMIT})"
        )
    return "\nUNION ALL\n".join(branches) or None


def lat_lon_pairs(names: list[str]) -> list[tuple[str, str]]:
    """Pairs of attributes that look like latitude and longitude, e.g. start_lat and start_lng."""
    lower = {n.lower(): n for n in names}
    pairs = []
    for low, name in lower.items():
        for lat in LAT_NAMES:
            if low == lat or low.endswith("_" + lat):
                prefix = low[: len(low) - len(lat)]
                for lon in LON_NAMES:
                    if prefix + lon in lower:
                        pairs.append((name, lower[prefix + lon]))
                        break
    return pairs


def points_sql(table: str, geo_cols: list[prof.Column], pairs: list[tuple[str, str]],
               where: str = "") -> str | None:
    """Rounded point locations with counts, for map tiles."""
    extra = f" AND ({where})" if where else ""
    branches = []
    for c in geo_cols:
        q = prof.quote(c.name)
        g = q if c.bq_type == "GEOGRAPHY" else f"SAFE.ST_GEOGFROMTEXT({q})"
        name = c.name.replace("'", "\\'")
        branches.append(
            f"(SELECT '{name}' AS attribute, ROUND(ST_X(ST_CENTROID({g})), 2) AS x, "
            f"ROUND(ST_Y(ST_CENTROID({g})), 2) AS y, COUNT(*) AS n FROM {prof.quote(table)} "
            f"WHERE {g} IS NOT NULL{extra} GROUP BY x, y ORDER BY n DESC LIMIT {POINT_LIMIT})"
        )
    for lat, lon in pairs:
        la, lo = prof.quote(lat), prof.quote(lon)
        name = lat.replace("'", "\\'")
        branches.append(
            f"(SELECT '{name}' AS attribute, ROUND(CAST({lo} AS FLOAT64), 2) AS x, "
            f"ROUND(CAST({la} AS FLOAT64), 2) AS y, COUNT(*) AS n FROM {prof.quote(table)} "
            f"WHERE {la} BETWEEN -90 AND 90 AND {lo} BETWEEN -180 AND 180 AND NOT ({la} = 0 AND {lo} = 0)"
            f"{extra} GROUP BY x, y ORDER BY n DESC LIMIT {POINT_LIMIT})"
        )
    return "\nUNION ALL\n".join(branches) or None


class Explorer:
    def __init__(self, store: MetaStore, warehouse: Warehouse) -> None:
        self.store = store
        self.wh = warehouse
        self._cache: OrderedDict[str, Any] = OrderedDict()

    def _context(self, dataset_id: str) -> tuple[dict[str, Any], list[dict[str, Any]], dict[str, prof.Column]]:
        ds = self.store.get_dataset(dataset_id)
        if not ds:
            raise KeyError(dataset_id)
        if ds["status"] != "ready" or not ds.get("sample_table"):
            raise ExploreError("The data set has not finished profiling")
        profiles = self.store.get_profiles(dataset_id)
        columns = {p["name"]: column_from_profile(p) for p in profiles}
        return ds, profiles, columns

    def resolve(self, ds: dict[str, Any], columns: dict[str, prof.Column],
                refinements: list[Refinement]) -> list[Refinement]:
        """Turn linked refinements into subqueries on the linked data set's sample.

        Only one level: refinements on the linked data set that are themselves linked are ignored."""
        out = []
        for r in refinements:
            if r.op != "linked":
                out.append(r)
                continue
            if r.attribute not in columns:
                raise ExploreError(f"Unknown column: {r.attribute}")
            inner = [x for x in r.link_refinements if x.op != "linked"]
            if not inner:
                continue
            if not r.link_dataset or not r.link_attribute:
                raise ExploreError("A linked filter needs a data set and a column")
            try:
                other, _, ocols = self._context(r.link_dataset)
            except KeyError as exc:
                raise ExploreError(f"Unknown linked data set: {r.link_dataset}") from exc
            ocol = ocols.get(r.link_attribute)
            if ocol is None:
                raise ExploreError(f"Unknown column in {other['name']}: {r.link_attribute}")
            if ocol.repeated:
                raise ExploreError(f"Cannot link on list column {ocol.name}")
            if (other.get("location") or "").upper() != (ds.get("location") or "").upper():
                raise ExploreError("Linked data sets must be in the same location")
            cast = "FLOAT64" if columns[r.attribute].is_numeric and ocol.is_numeric else "STRING"
            key = prof.quote(ocol.name)
            where = where_sql(inner, ocols)
            sub = (f"SELECT DISTINCT CAST({key} AS {cast}) FROM {prof.quote(other['sample_table'])} "
                   f"WHERE {key} IS NOT NULL" + (f" AND {where}" if where else ""))
            out.append(replace(r, subquery=sub, cast=cast, link_refinements=[]))
        return out

    def _cached(self, key: list[Any], fn: Any) -> Any:
        k = json.dumps(key, sort_keys=True, default=str)
        if k in self._cache:
            self._cache.move_to_end(k)
            return self._cache[k]
        value = fn()
        self._cache[k] = value
        if len(self._cache) > CACHE_SIZE:
            self._cache.popitem(last=False)
        return value

    def _q(self, ds: dict[str, Any], sql: str) -> list[dict[str, Any]]:
        return self.wh.query(sql, location=ds.get("location") or None)

    def attributes(self, dataset_id: str, refinements: list[Refinement]) -> dict[str, Any]:
        """Attribute profiles for the sample with the refinements applied."""
        ds, profiles, columns = self._context(dataset_id)
        key = ["attributes", dataset_id, ds.get("profiled_at"), [asdict(r) for r in refinements]]
        refinements = self.resolve(ds, columns, refinements)
        return self._cached(key, lambda: self._attributes(ds, profiles, columns, refinements))

    def _attributes(self, ds: dict[str, Any], profiles: list[dict[str, Any]],
                    columns: dict[str, prof.Column], refinements: list[Refinement]) -> dict[str, Any]:
        table = ds["sample_table"]
        where = where_sql(refinements, columns)
        cols = list(columns.values())
        if where:
            stats = self._q(ds, prof.stats_sql(table, cols, where))[0]
            ranges, ranged = {}, []
            for p in profiles:
                if p.get("histogram"):
                    lo, hi = p["histogram"][0]["from"], p["histogram"][-1]["to"]
                    ranges[p["name"]] = (lo, hi)
                    ranged.append((columns[p["name"]], lo, hi))
            histograms: dict[str, list[tuple[int, int]]] = {}
            hsql = prof.histogram_sql(table, ranged, where)
            if hsql:
                for r in self._q(ds, hsql):
                    histograms.setdefault(r["attribute"], []).append((int(r["bucket"]), int(r["n"])))
            refined = [asdict(a) for a in prof.summarise(cols, stats, histograms, ranges)]
            count = int(stats.get("_rows") or 0)
            # Keep the profiled kind, which can be "text" from the full sample.
            for r, base in zip(refined, profiles):
                r["kind"] = base["kind"]
                r["semantic_type"] = base.get("semantic_type")
        else:
            refined = [dict(p) for p in profiles]
            count = int(ds.get("sample_rows") or 0)
        by_name = {a["name"]: a for a in refined}
        text_cols = [columns[a["name"]] for a in refined if a["kind"] == "text"]
        tsql = terms_sql(table, text_cols, where)
        if tsql:
            for r in self._q(ds, tsql):
                by_name[r["attribute"]].setdefault("terms", []).append({"value": r["term"], "count": int(r["n"])})
        value_cols = [columns[a["name"]] for a in refined
                      if a["kind"] == "string" and a.get("distinct") and 2 <= a["distinct"] <= VALUE_LIMIT
                      ][:VALUE_ATTRIBUTES]
        vsql = values_sql(table, value_cols, where)
        if vsql:
            for r in self._q(ds, vsql):
                if r["value"] is not None:
                    by_name[r["attribute"]].setdefault("values", []).append(
                        {"value": r["value"], "count": int(r["n"])})
        geo_cols = [columns[a["name"]] for a in refined
                    if a["kind"] == "geo" or a.get("semantic_type") == "geo"]
        pairs = lat_lon_pairs([a["name"] for a in refined
                               if columns[a["name"]].is_numeric or columns[a["name"]].is_string])
        psql = points_sql(table, geo_cols, pairs, where)
        if psql:
            for lat, lon in pairs:
                by_name[lat]["paired_with"] = lon
            for r in self._q(ds, psql):
                by_name[r["attribute"]].setdefault("points", []).append(
                    {"x": r["x"], "y": r["y"], "count": int(r["n"])})
        return {"total": int(ds.get("sample_rows") or 0), "count": count,
                "num_rows": ds.get("num_rows"), "attributes": refined}

    def trail(self, dataset_id: str, refinements: list[Refinement]) -> dict[str, Any]:
        """Rows left after each refinement, applied in order, for the filter trail."""
        ds, _, columns = self._context(dataset_id)
        total = int(ds.get("sample_rows") or 0)
        key = ["trail", dataset_id, ds.get("profiled_at"), [asdict(r) for r in refinements]]
        # A linked refinement with nothing on the other side is dropped, so resolve one at a time.
        parts = [where_sql(self.resolve(ds, columns, [r]), columns) for r in refinements]
        sql = trail_sql(prof.quote(ds["sample_table"]), parts)
        if sql is None:
            return {"total": total, "counts": [total] * len(parts)}
        row = self._cached(key, lambda: self._q(ds, sql))[0]
        return {"total": int(row["_rows"] or 0), "counts": [int(row[f"n{i}"] or 0) for i in range(len(parts))]}

    def relationships(self, dataset_id: str, target: str,
                      refinements: list[Refinement]) -> dict[str, float]:
        """Information gain of every other attribute about ``target``."""
        ds, profiles, columns = self._context(dataset_id)
        if target not in columns:
            raise ExploreError(f"Unknown column: {target}")
        key = ["rel", dataset_id, ds.get("profiled_at"), target, [asdict(r) for r in refinements]]
        refinements = self.resolve(ds, columns, refinements)

        def run() -> dict[str, float]:
            by_name = {p["name"]: p for p in profiles}
            texpr = bucket_expr(columns[target], by_name[target])
            if texpr is None:
                raise ExploreError(f"{target} has too many distinct values to sort by relationship")
            others = []
            for p in profiles:
                if p["name"] == target:
                    continue
                e = bucket_expr(columns[p["name"]], p)
                if e:
                    others.append((columns[p["name"]], e))
            if not others:
                return {}
            sql = relationship_sql(ds["sample_table"], (columns[target], texpr), others,
                                   where_sql(refinements, columns))
            cells: dict[str, list[tuple[str, str, int]]] = {}
            for r in self._q(ds, sql):
                cells.setdefault(r["attribute"], []).append((r["t"], r["v"], int(r["n"])))
            return {name: round(information_gain(c), 4) for name, c in cells.items()}

        return self._cached(key, run)

    def chart(self, dataset_id: str, dims: list[Dimension], measures: list[Measure],
              chart_type: str, refinements: list[Refinement]) -> dict[str, Any]:
        ds, profiles, columns = self._context(dataset_id)
        refinements = self.resolve(ds, columns, refinements)
        used = {d.attribute for d in dims} | {m.attribute for m in measures if m.attribute}
        if len(used) > 4 or len(measures) > 8:
            raise ExploreError("A chart can use up to 4 columns")
        sql, names = chart_sql(ds["sample_table"], columns, {p["name"]: p for p in profiles},
                               dims, measures, chart_type, where_sql(refinements, columns))
        key = ["chart", dataset_id, ds.get("profiled_at"), sql]
        rows = self._cached(key, lambda: self._q(ds, sql))
        info = [] if chart_type == "scatter" else dimension_info(
            columns, {p["name"]: p for p in profiles}, dims)
        return {"columns": names, "rows": [list(r.values()) for r in rows], "sql": sql,
                "dimensions": info}

    def records(self, dataset_id: str, names: list[str], refinements: list[Refinement],
                sort: str | None = None, descending: bool = False,
                limit: int = 50, offset: int = 0) -> dict[str, Any]:
        """A page of records from the sample, for results tables."""
        ds, _, columns = self._context(dataset_id)
        refinements = self.resolve(ds, columns, refinements)
        names = names or list(columns)
        where = where_sql(refinements, columns)
        sql = records_sql(ds["sample_table"], columns, names, where, sort, descending, limit, offset)
        key = ["records", dataset_id, ds.get("profiled_at"), sql]
        rows = self._cached(key, lambda: self._q(ds, sql))
        if rows:
            total = int(rows[0]["_total"])
        else:
            count = f"SELECT COUNT(*) AS n FROM {prof.quote(ds['sample_table'])}" + (f" WHERE {where}" if where else "")
            total = int(self._q(ds, count)[0]["n"])
        return {"columns": names, "rows": [[r[n] for n in names] for r in rows], "total": total,
                "offset": offset, "sql": sql}


    def export_sql(self, dataset_id: str, names: list[str],
                   refinements: list[Refinement]) -> tuple[dict[str, Any], str]:
        """SELECT for the refined records of the sample, for Export."""
        ds, _, columns = self._context(dataset_id)
        refinements = self.resolve(ds, columns, refinements)
        names = names or list(columns)
        for n in names:
            if n not in columns:
                raise ExploreError(f"Unknown column: {n}")
        where = where_sql(refinements, columns)
        sql = f"SELECT {', '.join(prof.quote(n) for n in names)} FROM {prof.quote(ds['sample_table'])}"
        return ds, sql + (f" WHERE {where}" if where else "")
