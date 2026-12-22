"""The list of wrangles: every published one, and data sets with steps that are not published yet."""

from __future__ import annotations

import re
from typing import Any

from fastapi import APIRouter

from . import api as core
from . import flows_api
from .users import User

router = APIRouter()
STEPS = re.compile(r"^-- Steps: (\d+)$", re.M)  # written at the top of each SQLX file


def _run(r: dict[str, Any] | None) -> dict[str, Any] | None:
    return {k: r[k] for k in ("id", "state", "error", "created_at", "finished_at")} if r else None


def listing(user: User, ws: core.Workspace) -> list[dict[str, Any]]:
    """Newest first. A published wrangle is known by the table it writes, as in a flow."""
    store = ws.catalog.store
    datasets = {d["id"]: d for d in store.list_datasets()}
    newest, good = store.newest_runs()
    schedules = {s["target_table"]: s for s in core.get_schedules().list_user(user.id)}
    flows: dict[str, list[dict[str, Any]]] = {}
    for f in flows_api.get_flows().of_user(user.id):
        for table in f["steps"]:
            flows.setdefault(table, []).append({"id": f["id"], "name": f["name"]})

    def item(source: str, table: str, name: str, description: str, steps: int, run: dict[str, Any] | None,
             changed: str) -> dict[str, Any]:
        return {"table": table, "name": name, "description": description, "steps": steps,
                "source": {"id": source, "name": datasets[source]["name"] if source in datasets
                           else flows_api._short(source), "in_library": source in datasets},
                "last_run": _run(run), "schedule": schedules[table]["summary"] if table in schedules else "",
                "frequency": schedules[table]["frequency"] if table in schedules else "",
                "flows": flows.get(table, []), "changed_at": changed}

    out, published = [], set()
    for table, last in newest.items():
        ds, ok = datasets.get(table), good.get(table)
        if not ds or not ok:
            continue
        published.add(ok["dataset_id"])
        found = STEPS.search(ok["sqlx"])
        out.append(item(ok["dataset_id"], table, ds["name"], ok["description"], int(found[1]) if found else 0, last,
                        last["created_at"]))
    for source, script in store.scripts().items():
        if source in published or source not in datasets or not script["steps"]:
            continue
        tried = max((r for r in newest.values() if r["dataset_id"] == source and r["target_table"] not in good),
                    key=lambda r: r["id"], default=None)
        out.append(item(source, "", datasets[source]["name"], "", len(script["steps"]), tried,
                        max(script["updated_at"] or "", tried["created_at"] if tried else "")))
    return sorted(out, key=lambda w: (w["changed_at"], (w["last_run"] or {}).get("id", 0)), reverse=True)


@router.get("/api/wrangles")
def list_wrangles(user: User = flows_api.Me, ws: core.Workspace = flows_api.Ws) -> list[dict[str, Any]]:
    return listing(user, ws)
