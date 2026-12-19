import pytest
from fastapi.testclient import TestClient

from test_catalog import FakeWarehouse
from wayfinder import api
from wayfinder.catalog import Catalog
from wayfinder.config import Settings
from wayfinder.meta import MetaStore


@pytest.fixture
def client(tmp_path):
    settings = Settings(gcp_project="p", source_projects=["p"],
                        meta_db=str(tmp_path / "m.db"), sample_rows=100)
    catalog = Catalog(settings, MetaStore(settings.meta_db), FakeWarehouse())
    api.app.dependency_overrides[api.get_catalog] = lambda: catalog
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
