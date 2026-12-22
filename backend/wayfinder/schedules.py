"""Scheduled refresh of data sets created in Transform.

A schedule re-runs the latest Dataform SQLX for an output table, hourly, daily or
weekly. Schedules are kept in the system store, so one routine finds every user's.
``tick`` starts the runs that are due and checks runs that are still going. A loop
inside the server calls it every minute. On Cloud Run a server can stop when nobody
is using it, so each schedule also gets a Cloud Scheduler job that calls the tick at
the scheduled time. The tick then waits for the runs it started, so their results
are recorded.
"""

from __future__ import annotations

import logging
import threading
import time
from datetime import datetime, timedelta, timezone
from typing import Any, Callable
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from .db import Database

log = logging.getLogger(__name__)

FREQUENCIES = ("hourly", "daily", "weekly")
WEEKDAYS = ("Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday")

SCHEMA = """
CREATE TABLE IF NOT EXISTS wf_schedules (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    target_table TEXT NOT NULL,        -- project.dataset.table written by Dataform
    frequency TEXT NOT NULL,           -- hourly, daily or weekly
    hour INTEGER DEFAULT 0,
    minute INTEGER DEFAULT 0,
    weekday INTEGER DEFAULT 0,         -- 0 is Monday
    timezone TEXT DEFAULT 'UTC',
    next_run_at TEXT NOT NULL,         -- UTC, ISO 8601
    last_run_id INTEGER,
    last_state TEXT DEFAULT '',
    last_error TEXT DEFAULT '',
    last_started_at TEXT,
    created_at TEXT,
    updated_at TEXT,
    UNIQUE (user_id, target_table)
);
"""


class ScheduleError(ValueError):
    pass


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _iso(t: datetime) -> str:
    return t.astimezone(timezone.utc).isoformat(timespec="seconds")


def _zone(name: str) -> ZoneInfo:
    try:
        return ZoneInfo(name or "UTC")
    except (ZoneInfoNotFoundError, ValueError) as exc:
        raise ScheduleError(f"Unknown time zone {name}") from exc


def check(frequency: str, hour: int, minute: int, weekday: int, tz: str) -> None:
    if frequency not in FREQUENCIES:
        raise ScheduleError("Choose hourly, daily or weekly")
    if not 0 <= hour <= 23 or not 0 <= minute <= 59:
        raise ScheduleError("Choose a time between 00:00 and 23:59")
    if not 0 <= weekday <= 6:
        raise ScheduleError("Choose a day of the week")
    _zone(tz)


def next_run(frequency: str, hour: int, minute: int, weekday: int, tz: str,
             after: datetime) -> datetime:
    """The first scheduled time after ``after``, in UTC. Times are wall-clock times in ``tz``."""
    zone = _zone(tz)
    local = after.astimezone(zone)
    if frequency == "hourly":
        t = local.replace(minute=minute, second=0, microsecond=0)
        while t <= local:
            t += timedelta(hours=1)
        return t.astimezone(timezone.utc)
    day = local.date()
    for i in range(0, 15):
        d = day + timedelta(days=i)
        if frequency == "weekly" and d.weekday() != weekday:
            continue
        t = datetime(d.year, d.month, d.day, hour, minute, tzinfo=zone)
        if t > local:
            return t.astimezone(timezone.utc)
    raise ScheduleError("Could not work out the next run")  # not reached


def cron(s: dict[str, Any]) -> str:
    """The schedule as a cron expression, for Cloud Scheduler (0 is Sunday in cron)."""
    if s["frequency"] == "hourly":
        return f"{s['minute']} * * * *"
    if s["frequency"] == "daily":
        return f"{s['minute']} {s['hour']} * * *"
    return f"{s['minute']} {s['hour']} * * {(s['weekday'] + 1) % 7}"


def describe(s: dict[str, Any]) -> str:
    if s["frequency"] == "hourly":
        return f"Every hour at {s['minute']:02d} minutes past"
    time = f"{s['hour']:02d}:{s['minute']:02d} ({s['timezone']})"
    if s["frequency"] == "daily":
        return f"Every day at {time}"
    return f"Every {WEEKDAYS[s['weekday']]} at {time}"


class Schedules:
    def __init__(self, db: Database) -> None:
        self.db = db
        db.script(SCHEMA)

    def _public(self, row: dict[str, Any] | None) -> dict[str, Any] | None:
        if not row:
            return None
        s = dict(row)
        s["summary"] = describe(s)
        return s

    def get(self, user_id: int, table: str) -> dict[str, Any] | None:
        rows = self.db.execute("SELECT * FROM wf_schedules WHERE user_id = ? AND target_table = ?",
                               (user_id, table))
        return self._public(rows[0] if rows else None)

    def list_user(self, user_id: int) -> list[dict[str, Any]]:
        rows = self.db.execute("SELECT * FROM wf_schedules WHERE user_id = ? ORDER BY target_table",
                               (user_id,))
        return [self._public(r) for r in rows]  # type: ignore[misc]

    def save(self, user_id: int, table: str, frequency: str, hour: int, minute: int,
             weekday: int, tz: str, now: datetime | None = None) -> dict[str, Any]:
        check(frequency, hour, minute, weekday, tz)
        now = now or _now()
        nxt = _iso(next_run(frequency, hour, minute, weekday, tz, now))
        self.db.execute(
            "INSERT INTO wf_schedules (user_id, target_table, frequency, hour, minute, weekday, "
            "timezone, next_run_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) "
            "ON CONFLICT(user_id, target_table) DO UPDATE SET frequency = excluded.frequency, "
            "hour = excluded.hour, minute = excluded.minute, weekday = excluded.weekday, "
            "timezone = excluded.timezone, next_run_at = excluded.next_run_at, "
            "updated_at = excluded.updated_at",
            (user_id, table, frequency, hour, minute, weekday, tz or "UTC", nxt, _iso(now), _iso(now)))
        return self.get(user_id, table) or {}

    def delete(self, user_id: int, table: str) -> None:
        self.db.execute("DELETE FROM wf_schedules WHERE user_id = ? AND target_table = ?",
                        (user_id, table))

    def delete_user(self, user_id: int) -> None:
        self.db.execute("DELETE FROM wf_schedules WHERE user_id = ?", (user_id,))

    def update(self, schedule_id: int, **fields: Any) -> None:
        sets = ", ".join(f"{k} = ?" for k in fields)
        self.db.execute(f"UPDATE wf_schedules SET {sets} WHERE id = ?", (*fields.values(), schedule_id))

    def claim(self, s: dict[str, Any], now: datetime) -> bool:
        """Move a due schedule on to its next time. False if another server got there first."""
        nxt = _iso(next_run(s["frequency"], s["hour"], s["minute"], s["weekday"], s["timezone"], now))
        rows = self.db.execute(
            "UPDATE wf_schedules SET next_run_at = ? WHERE id = ? AND next_run_at = ? RETURNING id",
            (nxt, s["id"], s["next_run_at"]))
        return bool(rows)

    def active(self, now: datetime) -> list[dict[str, Any]]:
        """Schedules that are due, or whose last run is still going."""
        rows = self.db.execute(
            "SELECT * FROM wf_schedules WHERE next_run_at <= ? OR last_state IN ('starting', 'running') "
            "ORDER BY next_run_at", (_iso(now),))
        return [dict(r) for r in rows]


# Returns the Transformer for a user id. Raises if the user cannot be used now.
TransformerFor = Callable[[int], Any]

_tick_lock = threading.Lock()


# Cloud Scheduler can call a few seconds early.
EARLY = timedelta(seconds=60)


def tick(schedules: Schedules, transformer_for: TransformerFor,
         now: datetime | None = None, wait: float = 0, poll: float = 15) -> dict[str, int]:
    """Start due refreshes and check running ones. With ``wait``, keep checking runs for up
    to that many seconds until they finish. Returns counts, for logs and tests."""
    counts = {"started": 0, "finished": 0, "failed": 0, "skipped": 0}
    if not _tick_lock.acquire(blocking=False if not wait else True, timeout=-1 if not wait else wait):
        return counts  # another tick is still working in this server
    try:
        deadline = time.monotonic() + wait
        first = True
        while True:
            at = (now or _now()) + (EARLY if first else timedelta(0))
            active = schedules.active(at)
            for s in active:
                if not first and s["last_state"] not in ("starting", "running"):
                    continue
                try:
                    _one(schedules, transformer_for, s, at, counts)
                except Exception as exc:  # noqa: BLE001 - recorded on the schedule
                    log.exception("Scheduled refresh of %s failed", s["target_table"])
                    schedules.update(s["id"], last_state="failed", last_error=str(exc)[:2000])
                    counts["failed"] += 1
            first = False
            running = [s for s in schedules.active(datetime.min.replace(tzinfo=timezone.utc))
                       if s["last_state"] in ("starting", "running")]
            if not running or time.monotonic() + poll > deadline:
                break
            time.sleep(poll)
    finally:
        _tick_lock.release()
    return counts


def _one(schedules: Schedules, transformer_for: TransformerFor, s: dict[str, Any],
         now: datetime, counts: dict[str, int]) -> None:
    t = None
    if s["last_state"] in ("starting", "running") and s["last_run_id"]:
        t = transformer_for(s["user_id"])
        run = t.refresh_run(int(s["last_run_id"]))
        if run["state"] not in ("starting", "running"):
            schedules.update(s["id"], last_state=run["state"], last_error=run.get("error") or "")
            counts["finished"] += 1
            if run.get("profile_needed"):
                try:
                    t.catalog.profile(run["target_table"])
                except Exception:  # noqa: BLE001 - stored on the data set by Catalog.profile
                    log.exception("Profiling %s after a scheduled refresh failed", run["target_table"])
            s["last_state"] = run["state"]
    if s["next_run_at"] > _iso(now):
        return
    if not schedules.claim(s, now):
        return
    if s["last_state"] in ("starting", "running"):
        counts["skipped"] += 1  # the last refresh has not finished: skip this one
        return
    t = t or transformer_for(s["user_id"])
    run = t.rerun(s["target_table"])
    schedules.update(s["id"], last_run_id=run["id"], last_state=run["state"],
                     last_error=run.get("error") or "", last_started_at=_iso(now))
    counts["started" if run["state"] != "failed" else "failed"] += 1


class CloudScheduler:
    """Keeps one Cloud Scheduler job per schedule, calling the tick at the scheduled time."""

    API = "https://cloudscheduler.googleapis.com/v1"

    def __init__(self, project: str, region: str, service_account: str, url: str,
                 session: Any = None) -> None:
        self.parent = f"projects/{project}/locations/{region}"
        self.service_account = service_account
        self.url = url.rstrip("/")
        self._session = session

    @property
    def session(self) -> Any:
        if self._session is None:
            from google.auth.transport.requests import AuthorizedSession

            from .bq import app_credentials

            self._session = AuthorizedSession(app_credentials())
        return self._session

    def name(self, s: dict[str, Any]) -> str:
        return f"{self.parent}/jobs/wayfinder-refresh-{s['id']}"

    def save(self, s: dict[str, Any]) -> None:
        self._save(self.name(s), f"refresh {s['target_table']}", cron(s), s["timezone"])

    def _save(self, name: str, what: str, when: str, tz: str) -> None:
        job = {
            "name": name,
            "description": f"Cloud Data Wayfinder: {what}",
            "schedule": when,
            "timeZone": tz or "UTC",
            "attemptDeadline": "1800s",
            "httpTarget": {
                "uri": f"{self.url}/api/schedules/tick",
                "httpMethod": "POST",
                "oidcToken": {"serviceAccountEmail": self.service_account, "audience": self.url},
            },
        }
        r = self.session.patch(f"{self.API}/{job['name']}", json=job)
        if r.status_code == 404:
            r = self.session.post(f"{self.API}/{self.parent}/jobs", json=job)
        if r.status_code >= 400:
            raise ScheduleError(f"Could not set up the Cloud Scheduler job: {_message(r)}")

    def delete(self, s: dict[str, Any]) -> None:
        self._delete(self.name(s))

    # Flows: a job for each schedule, and one that carries on with flows that are running.

    def save_flow(self, f: dict[str, Any]) -> None:
        self._save(f"{self.parent}/jobs/wayfinder-flow-{f['id']}", f"run flow {f['id']}", cron(f), f["timezone"])

    def delete_flow(self, f: dict[str, Any]) -> None:
        self._delete(f"{self.parent}/jobs/wayfinder-flow-{f['id']}")

    def carry_on(self) -> None:
        """Call the tick now, so a flow keeps going when nobody has Wayfinder open."""
        name = f"{self.parent}/jobs/wayfinder-flows"
        r = self.session.post(f"{self.API}/{name}:run", json={})
        if r.status_code == 404:
            # A job needs a schedule. Once a year does no harm: with nothing running, the tick does nothing.
            self._save(name, "carry on with running flows", "0 0 1 1 *", "UTC")
            r = self.session.post(f"{self.API}/{name}:run", json={})
        if r.status_code >= 400:
            raise ScheduleError(f"Could not start the Cloud Scheduler job: {_message(r)}")

    def _delete(self, name: str) -> None:
        r = self.session.delete(f"{self.API}/{name}")
        if r.status_code >= 400 and r.status_code != 404:
            raise ScheduleError(f"Could not remove the Cloud Scheduler job: {_message(r)}")


def _message(r: Any) -> str:
    try:
        return r.json()["error"]["message"]
    except Exception:  # noqa: BLE001 - not JSON
        return f"HTTP {r.status_code}"


class Loop:
    """Calls ``tick`` every ``seconds`` in a background thread."""

    def __init__(self, fn: Callable[[], Any], seconds: float = 60) -> None:
        self.fn = fn
        self.seconds = seconds
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None

    def start(self) -> None:
        if self._thread:
            return
        self._thread = threading.Thread(target=self._run, name="wayfinder-schedules", daemon=True)
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()

    def _run(self) -> None:
        while not self._stop.wait(self.seconds):
            try:
                self.fn()
            except Exception:  # noqa: BLE001 - keep the loop going
                log.exception("Scheduled refresh check failed")
