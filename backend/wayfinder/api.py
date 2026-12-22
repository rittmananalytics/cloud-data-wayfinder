"""HTTP API."""

from __future__ import annotations

import base64
import contextlib
import csv
import dataclasses
import io
import json
import logging
import re
import secrets
import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Any, Literal
from urllib.parse import quote, unquote

from fastapi import BackgroundTasks, Depends, FastAPI, File, Form, HTTPException, Query, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, RedirectResponse, Response
from google.api_core import exceptions as google_exceptions
from pydantic import ValidationError, BaseModel, Field

from . import __version__
from . import profiling as prof
from . import assist, llm, uploads
from .analytics import Analyst
from .catalog import Catalog, CatalogError
from .config import (ADMIN_SETTINGS, EMPTY_ALLOWED, ORIGIN, Settings, apply_overrides, clean_origins,
                     get_settings)
from .db import Database, is_postgres
from .explore import Dimension, Explorer, ExploreError, Measure, Refinement
from .meta import MetaStore, page_preview
from .sharing import (ROLES, SharedStore, ShareDenied, check_source_access, grant_sample_read,
                      revoke_sample_read)
from .dataform import DataformError, GoogleDataformRunner
from .transform import Step, TransformError
from .transform_service import Transformer
from . import schedules as sched
from .users import (LOCAL_USER, SESSION_COOKIE, STATE_COOKIE, AuthError, Cipher, SystemStore, User,
                    check_allowed, check_configured, exchange_code, login_url, redirect_uri,
                    user_credentials, verify_id_token)

log = logging.getLogger("wayfinder")

@contextlib.asynccontextmanager
async def _lifespan(_app: FastAPI) -> Any:
    # Check scheduled refreshes every minute while the server runs.
    loop = sched.Loop(lambda: run_schedules()) if get_settings().schedule_loop else None
    if loop:
        loop.start()
    try:
        async with mcp_server.running():
            yield
    finally:
        if loop:
            loop.stop()


app = FastAPI(title="Wayfinder", version=__version__, lifespan=_lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def frame_policy(request: Request, call_next: Any) -> Response:
    """Only the embed page can be shown inside another site, and only on the sites the administrator listed."""
    response = await call_next(request)
    allowed = ["'self'"]
    if request.url.path.rstrip("/") == "/embed":
        settings = effective_settings()
        if settings.embedding == "on":
            allowed += [o for o in settings.embed_origins if ORIGIN.match(o)]
    response.headers["Content-Security-Policy"] = f"frame-ancestors {' '.join(allowed)}"
    return response


@app.exception_handler(google_exceptions.GoogleAPICallError)
def google_error(_request: Any, exc: google_exceptions.GoogleAPICallError) -> JSONResponse:
    """Show BigQuery and Cloud Storage errors (bad file, no access, wrong location) to the user."""
    log.warning("Google API error: %s", exc)
    from .bq import explain_error

    return JSONResponse(status_code=400, content={"detail": explain_error(str(exc.message or exc))})


@app.exception_handler(ShareDenied)
def share_denied(_request: Any, exc: ShareDenied) -> JSONResponse:
    return JSONResponse(status_code=403, content={"detail": str(exc)})


# Users and per-user workspaces

@lru_cache
def get_system() -> SystemStore:
    """Users, sessions and administrator settings, kept in the main metadata store."""
    return SystemStore(Database(get_settings().meta_db))


# Cloud Run can run several copies of the server. Each one reads the administrator's
# settings again after this many seconds, so a change made on one copy reaches them all.
SETTINGS_SECONDS = 5
_settings_cache: list[tuple[float, dict[str, str], Settings]] = []  # when read, saved values, settings
_workspaces: dict[int, tuple[str, "Workspace"]] = {}  # with the Google access it was made with
_shared_workspaces: dict[str, "Workspace"] = {}
_workspace_lock = threading.RLock()


def effective_settings() -> Settings:
    """Environment settings with the administrator's saved values applied."""
    cached = _settings_cache[0] if _settings_cache else None
    if cached and time.monotonic() - cached[0] < SETTINGS_SECONDS:
        return cached[2]
    saved = get_system().get_settings()
    if cached and saved == cached[1]:
        settings = cached[2]
    else:
        if cached:
            reset_workspaces()
        settings = apply_overrides(get_settings(), saved)
    _settings_cache[:] = [(time.monotonic(), saved, settings)]
    return settings


def reset_workspaces() -> None:
    """Drop cached settings and clients, after an administrator changes settings."""
    with _workspace_lock:
        _settings_cache.clear()
        _workspaces.clear()
        _shared_workspaces.clear()
        _shared.pop("system", None)  # the local DuckDB warehouse holds data: keep it


def _drop_workspaces(user_id: int) -> None:
    with _workspace_lock:
        _workspaces.pop(user_id, None)
        for key in [k for k in _shared_workspaces if k.startswith(f"{user_id}:")]:
            _shared_workspaces.pop(key, None)


def current_user(request: Request) -> User:
    if not get_settings().multi_user:
        return LOCAL_USER
    token = request.cookies.get(SESSION_COOKIE)
    user = get_system().session_user(token) if token else None
    if user is None:
        raise HTTPException(401, "Sign in to continue")
    if user.disabled:
        raise HTTPException(403, "Your Wayfinder account is disabled. Ask an administrator.")
    return user


def admin_user(user: User = Depends(current_user)) -> User:
    if not user.is_admin:
        raise HTTPException(403, "Only administrators can do this")
    return user


@dataclass
class Workspace:
    catalog: Catalog
    explorer: Explorer
    transformer: Transformer
    share: dict[str, Any] | None = None  # set when working on a project shared with this user


_shared: dict[str, Any] = {}


def _local_warehouse(settings: Settings) -> Any:
    """Local mode has one DuckDB warehouse, shared by every user."""
    if "local" not in _shared:
        from .local import LocalWarehouse

        wh = LocalWarehouse(settings.gcp_project, settings.local_db, settings.local_gcs_dir)
        if settings.local_seed:
            with open(settings.local_seed) as f:
                wh.run_script(f.read(), settings.gcp_project or "local")
        _shared["local"] = wh
    return _shared["local"]


def _warehouse(settings: Settings, user: User) -> Any:
    if settings.warehouse == "local":
        return _local_warehouse(settings)
    from .bq import BigQueryWarehouse, app_credentials

    if not settings.multi_user:
        return BigQueryWarehouse(settings.gcp_project)
    from google.cloud import bigquery

    encrypted = get_system().refresh_token(user.id)
    if not encrypted:
        raise HTTPException(401, "Sign in again so Wayfinder can use your Google access")
    creds = user_credentials(settings, Cipher(settings.secret_key).decrypt(encrypted))
    if "system" not in _shared:
        # Wayfinder's own service account: creates each user's working datasets.
        _shared["system"] = bigquery.Client(project=settings.gcp_project or None,
                                            credentials=app_credentials())
    return BigQueryWarehouse(settings.gcp_project, credentials=creds, owner_email=user.email,
                             system=_shared["system"],
                             writers=(settings.dataform_service_account,),
                             labels={"wayfinder_user": f"u{user.id}"})


def _build_workspace(user: User) -> Workspace:
    base = effective_settings()
    settings = dataclasses.replace(base, user_suffix=user.suffix) if base.multi_user else base
    wh = _warehouse(settings, user)
    store = MetaStore(settings.meta_db, user.schema if settings.multi_user else "")
    catalog = Catalog(settings, store, wh)

    def runner() -> Any:
        if settings.warehouse == "local":
            from .local import LocalDataformRunner

            return LocalDataformRunner(catalog.wh)
        return GoogleDataformRunner(settings.gcp_project or settings.projects[0],
                                    settings.dataform_region, settings.dataform_repository,
                                    settings.dataform_service_account,
                                    workspace=f"wayfinder{user.suffix}")

    return Workspace(catalog, Explorer(store, wh), Transformer(catalog, runner))


SHARE_HEADER = "X-Wayfinder-Share"


def _share_id(request: Request) -> int | None:
    raw = request.headers.get(SHARE_HEADER) or request.query_params.get("share")
    if not raw:
        return None
    try:
        return int(raw)
    except ValueError as exc:
        raise HTTPException(400, "Bad share id") from exc


def _shared_workspace(user: User, share: dict[str, Any], owner: User) -> Workspace:
    """A workspace on the owner's project, limited to it, with the recipient's Google access."""
    base = effective_settings()
    settings = dataclasses.replace(base, user_suffix=owner.suffix)
    wh = _warehouse(settings, user)
    info = {"id": share["id"], "project_id": share["project_id"], "role": share["role"],
            "owner_name": owner.name, "owner_email": owner.email, "email": user.email}
    store = SharedStore(MetaStore(settings.meta_db, owner.schema), share["project_id"], share["role"], info)
    catalog = Catalog(settings, store, wh)  # type: ignore[arg-type]

    def runner() -> Any:
        raise ShareDenied("Wrangle is not available in a dashboard shared with you")

    return Workspace(catalog, Explorer(store, wh), Transformer(catalog, runner),  # type: ignore[arg-type]
                     share=info)


def get_workspace(request: Request, user: User = Depends(current_user)) -> Workspace:
    share_id = _share_id(request)
    if share_id is not None and get_settings().multi_user:
        share = get_system().get_share(share_id)
        owner = get_system().get_user(share["owner_id"]) if share else None
        if not share or not owner or owner.disabled or (
                share["email"] != user.email.lower() and owner.id != user.id):
            raise HTTPException(404, "This shared dashboard is not available to you")
        if owner.id != user.id:
            key = f"{user.id}:share:{share_id}:{share['role']}:{user.access}"
            with _workspace_lock:
                ws = _shared_workspaces.get(key)
                if ws is None:
                    ws = _shared_workspaces[key] = _shared_workspace(user, share, owner)
                return ws
    return workspace_for(user)


def workspace_for(user: User) -> Workspace:
    """A user's own workspace, with their Google access."""
    with _workspace_lock:
        access, ws = _workspaces.get(user.id, ("", None))
        if ws is None or access != user.access:  # signed in again, perhaps on another copy of the server
            _drop_workspaces(user.id)
            ws = _build_workspace(user)
            _workspaces[user.id] = (user.access, ws)
        return ws


def get_catalog(ws: Workspace = Depends(get_workspace)) -> Catalog:
    return ws.catalog


def get_explorer(ws: Workspace = Depends(get_workspace)) -> Explorer:
    return ws.explorer


def get_transformer(ws: Workspace = Depends(get_workspace)) -> Transformer:
    return ws.transformer


class RegisterTable(BaseModel):
    table_id: str
    name: str | None = None
    description: str | None = None
    latest_only: bool = False  # tables partitioned by time: read only the newest partition


class RegisterFiles(BaseModel):
    uri: str
    format: str
    name: str
    location: str
    description: str = ""
    csv_skip_header: bool = True


class ScanDataset(BaseModel):
    dataset: str  # project.dataset
    tables: list[str] | None = Field(default=None, max_length=1000)  # None: every table
    latest_only: bool = False


class Tags(BaseModel):
    tags: list[str]


def _run_profile(catalog: Catalog, table_id: str) -> None:
    try:
        catalog.profile(table_id)
    except Exception:  # noqa: BLE001 - stored on the dataset by Catalog.profile
        log.exception("Profiling failed for %s", table_id)


@app.exception_handler(Exception)
def unhandled(_request: Any, exc: Exception) -> JSONResponse:
    # A revoked or expired Google sign-in shows up when a client refreshes its token.
    if type(exc).__name__ == "RefreshError":
        return JSONResponse(status_code=401, content={
            "detail": "Your Google sign-in has expired. Sign in again."})
    log.exception("Unhandled error")
    return JSONResponse(status_code=500, content={"detail": "Internal error"})


@app.get("/api/health")
def health() -> dict[str, str]:
    s = get_settings()
    return {"status": "ok", "version": __version__, "warehouse": s.warehouse, "auth": s.auth}


# Sign-in

def _secure(request: Request) -> bool:
    return (get_settings().public_url or str(request.base_url)).startswith("https://")


@app.get("/api/me")
def me(request: Request) -> dict[str, Any]:
    settings = get_settings()
    try:
        user = current_user(request)
    except HTTPException:
        user = None
    return {"auth": settings.auth, "warehouse": settings.warehouse,
            "user": user.public() if user else None,
            "llm": bool(user) and llm.status(effective_settings())["enabled"],
            # Sites that can show an embedded dashboard. None when embedding is off.
            "embed_sites": effective_settings().embed_origins if user and effective_settings().embedding == "on" else None,
            # The address people give to an AI assistant. None when the MCP server is off.
            "mcp_url": _mcp_url() if user and effective_settings().mcp == "on" else None}


def _mcp_url() -> str:
    return f"{(get_settings().public_url or 'http://localhost:8000').rstrip('/')}/mcp"


NEXT_COOKIE = "wf_next"
# A page of this site: one leading slash, and nothing a browser could read as another site.
NEXT_PATH = re.compile(r"^/(?![/\\])[^\\\x00-\x20]{0,2000}\Z")


@app.get("/api/auth/login")
def login(request: Request, consent: bool = False, next: str = "") -> RedirectResponse:
    """Go to Google. ``next`` is the page to open after signing in."""
    settings = effective_settings()
    if not settings.multi_user:
        return RedirectResponse("/")
    try:
        check_configured(settings)
    except AuthError as exc:
        raise HTTPException(500, str(exc)) from exc
    state = secrets.token_urlsafe(24)
    resp = RedirectResponse(login_url(settings, redirect_uri(settings, str(request.base_url)),
                                      state, consent))
    resp.set_cookie(STATE_COOKIE, state, max_age=600, httponly=True, samesite="lax",
                    secure=_secure(request))
    if NEXT_PATH.match(next):
        resp.set_cookie(NEXT_COOKIE, quote(next, safe=""), max_age=600, httponly=True, samesite="lax",
                        secure=_secure(request))
    elif not consent:  # the second visit, for Google's consent screen, keeps the page from the first
        resp.delete_cookie(NEXT_COOKIE)
    return resp


def _auth_error(message: str) -> RedirectResponse:
    resp = RedirectResponse(f"/?auth_error={quote(message)}")
    resp.delete_cookie(STATE_COOKIE)
    return resp


@app.get("/api/auth/callback")
def auth_callback(request: Request, code: str = "", state: str = "",
                  error: str = "") -> RedirectResponse:
    settings = effective_settings()
    if error:
        return _auth_error(f"Google sign-in was cancelled ({error})")
    expected = request.cookies.get(STATE_COOKIE)
    if not code or not expected or not secrets.compare_digest(state, expected):
        return _auth_error("Sign-in expired. Try again.")
    try:
        tokens = exchange_code(settings, code, redirect_uri(settings, str(request.base_url)))
        claims = verify_id_token(settings, tokens["id_token"])
        email = check_allowed(settings, {**claims, "scope": tokens.get("scope", "")})
    except (AuthError, ValueError, KeyError) as exc:
        log.warning("Sign-in refused: %s", exc)
        return _auth_error(str(exc))
    system = get_system()
    refresh = tokens.get("refresh_token", "")
    existing = system.find_user(email)
    if not refresh and not (existing and system.refresh_token(existing.id)):
        # Google only returns a refresh token on the consent screen.
        return RedirectResponse("/api/auth/login?consent=true")
    user = system.sign_in(email, claims.get("name", ""), claims.get("picture", ""),
                          Cipher(settings.secret_key).encrypt(refresh) if refresh else "",
                          settings.admin_emails)
    if user.disabled:
        return _auth_error("Your Wayfinder account is disabled. Ask an administrator.")
    with _workspace_lock:
        _drop_workspaces(user.id)  # pick up a new refresh token
    after = unquote(request.cookies.get(NEXT_COOKIE, ""))
    resp = RedirectResponse(after if NEXT_PATH.match(after) else "/")
    resp.delete_cookie(STATE_COOKIE)
    resp.delete_cookie(NEXT_COOKIE)
    resp.set_cookie(SESSION_COOKIE, system.create_session(user.id), max_age=30 * 86400,
                    httponly=True, samesite="lax", secure=_secure(request))
    return resp


@app.post("/api/auth/logout")
def logout(request: Request) -> JSONResponse:
    token = request.cookies.get(SESSION_COOKIE)
    if token and get_settings().multi_user:
        get_system().end_session(token)
    resp = JSONResponse({"status": "signed out"})
    resp.delete_cookie(SESSION_COOKIE)
    return resp


# Administration

class SettingsIn(BaseModel):
    values: dict[str, str | None]


class UserPatch(BaseModel):
    role: Literal["admin", "user"] | None = None
    disabled: bool | None = None


@app.get("/api/admin/settings")
def admin_settings(_admin: User = Depends(admin_user)) -> dict[str, Any]:
    env = get_settings()
    saved = get_system().get_settings()
    effective = effective_settings()

    def show(settings: Settings, key: str) -> str:
        value = getattr(settings, key)
        return ", ".join(value) if isinstance(value, list) else str(value)

    return {
        "settings": [{"key": k, "label": label, "value": show(effective, k),
                      "default": show(env, k), "saved": k in saved}
                     for k, label in ADMIN_SETTINGS.items()],
        "llm": llm.status(effective),
        "info": {"auth": env.auth, "warehouse": env.warehouse,
                 "database": "Postgres" if is_postgres(env.meta_db) else "SQLite",
                 "public_url": env.public_url,
                 "mcp_url": _mcp_url(),
                 "admin_emails": env.admin_emails},
    }


@app.put("/api/admin/settings")
def save_admin_settings(body: SettingsIn, admin: User = Depends(admin_user)) -> dict[str, Any]:
    unknown = set(body.values) - set(ADMIN_SETTINGS)
    if unknown:
        raise HTTPException(400, f"Unknown settings: {', '.join(sorted(unknown))}")
    values = {k: (v.strip() if isinstance(v, str) else None) for k, v in body.values.items()}
    if values.get("sample_rows") not in (None, ""):
        try:
            if int(values["sample_rows"] or 0) < 1:
                raise ValueError
        except ValueError as exc:
            raise HTTPException(400, "Rows sampled must be a whole number above 0") from exc
    if values.get("embed_origins"):
        try:
            values["embed_origins"] = ", ".join(clean_origins(values["embed_origins"] or ""))
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc
    get_system().save_settings({k: (v if v != "" or k in EMPTY_ALLOWED else None)
                                for k, v in values.items()}, admin.email)
    reset_workspaces()
    return admin_settings(admin)


@app.get("/api/admin/users")
def admin_users(_admin: User = Depends(admin_user)) -> list[dict[str, Any]]:
    if not get_settings().multi_user:
        return [{**LOCAL_USER.public(), "created_at": "", "last_login": ""}]
    return get_system().list_users()


@app.patch("/api/admin/users/{user_id}")
def admin_update_user(user_id: int, body: UserPatch,
                      admin: User = Depends(admin_user)) -> list[dict[str, Any]]:
    if not get_settings().multi_user:
        raise HTTPException(400, "Sign-in is off, so there is only the local user")
    system = get_system()
    target = system.get_user(user_id)
    if not target:
        raise HTTPException(404, "User not found")
    removes_admin = target.is_admin and not target.disabled and (
        body.role == "user" or body.disabled is True)
    if removes_admin and system.count_admins() <= 1:
        raise HTTPException(400, "Wayfinder needs at least one administrator")
    if user_id == admin.id and body.disabled:
        raise HTTPException(400, "You cannot disable your own account")
    system.update_user(user_id, role=body.role, disabled=body.disabled)
    with _workspace_lock:
        _drop_workspaces(user_id)
    return system.list_users()


@app.get("/api/sources")
def sources(project: str | None = None,
            catalog: Catalog = Depends(get_catalog)) -> list[dict[str, str]]:
    return catalog.list_sources(project)


@app.get("/api/sources/projects")
def source_projects(catalog: Catalog = Depends(get_catalog)) -> dict[str, Any]:
    projects = catalog.source_projects()
    default = catalog.settings.gcp_project if catalog.settings.gcp_project in projects else ""
    return {"projects": projects, "default": default or (projects[0] if projects else "")}


@app.get("/api/sources/project-list")
def source_project_list(page_token: str = "", limit: int = Query(200, ge=1, le=500),
                        catalog: Catalog = Depends(get_catalog)) -> dict[str, Any]:
    try:
        return catalog.source_projects_page(page_token, limit)
    except CatalogError as exc:
        raise HTTPException(400, str(exc)) from exc


@app.get("/api/sources/datasets")
def source_datasets(project: str, page_token: str = "", limit: int = Query(100, ge=1, le=1000),
                    catalog: Catalog = Depends(get_catalog)) -> dict[str, Any]:
    return catalog.source_datasets_page(project, page_token, limit)


@app.get("/api/sources/tables")
def source_tables(dataset: str, page_token: str = "", limit: int = Query(500, ge=1, le=1000),
                  catalog: Catalog = Depends(get_catalog)) -> dict[str, Any]:
    try:
        return catalog.source_tables_page(dataset, page_token, limit)
    except CatalogError as exc:
        raise HTTPException(400, str(exc)) from exc


@app.get("/api/sources/buckets")
def source_buckets(project: str, page_token: str = "", limit: int = Query(200, ge=1, le=1000),
                   catalog: Catalog = Depends(get_catalog)) -> dict[str, Any]:
    try:
        return catalog.source_buckets_page(project, page_token, limit)
    except CatalogError as exc:
        raise HTTPException(400, str(exc)) from exc


@app.get("/api/sources/objects")
def source_objects(bucket: str, prefix: str = "", page_token: str = "",
                   limit: int = Query(500, ge=1, le=1000),
                   catalog: Catalog = Depends(get_catalog)) -> dict[str, Any]:
    try:
        return catalog.source_objects_page(bucket, prefix, page_token, limit)
    except CatalogError as exc:
        raise HTTPException(400, str(exc)) from exc


@app.post("/api/sources/scan")
def scan(body: ScanDataset, tasks: BackgroundTasks,
         catalog: Catalog = Depends(get_catalog)) -> dict[str, Any]:
    try:
        if body.tables is None:
            ids = catalog.scan_dataset(body.dataset, profile=False)
        else:
            ids = catalog.register_tables(body.dataset, body.tables, profile=False, latest_only=body.latest_only)
    except CatalogError as exc:
        raise HTTPException(400, str(exc)) from exc
    for table_id in ids:
        tasks.add_task(_run_profile, catalog, table_id)
    return {"registered": ids}


@app.get("/api/datasets")
def list_datasets(
    q: str = "",
    source_type: str | None = None,
    tag: str | None = None,
    has_dates: bool | None = None,
    has_geo: bool | None = None,
    min_rows: int | None = None,
    max_rows: int | None = None,
    min_attributes: int | None = None,
    max_attributes: int | None = None,
    sort: str = "name",
    origin: str | None = None,
    catalog: Catalog = Depends(get_catalog),
) -> dict[str, Any]:
    return catalog.search(q=q, source_type=source_type, tag=tag, has_dates=has_dates,
                          has_geo=has_geo, min_rows=min_rows, max_rows=max_rows,
                          min_attributes=min_attributes, max_attributes=max_attributes,
                          sort=sort, origin=origin)


@app.get("/api/search/suggest")
def search_suggest(q: str = "", catalog: Catalog = Depends(get_catalog),
                   user: User = Depends(current_user)) -> dict[str, Any]:
    return catalog.suggest(q, author=user.name or user.email)


@app.post("/api/datasets/table")
def register_table(body: RegisterTable, tasks: BackgroundTasks,
                   catalog: Catalog = Depends(get_catalog)) -> dict[str, Any]:
    ds = catalog.register_table(body.table_id, profile=False, name=body.name,
                                description=body.description, latest_only=body.latest_only or None)
    tasks.add_task(_run_profile, catalog, body.table_id)
    return ds


@app.post("/api/datasets/files")
def register_files(body: RegisterFiles, tasks: BackgroundTasks,
                   catalog: Catalog = Depends(get_catalog)) -> dict[str, Any]:
    try:
        ds = catalog.register_gcs(body.uri, body.format, body.name, body.location,
                                  description=body.description,
                                  csv_skip_header=body.csv_skip_header, profile=False)
    except CatalogError as exc:
        raise HTTPException(400, str(exc)) from exc
    tasks.add_task(_run_profile, catalog, ds["id"])
    return ds


def _read_upload(file: UploadFile, sheet: str, header: bool, skip_rows: int) -> uploads.Table:
    data = file.file.read(uploads.MAX_UPLOAD_BYTES + 1)
    try:
        return uploads.read_table(file.filename or "", data, sheet or None, header, max(0, skip_rows))
    except uploads.UploadError as exc:
        raise HTTPException(400, str(exc)) from exc


@app.post("/api/uploads/preview")
def upload_preview(file: UploadFile = File(...), sheet: str = Form(""), header: bool = Form(True),
                   skip_rows: int = Form(0)) -> dict[str, Any]:
    """Read an uploaded file and return its columns and first rows. Nothing is stored."""
    t = _read_upload(file, sheet, header, skip_rows)
    return {"format": t.format, "sheets": t.sheets, "sheet": t.sheet, "total": len(t.rows),
            "columns": [{"name": n, "type": ty} for n, ty in zip(t.columns, t.types)],
            "rows": t.rows[:uploads.PREVIEW_ROWS]}


class UploadOptions(BaseModel):
    sheet: str = ""
    header: bool = True
    skip_rows: int = Field(0, ge=0)
    include: list[int]
    names: list[str]
    name: str = Field(min_length=1, max_length=200)
    description: str = ""
    table: str = Field(min_length=1, max_length=200)
    location: str = "EU"


@app.post("/api/uploads")
def create_upload(tasks: BackgroundTasks, file: UploadFile = File(...), options: str = Form(...),
                  catalog: Catalog = Depends(get_catalog),
                  user: User = Depends(current_user)) -> dict[str, Any]:
    """Load an uploaded file into a new table and add it to the catalog."""
    try:
        opts = UploadOptions.model_validate_json(options)
    except ValidationError as exc:
        raise HTTPException(422, exc.errors(include_url=False, include_context=False)) from exc
    if len(opts.names) != len(opts.include):
        raise HTTPException(400, "Each included column needs a name.")
    t = _read_upload(file, opts.sheet, opts.header, opts.skip_rows)
    try:
        ds = catalog.create_from_upload(t, opts.include, opts.names, opts.name, opts.table,
                                        opts.location, description=opts.description,
                                        created_by=user.email)
    except CatalogError as exc:
        raise HTTPException(400, str(exc)) from exc
    tasks.add_task(_run_profile, catalog, ds["id"])
    return ds


@app.get("/api/datasets/{dataset_id}")
def dataset_detail(dataset_id: str, catalog: Catalog = Depends(get_catalog),
                   user: User = Depends(current_user),
                   system: SystemStore = Depends(get_system)) -> dict[str, Any]:
    try:
        ds = catalog.detail(dataset_id)
    except KeyError as exc:
        raise HTTPException(404, "Data set not found") from exc
    catalog.store.record_view(dataset_id)
    system.record_dataset_view(user.id, dataset_id)
    return ds


@app.get("/api/catalog/home")
def catalog_home(recent: int = Query(12, ge=1, le=100), popular: int = Query(48, ge=1, le=200),
                 catalog: Catalog = Depends(get_catalog), user: User = Depends(current_user),
                 system: SystemStore = Depends(get_system)) -> dict[str, Any]:
    """Recently viewed (by this user) and most popular (across all users) data sets,
    limited to the data sets in this user's catalog."""
    items = {d["id"]: d for d in catalog.search()["items"]}
    recent_items = [items[i] for i in system.recent_dataset_views(user.id, recent * 4) if i in items][:recent]
    popular_items = []
    for p in system.popular_datasets(popular * 4):
        if p["id"] in items:
            popular_items.append({**items[p["id"]], "popularity": p["views"], "viewers": p["viewers"]})
        if len(popular_items) == popular:
            break
    return {"recent": recent_items, "popular": popular_items}


# Pinned items and recent work, kept per user

class PinIn(BaseModel):
    kind: Literal["dataset", "project", "shared"]
    ref: str = Field(min_length=1, max_length=500)
    pinned: bool = True


class WorkIn(BaseModel):
    module: Literal["analyze", "wrangle", "project", "shared"]
    ref: str = Field(min_length=1, max_length=500)
    detail: str = Field("", max_length=200)
    path: str = Field("", max_length=8000)


def _item_names(store: MetaStore, user: User, items: list[dict[str, Any]],
                kind: str) -> dict[tuple[str, str], str]:
    """Names of the data sets, dashboards and shared dashboards in ``items``. Missing ones are left out."""
    names: dict[tuple[str, str], str] = {}
    kinds = {i[kind] for i in items}
    for i in items:
        if i[kind] in ("dataset", "analyze", "wrangle"):
            ds = store.get_dataset(i["ref"])
            if ds:
                names[(i[kind], i["ref"])] = ds["name"]
    if "project" in kinds:
        names.update({("project", str(p["id"])): p["name"] for p in store.list_projects()})
    if "shared" in kinds and get_settings().multi_user:
        names.update({("shared", str(s["share_id"])): s["name"] for s in shared_with_me(user)})
    return names


def _own_store(catalog: Catalog = Depends(get_catalog)) -> MetaStore:
    if isinstance(catalog.store, SharedStore):
        raise HTTPException(400, "Pins and recent work are kept in your own workspace")
    return catalog.store


@app.get("/api/pins")
def list_pins(store: MetaStore = Depends(_own_store), user: User = Depends(current_user)) -> list[dict[str, str]]:
    pins = store.list_pins()
    names = _item_names(store, user, pins, "kind")
    return [{**p, "name": names[(p["kind"], p["ref"])]} for p in pins if (p["kind"], p["ref"]) in names]


@app.put("/api/pins")
def set_pin(body: PinIn, store: MetaStore = Depends(_own_store),
            user: User = Depends(current_user)) -> list[dict[str, str]]:
    store.set_pin(body.kind, body.ref, body.pinned)
    return list_pins(store, user)


def _shape(store: MetaStore, dataset_id: str) -> list[int]:
    """Counts from the histogram of a data set's most informative column, to draw it small."""
    charted = [p for p in store.get_profiles(dataset_id) if p.get("histogram")]
    best = max(charted, key=lambda p: p.get("information_potential") or 0, default=None)
    return [b["count"] for b in best["histogram"]] if best else []


@app.get("/api/recent")
def list_recent(limit: int = Query(6, ge=1, le=50), store: MetaStore = Depends(_own_store),
                user: User = Depends(current_user)) -> list[dict[str, Any]]:
    work = store.list_work()
    names = _item_names(store, user, work, "module")
    found = [{**w, "name": names[(w["module"], w["ref"])]} for w in work if (w["module"], w["ref"]) in names][:limit]
    return [{**w, "shape": _shape(store, w["ref"]) if w["module"] in ("analyze", "wrangle") else []} for w in found]


@app.post("/api/recent")
def record_recent(body: WorkIn, store: MetaStore = Depends(_own_store)) -> dict[str, str]:
    if body.path and not re.match(r"^/(?!/)", body.path):
        raise HTTPException(400, "The path must start with /")
    store.record_work(body.module, body.ref, body.detail, body.path)
    return {"status": "saved"}


@app.get("/api/datasets/{dataset_id}/preview")
def dataset_preview(dataset_id: str, limit: int = Query(10, le=500),
                    catalog: Catalog = Depends(get_catalog)) -> dict[str, Any]:
    try:
        return catalog.preview(dataset_id, limit)
    except KeyError as exc:
        raise HTTPException(404, "Data set not found") from exc


@app.post("/api/datasets/{dataset_id}/profile")
def reprofile(dataset_id: str, tasks: BackgroundTasks,
              catalog: Catalog = Depends(get_catalog)) -> dict[str, str]:
    if not catalog.store.get_dataset(dataset_id):
        raise HTTPException(404, "Data set not found")
    tasks.add_task(_run_profile, catalog, dataset_id)
    return {"status": "profiling"}


@app.put("/api/datasets/{dataset_id}/tags")
def set_tags(dataset_id: str, body: Tags, catalog: Catalog = Depends(get_catalog)) -> list[str]:
    if not catalog.store.get_dataset(dataset_id):
        raise HTTPException(404, "Data set not found")
    catalog.store.set_tags(dataset_id, body.tags)
    return catalog.store.get_tags(dataset_id)


class DatasetPatch(BaseModel):
    description: str | None = Field(None, max_length=2000)
    latest_only: bool | None = None


@app.patch("/api/datasets/{dataset_id}")
def patch_dataset(dataset_id: str, body: DatasetPatch, tasks: BackgroundTasks,
                  catalog: Catalog = Depends(get_catalog)) -> dict[str, Any]:
    if not catalog.store.get_dataset(dataset_id):
        raise HTTPException(404, "Data set not found")
    if body.description is not None:
        catalog.store.update_dataset(dataset_id, description=body.description.strip())
    if body.latest_only is not None:
        try:
            catalog.set_latest_only(dataset_id, body.latest_only)
        except CatalogError as exc:
            raise HTTPException(400, str(exc)) from exc
        tasks.add_task(_run_profile, catalog, dataset_id)
    return catalog.store.get_dataset(dataset_id) or {}


# Language-model features (optional)

def _llm_client() -> llm.Client:
    try:
        return llm.get_client(effective_settings())
    except llm.LLMError as exc:
        raise HTTPException(400, str(exc)) from exc


def _llm_call(fn: Any) -> Any:
    try:
        return fn()
    except llm.LLMError as exc:
        raise HTTPException(502, str(exc)) from exc


class AskIn(BaseModel):
    question: str = Field(max_length=1000)


@app.post("/api/ask")
def ask(body: AskIn, catalog: Catalog = Depends(get_catalog)) -> dict[str, Any]:
    client = _llm_client()
    return _llm_call(lambda: assist.ask(client, catalog.store, body.question,
                                       catalog.store.list_datasets()))


@app.post("/api/datasets/{dataset_id}/describe")
def suggest_description(dataset_id: str, catalog: Catalog = Depends(get_catalog)) -> dict[str, Any]:
    ds = catalog.store.get_dataset(dataset_id)
    if not ds:
        raise HTTPException(404, "Data set not found")
    client = _llm_client()
    ds = {**ds, "tags": catalog.store.get_tags(dataset_id)}
    return _llm_call(lambda: assist.describe(client, catalog.store, ds))


class RemoveDatasets(BaseModel):
    ids: list[str] = Field(min_length=1, max_length=5000)


@app.post("/api/datasets/remove")
def remove_datasets(body: RemoveDatasets, catalog: Catalog = Depends(get_catalog),
                    user: User = Depends(current_user)) -> dict[str, int]:
    """Remove several data sets from the catalog at once. Source tables are not touched."""
    for dataset_id in dict.fromkeys(body.ids):
        catalog.remove(dataset_id)
        end_schedule(user.id, dataset_id)  # a refresh would put it back
    return {"removed": len(set(body.ids))}


@app.delete("/api/datasets/{dataset_id}")
def delete_dataset(dataset_id: str, catalog: Catalog = Depends(get_catalog),
                   user: User = Depends(current_user)) -> dict[str, str]:
    """Remove a dataset from the catalog. The source table is not touched (an uploaded file's table is deleted)."""
    catalog.remove(dataset_id)
    end_schedule(user.id, dataset_id)
    return {"status": "deleted"}


# Explore

class RefinementIn(BaseModel):
    attribute: str
    op: Literal["in", "contains", "range", "null", "not_null", "linked"] = "in"
    values: list[str | float | int | bool] = []
    lo: float | None = None
    hi: float | None = None
    inclusive: bool = False
    # For op "linked": records whose ``attribute`` matches ``link_attribute`` of the
    # records of ``link_dataset`` that pass ``link_refinements``.
    link_dataset: str | None = None
    link_attribute: str | None = None
    link_refinements: list["RefinementIn"] = []


def to_refinement(r: RefinementIn) -> Refinement:
    d = r.model_dump(exclude={"link_refinements"})
    return Refinement(**d, link_refinements=[to_refinement(x) for x in r.link_refinements])


class ExploreQuery(BaseModel):
    refinements: list[RefinementIn] = []


class RelationshipQuery(ExploreQuery):
    target: str


class DimensionIn(BaseModel):
    attribute: str
    grain: str | None = None


class MeasureIn(BaseModel):
    agg: str = "count"
    attribute: str | None = None


class ChartQuery(ExploreQuery):
    type: str = "bar"
    dimensions: list[DimensionIn] = []
    measures: list[MeasureIn] = []


class PrefIn(BaseModel):
    favourite: bool | None = None
    hidden: bool | None = None


class SavedChartIn(BaseModel):
    title: str
    config: dict[str, Any]


def _refinements(q: ExploreQuery) -> list[Refinement]:
    return [to_refinement(r) for r in q.refinements]


def _explore_call(fn: Any) -> Any:
    try:
        return fn()
    except KeyError as exc:
        raise HTTPException(404, "Data set not found") from exc
    except ExploreError as exc:
        raise HTTPException(400, str(exc)) from exc


@app.post("/api/datasets/{dataset_id}/explore")
def explore(dataset_id: str, body: ExploreQuery,
            explorer: Explorer = Depends(get_explorer)) -> dict[str, Any]:
    result = _explore_call(lambda: explorer.attributes(dataset_id, _refinements(body)))
    return {**result, "prefs": explorer.store.get_prefs(dataset_id)}


@app.post("/api/datasets/{dataset_id}/trail")
def trail(dataset_id: str, body: ExploreQuery,
          explorer: Explorer = Depends(get_explorer)) -> dict[str, Any]:
    """Rows left after each filter, applied in order."""
    return _explore_call(lambda: explorer.trail(dataset_id, _refinements(body)))


@app.post("/api/datasets/{dataset_id}/relationships")
def relationships(dataset_id: str, body: RelationshipQuery,
                  explorer: Explorer = Depends(get_explorer)) -> dict[str, float]:
    return _explore_call(lambda: explorer.relationships(dataset_id, body.target, _refinements(body)))


@app.post("/api/datasets/{dataset_id}/chart")
def chart(dataset_id: str, body: ChartQuery,
          explorer: Explorer = Depends(get_explorer)) -> dict[str, Any]:
    dims = [Dimension(**d.model_dump()) for d in body.dimensions]
    measures = [Measure(**m.model_dump()) for m in body.measures]
    return _explore_call(lambda: explorer.chart(dataset_id, dims, measures, body.type,
                                                _refinements(body)))


class SeriesQuery(ExploreQuery):
    date_attribute: str
    grain: str = "month"
    fn: str = "count"
    attribute: str = ""
    horizon: int = Field(12, ge=1, le=365)
    confidence: float = Field(0.9, ge=0.5, le=0.99)
    recent: float = Field(0.25, ge=0.05, le=0.75)
    threshold: float = Field(0.95, ge=0.5, le=0.999)


class DriversQuery(ExploreQuery):
    fn: str = "count"
    attribute: str = ""
    dimensions: list[str] = []
    compare: Literal["refined", "period"] = "refined"
    date_attribute: str = ""
    split: str = ""


@app.post("/api/datasets/{dataset_id}/analyze/forecast")
def analyze_forecast(dataset_id: str, body: SeriesQuery,
                     explorer: Explorer = Depends(get_explorer)) -> dict[str, Any]:
    return _explore_call(lambda: Analyst(explorer).forecast(
        dataset_id, body.date_attribute, body.grain, body.fn, body.attribute,
        _refinements(body), body.horizon, body.confidence))


@app.post("/api/datasets/{dataset_id}/analyze/anomalies")
def analyze_anomalies(dataset_id: str, body: SeriesQuery,
                      explorer: Explorer = Depends(get_explorer)) -> dict[str, Any]:
    return _explore_call(lambda: Analyst(explorer).anomalies(
        dataset_id, body.date_attribute, body.grain, body.fn, body.attribute,
        _refinements(body), body.recent, body.threshold))


class OutliersQuery(ExploreQuery):
    group_attribute: str
    fn: str = "count"
    attribute: str = ""
    threshold: float = Field(3.5, ge=1.0, le=10.0)
    min_records: int = Field(1, ge=1, le=1_000_000)


@app.post("/api/datasets/{dataset_id}/analyze/outliers")
def analyze_outliers(dataset_id: str, body: OutliersQuery,
                     explorer: Explorer = Depends(get_explorer)) -> dict[str, Any]:
    return _explore_call(lambda: Analyst(explorer).outliers(
        dataset_id, body.group_attribute, body.fn, body.attribute, _refinements(body),
        body.threshold, body.min_records))


@app.post("/api/datasets/{dataset_id}/analyze/drivers")
def analyze_drivers(dataset_id: str, body: DriversQuery,
                    explorer: Explorer = Depends(get_explorer)) -> dict[str, Any]:
    return _explore_call(lambda: Analyst(explorer).drivers(
        dataset_id, body.fn, body.attribute, body.dimensions, _refinements(body),
        body.compare, body.date_attribute, body.split))


class RecordsQuery(ExploreQuery):
    columns: list[str] = []
    sort: str | None = None
    descending: bool = False
    limit: int = Field(50, ge=1, le=500)
    offset: int = Field(0, ge=0)


@app.post("/api/datasets/{dataset_id}/records")
def records(dataset_id: str, body: RecordsQuery,
            explorer: Explorer = Depends(get_explorer)) -> dict[str, Any]:
    return _explore_call(lambda: explorer.records(
        dataset_id, body.columns, _refinements(body), body.sort, body.descending,
        body.limit, body.offset))


@app.put("/api/datasets/{dataset_id}/attributes/{name}/prefs")
def set_pref(dataset_id: str, name: str, body: PrefIn,
             catalog: Catalog = Depends(get_catalog)) -> dict[str, dict[str, bool]]:
    catalog.store.set_pref(dataset_id, name, body.favourite, body.hidden)
    return catalog.store.get_prefs(dataset_id)


@app.get("/api/datasets/{dataset_id}/charts")
def list_charts(dataset_id: str, catalog: Catalog = Depends(get_catalog)) -> list[dict[str, Any]]:
    return catalog.store.list_charts(dataset_id)


@app.post("/api/datasets/{dataset_id}/charts")
def save_chart(dataset_id: str, body: SavedChartIn,
               catalog: Catalog = Depends(get_catalog)) -> dict[str, Any]:
    if not catalog.store.get_dataset(dataset_id):
        raise HTTPException(404, "Data set not found")
    chart_id = catalog.store.save_chart(dataset_id, body.title, body.config)
    return {"id": chart_id}


@app.delete("/api/charts/{chart_id}")
def delete_chart(chart_id: int, catalog: Catalog = Depends(get_catalog)) -> dict[str, str]:
    catalog.store.delete_chart(chart_id)
    return {"status": "deleted"}


# Transform

class StepIn(BaseModel):
    kind: str
    attribute: str = ""
    params: dict[str, Any] = {}
    new_attribute: str = ""
    condition: list[RefinementIn] = []


class ScriptIn(BaseModel):
    steps: list[StepIn] = []


class PreviewIn(ScriptIn):
    refinements: list[RefinementIn] = []
    limit: int = 100
    measure_last: bool = True


class CreateDatasetIn(ScriptIn):
    name: str
    description: str = ""


def _steps(body: ScriptIn) -> list[Step]:
    return [Step.from_dict(s.model_dump()) for s in body.steps]


def _transform_call(fn: Any) -> Any:
    try:
        return fn()
    except KeyError as exc:
        raise HTTPException(404, "Not found") from exc
    except TransformError as exc:
        detail: dict[str, Any] = {"message": str(exc)}
        if exc.step is not None:
            detail["step"] = exc.step
        raise HTTPException(400, detail) from exc
    except (ExploreError, DataformError) as exc:
        raise HTTPException(400, {"message": str(exc)}) from exc
    except Exception as exc:  # noqa: BLE001 - BigQuery errors in user expressions
        message = getattr(exc, "message", None) or str(exc)
        if type(exc).__name__ in ("BadRequest", "NotFound", "Forbidden"):
            raise HTTPException(400, {"message": message}) from exc
        raise


@app.get("/api/datasets/{dataset_id}/transform")
def get_script(dataset_id: str, t: Transformer = Depends(get_transformer)) -> dict[str, Any]:
    return _transform_call(lambda: t.get_script(dataset_id))


@app.put("/api/datasets/{dataset_id}/transform")
def save_script(dataset_id: str, body: ScriptIn,
                t: Transformer = Depends(get_transformer)) -> dict[str, Any]:
    return _transform_call(lambda: t.save_script(dataset_id, _steps(body)))


@app.post("/api/datasets/{dataset_id}/transform/preview")
def preview_script(dataset_id: str, body: PreviewIn,
                   t: Transformer = Depends(get_transformer)) -> dict[str, Any]:
    refs = [to_refinement(r) for r in body.refinements]
    return _transform_call(lambda: t.preview(dataset_id, _steps(body), refs,
                                             limit=min(body.limit, 500),
                                             measure_last=body.measure_last))


class TrailIn(ScriptIn):
    refinements: list[RefinementIn] = []


@app.post("/api/datasets/{dataset_id}/transform/trail")
def script_trail(dataset_id: str, body: TrailIn,
                 t: Transformer = Depends(get_transformer)) -> dict[str, Any]:
    return _transform_call(lambda: t.trail(dataset_id, _steps(body),
                                           [to_refinement(r) for r in body.refinements]))


class ValuesIn(ScriptIn):
    attribute: str


@app.post("/api/datasets/{dataset_id}/transform/values")
def script_values(dataset_id: str, body: ValuesIn,
                  t: Transformer = Depends(get_transformer)) -> list[dict[str, Any]]:
    return _transform_call(lambda: t.values(dataset_id, _steps(body), body.attribute))


@app.post("/api/datasets/{dataset_id}/transform/suggestions")
def script_suggestions(dataset_id: str, body: ScriptIn,
                       t: Transformer = Depends(get_transformer)) -> list[dict[str, Any]]:
    return _transform_call(lambda: t.suggestions(dataset_id, _steps(body)))


class AssistStepsIn(ScriptIn):
    request: str = Field(max_length=2000)


@app.post("/api/datasets/{dataset_id}/transform/assist")
def script_assist(dataset_id: str, body: AssistStepsIn,
                  t: Transformer = Depends(get_transformer)) -> dict[str, Any]:
    client = _llm_client()

    def run() -> dict[str, Any]:
        table, cols, profiles = t.script_base(dataset_id)
        return assist.transform_steps(client, profiles, table, cols, _steps(body), body.request)

    return _llm_call(lambda: _transform_call(run))


@app.post("/api/datasets/{dataset_id}/transform/fields")
def script_fields(dataset_id: str, body: ValuesIn,
                  t: Transformer = Depends(get_transformer)) -> list[dict[str, Any]]:
    return _transform_call(lambda: t.fields(dataset_id, _steps(body), body.attribute))


@app.post("/api/datasets/{dataset_id}/transform/commit")
def commit_script(dataset_id: str, body: ScriptIn,
                  t: Transformer = Depends(get_transformer)) -> dict[str, Any]:
    return _transform_call(lambda: t.commit(dataset_id, _steps(body)))


@app.post("/api/datasets/{dataset_id}/transform/create")
def create_from_script(dataset_id: str, body: CreateDatasetIn,
                       t: Transformer = Depends(get_transformer)) -> dict[str, Any]:
    return _transform_call(lambda: t.create_dataset(dataset_id, _steps(body), body.name,
                                                    body.description))


@app.get("/api/transform-runs/{run_id}")
def transform_run(run_id: int, tasks: BackgroundTasks,
                  t: Transformer = Depends(get_transformer)) -> dict[str, Any]:
    run = _transform_call(lambda: t.refresh_run(run_id))
    if run.pop("profile_needed", False):
        tasks.add_task(_run_profile, t.catalog, run["target_table"])
    return run


# Scheduled refresh of data sets created in Transform

def get_schedules() -> sched.Schedules:
    return sched.Schedules(Database(get_settings().meta_db))


class ScheduleIn(BaseModel):
    table: str = Field(max_length=1024)
    frequency: Literal["hourly", "daily", "weekly"]
    hour: int = 0
    minute: int = 0
    weekday: int = 0
    timezone: str = Field(default="UTC", max_length=64)


class ScheduleTable(BaseModel):
    table: str = Field(max_length=1024)


def _own_output(ws: Workspace, table: str) -> None:
    """Only the owner may schedule a table, and only one they created in Transform."""
    if ws.share:
        raise HTTPException(403, "Schedules are not available in a dashboard shared with you")
    if not ws.transformer.store.latest_run(table):
        raise HTTPException(404, "This table was not created in Transform")


@app.get("/api/schedules")
def get_schedule(table: str, user: User = Depends(current_user),
                 ws: Workspace = Depends(get_workspace)) -> dict[str, Any]:
    _own_output(ws, table)
    return {"schedule": get_schedules().get(user.id, table)}


def cloud_scheduler() -> sched.CloudScheduler | None:
    """Cloud Scheduler jobs, when Wayfinder runs on Cloud Run with a scheduler service account."""
    s = effective_settings()
    if not (s.multi_user and s.scheduler_service_account and s.warehouse == "bigquery" and s.public_url):
        return None
    return sched.CloudScheduler(s.gcp_project, s.scheduler_region or s.dataform_region,
                                s.scheduler_service_account, s.public_url)


@app.put("/api/schedules")
def save_schedule(body: ScheduleIn, user: User = Depends(current_user),
                  ws: Workspace = Depends(get_workspace)) -> dict[str, Any]:
    _own_output(ws, body.table)
    try:
        s = get_schedules().save(user.id, body.table, body.frequency, body.hour, body.minute,
                                 body.weekday, body.timezone)
    except sched.ScheduleError as exc:
        raise HTTPException(400, {"message": str(exc)}) from exc
    out: dict[str, Any] = {"schedule": s}
    cloud = cloud_scheduler()
    if cloud:
        try:
            cloud.save(s)
        except Exception as exc:  # noqa: BLE001 - the schedule still runs while a server is up
            log.exception("Cloud Scheduler job for %s", body.table)
            out["warning"] = (f"Saved, but {exc} The refresh runs only while Wayfinder has a "
                              "server running. Ask an administrator to rerun deploy/install.sh.")
    return out


def end_schedule(user_id: int, table: str) -> None:
    store = get_schedules()
    s = store.get(user_id, table)
    if not s:
        return
    store.delete(user_id, table)
    cloud = cloud_scheduler()
    if cloud:
        try:
            cloud.delete(s)
        except Exception:  # noqa: BLE001 - a left-over job finds no schedule and does nothing
            log.exception("Removing Cloud Scheduler job for %s", table)


@app.delete("/api/schedules")
def delete_schedule(table: str, user: User = Depends(current_user),
                    ws: Workspace = Depends(get_workspace)) -> dict[str, Any]:
    _own_output(ws, table)
    end_schedule(user.id, table)
    return {"schedule": None}


@app.post("/api/schedules/run-now")
def run_schedule_now(body: ScheduleTable, user: User = Depends(current_user),
                     ws: Workspace = Depends(get_workspace)) -> dict[str, Any]:
    """Refresh the table now, with the latest SQLX."""
    _own_output(ws, body.table)
    run = _transform_call(lambda: ws.transformer.rerun(body.table))
    store = get_schedules()
    s = store.get(user.id, body.table)
    if s:
        store.update(s["id"], last_run_id=run["id"], last_state=run["state"],
                     last_error=run.get("error") or "", last_started_at=sched._iso(sched._now()))
    return run


def _transformer_for(user_id: int) -> Transformer:
    if not get_settings().multi_user:
        user = LOCAL_USER
    else:
        found = get_system().get_user(user_id)
        if found is None or found.disabled:
            raise RuntimeError("The user who set this schedule is disabled or removed")
        user = found
    return workspace_for(user).transformer


def run_schedules(wait: float = 0) -> dict[str, int]:
    """Refreshes and flows that are due, side by side, so neither waits for the other."""
    from .flows_api import run_flows

    with ThreadPoolExecutor(1) as pool:
        flows = pool.submit(run_flows, wait)
        counts = sched.tick(get_schedules(), _transformer_for, wait=wait)
        return {**counts, "flows_started": flows.result()["started"]}


def _check_scheduler(request: Request) -> None:
    """Cloud Scheduler calls the tick with an OIDC token for the scheduler service account."""
    settings = get_settings()
    if not settings.multi_user:
        return  # one local user, no sign-in
    expected = settings.scheduler_service_account
    auth = request.headers.get("authorization", "")
    if not expected or not auth.lower().startswith("bearer "):
        raise HTTPException(403, "Not allowed")
    from google.auth.transport.requests import Request as GoogleRequest
    from google.oauth2 import id_token

    # The job's audience is the public address it was saved with, or the address it calls.
    # Both count, so jobs saved before a move to a custom domain keep working.
    audiences = {f"https://{request.url.netloc}", str(request.base_url).rstrip("/")}
    if settings.public_url:
        audiences.add(settings.public_url.rstrip("/"))
    try:
        claims = id_token.verify_oauth2_token(auth[7:].strip(), GoogleRequest(), None)
    except Exception as exc:  # noqa: BLE001 - any bad token
        raise HTTPException(403, "Not allowed") from exc
    if claims.get("aud") not in audiences:
        raise HTTPException(403, "Not allowed")
    if claims.get("email") != expected or not claims.get("email_verified"):
        raise HTTPException(403, "Not allowed")


@app.post("/api/schedules/tick")
def schedules_tick(request: Request) -> dict[str, int]:
    _check_scheduler(request)
    # Called at the scheduled time: wait for the runs, so their results are recorded
    # even if no one opens Wayfinder.
    return run_schedules(wait=1500 if get_settings().multi_user else 0)


# Dashboards: called projects in the API and the store

CONTAINER_STYLES = ("tabs", "stack")
MAX_CONTAINER_TABS = 12
MAX_CONTAINER_COMPONENTS = 24


class ComponentIn(BaseModel):
    """A page component. A container (no data set of its own) holds other components
    in tabs or stacked in one column: config ``{"style": "tabs" | "stack",
    "tabs": [{"title": str, "components": [component, ...]}]}``. A stacked container
    has one tab. Containers cannot hold containers."""
    id: str = Field(min_length=1, max_length=40)
    type: Literal["chart", "summary", "table", "pivot", "tagcloud", "map", "container"]
    title: str = ""
    dataset_id: str = ""
    span: int = Field(1, ge=1, le=3)
    # On a page: True puts the component in the same row as the one before it. Components in
    # a row share its width. None (pages saved before rows) lays components out by span.
    beside: bool | None = None
    config: dict[str, Any] = {}


def container_children(c: dict[str, Any]) -> list[dict[str, Any]]:
    return [x for t in (c.get("config") or {}).get("tabs") or [] for x in t.get("components") or []]


def flat_components(components: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Page components with the components inside containers."""
    out = []
    for c in components:
        out.append(c)
        if c.get("type") == "container":
            out.extend(container_children(c))
    return out


class ProjectIn(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    description: str = ""
    dataset_ids: list[str] = []


class ProjectPatch(BaseModel):
    name: str | None = Field(None, min_length=1, max_length=200)
    description: str | None = None


class ProjectDatasetIn(BaseModel):
    dataset_id: str


class PageIn(BaseModel):
    title: str = Field("New page", min_length=1, max_length=200)
    columns: int = Field(2, ge=1, le=3)
    components: list[ComponentIn] = []


class PagePatch(BaseModel):
    title: str | None = Field(None, min_length=1, max_length=200)
    columns: int | None = Field(None, ge=1, le=3)
    position: int | None = None
    components: list[ComponentIn] | None = None


def _project(store: MetaStore, project_id: int) -> dict[str, Any]:
    p = store.get_project(project_id)
    if not p:
        raise HTTPException(404, "Dashboard not found")
    return p


def _dataset_summary(store: MetaStore, dataset_id: str) -> dict[str, Any]:
    ds = store.get_dataset(dataset_id) or {"id": dataset_id, "name": dataset_id, "status": "missing"}
    keys = ("id", "name", "status", "location", "sample_rows", "num_rows", "num_attributes")
    return {k: ds.get(k) for k in keys}


def starter_components(dataset_id: str) -> list[dict[str, Any]]:
    """Components on a new dashboard's first page: row count and a results table."""
    return [
        {"id": uuid.uuid4().hex[:12], "type": "summary", "title": "Key numbers", "dataset_id": dataset_id,
         "span": 3, "config": {"metrics": [{"agg": "count", "attribute": None}]}},
        {"id": uuid.uuid4().hex[:12], "type": "table", "title": "Rows", "dataset_id": dataset_id,
         "span": 3, "config": {"columns": [], "page_size": 25}},
    ]


def _check_components(store: MetaStore, project_id: int, components: list[ComponentIn]) -> None:
    allowed = set(_project(store, project_id)["dataset_ids"])
    ids: set[str] = set()

    def check(c: ComponentIn, inside: bool) -> None:
        if c.id in ids:
            raise HTTPException(400, f"Two components have the id {c.id}")
        ids.add(c.id)
        if c.type != "container":
            if c.dataset_id not in allowed:
                raise HTTPException(400, f"Data set {c.dataset_id} is not in this dashboard")
            return
        if inside:
            raise HTTPException(400, "A container cannot hold another container")
        style = c.config.get("style", "tabs")
        tabs = c.config.get("tabs")
        if style not in CONTAINER_STYLES:
            raise HTTPException(400, f"Unknown container style: {style}")
        if not isinstance(tabs, list) or not 1 <= len(tabs) <= MAX_CONTAINER_TABS:
            raise HTTPException(400, f"A container needs 1 to {MAX_CONTAINER_TABS} tabs")
        if style == "stack" and len(tabs) != 1:
            raise HTTPException(400, "A stacked container has one list of components")
        total = 0
        for t in tabs:
            if not isinstance(t, dict) or not isinstance(t.get("components", []), list):
                raise HTTPException(400, "Each container tab needs a title and a list of components")
            try:
                children = [ComponentIn.model_validate(x) for x in t.get("components", [])]
            except ValidationError as exc:
                raise HTTPException(400, f"A component in {c.title or 'a container'} is not valid") from exc
            total += len(children)
            for child in children:
                check(child, True)
        if total > MAX_CONTAINER_COMPONENTS:
            raise HTTPException(400, f"A container can hold up to {MAX_CONTAINER_COMPONENTS} components")

    for c in components:
        check(c, False)


@app.get("/api/projects")
def list_projects(catalog: Catalog = Depends(get_catalog)) -> list[dict[str, Any]]:
    out = []
    for p in catalog.store.list_projects():
        p["datasets"] = [_dataset_summary(catalog.store, d) for d in p["dataset_ids"]]
        out.append(p)
    return out


@app.post("/api/projects")
def create_project(body: ProjectIn, catalog: Catalog = Depends(get_catalog)) -> dict[str, Any]:
    for d in body.dataset_ids:
        if not catalog.store.get_dataset(d):
            raise HTTPException(400, f"Unknown data set: {d}")
    store = catalog.store
    pid = store.create_project(body.name.strip(), body.description)
    for d in body.dataset_ids:
        store.add_project_dataset(pid, d)
    store.create_page(pid, "Page 1", 3, starter_components(body.dataset_ids[0]) if body.dataset_ids else [])
    return project_detail(pid, catalog, record=False)


@app.get("/api/projects/{project_id}")
def project_detail(project_id: int, catalog: Catalog = Depends(get_catalog),
                   record: bool = True) -> dict[str, Any]:
    p = _project(catalog.store, project_id)
    if record:
        catalog.store.record_project_view(project_id)
    p["datasets"] = [_dataset_summary(catalog.store, d) for d in p["dataset_ids"]]
    store = catalog.store
    if isinstance(store, SharedStore):
        p["share"] = store.info
        p["share_warnings"] = _ensure_share_access(store.info, store.owner_store, catalog.wh,
                                                   p["dataset_ids"])
    return p


@app.patch("/api/projects/{project_id}")
def update_project(project_id: int, body: ProjectPatch,
                   catalog: Catalog = Depends(get_catalog)) -> dict[str, Any]:
    _project(catalog.store, project_id)
    fields = {k: v for k, v in body.model_dump().items() if v is not None}
    if fields:
        catalog.store.update_project(project_id, **fields)
    return project_detail(project_id, catalog, record=False)


@app.delete("/api/projects/{project_id}")
def delete_project(project_id: int, catalog: Catalog = Depends(get_catalog),
                   user: User = Depends(current_user)) -> dict[str, str]:
    _project(catalog.store, project_id)
    if get_settings().multi_user:
        for sh in get_system().project_shares(user.id, project_id):
            _unshare(user, sh)
    catalog.store.delete_project(project_id)
    get_embeds().delete_project(user.id, project_id)
    return {"status": "deleted"}


# Sharing projects with other users

SHARE_CHECK_SECONDS = 600
_share_checked: dict[int, tuple[float, list[str]]] = {}


def _sample_tables(store: MetaStore, dataset_ids: list[str]) -> dict[str, str]:
    out = {}
    for d in dataset_ids:
        ds = store.get_dataset(d)
        if ds and ds.get("sample_table"):
            out[d] = ds["sample_table"]
    return out


def _ensure_share_access(info: dict[str, Any], owner_store: MetaStore, wh: Any,
                         dataset_ids: list[str], force: bool = False) -> list[str]:
    """Give the recipient read access to the project's sample tables, for each data set
    whose source they can already read. Returns a warning for each one they cannot."""
    import time

    hit = _share_checked.get(info["id"])
    if hit and not force and time.time() - hit[0] < SHARE_CHECK_SECONDS:
        return hit[1]
    warnings = []
    system = getattr(wh, "system", None)
    for d in dataset_ids:
        ds = owner_store.get_dataset(d)
        if not ds:
            continue
        reason = check_source_access(wh, ds)
        if reason:
            warnings.append(f"{ds['name']}: {reason}, so its components stay empty for them.")
            continue
        if system is not None and ds.get("sample_table"):
            try:
                grant_sample_read(system, ds["sample_table"], info["email"])
            except google_exceptions.GoogleAPICallError as exc:
                log.warning("Could not share %s with %s: %s", ds["sample_table"], info["email"], exc)
                warnings.append(f"{ds['name']}: Wayfinder could not give access to its sample ({exc.message}).")
    _share_checked[info["id"]] = (time.time(), warnings)
    return warnings


def _unshare(owner: User, share: dict[str, Any]) -> None:
    """Remove a share and the sample access it gave, unless another share from this owner needs it."""
    system_store = get_system()
    system_store.delete_share(share["id"])
    _share_checked.pop(share["id"], None)
    with _workspace_lock:
        for key in [k for k in _shared_workspaces if f":share:{share['id']}:" in k]:
            _shared_workspaces.pop(key, None)
    client = _shared.get("system")
    if client is None or effective_settings().warehouse == "local":
        return
    store = MetaStore(effective_settings().meta_db, owner.schema)
    project = store.get_project(share["project_id"])
    if not project:
        return
    still = set()
    for other in system_store.shared_with(share["email"]):
        if other["owner_id"] == owner.id:
            p = store.get_project(other["project_id"])
            still |= set(_sample_tables(store, p["dataset_ids"]).values()) if p else set()
    for table in set(_sample_tables(store, project["dataset_ids"]).values()) - still:
        try:
            revoke_sample_read(client, table, share["email"])
        except google_exceptions.GoogleAPICallError as exc:
            log.warning("Could not remove %s access to %s: %s", share["email"], table, exc)


class ShareIn(BaseModel):
    email: str = Field(min_length=3, max_length=320)
    role: Literal["view", "edit"] = "view"


def _owner_project(catalog: Catalog, project_id: int) -> dict[str, Any]:
    if not get_settings().multi_user:
        raise HTTPException(400, "Sharing needs Google sign-in (WAYFINDER_AUTH=google)")
    if isinstance(catalog.store, SharedStore):
        raise ShareDenied("Only the dashboard's owner can share it")
    return _project(catalog.store, project_id)


@app.get("/api/projects/{project_id}/shares")
def project_shares(project_id: int, catalog: Catalog = Depends(get_catalog),
                   user: User = Depends(current_user)) -> list[dict[str, Any]]:
    _owner_project(catalog, project_id)
    return get_system().project_shares(user.id, project_id)


@app.post("/api/projects/{project_id}/shares")
def share_project(project_id: int, body: ShareIn, catalog: Catalog = Depends(get_catalog),
                  user: User = Depends(current_user)) -> dict[str, Any]:
    p = _owner_project(catalog, project_id)
    email = body.email.strip().lower()
    if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email):
        raise HTTPException(400, "Enter an email address")
    if email == user.email.lower():
        raise HTTPException(400, "This is your own dashboard")
    settings = effective_settings()
    domain = email.rsplit("@", 1)[1]
    if settings.allowed_domains and domain not in settings.allowed_domains:
        raise HTTPException(400, f"{email} cannot sign in to Wayfinder: only {', '.join(settings.allowed_domains)} accounts can")
    system_store = get_system()
    share = system_store.share_project(user.id, project_id, email, body.role)
    _share_checked.pop(share["id"], None)
    with _workspace_lock:
        for key in [k for k in _shared_workspaces if f":share:{share['id']}:" in k]:
            _shared_workspaces.pop(key, None)
    recipient = system_store.find_user(email)
    warnings: list[str] = []
    note = ""
    if recipient is None:
        note = f"{email} has not signed in to Wayfinder yet. The dashboard appears under Shared with me when they do."
    else:
        try:
            wh = _warehouse(dataclasses.replace(settings, user_suffix=user.suffix), recipient)
            info = {"id": share["id"], "email": email}
            warnings = _ensure_share_access(info, catalog.store, wh, p["dataset_ids"], force=True)
        except HTTPException:
            note = f"{email} needs to sign in again before Wayfinder can check their access."
    return {"share": share, "warnings": warnings, "note": note,
            "shares": system_store.project_shares(user.id, project_id)}


@app.delete("/api/shares/{share_id}")
def delete_share(share_id: int, user: User = Depends(current_user)) -> dict[str, str]:
    share = get_system().get_share(share_id) if get_settings().multi_user else None
    if not share or share["owner_id"] != user.id:
        raise HTTPException(404, "Share not found")
    _unshare(user, share)
    return {"status": "deleted"}


@app.get("/api/shared")
def shared_with_me(user: User = Depends(current_user)) -> list[dict[str, Any]]:
    """Dashboards other users have shared with this user."""
    if not get_settings().multi_user:
        return []
    out = []
    for sh in get_system().shared_with(user.email):
        owner = get_system().get_user(sh["owner_id"])
        if owner is None:
            continue
        p = MetaStore(effective_settings().meta_db, owner.schema).get_project(sh["project_id"])
        if p is None:
            continue
        out.append({"share_id": sh["id"], "role": sh["role"], "owner_name": sh["owner_name"],
                    "owner_email": sh["owner_email"], "project_id": p["id"], "name": p["name"],
                    "description": p["description"], "page_count": len(p["pages"]),
                    "preview": page_preview(p["pages"][0]["components"] if p["pages"] else []),
                    "dataset_count": len(p["dataset_ids"]), "updated_at": p["updated_at"]})
    return out


@app.get("/api/shared/{share_id}")
def shared_project(share_id: int, ws: Workspace = Depends(get_workspace),
                   user: User = Depends(current_user)) -> dict[str, Any]:
    """What a share link opens. The share id must also be sent as the X-Wayfinder-Share header."""
    if ws.share is None or ws.share["id"] != share_id:
        share = get_system().get_share(share_id) if get_settings().multi_user else None
        if share and share["owner_id"] == user.id:
            return {"id": share_id, "project_id": share["project_id"], "role": "owner"}
        raise HTTPException(404, "This shared dashboard is not available to you")
    return ws.share


@app.post("/api/projects/{project_id}/datasets")
def add_project_dataset(project_id: int, body: ProjectDatasetIn,
                        catalog: Catalog = Depends(get_catalog)) -> dict[str, Any]:
    _project(catalog.store, project_id)
    if not catalog.store.get_dataset(body.dataset_id):
        raise HTTPException(400, f"Unknown data set: {body.dataset_id}")
    catalog.store.add_project_dataset(project_id, body.dataset_id)
    return project_detail(project_id, catalog, record=False)


@app.delete("/api/projects/{project_id}/datasets/{dataset_id}")
def remove_project_dataset(project_id: int, dataset_id: str,
                           catalog: Catalog = Depends(get_catalog)) -> dict[str, Any]:
    p = _project(catalog.store, project_id)
    used = [pg["title"] for pg in p["pages"]
            if any(c.get("dataset_id") == dataset_id for c in flat_components(pg["components"]))]
    if used:
        raise HTTPException(400, f"Remove the components that use this data set first (pages: {', '.join(used)})")
    catalog.store.remove_project_dataset(project_id, dataset_id)
    return project_detail(project_id, catalog, record=False)


class LinkIn(BaseModel):
    left_dataset: str
    left_attribute: str
    right_dataset: str
    right_attribute: str


class LinksIn(BaseModel):
    links: list[LinkIn] = Field(default_factory=list, max_length=20)


@app.put("/api/projects/{project_id}/links")
def set_project_links(project_id: int, body: LinksIn,
                      catalog: Catalog = Depends(get_catalog)) -> dict[str, Any]:
    """Replace the links between the project's data sets. A refinement on one linked
    data set filters the other to the records whose key matches."""
    store = catalog.store
    p = _project(store, project_id)
    seen = set()
    for k in body.links:
        if k.left_dataset == k.right_dataset:
            raise HTTPException(400, "Link two different data sets")
        pair = tuple(sorted((k.left_dataset, k.right_dataset)))
        if pair in seen:
            raise HTTPException(400, "Two data sets can only have one link")
        seen.add(pair)
        locations = set()
        for d, a in ((k.left_dataset, k.left_attribute), (k.right_dataset, k.right_attribute)):
            if d not in p["dataset_ids"]:
                raise HTTPException(400, f"Data set {d} is not in this dashboard")
            ds = store.get_dataset(d)
            profiles = {x["name"]: x for x in store.get_profiles(d)} if ds else {}
            if a not in profiles:
                raise HTTPException(400, f"Unknown column {a} in {ds['name'] if ds else d}")
            if profiles[a]["bq_type"].endswith("[]"):
                raise HTTPException(400, f"{a} is a list column and cannot be a link key")
            locations.add((ds.get("location") or "").upper())
        if len(locations) > 1:
            raise HTTPException(400, "Linked data sets must be in the same location")
    store.set_project_links(project_id, [k.model_dump() for k in body.links])
    return project_detail(project_id, catalog, record=False)


@app.post("/api/projects/{project_id}/pages")
def create_page(project_id: int, body: PageIn, catalog: Catalog = Depends(get_catalog)) -> dict[str, Any]:
    _check_components(catalog.store, project_id, body.components)
    page_id = catalog.store.create_page(project_id, body.title, body.columns,
                                        [c.model_dump() for c in body.components])
    return catalog.store.get_page(page_id)  # type: ignore[return-value]


@app.patch("/api/pages/{page_id}")
def update_page(page_id: int, body: PagePatch, catalog: Catalog = Depends(get_catalog)) -> dict[str, Any]:
    page = catalog.store.get_page(page_id)
    if not page:
        raise HTTPException(404, "Page not found")
    fields = body.model_dump(exclude_none=True)
    if body.components is not None:
        _check_components(catalog.store, page["project_id"], body.components)
        fields["components"] = [c.model_dump() for c in body.components]
    if fields:
        catalog.store.update_page(page_id, **fields)
    return catalog.store.get_page(page_id)  # type: ignore[return-value]


@app.delete("/api/pages/{page_id}")
def delete_page(page_id: int, catalog: Catalog = Depends(get_catalog)) -> dict[str, str]:
    if not catalog.store.get_page(page_id):
        raise HTTPException(404, "Page not found")
    catalog.store.delete_page(page_id)
    return {"status": "deleted"}


# Built front end (the Cloud Run container serves it from the backend).

def _mount_frontend() -> None:
    static = get_settings().static_dir
    if not static or not Path(static, "index.html").exists():
        return
    root = Path(static).resolve()

    @app.get("/{path:path}", include_in_schema=False)
    def frontend(path: str) -> FileResponse:
        if path.startswith(("api/", ".well-known/", "oauth/")) or path == "mcp":
            raise HTTPException(404, "Not found")
        file = (root / path).resolve()
        if path and file.is_file() and root in file.parents:
            return FileResponse(file)
        return FileResponse(root / "index.html")


# Share: bookmarks, snapshots, galleries and export

MAX_SNAPSHOT_BYTES = 4_000_000
CSV_EXPORT_ROWS = 200_000
TABLE_REF = re.compile(r"^[A-Za-z0-9_-]+\.[A-Za-z0-9_]+\.[A-Za-z_][A-Za-z0-9_]{0,1023}$")


class BookmarkIn(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    description: str = ""
    page_id: int | None = None
    refinements: dict[str, list[RefinementIn]] = {}


class SnapshotIn(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    comment: str = ""
    page_id: int | None = None
    component_id: str = ""
    image: str
    refinements: dict[str, list[RefinementIn]] = {}


class SnapshotPatch(BaseModel):
    title: str | None = Field(None, min_length=1, max_length=200)
    comment: str | None = None


class GalleryItem(BaseModel):
    snapshot_id: int
    caption: str = ""


class GalleryIn(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    description: str = ""
    items: list[GalleryItem] = []


class GalleryPatch(BaseModel):
    title: str | None = Field(None, min_length=1, max_length=200)
    description: str | None = None
    items: list[GalleryItem] | None = None


class ExportIn(ExploreQuery):
    columns: list[str] = []
    destination: Literal["csv", "bigquery", "gcs"] = "csv"
    table: str = ""          # project.dataset.table for BigQuery
    uri: str = ""            # gs://bucket/folder for Cloud Storage
    file_format: Literal["csv", "parquet"] = "csv"


def _refs_json(refs: dict[str, list[RefinementIn]]) -> dict[str, Any]:
    return {k: [r.model_dump() for r in v] for k, v in refs.items() if v}


def _owned(store: MetaStore, item: dict[str, Any] | None, what: str) -> dict[str, Any]:
    if not item or not store.get_project(int(item["project_id"])):
        raise HTTPException(404, f"{what} not found")
    return item


@app.get("/api/projects/{project_id}/bookmarks")
def list_bookmarks(project_id: int, catalog: Catalog = Depends(get_catalog)) -> list[dict[str, Any]]:
    _project(catalog.store, project_id)
    return catalog.store.list_bookmarks(project_id)


@app.post("/api/projects/{project_id}/bookmarks")
def add_bookmark(project_id: int, body: BookmarkIn,
                 catalog: Catalog = Depends(get_catalog)) -> dict[str, Any]:
    p = _project(catalog.store, project_id)
    if body.page_id is not None and body.page_id not in {pg["id"] for pg in p["pages"]}:
        raise HTTPException(400, "That page is not in this dashboard")
    bid = catalog.store.add_bookmark(project_id, body.page_id, body.name.strip(), body.description,
                                     _refs_json(body.refinements))
    return catalog.store.get_bookmark(bid) or {}


@app.delete("/api/bookmarks/{bookmark_id}")
def delete_bookmark(bookmark_id: int, catalog: Catalog = Depends(get_catalog)) -> dict[str, str]:
    _owned(catalog.store, catalog.store.get_bookmark(bookmark_id), "Bookmark")
    catalog.store.delete_bookmark(bookmark_id)
    return {"status": "deleted"}


@app.get("/api/projects/{project_id}/snapshots")
def list_snapshots(project_id: int, catalog: Catalog = Depends(get_catalog)) -> list[dict[str, Any]]:
    _project(catalog.store, project_id)
    return catalog.store.list_snapshots(project_id)


@app.post("/api/projects/{project_id}/snapshots")
def add_snapshot(project_id: int, body: SnapshotIn,
                 catalog: Catalog = Depends(get_catalog)) -> dict[str, Any]:
    _project(catalog.store, project_id)
    if not body.image.startswith("data:image/png;base64,"):
        raise HTTPException(400, "A snapshot image must be a PNG")
    if len(body.image) > MAX_SNAPSHOT_BYTES:
        raise HTTPException(400, "The snapshot image is too large")
    sid = catalog.store.add_snapshot(project_id, body.page_id, body.component_id, body.title.strip(),
                                     body.comment, body.image, _refs_json(body.refinements))
    return catalog.store.get_snapshot(sid) or {}


@app.get("/api/snapshots/{snapshot_id}/image")
def snapshot_image(snapshot_id: int, catalog: Catalog = Depends(get_catalog)) -> Response:
    snap = _owned(catalog.store, catalog.store.get_snapshot(snapshot_id, image=True), "Snapshot")
    data = base64.b64decode(snap["image"].split(",", 1)[1])
    return Response(data, media_type="image/png", headers={"Cache-Control": "private, max-age=86400"})


@app.patch("/api/snapshots/{snapshot_id}")
def update_snapshot(snapshot_id: int, body: SnapshotPatch,
                    catalog: Catalog = Depends(get_catalog)) -> dict[str, Any]:
    _owned(catalog.store, catalog.store.get_snapshot(snapshot_id), "Snapshot")
    fields = body.model_dump(exclude_none=True)
    if fields:
        catalog.store.update_snapshot(snapshot_id, **fields)
    return catalog.store.get_snapshot(snapshot_id) or {}


@app.delete("/api/snapshots/{snapshot_id}")
def delete_snapshot(snapshot_id: int, catalog: Catalog = Depends(get_catalog)) -> dict[str, str]:
    _owned(catalog.store, catalog.store.get_snapshot(snapshot_id), "Snapshot")
    catalog.store.delete_snapshot(snapshot_id)
    return {"status": "deleted"}


def _check_items(store: MetaStore, project_id: int, items: list[GalleryItem]) -> list[dict[str, Any]]:
    ids = {s["id"] for s in store.list_snapshots(project_id)}
    for i in items:
        if i.snapshot_id not in ids:
            raise HTTPException(400, f"Snapshot {i.snapshot_id} is not in this dashboard")
    return [i.model_dump() for i in items]


@app.get("/api/projects/{project_id}/galleries")
def list_galleries(project_id: int, catalog: Catalog = Depends(get_catalog)) -> list[dict[str, Any]]:
    _project(catalog.store, project_id)
    return catalog.store.list_galleries(project_id)


@app.post("/api/projects/{project_id}/galleries")
def add_gallery(project_id: int, body: GalleryIn,
                catalog: Catalog = Depends(get_catalog)) -> dict[str, Any]:
    _project(catalog.store, project_id)
    items = _check_items(catalog.store, project_id, body.items)
    gid = catalog.store.add_gallery(project_id, body.title.strip(), body.description, items)
    return catalog.store.get_gallery(gid) or {}


@app.patch("/api/galleries/{gallery_id}")
def update_gallery(gallery_id: int, body: GalleryPatch,
                   catalog: Catalog = Depends(get_catalog)) -> dict[str, Any]:
    g = _owned(catalog.store, catalog.store.get_gallery(gallery_id), "Gallery")
    fields: dict[str, Any] = body.model_dump(exclude_none=True, exclude={"items"})
    if body.items is not None:
        fields["items"] = _check_items(catalog.store, int(g["project_id"]), body.items)
    if fields:
        catalog.store.update_gallery(gallery_id, **fields)
    return catalog.store.get_gallery(gallery_id) or {}


@app.delete("/api/galleries/{gallery_id}")
def delete_gallery(gallery_id: int, catalog: Catalog = Depends(get_catalog)) -> dict[str, str]:
    _owned(catalog.store, catalog.store.get_gallery(gallery_id), "Gallery")
    catalog.store.delete_gallery(gallery_id)
    return {"status": "deleted"}


def _csv_value(v: Any) -> Any:
    if isinstance(v, (list, dict)):
        return json.dumps(v, default=str)
    return v


@app.post("/api/datasets/{dataset_id}/export", response_model=None)
def export_dataset(dataset_id: str, body: ExportIn,
                   explorer: Explorer = Depends(get_explorer)) -> Any:
    """Export the refined records: CSV download, a new BigQuery table, or files in GCS."""
    ds, sql = _explore_call(lambda: explorer.export_sql(dataset_id, body.columns, _refinements(body)))
    location = ds.get("location") or None
    safe = re.sub(r"[^A-Za-z0-9_-]+", "_", ds.get("name") or "export").strip("_") or "export"
    if body.destination == "csv":
        rows = explorer.wh.query(f"{sql} LIMIT {CSV_EXPORT_ROWS}", location=location)
        out = io.StringIO()
        writer = None
        for r in rows:
            if writer is None:
                writer = csv.DictWriter(out, fieldnames=list(r))
                writer.writeheader()
            writer.writerow({k: _csv_value(v) for k, v in r.items()})
        if writer is None:
            out.write(",".join(body.columns) + "\n" if body.columns else "")
        return Response(out.getvalue(), media_type="text/csv", headers={
            "Content-Disposition": f'attachment; filename="{safe}.csv"',
            "X-Wayfinder-Rows": str(len(rows)),
            "X-Wayfinder-Truncated": "true" if len(rows) >= CSV_EXPORT_ROWS else "false"})
    if body.destination == "bigquery":
        table = body.table.strip().replace("`", "")
        if not TABLE_REF.match(table):
            raise HTTPException(400, "Name the table as project.dataset.table")
        try:
            explorer.wh.get_table(table)
            exists = True
        except Exception:  # noqa: BLE001 - not found is what we want
            exists = False
        if exists:
            raise HTTPException(400, f"{table} already exists. Choose a new table name.")
        explorer.wh.query(f"CREATE OR REPLACE TABLE {prof.quote(table)} AS\n{sql}", location=location)
        n = explorer.wh.query(f"SELECT COUNT(*) AS n FROM {prof.quote(table)}", location=location)[0]["n"]
        return {"destination": "bigquery", "table": table, "rows": int(n)}
    uri = body.uri.strip().rstrip("/")
    if not re.match(r"^gs://[a-z0-9][a-z0-9._-]{1,220}(/[^*?]*)?$", uri):
        raise HTTPException(400, "Give a Cloud Storage folder such as gs://my-bucket/exports")
    if type(explorer.wh).__name__ == "LocalWarehouse":
        raise HTTPException(400, "Export to Cloud Storage needs BigQuery. It is not available in local mode.")
    files = f"{uri}/{safe}-*.{body.file_format}"
    options = f"uri='{files}', format='{body.file_format.upper()}', overwrite=true"
    if body.file_format == "csv":
        options += ", header=true"
    explorer.wh.query(f"EXPORT DATA OPTIONS({options}) AS\n{sql}", location=location)
    return {"destination": "gcs", "uri": files}


# Features with their own modules. They use this one, so they load last.
from .embed_api import get_embeds, router as embed_router  # noqa: E402

from .flows_api import router as flows_router  # noqa: E402

from .wrangles_api import router as wrangles_router  # noqa: E402

from . import mcp_auth, mcp_server  # noqa: E402

app.include_router(embed_router)
app.include_router(flows_router)
app.include_router(wrangles_router)
app.include_router(mcp_auth.router)
app.router.routes.extend([*mcp_auth.ROUTES, *mcp_server.ROUTES])
_mount_frontend()  # answers every other address, so it comes after the API
