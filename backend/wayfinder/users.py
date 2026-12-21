"""Users, sign-in sessions and administrator settings.

With ``WAYFINDER_AUTH=google`` each user signs in with Google. Wayfinder keeps
the user's Google refresh token (encrypted) and uses it to read BigQuery and
Cloud Storage with that user's own access. With the default ``none`` there is
one local user, who is an administrator.
"""

from __future__ import annotations

import base64
import hashlib
import secrets
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Any
from urllib.parse import urlencode

from .config import Settings
from .db import Database

SESSION_COOKIE = "wf_session"
STATE_COOKIE = "wf_oauth_state"
SESSION_DAYS = 30

GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token"
# Sign-in identity, plus BigQuery and read-only Cloud Storage with the user's own access.
DATA_SCOPES = [
    "https://www.googleapis.com/auth/bigquery",
    "https://www.googleapis.com/auth/devstorage.read_only",
]
# Optional: BigQuery needs it to read external tables over Google Sheets or Drive files.
DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.readonly"
SCOPES = ["openid", "email", "profile", *DATA_SCOPES, DRIVE_SCOPE]

SCHEMA = """
CREATE TABLE IF NOT EXISTS wf_users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL UNIQUE,
    name TEXT DEFAULT '',
    picture TEXT DEFAULT '',
    role TEXT DEFAULT 'user',          -- admin or user
    disabled INTEGER DEFAULT 0,
    refresh_token TEXT DEFAULT '',     -- encrypted Google refresh token
    created_at TEXT,
    last_login TEXT
);
CREATE TABLE IF NOT EXISTS wf_sessions (
    token_hash TEXT PRIMARY KEY,       -- SHA-256 of the cookie value
    user_id INTEGER NOT NULL,
    created_at TEXT,
    expires_at TEXT
);
CREATE TABLE IF NOT EXISTS wf_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT,
    updated_by TEXT DEFAULT ''
);
CREATE TABLE IF NOT EXISTS wf_shares (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    owner_id INTEGER NOT NULL,         -- the user whose project it is
    project_id INTEGER NOT NULL,       -- id in the owner's store
    email TEXT NOT NULL,               -- who it is shared with
    role TEXT DEFAULT 'view',          -- view or edit
    created_at TEXT,
    UNIQUE (owner_id, project_id, email)
);
CREATE TABLE IF NOT EXISTS wf_dataset_views (
    user_id INTEGER NOT NULL,
    dataset_id TEXT NOT NULL,          -- table id, shared across user catalogs
    views INTEGER DEFAULT 0,
    last_viewed TEXT,
    PRIMARY KEY (user_id, dataset_id)
);
"""


class AuthError(Exception):
    pass


@dataclass(frozen=True)
class User:
    id: int
    email: str
    name: str = ""
    picture: str = ""
    role: str = "user"
    disabled: bool = False
    access: str = ""  # changes when the user signs in with Google again

    @property
    def is_admin(self) -> bool:
        return self.role == "admin"

    @property
    def schema(self) -> str:
        """Where this user's metadata lives. User 1 keeps the original store, so an
        existing single-user install carries over to its first administrator."""
        return "" if self.id == 1 else f"u{self.id}"

    @property
    def suffix(self) -> str:
        """Added to the user's working, output and Dataform workspace names."""
        return "" if self.id == 1 else f"_u{self.id}"

    def public(self) -> dict[str, Any]:
        return {"id": self.id, "email": self.email, "name": self.name, "picture": self.picture,
                "role": self.role, "disabled": self.disabled}


LOCAL_USER = User(id=1, email="local", name="Local user", role="admin")


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _iso(t: datetime) -> str:
    return t.isoformat(timespec="seconds")


def _hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


class Cipher:
    """Encrypts refresh tokens with a key derived from WAYFINDER_SECRET_KEY."""

    def __init__(self, secret_key: str) -> None:
        if len(secret_key) < 16:
            raise AuthError("Set WAYFINDER_SECRET_KEY to a random string of at least 16 characters")
        from cryptography.fernet import Fernet

        key = base64.urlsafe_b64encode(hashlib.sha256(secret_key.encode()).digest())
        self._f = Fernet(key)

    def encrypt(self, text: str) -> str:
        return self._f.encrypt(text.encode()).decode()

    def decrypt(self, token: str) -> str:
        return self._f.decrypt(token.encode()).decode()


def _user(row: dict[str, Any]) -> User:
    return User(id=int(row["id"]), email=row["email"], name=row["name"] or "",
                picture=row["picture"] or "", role=row["role"] or "user",
                disabled=bool(row["disabled"]),
                access=_hash(row["refresh_token"])[:16] if row["refresh_token"] else "")


class SystemStore:
    def __init__(self, db: Database) -> None:
        self.db = db
        db.script(SCHEMA)

    # Users

    def get_user(self, user_id: int) -> User | None:
        rows = self.db.execute("SELECT * FROM wf_users WHERE id = ?", (user_id,))
        return _user(rows[0]) if rows else None

    def find_user(self, email: str) -> User | None:
        rows = self.db.execute("SELECT * FROM wf_users WHERE email = ?", (email.lower(),))
        return _user(rows[0]) if rows else None

    def list_users(self) -> list[dict[str, Any]]:
        rows = self.db.execute(
            "SELECT id, email, name, picture, role, disabled, created_at, last_login "
            "FROM wf_users ORDER BY id")
        return [{**r, "disabled": bool(r["disabled"])} for r in rows]

    def count_admins(self) -> int:
        return int(self.db.execute(
            "SELECT COUNT(*) AS n FROM wf_users WHERE role = 'admin' AND disabled = 0")[0]["n"])

    def sign_in(self, email: str, name: str, picture: str, refresh_token: str,
                admin_emails: list[str]) -> User:
        """Create or update the user after Google sign-in. ``refresh_token`` is
        already encrypted, or empty to keep the stored one."""
        email = email.lower()
        now = _iso(_now())
        existing = self.find_user(email)
        if existing is None:
            first = not self.db.execute("SELECT id FROM wf_users LIMIT 1")
            role = "admin" if email in admin_emails or (first and not admin_emails) else "user"
            self.db.insert(
                "INSERT INTO wf_users (email, name, picture, role, refresh_token, created_at, "
                "last_login) VALUES (?, ?, ?, ?, ?, ?, ?)",
                (email, name, picture, role, refresh_token, now, now))
        else:
            fields: dict[str, Any] = {"name": name, "picture": picture, "last_login": now}
            if refresh_token:
                fields["refresh_token"] = refresh_token
            if email in admin_emails:
                fields["role"] = "admin"
            sets = ", ".join(f"{k} = :{k}" for k in fields)
            self.db.execute(f"UPDATE wf_users SET {sets} WHERE id = :_id", {**fields, "_id": existing.id})
        user = self.find_user(email)
        assert user is not None
        return user

    def refresh_token(self, user_id: int) -> str:
        rows = self.db.execute("SELECT refresh_token FROM wf_users WHERE id = ?", (user_id,))
        return rows[0]["refresh_token"] if rows else ""

    def update_user(self, user_id: int, role: str | None = None, disabled: bool | None = None) -> None:
        if role is not None:
            self.db.execute("UPDATE wf_users SET role = ? WHERE id = ?", (role, user_id))
        if disabled is not None:
            self.db.execute("UPDATE wf_users SET disabled = ? WHERE id = ?", (int(disabled), user_id))
            if disabled:
                self.db.execute("DELETE FROM wf_sessions WHERE user_id = ?", (user_id,))

    # Sessions

    def create_session(self, user_id: int) -> str:
        token = secrets.token_urlsafe(32)
        now = _now()
        self.db.execute(
            "INSERT INTO wf_sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)",
            (_hash(token), user_id, _iso(now), _iso(now + timedelta(days=SESSION_DAYS))))
        return token

    def session_user(self, token: str) -> User | None:
        rows = self.db.execute("SELECT user_id, expires_at FROM wf_sessions WHERE token_hash = ?",
                               (_hash(token),))
        if not rows or rows[0]["expires_at"] < _iso(_now()):
            return None
        return self.get_user(int(rows[0]["user_id"]))

    def end_session(self, token: str) -> None:
        self.db.execute("DELETE FROM wf_sessions WHERE token_hash = ?", (_hash(token),))

    # Administrator settings

    def get_settings(self) -> dict[str, str]:
        return {r["key"]: r["value"] for r in self.db.execute("SELECT key, value FROM wf_settings")}

    def save_settings(self, values: dict[str, str | None], by: str) -> None:
        now = _iso(_now())
        for key, value in values.items():
            if value is None:
                self.db.execute("DELETE FROM wf_settings WHERE key = ?", (key,))
            else:
                self.db.execute(
                    "INSERT INTO wf_settings (key, value, updated_at, updated_by) VALUES (?, ?, ?, ?) "
                    "ON CONFLICT(key) DO UPDATE SET value = excluded.value, "
                    "updated_at = excluded.updated_at, updated_by = excluded.updated_by",
                    (key, value, now, by))


    # Data set views, for Recently viewed (per user) and Most popular (across users)

    def record_dataset_view(self, user_id: int, dataset_id: str) -> None:
        self.db.execute(
            "INSERT INTO wf_dataset_views (user_id, dataset_id, views, last_viewed) VALUES (?, ?, 1, ?) "
            "ON CONFLICT(user_id, dataset_id) DO UPDATE SET views = wf_dataset_views.views + 1, "
            "last_viewed = excluded.last_viewed",
            (user_id, dataset_id, _now().isoformat(timespec="microseconds")))

    def recent_dataset_views(self, user_id: int, limit: int = 50) -> list[str]:
        rows = self.db.execute(
            "SELECT dataset_id FROM wf_dataset_views WHERE user_id = ? "
            "ORDER BY last_viewed DESC, dataset_id LIMIT ?", (user_id, limit))
        return [r["dataset_id"] for r in rows]

    def popular_datasets(self, limit: int = 200) -> list[dict[str, Any]]:
        rows = self.db.execute(
            "SELECT dataset_id, SUM(views) AS views, COUNT(*) AS viewers FROM wf_dataset_views "
            "GROUP BY dataset_id ORDER BY SUM(views) DESC, COUNT(*) DESC, dataset_id LIMIT ?", (limit,))
        return [{"id": r["dataset_id"], "views": int(r["views"]), "viewers": int(r["viewers"])} for r in rows]

    # Projects shared with other users

    def share_project(self, owner_id: int, project_id: int, email: str, role: str) -> dict[str, Any]:
        email = email.strip().lower()
        self.db.execute(
            "INSERT INTO wf_shares (owner_id, project_id, email, role, created_at) VALUES (?, ?, ?, ?, ?) "
            "ON CONFLICT(owner_id, project_id, email) DO UPDATE SET role = excluded.role",
            (owner_id, project_id, email, role, _iso(_now())))
        rows = self.db.execute(
            "SELECT * FROM wf_shares WHERE owner_id = ? AND project_id = ? AND email = ?",
            (owner_id, project_id, email))
        return rows[0]

    def get_share(self, share_id: int) -> dict[str, Any] | None:
        rows = self.db.execute("SELECT * FROM wf_shares WHERE id = ?", (share_id,))
        return rows[0] if rows else None

    def project_shares(self, owner_id: int, project_id: int) -> list[dict[str, Any]]:
        return self.db.execute(
            "SELECT s.id, s.email, s.role, s.created_at, u.name, u.id AS user_id FROM wf_shares s "
            "LEFT JOIN wf_users u ON u.email = s.email "
            "WHERE s.owner_id = ? AND s.project_id = ? ORDER BY s.email", (owner_id, project_id))

    def shared_with(self, email: str) -> list[dict[str, Any]]:
        return self.db.execute(
            "SELECT s.id, s.owner_id, s.project_id, s.role, s.created_at, u.email AS owner_email, "
            "u.name AS owner_name FROM wf_shares s JOIN wf_users u ON u.id = s.owner_id "
            "WHERE s.email = ? AND u.disabled = 0 ORDER BY s.created_at DESC", (email.lower(),))

    def delete_share(self, share_id: int) -> None:
        self.db.execute("DELETE FROM wf_shares WHERE id = ?", (share_id,))

    def delete_project_shares(self, owner_id: int, project_id: int) -> None:
        self.db.execute("DELETE FROM wf_shares WHERE owner_id = ? AND project_id = ?",
                        (owner_id, project_id))


# Google sign-in

def redirect_uri(settings: Settings, base_url: str) -> str:
    return f"{(settings.public_url or base_url).rstrip('/')}/api/auth/callback"


def check_configured(settings: Settings) -> None:
    missing = [name for name, value in (
        ("WAYFINDER_GOOGLE_CLIENT_ID", settings.google_client_id),
        ("WAYFINDER_GOOGLE_CLIENT_SECRET", settings.google_client_secret),
        ("WAYFINDER_SECRET_KEY", settings.secret_key)) if not value]
    if missing:
        raise AuthError(f"Google sign-in is not set up. Missing: {', '.join(missing)}")


def login_url(settings: Settings, redirect: str, state: str, consent: bool) -> str:
    params = {
        "client_id": settings.google_client_id,
        "redirect_uri": redirect,
        "response_type": "code",
        "scope": " ".join(SCOPES),
        "access_type": "offline",
        "include_granted_scopes": "true",
        "state": state,
        # "consent" makes Google issue a new refresh token.
        "prompt": "consent" if consent else "select_account",
    }
    if len(settings.allowed_domains) == 1:
        params["hd"] = settings.allowed_domains[0]
    return f"{GOOGLE_AUTH_URL}?{urlencode(params)}"


def exchange_code(settings: Settings, code: str, redirect: str) -> dict[str, Any]:
    import requests

    resp = requests.post(GOOGLE_TOKEN_URL, data={
        "code": code, "client_id": settings.google_client_id,
        "client_secret": settings.google_client_secret,
        "redirect_uri": redirect, "grant_type": "authorization_code"}, timeout=30)
    if resp.status_code != 200:
        raise AuthError(f"Google sign-in failed: {resp.text[:300]}")
    return resp.json()


def verify_id_token(settings: Settings, token: str) -> dict[str, Any]:
    from google.auth.transport.requests import Request
    from google.oauth2 import id_token

    return id_token.verify_oauth2_token(token, Request(), settings.google_client_id)


def check_allowed(settings: Settings, claims: dict[str, Any]) -> str:
    """Return the user's email if they may sign in; raise AuthError if not."""
    email = (claims.get("email") or "").lower()
    if not email or not claims.get("email_verified"):
        raise AuthError("Your Google account has no verified email address")
    domain = email.rsplit("@", 1)[-1]
    if settings.allowed_domains and domain not in settings.allowed_domains \
            and email not in settings.admin_emails:
        raise AuthError(f"Accounts from {domain} cannot sign in to this Wayfinder")
    granted = set((claims.get("scope") or "").split())
    if granted and not set(DATA_SCOPES) <= granted:
        raise AuthError("Allow Wayfinder to use BigQuery and Cloud Storage when you sign in")
    return email


def user_credentials(settings: Settings, refresh_token: str) -> Any:
    from google.oauth2.credentials import Credentials

    return Credentials(None, refresh_token=refresh_token, token_uri=GOOGLE_TOKEN_URL,
                       client_id=settings.google_client_id,
                       client_secret=settings.google_client_secret)
    # No scopes: a refresh returns every scope the user granted, so tokens from before
    # Drive was added keep working, and gain Drive once the user signs in again.
