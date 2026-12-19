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
