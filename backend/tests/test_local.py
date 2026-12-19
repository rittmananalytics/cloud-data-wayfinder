from pathlib import Path

import pytest

pytest.importorskip("duckdb")
pytest.importorskip("sqlglot")

from wayfinder.catalog import Catalog  # noqa: E402
from wayfinder.config import Settings  # noqa: E402
from wayfinder.local import LocalDataformRunner, LocalWarehouse  # noqa: E402
from wayfinder.meta import MetaStore  # noqa: E402

SEED = Path(__file__).parents[2] / "e2e" / "seed"


@pytest.fixture
def catalog(tmp_path):
    gcs = tmp_path / "gcs" / "bucket"
    gcs.mkdir(parents=True)
    (gcs / "talks.csv").write_bytes((SEED / "files" / "talks.csv").read_bytes())
    wh = LocalWarehouse("p", gcs_dir=str(tmp_path / "gcs"))
    wh.run_script((SEED / "seed.sql").read_text())
    settings = Settings(gcp_project="p", source_projects=["p"], meta_db=str(tmp_path / "m.db"),
                        warehouse="local")
    return Catalog(settings, MetaStore(settings.meta_db), wh)


def test_seed_matches_bigquery(catalog):
    # The same figures come from the seed in BigQuery (checked 2026-12-19).
    row = catalog.wh.query(
        "SELECT COUNT(*) AS n, ROUND(SUM(price), 2) AS sp, COUNTIF(stars IS NULL) AS sn, "
        "MAX(ride_date) AS maxd FROM `p.wayfinder_e2e.rides`")[0]
    assert (row["n"], row["sp"], row["sn"], str(row["maxd"])) == (1200, 35850.0, 60, "2025-12-31")
    assert catalog.wh.get_table("p.wayfinder_e2e.london_rides").table_type == "VIEW"


def test_scan_profile_and_csv(catalog):
    ids = catalog.scan_dataset("p.wayfinder_e2e", profile=True)
    assert len(ids) == 3
    rides = catalog.store.get_dataset("p.wayfinder_e2e.rides")
    assert rides["status"] == "ready" and rides["num_rows"] == 1200
    ds = catalog.register_gcs("gs://bucket/talks.csv", "csv", "talks", "EU")
    assert [c.name for c in catalog.wh.get_table(ds["id"]).columns] == \
        ["title", "guest", "transcript", "published"]
    assert catalog.store.get_dataset(ds["id"])["num_rows"] == 6


def test_local_dataform_runner(catalog):
    runner = LocalDataformRunner(catalog.wh)
    body = ("config {\n  type: \"table\"\n}\n\n-- Source: x\n-- Steps: 1\n\n"
            "SELECT city, COUNT(*) AS n FROM `p.wayfinder_e2e.rides` GROUP BY city")
    inv = runner.start("definitions/x.sqlx", body, "p", "EU", "out", "by_city")
    assert runner.status(inv).state == "succeeded"
    assert catalog.wh.get_table("p.out.by_city").num_rows == 5


def test_shape_steps_and_suggestions_run_locally(catalog):
    from wayfinder.transform import Step
    from wayfinder.transform_service import Transformer

    catalog.scan_dataset("p.wayfinder_e2e", profile=True)
    wh = catalog.wh
    t = Transformer(catalog, lambda: LocalDataformRunner(wh))
    rides = "p.wayfinder_e2e.rides"

    def run(*steps):
        return t.preview(rides, [Step.from_dict(s) for s in steps], [])

    agg = run({"kind": "aggregate", "params": {"group_by": ["city"], "measures": [{"fn": "count", "name": "n"}]}})
    assert agg["total"] == 5 and agg["effect"] == {"records_before": 1200, "records_after": 5}
    assert run({"kind": "dedupe", "params": {"keys": ["city", "car"], "keep": "last",
                                              "order_by": "ride_date"}})["total"] == 20
    assert run({"kind": "validate", "params": {"rule": "r", "expression": "price > 20"}})["effect"] == {"removed": 366}
    split = run({"kind": "unnest", "attribute": "rider_note", "params": {"delimiter": " "}})
    assert split["total"] == 4400
    js = run({"kind": "custom", "new_attribute": "js", "params": {
        "expression": "TO_JSON_STRING(STRUCT(price AS p, STRUCT(city AS c) AS b))", "type": "STRING"}})
    assert js["total"] == 1200
    steps = [Step.from_dict({"kind": "custom", "new_attribute": "js", "params": {
        "expression": "TO_JSON_STRING(STRUCT(price AS p, STRUCT(city AS c) AS b))", "type": "STRING"}})]
    fields = t.fields(rides, steps, "js")
    assert [(f["path"], f["type"]) for f in fields] == [("p", "FLOAT64"), ("b.c", "STRING")]
    flat = t.preview(rides, steps + [Step.from_dict({"kind": "flatten", "attribute": "js",
                                                     "params": {"fields": fields}})], [])
    assert {c["name"] for c in flat["columns"]} >= {"js_p", "js_b_c"}
    assert [s["id"] for s in t.suggestions(rides, steps)] == ["flatten:js"]
    with pytest.raises(Exception, match="needs BigQuery"):
        run({"kind": "predict", "params": {"label": "stars", "features": ["price"]}})

    # Create data set writes the records that fail a rule to an errors table.
    run_ = t.create_dataset(rides, [Step.from_dict({"kind": "validate", "params": {
        "rule": "cheap", "expression": "price > 20"}})], "checked")
    run_ = t.refresh_run(run_["id"])
    assert run_["state"] == "succeeded"
    assert wh.query(f"SELECT COUNT(*) AS n FROM `{run_['target_table']}_errors`")[0]["n"] == 366
