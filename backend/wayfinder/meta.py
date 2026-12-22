"""Catalog metadata store (SQLite or Postgres).

Holds registered datasets, their attribute profiles, tags and view counts.
The data itself stays in BigQuery and GCS.
"""

from __future__ import annotations

import json
from dataclasses import asdict
from datetime import datetime, timezone
from typing import Any

from .db import Database
from .profiling import AttributeProfile

SCHEMA = """
CREATE TABLE IF NOT EXISTS datasets (
    id TEXT PRIMARY KEY,              -- project.dataset.table of the source
    name TEXT NOT NULL,
    description TEXT DEFAULT '',
    source_type TEXT NOT NULL,        -- table, view, external, gcs
    source_uri TEXT DEFAULT '',       -- GCS URI for file-based datasets
    file_format TEXT DEFAULT '',
    location TEXT DEFAULT '',
    sample_table TEXT DEFAULT '',     -- project.dataset.table of the sample
    num_rows INTEGER,
    sample_rows INTEGER,
    num_attributes INTEGER,
    has_dates INTEGER DEFAULT 0,
    has_geo INTEGER DEFAULT 0,
    status TEXT DEFAULT 'registered', -- registered, profiling, ready, error
    error TEXT DEFAULT '',
    created_by TEXT DEFAULT '',
    created_at TEXT,
    updated_at TEXT,
    profiled_at TEXT,
    views INTEGER DEFAULT 0,
    partitioning TEXT DEFAULT '',     -- JSON partitions.Partition, for tables partitioned by time
    latest_only INTEGER DEFAULT 0     -- 1: read only the newest partition
);
CREATE TABLE IF NOT EXISTS attributes (
    dataset_id TEXT NOT NULL,
    position INTEGER NOT NULL,
    name TEXT NOT NULL,
    profile TEXT NOT NULL,            -- JSON AttributeProfile
    PRIMARY KEY (dataset_id, name)
);
CREATE TABLE IF NOT EXISTS attribute_prefs (
    dataset_id TEXT NOT NULL,
    name TEXT NOT NULL,
    favourite INTEGER DEFAULT 0,
    hidden INTEGER DEFAULT 0,
    PRIMARY KEY (dataset_id, name)
);
CREATE TABLE IF NOT EXISTS saved_charts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    dataset_id TEXT NOT NULL,
    title TEXT NOT NULL,
    config TEXT NOT NULL,             -- JSON: chart type, attributes, refinements
    created_at TEXT
);
CREATE TABLE IF NOT EXISTS transform_scripts (
    dataset_id TEXT PRIMARY KEY,
    steps TEXT NOT NULL,              -- JSON list of transform steps
    base_sample_table TEXT DEFAULT '',-- sample before any committed steps
    committed_table TEXT DEFAULT '',  -- sample table holding the committed steps
    committed_steps INTEGER DEFAULT 0,
    updated_at TEXT
);
CREATE TABLE IF NOT EXISTS transform_runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    dataset_id TEXT NOT NULL,         -- source dataset
    target_table TEXT NOT NULL,       -- project.dataset.table written by Dataform
    name TEXT NOT NULL,
    description TEXT DEFAULT '',
    sqlx_path TEXT NOT NULL,
    sqlx TEXT NOT NULL,
    invocation TEXT DEFAULT '',       -- Dataform workflow invocation resource name
    state TEXT DEFAULT 'starting',    -- starting, running, succeeded, failed, cancelled
    error TEXT DEFAULT '',
    created_at TEXT,
    finished_at TEXT
);
CREATE TABLE IF NOT EXISTS projects (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    description TEXT DEFAULT '',
    created_at TEXT,
    updated_at TEXT,
    views INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS project_datasets (
    project_id INTEGER NOT NULL,
    dataset_id TEXT NOT NULL,
    position INTEGER DEFAULT 0,
    PRIMARY KEY (project_id, dataset_id)
);
CREATE TABLE IF NOT EXISTS project_links (
    project_id INTEGER NOT NULL,      -- two data sets in a project joined on a key
    left_dataset TEXT NOT NULL,
    left_attribute TEXT NOT NULL,
    right_dataset TEXT NOT NULL,
    right_attribute TEXT NOT NULL,
    position INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS pages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER NOT NULL,
    title TEXT NOT NULL,
    position INTEGER DEFAULT 0,
    columns INTEGER DEFAULT 2,        -- layout: 1, 2 or 3 columns
    components TEXT DEFAULT '[]',     -- JSON list of page components
    created_at TEXT,
    updated_at TEXT
);
CREATE TABLE IF NOT EXISTS bookmarks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER NOT NULL,
    page_id INTEGER,
    name TEXT NOT NULL,
    description TEXT DEFAULT '',
    refinements TEXT DEFAULT '{}',    -- JSON: data set id -> refinements
    created_at TEXT
);
CREATE TABLE IF NOT EXISTS snapshots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER NOT NULL,
    page_id INTEGER,
    component_id TEXT DEFAULT '',
    title TEXT NOT NULL,
    comment TEXT DEFAULT '',
    image TEXT NOT NULL,              -- PNG as a data: URL
    refinements TEXT DEFAULT '{}',
    created_at TEXT
);
CREATE TABLE IF NOT EXISTS galleries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER NOT NULL,
    title TEXT NOT NULL,
    description TEXT DEFAULT '',
    items TEXT DEFAULT '[]',          -- JSON list of {snapshot_id, caption}
    created_at TEXT,
    updated_at TEXT
);
CREATE TABLE IF NOT EXISTS pins (
    kind TEXT NOT NULL,               -- dataset, project or shared
    ref TEXT NOT NULL,                -- data set id, project id or share id
    created_at TEXT,
    PRIMARY KEY (kind, ref)
);
CREATE TABLE IF NOT EXISTS recent_work (
    module TEXT NOT NULL,             -- analyze, wrangle, project or shared
    ref TEXT NOT NULL,                -- data set id, project id or share id
    detail TEXT DEFAULT '',           -- what the user was doing, in words
    path TEXT DEFAULT '',             -- where to go back to in the app
    used_at TEXT,
    PRIMARY KEY (module, ref)
);
CREATE TABLE IF NOT EXISTS tags (
    dataset_id TEXT NOT NULL,
    tag TEXT NOT NULL,
    PRIMARY KEY (dataset_id, tag)
);
"""


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def page_preview(components: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Kind and layout of each component on a page: enough to draw a small preview of it."""
    return [{"type": c.get("type"), "chart": (c.get("config") or {}).get("chart_type"),
             "span": c.get("span", 1), "beside": c.get("beside")} for c in components]


def _json_default(value: Any) -> Any:
    if hasattr(value, "isoformat"):
        return value.isoformat()
    if isinstance(value, bytes):
        return value.decode("utf-8", "replace")
    return str(value)


class MetaStore:
    """One user's Library, dashboards (projects) and Wrangle scripts.

    ``path`` is a SQLite file or a Postgres URL. ``schema`` keeps each user's
    metadata apart (a Postgres schema, or a separate SQLite file)."""

    def __init__(self, path: str | Database, schema: str = "") -> None:
        self.db = path if isinstance(path, Database) else Database(path, schema)
        self.db.script(SCHEMA)
        # Columns added since 1.0.
        have = self.db.columns("datasets")
        for name, kind in (("partitioning", "TEXT DEFAULT ''"), ("latest_only", "INTEGER DEFAULT 0")):
            if name not in have:
                exists = "IF NOT EXISTS " if self.db.postgres else ""
                self.db.script(f"ALTER TABLE datasets ADD COLUMN {exists}{name} {kind}")

    def _exec(self, sql: str, params: tuple | dict = ()) -> list[dict[str, Any]]:
        return self.db.execute(sql, params)

    # Datasets

    def upsert_dataset(self, **fields: Any) -> None:
        fields.setdefault("created_at", _now())
        fields["updated_at"] = _now()
        cols = ", ".join(fields)
        marks = ", ".join(f":{k}" for k in fields)
        updates = ", ".join(f"{k} = excluded.{k}" for k in fields if k not in ("id", "created_at"))
        self._exec(
            f"INSERT INTO datasets ({cols}) VALUES ({marks}) "
            f"ON CONFLICT(id) DO UPDATE SET {updates}",
            fields,
        )

    def update_dataset(self, dataset_id: str, **fields: Any) -> None:
        fields["updated_at"] = _now()
        sets = ", ".join(f"{k} = :{k}" for k in fields)
        self._exec(f"UPDATE datasets SET {sets} WHERE id = :_id", {**fields, "_id": dataset_id})

    def get_dataset(self, dataset_id: str) -> dict[str, Any] | None:
        rows = self._exec("SELECT * FROM datasets WHERE id = ?", (dataset_id,))
        if not rows:
            return None
        ds = dict(rows[0])
        ds["tags"] = self.get_tags(dataset_id)
        return ds

    def list_datasets(self) -> list[dict[str, Any]]:
        rows = self._exec("SELECT * FROM datasets")
        tags: dict[str, list[str]] = {}
        for r in self._exec("SELECT dataset_id, tag FROM tags ORDER BY tag"):
            tags.setdefault(r["dataset_id"], []).append(r["tag"])
        attrs: dict[str, list[str]] = {}
        for r in self._exec("SELECT dataset_id, name FROM attributes ORDER BY position"):
            attrs.setdefault(r["dataset_id"], []).append(r["name"])
        made = {r["target_table"] for r in self._exec(
            "SELECT DISTINCT target_table FROM transform_runs WHERE state = 'succeeded'")}
        out = []
        for r in rows:
            d = dict(r)
            d["published"] = d["id"] in made  # written by Wrangle
            d["tags"] = tags.get(d["id"], [])
            d["attribute_names"] = attrs.get(d["id"], [])
            out.append(d)
        return out

    def delete_dataset(self, dataset_id: str) -> None:
        for table in ("attributes", "tags", "attribute_prefs", "saved_charts", "project_datasets"):
            self._exec(f"DELETE FROM {table} WHERE dataset_id = ?", (dataset_id,))
        self._exec("DELETE FROM project_links WHERE left_dataset = ? OR right_dataset = ?", (dataset_id, dataset_id))
        self._exec("DELETE FROM pins WHERE kind = 'dataset' AND ref = ?", (dataset_id,))
        self._exec("DELETE FROM recent_work WHERE module IN ('analyze', 'wrangle') AND ref = ?", (dataset_id,))
        self._exec("DELETE FROM datasets WHERE id = ?", (dataset_id,))

    def record_view(self, dataset_id: str) -> None:
        self._exec("UPDATE datasets SET views = views + 1 WHERE id = ?", (dataset_id,))

    # Attributes

    def save_profiles(self, dataset_id: str, profiles: list[AttributeProfile]) -> None:
        self._exec("DELETE FROM attributes WHERE dataset_id = ?", (dataset_id,))
        for i, p in enumerate(profiles):
            self._exec(
                "INSERT INTO attributes (dataset_id, position, name, profile) VALUES (?, ?, ?, ?)",
                (dataset_id, i, p.name, json.dumps(asdict(p), default=_json_default)),
            )

    def get_profiles(self, dataset_id: str) -> list[dict[str, Any]]:
        rows = self._exec(
            "SELECT profile FROM attributes WHERE dataset_id = ? ORDER BY position", (dataset_id,)
        )
        return [json.loads(r["profile"]) for r in rows]

    # Tags

    def get_tags(self, dataset_id: str) -> list[str]:
        return [r["tag"] for r in self._exec(
            "SELECT tag FROM tags WHERE dataset_id = ? ORDER BY tag", (dataset_id,))]

    def set_tags(self, dataset_id: str, tags: list[str]) -> None:
        self._exec("DELETE FROM tags WHERE dataset_id = ?", (dataset_id,))
        for t in sorted({t.strip() for t in tags if t.strip()}):
            self._exec("INSERT INTO tags (dataset_id, tag) VALUES (?, ?)", (dataset_id, t))

    # Pinned items and recent work

    def list_pins(self) -> list[dict[str, Any]]:
        return self._exec("SELECT kind, ref FROM pins ORDER BY created_at, ref")

    def set_pin(self, kind: str, ref: str, pinned: bool) -> None:
        self._exec("DELETE FROM pins WHERE kind = ? AND ref = ?", (kind, ref))
        if pinned:
            self._exec("INSERT INTO pins (kind, ref, created_at) VALUES (?, ?, ?)",
                       (kind, ref, datetime.now(timezone.utc).isoformat()))

    def record_work(self, module: str, ref: str, detail: str, path: str) -> None:
        self._exec(
            "INSERT INTO recent_work (module, ref, detail, path, used_at) VALUES (?, ?, ?, ?, ?) "
            "ON CONFLICT(module, ref) DO UPDATE SET detail = excluded.detail, path = excluded.path, "
            "used_at = excluded.used_at",
            (module, ref, detail, path, datetime.now(timezone.utc).isoformat()))

    def list_work(self, limit: int = 50) -> list[dict[str, Any]]:
        return self._exec("SELECT * FROM recent_work ORDER BY used_at DESC LIMIT ?", (limit,))

    # Analyze: attribute favourites and hidden flags

    def get_prefs(self, dataset_id: str) -> dict[str, dict[str, bool]]:
        rows = self._exec("SELECT name, favourite, hidden FROM attribute_prefs WHERE dataset_id = ?",
                          (dataset_id,))
        return {r["name"]: {"favourite": bool(r["favourite"]), "hidden": bool(r["hidden"])} for r in rows}

    def set_pref(self, dataset_id: str, name: str, favourite: bool | None = None,
                 hidden: bool | None = None) -> None:
        current = self.get_prefs(dataset_id).get(name, {"favourite": False, "hidden": False})
        fav = current["favourite"] if favourite is None else favourite
        hid = current["hidden"] if hidden is None else hidden
        self._exec(
            "INSERT INTO attribute_prefs (dataset_id, name, favourite, hidden) VALUES (?, ?, ?, ?) "
            "ON CONFLICT(dataset_id, name) DO UPDATE SET favourite = excluded.favourite, "
            "hidden = excluded.hidden",
            (dataset_id, name, int(fav), int(hid)),
        )

    # Analyze: saved charts

    def save_chart(self, dataset_id: str, title: str, config: dict[str, Any]) -> int:
        return self.db.insert(
            "INSERT INTO saved_charts (dataset_id, title, config, created_at) VALUES (?, ?, ?, ?)",
            (dataset_id, title, json.dumps(config), _now()))

    def list_charts(self, dataset_id: str) -> list[dict[str, Any]]:
        rows = self._exec("SELECT * FROM saved_charts WHERE dataset_id = ? ORDER BY id", (dataset_id,))
        return [{**dict(r), "config": json.loads(r["config"])} for r in rows]

    def delete_chart(self, chart_id: int) -> None:
        self._exec("DELETE FROM saved_charts WHERE id = ?", (chart_id,))

    # Wrangle: scripts and Dataform runs

    def get_script(self, dataset_id: str) -> dict[str, Any]:
        rows = self._exec("SELECT * FROM transform_scripts WHERE dataset_id = ?", (dataset_id,))
        if not rows:
            return {"dataset_id": dataset_id, "steps": [], "base_sample_table": "",
                    "committed_table": "", "committed_steps": 0, "updated_at": None}
        r = dict(rows[0])
        r["steps"] = json.loads(r["steps"])
        return r

    def save_script(self, dataset_id: str, steps: list[dict[str, Any]], **fields: Any) -> None:
        current = self.get_script(dataset_id)
        merged = {k: fields.get(k, current[k])
                  for k in ("base_sample_table", "committed_table", "committed_steps")}
        self._exec(
            "INSERT INTO transform_scripts (dataset_id, steps, base_sample_table, committed_table, "
            "committed_steps, updated_at) VALUES (?, ?, ?, ?, ?, ?) "
            "ON CONFLICT(dataset_id) DO UPDATE SET steps = excluded.steps, "
            "base_sample_table = excluded.base_sample_table, "
            "committed_table = excluded.committed_table, "
            "committed_steps = excluded.committed_steps, updated_at = excluded.updated_at",
            (dataset_id, json.dumps(steps), merged["base_sample_table"], merged["committed_table"],
             int(merged["committed_steps"]), _now()),
        )

    def scripts(self) -> dict[str, dict[str, Any]]:
        """Every saved list of steps, by data set."""
        return {r["dataset_id"]: {"steps": json.loads(r["steps"]), "updated_at": r["updated_at"]}
                for r in self._exec("SELECT dataset_id, steps, updated_at FROM transform_scripts")}

    def newest_runs(self) -> tuple[dict[str, dict[str, Any]], dict[str, dict[str, Any]]]:
        """For each table written: its newest run, and its newest successful run."""
        newest, good = ({r["target_table"]: dict(r) for r in self._exec(
            f"SELECT * FROM transform_runs WHERE id IN "
            f"(SELECT MAX(id) FROM transform_runs {where} GROUP BY target_table)")}
            for where in ("", "WHERE state = 'succeeded'"))
        return newest, good

    def add_run(self, **fields: Any) -> int:
        fields.setdefault("created_at", _now())
        cols = ", ".join(fields)
        marks = ", ".join("?" for _ in fields)
        return self.db.insert(f"INSERT INTO transform_runs ({cols}) VALUES ({marks})",
                              tuple(fields.values()))

    def update_run(self, run_id: int, **fields: Any) -> None:
        sets = ", ".join(f"{k} = ?" for k in fields)
        self._exec(f"UPDATE transform_runs SET {sets} WHERE id = ?", (*fields.values(), run_id))

    def get_run(self, run_id: int) -> dict[str, Any] | None:
        rows = self._exec("SELECT * FROM transform_runs WHERE id = ?", (run_id,))
        return dict(rows[0]) if rows else None

    def latest_run(self, target_table: str) -> dict[str, Any] | None:
        """The latest successful run that wrote ``target_table``, else the latest run."""
        rows = self._exec("SELECT * FROM transform_runs WHERE target_table = ? "
                          "ORDER BY CASE WHEN state = 'succeeded' THEN 0 ELSE 1 END, id DESC LIMIT 1",
                          (target_table,))
        return dict(rows[0]) if rows else None

    def forget_output(self, target_table: str) -> None:
        """Remove what is known about a published table that no longer exists, and the steps saved on it."""
        self._exec("DELETE FROM transform_runs WHERE target_table = ?", (target_table,))
        self._exec("DELETE FROM transform_scripts WHERE dataset_id = ?", (target_table,))
        self.delete_dataset(target_table)

    def list_runs(self, dataset_id: str) -> list[dict[str, Any]]:
        rows = self._exec("SELECT * FROM transform_runs WHERE dataset_id = ? ORDER BY id DESC",
                          (dataset_id,))
        return [dict(r) for r in rows]

    # Dashboards (projects) and their pages

    def create_project(self, name: str, description: str = "") -> int:
        return self.db.insert(
            "INSERT INTO projects (name, description, created_at, updated_at) VALUES (?, ?, ?, ?)",
            (name, description, _now(), _now()))

    def touch_project(self, project_id: int) -> None:
        self._exec("UPDATE projects SET updated_at = ? WHERE id = ?", (_now(), project_id))

    def update_project(self, project_id: int, **fields: Any) -> None:
        fields["updated_at"] = _now()
        sets = ", ".join(f"{k} = ?" for k in fields)
        self._exec(f"UPDATE projects SET {sets} WHERE id = ?", (*fields.values(), project_id))

    def record_project_view(self, project_id: int) -> None:
        self._exec("UPDATE projects SET views = views + 1 WHERE id = ?", (project_id,))

    def list_projects(self) -> list[dict[str, Any]]:
        datasets: dict[int, list[str]] = {}
        for r in self._exec("SELECT project_id, dataset_id FROM project_datasets ORDER BY position"):
            datasets.setdefault(r["project_id"], []).append(r["dataset_id"])
        pages: dict[int, int] = {r["project_id"]: r["n"] for r in self._exec(
            "SELECT project_id, COUNT(*) AS n FROM pages GROUP BY project_id")}
        first: dict[int, list[dict[str, Any]]] = {}
        for r in self._exec("SELECT project_id, components FROM pages ORDER BY position, id"):
            first.setdefault(r["project_id"], json.loads(r["components"] or "[]"))
        out = []
        for r in self._exec("SELECT * FROM projects ORDER BY updated_at DESC, id DESC"):
            d = dict(r)
            d["dataset_ids"] = datasets.get(d["id"], [])
            d["page_count"] = pages.get(d["id"], 0)
            # Enough of the first page to draw a small preview of its layout.
            d["preview"] = page_preview(first.get(d["id"], []))
            out.append(d)
        return out

    def get_project(self, project_id: int) -> dict[str, Any] | None:
        rows = self._exec("SELECT * FROM projects WHERE id = ?", (project_id,))
        if not rows:
            return None
        p = dict(rows[0])
        p["dataset_ids"] = [r["dataset_id"] for r in self._exec(
            "SELECT dataset_id FROM project_datasets WHERE project_id = ? ORDER BY position", (project_id,))]
        p["pages"] = self.list_pages(project_id)
        p["links"] = self.list_links(project_id)
        return p

    def delete_project(self, project_id: int) -> None:
        for table in ("bookmarks", "snapshots", "galleries", "pages"):
            self._exec(f"DELETE FROM {table} WHERE project_id = ?", (project_id,))
        self._exec("DELETE FROM project_datasets WHERE project_id = ?", (project_id,))
        self._exec("DELETE FROM project_links WHERE project_id = ?", (project_id,))
        self._exec("DELETE FROM pins WHERE kind = 'project' AND ref = ?", (str(project_id),))
        self._exec("DELETE FROM recent_work WHERE module = 'project' AND ref = ?", (str(project_id),))
        self._exec("DELETE FROM projects WHERE id = ?", (project_id,))

    def add_project_dataset(self, project_id: int, dataset_id: str) -> None:
        pos = self._exec("SELECT COUNT(*) AS n FROM project_datasets WHERE project_id = ?", (project_id,))[0]["n"]
        self._exec("INSERT INTO project_datasets (project_id, dataset_id, position) VALUES (?, ?, ?) "
                   "ON CONFLICT DO NOTHING",
                   (project_id, dataset_id, pos))
        self.touch_project(project_id)

    def remove_project_dataset(self, project_id: int, dataset_id: str) -> None:
        self._exec("DELETE FROM project_datasets WHERE project_id = ? AND dataset_id = ?",
                   (project_id, dataset_id))
        self._exec("DELETE FROM project_links WHERE project_id = ? AND (left_dataset = ? OR right_dataset = ?)",
                   (project_id, dataset_id, dataset_id))
        self.touch_project(project_id)

    def list_links(self, project_id: int) -> list[dict[str, Any]]:
        return [{k: r[k] for k in ("left_dataset", "left_attribute", "right_dataset", "right_attribute")}
                for r in self._exec("SELECT * FROM project_links WHERE project_id = ? ORDER BY position",
                                    (project_id,))]

    def set_project_links(self, project_id: int, links: list[dict[str, str]]) -> None:
        self._exec("DELETE FROM project_links WHERE project_id = ?", (project_id,))
        for i, k in enumerate(links):
            self._exec("INSERT INTO project_links (project_id, left_dataset, left_attribute, right_dataset, "
                       "right_attribute, position) VALUES (?, ?, ?, ?, ?, ?)",
                       (project_id, k["left_dataset"], k["left_attribute"], k["right_dataset"],
                        k["right_attribute"], i))
        self.touch_project(project_id)

    def projects_for_dataset(self, dataset_id: str) -> list[dict[str, Any]]:
        rows = self._exec(
            "SELECT p.id, p.name FROM projects p JOIN project_datasets d ON d.project_id = p.id "
            "WHERE d.dataset_id = ? ORDER BY p.name", (dataset_id,))
        return [dict(r) for r in rows]

    @staticmethod
    def _page(row: dict[str, Any]) -> dict[str, Any]:
        d = dict(row)
        d["components"] = json.loads(d["components"] or "[]")
        return d

    def list_pages(self, project_id: int) -> list[dict[str, Any]]:
        return [self._page(r) for r in self._exec(
            "SELECT * FROM pages WHERE project_id = ? ORDER BY position, id", (project_id,))]

    def get_page(self, page_id: int) -> dict[str, Any] | None:
        rows = self._exec("SELECT * FROM pages WHERE id = ?", (page_id,))
        return self._page(rows[0]) if rows else None

    def create_page(self, project_id: int, title: str, columns: int = 2,
                    components: list[dict[str, Any]] | None = None) -> int:
        pos = self._exec("SELECT COALESCE(MAX(position) + 1, 0) AS n FROM pages WHERE project_id = ?",
                         (project_id,))[0]["n"]
        page_id = self.db.insert(
            "INSERT INTO pages (project_id, title, position, columns, components, created_at, updated_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?)",
            (project_id, title, pos, columns, json.dumps(components or []), _now(), _now()))
        self.touch_project(project_id)
        return page_id

    def update_page(self, page_id: int, **fields: Any) -> None:
        if "components" in fields:
            fields["components"] = json.dumps(fields["components"])
        fields["updated_at"] = _now()
        sets = ", ".join(f"{k} = ?" for k in fields)
        self._exec(f"UPDATE pages SET {sets} WHERE id = ?", (*fields.values(), page_id))
        page = self.get_page(page_id)
        if page:
            self.touch_project(page["project_id"])

    def delete_page(self, page_id: int) -> None:
        self._exec("DELETE FROM pages WHERE id = ?", (page_id,))

    # Share: bookmarks, snapshots and galleries

    def add_bookmark(self, project_id: int, page_id: int | None, name: str, description: str,
                     refinements: dict[str, Any]) -> int:
        return self.db.insert(
            "INSERT INTO bookmarks (project_id, page_id, name, description, refinements, created_at) "
            "VALUES (?, ?, ?, ?, ?, ?)",
            (project_id, page_id, name, description, json.dumps(refinements), _now()))

    def list_bookmarks(self, project_id: int) -> list[dict[str, Any]]:
        rows = self._exec("SELECT * FROM bookmarks WHERE project_id = ? ORDER BY id DESC", (project_id,))
        return [{**r, "refinements": json.loads(r["refinements"] or "{}")} for r in rows]

    def get_bookmark(self, bookmark_id: int) -> dict[str, Any] | None:
        rows = self._exec("SELECT * FROM bookmarks WHERE id = ?", (bookmark_id,))
        return {**rows[0], "refinements": json.loads(rows[0]["refinements"] or "{}")} if rows else None

    def delete_bookmark(self, bookmark_id: int) -> None:
        self._exec("DELETE FROM bookmarks WHERE id = ?", (bookmark_id,))

    def add_snapshot(self, project_id: int, page_id: int | None, component_id: str, title: str,
                     comment: str, image: str, refinements: dict[str, Any]) -> int:
        return self.db.insert(
            "INSERT INTO snapshots (project_id, page_id, component_id, title, comment, image, "
            "refinements, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            (project_id, page_id, component_id, title, comment, image, json.dumps(refinements), _now()))

    @staticmethod
    def _snapshot(row: dict[str, Any]) -> dict[str, Any]:
        d = {k: v for k, v in row.items() if k != "image"}
        d["refinements"] = json.loads(d.get("refinements") or "{}")
        return d

    def list_snapshots(self, project_id: int) -> list[dict[str, Any]]:
        rows = self._exec(
            "SELECT id, project_id, page_id, component_id, title, comment, refinements, created_at "
            "FROM snapshots WHERE project_id = ? ORDER BY id DESC", (project_id,))
        return [self._snapshot(r) for r in rows]

    def get_snapshot(self, snapshot_id: int, image: bool = False) -> dict[str, Any] | None:
        rows = self._exec("SELECT * FROM snapshots WHERE id = ?", (snapshot_id,))
        if not rows:
            return None
        d = self._snapshot(rows[0])
        if image:
            d["image"] = rows[0]["image"]
        return d

    def update_snapshot(self, snapshot_id: int, **fields: Any) -> None:
        sets = ", ".join(f"{k} = ?" for k in fields)
        self._exec(f"UPDATE snapshots SET {sets} WHERE id = ?", (*fields.values(), snapshot_id))

    def delete_snapshot(self, snapshot_id: int) -> None:
        self._exec("DELETE FROM snapshots WHERE id = ?", (snapshot_id,))
        for g in self._exec("SELECT id, items FROM galleries"):
            items = json.loads(g["items"] or "[]")
            kept = [i for i in items if i.get("snapshot_id") != snapshot_id]
            if len(kept) != len(items):
                self.update_gallery(int(g["id"]), items=kept)

    def add_gallery(self, project_id: int, title: str, description: str,
                    items: list[dict[str, Any]]) -> int:
        return self.db.insert(
            "INSERT INTO galleries (project_id, title, description, items, created_at, updated_at) "
            "VALUES (?, ?, ?, ?, ?, ?)",
            (project_id, title, description, json.dumps(items), _now(), _now()))

    def list_galleries(self, project_id: int) -> list[dict[str, Any]]:
        rows = self._exec("SELECT * FROM galleries WHERE project_id = ? ORDER BY id DESC", (project_id,))
        return [{**r, "items": json.loads(r["items"] or "[]")} for r in rows]

    def get_gallery(self, gallery_id: int) -> dict[str, Any] | None:
        rows = self._exec("SELECT * FROM galleries WHERE id = ?", (gallery_id,))
        return {**rows[0], "items": json.loads(rows[0]["items"] or "[]")} if rows else None

    def update_gallery(self, gallery_id: int, **fields: Any) -> None:
        if "items" in fields:
            fields["items"] = json.dumps(fields["items"])
        fields["updated_at"] = _now()
        sets = ", ".join(f"{k} = ?" for k in fields)
        self._exec(f"UPDATE galleries SET {sets} WHERE id = ?", (*fields.values(), gallery_id))

    def delete_gallery(self, gallery_id: int) -> None:
        self._exec("DELETE FROM galleries WHERE id = ?", (gallery_id,))
