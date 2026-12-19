import pytest

from wayfinder import explore as E
from wayfinder.meta import MetaStore
from wayfinder.profiling import AttributeProfile, Column

COLS = {
    "car": Column("car", "STRING"),
    "price": Column("price", "FLOAT64"),
    "start": Column("start", "TIMESTAMP"),
    "ok": Column("ok", "BOOL"),
    "tags": Column("tags", "STRING", "REPEATED"),
}


def test_literal_escapes_quotes_and_backslashes():
    assert E.literal("O'Brien \\ x") == "'O\\'Brien \\\\ x'"
    assert E.literal(True) == "TRUE"
    assert E.literal(2.5) == "2.5"
    with pytest.raises(E.ExploreError):
        E.literal(float("nan"))
    with pytest.raises(E.ExploreError):
        E.literal({"a": 1})


def test_where_sql_builds_each_refinement_type():
    sql = E.where_sql([
        E.Refinement("car", "in", ["UberX", "Taxi"]),
        E.Refinement("price", "range", lo=5, hi=10),
        E.Refinement("start", "range", lo=0, hi=100, inclusive=True),
        E.Refinement("ok", "in", [False]),
        E.Refinement("price", "not_null"),
    ], COLS)
    assert "(`car` IN ('UberX', 'Taxi'))" in sql
    assert "(CAST(`price` AS FLOAT64) >= 5.0) AND (CAST(`price` AS FLOAT64) < 10.0)" in sql
    assert "UNIX_SECONDS(TIMESTAMP(`start`)) <= 100.0" in sql
    assert "(CAST(`ok` AS STRING) IN ('false'))" in sql
    assert "(`price` IS NOT NULL)" in sql


def test_where_sql_rejects_unknown_attributes_and_bad_ranges():
    with pytest.raises(E.ExploreError):
        E.where_sql([E.Refinement("nope", "in", ["x"])], COLS)
    with pytest.raises(E.ExploreError):
        E.where_sql([E.Refinement("car", "range", lo=1)], COLS)
    with pytest.raises(E.ExploreError):
        E.where_sql([E.Refinement("tags", "in", ["a"])], COLS)
    assert E.where_sql([], COLS) == ""


def test_information_gain():
    # The other attribute fully determines the target.
    assert E.information_gain([("a", "x", 10), ("b", "y", 10)]) == pytest.approx(1.0)
    # Independent attributes.
    assert E.information_gain([("a", "x", 5), ("a", "y", 5), ("b", "x", 5), ("b", "y", 5)]) == pytest.approx(0.0)
    # Target with a single value has nothing to explain.
    assert E.information_gain([("a", "x", 5), ("a", "y", 5)]) == 0.0
    assert E.information_gain([]) == 0.0


def test_lat_lon_pairs():
    assert E.lat_lon_pairs(["start_lat", "start_lng", "lat", "lon", "end_lat"]) == [
        ("start_lat", "start_lng"), ("lat", "lon")]
    assert E.lat_lon_pairs(["position_lat", "position_long"]) == [("position_lat", "position_long")]


def test_chart_sql_kinds():
    profiles = {
        "price": {"histogram": [{"from": 0.0, "to": 5.0}, {"from": 5.0, "to": 10.0}]},
        "start": {"min": "2020-01-01", "max": "2023-06-01"},
    }
    sql, names = E.chart_sql("p.d.t", COLS, profiles, [E.Dimension("car")], [E.Measure()], "bar")
    assert "CAST(`car` AS STRING) AS d0" in sql and "ORDER BY m0 DESC" in sql
    assert names == ["car", "count"]
    sql, _ = E.chart_sql("p.d.t", COLS, profiles, [E.Dimension("start"), E.Dimension("car")],
                         [E.Measure("avg", "price")], "line")
    assert "DATE_TRUNC(DATE(`start`), MONTH)" in sql and "ORDER BY d0, d1" in sql
    sql, _ = E.chart_sql("p.d.t", COLS, profiles, [E.Dimension("price")], [E.Measure()], "bar")
    assert "GREATEST(0" in sql
    sql, names = E.chart_sql("p.d.t", COLS, profiles, [E.Dimension("car")],
                             [E.Measure("sum", "price"), E.Measure("sum", "price")], "scatter")
    assert sql.endswith(f"LIMIT {E.SCATTER_LIMIT}") and names == ["car", "price", "price"]
    with pytest.raises(E.ExploreError):
        E.chart_sql("p.d.t", COLS, profiles, [E.Dimension("car")], [E.Measure("avg", "car")], "bar")
    with pytest.raises(E.ExploreError):
        E.chart_sql("p.d.t", COLS, profiles, [E.Dimension("car")], [E.Measure("sum")], "bar")


def test_date_grain():
    import datetime as dt

    d = dt.date(2020, 1, 1)
    assert E.date_grain(d, d + dt.timedelta(days=30)) == "DAY"
    assert E.date_grain(d, d + dt.timedelta(days=300)) == "WEEK"
    assert E.date_grain(d, d + dt.timedelta(days=1500)) == "MONTH"
    assert E.date_grain(d, d + dt.timedelta(days=5000)) == "YEAR"


class FakeWarehouse:
    def __init__(self):
        self.queries = []

    def query(self, sql, location=None):
        self.queries.append(sql)
        if sql.startswith("SELECT\n  COUNT(*) AS _rows"):
            return [{"_rows": 40, "c0_nulls": 0, "c0_distinct": 2,
                     "c0_top": [{"value": "UberX", "count": 40}],
                     "c1_nulls": 0, "c1_distinct": 10, "c1_min": 1.0, "c1_max": 9.0, "c1_top": []}]
        if "RANGE_BUCKET" in sql and "AS t" not in sql:
            return [{"attribute": "price", "bucket": 1, "n": 40}]
        if "AS t," in sql:
            return [{"attribute": "price", "t": "UberX", "v": "1", "n": 30},
                    {"attribute": "price", "t": "~other", "v": "2", "n": 10}]
        if "AS d0" in sql:
            return [{"d0": "UberX", "m0": 40}]
        if "_total" in sql and "OFFSET 100" not in sql:
            return [{"car": "UberX", "price": 2.5, "_total": 40}]
        if sql.startswith("SELECT COUNT(*) AS n"):
            return [{"n": 40}]
        return []


@pytest.fixture
def explorer(tmp_path):
    store = MetaStore(str(tmp_path / "m.db"))
    store.upsert_dataset(id="p.d.t", name="t", source_type="table", status="ready",
                         sample_table="p.w.sample_t", sample_rows=100, num_rows=1000,
                         location="EU", profiled_at="2026-12-19")
    store.save_profiles("p.d.t", [
        AttributeProfile("car", "STRING", "string", 100, 0, 2,
                         top_values=[{"value": "UberX", "count": 60}, {"value": "Taxi", "count": 40}]),
        AttributeProfile("price", "FLOAT64", "number", 100, 0, 50, min=0.0, max=10.0,
                         histogram=[{"from": 0.0, "to": 5.0, "count": 50},
                                    {"from": 5.0, "to": 10.0, "count": 50}]),
    ])
    return E.Explorer(store, FakeWarehouse())


def test_attributes_without_refinements_uses_stored_profiles(explorer):
    out = explorer.attributes("p.d.t", [])
    assert out["count"] == 100 and out["total"] == 100
    # No stats query without refinements; only the value counts used for maps.
    assert len(explorer.wh.queries) == 1 and "AS value" in explorer.wh.queries[0]


def test_attributes_with_refinements_keeps_histogram_range_and_caches(explorer):
    refs = [E.Refinement("car", "in", ["UberX"])]
    out = explorer.attributes("p.d.t", refs)
    assert out["count"] == 40
    price = next(a for a in out["attributes"] if a["name"] == "price")
    assert price["histogram"][0]["from"] == 0.0 and price["histogram"][-1]["to"] == 10.0
    n = len(explorer.wh.queries)
    explorer.attributes("p.d.t", refs)
    assert len(explorer.wh.queries) == n


def test_relationships_and_chart(explorer):
    scores = explorer.relationships("p.d.t", "car", [])
    assert scores["price"] == pytest.approx(1.0)
    out = explorer.chart("p.d.t", [E.Dimension("car")], [E.Measure()], "bar", [])
    assert out["rows"] == [["UberX", 40]] and out["columns"] == ["car", "count"]


def test_explore_needs_profiled_dataset(explorer):
    explorer.store.update_dataset("p.d.t", status="profiling")
    with pytest.raises(E.ExploreError):
        explorer.attributes("p.d.t", [])
    with pytest.raises(KeyError):
        explorer.attributes("missing", [])


def test_prefs_and_saved_charts(explorer):
    store = explorer.store
    store.set_pref("p.d.t", "car", favourite=True)
    store.set_pref("p.d.t", "car", hidden=True)
    assert store.get_prefs("p.d.t") == {"car": {"favourite": True, "hidden": True}}
    cid = store.save_chart("p.d.t", "Rides", {"type": "bar"})
    assert store.list_charts("p.d.t")[0]["config"] == {"type": "bar"}
    store.delete_chart(cid)
    assert store.list_charts("p.d.t") == []


def test_values_sql_for_region_maps():
    sql = E.values_sql("p.d.t", [Column("country", "STRING")], "(x = 1)")
    assert "GROUP BY value ORDER BY n DESC LIMIT 300" in sql and "WHERE (x = 1)" in sql
    assert E.values_sql("p.d.t", []) is None


def test_high_cardinality_strings_are_left_out_of_relationships():
    col = Column("email", "STRING")
    assert E.bucket_expr(col, {"distinct": 5000, "top_values": [{"value": "a", "count": 1}]}) is None
    assert E.bucket_expr(col, {"distinct": 50, "top_values": [{"value": "a", "count": 1}]}) is not None


def test_contains_refinement_matches_any_word():
    sql = E.where_sql([E.Refinement("car", "contains", ["Fast", "o'k"])], COLS)
    assert sql == "(STRPOS(LOWER(CAST(`car` AS STRING)), 'fast') > 0 OR STRPOS(LOWER(CAST(`car` AS STRING)), 'o\\'k') > 0)"
    with pytest.raises(E.ExploreError):
        E.where_sql([E.Refinement("tags", "contains", ["x"])], COLS)


def test_records_sql():
    sql = E.records_sql("p.w.s", COLS, ["car", "price"], "(`ok`)", "price", True, 25, 50)
    assert sql == ("SELECT `car`, `price`, COUNT(*) OVER () AS _total FROM `p.w.s` WHERE (`ok`) "
                   "ORDER BY `price` DESC NULLS LAST LIMIT 25 OFFSET 50")
    with pytest.raises(E.ExploreError):
        E.records_sql("p.w.s", COLS, ["nope"])
    with pytest.raises(E.ExploreError):
        E.records_sql("p.w.s", COLS, ["car"], sort="tags")


def test_dimension_info():
    profiles = {"price": {"histogram": [{"from": 0.0, "to": 5.0}, {"from": 5.0, "to": 10.0}]},
                "start": {"min": "2024-01-01", "max": "2024-01-20"}}
    info = E.dimension_info(COLS, profiles, [E.Dimension("price"), E.Dimension("start"),
                                             E.Dimension("car"), E.Dimension("start", "year")])
    assert info[0] == {"attribute": "price", "kind": "number", "from": 0.0, "step": 5.0, "to": 10.0}
    assert info[1]["grain"] == "DAY" and info[1]["bq_type"] == "TIMESTAMP"
    assert info[2]["kind"] == "value" and info[3]["grain"] == "YEAR"


def test_records_and_chart_dimensions(explorer):
    out = explorer.records("p.d.t", ["car", "price"], [], "price", False, 10, 0)
    assert out["rows"] == [["UberX", 2.5]] and out["total"] == 40
    empty = explorer.records("p.d.t", [], [], None, False, 10, 100)
    assert empty["rows"] == [] and empty["total"] == 40 and empty["columns"] == ["car", "price"]
    chart = explorer.chart("p.d.t", [E.Dimension("price")], [E.Measure()], "bar", [])
    assert chart["dimensions"][0]["kind"] == "number"
