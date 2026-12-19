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
