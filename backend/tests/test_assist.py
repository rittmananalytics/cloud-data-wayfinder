"""Language-model features, with a fake model in place of Claude."""

import json
from pathlib import Path

import pytest

pytest.importorskip("duckdb")
pytest.importorskip("sqlglot")

from wayfinder import llm  # noqa: E402
from wayfinder.catalog import Catalog  # noqa: E402
from wayfinder.config import Settings  # noqa: E402
from wayfinder.local import LocalDataformRunner, LocalWarehouse  # noqa: E402
from wayfinder.meta import MetaStore  # noqa: E402

SEED = Path(__file__).parents[2] / "e2e" / "seed"
RIDES = "p.wayfinder_e2e.rides"


class FakeModel:
    def __init__(self):
        self.answers: list[dict] = []
        self.calls: list[dict] = []

    def complete_json(self, system, prompt, schema, effort="medium"):
        self.calls.append({"system": system, "prompt": prompt, "schema": schema})
        return self.answers.pop(0)


@pytest.fixture
def setup(tmp_path, monkeypatch):
    from fastapi.testclient import TestClient

    from wayfinder import api
    from wayfinder.explore import Explorer
    from wayfinder.transform_service import Transformer

    wh = LocalWarehouse("p", gcs_dir=str(tmp_path))
    wh.run_script((SEED / "seed.sql").read_text())
    settings = Settings(gcp_project="p", source_projects=["p"], meta_db=str(tmp_path / "m.db"),
                        warehouse="local", llm_provider="anthropic")
    catalog = Catalog(settings, MetaStore(settings.meta_db), wh)
    catalog.scan_dataset("p.wayfinder_e2e", profile=True)
    model = FakeModel()
    llm.use_client_factory(lambda _s: model)
    monkeypatch.setattr(api, "effective_settings", lambda: settings)
    api.app.dependency_overrides[api.get_catalog] = lambda: catalog
    api.app.dependency_overrides[api.get_explorer] = lambda: Explorer(catalog.store, wh)
    api.app.dependency_overrides[api.get_transformer] = \
        lambda: Transformer(catalog, lambda: LocalDataformRunner(wh))
    yield TestClient(api.app), model, catalog, settings
    api.app.dependency_overrides.clear()
    llm.use_client_factory(None)


def test_ask_keeps_only_real_attributes_and_values(setup):
    c, model, _, _ = setup
    model.answers.append({
        "dataset_id": RIDES, "explanation": "Rides in London.",
        "refinements": [
            {"attribute": "City", "op": "in", "values": ["london"], "lo": "", "hi": ""},
            {"attribute": "no_such", "op": "in", "values": ["x"], "lo": "", "hi": ""},
            {"attribute": "ride_date", "op": "range", "values": [], "lo": "2025-06-01", "hi": ""},
            {"attribute": "city", "op": "range", "values": [], "lo": "1", "hi": "2"},
        ],
        "attributes_to_look_at": ["price", "made_up"],
    })
    r = c.post("/api/ask", json={"question": "London rides since June?"}).json()
    assert r["dataset"]["id"] == RIDES
    assert r["refinements"][0] == {"attribute": "city", "op": "in", "values": ["London"]}
    assert r["refinements"][1]["attribute"] == "ride_date" and r["refinements"][1]["lo"] > 20000
    assert len(r["refinements"]) == 2 and r["attributes"] == ["price"]
    assert r["labels"] == ["city is London", "ride_date from 2025-06-01"]
    # The model sees metadata and common values, not records.
    sent = model.calls[0]["prompt"]
    assert "London rides since June?" in sent and '"common_values"' in sent
    # The refinements work in Explore.
    rows = c.post(f"/api/datasets/{RIDES}/records", json={"refinements": r["refinements"]}).json()
    city = rows["columns"].index("city")
    assert rows["total"] > 0 and all(x[city] == "London" for x in rows["rows"])

    model.answers.append({"dataset_id": "nope", "explanation": "Nothing fits.",
                          "refinements": [], "attributes_to_look_at": []})
    r = c.post("/api/ask", json={"question": "weather?"}).json()
    assert r["dataset"] is None and r["explanation"] == "Nothing fits."


def test_suggested_steps_must_compile(setup):
    c, model, _, _ = setup
    model.answers.append({"explanation": "Upper-case the city and drop cheap rides.", "steps": [
        {"kind": "case", "attribute": "city", "new_attribute": "", "params_json": '{"mode": "upper"}',
         "reason": "consistent case"},
        {"kind": "trim", "attribute": "no_such", "new_attribute": "", "params_json": "{}", "reason": ""},
        {"kind": "round", "attribute": "price", "new_attribute": "", "params_json": "not json", "reason": ""},
        {"kind": "filter", "attribute": "", "new_attribute": "",
         "params_json": json.dumps({"mode": "delete", "expression": "price < 10"}), "reason": "cheap"},
    ]})
    r = c.post(f"/api/datasets/{RIDES}/transform/assist",
               json={"steps": [], "request": "upper case city, remove rides under 10"}).json()
    assert [s["kind"] for s in r["steps"]] == ["case", "filter"]
    assert len(r["problems"]) == 2 and "no_such" in r["problems"][0]
    preview = c.post(f"/api/datasets/{RIDES}/transform/preview",
                     json={"steps": r["steps"], "refinements": []}).json()
    assert preview["total"] < 1200 and preview["rows"][0]["city"].isupper()


def test_describe_and_save_description(setup):
    c, model, catalog, _ = setup
    model.answers.append({"description": "One record per taxi ride.", "tags": ["Transport", "transport", "taxis"],
                          "attribute_notes": [{"attribute": "stars", "note": "Rider rating, 1 to 5"},
                                              {"attribute": "nope", "note": "x"}]})
    r = c.post(f"/api/datasets/{RIDES}/describe").json()
    assert r["tags"] == ["transport", "taxis"] and r["attribute_notes"] == [
        {"attribute": "stars", "note": "Rider rating, 1 to 5"}]
    c.patch(f"/api/datasets/{RIDES}", json={"description": r["description"]})
    assert catalog.store.get_dataset(RIDES)["description"] == "One record per taxi ride."


def test_features_off_without_provider(setup, monkeypatch):
    import dataclasses

    from wayfinder import api

    c, _, _, settings = setup
    monkeypatch.setattr(api, "effective_settings", lambda: dataclasses.replace(settings, llm_provider=""))
    r = c.post("/api/ask", json={"question": "anything"})
    assert r.status_code == 400 and "off" in r.json()["detail"]


def test_status_reports_missing_key(monkeypatch):
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    st = llm.status(Settings(llm_provider="anthropic"))
    assert not st["enabled"] and "ANTHROPIC_API_KEY" in st["problem"]
    assert llm.status(Settings(llm_provider=""))["problem"] == ""
