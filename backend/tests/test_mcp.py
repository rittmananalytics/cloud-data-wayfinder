"""AI assistants: connecting one (OAuth) and what its tools do."""

import base64
import hashlib
import json
import os
import re
from pathlib import Path
from urllib.parse import parse_qs, urlparse

import pytest
from fastapi.testclient import TestClient

from wayfinder import api, mcp_auth, mcp_server
from wayfinder.config import Settings
from wayfinder.mcp_items import ItemError, ItemSpec, build_item, lay_out
from wayfinder.users import SESSION_COOKIE

SEED = Path(__file__).parents[2] / "e2e" / "seed"
RIDES = "p.wayfinder_e2e.rides"
CITIES = "p.wayfinder_e2e.cities"
BASE = "https://wayfinder.example.com"
CLAUDE = "https://claude.ai/api/mcp/auth_callback"
HEADERS = {"Accept": "application/json, text/event-stream", "MCP-Protocol-Version": "2025-11-25"}


def start(monkeypatch, tmp_path, **kw):
    settings = Settings(warehouse="local", gcp_project="p", source_projects=["p"],
                        meta_db=os.getenv("WAYFINDER_TEST_PG_URL") or str(tmp_path / "m.db"), **kw)
    monkeypatch.setattr(api, "get_settings", lambda: settings)
    api.get_system.cache_clear()
    api.reset_workspaces()
    return settings


@pytest.fixture
def local(tmp_path, monkeypatch):
    """No sign-in, with the sample data in the Library."""
    monkeypatch.delenv("WAYFINDER_TEST_PG_URL", raising=False)
    start(monkeypatch, tmp_path, mcp="on")
    ws = api.workspace_for(api.LOCAL_USER)
    ws.catalog.wh.run_script((SEED / "seed.sql").read_text())
    ws.catalog.scan_dataset("p.wayfinder_e2e", profile=True)
    with TestClient(api.app, base_url="http://localhost:8000") as client:
        yield client
    api.get_system.cache_clear()
    api.reset_workspaces()


@pytest.fixture
def signed(tmp_path, monkeypatch):
    """Google sign-in, with two users."""
    start(monkeypatch, tmp_path, mcp="on", auth="google", secret_key="x" * 40, public_url=BASE,
          google_client_id="id", google_client_secret="secret")
    system = api.get_system()
    for t in ("wf_mcp_clients", "wf_mcp_requests", "wf_mcp_grants", "wf_mcp_tokens"):
        mcp_auth.get_store().db.execute(f"DELETE FROM {t}")
    ann = system.sign_in("ann@example.com", "Ann", "", "", [])
    bob = system.sign_in("bob@example.com", "Bob", "", "", [])
    monkeypatch.setattr(mcp_auth, "registrations", mcp_auth.RateLimit(30))
    monkeypatch.setattr(api, "_warehouse", lambda settings, user: api._local_warehouse(settings))
    with TestClient(api.app, base_url=BASE, follow_redirects=False) as client:
        yield client, system, ann, bob
    api.get_system.cache_clear()
    api.reset_workspaces()


def rpc(client, method, params=None, **headers):
    return client.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": method, "params": params or {}},
                       headers={**HEADERS, **headers})


def call(client, tool, /, ok=True, headers=None, **arguments):
    r = rpc(client, "tools/call", {"name": tool, "arguments": arguments}, **(headers or {}))
    assert r.status_code == 200, r.text
    result = r.json()["result"]
    text = result["content"][0]["text"]
    assert bool(result.get("isError")) != ok, text
    return json.loads(text) if ok else text


# Tools

def test_tools_are_listed_with_what_they_do(local):
    tools = {t["name"]: t for t in rpc(local, "tools/list").json()["result"]["tools"]}
    assert len(tools) == len(mcp_server._tools)
    assert tools["search_library"]["annotations"]["readOnlyHint"] is True
    assert tools["remove_steps"]["annotations"]["destructiveHint"] is True
    assert tools["add_steps"]["annotations"]["destructiveHint"] is False
    assert "date_trunc" in tools["add_steps"]["description"]
    assert [n for n in tools if "delete" in n] == [
        "delete_published_data_sets", "delete_dashboard", "delete_page", "delete_flow"]


def test_find_and_read_data(local):
    found = call(local, "search_library", query="rides")
    assert RIDES in [d["id"] for d in found["data_sets"]]
    d = call(local, "describe_data_set", data_set=RIDES)
    assert "city" in [c["name"] for c in d["columns"]] and d["status"] == "ready"
    r = call(local, "read_rows", data_set=RIDES, columns=["city", "price"], sort_by="price", descending=True, limit=3,
             filters=[{"column": "city", "test": "is", "values": ["London"]}])
    assert len(r["rows"]) == 3 and "London" in json.dumps(r["rows"])
    s = call(local, "summarise_data", data_set=RIDES, group_by=[{"column": "city"}],
             measures=[{"function": "avg", "column": "price"}])
    assert s["groups"] == len(s["rows"]) > 1
    everything = call(local, "summarise_data", data_set=RIDES)["rows"][0][0]
    late = call(local, "summarise_data", data_set=RIDES,
                filters=[{"column": "price", "test": "between", "start": 10}])["rows"][0][0]
    assert 0 < late < everything


def test_mistakes_say_what_is_wrong(local):
    assert "search_library" in call(local, "describe_data_set", ok=False, data_set="p.x.y")
    assert "The columns are" in call(local, "read_rows", ok=False, data_set=RIDES, filters=[{"column": "nope", "values": ["a"]}])
    assert "is not a number" in call(local, "read_rows", ok=False, data_set=RIDES,
                                     filters=[{"column": "price", "test": "between", "start": "soon"}])
    assert "Step 1" in call(local, "add_steps", ok=False, data_set=RIDES, steps=[{"kind": "trim", "attribute": "nope"}])
    assert call(local, "list_steps", data_set=RIDES)["steps"] == []


def test_add_a_table_from_a_source(local):
    api.workspace_for(api.LOCAL_USER).catalog.remove(CITIES)
    assert call(local, "browse_sources")["projects"]
    assert call(local, "browse_sources", project="p")["datasets"]
    tables = call(local, "browse_sources", dataset="p.wayfinder_e2e")["tables"]
    assert {t["id"]: t["in_library"] for t in tables}[CITIES] is False
    added = call(local, "add_tables", tables=[CITIES])
    assert added["data_sets"][0]["status"] == "ready" and added["note"] == ""
    changed = call(local, "update_data_set", data_set=CITIES, description="Places", tags=["geo"])
    assert (changed["description"], changed["tags"]) == ("Places", ["geo"])


def test_wrangle_publish_and_build_a_dashboard(local):
    steps = [{"kind": "case", "attribute": "city", "params": {"mode": "upper"}, "new_attribute": "city_upper"},
             {"kind": "filter", "params": {"mode": "keep", "expression": "price > 10"}}]
    tried = call(local, "try_steps", data_set=RIDES, steps=steps)
    assert "city_upper" in [c["name"] for c in tried["columns"]]
    assert call(local, "list_steps", data_set=RIDES)["steps"] == []  # trying does not save
    saved = call(local, "add_steps", data_set=RIDES, steps=steps)
    assert [s["number"] for s in saved["steps"]] == [1, 2] and saved["result"]["rows_after"] == tried["rows_after"]
    call(local, "replace_step", data_set=RIDES, number=2,
         step={"kind": "filter", "params": {"mode": "keep", "expression": "price > 20"}})
    first = call(local, "add_steps", data_set=RIDES, position=1, steps=[{"kind": "trim", "attribute": "city"}])
    assert [s["kind"] for s in first["steps"]] == ["trim", "case", "filter"]
    assert [s["kind"] for s in call(local, "remove_steps", data_set=RIDES, numbers=[1])["steps"]] == ["case", "filter"]
    assert call(local, "column_values", data_set=RIDES, column="city_upper")["values"][0]["value"].isupper()

    run = call(local, "publish_data_set", data_set=RIDES, name="dear_rides", description="Rides over 20")
    assert run["state"] == "succeeded", run
    new = run["data_sets"][0]
    assert new["status"] == "ready"
    assert call(local, "publish_status", run=run["run"])["state"] == "succeeded"

    d = call(local, "create_dashboard", name="Dear rides", data_sets=[new["id"]], items=[
        {"type": "numbers", "data_set": new["id"], "measures": [{}, {"function": "avg", "column": "price"}]},
        {"type": "chart", "data_set": new["id"], "group_by": [{"column": "city_upper"}]},
        {"type": "chart", "data_set": new["id"], "chart": "pie", "group_by": [{"column": "car"}], "beside_previous": True},
        {"type": "table", "data_set": new["id"], "columns": ["city_upper", "price"]}])
    page = d["pages"][0]
    assert [len(r) for r in page["rows"]] == [1, 2, 1] and page["title"] == "Overview"
    assert page["rows"][1][0]["title"] == "Number of rows by city_upper"
    assert d["url"].endswith(f"/dashboards/{d['id']}")

    d = call(local, "add_items", page=page["page_id"], items=[
        {"type": "pivot", "data_set": new["id"], "down": "city_upper", "across": "car", "beside_previous": True}])
    rows = d["pages"][0]["rows"]
    assert [len(r) for r in rows] == [1, 2, 2]
    old = rows[1][1]["item_id"]
    d = call(local, "replace_item", page=page["page_id"], item_id=old, item={
        "type": "chart", "data_set": new["id"], "chart": "bar", "title": "Cars", "group_by": [{"column": "car"}]})
    assert d["pages"][0]["rows"][1][1]["title"] == "Cars" and d["pages"][0]["rows"][1][1]["item_id"] == old
    d = call(local, "remove_items", page=page["page_id"], item_ids=[old])
    assert [len(r) for r in d["pages"][0]["rows"]] == [1, 1, 2]

    d = call(local, "add_data_to_dashboard", dashboard=d["id"], data_set=CITIES,
             join={"column": "city", "other_data_set": new["id"], "other_column": "city"})
    assert len(d["joins"]) == 1
    d = call(local, "add_page", dashboard=d["id"], title="Cities", items=[{"type": "table", "data_set": CITIES}])
    assert [p["title"] for p in d["pages"]] == ["Overview", "Cities"]
    assert call(local, "update_dashboard", dashboard=d["id"], name="Rides over 20")["name"] == "Rides over 20"
    assert [x["name"] for x in call(local, "list_dashboards")["dashboards"]] == ["Rides over 20"]


def test_a_dashboard_with_a_mistake_is_not_left_behind(local):
    text = call(local, "create_dashboard", ok=False, name="Bad", data_sets=[RIDES], items=[
        {"type": "chart", "data_set": RIDES, "chart": "line", "group_by": [{"column": "city"}]}])
    assert "Item 1" in text and "date or number" in text
    assert call(local, "list_dashboards")["dashboards"] == []


def test_item_rules():
    kinds = {"city": "string", "price": "number", "tip": "number", "day": "date", "tags": "list"}

    def config(**kw):
        return build_item(ItemSpec(data_set="d", type="chart", **kw), kinds)["config"]

    price = {"function": "avg", "column": "price"}
    assert config(group_by=[{"column": "day", "period": "month"}])["chart_type"] == "line"
    assert config(measures=[price, {"function": "avg", "column": "tip"}])["chart_type"] == "scatter"
    box = config(measures=[price], group_by=[{"column": "city"}], chart="box")
    assert [m["agg"] for m in box["spec"]["measures"]] == ["min", "q1", "median", "q3", "max"]
    for bad in ({"group_by": [{"column": "tags"}]}, {"measures": [{"function": "sum", "column": "city"}]},
                {"chart": "pie", "measures": [price], "group_by": [{"column": "city"}]}, {"chart": "timeline"}):
        with pytest.raises(ItemError):
            config(**bad)
    a, b, c, d = [{"id": i, "beside": i != "a"} for i in "abcd"]
    placed, wide = lay_out([], [a, b, c, d], 1)
    assert wide == 3 and [x["beside"] for x in placed] == [False, True, True, False]


# Off, and on without sign-in

def test_off_until_an_administrator_turns_it_on(local):
    local.put("/api/admin/settings", json={"values": {"mcp": "off"}})
    assert rpc(local, "tools/list").status_code == 404
    assert local.get("/api/me").json()["mcp_url"] is None
    local.put("/api/admin/settings", json={"values": {"mcp": "on"}})
    assert rpc(local, "tools/list").status_code == 200
    assert local.get("/api/me").json()["mcp_url"].endswith("/mcp")


def test_the_address_works_with_a_slash_at_the_end(signed):
    client, system, ann, _ = signed
    sign_in(client, system, ann)
    refused = client.post("/mcp/", json={"jsonrpc": "2.0", "id": 1, "method": "tools/list"}, headers=HEADERS)
    assert refused.status_code == 401 and "resource_metadata=" in refused.headers["www-authenticate"]
    assert client.get("/.well-known/oauth-protected-resource/mcp/").json()["resource"] == f"{BASE}/mcp"
    _, _, r = connect(client)
    ok = client.post("/mcp/", json={"jsonrpc": "2.0", "id": 1, "method": "tools/list"},
                     headers={**HEADERS, **bearer(r.json()["access_token"])})
    assert ok.status_code == 200


def test_without_sign_in_only_this_computer_can_call(local):
    assert rpc(local, "tools/list", Origin="https://evil.example").status_code == 403
    assert rpc(local, "tools/list", Host="evil.example").status_code == 403
    assert rpc(local, "tools/list", Origin="http://localhost:6274").status_code == 200
    assert local.get("/.well-known/oauth-protected-resource/mcp").status_code == 404


# Connecting an assistant

VERIFIER = "v" * 60
CHALLENGE = base64.urlsafe_b64encode(hashlib.sha256(VERIFIER.encode()).digest()).decode().rstrip("=")


def sign_in(client, system, user):
    client.cookies.set(SESSION_COOKIE, system.create_session(user.id))


def register(client, uri=CLAUDE, **kw):
    r = client.post("/oauth/register", json={"client_name": "Claude", "redirect_uris": [uri],
                                             "token_endpoint_auth_method": "none", **kw})
    return r


def ask(client, client_id, uri=CLAUDE, **kw):
    return client.get("/oauth/authorize", params={
        "client_id": client_id, "redirect_uri": uri, "response_type": "code", "code_challenge": CHALLENGE,
        "code_challenge_method": "S256", "state": "s1", "resource": f"{BASE}/mcp", **kw})


def query(url):
    return {k: v[0] for k, v in parse_qs(urlparse(url).query).items()}


def agree(client, where, answer="allow"):
    page = client.get(where)
    assert page.status_code == 200, page.text
    fields = dict(re.findall(r'name="(request|form)" value="([^"]+)"', page.text))
    return client.post("/oauth/consent", data={**fields, "answer": answer})


def connect(client, client_id=None):
    client_id = client_id or register(client).json()["client_id"]
    back = agree(client, ask(client, client_id).headers["location"]).headers["location"]
    r = client.post("/oauth/token", data={"grant_type": "authorization_code", "code": query(back)["code"],
                                          "redirect_uri": CLAUDE, "client_id": client_id, "code_verifier": VERIFIER,
                                          "resource": f"{BASE}/mcp"})
    return client_id, query(back)["code"], r


def bearer(token):
    return {"Authorization": f"Bearer {token}"}


def test_connect_an_assistant(signed):
    client, system, ann, bob = signed
    refused = rpc(client, "tools/list")
    assert refused.status_code == 401
    where = re.search(r'resource_metadata="([^"]+)"', refused.headers["www-authenticate"])[1]
    resource = client.get(where).json()
    assert resource["resource"] == f"{BASE}/mcp"
    meta = client.get(f"{resource['authorization_servers'][0]}/.well-known/oauth-authorization-server").json()
    assert meta["issuer"] == BASE and meta["code_challenge_methods_supported"] == ["S256"]

    client_id = register(client).json()["client_id"]
    page = ask(client, client_id).headers["location"]
    to_sign_in = client.get(page).headers["location"]
    assert to_sign_in.startswith("/?next=%2Foauth%2Fconsent")
    sign_in(client, system, ann)
    assert "claude.ai" in client.get(page).text and "ann@example.com" in client.get(page).text
    back = agree(client, page).headers["location"]
    assert back.startswith(CLAUDE) and query(back)["state"] == "s1" and query(back)["iss"] == BASE

    _, code, r = connect(client, client_id)
    tokens = r.json()
    client.cookies.clear()
    assert rpc(client, "tools/list", **bearer(tokens["access_token"])).status_code == 200
    assert call(client, "list_dashboards", headers=bearer(tokens["access_token"])) == {"dashboards": []}
    # Each person sees their own work.
    api.create_project(api.ProjectIn(name="Bob's"), api.workspace_for(bob).catalog)
    assert call(client, "list_dashboards", headers=bearer(tokens["access_token"])) == {"dashboards": []}

    # A code works once.
    again = client.post("/oauth/token", data={"grant_type": "authorization_code", "code": code, "redirect_uri": CLAUDE,
                                              "client_id": client_id, "code_verifier": VERIFIER})
    assert again.status_code == 400

    # The person sees the assistant and disconnects it. Someone else cannot.
    sign_in(client, system, bob)
    assert client.get("/api/assistants").json() == []
    sign_in(client, system, ann)
    [grant] = client.get("/api/assistants").json()
    assert grant["name"] == "Claude"
    sign_in(client, system, bob)
    assert client.delete(f"/api/assistants/{grant['id']}").status_code == 404
    sign_in(client, system, ann)
    assert client.delete(f"/api/assistants/{grant['id']}").status_code == 200
    assert rpc(client, "tools/list", **bearer(tokens["access_token"])).status_code == 401


def test_refresh_replaces_the_token_and_a_copied_one_ends_the_connection(signed, monkeypatch):
    client, system, ann, _ = signed
    sign_in(client, system, ann)
    client_id, _, r = connect(client)
    first = r.json()

    def refresh(token):
        return client.post("/oauth/token", data={"grant_type": "refresh_token", "refresh_token": token,
                                                 "client_id": client_id})

    second = refresh(first["refresh_token"]).json()
    assert refresh(first["refresh_token"]).status_code == 200  # the reply may have been lost
    assert rpc(client, "tools/list", **bearer(second["access_token"])).status_code == 200
    real = mcp_auth.now
    monkeypatch.setattr(mcp_auth, "now", lambda: real() + 120)
    assert refresh(first["refresh_token"]).status_code == 400
    assert rpc(client, "tools/list", **bearer(second["access_token"])).status_code == 401


def test_tokens_end(signed, monkeypatch):
    client, system, ann, bob = signed
    sign_in(client, system, bob)
    client_id, _, r = connect(client)
    token = r.json()
    system.update_user(bob.id, disabled=True)
    assert rpc(client, "tools/list", **bearer(token["access_token"])).status_code == 401
    system.update_user(bob.id, disabled=False)
    assert rpc(client, "tools/list", **bearer(token["access_token"])).status_code == 200
    assert rpc(client, "tools/list", **bearer(token["refresh_token"])).status_code == 401
    real = mcp_auth.now
    monkeypatch.setattr(mcp_auth, "now", lambda: real() + mcp_auth.ACCESS_SECONDS + 1)
    assert rpc(client, "tools/list", **bearer(token["access_token"])).status_code == 401
    monkeypatch.setattr(mcp_auth, "now", real)
    client.post("/oauth/revoke", data={"token": token["refresh_token"], "client_id": client_id})
    assert rpc(client, "tools/list", **bearer(token["access_token"])).status_code == 401


def test_requests_that_are_refused(signed):
    client, system, ann, bob = signed
    for uri in ("http://evil.example/cb", "javascript:alert(1)", "data:text/html,x", "https://a.example/cb#x"):
        assert register(client, uri).status_code == 400, uri
    client_id = register(client, client_name="<b>Claude</b>").json()["client_id"]
    # A reply address that was not registered gets no redirect.
    r = ask(client, client_id, uri="https://evil.example/cb")
    assert r.status_code == 400 and "location" not in r.headers
    other = query(ask(client, client_id, resource="https://other.example/mcp").headers["location"])
    assert (other["error"], other["iss"]) == ("invalid_target", BASE)
    sign_in(client, system, ann)
    page = ask(client, client_id).headers["location"]
    assert "<b>Claude" not in client.get(page).text
    no = query(agree(client, page, "deny").headers["location"])
    assert no["error"] == "access_denied" and "code" not in no
    assert client.get(page).status_code == 400  # answered
    # The answer must come from the page that was shown, and from the same person.
    page = ask(client, client_id).headers["location"]
    client.get(page)
    key = query(page)["request"]
    assert client.post("/oauth/consent", data={"request": key, "form": "guess", "answer": "allow"}).status_code == 403
    form = re.search(r'name="form" value="([^"]+)"', client.get(page).text)[1]
    sign_in(client, system, bob)
    assert client.post("/oauth/consent", data={"request": key, "form": form, "answer": "allow"}).status_code == 403
    # The wrong verifier gets nothing.
    sign_in(client, system, ann)
    back = agree(client, ask(client, client_id).headers["location"]).headers["location"]
    r = client.post("/oauth/token", data={"grant_type": "authorization_code", "code": query(back)["code"],
                                          "redirect_uri": CLAUDE, "client_id": client_id, "code_verifier": "w" * 60})
    assert r.status_code == 400


def test_a_desktop_app_can_reply_on_any_port(signed):
    client, *_ = signed
    client_id = register(client, "http://127.0.0.1/callback").json()["client_id"]
    assert "/oauth/consent" in ask(client, client_id, uri="http://127.0.0.1:53124/callback").headers["location"]
    assert ask(client, client_id, uri="http://127.0.0.1:53124/other").status_code == 400


def test_sign_in_returns_to_the_page_that_asked(signed, monkeypatch):
    client, system, ann, _ = signed
    monkeypatch.setattr(api, "exchange_code", lambda *a: {"id_token": "t", "refresh_token": "r"})
    monkeypatch.setattr(api, "verify_id_token", lambda *a: {"email": "ann@example.com", "email_verified": True})

    def go(page):
        state = query(client.get("/api/auth/login", params={"next": page}).headers["location"])["state"]
        return client.get("/api/auth/callback", params={"code": "c", "state": state}).headers["location"]

    assert go("/oauth/consent?request=abc") == "/oauth/consent?request=abc"
    for bad in ("//evil.example", "https://evil.example", "/\\evil.example", ""):
        assert go(bad) == "/", bad


def test_off_closes_the_sign_in_pages_too(signed):
    client, system, ann, _ = signed
    sign_in(client, system, ann)
    _, _, r = connect(client)
    client.put("/api/admin/settings", json={"values": {"mcp": "off"}})
    assert rpc(client, "tools/list", **bearer(r.json()["access_token"])).status_code == 404
    assert register(client).status_code == 404
    client.put("/api/admin/settings", json={"values": {"mcp": "on"}})


# Several copies of the server, as on Cloud Run

def test_a_setting_changed_on_another_copy_of_the_server_applies_here(signed, monkeypatch):
    client, system, _, _ = signed
    assert client.get("/.well-known/oauth-protected-resource/mcp").status_code == 200
    system.save_settings({"mcp": "off"}, "ann@example.com")  # what another copy does
    monkeypatch.setattr(api, "SETTINGS_SECONDS", 0)
    assert client.get("/.well-known/oauth-protected-resource/mcp").status_code == 404
    system.save_settings({"mcp": None}, "ann@example.com")
    assert client.get("/.well-known/oauth-protected-resource/mcp").status_code == 200


def test_signing_in_again_on_another_copy_gives_new_google_access_here(signed):
    _, system, ann, _ = signed
    first = api.workspace_for(system.get_user(ann.id))
    assert api.workspace_for(system.get_user(ann.id)) is first
    system.sign_in("ann@example.com", "Ann", "", "new access", [])
    assert api.workspace_for(system.get_user(ann.id)) is not first


# Flows

def _published(client, source, name):
    call(client, "add_steps", data_set=source, steps=[{"kind": "case", "attribute": "city", "params": {"mode": "upper"}}])
    return call(client, "publish_data_set", data_set=source, name=name)["data_sets"][0]["id"]


def test_an_assistant_builds_runs_schedules_and_deletes_a_flow(local):
    a = _published(local, RIDES, "flow_a")
    b = _published(local, CITIES, "flow_b")
    c = _published(local, a, "flow_c")
    assert {w["data_set"] for w in call(local, "list_published_wrangles")["wrangles"]} == {a, b, c}
    # c follows a because it reads it. b is told to wait for both.
    f = call(local, "create_flow", name="Nightly", wrangles=[{"data_set": a}, {"data_set": c}])
    assert {w["name"]: w["starts_after"] for w in f["wrangles"]} == {"flow_a": [], "flow_c": [a]}
    f = call(local, "add_to_flow", flow=f["id"], wrangles=[{"data_set": b, "after": [a, c]}])
    i = f["id"]
    assert {w["name"]: w["starts_after"] for w in f["wrangles"]}["flow_b"] == [a, c]
    assert f["url"].endswith(f"/flows/{i}")
    assert "loop" in call(local, "set_flow_order", ok=False, flow=i, data_set=a, after=[b])
    f = call(local, "set_flow_order", flow=i, data_set=c, after=[])
    assert "flow_c reads" in f["notes"][0]
    call(local, "set_flow_order", flow=i, data_set=c, after=[a])

    ran = call(local, "run_flow", flow=i)
    assert ran["runs"][0]["state"] == "succeeded", ran
    assert [s["state"] for s in ran["runs"][0]["steps"]] == ["succeeded"] * 3
    assert "not running" in call(local, "stop_flow", ok=False, flow=i)

    s = call(local, "schedule_flow", flow=i, repeat="weekly", time_of_day="07:30", day="Friday", timezone="Europe/London")
    assert s["schedule"]["summary"] == "Every Friday at 07:30 (Europe/London)"
    assert "time zone" in call(local, "schedule_flow", ok=False, flow=i, repeat="daily", timezone="Mars/Base")
    assert call(local, "schedule_flow", flow=i, repeat="off")["schedule"] is None

    assert call(local, "update_flow", flow=i, name="Morning")["name"] == "Morning"
    left = call(local, "remove_from_flow", flow=i, data_sets=[c])
    assert {w["name"]: w["starts_after"] for w in left["wrangles"]} == {"flow_a": [], "flow_b": [a]}
    listed = call(local, "list_flows")["flows"]
    assert [x["name"] for x in listed] == ["Morning"] and listed[0]["last_run"]["state"] == "succeeded"
    assert call(local, "delete_flow", flow=i) == {"deleted": "Morning"}
    assert "no flow" in call(local, "get_flow", ok=False, flow=i)
    assert call(local, "describe_data_set", data_set=a)["name"] == "flow_a"  # the data stays


def test_a_flow_that_cannot_be_made_leaves_nothing(local):
    a = _published(local, RIDES, "flow_a")
    assert "Publish it first" in call(local, "create_flow", ok=False, name="Bad",
                                      wrangles=[{"data_set": a}, {"data_set": CITIES}])
    assert call(local, "list_flows")["flows"] == []


# Deleting

def _table_exists(table):
    return api.workspace_for(api.LOCAL_USER).catalog.wh.table_exists(table)


def test_an_assistant_deletes_what_it_made_and_nothing_else(local):
    a = _published(local, RIDES, "del_a")
    b = _published(local, a, "del_b")
    d = call(local, "create_dashboard", name="Going", data_sets=[a, CITIES], items=[{"type": "table", "data_set": a}])
    f = call(local, "create_flow", name="Going too", wrangles=[{"data_set": a}])
    api.get_schedules().save(api.LOCAL_USER.id, a, "daily", 6, 0, 0, "UTC")
    sample = api.workspace_for(api.LOCAL_USER).catalog.store.get_dataset(a)["sample_table"]

    # Refused while something uses it, with every use named, and nothing is changed.
    said = call(local, "delete_published_data_sets", ok=False, data_sets=[a])
    assert all(x in said for x in ("the dashboard Going", "the flow Going too", "published data set del_b"))
    said = call(local, "remove_from_library", ok=False, data_sets=[a])
    assert "the dashboard Going" in said and "del_b" not in said  # its table would stay
    assert _table_exists(a)

    page = d["pages"][0]["page_id"]
    assert "only page" in call(local, "delete_page", ok=False, page=page)
    more = call(local, "add_page", dashboard=d["id"], title="More")
    assert [p["title"] for p in call(local, "delete_page", page=more["pages"][1]["page_id"])["pages"]] == ["Overview"]
    assert "Remove the components" in call(local, "remove_data_from_dashboard", ok=False, dashboard=d["id"], data_set=a)
    left = call(local, "remove_data_from_dashboard", dashboard=d["id"], data_set=CITIES)
    assert [x["id"] for x in left["data_sets"]] == [a]
    assert call(local, "delete_dashboard", dashboard=d["id"]) == {"deleted": "Going"}
    assert "no dashboard" in call(local, "get_dashboard", ok=False, dashboard=d["id"])
    call(local, "delete_flow", flow=f["id"])

    assert call(local, "delete_published_data_sets", data_sets=[a, b]) == {"tables_deleted": [a, b]}
    assert not any(_table_exists(t) for t in (a, b, sample))
    assert api.get_schedules().get(api.LOCAL_USER.id, a) is None
    assert "no data set" in call(local, "describe_data_set", ok=False, data_set=a)
    assert len(call(local, "list_steps", data_set=RIDES)["steps"]) == 1  # the source keeps its steps


def test_source_tables_are_never_deleted(local):
    good = _published(local, CITIES, "keep_me")
    said = call(local, "delete_published_data_sets", ok=False, data_sets=[good, RIDES])
    assert "not published from Wayfinder" in said and _table_exists(good) and _table_exists(RIDES)
    # Leaving the Library keeps the table, and ends a refresh that would put it back.
    api.get_schedules().save(api.LOCAL_USER.id, good, "daily", 6, 0, 0, "UTC")
    out = call(local, "remove_from_library", data_sets=[RIDES, good])
    assert out["tables_kept"] == [RIDES, good] and out["tables_deleted"] == []
    assert _table_exists(RIDES) and _table_exists(good)
    assert api.get_schedules().get(api.LOCAL_USER.id, good) is None
    assert "no data set" in call(local, "describe_data_set", ok=False, data_set=RIDES)
    assert call(local, "add_tables", tables=[RIDES])["data_sets"][0]["status"] == "ready"


def test_nobody_deletes_what_belongs_to_someone_else(local, monkeypatch):
    good = _published(local, CITIES, "mine")
    t = api.workspace_for(api.LOCAL_USER).transformer
    monkeypatch.setattr(type(t.catalog.settings), "output_prefix", property(lambda s: "someone_else"))
    assert "not published from Wayfinder" in call(local, "delete_published_data_sets", ok=False, data_sets=[good])


# Skills

MODERN = "2026-07-28"


def modern(client, method, **params):
    """A request in the newest protocol, which Claude uses for skills."""
    meta = {"io.modelcontextprotocol/protocolVersion": MODERN, "io.modelcontextprotocol/clientCapabilities": {},
            "io.modelcontextprotocol/clientInfo": {"name": "t", "version": "1"}}
    named = {"Mcp-Name": params["uri"]} if "uri" in params else {"Mcp-Name": params["name"]} if "name" in params else {}
    r = rpc(client, method, {**params, "_meta": meta}, **{"MCP-Protocol-Version": MODERN, "Mcp-Method": method, **named})
    assert r.status_code == 200, r.text
    return r.json()["result"]


def test_skills_are_served_and_match_their_digests(local):
    found = modern(local, "server/discover")
    assert MODERN in found["supportedVersions"]
    assert "io.modelcontextprotocol/skills" in found["capabilities"]["extensions"]
    skills = {s["frontmatter"]["name"]: s for s in modern(local, "skills/list")["skills"]}
    assert set(skills) == {"use-wayfinder", "publish-dashboard-externally"}
    for s in skills.values():
        assert modern(local, "skills/get", uri=s["uri"])["skill"] == s
        for f in s["resources"]:
            text = modern(local, "resources/read", uri=f["uri"])["contents"][0]["text"].encode()
            assert f["digest"] == "sha256:" + hashlib.sha256(text).hexdigest() and f["size"] == len(text)
    # Tools still work in the newest protocol, as the person who connected.
    assert not modern(local, "tools/call", name="search_library", arguments={}).get("isError")


def test_assistants_without_skills_can_read_them(local):
    out = call(local, "read_skill")
    assert out["text"].startswith("---\nname: use-wayfinder") and "references/flows.md" in out["files"]
    assert "Signed tokens" in call(local, "read_skill", skill="publish-dashboard-externally",
                                   file="references/signed-tokens.md")["text"]
    assert "There is no" in call(local, "read_skill", ok=False, skill="..", file="../config.py")


def test_skills_only_name_things_that_exist():
    """Links lead to files in the skill, and each tool and param named is real."""
    tools = {fn.__name__: fn for fn, _, _ in mcp_server._tools}
    source = "".join(Path(mcp_server.__file__).with_name(f).read_text() for f in ("mcp_server.py", "mcp_items.py"))
    source += mcp_server.STEPS_HELP
    files = mcp_server.SKILLS.files
    for path, text in files.items():
        skill = path.split("/")[0]
        for link in re.findall(r"\]\(([^)#]+)\)", text):
            assert f"{skill}/{link}" in files, (path, link)
        for name in re.findall(r"`([a-z]+(?:_[a-z]+)+)`", text):
            assert name in tools or re.search(rf"\b{name}\b", source) or name in (
                "client_id", "client_monthly_totals_external", "orders_tidy", "customers_tidy", "orders_enriched",
                "orders_by_month"), (path, name)
    listed = " ".join(files.values())
    assert [t for t in tools if t not in listed and t != "read_skill"] == []


def test_the_steps_in_the_skills_are_valid(local):
    """The examples run, on columns that exist here."""
    ok = [{"kind": "dedupe", "attribute": "", "params": {"keys": ["city"], "keep": "last", "order_by": "price"}},
          {"kind": "group", "attribute": "city", "params": {"groups": [{"name": "London", "values": ["london"]}], "other": "pass"}},
          {"kind": "custom", "attribute": "", "new_attribute": "half", "params": {"expression": "SAFE_DIVIDE(price - 1, price)", "type": "FLOAT64"}},
          {"kind": "join", "attribute": "", "params": {"dataset": CITIES, "how": "left", "keys": [{"left": "city", "right": "city"}], "columns": ["nation"], "prefix": "city_"}},
          {"kind": "aggregate", "attribute": "", "params": {"group_by": ["city"], "measures": [
              {"name": "rides", "fn": "count", "attribute": ""}, {"name": "revenue", "fn": "sum", "attribute": "price"}]}}]
    out = call(local, "try_steps", data_set=RIDES, steps=ok)
    assert {c["name"] for c in out["columns"]} == {"city", "rides", "revenue"}
