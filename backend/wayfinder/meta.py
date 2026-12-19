"""Catalog metadata store (SQLite).

Holds registered datasets, their attribute profiles, tags and view counts.
The data itself stays in BigQuery and GCS.
"""

from __future__ import annotations

import json
import sqlite3
import threading
from dataclasses import asdict
from datetime import datetime, timezone
from typing import Any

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
    views INTEGER DEFAULT 0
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
CREATE TABLE IF NOT EXISTS tags (
    dataset_id TEXT NOT NULL,
    tag TEXT NOT NULL,
    PRIMARY KEY (dataset_id, tag)
);
"""


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _json_default(value: Any) -> Any:
    if hasattr(value, "isoformat"):
        return value.isoformat()
    if isinstance(value, bytes):
        return value.decode("utf-8", "replace")
    return str(value)


class MetaStore:
    def __init__(self, path: str) -> None:
        self._conn = sqlite3.connect(path, check_same_thread=False)
        self._conn.row_factory = sqlite3.Row
        self._lock = threading.Lock()
        with self._lock:
            self._conn.executescript(SCHEMA)

    def _exec(self, sql: str, params: tuple | dict = ()) -> list[sqlite3.Row]:
        with self._lock:
            cur = self._conn.execute(sql, params)
            rows = cur.fetchall()
            self._conn.commit()
            return rows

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
        out = []
        for r in rows:
            d = dict(r)
            d["tags"] = tags.get(d["id"], [])
            d["attribute_names"] = attrs.get(d["id"], [])
            out.append(d)
        return out

    def delete_dataset(self, dataset_id: str) -> None:
        for table in ("attributes", "tags", "attribute_prefs", "saved_charts"):
            self._exec(f"DELETE FROM {table} WHERE dataset_id = ?", (dataset_id,))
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

    # Explore: attribute favourites and hidden flags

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

    # Explore: saved scratchpad charts (shown on Discover pages in a later step)

    def save_chart(self, dataset_id: str, title: str, config: dict[str, Any]) -> int:
        with self._lock:
            cur = self._conn.execute(
                "INSERT INTO saved_charts (dataset_id, title, config, created_at) VALUES (?, ?, ?, ?)",
                (dataset_id, title, json.dumps(config), _now()))
            self._conn.commit()
            return int(cur.lastrowid)

    def list_charts(self, dataset_id: str) -> list[dict[str, Any]]:
        rows = self._exec("SELECT * FROM saved_charts WHERE dataset_id = ? ORDER BY id", (dataset_id,))
        return [{**dict(r), "config": json.loads(r["config"])} for r in rows]

    def delete_chart(self, chart_id: int) -> None:
        self._exec("DELETE FROM saved_charts WHERE id = ?", (chart_id,))

    # Transform: scripts and Dataform runs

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

    def add_run(self, **fields: Any) -> int:
        fields.setdefault("created_at", _now())
        cols = ", ".join(fields)
        marks = ", ".join("?" for _ in fields)
        with self._lock:
            cur = self._conn.execute(f"INSERT INTO transform_runs ({cols}) VALUES ({marks})",
                                     tuple(fields.values()))
            self._conn.commit()
            return int(cur.lastrowid)

    def update_run(self, run_id: int, **fields: Any) -> None:
        sets = ", ".join(f"{k} = ?" for k in fields)
        self._exec(f"UPDATE transform_runs SET {sets} WHERE id = ?", (*fields.values(), run_id))

    def get_run(self, run_id: int) -> dict[str, Any] | None:
        rows = self._exec("SELECT * FROM transform_runs WHERE id = ?", (run_id,))
        return dict(rows[0]) if rows else None

    def list_runs(self, dataset_id: str) -> list[dict[str, Any]]:
        rows = self._exec("SELECT * FROM transform_runs WHERE dataset_id = ? ORDER BY id DESC",
                          (dataset_id,))
        return [dict(r) for r in rows]
