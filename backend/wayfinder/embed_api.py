"""HTTP API for embeds: made by a dashboard's owner, and read by the page inside another application."""

from __future__ import annotations

import json
import logging
from collections.abc import Callable
from datetime import datetime, timezone
from functools import lru_cache
from typing import Any, Literal, TypeVar

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field

from . import api as core
from . import embed as em
from .catalog import Catalog
from .explore import ExploreError
from .sharing import SharedStore, ShareDenied
from .users import LOCAL_USER, Cipher, User

log = logging.getLogger("wayfinder")
router = APIRouter()
limit = em.RateLimit()
T = TypeVar("T")

EMBED_HEADER = "X-Wayfinder-Embed"


@lru_cache
def _store_for(db: Any) -> em.EmbedStore:
    return em.EmbedStore(db)


def get_embeds() -> em.EmbedStore:
    return _store_for(core.get_system().db)


def _on() -> None:
    if core.effective_settings().embedding != "on":
        raise HTTPException(404, "Embedding is turned off. An administrator can turn it on.")


def _seal(secret: str) -> str:
    key = core.get_settings().secret_key
    return Cipher(key).encrypt(secret) if key else secret


def _open(secret: str) -> str:
    key = core.get_settings().secret_key
    return Cipher(key).decrypt(secret) if key else secret


# For the owner

class EmbedIn(BaseModel):
    component_id: str = Field("", max_length=40)
    access: Literal["link", "signed"] = "link"
    interactive: bool = True
    filters: dict[str, list[core.RefinementIn]] = {}


def _public(e: dict[str, Any], secret: str = "") -> dict[str, Any]:
    out = {"id": e["id"], "component_id": e["component_id"], "name": e["name"], "access": e["access"],
           "interactive": bool(e["interactive"]), "filters": json.loads(e["filters"] or "{}"),
           "created_at": e["created_at"], "last_used": e["last_used"] or ""}
    if e["access"] == "link":
        out["token"] = f"{e['id']}.{_open(e['secret'])}"
    elif secret:
        out["secret"] = secret  # shown once, when the embed is made
    return out


def _owned(catalog: Catalog, project_id: int) -> dict[str, Any]:
    if isinstance(catalog.store, SharedStore):
        raise ShareDenied("Only the dashboard's owner can embed it")
    return core._project(catalog.store, project_id)


@router.get("/api/projects/{project_id}/embeds")
def list_embeds(project_id: int, catalog: Catalog = Depends(core.get_catalog),
                user: User = Depends(core.current_user)) -> list[dict[str, Any]]:
    _on()
    _owned(catalog, project_id)
    return [_public(e) for e in get_embeds().list(user.id, project_id)]


@router.post("/api/projects/{project_id}/embeds")
def add_embed(project_id: int, body: EmbedIn, catalog: Catalog = Depends(core.get_catalog),
              user: User = Depends(core.current_user)) -> dict[str, Any]:
    _on()
    project = _owned(catalog, project_id)
    unknown = [d for d in body.filters if d not in project["dataset_ids"]]
    if unknown:
        raise HTTPException(400, f"Data set {unknown[0]} is not in this dashboard")
    if any(r.op == "linked" for refs in body.filters.values() for r in refs):
        raise HTTPException(400, "Fixed filters cannot come from a join")
    filters = {d: refs for d, refs in body.filters.items() if refs}
    draft = {"id": "", "component_id": body.component_id, "interactive": body.interactive}
    try:
        view = em.view_of(draft, project)
        view.fixed = {d: [core.to_refinement(r) for r in refs] for d, refs in filters.items()}
        view.check_reach()
        name = view.pages[0]["title"] if body.component_id else project["name"]
    except em.EmbedError as exc:
        raise HTTPException(exc.status, str(exc)) from exc
    secret = em.new_secret()
    store = get_embeds()
    embed_id = store.add(user.id, project_id, body.component_id, name, body.access, _seal(secret), body.interactive,
                         json.dumps({d: [r.model_dump() for r in refs] for d, refs in filters.items()}))
    return _public(store.get(embed_id) or {}, secret)


@router.delete("/api/embeds/{embed_id}")
def delete_embed(embed_id: str, user: User = Depends(core.current_user)) -> dict[str, str]:
    e = get_embeds().get(embed_id)
    if not e or e["owner_id"] != user.id:
        raise HTTPException(404, "Embed not found")
    get_embeds().delete(embed_id)
    return {"status": "deleted"}


# For the page inside the other application. These routes use the embed's token and nothing else:
# a Wayfinder sign-in in the same browser is ignored.

class Opened:
    """An embed that a request may read, with its owner's workspace."""

    def __init__(self, view: em.View, ws: core.Workspace) -> None:
        self.view = view
        self.ws = ws


def open_embed(request: Request) -> Opened:
    _on()
    token = request.headers.get(EMBED_HEADER, "")
    e = get_embeds().get(em.embed_id_of(token)) if token else None
    if not e:
        raise HTTPException(404, em.GONE)
    if not limit.allow(e["id"]):
        raise HTTPException(429, "Too many requests. Try again in a minute.")
    owner = core.get_system().get_user(e["owner_id"]) if core.get_settings().multi_user else LOCAL_USER
    if not owner or owner.disabled:
        raise HTTPException(404, em.GONE)

    def run() -> Opened:
        claims = em.check_token(token, e, _open(e["secret"]))
        ws = core.workspace_for(owner)
        store = ws.catalog.store
        view = em.view_of(e, store.get_project(int(e["project_id"])))
        view.fixed = {d: [core.to_refinement(core.RefinementIn(**r)) for r in refs]
                      for d, refs in json.loads(e["filters"] or "{}").items()}
        if claims.get("filters") is not None:
            ids = view.project["dataset_ids"]
            named = em.token_filters(claims, view, {d: store.get_dataset(d) or {} for d in ids},
                                     {d: {p["name"] for p in store.get_profiles(d)} for d in ids})
            for d, refs in named.items():
                view.fixed.setdefault(d, []).extend(refs)
        view.check_reach()
        return Opened(view, ws)

    return _safe(run)


def _safe(fn: Callable[[], T]) -> T:
    """Run ``fn``. Anything that goes wrong becomes a message that tells a viewer nothing about the data."""
    try:
        return fn()
    except em.EmbedError as exc:
        raise HTTPException(exc.status, str(exc)) from exc
    except HTTPException as exc:
        log.warning("Embed failed: %s", exc.detail)
        raise HTTPException(503, "This dashboard cannot be shown now") from exc
    except (ExploreError, KeyError) as exc:
        log.warning("Embed failed: %s", exc)
        raise HTTPException(400, "This item cannot be shown") from exc
    except Exception as exc:  # noqa: BLE001 - logged, and hidden from the viewer
        log.exception("Embed failed")
        raise HTTPException(503, "This dashboard cannot be shown now") from exc


class ViewerQuery(BaseModel):
    filters: dict[str, list[core.RefinementIn]] = {}


class ItemQuery(ViewerQuery):
    sort: str | None = None
    descending: bool = False
    offset: int = Field(0, ge=0, le=1_000_000)


def _viewer(o: Opened, body: ViewerQuery) -> dict[str, list[Any]]:
    return em.viewer_filters(o.view, {a: [core.to_refinement(r) for r in refs] for a, refs in body.filters.items()})


@router.get("/api/embed/view")
def embed_view(o: Opened = Depends(open_embed)) -> dict[str, Any]:
    v = o.view
    store = o.ws.catalog.store
    get_embeds().used(v.embed["id"], datetime.now(timezone.utc).isoformat(timespec="seconds"))
    names = {d: (store.get_dataset(d) or {}).get("name") or "" for d in v.dataset_ids}
    own = json.loads(v.embed["filters"] or "{}")
    return {
        "title": v.pages[0]["title"] if v.embed["component_id"] else v.project["name"],
        "item": bool(v.embed["component_id"]),
        "interactive": v.interactive,
        "pages": [{"id": p["id"], "title": p["title"], "columns": p["columns"],
                   "components": [em.public_component(v, c) for c in p["components"]]} for p in v.pages],
        "datasets": [{"id": v.alias[d], "name": names[d]} for d in v.dataset_ids],
        "links": [{**k, "left_dataset": v.alias[k["left_dataset"]], "right_dataset": v.alias[k["right_dataset"]]}
                  for k in v.links],
        # Filters the owner chose are named on the page. Those in a signed token are not.
        "filters": {v.alias[d]: refs for d, refs in own.items() if d in v.alias},
    }


@router.post("/api/embed/datasets/{alias}/columns")
def embed_columns(alias: str, body: ViewerQuery, o: Opened = Depends(open_embed)) -> dict[str, Any]:
    def run() -> dict[str, Any]:
        d = o.view.dataset(alias)
        r = o.ws.explorer.attributes(d, o.view.refinements(d, _viewer(o, body)))
        base = o.ws.explorer.trail(d, o.view.refinements(d, {}))
        total = base["counts"][-1] if base["counts"] else base["total"]
        return {"total": total, "count": r["count"], "num_rows": None, "prefs": {},
                "attributes": em.public_columns(o.view, d, r["attributes"])}

    return _safe(run)


@router.post("/api/embed/datasets/{alias}/trail")
def embed_trail(alias: str, body: ViewerQuery, o: Opened = Depends(open_embed)) -> dict[str, Any]:
    """Rows left after each of the viewer's filters: those from joins first, then those on this data set."""
    def run() -> dict[str, Any]:
        d = o.view.dataset(alias)
        viewer = _viewer(o, body)
        fixed = o.view.refinements(d, {})
        joined = [r for r in o.view.refinements(d, viewer) if r.op == "linked"]
        joined = [r for r in joined if viewer.get(r.link_dataset or "")]
        counts = o.ws.explorer.trail(d, [*fixed, *joined, *viewer.get(d, [])])
        n = len(fixed)
        return {"total": counts["counts"][n - 1] if n else counts["total"], "counts": counts["counts"][n:]}

    return _safe(run)


@router.post("/api/embed/items/{item_id}")
def embed_item(item_id: str, body: ItemQuery, o: Opened = Depends(open_embed)) -> dict[str, Any]:
    """The data for one item: rows for a table, or the groups and numbers of a chart."""
    def run() -> dict[str, Any]:
        item = o.view.item(item_id)
        d = item["dataset_id"]
        refs = o.view.refinements(d, _viewer(o, body))
        if item["type"] == "table":
            cfg = item.get("config") or {}
            columns = [str(c) for c in cfg.get("columns") or []]
            if body.sort and columns and body.sort not in columns:
                raise em.EmbedError(f"This view cannot be sorted by {body.sort}", 403)
            size = min(em.PAGE_ROWS, max(1, int(cfg.get("page_size") or 25)))
            r = o.ws.explorer.records(d, columns, refs, body.sort, body.descending, size, body.offset)
        else:
            query = em.item_query(item)
            if not query:
                raise em.EmbedError("This item has no data to show")
            r = o.ws.explorer.chart(d, query[1], query[2], query[0], refs)
        return {**r, "sql": ""}

    return _safe(run)
