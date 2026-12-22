import pytest

from test_catalog import FakeWarehouse
from wayfinder.catalog import Catalog
from wayfinder.config import Settings
from wayfinder.dataform import RunStatus, workflow_settings
from wayfinder.explore import Refinement
from wayfinder.meta import MetaStore
from wayfinder.profiling import Column
from wayfinder.transform import (Step, TransformError, column_stats_sql, compile_script, describe, errors_sql,
                                 effect_sql, sqlx)
from wayfinder.transform_service import Transformer

COLS = [Column("ride_id", "INT64"), Column("weather_raw", "STRING"), Column("price", "FLOAT64"),
        Column("start_time", "TIMESTAMP"), Column("ride_type", "STRING")]


def compiled(*steps, refinements=None):
    return compile_script("p.d.t", COLS, [Step.from_dict(s) for s in steps], refinements)


def test_empty_script_selects_source():
    c = compiled()
    assert c.sql == "WITH s0 AS (\n  SELECT * FROM `p.d.t`\n)\nSELECT * FROM s0"
    assert [x.name for x in c.columns] == [x.name for x in COLS]


def test_in_place_and_new_attribute():
    c = compiled({"kind": "trim", "attribute": "weather_raw"},
                 {"kind": "case", "attribute": "ride_type", "params": {"mode": "title"},
                  "new_attribute": "ride_title"})
    assert "SELECT * REPLACE (NULLIF(REGEXP_REPLACE(TRIM(`weather_raw`)" in c.sql
    assert "SELECT *, INITCAP(`ride_type`) AS `ride_title` FROM s1" in c.sql
    assert c.columns[-1].name == "ride_title" and c.labels == ["Trim weather_raw",
                                                               "Title case ride_type as ride_title"]


def test_convert_tracks_type_and_cleans_numbers():
    c = compiled({"kind": "convert", "attribute": "weather_raw", "params": {"to": "FLOAT64"}})
    assert "SAFE_CAST(REGEXP_REPLACE(TRIM(`weather_raw`), r'[,£$€[:space:]]', '') AS FLOAT64)" in c.sql
    assert c.columns[1].bq_type == "FLOAT64"
    d = compiled({"kind": "convert", "attribute": "weather_raw",
                  "params": {"to": "DATE", "format": "%d/%m/%Y"}})
    assert "SAFE.PARSE_DATE('%d/%m/%Y', TRIM(`weather_raw`))" in d.sql
    b = compiled({"kind": "convert", "attribute": "weather_raw", "params": {"to": "BOOL"}})
    assert "THEN TRUE" in b.sql and b.columns[1].bq_type == "BOOL"


def test_group_values_with_other():
    c = compiled({"kind": "group", "attribute": "ride_type", "new_attribute": "setting",
                  "params": {"groups": [{"name": "Indoor", "values": ["Turbo", "Zwift"]}],
                             "other": "other", "other_label": "Outdoor"}})
    assert ("CASE WHEN `ride_type` IS NULL THEN NULL WHEN `ride_type` IN ('Turbo', 'Zwift') "
            "THEN 'Indoor' ELSE 'Outdoor' END AS `setting`") in c.sql
    passed = compiled({"kind": "group", "attribute": "ride_type",
                       "params": {"groups": [{"name": "Indoor", "values": ["Turbo"]}]}})
    assert "ELSE `ride_type` END" in passed.sql
    with pytest.raises(TransformError, match="more than one group"):
        compiled({"kind": "group", "attribute": "ride_type",
                  "params": {"groups": [{"name": "A", "values": ["x"]}, {"name": "B", "values": ["x"]}]}})


def test_bins():
    c = compiled({"kind": "bin", "attribute": "price", "new_attribute": "band",
                  "params": {"method": "edges", "edges": [20, 10]}})
    assert ("WHEN `price` < 10 THEN 'Under 10' WHEN `price` < 20 THEN '10 to 20' "
            "ELSE '20 and over' END") in c.sql
    w = compiled({"kind": "bin", "attribute": "price", "params": {"width": 5}})
    assert "0 + FLOOR((`price` - 0) / 5) * 5" in w.sql
    with pytest.raises(TransformError, match="must be a number"):
        compiled({"kind": "bin", "attribute": "ride_type", "params": {"width": 5}})


def test_dates():
    c = compiled({"kind": "date_trunc", "attribute": "start_time", "params": {"grain": "week"}},
                 {"kind": "date_part", "attribute": "start_time", "new_attribute": "dow",
                  "params": {"part": "DAY_NAME"}})
    assert "TIMESTAMP_TRUNC(`start_time`, WEEK(MONDAY))" in c.sql
    assert "FORMAT_TIMESTAMP('%A', `start_time`) AS `dow`" in c.sql


def test_custom_with_refinement_condition():
    c = compiled({"kind": "custom", "attribute": "ride_type", "params": {"expression": "'Indoor'"},
                  "condition": [{"attribute": "weather_raw", "values": ["n/a"]}]})
    assert ("IF(COALESCE((`weather_raw` IN ('n/a')), FALSE), SAFE_CAST(('Indoor') AS STRING), "
            "SAFE_CAST(`ride_type` AS STRING)) AS `ride_type`") in c.sql


def test_custom_expression_checks():
    for expr, msg in [("1; DROP TABLE x", "semicolons"), ("${ref('x')}", "Dataform"),
                      ("1 -- x", "Comments"), ("  ", "empty")]:
        with pytest.raises(TransformError, match=msg) as err:
            compiled({"kind": "custom", "new_attribute": "x", "params": {"expression": expr}})
        assert err.value.step == 0
    # A semicolon inside a string is fine.
    compiled({"kind": "custom", "new_attribute": "x", "params": {"expression": "'a;b'"}})


def test_filter_rename_delete():
    c = compiled({"kind": "filter", "condition": [{"attribute": "ride_type", "values": ["Turbo"]}]},
                 {"kind": "filter", "params": {"mode": "keep", "expression": "price > 0"}},
                 {"kind": "rename", "attribute": "price", "new_attribute": "fare"},
                 {"kind": "delete_attribute", "attribute": "weather_raw"})
    assert "WHERE NOT COALESCE((`ride_type` IN ('Turbo')), FALSE)" in c.sql
    assert "WHERE COALESCE(price > 0, FALSE)" in c.sql
    assert "`price` AS `fare`" in c.sql and "EXCEPT (`weather_raw`)" in c.sql
    assert [x.name for x in c.columns] == ["ride_id", "fare", "start_time", "ride_type"]


def test_name_checks():
    with pytest.raises(TransformError, match="already a column"):
        compiled({"kind": "trim", "attribute": "weather_raw", "new_attribute": "price"})
    with pytest.raises(TransformError, match="letters, numbers"):
        compiled({"kind": "trim", "attribute": "weather_raw", "new_attribute": "bad name"})
    with pytest.raises(TransformError, match="Unknown column") as err:
        compiled({"kind": "trim", "attribute": "weather_raw"}, {"kind": "trim", "attribute": "nope"})
    assert err.value.step == 1


def test_refinements_apply_to_output_and_skip_removed_attributes():
    c = compiled({"kind": "rename", "attribute": "price", "new_attribute": "fare"},
                 refinements=[Refinement("fare", op="range", lo=5), Refinement("price", values=["1"])])
    assert c.sql.endswith("SELECT * FROM s1 WHERE (CAST(`fare` AS FLOAT64) >= 5.0)")


def test_effect_sql():
    steps = [Step("trim", "weather_raw")]
    assert "COUNTIF(CAST((NULLIF" in effect_sql("p.d.t", COLS, steps)
    assert "AS changed" in effect_sql("p.d.t", COLS, steps)
    assert "AS filled" in effect_sql("p.d.t", COLS, [Step("trim", "weather_raw", new_attribute="w")])
    f = [Step("filter", params={"expression": "price > 0"})]
    assert "AS removed" in effect_sql("p.d.t", COLS, f)
    assert effect_sql("p.d.t", COLS, []) is None


def test_stats_and_sqlx():
    c = compiled({"kind": "trim", "attribute": "weather_raw"})
    s = column_stats_sql(c.sql, c.columns)
    assert "COUNTIF(`price` IS NULL) AS n2" in s and "APPROX_COUNT_DISTINCT(`price`) AS d2" in s
    x = sqlx(c, "wayfinder_out_eu", "rides_clean", 'Say "hi"', "p.d.t")
    assert "  bigquery: { labels: { created_by: \"wayfinder\" } }" in x
    assert "bigqueryOptions" not in x
    assert x.startswith('config {\n  type: "table",\n  schema: "wayfinder_out_eu",\n  name: "rides_clean",')
    assert 'description: "Say \\"hi\\""' in x and "-- 1. Trim weather_raw" in x
    assert workflow_settings("p", "EU", "out").startswith("defaultProject: p\ndefaultLocation: EU\n")


def test_describe_filter():
    s = Step("filter", condition=[Refinement("ride_type", values=["x"])])
    assert describe(s) == "Remove rows matching filters on ride_type"


# Service


class FakeRunner:
    def __init__(self):
        self.started = []
        self.state = "running"

    def start(self, path, contents, project, location, schema, name):
        self.started.append((path, contents, project, location, schema, name))
        return "projects/p/locations/europe-west2/repositories/wayfinder/workflowInvocations/1"

    def status(self, invocation):
        return RunStatus(self.state)


class TransformWarehouse(FakeWarehouse):
    def query(self, sql, location=None):
        if sql.startswith("WITH t AS ("):
            self.queries.append(sql)
            return [{"_rows": 50, "n0": 0, "d0": 50, "n1": 3, "d1": 3, "n2": 0, "d2": 10}]
        if "AS changed FROM a" in sql:
            self.queries.append(sql)
            return [{"changed": 7}]
        if sql.startswith("WITH s0 AS"):
            self.queries.append(sql)
            return [{"order_id": 1, "country": "UK", "order_date": None}]
        return super().query(sql, location)


@pytest.fixture
def transformer(tmp_path):
    settings = Settings(gcp_project="p", source_projects=["p"],
                        meta_db=str(tmp_path / "m.db"), sample_rows=100)
    catalog = Catalog(settings, MetaStore(settings.meta_db), TransformWarehouse())
    catalog.scan_dataset("p.sales")
    runner = FakeRunner()
    t = Transformer(catalog, lambda: runner)
    t.fake_runner = runner
    return t


def test_preview_save_and_commit(transformer):
    steps = [Step("case", "country", {"mode": "lower"})]
    res = transformer.preview("p.sales.orders", steps, [])
    assert res["total"] == 50 and res["effect"] == {"changed": 7}
    assert res["columns"][1] == {"name": "country", "bq_type": "STRING", "kind": "string",
                                 "nulls": 3, "distinct": 3}
    assert res["labels"] == ["Lower case country"]
    saved = transformer.save_script("p.sales.orders", steps)
    assert saved["steps"][0]["kind"] == "case" and saved["committed_steps"] == 0
    committed = transformer.commit("p.sales.orders", steps)
    assert committed["committed_steps"] == 1
    ds = transformer.store.get_dataset("p.sales.orders")
    assert ds["sample_table"] == "p.wayfinder_work_eu.tsample_p_sales_orders"
    assert any(q.startswith("CREATE OR REPLACE TABLE `p.wayfinder_work_eu.tsample_p_sales_orders`")
               for q in transformer.wh.queries)
    # Previews still start from the base sample, not the committed one.
    transformer.preview("p.sales.orders", steps, [])
    assert "`p.wayfinder_work_eu.sample_p_sales_orders`" in transformer.wh.queries[-1]
    # Committing an empty script goes back to the base sample.
    transformer.commit("p.sales.orders", [])
    assert transformer.store.get_dataset("p.sales.orders")["sample_table"].endswith(".sample_p_sales_orders")


def test_create_dataset_and_run(transformer):
    steps = [Step("case", "country", {"mode": "upper"})]
    run = transformer.create_dataset("p.sales.orders", steps, "orders_clean")
    assert run["state"] == "running"
    path, contents, project, location, schema, name = transformer.fake_runner.started[0]
    assert path == "definitions/wayfinder/orders_clean.sqlx"
    assert (project, location, schema, name) == ("p", "EU", "wayfinder_out_eu", "orders_clean")
    assert "SELECT * FROM `p.sales.orders`" in contents  # full source, not the sample
    assert transformer.refresh_run(run["id"])["state"] == "running"
    transformer.fake_runner.state = "succeeded"
    transformer.wh.tables["p.wayfinder_out_eu.orders_clean"] = transformer.wh.tables["p.sales.orders"]
    done = transformer.refresh_run(run["id"])
    assert done["state"] == "succeeded" and done["profile_needed"]
    assert transformer.store.get_dataset("p.wayfinder_out_eu.orders_clean")["name"] == "orders_clean"
    assert "wayfinder-transform" in transformer.store.get_tags("p.wayfinder_out_eu.orders_clean")
    with pytest.raises(TransformError):
        transformer.create_dataset("p.sales.orders", steps, "bad name")


def test_runner_failure_is_recorded(transformer):
    def boom(*a):
        raise RuntimeError("no service account")
    transformer.fake_runner.start = boom
    run = transformer.create_dataset("p.sales.orders", [], "orders_copy")
    assert run["state"] == "failed" and "no service account" in run["error"]


def test_values(transformer):
    transformer.wh.query = lambda sql, location=None: (
        [{"value": "UK", "count": 20}] if "GROUP BY 1 ORDER BY count DESC" in sql else [])
    assert transformer.values("p.sales.orders", [], "country") == [{"value": "UK", "count": 20}]
    with pytest.raises(TransformError):
        transformer.values("p.sales.orders", [], "nope")


def test_google_runner_names_failing_stage(monkeypatch):
    import threading
    from unittest import mock

    import pytest
    from google.api_core import exceptions
    from google.cloud import dataform_v1

    from wayfinder import dataform

    monkeypatch.setattr(dataform, "READY_WAIT_SECONDS", 0)
    runner = dataform.GoogleDataformRunner.__new__(dataform.GoogleDataformRunner)
    runner.df = dataform_v1
    runner.client = mock.Mock()
    runner.client.workspace_path.return_value = "ws"
    runner.client.write_file.side_effect = exceptions.NotFound("gone")
    runner.project, runner.region, runner.repository = "p", "europe-west2", "wayfinder"
    runner.repo, runner.service_account, runner._ready = "repo", "sa@p.iam", False
    runner.workspace = "wayfinder"
    runner._files = threading.Lock()
    with pytest.raises(dataform.DataformError, match="Dataform write workflow_settings.yaml: 404"):
        runner.start("definitions/x.sqlx", "select 1", "p", "europe-west2", "s", "x")


# Steps that change the shape of the data

def test_flatten_json_text_and_record():
    cols = COLS + [Column("info", "STRING"), Column("meta", "RECORD")]
    c = compile_script("p.d.t", cols, [Step.from_dict({
        "kind": "flatten", "attribute": "info",
        "params": {"fields": [{"path": "a", "name": "info_a", "type": "INT64"},
                              {"path": "b.c", "name": "info_b_c", "type": "STRING"},
                              {"path": "l", "name": "info_l", "nested": True}]}})])
    assert ("SELECT * EXCEPT (`info`), SAFE_CAST(JSON_VALUE(`info`, '$.a') AS INT64) AS `info_a`, "
            "JSON_VALUE(`info`, '$.b.c') AS `info_b_c`, JSON_QUERY(`info`, '$.l') AS `info_l`") in c.sql
    assert [x.name for x in c.columns][-3:] == ["info_a", "info_b_c", "info_l"]
    assert "info" not in [x.name for x in c.columns]
    r = compile_script("p.d.t", cols, [Step.from_dict({
        "kind": "flatten", "attribute": "meta", "params": {"keep": True, "fields": [
            {"path": "x.y", "name": "meta_x_y", "type": "DATE"}]}})])
    assert "SELECT *, `meta`.`x`.`y` AS `meta_x_y`" in r.sql and r.columns[-1].bq_type == "DATE"
    with pytest.raises(TransformError, match="Field paths"):
        compile_script("p.d.t", cols, [Step.from_dict({
            "kind": "flatten", "attribute": "info", "params": {"fields": [{"path": "a') OR (1", "name": "x"}]}})])
    with pytest.raises(TransformError, match="already a column"):
        compile_script("p.d.t", cols, [Step.from_dict({
            "kind": "flatten", "attribute": "info", "params": {"fields": [{"path": "a", "name": "price"}]}})])


def test_unnest_list_and_split_text():
    cols = COLS + [Column("tags", "STRING", "REPEATED")]
    c = compile_script("p.d.t", cols, [Step.from_dict({"kind": "unnest", "attribute": "tags",
                                                         "params": {"position": True}})])
    assert ("SELECT t.* EXCEPT (`tags`), item AS `tags`, pos + 1 AS `tags_position` FROM s0 AS t "
            "LEFT JOIN UNNEST(t.`tags`) AS item WITH OFFSET AS pos") in c.sql
    assert not c.columns[-2].repeated and c.columns[-1].name == "tags_position"
    s = compiled({"kind": "unnest", "attribute": "ride_type", "params": {"delimiter": ";"}})
    assert "UNNEST(SPLIT(t.`ride_type`, ';'))" in s.sql
    with pytest.raises(TransformError, match="list, or text with a delimiter"):
        compiled({"kind": "unnest", "attribute": "ride_type"})


def test_dedupe_keys_and_order():
    c = compiled({"kind": "dedupe", "params": {"keys": ["ride_type"], "keep": "last", "order_by": "start_time"}})
    assert "QUALIFY ROW_NUMBER() OVER (PARTITION BY `ride_type` ORDER BY `start_time` DESC) = 1" in c.sql
    a = compiled({"kind": "dedupe", "params": {"keys": []}})
    assert "PARTITION BY `ride_id`, `weather_raw`, TO_JSON_STRING(`price`), `start_time`, `ride_type`)" in a.sql
    with pytest.raises(TransformError, match="orders the rows"):
        compiled({"kind": "dedupe", "params": {"keep": "first"}})


def test_aggregate_types_and_checks():
    c = compiled({"kind": "aggregate", "params": {"group_by": ["ride_type"], "measures": [
        {"fn": "count", "name": "rides"}, {"fn": "sum", "attribute": "ride_id", "name": "ids"},
        {"fn": "avg", "attribute": "price", "name": "avg_price"},
        {"fn": "max", "attribute": "start_time", "name": "last_start"}]}})
    assert ("SELECT `ride_type`, COUNT(*) AS `rides`, SUM(`ride_id`) AS `ids`, AVG(`price`) AS `avg_price`, "
            "MAX(`start_time`) AS `last_start` FROM s0 GROUP BY 1") in c.sql
    assert [(x.name, x.bq_type) for x in c.columns] == [
        ("ride_type", "STRING"), ("rides", "INT64"), ("ids", "INT64"), ("avg_price", "FLOAT64"),
        ("last_start", "TIMESTAMP")]
    with pytest.raises(TransformError, match="must be a number"):
        compiled({"kind": "aggregate", "params": {"measures": [{"fn": "sum", "attribute": "ride_type", "name": "x"}]}})


def test_validate_and_errors_table():
    steps = [Step.from_dict({"kind": "trim", "attribute": "weather_raw"}),
             Step.from_dict({"kind": "validate", "params": {"rule": "Has a price", "expression": "price > 0"}})]
    c = compile_script("p.d.t", COLS, steps)
    assert "SELECT * FROM s1 WHERE COALESCE(price > 0, FALSE)" in c.sql
    assert c.labels[-1] == "Check: Has a price"
    err = errors_sql(c, steps)
    assert err.endswith("SELECT 'Has a price' AS rule, 2 AS step, TO_JSON_STRING(t) AS record "
                        "FROM s1 AS t WHERE NOT COALESCE(price > 0, FALSE)")
    body = sqlx(c, "out", "clean", "", "p.d.t", errors=err, errors_table="p.out.clean_errors")
    assert "post_operations {\n  CREATE OR REPLACE TABLE `p.out.clean_errors` AS\nWITH s0" in body
    assert errors_sql(compiled({"kind": "trim", "attribute": "weather_raw"}), [Step("trim", "weather_raw")]) is None
    with pytest.raises(TransformError, match="Name the rule"):
        compiled({"kind": "validate", "params": {"expression": "price > 0"}})


def test_effect_counts_records_for_shape_steps():
    steps = [Step.from_dict({"kind": "dedupe", "params": {"keys": ["ride_type"]}})]
    assert "AS removed" in effect_sql("p.d.t", COLS, steps)
    agg = [Step.from_dict({"kind": "aggregate", "params": {"measures": [{"fn": "count", "name": "n"}]}})]
    assert "AS records_after" in effect_sql("p.d.t", COLS, agg)


def test_predict_fill_and_new_attribute():
    cols = COLS + [Column("stars", "INT64")]
    fill = compile_script("p.d.t", cols, [Step.from_dict({"kind": "predict", "params": {
        "label": "stars", "features": ["price", "ride_type"], "mode": "fill"}})])
    assert ("SELECT * EXCEPT (`predicted_stars`) REPLACE (COALESCE(`stars`, SAFE_CAST(`predicted_stars` AS INT64)) "
            "AS `stars`) FROM AI.PREDICT(") in fill.sql
    assert "(SELECT `price`, `ride_type`, `stars` FROM s0 WHERE `stars` IS NOT NULL)" in fill.sql
    assert "label_col => 'stars')" in fill.sql
    new = compile_script("p.d.t", cols, [Step.from_dict({"kind": "predict", "new_attribute": "type_guess",
                                                           "params": {"label": "ride_type", "features": ["price"]}})])
    assert "EXCEPT (`predicted_ride_type`, `predicted_ride_type_probs`), `predicted_ride_type` AS `type_guess`" in new.sql
    assert new.columns[-1].bq_type == "STRING"
    cached = compile_script("p.d.t", cols, [Step.from_dict({"kind": "predict", "params": {
        "label": "stars", "features": ["price"]}})], materialized={0: "p.w.wf_predict_x"})
    assert "s1 AS (\n  SELECT * FROM `p.w.wf_predict_x`\n)" in cached.sql
    with pytest.raises(TransformError, match="cannot be used to predict"):
        compile_script("p.d.t", cols, [Step.from_dict({"kind": "predict", "params": {
            "label": "stars", "features": ["start_time"]}})])


def test_predict_needs_enough_training_records():
    from wayfinder.transform import check_training
    # 3 of 75 records labelled, each with its own value: refused.
    with pytest.raises(TransformError, match="Only 3 of 75 rows have a value for Customer_name"):
        check_training("Customer_name", True, 75, 3, 3, 0)
    with pytest.raises(TransformError, match="nothing to learn from"):
        check_training("x", True, 75, 0, 0, 0)
    with pytest.raises(TransformError, match="same value"):
        check_training("x", True, 100, 50, 1, 0)
    with pytest.raises(TransformError, match="40 different values"):
        check_training("x", True, 100, 60, 40, 0)
    check_training("x", True, 100, 60, 5, 0)
    check_training("n", False, 100, 25, 25, 0)  # numbers: no per-value rule


def test_extract_from_text():
    from wayfinder.transform import check_extract
    cols = [Column("Opportunity_name", "STRING"), Column("Customer_name", "STRING"),
            Column("amount", "INT64")]
    fill = compile_script("p.d.t", cols, [Step.from_dict({"kind": "extract", "params": {
        "source": "Opportunity_name", "what": "customer name", "mode": "fill", "target": "Customer_name"}})])
    assert fill.labels == ["Extract customer name from Opportunity_name into empty Customer_name"]
    # Only empty values are filled; the model is not called when the text is empty.
    assert "REPLACE (IF(`Customer_name` IS NULL, IF(`Opportunity_name` IS NULL, NULL, NULLIF(TRIM(AI.GENERATE(" in fill.sql
    assert "output_schema => 'value STRING').value), '')), `Customer_name`) AS `Customer_name`)" in fill.sql
    assert "customer name" in fill.sql
    new = compile_script("p.d.t", cols, [Step.from_dict({"kind": "extract", "new_attribute": "customer", "params": {
        "source": "Opportunity_name", "what": "customer's name"}})])
    assert [c.name for c in new.columns][-1] == "customer"
    assert "customer\\'s name" in new.sql
    with pytest.raises(TransformError, match="must be text to extract"):
        compile_script("p.d.t", cols, [Step.from_dict({"kind": "extract", "new_attribute": "x", "params": {
            "source": "amount", "what": "x"}})])
    with pytest.raises(TransformError, match="Describe what to extract"):
        compile_script("p.d.t", cols, [Step.from_dict({"kind": "extract", "new_attribute": "x", "params": {
            "source": "Opportunity_name", "what": " "}})])
    with pytest.raises(TransformError, match="must be text to fill"):
        compile_script("p.d.t", cols, [Step.from_dict({"kind": "extract", "params": {
            "source": "Opportunity_name", "what": "x", "mode": "fill", "target": "amount"}})])
    check_extract(10_000, 0)
    with pytest.raises(TransformError, match="10,001 rows"):
        check_extract(10_001, 0)


def test_enrich_text():
    from wayfinder.transform import uses_model
    cols = [Column("note", "STRING"), Column("stars", "INT64"), Column("note_language", "STRING")]

    def step(**params):
        return Step.from_dict({"kind": "enrich", "params": params})

    kw = compile_script("p.d.t", cols, [step(method="keywords", source="note", top=3)])
    assert kw.labels == ["Enrich note: key terms"]
    assert [(c.name, c.bq_type, c.mode) for c in kw.columns][-1] == ("note_key_terms", "STRING", "REPEATED")
    assert "LN(n.n_all / df.n_df)" in kw.sql and "WHERE rn <= 3" in kw.sql and "'\\\\p{L}" in kw.sql
    assert not uses_model(step(method="keywords", source="note"))

    sent = compile_script("p.d.t", cols, [step(method="sentiment", source="note", name="review")])
    assert [c.name for c in sent.columns][-2:] == ["review_sentiment", "review_sentiment_score"]
    assert "output_schema => 'label STRING, score FLOAT64'" in sent.sql
    assert "SELECT * EXCEPT (_wf_enrich)" in sent.sql
    places = compile_script("p.d.t", cols, [step(method="places", source="note")])
    assert [(c.name, c.bq_type) for c in places.columns][-1] == ("note_location", "GEOGRAPHY")
    assert "ST_GEOGPOINT(_wf_enrich.longitude, _wf_enrich.latitude)" in places.sql
    assert uses_model(step(method="places", source="note"))

    # The language attribute already exists: name the new ones after something else.
    with pytest.raises(TransformError, match="already a column called note_language"):
        compile_script("p.d.t", cols, [step(method="language", source="note")])
    lang = compile_script("p.d.t", cols, [step(method="language", source="note", name="text")])
    assert lang.columns[-1].name == "text_language"
    with pytest.raises(TransformError, match="must be text"):
        compile_script("p.d.t", cols, [step(method="language", source="stars")])
    with pytest.raises(TransformError, match="between 1 and 20"):
        compile_script("p.d.t", cols, [step(method="keywords", source="note", top=50)])
    with pytest.raises(TransformError, match="Choose what to find"):
        compile_script("p.d.t", cols, [step(method="topics", source="note")])


def test_flatten_record_reads_types_from_schema():
    """Fields that are empty in every sampled record keep their real type (GA4 events)."""
    from types import SimpleNamespace as F

    from wayfinder.transform_service import _walk_schema

    schema = [F(name="time_zone_offset_seconds", field_type="INTEGER", mode="NULLABLE", fields=[]),
              F(name="category", field_type="STRING", mode="NULLABLE", fields=[]),
              F(name="value", field_type="RECORD", mode="NULLABLE", fields=[
                  F(name="float_value", field_type="FLOAT", mode="NULLABLE", fields=[]),
                  F(name="tags", field_type="STRING", mode="REPEATED", fields=[])])]
    found: dict = {}
    _walk_schema(schema, "", found)
    assert found == {
        "time_zone_offset_seconds": {"type": "INT64", "nested": False, "repeated": False},
        "category": {"type": "STRING", "nested": False, "repeated": False},
        "value.float_value": {"type": "FLOAT64", "nested": False, "repeated": False},
        "value.tags": {"type": "STRING", "nested": False, "repeated": True}}
    # A record field saved as text is cast, so the values match the attribute's type.
    cols = COLS + [Column("device", "RECORD")]
    c = compile_script("p.d.t", cols, [Step.from_dict({
        "kind": "flatten", "attribute": "device", "params": {"fields": [
            {"path": "time_zone_offset_seconds", "name": "tz", "type": "STRING"},
            {"path": "category", "name": "cat", "type": "INT64"}]}})])
    assert "SAFE_CAST(`device`.`time_zone_offset_seconds` AS STRING) AS `tz`" in c.sql
    assert "`device`.`category` AS `cat`" in c.sql
