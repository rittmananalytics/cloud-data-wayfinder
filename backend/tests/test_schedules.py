from datetime import datetime, timedelta, timezone

import pytest

from wayfinder import schedules as sched
from wayfinder.db import Database

UTC = timezone.utc


def test_next_run_daily_weekly_hourly():
    after = datetime(2026, 12, 20, 18, 30, tzinfo=UTC)  # a Sunday
    assert sched.next_run("daily", 6, 0, 0, "UTC", after) == datetime(2026, 12, 21, 6, 0, tzinfo=UTC)
    assert sched.next_run("daily", 19, 0, 0, "UTC", after) == datetime(2026, 12, 20, 19, 0, tzinfo=UTC)
    # Weekly on Monday (0) at 09:15.
    assert sched.next_run("weekly", 9, 15, 0, "UTC", after) == datetime(2026, 12, 21, 9, 15, tzinfo=UTC)
    # Weekly on Sunday, time already passed today: next week.
    assert sched.next_run("weekly", 8, 0, 6, "UTC", after) == datetime(2026, 12, 27, 8, 0, tzinfo=UTC)
    assert sched.next_run("hourly", 0, 10, 0, "UTC", after) == datetime(2026, 12, 20, 19, 10, tzinfo=UTC)
    assert sched.next_run("hourly", 0, 45, 0, "UTC", after) == datetime(2026, 12, 20, 18, 45, tzinfo=UTC)


def test_next_run_uses_wall_clock_time_in_the_zone():
    # 06:00 in London is 05:00 UTC in summer and 06:00 UTC in winter.
    summer = sched.next_run("daily", 6, 0, 0, "Europe/London", datetime(2026, 7, 1, 12, tzinfo=UTC))
    winter = sched.next_run("daily", 6, 0, 0, "Europe/London", datetime(2026, 12, 1, 12, tzinfo=UTC))
    assert summer.hour == 5 and winter.hour == 6


def test_check_rejects_bad_values():
    for args in [("monthly", 0, 0, 0, "UTC"), ("daily", 24, 0, 0, "UTC"), ("weekly", 0, 0, 7, "UTC"),
                 ("daily", 0, 0, 0, "Nowhere/City")]:
        with pytest.raises(sched.ScheduleError):
            sched.check(*args)


class FakeTransformer:
    def __init__(self):
        self.runs = {}
        self.started = []
        self.catalog = self
        self.profiled = []

    def rerun(self, table):
        rid = len(self.runs) + 1
        self.runs[rid] = {"id": rid, "state": "running", "target_table": table, "error": ""}
        self.started.append(table)
        return dict(self.runs[rid])

    def refresh_run(self, rid):
        run = dict(self.runs[rid])
        if run["state"] == "running" and run.get("done"):
            run["state"] = "succeeded"
            run["profile_needed"] = True
            self.runs[rid]["state"] = "succeeded"
        return run

    def profile(self, table):
        self.profiled.append(table)


def test_tick_starts_due_runs_and_finishes_them(tmp_path):
    store = sched.Schedules(Database(str(tmp_path / "s.db")))
    t0 = datetime(2026, 12, 20, 5, 0, tzinfo=UTC)
    s = store.save(1, "p.out.t", "daily", 6, 0, 0, "UTC", now=t0)
    assert s["next_run_at"] == "2026-12-20T06:00:00+00:00"
    assert s["summary"] == "Every day at 06:00 (UTC)"
    fake = FakeTransformer()
    assert sched.tick(store, lambda uid: fake, now=t0)["started"] == 0
    t1 = t0 + timedelta(hours=1, minutes=1)
    assert sched.tick(store, lambda uid: fake, now=t1)["started"] == 1
    s = store.get(1, "p.out.t")
    assert s["last_state"] == "running" and s["next_run_at"].startswith("2026-12-21T06:00")
    # Still running: nothing new starts, and the state stays.
    assert sched.tick(store, lambda uid: fake, now=t1 + timedelta(minutes=1)) == \
        {"started": 0, "finished": 0, "failed": 0, "skipped": 0}
    fake.runs[1]["done"] = True
    assert sched.tick(store, lambda uid: fake, now=t1 + timedelta(minutes=2))["finished"] == 1
    assert store.get(1, "p.out.t")["last_state"] == "succeeded"
    assert fake.profiled == ["p.out.t"]
    # A second server that read the same row cannot claim it again.
    row = store.active(datetime(2026, 12, 21, 7, tzinfo=UTC))[0]
    assert store.claim(row, datetime(2026, 12, 21, 7, tzinfo=UTC))
    assert not store.claim(row, datetime(2026, 12, 21, 7, tzinfo=UTC))


def test_tick_records_errors(tmp_path):
    store = sched.Schedules(Database(str(tmp_path / "s.db")))
    t0 = datetime(2026, 12, 20, 5, 0, tzinfo=UTC)
    store.save(1, "p.out.t", "hourly", 0, 30, 0, "UTC", now=t0)

    def broken(uid):
        raise RuntimeError("The user who set this schedule is disabled or removed")

    assert sched.tick(store, broken, now=t0 + timedelta(hours=1))["failed"] == 1
    s = store.get(1, "p.out.t")
    assert s["last_state"] == "failed" and "disabled" in s["last_error"]
    store.delete(1, "p.out.t")
    assert store.get(1, "p.out.t") is None


def test_cron():
    base = {"hour": 6, "minute": 5, "weekday": 0}
    assert sched.cron({**base, "frequency": "hourly"}) == "5 * * * *"
    assert sched.cron({**base, "frequency": "daily"}) == "5 6 * * *"
    assert sched.cron({**base, "frequency": "weekly"}) == "5 6 * * 1"  # Monday
    assert sched.cron({**base, "frequency": "weekly", "weekday": 6}) == "5 6 * * 0"  # Sunday


class FakeResponse:
    def __init__(self, status, body=None):
        self.status_code = status
        self._body = body or {}

    def json(self):
        return self._body


class FakeSession:
    def __init__(self):
        self.calls = []
        self.jobs = {}

    def patch(self, url, json):
        self.calls.append(("patch", url))
        name = url.split("/v1/", 1)[1]
        if name not in self.jobs:
            return FakeResponse(404)
        self.jobs[name] = json
        return FakeResponse(200)

    def post(self, url, json):
        self.calls.append(("post", url))
        self.jobs[json["name"]] = json
        return FakeResponse(200)

    def delete(self, url):
        self.calls.append(("delete", url))
        return FakeResponse(200 if self.jobs.pop(url.split("/v1/", 1)[1], None) else 404)


def test_cloud_scheduler_jobs(tmp_path):
    store = sched.Schedules(Database(str(tmp_path / "s.db")))
    s = store.save(3, "p.out.t", "weekly", 7, 30, 2, "Europe/London")
    session = FakeSession()
    cloud = sched.CloudScheduler("proj", "europe-west2", "app@proj.iam.gserviceaccount.com",
                                 "https://wf.example.com/", session=session)
    cloud.save(s)
    cloud.save(s)  # second save updates the same job
    assert [c[0] for c in session.calls] == ["patch", "post", "patch"]
    job = session.jobs[f"projects/proj/locations/europe-west2/jobs/wayfinder-refresh-{s['id']}"]
    assert job["schedule"] == "30 7 * * 3" and job["timeZone"] == "Europe/London"
    assert job["httpTarget"]["uri"] == "https://wf.example.com/api/schedules/tick"
    assert job["httpTarget"]["oidcToken"]["audience"] == "https://wf.example.com"
    cloud.delete(s)
    cloud.delete(s)  # already gone: no error
    assert not session.jobs


def test_tick_waits_for_runs(tmp_path):
    store = sched.Schedules(Database(str(tmp_path / "s.db")))
    t0 = datetime(2026, 12, 20, 5, 59, 30, tzinfo=UTC)
    store.save(1, "p.out.t", "daily", 6, 0, 0, "UTC", now=t0 - timedelta(hours=1))
    fake = FakeTransformer()
    original = fake.refresh_run

    def finish_on_second_check(rid, calls=[]):
        calls.append(rid)
        if len(calls) >= 2:
            fake.runs[rid]["done"] = True
        return original(rid)

    fake.refresh_run = finish_on_second_check
    # Called 30 seconds early, as Cloud Scheduler sometimes does: the run still starts.
    counts = sched.tick(store, lambda uid: fake, now=t0, wait=5, poll=0.01)
    assert counts["started"] == 1 and counts["finished"] == 1
    assert store.get(1, "p.out.t")["last_state"] == "succeeded"


def test_schedules_on_postgres():
    import os

    url = os.getenv("WAYFINDER_TEST_PG_URL", "")
    if not url:
        pytest.skip("Set WAYFINDER_TEST_PG_URL to run against Postgres")
    db = Database(url)
    db.execute("DROP TABLE IF EXISTS wf_schedules")
    store = sched.Schedules(db)
    t0 = datetime(2026, 12, 20, 5, 0, tzinfo=UTC)
    s = store.save(1, "p.out.t", "daily", 6, 0, 0, "UTC", now=t0)
    store.save(1, "p.out.t", "daily", 7, 0, 0, "UTC", now=t0)  # update, not a second row
    assert len(store.list_user(1)) == 1 and store.get(1, "p.out.t")["hour"] == 7
    row = store.active(t0 + timedelta(hours=3))[0]
    assert store.claim(row, t0 + timedelta(hours=3)) and not store.claim(row, t0 + timedelta(hours=3))
    store.delete(1, s["target_table"])
    db.execute("DROP TABLE wf_schedules")


def test_tick_token_audiences(monkeypatch):
    """A job saved under the run.app address keeps working after a move to a custom domain."""
    import pytest
    from fastapi import HTTPException
    from google.oauth2 import id_token
    from starlette.requests import Request

    from wayfinder import api

    sa = "wayfinder-app@p.iam.gserviceaccount.com"

    class S:
        multi_user = True
        scheduler_service_account = sa
        public_url = "https://wayfinder.example.com"

    monkeypatch.setattr(api, "get_settings", lambda: S)
    claims = {}
    monkeypatch.setattr(id_token, "verify_oauth2_token", lambda token, req, aud: dict(claims))

    def call(host):
        scope = {"type": "http", "method": "POST", "path": "/api/schedules/tick", "scheme": "http",
                 "query_string": b"", "server": (host, 80),
                 "headers": [(b"host", host.encode()), (b"authorization", b"Bearer t")]}
        api._check_scheduler(Request(scope))

    for aud, host in [("https://wayfinder.example.com", "wayfinder.example.com"),
                      ("https://wf-123.europe-west2.run.app", "wf-123.europe-west2.run.app")]:
        claims.update(aud=aud, email=sa, email_verified=True)
        call(host)
    claims.update(aud="https://other.example.com")
    with pytest.raises(HTTPException):
        call("wf-123.europe-west2.run.app")
    claims.update(aud="https://wayfinder.example.com", email="someone@example.com")
    with pytest.raises(HTTPException):
        call("wayfinder.example.com")
