"""HTTP API for flows: published wrangles run in order, now or on a schedule."""

from __future__ import annotations

import logging
from functools import lru_cache
from typing import Any, Literal

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException
from pydantic import BaseModel, Field

from . import api as core
from . import flows as fl
from . import schedules as sched
from .users import User

log = logging.getLogger("wayfinder")
router = APIRouter()


@lru_cache
def _store_for(db: Any) -> fl.Flows:
    return fl.Flows(db)


def get_flows() -> fl.Flows:
    return _store_for(core.get_system().db)


def run_flows(wait: float = 0) -> dict[str, int]:
    counts = fl.tick(get_flows(), core._transformer_for, wait=wait)
    if wait and counts["running"]:
        _carry_on()  # a request can only last so long: the next one goes on from here
    return counts


def _carry_on() -> None:
    cloud = core.cloud_scheduler()
    if cloud:
        try:
            cloud.carry_on()
        except Exception:  # noqa: BLE001 - the flow still runs while a server is up
            log.exception("Cloud Scheduler job for running flows")


def move_on(run_id: int) -> None:
    fl.profile(fl.advance(get_flows(), core._transformer_for, run_id))


def begin(run_id: int) -> None:
    """The first steps of a run someone started."""
    move_on(run_id)
    run = get_flows().run(run_id)
    if run and run["state"] == "running":
        _carry_on()


# What a flow looks like

def _owner(ws: core.Workspace) -> None:
    if ws.share:
        raise HTTPException(403, "Flows are not available in a dashboard shared with you")


def _get(user: User, flow_id: int) -> dict[str, Any]:
    f = get_flows().get(user.id, flow_id)
    if not f:
        raise HTTPException(404, "There is no flow at this address")
    return f


def _short(table: str) -> str:
    return table.split(".")[-1]


def available(ws: core.Workspace) -> dict[str, dict[str, Any]]:
    """The wrangles a flow can hold: those published at least once, by the table they write."""
    store = ws.catalog.store
    names = {d["id"]: d["name"] for d in store.list_datasets() if d["published"]}
    out = {}
    for table, name in names.items():
        run = store.latest_run(table)
        if run:
            out[table] = {"table": table, "name": name, "data_set": run["dataset_id"], "reads": fl.reads(run)}
    return out


def summary(f: dict[str, Any], last: dict[str, Any] | None) -> dict[str, Any]:
    return {"id": f["id"], "name": f["name"], "description": f["description"], "steps": len(f["steps"]),
            "schedule": _schedule(f), "last_run": _run_brief(last) if last else None,
            "created_at": f["created_at"], "updated_at": f["updated_at"]}


def _schedule(f: dict[str, Any]) -> dict[str, Any] | None:
    if not f["frequency"]:
        return None
    return {**{k: f[k] for k in ("frequency", "hour", "minute", "weekday", "timezone", "next_run_at")},
            "summary": sched.describe(f)}


def _run_brief(r: dict[str, Any]) -> dict[str, Any]:
    return {**{k: r[k] for k in ("id", "state", "started_by", "error", "started_at", "finished_at")},
            "stopping": bool(r["stopping"]) and r["state"] == "running"}


def view_run(r: dict[str, Any]) -> dict[str, Any]:
    return {**_run_brief(r), "steps": [
        {"table": s["target_table"], "name": _short(s["target_table"]), "after": s["after_tables"],
         "state": s["state"], "error": s["error"], "started_at": s["started_at"], "finished_at": s["finished_at"]}
        for s in r["steps"]]}


def view(ws: core.Workspace, f: dict[str, Any]) -> dict[str, Any]:
    store = ws.catalog.store
    steps = []
    for table in f["steps"]:
        ds, run = store.get_dataset(table), store.latest_run(table)
        inputs = []
        for t in fl.reads(run) if run else []:
            source = store.get_dataset(t)
            if source or t in f["steps"] or t == run["dataset_id"]:
                inputs.append({"table": t, "name": source["name"] if source else _short(t), "step": t in f["steps"],
                               "source_type": source["source_type"] if source else ""})
        earlier = fl._ancestors(f["links"], table)
        steps.append({
            "table": table, "name": ds["name"] if ds else _short(table), "in_library": bool(ds),
            "data_set": run["dataset_id"] if run else "", "inputs": inputs,
            "after": fl.before(f["links"], table),
            # Read by this step, written by the flow, but not certain to be written first.
            "not_waited_for": [i["table"] for i in inputs if i["step"] and i["table"] not in earlier]})
    return {**summary(f, None), "steps": steps, "runs": [view_run(r) for r in get_flows().runs(f["id"])]}


# Changing a flow. The assistant tools use these too.

def _try(fn: Any) -> Any:
    try:
        return fn()
    except (fl.FlowError, sched.ScheduleError) as exc:
        raise HTTPException(400, str(exc)) from exc


def add_steps(ws: core.Workspace, f: dict[str, Any], tables: list[str]) -> None:
    """Add wrangles. One that reads the output of another starts after it."""
    known = available(ws)
    steps, links = list(f["steps"]), list(f["links"])
    for t in dict.fromkeys(tables):
        if t not in known:
            raise HTTPException(400, f"{_short(t)} is not a published wrangle in your Library. "
                                     "Publish it first, then add it.")
        if t in steps:
            raise HTTPException(400, f"{known[t]['name']} is already in this flow")
        for other in steps:
            pairs = [[other, t]] if other in known[t]["reads"] else []
            if other in known and t in known[other]["reads"]:
                pairs.append([t, other])
            for a, b in pairs:
                if b not in fl._ancestors(links, a):  # two wrangles can read each other: keep the first
                    links.append([a, b])
        steps.append(t)
    _try(lambda: get_flows().set_graph(f["id"], steps, links))


def remove_step(f: dict[str, Any], table: str) -> None:
    """Take a wrangle out. The steps after it then follow the steps before it."""
    if table not in f["steps"]:
        raise HTTPException(404, f"{_short(table)} is not in this flow")
    first, then = fl.before(f["links"], table), [b for a, b in f["links"] if a == table]
    links = [x for x in f["links"] if table not in x] + [[a, b] for a in first for b in then]
    _try(lambda: get_flows().set_graph(f["id"], [t for t in f["steps"] if t != table], links))


def set_after(f: dict[str, Any], table: str, after: list[str]) -> None:
    if table not in f["steps"]:
        raise HTTPException(404, f"{_short(table)} is not in this flow")
    links = [x for x in f["links"] if x[1] != table] + [[a, table] for a in after]
    _try(lambda: get_flows().set_graph(f["id"], f["steps"], links))


def save_schedule(f: dict[str, Any], body: FlowScheduleIn) -> str:
    """Saves the schedule. Returns a warning when it runs only while a server is up."""
    if not f["steps"]:
        raise HTTPException(400, "Add a wrangle to this flow first")
    _try(lambda: get_flows().set_schedule(f["id"], body.frequency, body.hour, body.minute, body.weekday,
                                          body.timezone))
    cloud = core.cloud_scheduler()
    if cloud:
        try:
            cloud.save_flow(get_flows().get(f["user_id"], f["id"]))  # type: ignore[arg-type]
        except Exception as exc:  # noqa: BLE001 - the schedule still runs while a server is up
            log.exception("Cloud Scheduler job for flow %s", f["id"])
            return (f"Saved, but {exc} The flow runs only while Wayfinder has a server running. "
                    "Ask an administrator to rerun deploy/install.sh.")
    return ""


def _drop_job(f: dict[str, Any]) -> None:
    cloud = core.cloud_scheduler() if f["frequency"] else None
    if cloud:
        try:
            cloud.delete_flow(f)
        except Exception:  # noqa: BLE001 - a left-over job finds no schedule and does nothing
            log.exception("Removing the Cloud Scheduler job for flow %s", f["id"])


def clear_schedule(f: dict[str, Any]) -> None:
    get_flows().clear_schedule(f["id"])
    _drop_job(f)


def delete(f: dict[str, Any]) -> None:
    get_flows().delete(f["id"])
    _drop_job(f)


def start(f: dict[str, Any]) -> int:
    run_id = _try(lambda: get_flows().start(f, "person"))
    if run_id is None:
        raise HTTPException(409, "This flow is already running")
    return run_id


# Addresses

class FlowIn(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    description: str = Field("", max_length=2000)


class FlowPatch(BaseModel):
    name: str | None = Field(None, min_length=1, max_length=200)
    description: str | None = Field(None, max_length=2000)


class StepsIn(BaseModel):
    tables: list[str] = Field(min_length=1, max_length=fl.MAX_STEPS)


class AfterIn(BaseModel):
    table: str = Field(max_length=1024)
    after: list[str] = Field(max_length=fl.MAX_STEPS)


class FlowScheduleIn(BaseModel):
    frequency: Literal["hourly", "daily", "weekly"]
    hour: int = 0
    minute: int = 0
    weekday: int = 0
    timezone: str = Field(default="UTC", max_length=64)


def _ws(ws: core.Workspace = Depends(core.get_workspace)) -> core.Workspace:
    _owner(ws)
    return ws


Me = Depends(core.current_user)
Ws = Depends(_ws)


@router.get("/api/flows")
def list_flows(user: User = Me, ws: core.Workspace = Ws) -> list[dict[str, Any]]:
    last = get_flows().last_runs(user.id)
    names = {d["id"]: d["name"] for d in ws.catalog.store.list_datasets()}
    return [{**summary(f, last.get(f["id"])),
             "wrangles": [{"table": t, "name": names.get(t, _short(t))} for t in f["steps"]]}
            for f in get_flows().of_user(user.id)]


@router.post("/api/flows")
def create_flow(body: FlowIn, user: User = Me, ws: core.Workspace = Ws) -> dict[str, Any]:
    flow_id = _try(lambda: get_flows().create(user.id, body.name, body.description))
    return view(ws, _get(user, flow_id))


@router.get("/api/flows/wrangles")
def list_wrangles(ws: core.Workspace = Ws) -> list[dict[str, Any]]:
    names = {d["id"]: d["name"] for d in ws.catalog.store.list_datasets()}
    return [{"table": w["table"], "name": w["name"], "source": names.get(w["data_set"], _short(w["data_set"]))}
            for w in sorted(available(ws).values(), key=lambda w: w["name"].lower())]


@router.get("/api/flows/{flow_id}")
def get_flow(flow_id: int, tasks: BackgroundTasks, user: User = Me, ws: core.Workspace = Ws) -> dict[str, Any]:
    f = _get(user, flow_id)
    if f["active_run"]:
        tasks.add_task(move_on, f["active_run"])  # an open page keeps its flow going
    return view(ws, f)


@router.patch("/api/flows/{flow_id}")
def update_flow(flow_id: int, body: FlowPatch, user: User = Me, ws: core.Workspace = Ws) -> dict[str, Any]:
    _get(user, flow_id)
    _try(lambda: get_flows().rename(flow_id, body.name, body.description))
    return view(ws, _get(user, flow_id))


@router.delete("/api/flows/{flow_id}")
def delete_flow(flow_id: int, user: User = Me, ws: core.Workspace = Ws) -> dict[str, bool]:
    delete(_get(user, flow_id))
    return {"ok": True}


@router.post("/api/flows/{flow_id}/steps")
def add_flow_steps(flow_id: int, body: StepsIn, user: User = Me, ws: core.Workspace = Ws) -> dict[str, Any]:
    add_steps(ws, _get(user, flow_id), body.tables)
    return view(ws, _get(user, flow_id))


@router.delete("/api/flows/{flow_id}/steps")
def remove_flow_step(flow_id: int, table: str, user: User = Me, ws: core.Workspace = Ws) -> dict[str, Any]:
    remove_step(_get(user, flow_id), table)
    return view(ws, _get(user, flow_id))


@router.put("/api/flows/{flow_id}/after")
def set_flow_order(flow_id: int, body: AfterIn, user: User = Me, ws: core.Workspace = Ws) -> dict[str, Any]:
    set_after(_get(user, flow_id), body.table, body.after)
    return view(ws, _get(user, flow_id))


@router.put("/api/flows/{flow_id}/schedule")
def set_flow_schedule(flow_id: int, body: FlowScheduleIn, user: User = Me,
                      ws: core.Workspace = Ws) -> dict[str, Any]:
    warning = save_schedule(_get(user, flow_id), body)
    return {**view(ws, _get(user, flow_id)), "warning": warning}


@router.delete("/api/flows/{flow_id}/schedule")
def clear_flow_schedule(flow_id: int, user: User = Me, ws: core.Workspace = Ws) -> dict[str, Any]:
    clear_schedule(_get(user, flow_id))
    return view(ws, _get(user, flow_id))


@router.post("/api/flows/{flow_id}/run")
def run_flow(flow_id: int, tasks: BackgroundTasks, user: User = Me, ws: core.Workspace = Ws) -> dict[str, Any]:
    tasks.add_task(begin, start(_get(user, flow_id)))
    return view(ws, _get(user, flow_id))


@router.post("/api/flows/{flow_id}/stop")
def stop_flow(flow_id: int, tasks: BackgroundTasks, user: User = Me, ws: core.Workspace = Ws) -> dict[str, Any]:
    f = _get(user, flow_id)
    if not get_flows().stop(flow_id):
        raise HTTPException(409, "This flow is not running")
    tasks.add_task(move_on, f["active_run"])
    return view(ws, _get(user, flow_id))
