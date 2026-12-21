"""MetaStore on SQLite and, when WAYFINDER_TEST_PG_URL is set, on Postgres."""

import os
import uuid

import pytest

from wayfinder.db import Database, _pg_sql
from wayfinder.meta import MetaStore

PG_URL = os.getenv("WAYFINDER_TEST_PG_URL", "")


def _urls(tmp_path):
    out = [str(tmp_path / "m.db")]
    if PG_URL:
        out.append(PG_URL)
    return out


@pytest.fixture(params=["sqlite", "postgres"])
def store_factory(request, tmp_path):
    if request.param == "postgres" and not PG_URL:
        pytest.skip("Set WAYFINDER_TEST_PG_URL to run against Postgres")
    url = str(tmp_path / "m.db") if request.param == "sqlite" else PG_URL
    prefix = f"t{uuid.uuid4().hex[:8]}"
    made = []

    def make(name: str) -> MetaStore:
        store = MetaStore(url, f"{prefix}_{name}")
        made.append(store)
        return store

    yield make
    if request.param == "postgres":
        for s in made:
            s.db.execute(f'DROP SCHEMA "{s.db.schema}" CASCADE')


def test_pg_placeholders():
    assert _pg_sql("SELECT * FROM t WHERE a = ? AND b = :name") == \
        "SELECT * FROM t WHERE a = %s AND b = %(name)s"
    assert _pg_sql("UPDATE t SET x = excluded.x") == "UPDATE t SET x = excluded.x"


def test_store_round_trip_and_isolation(store_factory):
    a, b = store_factory("a"), store_factory("b")
    a.upsert_dataset(id="p.d.t", name="t", source_type="table", location="EU")
    a.upsert_dataset(id="p.d.t", name="renamed", source_type="table", location="EU")
    assert a.get_dataset("p.d.t")["name"] == "renamed"
    assert b.get_dataset("p.d.t") is None  # each user's store is separate
    a.set_tags("p.d.t", ["x", "y"])
    a.set_pref("p.d.t", "col", favourite=True)
    assert a.get_prefs("p.d.t") == {"col": {"favourite": True, "hidden": False}}
    chart = a.save_chart("p.d.t", "c", {"type": "bar"})
    assert a.list_charts("p.d.t")[0]["id"] == chart
    pid = a.create_project("Proj")
    a.add_project_dataset(pid, "p.d.t")
    a.add_project_dataset(pid, "p.d.t")  # ignored the second time
    page = a.create_page(pid, "Page 1", 2, [{"id": "c1"}])
    a.update_page(page, title="Renamed", components=[])
    assert a.get_project(pid)["dataset_ids"] == ["p.d.t"]
    assert a.list_projects()[0]["page_count"] == 1
    assert a.get_page(page)["title"] == "Renamed"
    run = a.add_run(dataset_id="p.d.t", target_table="p.o.x", name="x", sqlx_path="a", sqlx="b")
    a.update_run(run, state="running")
    assert a.get_run(run)["state"] == "running"
    a.save_script("p.d.t", [{"kind": "delete"}], committed_steps=1)
    assert a.get_script("p.d.t")["committed_steps"] == 1
    a.delete_project(pid)
    a.delete_dataset("p.d.t")
    assert a.list_datasets() == [] and a.list_projects() == []


def test_sqlite_schema_files(tmp_path):
    Database(str(tmp_path / "w.db"), "u2").execute("CREATE TABLE x (a INTEGER)")
    assert (tmp_path / "w_u2.db").exists()


def test_postgres_schema_ignores_comments():
    from wayfinder.db import _pg_schema
    out = _pg_schema("CREATE TABLE t (a TEXT, -- note; with a semicolon\n b INTEGER PRIMARY KEY AUTOINCREMENT);")
    assert [s.strip() for s in out.split(";") if s.strip()] == [
        "CREATE TABLE t (a TEXT, \n b BIGSERIAL PRIMARY KEY)"]


@pytest.mark.skipif(not PG_URL, reason="Set WAYFINDER_TEST_PG_URL to run against Postgres")
def test_servers_that_start_together_can_all_create_the_tables():
    from concurrent.futures import ThreadPoolExecutor

    from wayfinder.db import Database

    schema = "test_together"
    Database(PG_URL).script(f'DROP SCHEMA IF EXISTS "{schema}" CASCADE')
    with ThreadPoolExecutor(8) as pool:
        stores = list(pool.map(lambda _: MetaStore(PG_URL, schema), range(8)))
    assert all(s.list_datasets() == [] for s in stores)
    Database(PG_URL).script(f'DROP SCHEMA "{schema}" CASCADE')
