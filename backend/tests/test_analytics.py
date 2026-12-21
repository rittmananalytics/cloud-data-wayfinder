"""Analyze: the SQL sent to BigQuery, checked with a stand-in warehouse."""

import datetime as dt

import pytest

from wayfinder.analytics import Analyst
from wayfinder.explore import ExploreError, Explorer, Refinement

PROFILES = [
    {"name": "ride_date", "bq_type": "DATE"},
    {"name": "price", "bq_type": "FLOAT64"},
    {"name": "city", "bq_type": "STRING"},
    {"name": "car", "bq_type": "STRING"},
    {"name": "tags", "bq_type": "STRING[]"},
]


class Store:
    def get_dataset(self, _id):
        return {"id": "p.d.t", "status": "ready", "sample_table": "p.w.s", "location": "EU",
                "profiled_at": "x"}

    def get_profiles(self, _id):
        return PROFILES


class Warehouse:
    def __init__(self, points=12):
        self.sql: list[str] = []
        self.points = points

    def query(self, sql, location=None):
        self.sql.append(sql)
        start = dt.datetime(2025, 1, 1, tzinfo=dt.timezone.utc)
        if "AI.FORECAST" in sql:
            return [{"t": start, "v": 5.0, "lo": 4.0, "hi": 6.0}]
        if "AI.DETECT_ANOMALIES" in sql:
            return [{"t": start, "v": 9.0, "is_anomaly": True, "lo": 1.0, "hi": 2.0, "p": 0.99}]
        if "AI.KEY_DRIVERS" in sql:
            return [{"drivers": ["all"], "metric_interest": 1, "metric_reference": 2, "difference": -1,
                     "relative_difference": -0.5, "unexpected_difference": -1, "contribution": 1,
                     "apriori_support": 1},
                    {"drivers": ["city=London"], "metric_interest": 1, "metric_reference": 1, "difference": 0,
                     "relative_difference": 0, "unexpected_difference": 0.5, "contribution": 0,
                     "apriori_support": 0.4}]
        return [{"t": start + dt.timedelta(days=30 * i), "v": float(i)} for i in range(self.points)]


def analyst(points=12):
    wh = Warehouse(points)
    return Analyst(Explorer(Store(), wh)), wh


def test_forecast_sql_uses_the_refined_series():
    a, wh = analyst()
    out = a.forecast("p.d.t", "ride_date", "month", "sum", "price",
                     [Refinement("city", "in", ["London"])], horizon=3)
    assert len(out["history"]) == 12 and out["forecast"][0]["hi"] == 6.0
    sql = wh.sql[-1]
    assert "AI.FORECAST((SELECT TIMESTAMP(DATE_TRUNC(`ride_date`, MONTH)) AS t, SUM(CAST(`price` AS FLOAT64))" in sql
    assert "`city` IN ('London')" in sql and "horizon => 3" in sql


def test_anomalies_split_the_last_quarter():
    a, wh = analyst()
    out = a.anomalies("p.d.t", "ride_date", "week", "count", "", [])
    assert len(out["history"]) == 9 and out["checked"][0]["anomaly"] is True
    assert f"t < TIMESTAMP '{out['split']}'" in wh.sql[-1] and "WEEK(MONDAY)" in wh.sql[-1]


def test_series_needs_enough_points_and_valid_attributes():
    a, _ = analyst(points=3)
    with pytest.raises(ExploreError, match="at least"):
        a.forecast("p.d.t", "ride_date", "month", "count", "", [])
    a, _ = analyst()
    with pytest.raises(ExploreError, match="date"):
        a.forecast("p.d.t", "city", "month", "count", "", [])
    with pytest.raises(ExploreError, match="number"):
        a.forecast("p.d.t", "ride_date", "month", "sum", "city", [])


def test_drivers_compare_refined_records_with_the_rest():
    a, wh = analyst()
    with pytest.raises(ExploreError, match="Filter the data"):
        a.drivers("p.d.t", "count", "", ["city"], [])
    out = a.drivers("p.d.t", "count", "", ["city", "car"], [Refinement("price", "range", lo=20)])
    assert out["overall"]["difference"] == -1 and out["drivers"][0]["segment"] == ["city=London"]
    sql = wh.sql[-1]
    assert "COALESCE((CAST(`price` AS FLOAT64) >= 20.0), FALSE) AS _interest" in sql
    assert "dimension_cols => ['city', 'car']" in sql
    with pytest.raises(ExploreError, match="break down"):
        a.drivers("p.d.t", "count", "", ["tags"], [Refinement("price", "range", lo=20)])


def test_drivers_by_period():
    a, wh = analyst()
    a.drivers("p.d.t", "sum", "price", ["city"], [], compare="period",
              date_attr="ride_date", split="2025-07-01")
    assert "`ride_date` >= DATE '2025-07-01' AS _interest" in wh.sql[-1]
    with pytest.raises(ExploreError, match="YYYY-MM-DD"):
        a.drivers("p.d.t", "sum", "price", ["city"], [], compare="period", date_attr="ride_date", split="July")


def test_robust_scores():
    from wayfinder.analytics import robust_scores
    med, scale, z = robust_scores([10, 11, 9, 10, 100])
    assert med == 10 and z[-1] > 50 and abs(z[0]) < 1e-9
    # More than half equal: the mean absolute deviation is used.
    med, scale, z = robust_scores([5, 5, 5, 5, 25])
    assert med == 5 and scale > 0 and z[-1] > 3
    assert robust_scores([3, 3, 3])[2] == [None, None, None]
