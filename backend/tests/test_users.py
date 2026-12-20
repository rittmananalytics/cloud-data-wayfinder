"""Google sign-in, per-user workspaces and administration (Google calls are faked)."""

from urllib.parse import parse_qs, urlparse

import pytest
from fastapi.testclient import TestClient

from wayfinder import api
from wayfinder.config import Settings, apply_overrides
from wayfinder.users import Cipher, check_allowed, AuthError


@pytest.fixture
def google(tmp_path, monkeypatch):
    settings = Settings(auth="google", warehouse="local", gcp_project="p",
                        google_client_id="cid", google_client_secret="csecret",
                        secret_key="a-long-random-secret-key", meta_db=str(tmp_path / "m.db"),
                        allowed_domains=["example.com"], admin_emails=[])
    monkeypatch.setattr(api, "get_settings", lambda: settings)
    api.get_system.cache_clear()
    api.reset_workspaces()
    tokens = {}

    def exchange(_settings, code, _redirect):
        return {"id_token": code, "refresh_token": f"refresh-{code}",
                "scope": "openid email https://www.googleapis.com/auth/bigquery "
                         "https://www.googleapis.com/auth/devstorage.read_only"}

    def verify(_settings, token):
        return {"email": token, "email_verified": True, "name": token.split("@")[0]}

    monkeypatch.setattr(api, "exchange_code", exchange)
    monkeypatch.setattr(api, "verify_id_token", verify)
    yield settings, tokens
    api.get_system.cache_clear()
    api.reset_workspaces()


def sign_in(email: str) -> TestClient:
    client = TestClient(api.app)
    r = client.get("/api/auth/login", follow_redirects=False)
    assert r.status_code == 307
    query = parse_qs(urlparse(r.headers["location"]).query)
    assert query["hd"] == ["example.com"] and "bigquery" in query["scope"][0]
    r = client.get("/api/auth/callback", params={"code": email, "state": query["state"][0]},
                   follow_redirects=False)
    assert r.status_code == 307 and r.headers["location"] == "/", r.headers["location"]
    return client


def test_sign_in_roles_and_isolation(google):
    anon = TestClient(api.app)
    assert anon.get("/api/me").json()["user"] is None
    assert anon.get("/api/projects").status_code == 401

    admin = sign_in("ann@example.com")
    me = admin.get("/api/me").json()["user"]
    assert me["role"] == "admin" and me["email"] == "ann@example.com"  # first user
    bob = sign_in("bob@example.com")
    assert bob.get("/api/me").json()["user"]["role"] == "user"

    # Each user has their own projects.
    assert admin.post("/api/projects", json={"name": "Ann's"}).status_code == 200
    assert [p["name"] for p in admin.get("/api/projects").json()] == ["Ann's"]
    assert bob.get("/api/projects").json() == []

    # Refresh tokens are stored encrypted.
    stored = api.get_system().refresh_token(2)
    assert stored and "refresh-" not in stored
    assert Cipher("a-long-random-secret-key").decrypt(stored) == "refresh-bob@example.com"

    assert bob.get("/api/admin/users").status_code == 403
    users = admin.get("/api/admin/users").json()
    assert [u["email"] for u in users] == ["ann@example.com", "bob@example.com"]
    # The last administrator cannot be removed.
    assert admin.patch("/api/admin/users/1", json={"role": "user"}).status_code == 400
    admin.patch("/api/admin/users/2", json={"disabled": True})
    assert bob.get("/api/projects").status_code == 401  # sessions ended

    admin.post("/api/auth/logout")
    assert admin.get("/api/me").json()["user"] is None


def test_other_domains_and_bad_state_refused(google):
    client = TestClient(api.app)
    r = client.get("/api/auth/login", follow_redirects=False)
    state = parse_qs(urlparse(r.headers["location"]).query)["state"][0]
    r = client.get("/api/auth/callback", params={"code": "eve@other.com", "state": state},
                   follow_redirects=False)
    assert "auth_error" in r.headers["location"]
    r = client.get("/api/auth/callback", params={"code": "ann@example.com", "state": "wrong"},
                   follow_redirects=False)
    assert "auth_error" in r.headers["location"]
    assert client.get("/api/me").json()["user"] is None


def test_admin_settings_override_environment(google):
    admin = sign_in("ann@example.com")
    body = admin.get("/api/admin/settings").json()
    row = {s["key"]: s for s in body["settings"]}["sample_rows"]
    assert row["value"] == "1000000" and not row["saved"]
    assert admin.put("/api/admin/settings", json={"values": {"sample_rows": "0"}}).status_code == 400
    body = admin.put("/api/admin/settings", json={"values": {
        "sample_rows": "5000", "allowed_domains": "example.com, Example.org"}}).json()
    rows = {s["key"]: s for s in body["settings"]}
    assert rows["sample_rows"]["value"] == "5000" and rows["sample_rows"]["saved"]
    assert rows["allowed_domains"]["value"] == "example.com, example.org"
    assert api.effective_settings().sample_rows == 5000
    # Clearing a value goes back to the environment setting.
    body = admin.put("/api/admin/settings", json={"values": {"sample_rows": None}}).json()
    assert {s["key"]: s for s in body["settings"]}["sample_rows"]["value"] == "1000000"


def test_check_allowed_and_overrides():
    s = Settings(allowed_domains=["example.com"], admin_emails=["boss@gmail.com"])
    assert check_allowed(s, {"email": "boss@gmail.com", "email_verified": True}) == "boss@gmail.com"
    with pytest.raises(AuthError):
        check_allowed(s, {"email": "x@example.com", "email_verified": False})
    with pytest.raises(AuthError):
        check_allowed(s, {"email": "x@example.com", "email_verified": True, "scope": "openid email"})
    s2 = apply_overrides(Settings(), {"source_projects": "a, b", "sample_rows": "x", "nope": "1"})
    assert s2.source_projects == ["a", "b"] and s2.sample_rows == Settings().sample_rows


def test_single_user_mode_is_admin(tmp_path, monkeypatch):
    monkeypatch.setattr(api, "get_settings", lambda: Settings(meta_db=str(tmp_path / "m.db")))
    api.get_system.cache_clear()
    api.reset_workspaces()
    client = TestClient(api.app)
    assert client.get("/api/me").json()["user"]["role"] == "admin"
    assert client.get("/api/admin/users").json()[0]["email"] == "local"
    assert client.patch("/api/admin/users/1", json={"role": "user"}).status_code == 400
    api.get_system.cache_clear()
    api.reset_workspaces()


def test_share_project_with_viewer_and_editor(google):
    ann = sign_in("ann@example.com")
    bob = sign_in("bob@example.com")
    pid = ann.post("/api/projects", json={"name": "Ann's"}).json()["id"]
    ann.post(f"/api/projects/{pid}/pages", json={"title": "Second"})
    ann.post("/api/projects", json={"name": "Private"})

    # Only the owner can share, and only with an allowed domain.
    assert ann.post(f"/api/projects/{pid}/shares", json={"email": "x@other.org"}).status_code == 400
    r = ann.post(f"/api/projects/{pid}/shares", json={"email": "Bob@example.com", "role": "view"}).json()
    share_id = r["share"]["id"]
    assert r["warnings"] == [] and [s["email"] for s in r["shares"]] == ["bob@example.com"]
    # Someone who has not signed in yet gets the share when they do.
    note = ann.post(f"/api/projects/{pid}/shares", json={"email": "cy@example.com"}).json()["note"]
    assert "not signed in" in note

    shared = bob.get("/api/shared").json()
    assert [(s["name"], s["role"], s["owner_email"]) for s in shared] == [("Ann's", "view", "ann@example.com")]
    h = {"X-Wayfinder-Share": str(share_id)}
    assert bob.get(f"/api/shared/{share_id}", headers=h).json()["project_id"] == pid
    detail = bob.get(f"/api/projects/{pid}", headers=h).json()
    assert detail["name"] == "Ann's" and detail["share"]["role"] == "view"
    # The share reaches this project alone, and a viewer cannot change it.
    assert [p["name"] for p in bob.get("/api/projects", headers=h).json()] == ["Ann's"]
    assert bob.get(f"/api/projects/{pid + 1}", headers=h).status_code == 404
    page_id = detail["pages"][0]["id"]
    assert bob.patch(f"/api/pages/{page_id}", headers=h, json={"title": "No"}).status_code == 403
    assert bob.post(f"/api/projects/{pid}/bookmarks", headers=h,
                    json={"name": "b", "refinements": {}}).status_code == 403
    assert bob.delete(f"/api/projects/{pid}", headers=h).status_code == 403
    assert bob.post(f"/api/projects/{pid}/shares", headers=h, json={"email": "d@example.com"}).status_code == 403
    assert bob.get("/api/datasets", headers=h).status_code in (200, 403)
    # Without the header Bob is in his own workspace.
    assert bob.get("/api/projects").json() == []
    # Someone else cannot use Bob's share.
    cy = sign_in("cy@example.com")
    assert cy.get(f"/api/projects/{pid}", headers=h).status_code == 404

    # An editor can change pages and add bookmarks.
    ann.post(f"/api/projects/{pid}/shares", json={"email": "bob@example.com", "role": "edit"})
    assert bob.patch(f"/api/pages/{page_id}", headers=h, json={"title": "Renamed"}).json()["title"] == "Renamed"
    assert bob.post(f"/api/projects/{pid}/bookmarks", headers=h,
                    json={"name": "b", "refinements": {}}).status_code == 200
    assert bob.get("/api/projects", headers=h).json()[0]["name"] == "Ann's"  # not a rename right

    # Removing the share ends access.
    assert bob.delete(f"/api/shares/{share_id}").status_code == 404  # only the owner
    assert ann.delete(f"/api/shares/{share_id}").status_code == 200
    assert bob.get(f"/api/projects/{pid}", headers=h).status_code == 404
    assert bob.get("/api/shared").json() == []
    # Deleting the project removes its shares.
    ann.delete(f"/api/projects/{pid}")
    assert cy.get("/api/shared").json() == []


def test_share_grants_read_on_samples_only_where_source_is_readable():
    from google.api_core.exceptions import Forbidden
    from wayfinder.sharing import check_source_access, grant_sample_read, revoke_sample_read

    class Policy:
        def __init__(self):
            self.bindings = []

    class System:
        def __init__(self):
            self.policies = {}

        def get_iam_policy(self, table):
            return self.policies.setdefault(table, Policy())

        def set_iam_policy(self, table, policy):
            self.policies[table] = policy

    class Wh:
        def get_table(self, table_id):
            if "secret" in table_id:
                raise Forbidden("no")

        def can_read_uri(self, uri):
            if "private" in uri:
                raise Forbidden("no")

    wh = Wh()
    assert check_source_access(wh, {"id": "p.d.t"}) is None
    assert "p.secret.t" in check_source_access(wh, {"id": "p.secret.t"})
    assert check_source_access(wh, {"id": "x", "source_uri": "gs://b/*.csv"}) is None
    assert "gs://private/a.csv" in check_source_access(wh, {"id": "x", "source_uri": "gs://private/a.csv"})

    system = System()
    grant_sample_read(system, "p.w.s", "bob@example.com")
    grant_sample_read(system, "p.w.s", "bob@example.com")
    grant_sample_read(system, "p.w.s", "cy@example.com")
    (binding,) = system.policies["p.w.s"].bindings
    assert binding["role"] == "roles/bigquery.dataViewer"
    assert binding["members"] == {"user:bob@example.com", "user:cy@example.com"}
    revoke_sample_read(system, "p.w.s", "bob@example.com")
    revoke_sample_read(system, "p.w.s", "cy@example.com")
    assert system.policies["p.w.s"].bindings == []


def test_sheets_errors_get_advice():
    from wayfinder.bq import explain_error

    msg = "403 Access Denied: BigQuery BigQuery: Permission denied while getting Drive credentials."
    assert explain_error(msg).startswith("This table reads a Google Sheet") and msg in explain_error(msg)
    assert explain_error("Not found: Table x") == "Not found: Table x"
