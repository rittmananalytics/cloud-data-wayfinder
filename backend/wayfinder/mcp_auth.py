"""How an AI assistant gets access to Wayfinder for one signed-in user (OAuth 2.1, as MCP asks for).

The assistant registers itself, sends the person to Wayfinder to sign in and agree, and
gets a token that works as that person, for the MCP server only. Codes and tokens are
stored as hashes. With no sign-in (``WAYFINDER_AUTH=none``) none of this is used.
"""

from __future__ import annotations

import html
import json
import secrets
import time
from collections.abc import Awaitable, Callable
from typing import Any
from urllib.parse import quote, urlparse

import anyio.to_thread
from fastapi import APIRouter, Depends, HTTPException
from mcp.server.auth.handlers.authorize import AuthorizationHandler
from mcp.server.auth.handlers.register import RegistrationHandler
from mcp.server.auth.handlers.revoke import RevocationHandler
from mcp.server.auth.handlers.token import TokenHandler
from mcp.server.auth.middleware.client_auth import ClientAuthenticator
from mcp.server.auth.provider import (AccessToken, AuthorizationCode, AuthorizationParams, AuthorizeError,
                                      RefreshToken, RegistrationError, TokenError, construct_redirect_uri)
from mcp.server.auth.settings import ClientRegistrationOptions
from mcp.server.transport_security import RequestBodyLimitMiddleware
from mcp.shared.auth import InvalidRedirectUriError, OAuthClientInformationFull, OAuthToken
from pydantic import AnyUrl
from starlette.requests import Request
from starlette.responses import HTMLResponse, JSONResponse, RedirectResponse, Response
from starlette.routing import Route, request_response

from . import api as core
from .db import Database
from .embed import RateLimit
from .users import Cipher, User, _hash

CODE_SECONDS = 300
REQUEST_SECONDS = 1200  # to sign in with Google and read the page
ACCESS_SECONDS = 3600
REFRESH_SECONDS = 30 * 86400
GRACE_SECONDS = 60      # a refresh token still works this long after use, in case the reply was lost
UNUSED_CLIENT_SECONDS = 86400
MAX_BODY = 64 * 1024
LOOPBACK = ("localhost", "127.0.0.1", "[::1]", "::1")
APP_SCHEMES = ("cursor", "vscode", "vscode-insiders", "windsurf")  # desktop apps that take the reply themselves

SCHEMA = """
CREATE TABLE IF NOT EXISTS wf_mcp_clients (
    id TEXT PRIMARY KEY,
    info TEXT NOT NULL,                -- encrypted registration, with the client's secret
    created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS wf_mcp_requests (
    id_hash TEXT PRIMARY KEY,
    kind TEXT NOT NULL,                -- ask (waiting for the person) or code (agreed)
    client_id TEXT NOT NULL,
    user_id INTEGER,
    data TEXT NOT NULL,
    expires_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS wf_mcp_grants (
    id TEXT PRIMARY KEY,               -- one assistant connected by one user
    user_id INTEGER NOT NULL,
    client_id TEXT NOT NULL,
    name TEXT DEFAULT '',
    resource TEXT NOT NULL,
    created_at BIGINT NOT NULL,
    last_used BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS wf_mcp_tokens (
    token_hash TEXT PRIMARY KEY,
    kind TEXT NOT NULL,                -- access or refresh
    grant_id TEXT NOT NULL,
    expires_at BIGINT NOT NULL,
    used_at BIGINT                     -- when a refresh token was exchanged for a new one
);
"""


def now() -> int:
    return int(time.time())


class AssistantStore:
    def __init__(self, db: Database) -> None:
        self.db = db
        db.script(SCHEMA)

    # Registered assistants

    def _cipher(self) -> Cipher:
        return Cipher(core.get_settings().secret_key)

    def add_client(self, info: OAuthClientInformationFull) -> None:
        self.prune()
        self.db.execute("INSERT INTO wf_mcp_clients (id, info, created_at) VALUES (?, ?, ?)",
                        (info.client_id, self._cipher().encrypt(info.model_dump_json(exclude_none=True)), now()))

    def client(self, client_id: str) -> dict[str, Any] | None:
        rows = self.db.execute("SELECT info FROM wf_mcp_clients WHERE id = ?", (client_id,))
        return json.loads(self._cipher().decrypt(rows[0]["info"])) if rows else None

    def prune(self) -> None:
        """Forget what has expired, and assistants that registered but were never connected."""
        t = now()
        self.db.execute("DELETE FROM wf_mcp_requests WHERE expires_at < ?", (t,))
        self.db.execute("DELETE FROM wf_mcp_tokens WHERE expires_at < ?", (t,))
        self.db.execute("DELETE FROM wf_mcp_grants WHERE created_at < ? AND id NOT IN "
                        "(SELECT grant_id FROM wf_mcp_tokens)", (t - UNUSED_CLIENT_SECONDS,))
        self.db.execute("DELETE FROM wf_mcp_clients WHERE created_at < ? AND id NOT IN "
                        "(SELECT client_id FROM wf_mcp_grants)", (t - UNUSED_CLIENT_SECONDS,))

    # Requests for access, and the codes given when the person agrees

    def add_request(self, kind: str, client_id: str, user_id: int | None, data: dict[str, Any], seconds: int) -> str:
        key = secrets.token_urlsafe(32)
        self.db.execute("INSERT INTO wf_mcp_requests (id_hash, kind, client_id, user_id, data, expires_at) "
                        "VALUES (?, ?, ?, ?, ?, ?)",
                        (_hash(key), kind, client_id, user_id, json.dumps(data), now() + seconds))
        return key

    def request(self, kind: str, key: str) -> dict[str, Any] | None:
        rows = self.db.execute("SELECT * FROM wf_mcp_requests WHERE id_hash = ? AND kind = ? AND expires_at >= ?",
                               (_hash(key), kind, now()))
        return {**rows[0], "data": json.loads(rows[0]["data"])} if rows else None

    def bind_request(self, key: str, user_id: int, data: dict[str, Any]) -> None:
        self.db.execute("UPDATE wf_mcp_requests SET user_id = ?, data = ? WHERE id_hash = ?",
                        (user_id, json.dumps(data), _hash(key)))

    def take_request(self, kind: str, key: str) -> bool:
        """Use a request or code up. False when another call already has."""
        return bool(self.db.execute("DELETE FROM wf_mcp_requests WHERE id_hash = ? AND kind = ? RETURNING id_hash",
                                    (_hash(key), kind)))

    # Connections and their tokens

    def add_grant(self, user_id: int, client_id: str, name: str, resource: str) -> str:
        grant = secrets.token_urlsafe(16)
        self.db.execute("INSERT INTO wf_mcp_grants (id, user_id, client_id, name, resource, created_at, last_used) "
                        "VALUES (?, ?, ?, ?, ?, ?, ?)", (grant, user_id, client_id, name, resource, now(), now()))
        return grant

    def grant(self, grant_id: str) -> dict[str, Any] | None:
        rows = self.db.execute("SELECT * FROM wf_mcp_grants WHERE id = ?", (grant_id,))
        return rows[0] if rows else None

    def grants(self, user_id: int) -> list[dict[str, Any]]:
        return self.db.execute(
            "SELECT id, name, created_at, last_used FROM wf_mcp_grants WHERE user_id = ? AND id IN "
            "(SELECT grant_id FROM wf_mcp_tokens WHERE expires_at >= ?) ORDER BY last_used DESC", (user_id, now()))

    def end_grant(self, grant_id: str) -> None:
        self.db.execute("DELETE FROM wf_mcp_tokens WHERE grant_id = ?", (grant_id,))
        self.db.execute("DELETE FROM wf_mcp_grants WHERE id = ?", (grant_id,))

    def issue(self, grant_id: str) -> OAuthToken:
        t = now()
        made = {}
        for kind, seconds in (("access", ACCESS_SECONDS), ("refresh", REFRESH_SECONDS)):
            made[kind] = secrets.token_urlsafe(32)
            self.db.execute("INSERT INTO wf_mcp_tokens (token_hash, kind, grant_id, expires_at) VALUES (?, ?, ?, ?)",
                            (_hash(made[kind]), kind, grant_id, t + seconds))
        return OAuthToken(access_token=made["access"], token_type="Bearer", expires_in=ACCESS_SECONDS,
                          refresh_token=made["refresh"])

    def token(self, kind: str, token: str) -> dict[str, Any] | None:
        """A token with its connection, or None if it is unknown or has expired."""
        rows = self.db.execute(
            "SELECT t.token_hash, t.expires_at, t.used_at, g.id AS grant_id, g.user_id, g.client_id, g.resource, "
            "g.last_used FROM wf_mcp_tokens t JOIN wf_mcp_grants g ON g.id = t.grant_id "
            "WHERE t.token_hash = ? AND t.kind = ? AND t.expires_at >= ?", (_hash(token), kind, now()))
        return rows[0] if rows else None

    def use_refresh(self, token: str) -> None:
        self.db.execute("UPDATE wf_mcp_tokens SET used_at = ? WHERE token_hash = ? AND used_at IS NULL",
                        (now(), _hash(token)))

    def touch(self, row: dict[str, Any]) -> None:
        if row["last_used"] < now() - 60:
            self.db.execute("UPDATE wf_mcp_grants SET last_used = ? WHERE id = ?", (now(), row["grant_id"]))


_store: list[AssistantStore] = []


def get_store() -> AssistantStore:
    db = core.get_system().db
    if not _store or _store[0].db is not db:
        _store[:] = [AssistantStore(db)]
    return _store[0]


# Addresses

def base_url(request: Request) -> str:
    return (core.get_settings().public_url or str(request.base_url)).rstrip("/")


def mcp_url(request: Request) -> str:
    return f"{base_url(request)}/mcp"


def enabled() -> bool:
    return core.effective_settings().mcp == "on"


class Client(OAuthClientInformationFull):
    """A registered assistant. A desktop app may use any free port for its reply address."""

    def validate_redirect_uri(self, redirect_uri: AnyUrl | None) -> AnyUrl:
        try:
            return super().validate_redirect_uri(redirect_uri)
        except InvalidRedirectUriError:
            if redirect_uri is not None and redirect_uri.scheme == "http" and redirect_uri.host in LOOPBACK:
                for known in self.redirect_uris or []:
                    if (known.scheme, known.host, known.path, known.query) == \
                            (redirect_uri.scheme, redirect_uri.host, redirect_uri.path, redirect_uri.query):
                        return redirect_uri
            raise

    def validate_scope(self, requested_scope: str | None) -> list[str] | None:
        return None  # access is all or nothing, so scopes are ignored


def check_reply_address(uri: AnyUrl) -> None:
    ok = uri.scheme == "https" or uri.scheme in APP_SCHEMES or (uri.scheme == "http" and uri.host in LOOPBACK)
    if not ok or uri.fragment or uri.username or uri.password:
        raise RegistrationError("invalid_redirect_uri", f"This reply address is not allowed: {uri}")


class Provider:
    """What the MCP library's OAuth endpoints call. Database work runs in a thread."""

    def __init__(self, base: str) -> None:
        self.base = base
        self.resource = f"{base}/mcp"

    async def get_client(self, client_id: str) -> Client | None:
        info = await anyio.to_thread.run_sync(get_store().client, client_id)
        return Client.model_validate(info) if info else None

    async def register_client(self, client_info: OAuthClientInformationFull) -> None:
        for uri in client_info.redirect_uris or []:
            check_reply_address(uri)
        await anyio.to_thread.run_sync(get_store().add_client, client_info)

    async def authorize(self, client: OAuthClientInformationFull, params: AuthorizationParams) -> str:
        if params.resource and params.resource.rstrip("/") != self.resource:
            raise AuthorizeError("invalid_target", f"This server only gives access to {self.resource}")
        data = {"redirect_uri": str(params.redirect_uri), "explicit": params.redirect_uri_provided_explicitly,
                "challenge": params.code_challenge, "state": params.state, "resource": self.resource,
                "name": client_name(client)}
        key = await anyio.to_thread.run_sync(
            lambda: get_store().add_request("ask", client.client_id, None, data, REQUEST_SECONDS))
        return f"{self.base}/oauth/consent?request={key}"

    async def load_authorization_code(self, client: OAuthClientInformationFull, code: str) -> AuthorizationCode | None:
        row = await anyio.to_thread.run_sync(get_store().request, "code", code)
        if not row:
            return None
        d = row["data"]
        return AuthorizationCode(code=code, scopes=[], expires_at=row["expires_at"], client_id=row["client_id"],
                                 code_challenge=d["challenge"], redirect_uri=AnyUrl(d["redirect_uri"]),
                                 redirect_uri_provided_explicitly=d["explicit"], resource=d["resource"],
                                 subject=str(row["user_id"]))

    async def exchange_authorization_code(self, client: OAuthClientInformationFull,
                                          code: AuthorizationCode) -> OAuthToken:
        def run() -> OAuthToken:
            store = get_store()
            if not store.take_request("code", code.code):
                raise TokenError("invalid_grant", "This code has already been used")
            grant = store.add_grant(int(code.subject or 0), code.client_id, client_name(client), code.resource or "")
            return store.issue(grant)

        return await anyio.to_thread.run_sync(run)

    async def load_refresh_token(self, client: OAuthClientInformationFull, token: str) -> RefreshToken | None:
        def run() -> RefreshToken | None:
            store = get_store()
            row = store.token("refresh", token)
            if not row or row["client_id"] != client.client_id:
                return None
            if row["used_at"] is not None and row["used_at"] < now() - GRACE_SECONDS:
                store.end_grant(row["grant_id"])  # used twice: someone may have copied it
                return None
            if not active_user(row["user_id"]):
                return None
            return RefreshToken(token=token, client_id=row["client_id"], scopes=[], expires_at=row["expires_at"],
                                resource=row["resource"], subject=str(row["user_id"]))

        return await anyio.to_thread.run_sync(run)

    async def exchange_refresh_token(self, client: OAuthClientInformationFull, token: RefreshToken,
                                     scopes: list[str]) -> OAuthToken:
        def run() -> OAuthToken:
            store = get_store()
            row = store.token("refresh", token.token)
            if not row:
                raise TokenError("invalid_grant", "This refresh token has ended")
            store.use_refresh(token.token)
            return store.issue(row["grant_id"])

        return await anyio.to_thread.run_sync(run)

    async def load_access_token(self, token: str) -> AccessToken | None:
        row = await anyio.to_thread.run_sync(get_store().token, "access", token)
        return AccessToken(token=token, client_id=row["client_id"], scopes=[], expires_at=row["expires_at"],
                           resource=row["resource"], subject=str(row["user_id"])) if row else None

    async def revoke_token(self, token: AccessToken | RefreshToken) -> None:
        def run() -> None:
            store = get_store()
            row = store.token("access", token.token) or store.token("refresh", token.token)
            if row:
                store.end_grant(row["grant_id"])

        await anyio.to_thread.run_sync(run)


def client_name(client: OAuthClientInformationFull) -> str:
    return " ".join((client.client_name or "").split())[:80] or "An assistant with no name"


def active_user(user_id: int) -> User | None:
    user = core.get_system().get_user(user_id)
    return user if user and not user.disabled else None


def bearer_user(request: Request) -> User | None:
    """The user a request to the MCP server works as, from its token."""
    scheme, _, token = request.headers.get("authorization", "").partition(" ")
    if scheme.lower() != "bearer" or not token:
        return None
    row = get_store().token("access", token.strip())
    if not row or row["resource"] != mcp_url(request):
        return None
    get_store().touch(row)
    return active_user(row["user_id"])


# The page where the person agrees

PAGE = """<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>{title} - Cloud Data Wayfinder</title><link rel="icon" href="/favicon.svg">
<style>
body{{margin:0;min-height:100vh;display:grid;place-items:center;background:#F1F2F8;color:#181B25;
font:16px/1.5 Inter,"Segoe UI",system-ui,sans-serif}}
main{{box-sizing:border-box;width:min(480px,calc(100vw - 32px));margin:32px 0;padding:32px;background:#fff;
border:1px solid #E1E1E9}}
h1{{margin:0 0 12px;font-size:24px;line-height:1.25;overflow-wrap:anywhere}}
p{{margin:0 0 16px}} ul{{margin:0 0 20px;padding-left:20px}} li{{margin:4px 0}}
.quiet{{color:#4F5564;font-size:14px;overflow-wrap:anywhere}}
form{{display:flex;gap:12px;margin-top:24px}}
button{{font:inherit;font-weight:500;padding:10px 20px;border:1px solid #D3D4DF;background:#fff;
color:inherit;cursor:pointer}} button.yes{{background:#4F60FF;border-color:#4F60FF;color:#fff}}
button:focus-visible{{outline:3px solid #C9CEFF;outline-offset:2px}}
</style></head><body><main>{body}</main></body></html>"""


def page(title: str, body: str, status: int = 200) -> HTMLResponse:
    return HTMLResponse(PAGE.format(title=html.escape(title), body=body), status_code=status,
                        headers={"Cache-Control": "no-store", "Referrer-Policy": "no-referrer"})


def problem(message: str, status: int = 400) -> HTMLResponse:
    return page("Not connected", f"<h1>The assistant was not connected</h1><p>{html.escape(message)}</p>"
                "<p class=\"quiet\">Go back to the assistant and connect again.</p>", status)


def _session_user(request: Request) -> User | None:
    try:
        return core.current_user(request)
    except HTTPException:
        return None


EXPIRED = "This request has expired or was already answered."


async def consent(request: Request) -> Response:
    if request.method == "POST":
        form = dict(await request.form())
        return await anyio.to_thread.run_sync(_answer, request, form)
    return await anyio.to_thread.run_sync(_ask, request)


def _ask(request: Request) -> Response:
    key = request.query_params.get("request", "")
    ask = get_store().request("ask", key)
    if not ask:
        return problem(EXPIRED)
    user = _session_user(request)
    if not user:
        return RedirectResponse(f"/?next={quote(f'/oauth/consent?request={key}', safe='')}", 303)
    d = {**ask["data"], "form": secrets.token_urlsafe(24)}
    get_store().bind_request(key, user.id, d)
    target = urlparse(d["redirect_uri"])
    where = "an app on this computer" if target.hostname in LOOPBACK or target.scheme in APP_SCHEMES \
        else target.hostname or ""
    e = html.escape
    return page("Connect an assistant", f"""<h1>Let {e(d['name'])} use Wayfinder?</h1>
<p>It will work as you, with the same access to data. It can:</p>
<ul><li>find, read and query your data sets</li><li>add data sets from BigQuery and Cloud Storage</li>
<li>change wrangling steps and publish new data sets</li><li>create and change your dashboards, and change and run your flows</li>
<li>delete your dashboards and flows, and tables you published from Wayfinder</li></ul>
<p>The assistant sends what it reads to the company that runs it.</p>
<p class="quiet">Access goes to <strong>{e(where)}</strong>. Continue only if you started this yourself.<br>
Signed in as {e(user.email)}. You can disconnect it at any time from your account menu.</p>
<form method="post" action="/oauth/consent"><input type="hidden" name="request" value="{e(key)}">
<input type="hidden" name="form" value="{e(d['form'])}">
<button class="yes" name="answer" value="allow">Allow</button>
<button name="answer" value="deny">Cancel</button></form>""")


def _answer(request: Request, form: dict[str, Any]) -> Response:
    key = str(form.get("request") or "")
    store = get_store()
    ask = store.request("ask", key)
    user = _session_user(request)
    if not ask:
        return problem(EXPIRED)
    d = ask["data"]
    # The form's secret and the person must match the page that was shown.
    if not user or ask["user_id"] != user.id or not secrets.compare_digest(str(form.get("form") or ""), d.get("form", " ")):
        return problem("This page is out of date.", 403)
    if not store.take_request("ask", key):
        return problem(EXPIRED)
    reply: dict[str, str | None] = {"state": d["state"], "iss": base_url(request)}
    if form.get("answer") == "allow":
        reply["code"] = store.add_request("code", ask["client_id"], user.id, d, CODE_SECONDS)
    else:
        reply.update(error="access_denied", error_description="The person did not allow access")
    return RedirectResponse(construct_redirect_uri(d["redirect_uri"], **reply), 303,
                            headers={"Cache-Control": "no-store"})


# Endpoints for the assistant

registrations = RateLimit(30)
attempts = RateLimit(300)


async def authorize(request: Request) -> Response:
    base = base_url(request)
    r = await AuthorizationHandler(Provider(base)).handle(request)
    location = r.headers.get("location")
    if not location:
        try:
            message = json.loads(bytes(r.body)).get("error_description") or ""
        except ValueError:
            message = ""
        return problem(message or "The assistant sent a request that Wayfinder could not read.")
    if not location.startswith(f"{base}/oauth/consent?"):
        r.headers["location"] = construct_redirect_uri(location, iss=base)  # an error, sent back to the assistant
    return r


async def token(request: Request) -> Response:
    if not attempts.allow("token"):
        return JSONResponse({"error": "temporarily_unavailable"}, 429)
    provider = Provider(base_url(request))
    return await TokenHandler(provider, ClientAuthenticator(provider)).handle(request)  # type: ignore[arg-type]


async def register(request: Request) -> Response:
    if not registrations.allow("register"):
        return JSONResponse({"error": "temporarily_unavailable"}, 429)
    options = ClientRegistrationOptions(enabled=True)
    return await RegistrationHandler(Provider(base_url(request)), options=options).handle(request)  # type: ignore[arg-type]


async def revoke(request: Request) -> Response:
    provider = Provider(base_url(request))
    return await RevocationHandler(provider, ClientAuthenticator(provider)).handle(request)  # type: ignore[arg-type]


async def server_metadata(request: Request) -> Response:
    base = base_url(request)
    methods = ["client_secret_post", "client_secret_basic", "none"]
    return JSONResponse({
        "issuer": base,
        "authorization_endpoint": f"{base}/oauth/authorize",
        "token_endpoint": f"{base}/oauth/token",
        "registration_endpoint": f"{base}/oauth/register",
        "revocation_endpoint": f"{base}/oauth/revoke",
        "response_types_supported": ["code"],
        "grant_types_supported": ["authorization_code", "refresh_token"],
        "code_challenge_methods_supported": ["S256"],
        "token_endpoint_auth_methods_supported": methods,
        "revocation_endpoint_auth_methods_supported": methods,
        "authorization_response_iss_parameter_supported": True,
    })


async def resource_metadata(request: Request) -> Response:
    base = base_url(request)
    return JSONResponse({"resource": f"{base}/mcp", "authorization_servers": [base],
                         "bearer_methods_supported": ["header"], "resource_name": "Cloud Data Wayfinder"})


def _open(handler: Callable[[Request], Awaitable[Response]]) -> Any:
    """Not found unless the MCP server is on and people sign in."""
    async def run(request: Request) -> Response:
        if not core.get_settings().multi_user or not await anyio.to_thread.run_sync(enabled):
            return JSONResponse({"detail": "Not found"}, 404)
        return await handler(request)

    return RequestBodyLimitMiddleware(request_response(run), MAX_BODY)


ROUTES = [
    Route("/oauth/authorize", _open(authorize), methods=["GET", "POST"]),
    Route("/oauth/consent", _open(consent), methods=["GET", "POST"]),
    Route("/oauth/token", _open(token), methods=["POST"]),
    Route("/oauth/register", _open(register), methods=["POST"]),
    Route("/oauth/revoke", _open(revoke), methods=["POST"]),
    Route("/.well-known/oauth-authorization-server", _open(server_metadata), methods=["GET"]),
    Route("/.well-known/oauth-protected-resource", _open(resource_metadata), methods=["GET"]),
    Route("/.well-known/oauth-protected-resource/mcp", _open(resource_metadata), methods=["GET"]),
    Route("/.well-known/oauth-protected-resource/mcp/", _open(resource_metadata), methods=["GET"]),
]


# For the person: the assistants they connected

router = APIRouter()


@router.get("/api/assistants")
def list_assistants(user: User = Depends(core.current_user)) -> list[dict[str, Any]]:
    return get_store().grants(user.id) if core.get_settings().multi_user else []


@router.delete("/api/assistants/{grant_id}")
def disconnect_assistant(grant_id: str, user: User = Depends(core.current_user)) -> dict[str, str]:
    grant = get_store().grant(grant_id)
    if not grant or grant["user_id"] != user.id:
        raise HTTPException(404, "This assistant is not connected")
    get_store().end_grant(grant_id)
    return {"status": "disconnected"}
