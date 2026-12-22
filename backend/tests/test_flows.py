"""Flows: order, waiting, failures, schedules and the API."""

import os
import threading
from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient
from test_mcp import CITIES, RIDES, SEED, start  # noqa: F401 - shared set-up

from wayfinder import api, flows as fl, flows_api
from wayfinder import schedules as sched
from wayfinder.db import Database



class FakeTransformer:
    """Runs finish when told to."""

    def __init__(self):
        self.started, self.states, self.catalog, self.profiled = [], {}, self, []

    def rerun(self, table):
        self.started.append(table)
        if self.states.get(table) == "refuse":
            raise RuntimeError("no such table")
        return {"id": len(self.started), "state": "running"}

    def refresh_run(self, run_id):
        t = self.started[run_id - 1]
        s = self.states.get(t, "running")
        if s == "error":
            raise ConnectionError("try later")
        return {"state": s, "error": "bad column" if s == "failed" else ""}

    def profile(self, table):
        self.profiled.append(table)


@pytest.fixture
def flows(tmp_path):
    db = Database(os.getenv("WAYFINDER_TEST_PG_URL") or str(tmp_path / "f.db"))
    store = fl.Flows(db)
    for t in ("wf_flows", "wf_flow_runs", "wf_flow_steps"):
        db.execute(f"DELETE FROM {t}")
    return store


def make(flows, steps, links):
    i = flows.create(1, "Nightly")
    flows.set_graph(i, list(steps), [list(x) for x in links])
    return flows.get(1, i)


def go(flows, t, run_id):
    fl.profile(fl.advance(flows, lambda uid: t, run_id))
    return {s["target_table"]: s["state"] for s in flows.run(run_id)["steps"]}


def test_steps_follow_start_together_and_wait(flows):
    # a, then b and c together, then d once both have finished
    f = make(flows, "dcba", [("a", "b"), ("a", "c"), ("b", "d"), ("c", "d")])
    t = FakeTransformer()
    run = flows.start(f, "person")
    assert go(flows, t, run) == {"a": "running", "b": "waiting", "c": "waiting", "d": "waiting"}
    assert flows.start(flows.get(1, f["id"]), "person") is None  # already running
    t.states["a"] = "succeeded"
    assert go(flows, t, run) == {"a": "succeeded", "b": "running", "c": "running", "d": "waiting"}
    t.states["b"] = "succeeded"
    assert go(flows, t, run)["d"] == "waiting"
    t.states["c"] = "error"  # no answer: asked again next time
    assert go(flows, t, run)["c"] == "running"
    t.states["c"] = "succeeded"
    assert go(flows, t, run)["d"] == "running"
    t.states["d"] = "succeeded"
    go(flows, t, run)
    done = flows.run(run)
    assert done["state"] == "succeeded" and done["finished_at"]
    assert sorted(t.started) == list("abcd") and sorted(t.profiled) == list("abcd")
    assert flows.get(1, f["id"])["active_run"] == 0 and flows.active() == []


def test_steps_after_a_failure_are_skipped(flows):
    f = make(flows, "abcxy", [("a", "b"), ("b", "c"), ("x", "y")])
    t = FakeTransformer()
    t.states = {"a": "failed", "x": "succeeded", "y": "succeeded"}
    run = flows.start(f, "person")
    assert go(flows, t, run) == {"a": "failed", "b": "skipped", "c": "skipped", "x": "succeeded", "y": "succeeded"}
    r = flows.run(run)
    assert r["state"] == "failed" and r["error"] == "a failed"
    assert next(s for s in r["steps"] if s["target_table"] == "a")["error"] == "bad column"
    t.states["a"] = "refuse"
    again = flows.start(flows.get(1, f["id"]), "person")
    go(flows, t, again)
    assert next(s for s in flows.run(again)["steps"] if s["target_table"] == "a")["error"] == "no such table"


def test_stop_lets_running_steps_finish(flows):
    f = make(flows, "ab", [("a", "b")])
    t = FakeTransformer()
    run = flows.start(f, "person")
    go(flows, t, run)
    assert flows.stop(f["id"])
    assert go(flows, t, run) == {"a": "running", "b": "skipped"}
    t.states["a"] = "succeeded"
    go(flows, t, run)
    assert flows.run(run)["state"] == "stopped" and not flows.stop(f["id"])


def test_loops_and_strangers_are_refused(flows):
    f = make(flows, "abc", [("a", "b"), ("b", "c")])
    for links in ([("a", "b"), ("b", "c"), ("c", "a")], [("a", "a")], [("a", "z")]):
        with pytest.raises(fl.FlowError):
            flows.set_graph(f["id"], list("abc"), links)
    assert flows.get(1, f["id"])["links"] == [["a", "b"], ["b", "c"]]
    assert flows.get(2, f["id"]) is None
    with pytest.raises(fl.FlowError):
        flows.start(flows.get(1, flows.create(1, "Empty")), "person")


def test_two_servers_start_each_step_once(flows):
    f = make(flows, "abcdefgh", [])
    run = flows.start(f, "person")
    t = FakeTransformer()
    other = fl.Flows(Database(flows.db.url))
    barrier = threading.Barrier(2)

    def server(store):
        barrier.wait()
        fl._advance(store, lambda uid: t, run)

    threads = [threading.Thread(target=server, args=(s,)) for s in (flows, other)]
    [x.start() for x in threads]
    [x.join() for x in threads]
    assert sorted(t.started) == list("abcdefgh")


def test_the_schedule_starts_a_flow_and_skips_one_that_is_running(flows):
    f = make(flows, "ab", [("a", "b")])
    now = datetime(2027, 1, 4, 5, 0, tzinfo=timezone.utc)
    flows.set_schedule(f["id"], "daily", 6, 0, 0, "UTC", now)
    t = FakeTransformer()
    assert fl.tick(flows, lambda uid: t, now=now)["started"] == 0
    six = now + timedelta(hours=1)
    assert fl.tick(flows, lambda uid: t, now=six) == {"started": 1, "skipped": 0, "running": 1}
    assert fl.tick(flows, lambda uid: t, now=six)["started"] == 0
    assert fl.tick(flows, lambda uid: t, now=six + timedelta(days=1))["skipped"] == 1
    t.states = {"a": "succeeded", "b": "succeeded"}
    assert fl.tick(flows, lambda uid: t, now=six + timedelta(days=1), wait=5, poll=0.01)["running"] == 0
    r = flows.runs(f["id"])
    assert len(r) == 1 and r[0]["started_by"] == "schedule" and r[0]["state"] == "succeeded"
    assert t.profiled == ["a", "b"]
    flows.clear_schedule(f["id"])
    assert fl.tick(flows, lambda uid: t, now=six + timedelta(days=9))["started"] == 0


def test_a_removed_user_and_a_stuck_step_fail_the_run(flows):
    f = make(flows, "ab", [("a", "b")])
    run = flows.start(f, "schedule")

    def gone(uid):
        raise RuntimeError("The user is disabled")

    fl.advance(flows, gone, run)
    assert flows.run(run)["state"] == "failed" and flows.run(run)["error"] == "The user is disabled"
    run = flows.start(flows.get(1, f["id"]), "person")
    old = sched._iso(datetime.now(timezone.utc) - timedelta(minutes=11))
    flows.move(flows.run(run)["steps"][0], "starting", started_at=old)
    fl.advance(flows, lambda uid: FakeTransformer(), run)
    assert [s["state"] for s in flows.run(run)["steps"]] == ["failed", "skipped"]


# The API, with real wrangles in local mode

FILTER = {"kind": "filter", "params": {"mode": "keep"},
          "condition": [{"attribute": "city", "op": "in", "values": ["London", "Leeds"]}]}


@pytest.fixture
def app(tmp_path, monkeypatch):
    start(monkeypatch, tmp_path)
    flows_api._store_for.cache_clear()
    for t in ("wf_flows", "wf_flow_runs", "wf_flow_steps"):
        flows_api.get_flows().db.execute(f"DELETE FROM {t}")
    ws = api.workspace_for(api.LOCAL_USER)
    for t in ("transform_runs", "transform_scripts", "datasets"):  # a Postgres test database is kept between tests
        ws.catalog.store.db.execute(f"DELETE FROM {t}")
    ws.catalog.wh.run_script((SEED / "seed.sql").read_text())
    ws.catalog.scan_dataset("p.wayfinder_e2e", profile=True)
    with TestClient(api.app, base_url="http://localhost:8000") as c:
        yield c
    api.get_system.cache_clear()
    api.reset_workspaces()


def publish(c, source, steps, name):
    r = c.post(f"/api/datasets/{source}/transform/create", json={"steps": steps, "name": name}).json()
    r = c.get(f"/api/transform-runs/{r['id']}").json()
    assert r["state"] == "succeeded", r
    return r["target_table"]


def test_flow_api_builds_runs_and_deletes_a_flow(app):
    c = app
    first = publish(c, RIDES, [FILTER], "flow_a")
    join = {"kind": "join", "params": {"dataset": CITIES, "how": "left", "prefix": "",
                                       "keys": [{"left": "city", "right": "city"}], "columns": ["region"]}}
    joined = [x["name"] for x in api.workspace_for(api.LOCAL_USER).catalog.store.get_profiles(CITIES)]
    join["params"]["columns"] = [n for n in joined if n != "city"][:1]
    second = publish(c, first, [join], "flow_b")
    third = publish(c, RIDES, [FILTER], "flow_c")
    assert [w["name"] for w in c.get("/api/flows/wrangles").json()] == ["flow_a", "flow_b", "flow_c"]

    f = c.post("/api/flows", json={"name": "Nightly"}).json()
    url = f"/api/flows/{f['id']}"
    assert c.post(f"{url}/run").status_code == 400
    assert c.put(f"{url}/schedule", json={"frequency": "daily"}).status_code == 400
    assert c.post(f"{url}/steps", json={"tables": [RIDES]}).status_code == 400  # never wrangled
    # Added in the wrong order: the link still follows the data.
    f = c.post(f"{url}/steps", json={"tables": [second, first, third]}).json()
    by = {s["name"]: s for s in f["steps"]}
    assert by["flow_b"]["after"] == [first] and by["flow_a"]["after"] == [] and by["flow_c"]["after"] == []
    assert {i["table"]: i["step"] for i in by["flow_b"]["inputs"]} == {first: True, CITIES: False}
    assert c.post(f"{url}/steps", json={"tables": [first]}).status_code == 400

    f = c.put(f"{url}/after", json={"table": third, "after": [first, second]}).json()
    assert {s["name"]: s["after"] for s in f["steps"]}["flow_c"] == [first, second]
    loop = c.put(f"{url}/after", json={"table": first, "after": [third]})
    assert loop.status_code == 400 and "loop" in loop.json()["detail"]
    f = c.put(f"{url}/after", json={"table": second, "after": []}).json()
    assert {s["name"]: s["not_waited_for"] for s in f["steps"]}["flow_b"] == [first]
    c.put(f"{url}/after", json={"table": second, "after": [first]})

    wh = api.workspace_for(api.LOCAL_USER).catalog.wh
    n = lambda t: wh.query(f"SELECT COUNT(*) AS n FROM `{t}`")[0]["n"]  # noqa: E731
    was = n(second)
    wh.query(f"INSERT INTO `{RIDES}` SELECT * FROM `{RIDES}` WHERE city = 'London' LIMIT 3")
    assert c.post(f"{url}/run").json()["runs"][0]["state"] == "running"
    f = c.get(url).json()
    assert f["runs"][0]["state"] == "succeeded" and {s["state"] for s in f["runs"][0]["steps"]} == {"succeeded"}
    assert n(second) == was + 3  # the second step read what the first one wrote
    assert c.post(f"{url}/stop").status_code == 409

    f = c.put(f"{url}/schedule", json={"frequency": "weekly", "hour": 7, "weekday": 2, "timezone": "Europe/London"}).json()
    assert f["schedule"]["summary"] == "Every Wednesday at 07:00 (Europe/London)" and not f["warning"]
    assert c.put(f"{url}/schedule", json={"frequency": "daily", "hour": 30}).status_code == 400
    listed = c.get("/api/flows").json()[0]
    assert [w["name"] for w in listed["wrangles"]] == ["flow_b", "flow_a", "flow_c"]
    assert listed["steps"] == 3 and listed["last_run"]["state"] == "succeeded" and listed["schedule"]
    assert c.delete(f"{url}/schedule").json()["schedule"] is None

    # Without the middle step, the last one still follows the first.
    c.put(f"{url}/after", json={"table": third, "after": [second]})
    f = c.delete(f"{url}/steps", params={"table": second}).json()
    assert {s["name"]: s["after"] for s in f["steps"]} == {"flow_a": [], "flow_c": [first]}
    assert c.patch(url, json={"name": "Weekly", "description": "d"}).json()["name"] == "Weekly"
    assert c.delete(url).json() == {"ok": True}
    assert c.get(url).status_code == 404 and c.get("/api/flows").json() == []


def test_scheduled_work_uses_the_users_own_workspace(tmp_path, monkeypatch):
    """A refresh or flow that runs before its owner opens Wayfinder leaves their workspace usable."""
    monkeypatch.delenv("WAYFINDER_TEST_PG_URL", raising=False)
    start(monkeypatch, tmp_path, auth="google", secret_key="x" * 40, public_url="https://w.example.com",
          google_client_id="id", google_client_secret="secret")
    monkeypatch.setattr(api, "_warehouse", lambda settings, user: api._local_warehouse(settings))
    ann = api.get_system().sign_in("ann@example.com", "Ann", "", "", [])
    t = api._transformer_for(ann.id)
    assert api._transformer_for(ann.id) is t and api.workspace_for(ann).transformer is t
    api.get_system.cache_clear()
    api.reset_workspaces()


class FakeCloud:
    def __init__(self):
        self.calls, self.jobs = [], set()

    def _answer(self, code):
        return type("R", (), {"status_code": code, "json": lambda s: {"error": {"message": "x"}}})()

    def post(self, url, json=None):
        self.calls.append(("post", url.split("/v1/")[1]))
        if url.endswith(":run"):
            return self._answer(200 if url[:-4].split("/")[-1] in self.jobs else 404)
        self.jobs.add(json["name"].split("/")[-1])
        return self._answer(200)

    def patch(self, url, json=None):
        return self._answer(200 if url.split("/")[-1] in self.jobs else 404)

    def delete(self, url):
        self.jobs.discard(url.split("/")[-1])
        return self._answer(200)


def test_cloud_scheduler_jobs_for_flows():
    s = FakeCloud()
    cloud = sched.CloudScheduler("p", "r", "sa@x", "https://w.example.com", session=s)
    f = {"id": 7, "frequency": "daily", "hour": 6, "minute": 0, "weekday": 0, "timezone": "UTC"}
    cloud.save_flow(f)
    assert s.jobs == {"wayfinder-flow-7"}
    cloud.carry_on()
    cloud.carry_on()
    assert s.jobs == {"wayfinder-flow-7", "wayfinder-flows"}
    assert [u for m, u in s.calls if u.endswith(":run")] == ["projects/p/locations/r/jobs/wayfinder-flows:run"] * 3
    cloud.delete_flow(f)
    assert s.jobs == {"wayfinder-flows"}


def test_wrangles_are_listed_with_what_uses_them(app):
    c = app
    db = api.get_schedules().db
    db.execute("DELETE FROM wf_schedules")
    assert c.get("/api/wrangles").json() == []
    c.put(f"/api/datasets/{RIDES}/transform", json={"steps": [FILTER]})
    draft, = c.get("/api/wrangles").json()
    assert (draft["table"], draft["name"], draft["steps"], draft["last_run"]) == ("", "rides", 1, None)

    # Once published, each table it writes is a wrangle, and the draft is not listed as well.
    a = publish(c, RIDES, [FILTER], "wr_a")
    b = publish(c, RIDES, [FILTER, FILTER], "wr_b")
    f = c.post("/api/flows", json={"name": "Nightly"}).json()
    c.post(f"/api/flows/{f['id']}/steps", json={"tables": [a]})
    c.put("/api/schedules", json={"table": b, "frequency": "daily", "hour": 6, "timezone": "UTC"})
    by = {w["name"]: w for w in c.get("/api/wrangles").json()}
    assert set(by) == {"wr_a", "wr_b"}
    assert by["wr_a"]["flows"] == [{"id": f["id"], "name": "Nightly"}] and by["wr_a"]["schedule"] == ""
    assert (by["wr_a"]["frequency"], by["wr_b"]["frequency"]) == ("", "daily")
    assert by["wr_b"]["steps"] == 2 and by["wr_b"]["schedule"] == "Every day at 06:00 (UTC)" and by["wr_b"]["flows"] == []
    assert by["wr_a"]["source"] == {"id": RIDES, "name": "rides", "in_library": True}

    # The newest run shows even when it failed. The steps are those last published.
    store = api.workspace_for(api.LOCAL_USER).catalog.store
    store.add_run(dataset_id=RIDES, target_table=a, name="wr_a", sqlx_path="x", sqlx="", state="failed", error="No access")
    first = c.get("/api/wrangles").json()[0]
    assert first["name"] == "wr_a" and first["steps"] == 1
    assert first["last_run"]["state"] == "failed" and first["last_run"]["error"] == "No access"

    # Removing the source keeps the wrangle. Removing what it makes takes it out, and the draft is back.
    c.post("/api/datasets/remove", json={"ids": [a, b]})
    assert [w["table"] for w in c.get("/api/wrangles").json()] == [""]


def test_a_wrangle_stays_when_its_source_leaves_the_library(app):
    a = publish(app, RIDES, [FILTER], "wr_kept")
    app.post("/api/datasets/remove", json={"ids": [RIDES]})
    w, = app.get("/api/wrangles").json()
    assert w["table"] == a and w["source"] == {"id": RIDES, "name": "rides", "in_library": False}
