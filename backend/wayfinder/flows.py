"""Flows: published wrangles run in order, now or on a schedule.

A flow holds steps and links. A step is one published wrangle, known by the table it
writes. A link says that a step starts after another. A step starts once every step
before it has finished, so steps can follow one another, start together, or wait for
several others. Links never form a loop.

A run keeps its own copy of the steps and links, so a flow can change while it runs.
``advance`` moves a run on: it checks steps that are running and starts those that are
ready. Several servers may do this at the same time. Every change of state is claimed in
the database, so each step starts once.
"""

from __future__ import annotations

import json
import logging
import re
import threading
import time
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
from typing import Any

from . import schedules as sched
from .db import Database

log = logging.getLogger(__name__)

MAX_STEPS = 50
KEEP_RUNS = 50
STUCK_STARTING = timedelta(minutes=10)
STUCK_RUNNING = timedelta(hours=6)  # with no answer about the step in that time
TOGETHER = 8                        # steps started at the same moment

SCHEMA = """
CREATE TABLE IF NOT EXISTS wf_flows (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    description TEXT DEFAULT '',
    steps TEXT DEFAULT '[]',           -- JSON list of the tables the steps write
    links TEXT DEFAULT '[]',           -- JSON list of [from table, to table]
    frequency TEXT DEFAULT '',         -- '' when not scheduled
    hour INTEGER DEFAULT 0,
    minute INTEGER DEFAULT 0,
    weekday INTEGER DEFAULT 0,         -- 0 is Monday
    timezone TEXT DEFAULT 'UTC',
    next_run_at TEXT DEFAULT '',       -- UTC, ISO 8601
    active_run INTEGER DEFAULT 0,      -- the run going now, else 0
    created_at TEXT,
    updated_at TEXT
);
CREATE TABLE IF NOT EXISTS wf_flow_runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    flow_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    state TEXT NOT NULL,               -- running, succeeded, failed or stopped
    started_by TEXT NOT NULL,          -- person or schedule
    stopping INTEGER DEFAULT 0,
    error TEXT DEFAULT '',
    started_at TEXT,
    finished_at TEXT
);
CREATE INDEX IF NOT EXISTS wf_flow_runs_flow ON wf_flow_runs (flow_id);
CREATE TABLE IF NOT EXISTS wf_flow_steps (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    run_id INTEGER NOT NULL,
    target_table TEXT NOT NULL,
    after_tables TEXT DEFAULT '[]',    -- JSON list of the steps this one waits for
    state TEXT NOT NULL,               -- waiting, starting, running, succeeded, failed or skipped
    transform_run INTEGER,
    error TEXT DEFAULT '',
    started_at TEXT,
    finished_at TEXT
);
CREATE INDEX IF NOT EXISTS wf_flow_steps_run ON wf_flow_steps (run_id);
"""

Links = list[list[str]]


class FlowError(ValueError):
    pass


def before(links: Links, table: str) -> list[str]:
    """The steps ``table`` starts after."""
    return [a for a, b in links if b == table]


def _ancestors(links: Links, table: str) -> set[str]:
    seen: set[str] = set()
    todo = before(links, table)
    while todo:
        t = todo.pop()
        if t not in seen:
            seen.add(t)
            todo.extend(before(links, t))
    return seen


def order(steps: list[str], links: Links) -> list[list[str]]:
    """The steps in stages: each stage only waits for the ones before it. Refuses a loop."""
    left, stages = list(steps), []
    while left:
        ready = [t for t in left if not any(a in left for a in before(links, t))]
        if not ready:
            raise FlowError("These links make a loop, so the flow could never finish. "
                            "Remove one of them first.")
        stages.append(ready)
        left = [t for t in left if t not in ready]
    return stages


def check_graph(steps: list[str], links: Links) -> None:
    if len(set(steps)) != len(steps):
        raise FlowError("A wrangle can be in a flow once")
    if len(steps) > MAX_STEPS:
        raise FlowError(f"A flow can have up to {MAX_STEPS} wrangles")
    for a, b in links:
        if a not in steps or b not in steps:
            raise FlowError(f"{a if a not in steps else b} is not in this flow")
        if a == b:
            raise FlowError("A wrangle cannot start after itself")
    order(steps, links)


_TABLE = re.compile(r"`([^`]+)`")


def reads(run: dict[str, Any]) -> list[str]:
    """The tables a published wrangle reads: its data set first, then those it joins."""
    names = [run["dataset_id"], *_TABLE.findall(run["sqlx"] or "")]
    return [n for n in dict.fromkeys(names) if n != run["target_table"]]


class Flows:
    def __init__(self, db: Database) -> None:
        self.db = db
        db.script(SCHEMA)

    # Flows

    @staticmethod
    def _flow(row: dict[str, Any]) -> dict[str, Any]:
        f = dict(row)
        f["steps"] = json.loads(f["steps"])
        f["links"] = json.loads(f["links"])
        return f

    def of_user(self, user_id: int) -> list[dict[str, Any]]:
        return [self._flow(r) for r in self.db.execute(
            "SELECT * FROM wf_flows WHERE user_id = ? ORDER BY updated_at DESC, id DESC", (user_id,))]

    def get(self, user_id: int, flow_id: int) -> dict[str, Any] | None:
        rows = self.db.execute("SELECT * FROM wf_flows WHERE id = ? AND user_id = ?", (flow_id, user_id))
        return self._flow(rows[0]) if rows else None

    def create(self, user_id: int, name: str, description: str = "") -> int:
        now = sched._iso(sched._now())
        return self.db.insert(
            "INSERT INTO wf_flows (user_id, name, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
            (user_id, self._name(name), description.strip(), now, now))

    @staticmethod
    def _name(name: str) -> str:
        if not name.strip():
            raise FlowError("Give the flow a name")
        return name.strip()

    def _update(self, flow_id: int, **fields: Any) -> None:
        fields["updated_at"] = sched._iso(sched._now())
        sets = ", ".join(f"{k} = ?" for k in fields)
        self.db.execute(f"UPDATE wf_flows SET {sets} WHERE id = ?", (*fields.values(), flow_id))

    def rename(self, flow_id: int, name: str | None, description: str | None) -> None:
        fields = {}
        if name is not None:
            fields["name"] = self._name(name)
        if description is not None:
            fields["description"] = description.strip()
        if fields:
            self._update(flow_id, **fields)

    def set_graph(self, flow_id: int, steps: list[str], links: Links) -> None:
        links = [list(x) for x in dict.fromkeys((a, b) for a, b in links)]
        check_graph(steps, links)
        self._update(flow_id, steps=json.dumps(steps), links=json.dumps(links))

    def delete(self, flow_id: int) -> None:
        # Steps already sent to Dataform finish there. Nothing more starts.
        self.db.execute("DELETE FROM wf_flows WHERE id = ?", (flow_id,))
        self.db.execute("DELETE FROM wf_flow_steps WHERE run_id IN "
                        "(SELECT id FROM wf_flow_runs WHERE flow_id = ?)", (flow_id,))
        self.db.execute("DELETE FROM wf_flow_runs WHERE flow_id = ?", (flow_id,))

    # Schedule

    def set_schedule(self, flow_id: int, frequency: str, hour: int, minute: int, weekday: int, tz: str,
                     now: datetime | None = None) -> None:
        sched.check(frequency, hour, minute, weekday, tz)
        nxt = sched.next_run(frequency, hour, minute, weekday, tz, now or sched._now())
        self._update(flow_id, frequency=frequency, hour=hour, minute=minute, weekday=weekday,
                     timezone=tz or "UTC", next_run_at=sched._iso(nxt))

    def clear_schedule(self, flow_id: int) -> None:
        self._update(flow_id, frequency="", next_run_at="")

    def due(self, now: datetime) -> list[dict[str, Any]]:
        return [self._flow(r) for r in self.db.execute(
            "SELECT * FROM wf_flows WHERE frequency <> '' AND next_run_at <= ? ORDER BY next_run_at",
            (sched._iso(now),))]

    def claim_schedule(self, f: dict[str, Any], now: datetime) -> bool:
        """Move a due flow on to its next time. False if another server got there first."""
        nxt = sched._iso(sched.next_run(f["frequency"], f["hour"], f["minute"], f["weekday"], f["timezone"], now))
        return bool(self.db.execute(
            "UPDATE wf_flows SET next_run_at = ? WHERE id = ? AND next_run_at = ? RETURNING id",
            (nxt, f["id"], f["next_run_at"])))

    # Runs

    def start(self, f: dict[str, Any], started_by: str, now: datetime | None = None) -> int | None:
        """A new run with every step waiting. None when the flow is already running."""
        if not f["steps"]:
            raise FlowError("Add a wrangle to this flow first")
        run_id = self.db.insert(
            "INSERT INTO wf_flow_runs (flow_id, user_id, state, started_by, started_at) "
            "VALUES (?, ?, 'running', ?, ?)",
            (f["id"], f["user_id"], started_by, sched._iso(now or sched._now())))
        for stage in order(f["steps"], f["links"]):
            for t in stage:
                self.db.execute("INSERT INTO wf_flow_steps (run_id, target_table, after_tables, state) "
                                "VALUES (?, ?, ?, 'waiting')", (run_id, t, json.dumps(before(f["links"], t))))
        # The run counts only once the flow points at it.
        if not self.db.execute("UPDATE wf_flows SET active_run = ? WHERE id = ? AND active_run = 0 RETURNING id",
                               (run_id, f["id"])):
            self._drop_run(run_id)
            return None
        old = self.db.execute("SELECT id FROM wf_flow_runs WHERE flow_id = ? ORDER BY id DESC", (f["id"],))
        for r in old[KEEP_RUNS:]:
            self._drop_run(r["id"])
        return run_id

    def _drop_run(self, run_id: int) -> None:
        self.db.execute("DELETE FROM wf_flow_steps WHERE run_id = ?", (run_id,))
        self.db.execute("DELETE FROM wf_flow_runs WHERE id = ?", (run_id,))

    def active(self) -> list[dict[str, Any]]:
        return self.db.execute("SELECT r.* FROM wf_flow_runs r JOIN wf_flows f ON f.active_run = r.id ORDER BY r.id")

    def run(self, run_id: int) -> dict[str, Any] | None:
        rows = self.db.execute("SELECT * FROM wf_flow_runs WHERE id = ?", (run_id,))
        return {**rows[0], "steps": self.run_steps(run_id)} if rows else None

    def runs(self, flow_id: int, limit: int = 10) -> list[dict[str, Any]]:
        rows = self.db.execute("SELECT id FROM wf_flow_runs WHERE flow_id = ? ORDER BY id DESC LIMIT ?",
                               (flow_id, limit))
        return [r for r in (self.run(x["id"]) for x in rows) if r]

    def last_runs(self, user_id: int) -> dict[int, dict[str, Any]]:
        """Each flow's latest run, without its steps."""
        return {r["flow_id"]: r for r in self.db.execute(
            "SELECT * FROM wf_flow_runs WHERE id IN "
            "(SELECT MAX(id) FROM wf_flow_runs WHERE user_id = ? GROUP BY flow_id)", (user_id,))}

    def run_steps(self, run_id: int) -> list[dict[str, Any]]:
        rows = self.db.execute("SELECT * FROM wf_flow_steps WHERE run_id = ? ORDER BY id", (run_id,))
        return [{**r, "after_tables": json.loads(r["after_tables"])} for r in rows]

    def stop(self, flow_id: int) -> bool:
        """Start no more steps. Steps that are running finish."""
        return bool(self.db.execute(
            "UPDATE wf_flow_runs SET stopping = 1 WHERE id = (SELECT active_run FROM wf_flows WHERE id = ?) "
            "RETURNING id", (flow_id,)))

    def move(self, step: dict[str, Any], to: str, **fields: Any) -> bool:
        """Change a step's state. False if another server changed it first."""
        fields["state"] = to
        sets = ", ".join(f"{k} = ?" for k in fields)
        return bool(self.db.execute(f"UPDATE wf_flow_steps SET {sets} WHERE id = ? AND state = ? RETURNING id",
                                    (*fields.values(), step["id"], step["state"])))

    def finish(self, run: dict[str, Any], state: str, error: str = "") -> None:
        self.db.execute("UPDATE wf_flow_runs SET state = ?, error = ?, finished_at = ? WHERE id = ? AND state = 'running'",
                        (state, error, sched._iso(sched._now()), run["id"]))
        self.db.execute("UPDATE wf_flows SET active_run = 0 WHERE id = ? AND active_run = ?",
                        (run["flow_id"], run["id"]))


# Running

_locks: dict[int, threading.Lock] = {}
_locks_guard = threading.Lock()


def _age(iso: str | None) -> timedelta:
    return sched._now() - datetime.fromisoformat(iso) if iso else timedelta(0)


def advance(flows: Flows, transformer_for: sched.TransformerFor, run_id: int) -> list[tuple[Any, str]]:
    """Check a run's steps and start those that are ready, until there is nothing more to do now.
    Returns the outputs to profile, as (transformer, table)."""
    with _locks_guard:
        lock = _locks.setdefault(run_id, threading.Lock())
    if not lock.acquire(blocking=False):
        return []  # another request in this server is doing it
    try:
        written = _advance(flows, transformer_for, run_id)
    finally:
        lock.release()
    run = flows.run(run_id)
    if not run or run["state"] != "running":
        with _locks_guard:
            _locks.pop(run_id, None)
    return written


def _advance(flows: Flows, transformer_for: sched.TransformerFor, run_id: int) -> list[tuple[Any, str]]:
    written: list[tuple[Any, str]] = []
    run = flows.run(run_id)
    if not run or run["state"] != "running":
        return written
    try:
        t = transformer_for(run["user_id"])
    except Exception as exc:  # noqa: BLE001 - the user is gone, so the flow cannot run
        log.exception("Flow run %s", run_id)
        for s in run["steps"]:
            if s["state"] in ("waiting", "starting", "running"):
                flows.move(s, "failed", error=str(exc)[:2000], finished_at=sched._iso(sched._now()))
        flows.finish(run, "failed", str(exc)[:2000])
        return written
    with ThreadPoolExecutor(TOGETHER, thread_name_prefix="flow") as pool:
        while run and run["state"] == "running":
            jobs = [pool.submit(_check, flows, t, s, written) for s in run["steps"]
                    if s["state"] in ("starting", "running")]
            changed = any([j.result() for j in jobs])
            if changed:
                run = flows.run(run_id) or run
            state = {s["target_table"]: s["state"] for s in run["steps"]}
            ready = []
            for s in run["steps"]:
                if s["state"] != "waiting":
                    continue
                needs = [state.get(a, "failed") for a in s["after_tables"]]
                if run["stopping"] or "failed" in needs or "skipped" in needs:
                    changed |= flows.move(s, "skipped")
                    state[s["target_table"]] = "skipped"  # so the steps after it are skipped in this pass
                elif all(n == "succeeded" for n in needs):
                    ready.append(s)
            changed |= any(list(pool.map(lambda s: _start(flows, t, s), ready)))
            run = flows.run(run_id)
            if not run:
                break
            states = [s["state"] for s in run["steps"]]
            if not any(s in ("waiting", "starting", "running") for s in states):
                failed = [s["target_table"].split(".")[-1] for s in run["steps"] if s["state"] == "failed"]
                flows.finish(run, "failed" if failed else "stopped" if "skipped" in states else "succeeded",
                             f"{', '.join(failed)} failed" if failed else "")
                break
            if not changed:
                break
    return written


def _start(flows: Flows, t: Any, step: dict[str, Any]) -> bool:
    if not flows.move(step, "starting", started_at=sched._iso(sched._now())):
        return False
    step = {**step, "state": "starting"}
    try:
        run = t.rerun(step["target_table"])
        if run["state"] == "failed":
            raise FlowError(run.get("error") or "This step could not start")
        flows.move(step, "running", transform_run=run["id"])
    except Exception as exc:  # noqa: BLE001 - shown on the step
        if not isinstance(exc, FlowError):
            log.exception("Starting %s in a flow", step["target_table"])
        flows.move(step, "failed", error=str(exc)[:2000], finished_at=sched._iso(sched._now()))
    return True


def _check(flows: Flows, t: Any, step: dict[str, Any], written: list[tuple[Any, str]]) -> bool:
    """See whether a step has finished. True when its state changed."""
    now = sched._iso(sched._now())
    if step["state"] == "starting":
        return _age(step["started_at"]) > STUCK_STARTING and flows.move(
            step, "failed", finished_at=now, error="Wayfinder stopped while this step was starting. Run the flow again.")
    try:
        run = t.refresh_run(int(step["transform_run"]))
    except Exception as exc:  # noqa: BLE001 - asked again next time
        log.warning("Checking %s in a flow: %s", step["target_table"], exc)
        return _age(step["started_at"]) > STUCK_RUNNING and flows.move(
            step, "failed", finished_at=now, error=str(exc)[:2000])
    if run["state"] in ("starting", "running"):
        return False
    good = run["state"] == "succeeded"
    if not flows.move(step, "succeeded" if good else "failed", finished_at=now,
                      error="" if good else (run.get("error") or "This step was cancelled")[:2000]):
        return False
    if good:
        written.append((t, step["target_table"]))
    return True


def profile(written: list[tuple[Any, str]]) -> None:
    """Read the new contents of the outputs, so the Library shows them."""
    def one(item: tuple[Any, str]) -> None:
        try:
            item[0].catalog.profile(item[1])
        except Exception:  # noqa: BLE001 - stored on the data set by Catalog.profile
            log.exception("Profiling %s after a flow", item[1])

    if written:
        with ThreadPoolExecutor(4, thread_name_prefix="flow-profile") as pool:
            list(pool.map(one, written))


def tick(flows: Flows, transformer_for: sched.TransformerFor, now: datetime | None = None,
         wait: float = 0, poll: float = 10) -> dict[str, int]:
    """Start flows that are due and move on those that are running. With ``wait``, carry on for up
    to that many seconds. ``running`` in the answer counts the flows still going."""
    counts = {"started": 0, "skipped": 0, "running": 0}
    at = (now or sched._now()) + sched.EARLY
    for f in flows.due(at):
        try:
            if not flows.claim_schedule(f, at):
                continue
            started = bool(f["steps"]) and flows.start(f, "schedule", now) is not None
            counts["started" if started else "skipped"] += 1  # skipped while the last run is still going
        except Exception:  # noqa: BLE001 - the other flows still run
            log.exception("Starting flow %s on its schedule", f["id"])
    deadline = time.monotonic() + wait
    with ThreadPoolExecutor(TOGETHER, thread_name_prefix="flows") as pool:
        while True:
            active = flows.active()
            jobs = [pool.submit(_advance_safely, flows, transformer_for, r["id"]) for r in active]
            for j in jobs:
                pool.submit(profile, j.result())  # the pool waits for these before it closes
            counts["running"] = len(flows.active())
            if not counts["running"] or time.monotonic() + poll > deadline:
                return counts
            time.sleep(poll)


def _advance_safely(flows: Flows, transformer_for: Callable[[int], Any], run_id: int) -> list[tuple[Any, str]]:
    try:
        return advance(flows, transformer_for, run_id)
    except Exception:  # noqa: BLE001 - tried again on the next tick
        log.exception("Flow run %s", run_id)
        return []
