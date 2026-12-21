"""Dashboards shown inside other applications.

A dashboard's owner makes an *embed*: the whole dashboard or one item from it, view only.
The other application shows it in an iframe at ``/embed``. There are two kinds of access:

- ``link``: the address holds a random key. Anyone who has the address can see the embed.
- ``signed``: the application's server signs a short token for each viewer with the embed's
  secret (a JWT, HS256). The token can hold filters that the viewer cannot see or change.

An embed runs with its owner's access to the data. So the browser never sends a query: it names
an item of the dashboard, and the server builds that item's query from the saved dashboard.
The viewer's own filters are limited to columns that the embed already shows, and the filters
that the owner or the application set are always added.
"""

from __future__ import annotations

import hmac
import secrets
import time
from collections import deque
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any

from .db import Database
from .explore import Dimension, Measure, Refinement

SCHEMA = """
CREATE TABLE IF NOT EXISTS wf_embeds (
    id TEXT PRIMARY KEY,
    owner_id INTEGER NOT NULL,
    project_id INTEGER NOT NULL,
    component_id TEXT DEFAULT '',      -- empty for the whole dashboard
    name TEXT DEFAULT '',
    access TEXT DEFAULT 'link',        -- link or signed
    secret TEXT NOT NULL,              -- key or signing secret, encrypted when a secret key is set
    interactive INTEGER DEFAULT 1,     -- viewers can filter
    filters TEXT DEFAULT '{}',         -- filters that always apply, by data set
    created_at TEXT,
    last_used TEXT DEFAULT ''
);
"""

# A signed token must expire, at most this far ahead.
MAX_TOKEN_SECONDS = 24 * 3600
CLOCK_SKEW_SECONDS = 60
MAX_FILTERS = 20
MAX_FILTER_VALUES = 500
PAGE_ROWS = 100
# Requests an embed can make in a minute, on each server: a limit on what a public page can cost.
RATE_LIMIT = 600
CONTAINER = "container"


class EmbedError(Exception):
    """The embed cannot be shown. The message is safe to show to any viewer."""

    def __init__(self, message: str, status: int = 400) -> None:
        super().__init__(message)
        self.status = status


GONE = "This dashboard is no longer available here"


class EmbedStore:
    def __init__(self, db: Database) -> None:
        self.db = db
        db.script(SCHEMA)

    def add(self, owner_id: int, project_id: int, component_id: str, name: str, access: str,
            secret: str, interactive: bool, filters: str) -> str:
        embed_id = "e" + secrets.token_hex(8)
        self.db.execute(
            "INSERT INTO wf_embeds (id, owner_id, project_id, component_id, name, access, secret, interactive, "
            "filters, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (embed_id, owner_id, project_id, component_id, name, access, secret, int(interactive), filters,
             datetime.now(timezone.utc).isoformat(timespec="seconds")))
        return embed_id

    def get(self, embed_id: str) -> dict[str, Any] | None:
        rows = self.db.execute("SELECT * FROM wf_embeds WHERE id = ?", (embed_id,))
        return rows[0] if rows else None

    def list(self, owner_id: int, project_id: int) -> list[dict[str, Any]]:
        return self.db.execute(
            "SELECT * FROM wf_embeds WHERE owner_id = ? AND project_id = ? ORDER BY created_at DESC, id",
            (owner_id, project_id))

    def used(self, embed_id: str, now: str) -> None:
        self.db.execute("UPDATE wf_embeds SET last_used = ? WHERE id = ?", (now, embed_id))

    def delete(self, embed_id: str) -> None:
        self.db.execute("DELETE FROM wf_embeds WHERE id = ?", (embed_id,))

    def delete_project(self, owner_id: int, project_id: int) -> None:
        self.db.execute("DELETE FROM wf_embeds WHERE owner_id = ? AND project_id = ?", (owner_id, project_id))


# Tokens

def new_secret() -> str:
    return secrets.token_urlsafe(32)


def embed_id_of(token: str) -> str:
    """The embed a token is for, before anything about it is checked."""
    if token.count(".") == 1:
        return token.split(".")[0]
    import jwt

    try:
        return str(jwt.decode(token, options={"verify_signature": False}).get("embed") or "")
    except jwt.PyJWTError:
        return ""


def check_token(token: str, embed: dict[str, Any], secret: str) -> dict[str, Any]:
    """Check a token and return what it says. A link key says nothing more."""
    if embed["access"] == "link":
        if not hmac.compare_digest(token.encode(), f"{embed['id']}.{secret}".encode()):
            raise EmbedError(GONE, 404)
        return {}
    import jwt

    try:
        claims = jwt.decode(token, secret, algorithms=["HS256"], leeway=CLOCK_SKEW_SECONDS,
                            options={"require": ["exp"], "verify_aud": False})
    except jwt.ExpiredSignatureError as exc:
        raise EmbedError("This view has expired. Reload the page.", 401) from exc
    except jwt.PyJWTError as exc:
        raise EmbedError("The token for this dashboard is not valid", 401) from exc
    if float(claims["exp"]) > time.time() + MAX_TOKEN_SECONDS + CLOCK_SKEW_SECONDS:
        raise EmbedError("The token for this dashboard must expire within 24 hours", 401)
    return claims


class RateLimit:
    """At most ``limit`` calls a minute for each key, on this server."""

    def __init__(self, limit: int = RATE_LIMIT) -> None:
        self.limit = limit
        self._calls: dict[str, deque[float]] = {}

    def allow(self, key: str) -> bool:
        now = time.monotonic()
        calls = self._calls.setdefault(key, deque())
        while calls and calls[0] < now - 60:
            calls.popleft()
        if len(calls) >= self.limit:
            return False
        calls.append(now)
        return True


# What an embed shows

def children(c: dict[str, Any]) -> list[dict[str, Any]]:
    return [x for t in (c.get("config") or {}).get("tabs") or [] for x in t.get("components") or []]


def flat(components: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return [x for c in components for x in [c, *(children(c) if c.get("type") == CONTAINER else [])]]


def item_query(item: dict[str, Any]) -> tuple[str, list[Dimension], list[Measure]] | None:
    """The chart type, groups and numbers of an item, as the dashboard page asks for them."""
    cfg = item.get("config") or {}

    def measure(m: Any) -> Measure:
        m = m if isinstance(m, dict) else {}
        return Measure(agg=str(m.get("agg") or "count"), attribute=m.get("attribute") or None)

    kind = item["type"]
    if kind == "chart" and isinstance(cfg.get("spec"), dict):
        spec = cfg["spec"]
        return (str(spec.get("type") or "bar"),
                [Dimension(str(d["attribute"]), d.get("grain")) for d in spec.get("dimensions") or []],
                [measure(m) for m in spec.get("measures") or []])
    if kind == "summary":
        return "grouped", [], [measure(m) for m in cfg.get("metrics") or [{}]]
    if kind == "pivot" and cfg.get("rows"):
        return ("grouped", [Dimension(str(a)) for a in (cfg["rows"], cfg.get("columns")) if a],
                [measure(cfg.get("measure"))])
    if kind == "map" and cfg.get("attribute"):
        return "grouped", [Dimension(str(cfg["attribute"]))], [measure(cfg.get("measure"))]
    return None


@dataclass
class View:
    """An embed's pages and the data behind them, with the filters that always apply."""
    embed: dict[str, Any]
    project: dict[str, Any]
    pages: list[dict[str, Any]]
    fixed: dict[str, list[Refinement]] = field(default_factory=dict)

    def __post_init__(self) -> None:
        self.items = {c["id"]: c for p in self.pages for c in flat(p["components"])}
        used = {c["dataset_id"] for c in self.items.values() if c.get("dataset_id")}
        # The browser sees "d1" and not the table's name, which holds the project's id.
        self.dataset_ids = [d for d in self.project["dataset_ids"] if d in used]
        self.alias = {d: f"d{i + 1}" for i, d in enumerate(self.dataset_ids)}
        self.real = {a: d for d, a in self.alias.items()}
        self.links = [k for k in self.project.get("links") or []
                      if k["left_dataset"] in self.alias and k["right_dataset"] in self.alias]

    @property
    def interactive(self) -> bool:
        return bool(self.embed["interactive"])

    def dataset(self, alias: str) -> str:
        if alias not in self.real:
            raise EmbedError("This item is not available here", 404)
        return self.real[alias]

    def item(self, item_id: str) -> dict[str, Any]:
        item = self.items.get(item_id)
        if not item or item["type"] == CONTAINER:
            raise EmbedError("This item is not available here", 404)
        return item

    def shown_columns(self, dataset_id: str) -> set[str] | None:
        """Columns whose values the embed shows, which viewers can filter by. None means every column."""
        out: set[str] = set()
        for c in self.items.values():
            if c.get("dataset_id") != dataset_id:
                continue
            if c["type"] == "table":
                cols = (c.get("config") or {}).get("columns") or []
                if not cols:
                    return None
                out.update(str(x) for x in cols)
            elif c["type"] == "tagcloud":
                out.add(str((c.get("config") or {}).get("attribute") or ""))
            else:
                query = item_query(c)
                if query:
                    out.update(d.attribute for d in query[1])
                    if query[0] == "scatter":  # draws single rows
                        out.update(m.attribute for m in query[2] if m.attribute)
        return out - {""}

    def _joined(self, dataset_id: str, filters: dict[str, list[Refinement]]) -> list[Refinement]:
        """Filters that reach a data set from the data sets joined to it."""
        out = []
        for k in self.project.get("links") or []:
            if k["left_dataset"] == dataset_id:
                mine, other, theirs = k["left_attribute"], k["right_dataset"], k["right_attribute"]
            elif k["right_dataset"] == dataset_id:
                mine, other, theirs = k["right_attribute"], k["left_dataset"], k["left_attribute"]
            else:
                continue
            if filters.get(other):
                out.append(Refinement(attribute=mine, op="linked", link_dataset=other, link_attribute=theirs,
                                      link_refinements=filters[other]))
        return out

    def refinements(self, dataset_id: str, viewer: dict[str, list[Refinement]]) -> list[Refinement]:
        """Every filter on a data set: the fixed ones, the viewer's own, and those that arrive through joins."""
        both = {d: [*self.fixed.get(d, []), *viewer.get(d, [])] for d in {*self.fixed, *viewer}}
        return [*both.get(dataset_id, []), *self._joined(dataset_id, both)]

    def check_reach(self) -> None:
        """Refuse a view where a fixed filter does not limit one of the data sets shown."""
        limited = {d for d, refs in self.fixed.items() if refs}
        for d in limited:
            reached = {d} | {k["right_dataset"] if k["left_dataset"] == d else k["left_dataset"]
                             for k in self.project.get("links") or [] if d in (k["left_dataset"], k["right_dataset"])}
            for used in self.dataset_ids:
                if used not in limited and used not in reached:
                    raise EmbedError("The fixed filter does not reach every data set on this dashboard. "
                                     "Add a filter for each data set, or join them.")


def view_of(embed: dict[str, Any], project: dict[str, Any] | None) -> View:
    if not project:
        raise EmbedError(GONE, 404)
    pages = project["pages"]
    if embed["component_id"]:
        item = next((c for p in pages for c in flat(p["components"]) if c["id"] == embed["component_id"]), None)
        if not item:
            raise EmbedError(GONE, 404)
        pages = [{"id": 0, "title": item["title"], "columns": 1, "components": [{**item, "beside": False}]}]
    return View(embed, project, pages)


def token_filters(claims: dict[str, Any], view: View, datasets: dict[str, dict[str, Any]],
                  columns: dict[str, set[str]]) -> dict[str, list[Refinement]]:
    """Filters in a signed token: ``{"rides": {"city": ["London"]}}``, by data set name or id.

    Anything that cannot be applied is an error, so a mistake never shows more than intended."""
    raw = claims.get("filters")
    if raw is None:
        return {}
    if not isinstance(raw, dict) or len(raw) > MAX_FILTERS:
        raise EmbedError("The filters in the token must name data sets and columns")
    out: dict[str, list[Refinement]] = {}
    for name, cols in raw.items():
        ids = [d for d, ds in datasets.items() if name in (d, ds.get("name"))]
        if len(ids) != 1:
            raise EmbedError(f"The token filters {name}, which is not one data set on this dashboard")
        if not isinstance(cols, dict) or not cols:
            raise EmbedError(f"The token has no columns to filter {name} by")
        for column, values in cols.items():
            if column not in columns[ids[0]]:
                raise EmbedError(f"The token filters {name} by {column}, which is not one of its columns")
            values = values if isinstance(values, list) else [values]
            if not values or len(values) > MAX_FILTER_VALUES or not all(
                    isinstance(v, (str, int, float, bool)) for v in values):
                raise EmbedError(f"The token needs one or more values for {column}")
            out.setdefault(ids[0], []).append(Refinement(attribute=column, op="in", values=values))
    return out


def viewer_filters(view: View, filters: dict[str, list[Refinement]]) -> dict[str, list[Refinement]]:
    """The viewer's filters by real data set id, or an error for one the embed does not allow."""
    out: dict[str, list[Refinement]] = {}
    for alias, refs in filters.items():
        if not refs:
            continue
        if not view.interactive:
            raise EmbedError("This view cannot be filtered", 403)
        dataset_id = view.dataset(alias)
        allowed = view.shown_columns(dataset_id)
        if len(refs) > MAX_FILTERS:
            raise EmbedError("Too many filters")
        for r in refs:
            if r.op == "linked" or (allowed is not None and r.attribute not in allowed):
                raise EmbedError(f"This view cannot be filtered by {r.attribute}", 403)
        out[dataset_id] = refs
    return out


def public_columns(view: View, dataset_id: str, attributes: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Column profiles for the browser. Columns that are only counted or averaged give their name and type."""
    allowed = view.shown_columns(dataset_id)
    used: set[str] = set()
    for c in view.items.values():
        query = item_query(c) if c.get("dataset_id") == dataset_id else None
        if query:
            used.update(m.attribute for m in query[2] if m.attribute)
    out = []
    for a in attributes:
        if allowed is None or a["name"] in allowed:
            # A point map pairs the latitude column with the longitude column, and shows both.
            out.append(a)
        elif a["name"] in used:
            out.append({**{k: a.get(k) for k in ("name", "bq_type", "kind", "semantic_type")}, "rows": 0, "nulls": 0,
                        "distinct": None, "min": None, "max": None, "mean": None, "quartiles": None,
                        "top_values": [], "histogram": [], "information_potential": 0})
    return out


def public_component(view: View, c: dict[str, Any]) -> dict[str, Any]:
    out = {**c, "dataset_id": view.alias.get(c.get("dataset_id") or "", "")}
    if c.get("type") == CONTAINER:
        cfg = c.get("config") or {}
        out["config"] = {**cfg, "tabs": [{**t, "components": [public_component(view, x) for x in t.get("components") or []]}
                                         for t in cfg.get("tabs") or []]}
    return out
