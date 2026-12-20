"""Analyze in Explore: forecasts, anomalies and key drivers with BigQuery's AI functions.

AI.FORECAST and AI.DETECT_ANOMALIES use Google's TimesFM model, and AI.KEY_DRIVERS
finds the segments that explain a change in a metric. None of them needs a model to be
created or trained first. They run on the data set's sample, with the refinements applied.
These functions exist only in BigQuery, so local mode refuses them.
"""

from __future__ import annotations

import datetime as dt
from typing import Any

from . import profiling as prof
from .explore import ExploreError, Explorer, Refinement, literal, where_sql

GRAINS = ("DAY", "WEEK", "MONTH", "QUARTER", "YEAR")
FUNCTIONS = ("count", "sum", "avg", "min", "max")
MIN_POINTS = 6
MAX_HORIZON = 365
MAX_DIMENSIONS = 6
MAX_DRIVERS = 25


def _check_bigquery(explorer: Explorer) -> None:
    if type(explorer.wh).__name__ == "LocalWarehouse":
        raise ExploreError("Analyze needs BigQuery. It is not available in local mode.")


def measure_sql(fn: str, attribute: str, columns: dict[str, prof.Column]) -> str:
    if fn not in FUNCTIONS:
        raise ExploreError(f"Unknown measure: {fn}")
    if fn == "count":
        return "COUNT(*)"
    col = columns.get(attribute)
    if col is None:
        raise ExploreError(f"Unknown attribute: {attribute}")
    if not col.is_numeric or col.repeated:
        raise ExploreError(f"{attribute} must be a number to {fn} it")
    return f"{fn.upper()}(CAST({prof.quote(attribute)} AS FLOAT64))"


def series_sql(table: str, columns: dict[str, prof.Column], date_attr: str, grain: str,
               measure: str, where: str) -> str:
    """One row per period: t (TIMESTAMP) and v (the measure)."""
    col = columns.get(date_attr)
    if col is None:
        raise ExploreError(f"Unknown attribute: {date_attr}")
    if not col.is_date or col.repeated or col.bq_type == "TIME":
        raise ExploreError(f"{date_attr} must be a date or time")
    grain = grain.upper()
    if grain not in GRAINS:
        raise ExploreError("Pick a grain: day, week, month, quarter or year")
    g = "WEEK(MONDAY)" if grain == "WEEK" else grain
    c = prof.quote(date_attr)
    fn = {"DATE": "DATE_TRUNC", "DATETIME": "DATETIME_TRUNC", "TIMESTAMP": "TIMESTAMP_TRUNC"}[col.bq_type]
    extra = f" AND ({where})" if where else ""
    return (f"SELECT TIMESTAMP({fn}({c}, {g})) AS t, {measure} AS v "
            f"FROM {prof.quote(table)} WHERE {c} IS NOT NULL{extra} GROUP BY t")


def _num(v: Any) -> float | None:
    return None if v is None else float(v)


def _ts(v: Any) -> str:
    return v.isoformat() if isinstance(v, (dt.date, dt.datetime)) else str(v)


class Analyst:
    def __init__(self, explorer: Explorer) -> None:
        self.ex = explorer

    def _series(self, dataset_id: str, date_attr: str, grain: str, fn: str, attribute: str,
                refinements: list[Refinement]) -> tuple[dict[str, Any], str, list[dict[str, Any]]]:
        _check_bigquery(self.ex)
        ds, _, columns = self.ex._context(dataset_id)
        refinements = self.ex.resolve(ds, columns, refinements)
        sql = series_sql(ds["sample_table"], columns, date_attr, grain,
                         measure_sql(fn, attribute, columns), where_sql(refinements, columns))
        rows = self.ex._q(ds, f"{sql} ORDER BY t")
        points = [{"t": _ts(r["t"]), "v": _num(r["v"])} for r in rows if r["v"] is not None]
        if len(points) < MIN_POINTS:
            raise ExploreError(f"Need at least {MIN_POINTS} periods with data; there are {len(points)}. "
                               "Try a finer grain or fewer refinements.")
        return ds, sql, points

    def forecast(self, dataset_id: str, date_attr: str, grain: str, fn: str, attribute: str,
                 refinements: list[Refinement], horizon: int = 12,
                 confidence: float = 0.9) -> dict[str, Any]:
        horizon = max(1, min(int(horizon), MAX_HORIZON))
        confidence = min(max(float(confidence), 0.5), 0.99)
        ds, sql, history = self._series(dataset_id, date_attr, grain, fn, attribute, refinements)
        fsql = (f"SELECT forecast_timestamp AS t, forecast_value AS v, "
                f"prediction_interval_lower_bound AS lo, prediction_interval_upper_bound AS hi\n"
                f"FROM AI.FORECAST(({sql}), data_col => 'v', timestamp_col => 't', "
                f"horizon => {horizon}, confidence_level => {confidence})\nORDER BY t")
        key = ["forecast", dataset_id, ds.get("profiled_at"), fsql]
        rows = self.ex._cached(key, lambda: self.ex._q(ds, fsql))
        return {
            "history": history,
            "forecast": [{"t": _ts(r["t"]), "v": _num(r["v"]), "lo": _num(r["lo"]), "hi": _num(r["hi"])}
                         for r in rows],
            "confidence": confidence, "sql": fsql,
        }

    def anomalies(self, dataset_id: str, date_attr: str, grain: str, fn: str, attribute: str,
                  refinements: list[Refinement], recent: float = 0.25,
                  threshold: float = 0.95) -> dict[str, Any]:
        """Check the most recent share of periods against the ones before them."""
        threshold = min(max(float(threshold), 0.5), 0.999)
        ds, sql, points = self._series(dataset_id, date_attr, grain, fn, attribute, refinements)
        n_recent = max(1, min(len(points) - 3, round(len(points) * min(max(recent, 0.05), 0.75))))
        split = points[len(points) - n_recent]["t"]
        cut = f"TIMESTAMP {literal(split)}"
        asql = (f"WITH s AS ({sql})\n"
                f"SELECT time_series_timestamp AS t, time_series_data AS v, is_anomaly, "
                f"lower_bound AS lo, upper_bound AS hi, anomaly_probability AS p\n"
                f"FROM AI.DETECT_ANOMALIES((SELECT * FROM s WHERE t < {cut}), "
                f"(SELECT * FROM s WHERE t >= {cut}), data_col => 'v', timestamp_col => 't', "
                f"anomaly_prob_threshold => {threshold})\nORDER BY t")
        key = ["anomalies", dataset_id, ds.get("profiled_at"), asql]
        rows = self.ex._cached(key, lambda: self.ex._q(ds, asql))
        checked = [{"t": _ts(r["t"]), "v": _num(r["v"]), "anomaly": bool(r["is_anomaly"]),
                    "lo": _num(r["lo"]), "hi": _num(r["hi"]), "p": _num(r["p"])} for r in rows]
        return {"history": points[:len(points) - n_recent], "checked": checked, "split": split,
                "threshold": threshold, "sql": asql}

    def drivers(self, dataset_id: str, fn: str, attribute: str, dimensions: list[str],
                refinements: list[Refinement], compare: str = "refined",
                date_attr: str = "", split: str = "") -> dict[str, Any]:
        """Segments that explain the difference between two groups of records.

        compare "refined": records that match the refinements against all the others.
        compare "period": records on or after ``split`` against those before it, with the
        refinements applied to both.
        """
        _check_bigquery(self.ex)
        if fn not in ("count", "sum"):
            raise ExploreError("Key drivers needs a count or a sum")
        ds, _, columns = self.ex._context(dataset_id)
        refinements = self.ex.resolve(ds, columns, refinements)
        dims = [d for d in dict.fromkeys(dimensions) if d]
        if not dims:
            raise ExploreError("Choose at least one attribute to break the change down by")
        if len(dims) > MAX_DIMENSIONS:
            raise ExploreError(f"Choose at most {MAX_DIMENSIONS} attributes")
        for d in dims:
            c = columns.get(d)
            if c is None:
                raise ExploreError(f"Unknown attribute: {d}")
            if not c.is_groupable or c.repeated:
                raise ExploreError(f"Cannot break down by {d}")
        metric = "1" if fn == "count" else f"CAST({prof.quote(attribute)} AS FLOAT64)"
        if fn == "sum":
            measure_sql("sum", attribute, columns)  # checks the attribute
        where = where_sql(refinements, columns)
        if compare == "refined":
            if not where:
                raise ExploreError("Refine the data first: key drivers compares the refined records with the rest")
            label, filt = f"COALESCE({where}, FALSE)", ""
        elif compare == "period":
            col = columns.get(date_attr)
            if col is None or not col.is_date or col.repeated:
                raise ExploreError("Choose a date attribute to split on")
            try:
                day = dt.date.fromisoformat(split[:10])
            except ValueError as exc:
                raise ExploreError("Enter the split date as YYYY-MM-DD") from exc
            c = prof.quote(date_attr)
            cast = {"DATE": f"DATE {literal(day.isoformat())}",
                    "DATETIME": f"DATETIME {literal(day.isoformat())}",
                    "TIMESTAMP": f"TIMESTAMP {literal(day.isoformat())}"}[col.bq_type]
            label = f"{c} >= {cast}"
            filt = f" WHERE {c} IS NOT NULL" + (f" AND ({where})" if where else "")
        else:
            raise ExploreError(f"Unknown comparison: {compare}")
        # AI.KEY_DRIVERS leaves out rows with a NULL dimension, so missing values get a label.
        sel = ", ".join(f"COALESCE(CAST({prof.quote(d)} AS STRING), '(missing)') AS {prof.quote(d)}"
                        for d in dims)
        inner = (f"SELECT {sel}, {metric} AS _metric, {label} AS _interest "
                 f"FROM {prof.quote(ds['sample_table'])}{filt}")
        dim_list = ", ".join(literal(d) for d in dims)
        dsql = (f"SELECT drivers, metric_interest, metric_reference, difference, relative_difference, "
                f"unexpected_difference, contribution, apriori_support\n"
                f"FROM AI.KEY_DRIVERS(({inner}), metric_col => '_metric', "
                f"dimension_cols => [{dim_list}], interest_label_col => '_interest')\n"
                f"ORDER BY ARRAY_LENGTH(drivers) = 1 AND drivers[SAFE_OFFSET(0)] = 'all' DESC, "
                f"ABS(unexpected_difference) DESC\nLIMIT {MAX_DRIVERS + 1}")
        key = ["drivers", dataset_id, ds.get("profiled_at"), dsql]
        rows = self.ex._cached(key, lambda: self.ex._q(ds, dsql))
        out = [{"segment": list(r["drivers"] or []),
                **{k: _num(r[k]) for k in ("metric_interest", "metric_reference", "difference",
                                            "relative_difference", "unexpected_difference",
                                            "contribution", "apriori_support")}} for r in rows]
        overall = next((r for r in out if r["segment"] == ["all"]), None)
        return {"overall": overall, "drivers": [r for r in out if r is not overall][:MAX_DRIVERS],
                "sql": dsql}
