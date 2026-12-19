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
    assert bad.status_code == 400 and bad.json()["detail"] == {"message": "Unknown attribute: nope",
                                                               "step": 1}
    run = client.post("/api/datasets/p.sales.orders/transform/create",
                      json={"steps": steps, "name": "orders_upper"}).json()
    assert run["state"] == "running"
    assert client.get(f"/api/transform-runs/{run['id']}").json()["state"] == "running"
