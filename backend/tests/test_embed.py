"""Dashboards shown inside other applications: tokens, filters and what a viewer can reach."""

import time
from pathlib import Path

import jwt
import pytest
from fastapi.testclient import TestClient

from wayfinder import api, embed_api
from wayfinder.config import Settings

SEED = Path(__file__).parents[2] / "e2e" / "seed"
RIDES = "p.wayfinder_e2e.rides"
CITIES = "p.wayfinder_e2e.cities"
COUNT = {"agg": "count", "attribute": None}


def item(item_id, kind, config, dataset=RIDES):
    return {"id": item_id, "type": kind, "title": item_id, "dataset_id": dataset, "span": 1, "config": config}


def chart(by, measure=COUNT):
    return {"chart_type": "bar", "spec": {"type": "grouped", "dimensions": [{"attribute": by}], "measures": [measure]}}


@pytest.fixture
def app(tmp_path, monkeypatch):
    settings = Settings(warehouse="local", gcp_project="p", source_projects=["p"], meta_db=str(tmp_path / "m.db"),
                        embedding="on", embed_origins=["https://portal.example.com"])
    monkeypatch.setattr(api, "get_settings", lambda: settings)
    api.get_system.cache_clear()
    api.reset_workspaces()
    embed_api._store_for.cache_clear()
    ws = api.workspace_for(api.LOCAL_USER)
    ws.catalog.wh.run_script((SEED / "seed.sql").read_text())
    ws.catalog.scan_dataset("p.wayfinder_e2e", profile=True)
    client = TestClient(api.app)
    project = client.post("/api/projects", json={"name": "Rides", "dataset_ids": [RIDES]}).json()
    client.patch(f"/api/pages/{project['pages'][0]['id']}", json={"title": "Overview", "components": [
        item("numbers", "summary", {"metrics": [COUNT, {"agg": "avg", "attribute": "price"}]}),
        item("cities", "chart", chart("city")),
        item("list", "table", {"columns": ["city", "car"], "page_size": 5})]})
    yield settings, client, project["id"]
    api.get_system.cache_clear()
    api.reset_workspaces()
    embed_api._store_for.cache_clear()


def make(client, project, **body):
    r = client.post(f"/api/projects/{project}/embeds", json=body)
    assert r.status_code == 200, r.text
    return r.json()


def switch(client, value):
    assert client.put("/api/admin/settings", json={"values": {"embedding": value}}).status_code == 200


def viewer(token):
    return TestClient(api.app, headers={"X-Wayfinder-Embed": token})


def signed(embed, seconds=600, secret=None, **claims):
    return jwt.encode({"embed": embed["id"], "exp": int(time.time()) + seconds, **claims},
                      secret or embed["secret"], algorithm="HS256")


def count(v, filters=None):
    r = v.post("/api/embed/items/numbers", json={"filters": filters or {}})
    assert r.status_code == 200, r.text
    return r.json()["rows"][0][0]


def is_in(column, *values):
    return {"attribute": column, "op": "in", "values": list(values)}


def test_link_shows_the_dashboard_and_no_table_names(app):
    _, client, project = app
    v = viewer(make(client, project)["token"])
    r = v.get("/api/embed/view")
    view = r.json()
    assert view["title"] == "Rides" and [c["id"] for c in view["pages"][0]["components"]] == ["numbers", "cities", "list"]
    assert view["datasets"] == [{"id": "d1", "name": "rides"}]
    columns = v.post("/api/embed/datasets/d1/columns", json={}).text
    items = v.post("/api/embed/items/cities", json={}).text
    assert not any("wayfinder_e2e" in text for text in (r.text, columns, items))
    everything = count(v)
    london = count(v, {"d1": [is_in("city", "London")]})
    assert 0 < london < everything
    trail = v.post("/api/embed/datasets/d1/trail", json={"filters": {"d1": [is_in("city", "London")]}}).json()
    assert trail == {"total": everything, "counts": [london]}
    page = v.post("/api/embed/items/list", json={"sort": "car", "offset": 5}).json()
    assert page["columns"] == ["city", "car"] and len(page["rows"]) == 5


def test_viewer_reaches_only_what_is_shown(app):
    _, client, project = app
    v = viewer(make(client, project)["token"])
    for refs in ([is_in("rider_country", "France")], [{"attribute": "city", "op": "linked", "link_dataset": CITIES,
                                                       "link_attribute": "city", "link_refinements": [is_in("city", "x")]}]):
        assert v.post("/api/embed/items/numbers", json={"filters": {"d1": refs}}).status_code == 403
    assert v.post("/api/embed/items/list", json={"sort": "price"}).status_code == 403
    assert v.post("/api/embed/items/other", json={}).status_code == 404
    assert v.post("/api/embed/datasets/d2/columns", json={}).status_code == 404
    columns = {a["name"]: a for a in v.post("/api/embed/datasets/d1/columns", json={}).json()["attributes"]}
    # price is averaged on the page, so its name and type are known, but not its values.
    assert set(columns) == {"city", "car", "price"} and columns["price"]["max"] is None
    # An embed's token opens nothing else.
    assert TestClient(api.app).get("/api/embed/view").status_code == 404


def test_one_item_without_filters(app):
    _, client, project = app
    e = make(client, project, component_id="cities", interactive=False)
    v = viewer(e["token"])
    view = v.get("/api/embed/view").json()
    assert view["item"] and not view["interactive"] and [c["id"] for c in view["pages"][0]["components"]] == ["cities"]
    assert v.post("/api/embed/items/cities", json={}).status_code == 200
    assert v.post("/api/embed/items/list", json={}).status_code == 404
    assert v.post("/api/embed/items/cities", json={"filters": {"d1": [is_in("city", "London")]}}).status_code == 403


def test_fixed_filters_always_apply(app):
    _, client, project = app
    everything = count(viewer(make(client, project)["token"]))
    e = make(client, project, filters={RIDES: [is_in("city", "London")]})
    v = viewer(e["token"])
    london = count(v)
    assert london < everything
    assert v.get("/api/embed/view").json()["filters"]["d1"][0]["values"] == ["London"]
    assert count(v, {"d1": [is_in("city", "Bristol", "London")]}) == london
    # Nothing about the other rows is sent: the totals and values are those of the fixed filter.
    columns = v.post("/api/embed/datasets/d1/columns", json={}).json()
    city = next(a for a in columns["attributes"] if a["name"] == "city")
    assert columns["total"] == columns["count"] == london
    assert [t["value"] for t in city["top_values"]] == ["London"] and city["distinct"] == 1
    assert v.post("/api/embed/datasets/d1/trail", json={}).json() == {"total": london, "counts": []}


def test_signed_tokens(app):
    _, client, project = app
    e = make(client, project, access="signed")
    assert "token" not in e and e["secret"]
    assert "secret" not in client.get(f"/api/projects/{project}/embeds").json()[0]
    everything = count(viewer(signed(e)))
    v = viewer(signed(e, filters={"rides": {"city": ["London"]}}))
    london = count(v)
    assert london < everything
    assert v.get("/api/embed/view").json()["filters"] == {}  # the token's filters are not named
    status = lambda token: viewer(token).get("/api/embed/view").status_code  # noqa: E731
    assert status(signed(e, secret="x" * 43)) == 401
    assert status(signed(e, seconds=-120)) == 401
    assert status(signed(e, seconds=3 * 86400)) in (400, 401)
    assert status(jwt.encode({"embed": e["id"]}, e["secret"], algorithm="HS256")) == 401
    assert status(jwt.encode({"embed": e["id"], "exp": int(time.time()) + 60}, "", algorithm="none")) == 401
    # The id and secret are not a link key for a signed embed.
    assert status(f"{e['id']}.{e['secret']}") == 401
    # A filter that cannot be applied shows nothing, not everything.
    for bad in ({"rides": {"city": []}}, {"rides": {"town": ["London"]}}, {"cars": {"city": ["London"]}}, {"rides": {}}, "x"):
        assert status(signed(e, filters=bad)) == 400, bad


def test_fixed_filter_must_reach_every_data_set(app):
    _, client, project = app
    pid = client.get(f"/api/projects/{project}").json()
    client.post(f"/api/projects/{project}/datasets", json={"dataset_id": CITIES})
    page = pid["pages"][0]
    r = client.patch(f"/api/pages/{page['id']}", json={"components": [*page["components"], item("all", "table", {"columns": []}, CITIES)]})
    assert r.status_code == 200, r.text
    r = client.post(f"/api/projects/{project}/embeds", json={"filters": {RIDES: [is_in("city", "London")]}})
    assert r.status_code == 400 and "does not reach" in r.json()["detail"]


def test_off_by_default_turned_off_and_deleted(app):
    _, client, project = app
    assert Settings().embedding == "off"
    e = make(client, project)
    v = viewer(e["token"])
    assert v.get("/api/embed/view").status_code == 200
    assert client.get("/api/me").json()["embed_sites"] == ["https://portal.example.com"]
    switch(client, "off")
    assert v.get("/api/embed/view").status_code == 404 and client.get("/api/me").json()["embed_sites"] is None
    switch(client, "on")
    assert client.delete(f"/api/embeds/{e['id']}").status_code == 200
    assert v.get("/api/embed/view").status_code == 404
    other = make(client, project)
    client.delete(f"/api/projects/{project}")
    assert viewer(other["token"]).get("/api/embed/view").status_code == 404


def test_only_listed_sites_can_show_the_page(app):
    _, client, _ = app
    policy = lambda path: client.get(path).headers["content-security-policy"]  # noqa: E731
    assert policy("/embed") == "frame-ancestors 'self' https://portal.example.com"
    assert policy("/api/me") == "frame-ancestors 'self'"
    switch(client, "off")
    assert policy("/embed") == "frame-ancestors 'self'"


def test_errors_say_nothing_about_the_data(app, monkeypatch):
    _, client, project = app
    v = viewer(make(client, project)["token"])

    def broken(*_a, **_k):
        raise RuntimeError(f"no access to {RIDES}")

    monkeypatch.setattr(type(api.workspace_for(api.LOCAL_USER).explorer), "chart", broken)
    r = v.post("/api/embed/items/cities", json={})
    assert r.status_code == 503 and "wayfinder_e2e" not in r.text
