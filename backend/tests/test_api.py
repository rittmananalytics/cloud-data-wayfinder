import pytest
from fastapi.testclient import TestClient

from test_catalog import FakeWarehouse
from wayfinder import api
from wayfinder.catalog import Catalog
from wayfinder.config import Settings
from wayfinder.explore import Explorer
from wayfinder.meta import MetaStore


@pytest.fixture
def client(tmp_path):
    settings = Settings(gcp_project="p", source_projects=["p"],
                        meta_db=str(tmp_path / "m.db"), sample_rows=100)
    catalog = Catalog(settings, MetaStore(settings.meta_db), FakeWarehouse())
    explorer = Explorer(catalog.store, catalog.wh)
    api.app.dependency_overrides[api.get_catalog] = lambda: catalog
    api.app.dependency_overrides[api.get_explorer] = lambda: explorer
    yield TestClient(api.app)
    api.app.dependency_overrides.clear()


def test_scan_search_detail_preview_tags(client):
    assert client.post("/api/sources/scan", json={"dataset": "p.sales"}).json()["registered"]
    res = client.get("/api/datasets", params={"q": "country"}).json()
    assert res["total"] == 2
    assert {d["status"] for d in res["items"]} == {"ready"}  # background profiling ran
    detail = client.get("/api/datasets/p.sales.orders").json()
    assert detail["views"] == 0 and len(detail["attributes"]) == 3
    assert client.get("/api/datasets/p.sales.orders/preview").json()["columns"] == ["order_id", "country"]
    assert client.put("/api/datasets/p.sales.orders/tags", json={"tags": ["b", "a"]}).json() == ["a", "b"]
    assert client.get("/api/datasets/missing").status_code == 404


def test_bad_file_format(client):
    r = client.post("/api/datasets/files", json={"uri": "gs://b/x", "format": "xls",
                                                 "name": "x", "location": "EU"})
    assert r.status_code == 400


def test_explore_routes(client):
    client.post("/api/sources/scan", json={"dataset": "p.sales"})
    res = client.post("/api/datasets/p.sales.orders/explore", json={"refinements": []}).json()
    assert res["total"] == 50 and len(res["attributes"]) == 3 and res["prefs"] == {}
    bad = client.post("/api/datasets/p.sales.orders/explore",
                      json={"refinements": [{"attribute": "nope", "values": ["x"]}]})
    assert bad.status_code == 400
    prefs = client.put("/api/datasets/p.sales.orders/attributes/country/prefs", json={"hidden": True}).json()
    assert prefs == {"country": {"favourite": False, "hidden": True}}
    saved = client.post("/api/datasets/p.sales.orders/charts",
                        json={"title": "By country", "config": {"type": "bar"}}).json()
    assert client.get("/api/datasets/p.sales.orders/charts").json()[0]["id"] == saved["id"]
    assert client.delete(f"/api/charts/{saved['id']}").json() == {"status": "deleted"}


def test_transform_routes(client):
    from test_transform import FakeRunner
    from wayfinder.transform_service import Transformer

    catalog = api.app.dependency_overrides[api.get_catalog]()
    t = Transformer(catalog, FakeRunner)
    api.app.dependency_overrides[api.get_transformer] = lambda: t
    client.post("/api/sources/scan", json={"dataset": "p.sales"})
    steps = [{"kind": "case", "attribute": "country", "params": {"mode": "upper"}}]
    assert client.put("/api/datasets/p.sales.orders/transform", json={"steps": steps}).status_code == 200
    script = client.get("/api/datasets/p.sales.orders/transform").json()
    assert script["labels"] == ["Upper case country"] and script["runs"] == []
    bad = client.post("/api/datasets/p.sales.orders/transform/preview",
                      json={"steps": steps + [{"kind": "trim", "attribute": "nope"}]})
    assert bad.status_code == 400 and bad.json()["detail"] == {"message": "Unknown column: nope",
                                                               "step": 1}
    run = client.post("/api/datasets/p.sales.orders/transform/create",
                      json={"steps": steps, "name": "orders_upper"}).json()
    assert run["state"] == "running"
    assert client.get(f"/api/transform-runs/{run['id']}").json()["state"] == "running"


def test_projects_and_pages(client):
    client.post("/api/sources/scan", json={"dataset": "p.sales"})
    assert client.post("/api/projects", json={"name": "X", "dataset_ids": ["nope"]}).status_code == 400
    p = client.post("/api/projects", json={"name": "Sales", "dataset_ids": ["p.sales.orders"]}).json()
    assert p["dataset_ids"] == ["p.sales.orders"] and p["datasets"][0]["status"] == "ready"
    page = p["pages"][0]
    assert page["title"] == "Page 1" and [c["type"] for c in page["components"]] == ["summary", "table"]
    listed = client.get("/api/projects").json()
    assert listed[0]["page_count"] == 1 and listed[0]["datasets"][0]["id"] == "p.sales.orders"
    assert client.get("/api/datasets/p.sales.orders").json()["projects"] == [{"id": p["id"], "name": "Sales"}]

    # Components must use a data set in the project.
    comp = {"id": "c1", "type": "chart", "dataset_id": "p.sales.customers", "config": {}}
    assert client.patch(f"/api/pages/{page['id']}", json={"components": [comp]}).status_code == 400
    assert client.post(f"/api/projects/{p['id']}/datasets", json={"dataset_id": "p.sales.customers"}).status_code == 200
    upd = client.patch(f"/api/pages/{page['id']}", json={"components": [comp], "columns": 2, "title": "Overview"}).json()
    assert upd["columns"] == 2 and upd["title"] == "Overview" and upd["components"][0]["span"] == 1
    assert upd["components"][0]["beside"] is None  # no row flag: laid out by span
    # Rows: the second component sits beside the first.
    row = [{**comp, "beside": False}, {**comp, "id": "c2", "beside": True}]
    saved = client.patch(f"/api/pages/{page['id']}", json={"components": row}).json()["components"]
    assert [c["beside"] for c in saved] == [False, True]
    assert [c["beside"] for c in client.get(f"/api/projects/{p['id']}").json()["pages"][0]["components"]] == [False, True]
    bad = {**comp, "type": "pie"}
    assert client.patch(f"/api/pages/{page['id']}", json={"components": [bad]}).status_code == 422

    # A data set used on a page cannot be removed from the project.
    assert client.delete(f"/api/projects/{p['id']}/datasets/p.sales.customers").status_code == 400
    page2 = client.post(f"/api/projects/{p['id']}/pages", json={"title": "Two"}).json()
    assert page2["position"] == 1
    assert client.delete(f"/api/pages/{page2['id']}").json() == {"status": "deleted"}
    assert client.patch(f"/api/projects/{p['id']}", json={"name": "Renamed"}).json()["name"] == "Renamed"
    assert client.delete(f"/api/projects/{p['id']}").json() == {"status": "deleted"}
    assert client.get(f"/api/projects/{p['id']}").status_code == 404


def test_records_route(client):
    client.post("/api/sources/scan", json={"dataset": "p.sales"})
    r = client.post("/api/datasets/p.sales.orders/records", json={"columns": ["country"], "limit": 5})
    assert r.status_code == 200 and r.json()["columns"] == ["country"]
    assert client.post("/api/datasets/p.sales.orders/records", json={"limit": 999}).status_code == 422


def test_google_errors_become_400(client):
    from google.api_core.exceptions import Forbidden

    catalog = api.app.dependency_overrides[api.get_catalog]()

    def deny(sql, location=None):
        raise Forbidden("Access Denied: BigQuery: Permission denied while getting Drive credentials")

    catalog.wh.query = deny
    r = client.post("/api/datasets/files", json={"uri": "gs://b/x.csv", "format": "csv",
                                                 "name": "x", "location": "EU"})
    assert r.status_code == 400 and "Permission denied" in r.json()["detail"]


def test_source_projects_and_datasets_by_project(client):
    assert client.get("/api/sources/projects").json() == {"projects": ["p"], "default": "p"}
    assert client.get("/api/sources", params={"project": "p"}).json() == [{"id": "p.sales", "location": "EU"}]


def test_add_data_picker_pages_and_chosen_tables(client):
    page = client.get("/api/sources/datasets", params={"project": "p"}).json()
    assert page == {"items": [{"id": "p.sales", "location": "EU"}], "next_page_token": ""}
    tables = client.get("/api/sources/tables", params={"dataset": "p.sales"}).json()["items"]
    assert {t["id"] for t in tables} == {"p.sales.orders", "p.sales.customers"}
    assert not any(t["registered"] for t in tables)
    res = client.post("/api/sources/scan", json={"dataset": "p.sales", "tables": ["p.sales.orders"]})
    assert res.json()["registered"] == ["p.sales.orders"]
    tables = client.get("/api/sources/tables", params={"dataset": "p.sales"}).json()["items"]
    assert {t["id"]: t["registered"] for t in tables} == {"p.sales.orders": True, "p.sales.customers": False}
    assert client.get("/api/datasets").json()["total"] == 1
    bad = client.post("/api/sources/scan", json={"dataset": "p.sales", "tables": ["p.other.x"]})
    assert bad.status_code == 400
    assert client.get("/api/sources/tables", params={"dataset": "nodot"}).status_code == 400
    assert client.get("/api/sources/buckets", params={"project": "p"}).status_code == 400


def test_catalog_home_recent_and_popular(client, tmp_path):
    from wayfinder.db import Database
    from wayfinder.users import SystemStore
    system = SystemStore(Database(str(tmp_path / "sys.db")))
    api.app.dependency_overrides[api.get_system] = lambda: system
    client.post("/api/sources/scan", json={"dataset": "p.sales"})
    assert client.get("/api/catalog/home").json() == {"recent": [], "popular": []}
    client.get("/api/datasets/p.sales.orders")
    client.get("/api/datasets/p.sales.customers")
    # Another user's views count towards popularity but not this user's recent list.
    for _ in range(3):
        system.record_dataset_view(2, "p.sales.orders")
    system.record_dataset_view(2, "p.other.table_not_in_this_catalog")
    home = client.get("/api/catalog/home").json()
    assert [d["id"] for d in home["recent"]] == ["p.sales.customers", "p.sales.orders"]
    assert [(d["id"], d["popularity"], d["viewers"]) for d in home["popular"]] == [
        ("p.sales.orders", 4, 2), ("p.sales.customers", 1, 1)]


def test_bucket_list_refusal_reads_plainly(client):
    class Refused(Exception):
        code = 403

    def refuse(project, page_token, limit):
        raise Refused("GET https://storage.googleapis.com/storage/v1/b?project=p: 403 Forbidden")

    catalog = api.app.dependency_overrides[api.get_catalog]()
    catalog.wh.list_buckets_page = refuse
    res = client.get("/api/sources/buckets", params={"project": "p"})
    assert res.status_code == 400
    assert "cannot list the buckets in p" in res.json()["detail"]


def test_bulk_remove(client):
    client.post("/api/sources/scan", json={"dataset": "p.sales"})
    ids = [d["id"] for d in client.get("/api/datasets").json()["items"]]
    assert len(ids) == 2
    r = client.post("/api/datasets/remove", json={"ids": ids + [ids[0]]}).json()
    assert r == {"removed": 2}
    assert client.get("/api/datasets").json()["total"] == 0
    assert client.post("/api/datasets/remove", json={"ids": []}).status_code == 422


def test_search_suggest(client):
    client.post("/api/sources/scan", json={"dataset": "p.sales"})
    pid = client.post("/api/projects", json={"name": "Order review"}).json()["id"]
    client.post(f"/api/projects/{pid}/datasets", json={"dataset_id": "p.sales.orders"})
    s = client.get("/api/search/suggest", params={"q": "ord"}).json()
    assert [d["id"] for d in s["datasets"]] == ["p.sales.orders"]
    assert s["projects"][0]["name"] == "Order review" and s["projects"][0]["datasets"] == ["orders"]
    assert s["project_refinements"] == [{"label": "Data sets", "value": "orders",
                                         "dataset_id": "p.sales.orders", "count": 1}]
    cols = client.get("/api/search/suggest", params={"q": "count"}).json()["columns"]
    assert cols[0]["name"] == "country" and {d["name"] for d in cols[0]["datasets"]} == {"orders", "customers"}
    s = client.get("/api/search/suggest", params={"q": "sales"}).json()
    assert s["dataset_refinements"][0] == {"attribute": "origin", "label": "Stored in",
                                           "value": "p.sales", "count": 2}
    assert client.get("/api/datasets", params={"origin": "p.sales"}).json()["total"] == 2
    assert client.get("/api/search/suggest", params={"q": " "}).json()["datasets"] == []


def test_pins_recent_work_and_dashboard_preview(client):
    client.post("/api/sources/scan", json={"dataset": "p.sales"})
    orders = "p.sales.orders"
    pid = client.post("/api/projects", json={"name": "Sales", "dataset_ids": [orders]}).json()["id"]
    assert [c["type"] for c in client.get("/api/projects").json()[0]["preview"]] == ["summary", "table"]

    client.put("/api/pins", json={"kind": "dataset", "ref": orders})
    pins = client.put("/api/pins", json={"kind": "project", "ref": str(pid)}).json()
    assert {(p["kind"], p["name"]) for p in pins} == {("dataset", "orders"), ("project", "Sales")}
    assert [p["kind"] for p in client.put("/api/pins", json={"kind": "dataset", "ref": orders,
                                                             "pinned": False}).json()] == ["project"]

    for module, ref in (("analyze", orders), ("project", str(pid)), ("wrangle", "p.sales.gone")):
        assert client.post("/api/recent", json={"module": module, "ref": ref, "detail": "x",
                                                "path": "/x"}).status_code == 200
    assert [r["module"] for r in client.get("/api/recent").json()] == ["project", "analyze"]
    assert client.post("/api/recent", json={"module": "analyze", "ref": orders,
                                            "path": "//evil.example"}).status_code == 400

    client.delete(f"/api/projects/{pid}")
    assert client.get("/api/pins").json() == []
    assert [r["module"] for r in client.get("/api/recent").json()] == ["analyze"]
