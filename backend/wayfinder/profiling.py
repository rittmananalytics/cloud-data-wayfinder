"""Attribute profiling.

Profiling runs in two queries against a dataset's sample table:

1. A stats query: one row with counts, nulls, distinct values, min/max,
   quartiles and top values for every column.
2. A histogram query: value counts per bucket for numeric and date columns,
   using the min and max found in step 1.

The SQL builders here are pure functions so they can be tested without
BigQuery. ``summarise`` turns the raw results into ``AttributeProfile`` objects.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Any

NUMERIC_TYPES = {"INT64", "INTEGER", "FLOAT64", "FLOAT", "NUMERIC", "BIGNUMERIC", "DECIMAL", "BIGDECIMAL"}
DATE_TYPES = {"DATE", "DATETIME", "TIMESTAMP"}
GROUPABLE_TYPES = NUMERIC_TYPES | DATE_TYPES | {"STRING", "BOOL", "BOOLEAN", "TIME", "BYTES"}
TOP_K = 20
HISTOGRAM_BUCKETS = 20
# A string column is treated as another type when this share of its
# non-null values cast cleanly to that type.
CAST_THRESHOLD = 0.95
# Extra string date formats checked during profiling.
DATE_FORMATS = ("%d/%m/%Y", "%m/%d/%Y", "%m-%Y", "%Y%m%d", "%d-%b-%Y")


@dataclass
class Column:
    name: str
    bq_type: str
    mode: str = "NULLABLE"

    @property
    def repeated(self) -> bool:
        return self.mode == "REPEATED"

    @property
    def is_numeric(self) -> bool:
        return not self.repeated and self.bq_type in NUMERIC_TYPES

    @property
    def is_date(self) -> bool:
        return not self.repeated and self.bq_type in DATE_TYPES

    @property
    def is_groupable(self) -> bool:
        return not self.repeated and self.bq_type in GROUPABLE_TYPES

    @property
    def is_string(self) -> bool:
        return not self.repeated and self.bq_type == "STRING"


@dataclass
class AttributeProfile:
    name: str
    bq_type: str
    # Wayfinder type: number, date, string, boolean, geo, text, list, record, other
    kind: str
    rows: int
    nulls: int
    distinct: int | None = None
    min: Any = None
    max: Any = None
    mean: float | None = None
    quartiles: list[Any] | None = None
    top_values: list[dict[str, Any]] = field(default_factory=list)
    histogram: list[dict[str, Any]] = field(default_factory=list)
    # Hints for string columns whose values look like another type.
    semantic_type: str | None = None
    # Non-null values that do not match the semantic type (for example "n/a" in a number column).
    anomalies: int | None = None
    information_potential: float = 0.0

    @property
    def null_ratio(self) -> float:
        return self.nulls / self.rows if self.rows else 0.0


def quote(name: str) -> str:
    """Quote a BigQuery identifier."""
    return "`" + name.replace("`", "\\`") + "`"


def sample_sql(source: str, num_rows: int | None, sample_rows: int, native: bool,
               read: str = "") -> str:
    """SQL that selects a random sample of about ``sample_rows`` rows.

    Native tables use TABLESAMPLE so BigQuery reads only some blocks.
    Views and external tables do not support TABLESAMPLE, so they use RAND().
    ``read`` is the SELECT that reads the source, when it is not every column of every row.
    """
    read = read or f"SELECT * FROM {quote(source)}"
    if num_rows is not None and num_rows <= sample_rows:
        return read
    if native and num_rows:
        # Over-sample by 20% because TABLESAMPLE works on blocks, not rows.
        pct = min(100.0, sample_rows / num_rows * 100 * 1.2)
        return (
            f"{read} TABLESAMPLE SYSTEM ({pct:.6f} PERCENT) "
            f"LIMIT {sample_rows}"
        )
    if num_rows:
        fraction = min(1.0, sample_rows / num_rows * 1.2)
        return f"{read}{' AND' if ' WHERE ' in read else ' WHERE'} RAND() < {fraction:.8f} LIMIT {sample_rows}"
    # Row count unknown: take the first rows. The catalog counts rows first where it can.
    return f"{read} LIMIT {sample_rows}"


def stats_sql(table: str, columns: list[Column], where: str = "") -> str:
    """One-row query with profile statistics for every column.

    ``where`` is an optional SQL condition, used by Explore for refinements.
    """
    parts = ["COUNT(*) AS _rows"]
    for i, col in enumerate(columns):
        c = quote(col.name)
        p = f"c{i}"
        if col.repeated:
            parts.append(f"COUNTIF(ARRAY_LENGTH({c}) = 0) AS {p}_nulls")
            continue
        parts.append(f"COUNTIF({c} IS NULL) AS {p}_nulls")
        if not col.is_groupable:
            continue
        parts.append(f"APPROX_COUNT_DISTINCT({c}) AS {p}_distinct")
        parts.append(f"APPROX_TOP_COUNT({c}, {TOP_K}) AS {p}_top")
        if col.is_numeric or col.is_date or col.bq_type == "TIME":
            parts.append(f"MIN({c}) AS {p}_min")
            parts.append(f"MAX({c}) AS {p}_max")
            parts.append(f"APPROX_QUANTILES({c}, 4) AS {p}_quartiles")
        if col.is_numeric:
            parts.append(f"AVG(CAST({c} AS FLOAT64)) AS {p}_mean")
        if col.is_string:
            parts.append(f"AVG(LENGTH({c})) AS {p}_avglen")
            parts.append(f"COUNTIF(SAFE_CAST({c} AS FLOAT64) IS NOT NULL) AS {p}_as_number")
            date_checks = [f"SAFE_CAST({c} AS DATE) IS NOT NULL",
                           f"SAFE_CAST({c} AS TIMESTAMP) IS NOT NULL"]
            date_checks += [f"SAFE.PARSE_DATE('{fmt}', {c}) IS NOT NULL" for fmt in DATE_FORMATS]
            parts.append(f"COUNTIF({' OR '.join(date_checks)}) AS {p}_as_date")
            parts.append(f"COUNTIF(LOWER({c}) IN ('true', 'false', 'yes', 'no')) AS {p}_as_bool")
            parts.append(f"COUNTIF(SAFE.ST_GEOGFROMTEXT({c}) IS NOT NULL) AS {p}_as_geo")
    sql = "SELECT\n  " + ",\n  ".join(parts) + f"\nFROM {quote(table)}"
    return sql + (f"\nWHERE {where}" if where else "")


def to_number_sql(col: Column) -> str:
    c = quote(col.name)
    if col.bq_type == "DATE":
        return f"UNIX_DATE({c})"
    if col.bq_type in ("DATETIME", "TIMESTAMP"):
        return f"UNIX_SECONDS(TIMESTAMP({c}))"
    return f"CAST({c} AS FLOAT64)"


def to_number(col: Column, value: Any) -> float | None:
    """Convert a min/max value to the number used for bucketing."""
    if value is None:
        return None
    if col.bq_type == "DATE":
        import datetime as dt

        return float((value - dt.date(1970, 1, 1)).days)
    if col.bq_type in ("DATETIME", "TIMESTAMP"):
        import datetime as dt

        if value.tzinfo is None:
            value = value.replace(tzinfo=dt.timezone.utc)
        return value.timestamp()
    return float(value)


def bucket_bounds(lo: float, hi: float, buckets: int = HISTOGRAM_BUCKETS) -> list[float]:
    """Inner bucket boundaries for RANGE_BUCKET (``buckets - 1`` values)."""
    if hi <= lo:
        return []
    step = (hi - lo) / buckets
    return [lo + step * i for i in range(1, buckets)]


def histogram_sql(table: str, columns: list[tuple[Column, float, float]],
                  where: str = "") -> str | None:
    """Bucket counts for numeric and date columns, one UNION ALL branch per column."""
    extra = f" AND ({where})" if where else ""
    branches = []
    for col, lo, hi in columns:
        bounds = bucket_bounds(lo, hi)
        if not bounds:
            continue
        arr = "[" + ", ".join(repr(float(b)) for b in bounds) + "]"
        expr = to_number_sql(col)
        name = col.name.replace("'", "\\'")
        branches.append(
            f"SELECT '{name}' AS attribute, RANGE_BUCKET({expr}, {arr}) AS bucket, COUNT(*) AS n "
            f"FROM {quote(table)} WHERE {quote(col.name)} IS NOT NULL{extra} GROUP BY bucket"
        )
    if not branches:
        return None
    return "\nUNION ALL\n".join(branches)


def information_potential(rows: int, nulls: int, distinct: int | None,
                          top_counts: list[int]) -> float:
    """Score from 0 to 1 for how much a refinement on this attribute tells the user.

    Based on normalised Shannon entropy of the value distribution:
    evenly spread values score high, a single dominant value scores low.
    Attributes with one value, or with a distinct value on almost every row
    (keys), score 0. The score is reduced by the share of nulls.
    """
    non_null = rows - nulls
    if non_null <= 0 or not distinct or distinct <= 1:
        return 0.0
    if distinct >= 0.95 * non_null:
        return 0.0
    counts = [c for c in top_counts if c > 0]
    rest = max(0, non_null - sum(counts))
    others = max(0, distinct - len(counts))
    if rest and others:
        # Spread the remaining rows evenly across the values not in the top list.
        counts.extend([rest / others] * others)
    total = sum(counts)
    entropy = -sum((c / total) * math.log(c / total) for c in counts if c > 0)
    normalised = entropy / math.log(distinct)
    return max(0.0, min(1.0, normalised)) * (1 - nulls / rows)


INTEGER_TYPES = {"INT64", "INTEGER"}


def bucketed_information_potential(rows: int, nulls: int, distinct: int | None,
                                   bucket_counts: list[int]) -> float:
    """Information potential for numbers and dates, from histogram bucket counts.

    Exact values of a continuous number are nearly all distinct, so the entropy
    of the value list says little. The entropy of the histogram does: an even
    spread across the range scores high, values bunched in one bucket score low.
    """
    non_null = rows - nulls
    if non_null <= 0 or not distinct or distinct <= 1 or len(bucket_counts) < 2:
        return 0.0
    total = sum(bucket_counts)
    if total <= 0:
        return 0.0
    entropy = -sum((c / total) * math.log(c / total) for c in bucket_counts if c > 0)
    return max(0.0, min(1.0, entropy / math.log(len(bucket_counts)))) * (1 - nulls / rows)


def _kind(col: Column) -> str:
    if col.repeated:
        return "list"
    if col.is_numeric:
        return "number"
    if col.is_date:
        return "date"
    if col.bq_type in ("BOOL", "BOOLEAN"):
        return "boolean"
    if col.bq_type == "GEOGRAPHY":
        return "geo"
    if col.bq_type in ("RECORD", "STRUCT"):
        return "record"
    if col.bq_type == "STRING":
        return "string"
    return "other"


GEO_NAME_HINTS = ("lat", "latitude", "lon", "lng", "longitude", "country", "region",
                  "state", "county", "city", "postcode", "zip", "geocode")


def _semantic_type(col: Column, stats: dict[str, Any], prefix: str, non_null: int) -> str | None:
    if not col.is_string or non_null == 0:
        return None
    for label, key in (("number", "as_number"), ("date", "as_date"),
                       ("boolean", "as_bool"), ("geo", "as_geo")):
        if (stats.get(f"{prefix}_{key}") or 0) >= CAST_THRESHOLD * non_null:
            return label
    if any(h == col.name.lower() or col.name.lower().endswith("_" + h) for h in GEO_NAME_HINTS):
        return "place"
    if (stats.get(f"{prefix}_avglen") or 0) > 60:
        return "text"
    return None


def summarise(columns: list[Column], stats: dict[str, Any],
              histograms: dict[str, list[tuple[int, int]]] | None = None,
              ranges: dict[str, tuple[float, float]] | None = None) -> list[AttributeProfile]:
    """Build attribute profiles from the stats row and histogram results.

    ``ranges`` gives the (low, high) used for each histogram when it is not
    the attribute's own min and max. Explore uses the unrefined range so
    charts keep the same buckets while refinements change.
    """
    ranges = ranges or {}
    rows = int(stats.get("_rows") or 0)
    histograms = histograms or {}
    out = []
    for i, col in enumerate(columns):
        p = f"c{i}"
        nulls = int(stats.get(f"{p}_nulls") or 0)
        top = stats.get(f"{p}_top") or []
        top_values = [{"value": t["value"], "count": int(t["count"])} for t in top]
        distinct = stats.get(f"{p}_distinct")
        kind = _kind(col)
        semantic = _semantic_type(col, stats, p, rows - nulls)
        if semantic == "text":
            kind = "text"
        prof = AttributeProfile(
            name=col.name,
            bq_type=col.bq_type + ("[]" if col.repeated else ""),
            kind=kind,
            rows=rows,
            nulls=nulls,
            # The count is an estimate, which can pass the number of values.
            distinct=min(int(distinct), rows - nulls) if distinct is not None else None,
            min=stats.get(f"{p}_min"),
            max=stats.get(f"{p}_max"),
            mean=stats.get(f"{p}_mean"),
            quartiles=stats.get(f"{p}_quartiles"),
            top_values=top_values,
            semantic_type=semantic,
        )
        if semantic in ("number", "date", "boolean", "geo"):
            key = {"number": "as_number", "date": "as_date", "boolean": "as_bool", "geo": "as_geo"}[semantic]
            prof.anomalies = max(0, rows - nulls - int(stats.get(f"{p}_{key}") or 0))
        prof.information_potential = round(information_potential(
            rows, nulls, prof.distinct, [t["count"] for t in top_values]), 4)
        if col.name in histograms and (col.name in ranges or prof.min is not None):
            if col.name in ranges:
                lo, hi = ranges[col.name]
            else:
                lo, hi = to_number(col, prof.min), to_number(col, prof.max)
            bounds = [lo, *bucket_bounds(lo, hi), hi]
            counts = dict(histograms[col.name])
            # RANGE_BUCKET counts the inner bounds at or below a value, so the first bucket is 0.
            prof.histogram = [
                {"from": bounds[b], "to": bounds[b + 1], "count": int(counts.get(b, 0))}
                for b in range(len(bounds) - 1)
            ]
            # Whole numbers with a distinct value on almost every row are keys (IDs) and keep a score of 0.
            is_key = (col.bq_type in INTEGER_TYPES and prof.distinct is not None
                      and prof.distinct >= 0.95 * max(1, rows - nulls))
            if not is_key:
                prof.information_potential = round(bucketed_information_potential(
                    rows, nulls, prof.distinct, [h["count"] for h in prof.histogram]), 4)
        out.append(prof)
    return out
