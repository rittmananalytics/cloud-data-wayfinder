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


def test_share_and_export_api(catalog):
    from fastapi.testclient import TestClient

    from wayfinder import api
    from wayfinder.explore import Explorer

    catalog.register_table("p.wayfinder_e2e.rides", profile=True)
    api.app.dependency_overrides[api.get_catalog] = lambda: catalog
    api.app.dependency_overrides[api.get_explorer] = lambda: Explorer(catalog.store, catalog.wh)
    try:
        c = TestClient(api.app)
        pid = c.post("/api/projects", json={"name": "P", "dataset_ids": ["p.wayfinder_e2e.rides"]}).json()["id"]
        page = c.get(f"/api/projects/{pid}").json()["pages"][0]["id"]
        refs = {"p.wayfinder_e2e.rides": [{"attribute": "city", "values": ["London"]}]}

        b = c.post(f"/api/projects/{pid}/bookmarks", json={"name": "London", "page_id": page,
                                                         "refinements": refs}).json()
        assert b["refinements"]["p.wayfinder_e2e.rides"][0]["values"] == ["London"]
        assert c.post(f"/api/projects/{pid}/bookmarks", json={"name": "x", "page_id": 999}).status_code == 400

        png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
        s1 = c.post(f"/api/projects/{pid}/snapshots", json={"title": "Chart", "image": png,
                                                          "refinements": refs}).json()
        assert "image" not in s1
        assert c.get(f"/api/snapshots/{s1['id']}/image").headers["content-type"] == "image/png"
        assert c.post(f"/api/projects/{pid}/snapshots", json={"title": "x", "image": "data:text/html,x"}).status_code == 400
        g = c.post(f"/api/projects/{pid}/galleries", json={
            "title": "Review", "items": [{"snapshot_id": s1["id"], "caption": "First"}]}).json()
        assert c.patch(f"/api/galleries/{g['id']}", json={"items": [{"snapshot_id": 999}]}).status_code == 400
        c.delete(f"/api/snapshots/{s1['id']}")
        assert c.get(f"/api/projects/{pid}/galleries").json()[0]["items"] == []

        r = c.post("/api/datasets/p.wayfinder_e2e.rides/export",
                   json={"refinements": refs["p.wayfinder_e2e.rides"], "columns": ["city", "price"]})
        lines = r.text.strip().splitlines()
        assert r.headers["content-type"].startswith("text/csv") and lines[0] == "city,price"
        assert all(line.startswith("London,") for line in lines[1:]) and len(lines) > 1
        r = c.post("/api/datasets/p.wayfinder_e2e.rides/export", json={
            "destination": "bigquery", "table": "p.wayfinder_e2e.london_export",
            "refinements": refs["p.wayfinder_e2e.rides"]}).json()
        assert r["rows"] == len(lines) - 1
        again = c.post("/api/datasets/p.wayfinder_e2e.rides/export", json={
            "destination": "bigquery", "table": "p.wayfinder_e2e.london_export"})
        assert again.status_code == 400 and "already exists" in again.json()["detail"]
        assert c.post("/api/datasets/p.wayfinder_e2e.rides/export", json={
            "destination": "gcs", "uri": "gs://bucket/out"}).status_code == 400

        c.delete(f"/api/projects/{pid}")
        assert catalog.store.list_bookmarks(pid) == []
    finally:
        api.app.dependency_overrides.clear()


def test_linked_data_sets_and_containers(catalog):
    from fastapi.testclient import TestClient

    from wayfinder import api
    from wayfinder.explore import Explorer

    rides, cities = "p.wayfinder_e2e.rides", "p.wayfinder_e2e.cities"
    catalog.register_table(rides, profile=True)
    catalog.register_table(cities, profile=True)
    api.app.dependency_overrides[api.get_catalog] = lambda: catalog
    api.app.dependency_overrides[api.get_explorer] = lambda: Explorer(catalog.store, catalog.wh)
    try:
        c = TestClient(api.app)
        pid = c.post("/api/projects", json={"name": "P", "dataset_ids": [rides, cities]}).json()["id"]
        link = {"left_dataset": rides, "left_attribute": "city",
                "right_dataset": cities, "right_attribute": "city"}
        assert c.put(f"/api/projects/{pid}/links", json={"links": [{**link, "right_attribute": "nope"}]}).status_code == 400
        assert c.put(f"/api/projects/{pid}/links", json={"links": [link, link]}).status_code == 400
        p = c.put(f"/api/projects/{pid}/links", json={"links": [link]}).json()
        assert p["links"] == [link]

        scotland = {"attribute": "city", "op": "linked", "link_dataset": cities, "link_attribute": "city",
                    "link_refinements": [{"attribute": "nation", "values": ["Scotland"]}]}
        assert c.post(f"/api/datasets/{rides}/explore", json={"refinements": [scotland]}).json()["count"] == 120
        # Linked plus own refinements; the other direction; and an empty link refinement does nothing.
        r = c.post(f"/api/datasets/{rides}/explore", json={"refinements": [
            scotland, {"attribute": "car", "values": ["XL"]}]}).json()
        assert r["count"] == 30
        london = {"attribute": "city", "op": "linked", "link_dataset": rides, "link_attribute": "city",
                  "link_refinements": [{"attribute": "city", "values": ["London"]}]}
        chart = c.post(f"/api/datasets/{cities}/chart", json={
            "dimensions": [{"attribute": "nation"}], "measures": [{"agg": "sum", "attribute": "population"}],
            "refinements": [london]}).json()
        assert chart["rows"] == [["England", 8866000]]
        assert c.post(f"/api/datasets/{rides}/explore", json={"refinements": [
            {**scotland, "link_refinements": []}]}).json()["count"] == 1200
        recs = c.post(f"/api/datasets/{rides}/records", json={"refinements": [scotland], "columns": ["city"]}).json()
        assert recs["total"] == 120 and {row[0] for row in recs["rows"]} == {"Edinburgh"}
        csv = c.post(f"/api/datasets/{rides}/export", json={"refinements": [scotland], "columns": ["city"]}).text
        assert len(csv.strip().splitlines()) == 121
        assert c.post(f"/api/datasets/{rides}/explore", json={"refinements": [
            {**scotland, "link_attribute": "nope"}]}).status_code == 400

        # Containers hold components in tabs; one level only; children must use project data sets.
        page = c.get(f"/api/projects/{pid}").json()["pages"][0]
        child = {"id": "t1", "type": "table", "title": "Rides", "dataset_id": rides, "config": {}}
        box = {"id": "box", "type": "container", "title": "Tabs", "span": 2,
               "config": {"style": "tabs", "tabs": [{"title": "A", "components": [child]},
                                                     {"title": "B", "components": []}]}}
        saved = c.patch(f"/api/pages/{page['id']}", json={"components": [box]}).json()
        assert saved["components"][0]["config"]["tabs"][0]["components"][0]["id"] == "t1"
        nested = {**box, "config": {"style": "tabs", "tabs": [{"title": "A", "components": [{**box, "id": "inner"}]}]}}
        assert c.patch(f"/api/pages/{page['id']}", json={"components": [nested]}).status_code == 400
        other = {**box, "config": {"style": "tabs", "tabs": [{"title": "A", "components": [{**child, "dataset_id": "x.y.z"}]}]}}
        assert c.patch(f"/api/pages/{page['id']}", json={"components": [other]}).status_code == 400
        stacked = {**box, "config": {"style": "stack", "tabs": [{"title": "", "components": []}, {"title": "", "components": []}]}}
        assert c.patch(f"/api/pages/{page['id']}", json={"components": [stacked]}).status_code == 400
        dup = {**box, "config": {"style": "tabs", "tabs": [{"title": "A", "components": [child, child]}]}}
        assert c.patch(f"/api/pages/{page['id']}", json={"components": [dup]}).status_code == 400
        # A data set used inside a container cannot be removed; removing a data set drops its links.
        assert c.delete(f"/api/projects/{pid}/datasets/{rides}").status_code == 400
        assert c.delete(f"/api/projects/{pid}/datasets/{cities}").json()["links"] == []
    finally:
        api.app.dependency_overrides.clear()


def test_local_paging_and_bucket_browser(tmp_path):
    from wayfinder.local import LocalWarehouse
    gcs = tmp_path / "gcs"
    (gcs / "b1" / "dir").mkdir(parents=True)
    (gcs / "b1" / "dir" / "a.csv").write_text("x\n1\n")
    (gcs / "b1" / "top.parquet").write_bytes(b"")
    (gcs / "b2").mkdir()
    wh = LocalWarehouse("p", gcs_dir=str(gcs))
    buckets, token = wh.list_buckets_page("p", "", 1)
    assert buckets == [{"name": "b1", "location": "EU"}] and token == "1"
    assert wh.list_buckets_page("p", token, 1) == ([{"name": "b2", "location": "EU"}], "")
    folders, files, token = wh.list_objects_page("b1")
    assert folders == ["dir/"] and [f["name"] for f in files] == ["top.parquet"] and token == ""
    folders, files, _ = wh.list_objects_page("b1", "dir/")
    assert folders == [] and [f["name"] for f in files] == ["dir/a.csv"]


def test_outliers_by_group_run_locally(catalog):
    from wayfinder.analytics import Analyst
    from wayfinder.explore import Explorer

    catalog.scan_dataset("p.wayfinder_e2e", profile=True)
    analyst = Analyst(Explorer(catalog.store, catalog.wh))
    # Rides per city: London 480, Manchester 300, Leeds 180, Bristol 120, Edinburgh 120.
    out = analyst.outliers("p.wayfinder_e2e.rides", "city", "count", "", [], threshold=2.5)
    assert out["median"] == 180 and out["total"] == 5
    assert [(g["group"], g["outlier"]) for g in out["groups"][:2]] == [("London", True), ("Manchester", False)]
    assert round(out["groups"][0]["score"], 2) == 3.37
    assert analyst.outliers("p.wayfinder_e2e.rides", "city", "count", "", [])["outliers"] == 0


def test_join_runs_locally(catalog):
    from wayfinder.transform import Step, TransformError
    from wayfinder.transform_service import Transformer

    catalog.scan_dataset("p.wayfinder_e2e", profile=True)
    wh = catalog.wh
    t = Transformer(catalog, lambda: LocalDataformRunner(wh))
    rides, cities = "p.wayfinder_e2e.rides", "p.wayfinder_e2e.cities"
    join = {"kind": "join", "params": {"dataset": cities, "keys": [{"left": "city", "right": "city"}],
                                       "columns": ["nation", "population"]}}
    out = t.preview(rides, [Step.from_dict(join)], [])
    assert out["effect"] == {"records_before": 1200, "records_after": 1200}
    assert {c["name"] for c in out["columns"]} >= {"nation", "population"}
    london = [r for r in out["rows"] if r["city"] == "London"][0]
    assert london["nation"] == "England"
    inner = {**join, "params": {**join["params"], "how": "inner"}}
    assert t.preview(rides, [Step.from_dict(inner)], [])["total"] == 1200
    # A clash with an existing attribute asks for a prefix.
    clash = {**join, "params": {**join["params"], "columns": ["city"]}}
    with pytest.raises(TransformError, match="Add a prefix"):
        t.preview(rides, [Step.from_dict(clash)], [])
    prefixed = {**join, "params": {**join["params"], "columns": ["city"], "prefix": "c_"}}
    assert "c_city" in {c["name"] for c in t.preview(rides, [Step.from_dict(prefixed)], [])["columns"]}
    # Create data set joins the full tables.
    run_ = t.refresh_run(t.create_dataset(rides, [Step.from_dict(join)], "rides_with_nation")["id"])
    assert run_["state"] == "succeeded"
    assert wh.query(f"SELECT COUNT(*) AS n FROM `{run_['target_table']}` WHERE nation = 'Scotland'")[0]["n"] == 120


def test_scheduled_refresh_api(catalog, monkeypatch):
    from datetime import datetime, timedelta, timezone

    from fastapi.testclient import TestClient

    from wayfinder import api
    from wayfinder import schedules as sched
    from wayfinder.db import Database
    from wayfinder.explore import Explorer
    from wayfinder.transform import Step
    from wayfinder.transform_service import Transformer

    rides = "p.wayfinder_e2e.rides"
    catalog.register_table(rides, profile=True)
    wh = catalog.wh
    t = Transformer(catalog, lambda: LocalDataformRunner(wh))
    ws = api.Workspace(catalog, Explorer(catalog.store, wh), t)
    store = sched.Schedules(Database(catalog.settings.meta_db))
    monkeypatch.setattr(api, "get_schedules", lambda: store)
    monkeypatch.setattr(api, "_transformer_for", lambda uid: t)
    api.app.dependency_overrides[api.get_workspace] = lambda: ws
    try:
        c = TestClient(api.app)
        step = Step.from_dict({"kind": "filter", "params": {"mode": "keep"},
                               "condition": [{"attribute": "city", "op": "in", "values": ["London"]}]})
        run_ = t.refresh_run(t.create_dataset(rides, [step], "london")["id"])
        table = run_["target_table"]
        assert c.get("/api/schedules", params={"table": rides}).status_code == 404
        assert c.get("/api/schedules", params={"table": table}).json() == {"schedule": None}
        bad = c.put("/api/schedules", json={"table": table, "frequency": "daily", "hour": 25})
        assert bad.status_code == 400
        s = c.put("/api/schedules", json={"table": table, "frequency": "weekly", "hour": 7,
                                          "minute": 30, "weekday": 2, "timezone": "Europe/London"}).json()
        assert s["schedule"]["summary"] == "Every Wednesday at 07:30 (Europe/London)"
        # New source rows are picked up by the refresh.
        wh.query(f"INSERT INTO `{rides}` SELECT * FROM `{rides}` WHERE city = 'London' LIMIT 3")
        later = datetime.now(timezone.utc) + timedelta(days=8)
        counts = sched.tick(store, lambda uid: t, now=later)
        assert counts["started"] == 1
        sched.tick(store, lambda uid: t, now=later + timedelta(minutes=1))
        assert c.get("/api/schedules", params={"table": table}).json()["schedule"]["last_state"] == "succeeded"
        n = wh.query(f"SELECT COUNT(*) AS n FROM `{table}`")[0]["n"]
        assert n == wh.query(f"SELECT COUNT(*) AS n FROM `{rides}` WHERE city = 'London'")[0]["n"]
        now_run = c.post("/api/schedules/run-now", json={"table": table}).json()
        assert now_run["state"] == "running" and now_run["sqlx"] == run_["sqlx"]
        assert c.delete("/api/schedules", params={"table": table}).json() == {"schedule": None}
    finally:
        api.app.dependency_overrides.clear()


def test_enrich_key_terms_runs_locally(catalog):
    from wayfinder.transform import Step, TransformError
    from wayfinder.transform_service import Transformer

    catalog.scan_dataset("p.wayfinder_e2e", profile=True)
    wh = catalog.wh
    t = Transformer(catalog, lambda: LocalDataformRunner(wh))
    rides = "p.wayfinder_e2e.rides"
    kw = Step.from_dict({"kind": "enrich", "params": {"method": "keywords", "source": "rider_note", "top": 3}})
    out = t.preview(rides, [kw], [])
    terms = {r["rider_note"]: r["rider_note_key_terms"] for r in out["rows"]}
    # "car" and "clean" are in two notes, so they score below words found in one.
    assert terms["Car was clean and comfortable"][0] == "comfortable"
    assert set(terms["Driver was friendly and quick"]) == {"quick", "driver", "friendly"}
    assert not terms.get(None)
    run_ = t.refresh_run(t.create_dataset(rides, [kw], "rides_terms")["id"])
    assert run_["state"] == "succeeded"
    lang = Step.from_dict({"kind": "enrich", "params": {"method": "language", "source": "rider_note"}})
    with pytest.raises(TransformError, match="needs BigQuery"):
        t.preview(rides, [lang], [])


def test_filter_trail_counts_rows_left_at_each_stop(catalog):
    from wayfinder.explore import Explorer, Refinement
    from wayfinder.transform import Step
    from wayfinder.transform_service import Transformer

    rides, cities = "p.wayfinder_e2e.rides", "p.wayfinder_e2e.cities"
    catalog.scan_dataset("p.wayfinder_e2e", profile=True)
    ex = Explorer(catalog.store, catalog.wh)
    london = Refinement("city", values=["London"])
    cheap = Refinement("price", op="range", lo=0, hi=20)
    assert ex.trail(rides, []) == {"total": 1200, "counts": []}
    out = ex.trail(rides, [london, cheap])
    assert out["total"] == 1200 and out["counts"][0] == 480
    assert out["counts"][1] == ex.attributes(rides, [london, cheap])["count"] < 480
    linked = Refinement("city", op="linked", link_dataset=cities, link_attribute="city",
                        link_refinements=[Refinement("city", values=["London"])])
    assert ex.trail(rides, [linked, cheap])["counts"] == out["counts"]

    t = Transformer(catalog, lambda: LocalDataformRunner(catalog.wh))
    steps = [Step.from_dict({"kind": "filter", "condition": [{"attribute": "city", "values": ["London"]}],
                             "params": {"mode": "keep"}})]
    assert t.trail(rides, steps, [cheap]) == {"total": 480, "counts": [out["counts"][1]]}
    assert t.trail(rides, steps, []) == {"total": 480, "counts": []}
