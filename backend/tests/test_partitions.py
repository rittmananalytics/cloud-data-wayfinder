"""Tables partitioned by time: the load time as a column, and reading only the newest partition."""

import datetime as dt
import json
import re

import pytest

from test_mcp import RIDES, call, local, start  # noqa: F401 - fixtures
from wayfinder import api, partitions
from wayfinder.catalog import Catalog, CatalogError
from wayfinder.config import Settings
from wayfinder.local import LocalWarehouse
from wayfinder.meta import MetaStore
from wayfinder.partitions import Partition
from wayfinder.profiling import Column
from wayfinder.transform import Step
from wayfinder.transform_service import Transformer

DAILY = "p.src.daily"
ORDERS = "p.src.orders"


class Partitioned(LocalWarehouse):
    """DuckDB with two tables BigQuery would partition: DAILY by load time (hidden, as in BigQuery), ORDERS by month."""

    def __init__(self, *args, **kw):
        super().__init__(*args, **kw)
        self.asked = []
        self.run_script("""
            CREATE SCHEMA IF NOT EXISTS `p.src`;
            CREATE OR REPLACE TABLE `p.src.daily` AS
            SELECT * FROM UNNEST([
              STRUCT(TIMESTAMP '2026-12-18 00:00:00+00' AS _PARTITIONTIME, 1 AS id, 'Leeds' AS city),
              STRUCT(TIMESTAMP '2026-12-18 00:00:00+00', 2, 'York'),
              STRUCT(TIMESTAMP '2026-12-19 00:00:00+00', 1, 'Leeds'),
              STRUCT(TIMESTAMP '2026-12-19 00:00:00+00', 3, 'Hull'),
              STRUCT(TIMESTAMP '2026-12-19 00:00:00+00', 4, 'Hull')]);
            CREATE OR REPLACE TABLE `p.src.orders` AS
            SELECT * FROM UNNEST([
              STRUCT(DATE '2026-11-30' AS day, 1 AS id), STRUCT(DATE '2026-12-01', 2), STRUCT(DATE '2026-12-09', 3)]);
        """)

    def get_table(self, table_id):
        t = super().get_table(table_id)
        field = {DAILY: "", ORDERS: "day"}.get(table_id)
        if field is not None:
            t.columns = [c for c in t.columns if c.name != "_PARTITIONTIME"]
            t.partition = partitions.find(field, "MONTH" if field else "DAY", t.columns)
        return t

    def query(self, sql, location=None):
        self.asked.append(sql)
        return super().query(sql.replace("SELECT *, _PARTITIONTIME", "SELECT * EXCEPT (_PARTITIONTIME), _PARTITIONTIME"),
                             location)


class Runner:
    def start(self, path, contents, project, location, schema, name):
        self.sqlx = contents
        return "inv"


@pytest.fixture
def ws(tmp_path):
    settings = Settings(gcp_project="p", source_projects=["p"], meta_db=str(tmp_path / "m.db"), warehouse="local")
    catalog = Catalog(settings, MetaStore(settings.meta_db), Partitioned("p", gcs_dir=str(tmp_path)))
    runner = Runner()
    return catalog, Transformer(catalog, lambda: runner), runner


def names(catalog, table):
    return [p["name"] for p in catalog.store.get_profiles(table)]


def test_the_load_time_is_a_column(ws):
    catalog, _, _ = ws
    ds = catalog.register_table(DAILY)
    assert (ds["num_rows"], names(catalog, DAILY)) == (5, ["id", "city", "partition_time"])
    assert catalog.detail(DAILY)["partition"] == {"every": "day", "column": "partition_time", "load_time": True}
    assert {str(r["partition_time"])[:10] for r in catalog.preview(DAILY)["rows"]} == {"2026-12-18", "2026-12-19"}


def test_only_the_newest_partition_is_read(ws):
    catalog, _, _ = ws
    assert catalog.register_table(DAILY, latest_only=True)["num_rows"] == 3
    assert {r["id"] for r in catalog.preview(DAILY)["rows"]} == {1, 3, 4}
    # The value is in the query, not a subquery, so BigQuery reads one partition.
    sample = next(q for q in catalog.wh.asked if q.startswith("CREATE OR REPLACE TABLE") and "sample_" in q)
    assert "WHERE _PARTITIONTIME >= TIMESTAMP '2026-12-19 00:00:00+00:00'" in sample and "MAX(" not in sample
    # Registering again keeps the choice. Turning it off reads every partition.
    assert catalog.register_table(DAILY)["num_rows"] == 3
    catalog.set_latest_only(DAILY, False)
    assert catalog.profile(DAILY)["num_rows"] == 5


def test_a_table_partitioned_by_a_column(ws):
    catalog, _, _ = ws
    assert catalog.register_table(ORDERS, latest_only=True)["num_rows"] == 2
    assert names(catalog, ORDERS) == ["day", "id"]
    assert catalog.detail(ORDERS)["partition"] == {"every": "month", "column": "day", "load_time": False}


def test_an_empty_table_has_no_rows(ws):
    catalog, _, _ = ws
    catalog.wh.query("DELETE FROM `p.src.daily` WHERE TRUE")
    assert catalog.register_table(DAILY, latest_only=True)["num_rows"] == 0


def test_other_tables_have_no_latest_partition(ws):
    catalog, _, _ = ws
    catalog.wh.run_script("CREATE OR REPLACE TABLE `p.src.plain` AS SELECT 1 AS id;")
    ds = catalog.register_table("p.src.plain", latest_only=True)
    assert (ds["latest_only"], ds["partitioning"], catalog.detail("p.src.plain")["partition"]) == (0, "", None)
    with pytest.raises(CatalogError, match="not partitioned by time"):
        catalog.set_latest_only("p.src.plain", True)


def test_publishing_finds_the_newest_partition_on_each_run(ws):
    catalog, t, runner = ws
    catalog.register_table(DAILY, latest_only=True)
    catalog.register_table(ORDERS, latest_only=True)
    steps = [Step(kind="join", params={"dataset": ORDERS, "keys": [{"left": "id", "right": "id"}]}),
             Step(kind="validate", params={"rule": "Has a city", "expression": "city IS NOT NULL"})]
    # The preview reads values looked up now.
    shown = t.preview(DAILY, steps, [])
    assert shown["total"] == 3 and {r["id"]: str(r["day"]) for r in shown["rows"]}[3] == "2026-12-09"
    assert "wf_latest" not in shown["sql"]
    # The published SQL looks them up on each run, before it reads the tables.
    assert t.create_dataset(DAILY, steps, "clean")["state"] == "running"
    pre, body = runner.sqlx.split("pre_operations {")[1].split("\n}\n", 1)
    assert re.findall(r"DECLARE (\w+) (\w+) DEFAULT", pre) == [("wf_latest_0", "TIMESTAMP"), ("wf_latest_1", "DATE")]
    assert "DATE_TRUNC(MAX(`day`), MONTH)" in pre
    assert "_PARTITIONTIME AS `partition_time` FROM `p.src.daily` WHERE _PARTITIONTIME >= wf_latest_0" in body
    assert "FROM `p.src.orders` WHERE `day` >= wf_latest_1" in body and "2026-12-19" not in body
    # A script saved with a value from today is published with the variable.
    t.save_script(DAILY, steps)
    saved = [Step.from_dict(s) for s in t.get_script(DAILY)["steps"]]
    t.create_dataset(DAILY, saved, "clean")
    assert "2026-12" not in runner.sqlx


def test_tables_without_partitions_are_published_as_before(ws):
    catalog, t, runner = ws
    catalog.wh.run_script("CREATE OR REPLACE TABLE `p.src.plain` AS SELECT 1 AS id;")
    catalog.register_table("p.src.plain")
    t.create_dataset("p.src.plain", [], "copy")
    assert "pre_operations" not in runner.sqlx and "SELECT * FROM `p.src.plain`\n" in runner.sqlx


def test_a_data_set_profiled_before_this_version_still_works(ws):
    """Its sample has no load time column, so its scripts must not expect one until it is profiled again."""
    catalog, t, runner = ws
    catalog.register_table(DAILY)
    catalog.store.update_dataset(DAILY, partitioning="")
    t.create_dataset(DAILY, [], "copy")
    assert "partition_time" not in runner.sqlx


def test_a_load_time_name_that_is_taken():
    assert partitions.find("", "DAY", [Column("Partition_Time", "DATE")]).column == "partition_time_2"
    assert partitions.find("n", "DAY", [Column("n", "INT64")]) is None


def test_only_values_and_variables_are_compared():
    part = Partition(column="partition_time")
    for bad in ("(SELECT 1)", "TIMESTAMP 'x' OR TRUE", "wf_latest_0; DROP TABLE t"):
        with pytest.raises(ValueError):
            partitions.read_sql("p.d.t", part, bad)
    assert partitions.bound(part, dt.datetime(2026, 12, 20, tzinfo=dt.timezone.utc)) == "TIMESTAMP '2026-12-20 00:00:00+00:00'"


def test_an_older_library_gains_the_columns(tmp_path):
    import sqlite3

    path = str(tmp_path / "old.db")
    MetaStore(path).upsert_dataset(id="p.d.t", name="t", source_type="table")
    con = sqlite3.connect(path)
    for name in ("partitioning", "latest_only"):
        con.execute(f"ALTER TABLE datasets DROP COLUMN {name}")
    con.commit()
    con.close()
    ds = MetaStore(path).get_dataset("p.d.t")
    assert (ds["partitioning"], ds["latest_only"]) == ("", 0)


def test_assistants_are_told_about_partitions(local):  # noqa: F811
    store = api.workspace_for(api.LOCAL_USER).catalog.store
    store.update_dataset(RIDES, partitioning=json.dumps({"field": "", "unit": "DAY", "bq_type": "TIMESTAMP",
                                                          "column": "partition_time"}))
    seen = call(local, "describe_data_set", data_set=RIDES)["partitions"]
    assert (seen["every"], seen["column"], seen["latest_only"]) == ("day", "partition_time", False)
    assert "latest_partition_only" in seen["note"]
    # The choice can be undone, and the assistant is told how.
    store.update_dataset(RIDES, latest_only=1)
    assert "latest_partition_only to false" in call(local, "describe_data_set", data_set=RIDES)["partitions"]["note"]
    call(local, "update_data_set", data_set=RIDES, latest_partition_only=False)
    assert not store.get_dataset(RIDES)["latest_only"] and store.get_dataset(RIDES)["status"] == "ready"
    said = call(local, "update_data_set", ok=False, data_set=RIDES, latest_partition_only=True)
    assert "not partitioned by time" in str(said)
