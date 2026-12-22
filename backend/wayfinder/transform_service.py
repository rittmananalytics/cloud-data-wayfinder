"""Transform actions: preview, save, commit to the sample, and create a data set."""

from __future__ import annotations

import datetime as dt
import decimal
import hashlib
import json
import re
import time
from dataclasses import asdict
from typing import Any, Callable

from . import partitions
from . import profiling as prof
from .bq import work_dataset_name
from .catalog import Catalog
from .dataform import DataformError, DataformRunner
from .explore import Refinement, column_from_profile, trail_sql, where_sql
from .transform import (uses_model, Compiled, Step, TransformError, check_extract, check_training, column_stats_sql, compile_script,
                        effect_sql, errors_sql, sqlx)

PREVIEW_ROWS = 100
LATEST_SECONDS = 300
VALUE_LIMIT = 1000
# Share of non-empty text values that must convert before a type is suggested.
SUGGEST_SHARE = 0.95
FIELD_SAMPLE_ROWS = 200
MAX_FIELDS = 200
TRUE_FALSE = ("true", "false", "t", "f", "yes", "no", "y", "n")
TABLE_NAME_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]{0,1023}$")


def _kind(col: prof.Column) -> str:
    if col.repeated:
        return "list"
    if col.is_numeric:
        return "number"
    if col.is_date:
        return "date"
    if col.bq_type in ("BOOL", "BOOLEAN"):
        return "boolean"
    if col.bq_type == "GEOGRAPHY":
        return "geo"
    if col.bq_type == "STRING":
        return "string"
    return "other"


class Transformer:
    def __init__(self, catalog: Catalog,
                 runner_factory: Callable[[], DataformRunner] | None = None) -> None:
        self.catalog = catalog
        self.store = catalog.store
        self.wh = catalog.wh
        self._runner_factory = runner_factory
        self._runner: DataformRunner | None = None
        self._latest_seen: dict[str, tuple[float, str]] = {}

    # Context

    def _dataset(self, dataset_id: str) -> dict[str, Any]:
        ds = self.store.get_dataset(dataset_id)
        if not ds:
            raise KeyError(dataset_id)
        if ds["status"] != "ready" or not ds.get("sample_table"):
            raise TransformError("The data set has not finished profiling")
        return ds

    def _base(self, dataset_id: str) -> tuple[dict[str, Any], dict[str, Any], str, list[prof.Column]]:
        """The sample table and columns that scripts start from (before committed steps)."""
        ds = self._dataset(dataset_id)
        script = self.store.get_script(dataset_id)
        committed = (script["committed_steps"] and script["committed_table"]
                     and ds["sample_table"] == script["committed_table"])
        if committed:
            # The base sample has the source table's columns.
            info = self.wh.get_table(dataset_id)
            return ds, script, script["base_sample_table"], partitions.columns_with(info.columns, partitions.of(ds))
        columns = [column_from_profile(p) for p in self.store.get_profiles(dataset_id)]
        return ds, script, ds["sample_table"], columns

    def _q(self, ds: dict[str, Any], sql: str) -> list[dict[str, Any]]:
        return self.wh.query(sql, location=ds.get("location") or None)

    def _materialize(self, ds: dict[str, Any], table: str, cols: list[prof.Column],
                     steps: list[Step]) -> dict[int, str]:
        """Save the output of each step that calls a model (Predict, Extract) on the sample to a table.

        AI.PREDICT and AI.GENERATE take 30 seconds or more and cost money, so the
        sample's output is made once and reused by every preview. The table name is a hash of the steps
        up to and including the prediction, so a changed step makes a new table.
        """
        done: dict[int, str] = {}
        for i, step in enumerate(steps):
            if not uses_model(step):
                continue
            if self.catalog.settings.warehouse == "local":
                what = {"predict": "Predict column", "extract": "Extract from text"}.get(
                    step.kind, "Language, sentiment and places")
                raise TransformError(f"{what} needs BigQuery. It is not available in local mode.", i)
            key = hashlib.sha1(json.dumps([table, [_step_dict(s) for s in steps[:i + 1]]],
                                          sort_keys=True, default=str).encode()).hexdigest()[:16]
            target = f"{table.rsplit('.', 1)[0]}.wf_predict_{key}"
            if step.kind == "predict":
                # Checked each time, so a prediction saved before this check was added is refused too.
                self._check_ai_step(ds, table, cols, steps, i, done)
            try:
                self.wh.get_table(target)
            except Exception:  # noqa: BLE001 - not made yet
                if step.kind != "predict":
                    self._check_ai_step(ds, table, cols, steps, i, done)
                sql = compile_script(table, cols, steps[:i + 1], materialized=done).sql
                self.wh.query(
                    f"CREATE OR REPLACE TABLE {prof.quote(target)}\n"
                    "OPTIONS (expiration_timestamp = TIMESTAMP_ADD(CURRENT_TIMESTAMP(), INTERVAL 7 DAY)) AS\n"
                    f"{sql}", location=ds.get("location") or None)
            done[i] = target
        return done

    def _check_ai_step(self, ds: dict[str, Any], table: str, cols: list[prof.Column], steps: list[Step],
                       i: int, done: dict[int, str]) -> None:
        """Before calling a model on the sample, check the records it would use.

        Predict needs enough records with a value to learn from. Extract calls the
        model once per record, so the number of records is capped.
        """
        step = steps[i]
        before = compile_script(table, cols, steps[:i], materialized=done)
        if step.kind in ("extract", "enrich"):
            p = step.params
            cond = f"{prof.quote(str(p.get('source')))} IS NOT NULL"
            if p.get("mode") == "fill":
                cond += f" AND {prof.quote(str(p.get('target')))} IS NULL"
            row = self._q(ds, f"SELECT COUNTIF({cond}) AS n FROM (\n{before.sql}\n)")[0]
            check_extract(int(row["n"]), i)
            return
        label = str(step.params.get("label") or "")
        lc = next((c for c in before.columns if c.name == label), None)
        if lc is None:
            return  # compile_script reports the unknown attribute
        classify = lc.bq_type in ("STRING", "BOOL", "BOOLEAN")
        q = prof.quote(label)
        row = self._q(ds, f"SELECT COUNT(*) AS total, COUNT({q}) AS labelled, COUNT(DISTINCT {q}) AS distinct_values "
                          f"FROM (\n{before.sql}\n)")[0]
        check_training(label, classify, int(row["total"]), int(row["labelled"]), int(row["distinct_values"]), i)

    def _resolve_joins(self, ds: dict[str, Any], steps: list[Step],
                       latest: dict[str, tuple[str, str]] | None = None) -> None:
        """Give each Join step the other data set's attributes, read from BigQuery now.

        When publishing, ``latest`` collects the variables that find the newest partition
        on each run. Otherwise the newest partition is looked up here."""
        for i, step in enumerate(steps):
            if step.kind != "join" or not step.params.get("dataset"):
                continue
            other_id = str(step.params["dataset"])
            other = self.store.get_dataset(other_id)
            if not other:
                raise TransformError(f"{other_id} is not in the Library", i)
            loc, other_loc = (ds.get("location") or "").upper(), (other.get("location") or "").upper()
            if loc and other_loc and loc != other_loc:
                raise TransformError(f"{other['name']} is in {other_loc} and this data set is in {loc}. "
                                     "BigQuery can only join data sets in the same location", i)
            try:
                info = self.wh.get_table(other_id)
            except Exception as exc:  # noqa: BLE001 - usually no access
                raise TransformError(f"Cannot read {other_id}: {str(exc)[:200]}", i) from exc
            part = partitions.of(other)
            step.params["schema"] = {c.name: {"type": c.bq_type, "mode": c.mode}
                                     for c in partitions.columns_with(info.columns, part)}
            step.params["partition"] = asdict(part) if part else None
            step.params["since"] = ""
            if part and other.get("latest_only"):
                if latest is not None:
                    step.params["since"] = f"wf_latest_{i + 1}"
                    latest[f"wf_latest_{i + 1}"] = (part.bq_type, partitions.latest_sql(other_id, part))
                else:
                    step.params["since"] = self._latest(other_id, part, other)
            step.params.setdefault("name", other.get("name") or other_id)

    def _latest(self, table_id: str, part: partitions.Partition, ds: dict[str, Any]) -> str:
        """The newest partition, kept for a few minutes because every preview needs it."""
        hit = self._latest_seen.get(table_id)
        if not hit or time.monotonic() - hit[0] > LATEST_SECONDS:
            hit = (time.monotonic(), self.catalog.latest_partition(table_id, part, ds.get("location") or ""))
            self._latest_seen[table_id] = hit
        return hit[1]

    def _compile(self, ds: dict[str, Any], table: str, cols: list[prof.Column], steps: list[Step],
                 refinements: list[Refinement] | None = None) -> tuple[Compiled, dict[int, str]]:
        self._resolve_joins(ds, steps)
        compile_script(table, cols, steps)  # check the script before running any prediction
        done = self._materialize(ds, table, cols, steps)
        return compile_script(table, cols, steps, refinements, materialized=done), done

    def script_base(self, dataset_id: str) -> tuple[str, list[prof.Column], list[dict[str, Any]]]:
        """Table, columns and attribute profiles that a new script starts from."""
        _, _, table, cols = self._base(dataset_id)
        return table, cols, self.store.get_profiles(dataset_id)

    # Script

    def get_script(self, dataset_id: str) -> dict[str, Any]:
        ds = self._dataset(dataset_id)
        script = self.store.get_script(dataset_id)
        if script["committed_table"] and ds["sample_table"] != script["committed_table"]:
            # The sample was taken again from the source, so nothing is committed now.
            script["committed_steps"] = 0
        steps = [Step.from_dict(s) for s in script["steps"]]
        labels = []
        try:
            _, _, table, cols = self._base(dataset_id)
            self._resolve_joins(ds, steps)
            labels = compile_script(table, cols, steps).labels
        except TransformError:
            pass
        return {**script, "labels": labels, "runs": self.store.list_runs(dataset_id)}

    def save_script(self, dataset_id: str, steps: list[Step]) -> dict[str, Any]:
        ds, script, table, cols = self._base(dataset_id)
        compiled, _ = self._compile(ds, table, cols, steps)  # raises on an invalid script
        # Check the SQL with the warehouse too, so a bad expression is not saved.
        validate = getattr(self.wh, "validate", None)
        if validate is not None and steps:
            validate(compiled.sql, location=ds.get("location") or None)
        committed = min(script["committed_steps"], len(steps))
        self.store.save_script(dataset_id, [_step_dict(s) for s in steps],
                               committed_steps=committed)
        return self.get_script(dataset_id)

    # Preview

    def preview(self, dataset_id: str, steps: list[Step], refinements: list[Refinement],
                limit: int = PREVIEW_ROWS, measure_last: bool = True) -> dict[str, Any]:
        ds, _, table, cols = self._base(dataset_id)
        compiled, done = self._compile(ds, table, cols, steps, refinements)
        rows = self._q(ds, f"{compiled.sql}\nLIMIT {int(limit)}")
        stats = self._q(ds, column_stats_sql(compiled.sql, compiled.columns))[0]
        total = int(stats.get("_rows") or 0)
        columns = []
        for i, c in enumerate(compiled.columns):
            nulls = int(stats.get(f"n{i}") or 0)
            columns.append({
                "name": c.name, "bq_type": c.bq_type + ("[]" if c.repeated else ""),
                "kind": _kind(c), "nulls": nulls,
                "distinct": stats.get(f"d{i}"),
            })
        effect: dict[str, Any] | None = None
        if measure_last and steps:
            esql = effect_sql(table, cols, steps, materialized=done)
            if esql:
                effect = self._q(ds, esql)[0]
        return {
            "columns": columns, "rows": rows, "total": total,
            "labels": compiled.labels, "effect": effect, "sql": compiled.sql,
        }

    def trail(self, dataset_id: str, steps: list[Step], refinements: list[Refinement]) -> dict[str, Any]:
        """Rows left after each refinement on the script's output, applied in order."""
        ds, _, table, cols = self._base(dataset_id)
        compiled, _ = self._compile(ds, table, cols, steps)
        columns = {c.name: c for c in compiled.columns}
        parts = [where_sql([r], columns) for r in refinements]
        sql = trail_sql(f"(\n{compiled.sql}\n)", parts)
        if sql is None:
            sql = f"SELECT COUNT(*) AS _rows FROM (\n{compiled.sql}\n)"
        row = self._q(ds, sql)[0]
        total = int(row["_rows"] or 0)
        return {"total": total, "counts": [int(row.get(f"n{i}", total) or 0) for i in range(len(parts))]}

    def values(self, dataset_id: str, steps: list[Step], attribute: str,
               limit: int = VALUE_LIMIT) -> list[dict[str, Any]]:
        """Value counts of an attribute after the script, for the Group values editor."""
        ds, _, table, cols = self._base(dataset_id)
        compiled, _ = self._compile(ds, table, cols, steps)
        col = next((c for c in compiled.columns if c.name == attribute), None)
        if col is None:
            raise TransformError(f"Unknown column: {attribute}")
        if col.repeated or col.bq_type in ("GEOGRAPHY", "RECORD", "STRUCT", "JSON"):
            raise TransformError(f"Cannot list the values of {attribute}")
        q = prof.quote(attribute)
        sql = (f"WITH t AS (\n{compiled.sql}\n)\n"
               f"SELECT CAST({q} AS STRING) AS value, COUNT(*) AS count FROM t "
               f"GROUP BY 1 ORDER BY count DESC, value LIMIT {int(limit)}")
        return [{"value": r["value"], "count": int(r["count"])} for r in self._q(ds, sql)]

    # Suggestions

    def suggestions(self, dataset_id: str, steps: list[Step]) -> list[dict[str, Any]]:
        """Rule-based suggested steps for the data after the script. No LLM is used."""
        ds, _, table, cols = self._base(dataset_id)
        compiled, _ = self._compile(ds, table, cols, steps)
        out: list[dict[str, Any]] = []
        strings = [c for c in compiled.columns if c.is_string]
        sel = ["COUNT(*) AS _rows"]
        sel.append("COUNT(*) - COUNT(DISTINCT TO_JSON_STRING(t)) AS _dupes")
        for i, c in enumerate(compiled.columns):
            sel.append(f"COUNTIF({prof.quote(c.name)} IS NULL) AS null{i}")
        for i, c in enumerate(strings):
            q = f"t.{prof.quote(c.name)}"
            v = f"NULLIF(TRIM({q}), '')"
            words = ", ".join(f"'{w}'" for w in TRUE_FALSE)
            sel += [
                f"COUNT({v}) AS s{i}_n",
                f"COUNTIF({q} != TRIM({q})) AS s{i}_space",
                f"COUNTIF(LOWER({v}) IN ({words})) AS s{i}_bool",
                # A pattern, not a cast: DuckDB rounds '14.25' to a whole number.
                f"COUNTIF(REGEXP_CONTAINS(REGEXP_REPLACE({v}, r'[,£$€]', ''), r'^[+-]?[0-9]+$')) AS s{i}_int",
                f"COUNTIF(SAFE_CAST(REGEXP_REPLACE({v}, r'[,£$€]', '') AS FLOAT64) IS NOT NULL) AS s{i}_float",
                f"COUNTIF(SAFE_CAST({v} AS DATE) IS NOT NULL) AS s{i}_date",
                f"COUNTIF(SAFE_CAST({v} AS TIMESTAMP) IS NOT NULL) AS s{i}_ts",
                f"COUNTIF(STARTS_WITH({v}, '{{') AND ENDS_WITH({v}, '}}')) AS s{i}_json",
                f"COUNT(DISTINCT {v}) AS s{i}_d",
                f"COUNT(DISTINCT LOWER({v})) AS s{i}_dl",
            ]
        stats = self._q(ds, f"WITH t AS (\n{compiled.sql}\n)\nSELECT {', '.join(sel)} FROM t AS t")[0]
        rows = int(stats.get("_rows") or 0)
        if not rows:
            return []

        def add(sid: str, title: str, detail: str, step: dict[str, Any] | None = None,
                editor: str = "", attribute: str = "") -> None:
            out.append({"id": sid, "title": title, "detail": detail, "step": step,
                        "editor": editor, "attribute": attribute})

        for i, c in enumerate(strings):
            n = int(stats.get(f"s{i}_n") or 0)
            if not n:
                continue
            share = lambda key: int(stats.get(f"s{i}_{key}") or 0) / n  # noqa: E731
            a = c.name
            if share("json") >= SUGGEST_SHARE:
                add(f"flatten:{a}", f"Flatten {a}", f"{a} holds JSON objects. Make a column for each field.",
                    editor="flatten", attribute=a)
            elif share("bool") >= SUGGEST_SHARE:
                add(f"type:{a}", f"Change {a} to true/false", "Its values are yes/no or true/false words.",
                    {"kind": "convert", "attribute": a, "params": {"to": "BOOL"}})
            elif share("int") >= SUGGEST_SHARE:
                add(f"type:{a}", f"Change {a} to a whole number", f"{round(share('int') * 100)}% of its values are whole numbers.",
                    {"kind": "convert", "attribute": a, "params": {"to": "INT64"}})
            elif share("float") >= SUGGEST_SHARE:
                add(f"type:{a}", f"Change {a} to a number", f"{round(share('float') * 100)}% of its values are numbers.",
                    {"kind": "convert", "attribute": a, "params": {"to": "FLOAT64"}})
            elif share("date") >= SUGGEST_SHARE:
                add(f"type:{a}", f"Change {a} to a date", f"{round(share('date') * 100)}% of its values are dates.",
                    {"kind": "convert", "attribute": a, "params": {"to": "DATE"}})
            elif share("ts") >= SUGGEST_SHARE:
                add(f"type:{a}", f"Change {a} to a timestamp", f"{round(share('ts') * 100)}% of its values are dates and times.",
                    {"kind": "convert", "attribute": a, "params": {"to": "TIMESTAMP"}})
            spaces = int(stats.get(f"s{i}_space") or 0)
            if spaces:
                add(f"trim:{a}", f"Trim whitespace in {a}", f"{spaces:,} values have spaces at the start or end.",
                    {"kind": "trim", "attribute": a})
            d, dl = int(stats.get(f"s{i}_d") or 0), int(stats.get(f"s{i}_dl") or 0)
            if dl < d:
                add(f"case:{a}", f"Make the case of {a} consistent",
                    f"{d - dl:,} values differ only in upper or lower case. Title case joins them.",
                    {"kind": "case", "attribute": a, "params": {"mode": "title"}})
        for c in compiled.columns:
            if c.repeated:
                add(f"unnest:{c.name}", f"Unnest {c.name}", f"{c.name} is a list. Make one row per item.",
                    editor="unnest", attribute=c.name)
            elif c.bq_type in ("RECORD", "STRUCT", "JSON"):
                add(f"flatten:{c.name}", f"Flatten {c.name}",
                    f"{c.name} has fields inside it. Make a column for each field.",
                    editor="flatten", attribute=c.name)
        for i, c in enumerate(compiled.columns):
            nulls = int(stats.get(f"null{i}") or 0)
            if nulls == rows and len(compiled.columns) > 1:
                add(f"empty:{c.name}", f"Delete {c.name}", f"{c.name} is empty in every sampled row.",
                    {"kind": "delete_attribute", "attribute": c.name})
        dupes = int(stats.get("_dupes") or 0)
        if dupes:
            add("dedupe", "Remove duplicate rows", f"{dupes:,} sampled rows are exact copies of another.",
                {"kind": "dedupe", "params": {"keys": [], "keep": "any"}})
        return out

    def fields(self, dataset_id: str, steps: list[Step], attribute: str) -> list[dict[str, Any]]:
        """Fields inside a record, JSON or JSON text attribute, read from sampled values."""
        ds, _, table, cols = self._base(dataset_id)
        compiled, _ = self._compile(ds, table, cols, steps)
        col = next((c for c in compiled.columns if c.name == attribute), None)
        if col is None:
            raise TransformError(f"Unknown column: {attribute}")
        q = prof.quote(attribute)
        record = col.bq_type in ("RECORD", "STRUCT")
        found: dict[str, dict[str, Any]] = {}
        if record and hasattr(self.wh, "result_schema"):
            # Take a record's fields and types from BigQuery, not from sampled values:
            # a field that is empty in every sampled record would otherwise be read as text.
            schema = self.wh.result_schema(f"WITH t AS (\n{compiled.sql}\n)\nSELECT {q} FROM t",
                                           location=ds.get("location") or None)
            if schema:
                _walk_schema(list(schema[0].fields or []), "", found)
        value = f"TO_JSON_STRING({q})" if col.bq_type == "JSON" else q
        rows = [] if found else self._q(
            ds, f"WITH t AS (\n{compiled.sql}\n)\nSELECT {value} AS v FROM t "
                f"WHERE {q} IS NOT NULL LIMIT {FIELD_SAMPLE_ROWS}")
        for r in rows:
            v = r.get("v")
            if not record:
                try:
                    v = json.loads(v) if isinstance(v, str) else v
                except ValueError:
                    continue
            if isinstance(v, dict):
                _walk(v, "", found, record)
        out = []
        for path, f in list(found.items())[:MAX_FIELDS]:
            name = re.sub(r"[^A-Za-z0-9_]", "_", f"{attribute}_{path.replace('.', '_')}")
            out.append({"path": path, "name": name, "type": f["type"] or "STRING",
                        "nested": f["nested"], "repeated": f["repeated"]})
        return out

    # Commit to the sample

    def commit(self, dataset_id: str, steps: list[Step]) -> dict[str, Any]:
        ds, script, table, cols = self._base(dataset_id)
        compiled, _ = self._compile(ds, table, cols, steps)
        location = ds.get("location") or ""
        base = table
        target = re.sub(r"\.sample_", ".tsample_", base, count=1)
        if target == base:
            target = base + "_t"
        if not steps:
            self.catalog.profile_sample(dataset_id, base, cols, location)
            self.store.save_script(dataset_id, [], base_sample_table="", committed_table="",
                                   committed_steps=0)
            return self.get_script(dataset_id)
        self.wh.query(f"CREATE OR REPLACE TABLE {prof.quote(target)} AS\n{compiled.sql}",
                      location=location or None)
        self.catalog.profile_sample(dataset_id, target, compiled.columns, location)
        self.store.save_script(dataset_id, [_step_dict(s) for s in steps],
                               base_sample_table=base, committed_table=target,
                               committed_steps=len(steps))
        return self.get_script(dataset_id)

    # Create data set (Dataform)

    def _runner_get(self) -> DataformRunner:
        if self._runner is None:
            if self._runner_factory is None:
                raise DataformError("Dataform is not configured")
            self._runner = self._runner_factory()
        return self._runner

    def output_target(self, ds: dict[str, Any], name: str) -> tuple[str, str, str]:
        settings = self.catalog.settings
        project = settings.gcp_project or settings.projects[0]
        schema = work_dataset_name(settings.output_prefix, ds.get("location") or "US")
        return project, schema, name

    def create_dataset(self, dataset_id: str, steps: list[Step], name: str,
                       description: str = "") -> dict[str, Any]:
        if not TABLE_NAME_RE.match(name):
            raise TransformError("Table names use letters, numbers and _, and start with a letter or _")
        ds = self._dataset(dataset_id)
        info = self.wh.get_table(dataset_id)
        latest: dict[str, tuple[str, str]] = {}
        part = partitions.of(ds)
        since = ""
        if part and ds.get("latest_only"):
            since = "wf_latest_0"
            latest[since] = (part.bq_type, partitions.latest_sql(dataset_id, part))
        self._resolve_joins(ds, steps, latest)
        compiled: Compiled = compile_script(dataset_id, partitions.columns_with(info.columns, part), steps,
                                            read=partitions.read_sql(dataset_id, part, since))
        project, schema, table = self.output_target(ds, name)
        if self.catalog.settings.warehouse == "local" and any(uses_model(s) for s in steps):
            raise TransformError("Predict, Extract from text and Enrich (other than key terms) need BigQuery. "
                                 "They are not available in local mode.")
        if self.catalog.settings.multi_user:
            # Each user has their own output dataset, writable by them and by Dataform.
            self.wh.ensure_dataset(f"{project}.{schema}", ds.get("location") or "US")
        errors = errors_sql(compiled, steps)
        body = sqlx(compiled, schema, table, description, dataset_id,
                    errors=errors, errors_table=f"{project}.{schema}.{table}_errors" if errors else "", latest=latest)
        path = f"definitions/wayfinder/{table}.sqlx"
        run_id = self.store.add_run(dataset_id=dataset_id, target_table=f"{project}.{schema}.{table}",
                                    name=name, description=description, sqlx_path=path, sqlx=body)
        try:
            invocation = self._runner_get().start(path, body, project, ds.get("location") or "US",
                                                  schema, table)
        except Exception as exc:  # noqa: BLE001 - shown to the user on the run
            self.store.update_run(run_id, state="failed", error=str(exc)[:2000])
            return self.store.get_run(run_id) or {}
        self.store.update_run(run_id, invocation=invocation, state="running")
        return self.store.get_run(run_id) or {}

    def rerun(self, target_table: str) -> dict[str, Any]:
        """Run the latest SQLX for an output table again, on the current source data."""
        last = self.store.latest_run(target_table)
        if not last:
            raise TransformError("This table was not created in Transform")
        project, schema, table = target_table.split(".")
        ds = self.store.get_dataset(last["dataset_id"]) or self.store.get_dataset(target_table) or {}
        location = ds.get("location") or "US"
        run_id = self.store.add_run(dataset_id=last["dataset_id"], target_table=target_table,
                                    name=last["name"], description=last["description"],
                                    sqlx_path=last["sqlx_path"], sqlx=last["sqlx"])
        try:
            if self.catalog.settings.multi_user:
                self.wh.ensure_dataset(f"{project}.{schema}", location)
            invocation = self._runner_get().start(last["sqlx_path"], last["sqlx"], project,
                                                  location, schema, table)
        except Exception as exc:  # noqa: BLE001 - shown to the user on the run
            self.store.update_run(run_id, state="failed", error=str(exc)[:2000])
            return self.store.get_run(run_id) or {}
        self.store.update_run(run_id, invocation=invocation, state="running")
        return self.store.get_run(run_id) or {}

    def check_output(self, table: str) -> None:
        """Refuse a table that Wayfinder did not publish for this user, or is writing now."""
        settings = self.catalog.settings
        newest = self.store.newest_runs()[0].get(table)
        parts = table.split(".")
        if (not newest or len(parts) != 3 or parts[0] != (settings.gcp_project or settings.projects[0])
                or not parts[1].startswith(settings.output_prefix)):
            raise TransformError(f"{table} was not published from Wayfinder, so its table is not deleted")
        if newest["state"] == "running":
            raise TransformError(f"{table} is being published now. Try again when that has finished")

    def delete_output(self, table: str) -> None:
        """Delete a published table from the warehouse, with its sample and its list of failed rows,
        and take it out of the Library. If the table cannot be deleted, nothing else changes."""
        self.check_output(table)
        ds = self.store.get_dataset(table) or {}
        drop = [table, f"{table}_errors"]
        sample = str(ds.get("sample_table") or "")
        if sample.count(".") == 2 and sample.split(".")[1].startswith(self.catalog.settings.work_prefix):
            drop.append(sample)
        for t in drop:
            self.wh.query(f"DROP TABLE IF EXISTS {prof.quote(t)}", location=ds.get("location") or None)
        self.store.forget_output(table)

    def refresh_run(self, run_id: int) -> dict[str, Any]:
        """Check a running Dataform invocation; register the output when it succeeds."""
        run = self.store.get_run(run_id)
        if not run:
            raise KeyError(run_id)
        if run["state"] != "running" or not run["invocation"]:
            return run
        status = self._runner_get().status(run["invocation"])
        if status.state == "running":
            return run
        self.store.update_run(run_id, state=status.state, error=status.error,
                              finished_at=prof_now())
        if status.state == "succeeded":
            source = self.store.get_dataset(run["dataset_id"]) or {}
            desc = run["description"] or f"Created in Wayfinder Transform from {source.get('name', run['dataset_id'])}"
            self.catalog.register_table(run["target_table"], profile=False, name=run["name"],
                                        description=desc)
            tags = set(self.store.get_tags(run["target_table"])) | {"wayfinder-transform"}
            self.store.set_tags(run["target_table"], sorted(tags))
        run = self.store.get_run(run_id) or run
        run["profile_needed"] = status.state == "succeeded"
        return run


def _step_dict(step: Step) -> dict[str, Any]:
    d = asdict(step)
    d["condition"] = [asdict(r) if not isinstance(r, dict) else r for r in step.condition]
    return d


def prof_now() -> str:
    from datetime import datetime, timezone

    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _value_type(v: Any, record: bool) -> str:
    if isinstance(v, bool):
        return "BOOL"
    if isinstance(v, int):
        return "INT64"
    if isinstance(v, float):
        return "FLOAT64"
    if isinstance(v, decimal.Decimal):
        return "NUMERIC"
    if record and isinstance(v, dt.datetime):
        return "TIMESTAMP" if v.tzinfo else "DATETIME"
    if record and isinstance(v, dt.date):
        return "DATE"
    if record and isinstance(v, dt.time):
        return "TIME"
    if record and isinstance(v, bytes):
        return "BYTES"
    return "STRING"


_TYPE_NAMES = {"INTEGER": "INT64", "FLOAT": "FLOAT64", "BOOLEAN": "BOOL", "STRUCT": "RECORD"}


def _walk_schema(fields: list[Any], prefix: str, found: dict[str, dict[str, Any]],
                 depth: int = 0) -> None:
    """Collect leaf field paths and types from a BigQuery schema, as _walk does from values."""
    for f in fields:
        path = f"{prefix}{f.name}"
        t = _TYPE_NAMES.get(f.field_type, f.field_type)
        repeated = f.mode == "REPEATED"
        if t == "RECORD" and not repeated and depth < 2 and f.fields:
            _walk_schema(list(f.fields), path + ".", found, depth + 1)
            continue
        found[path] = {"type": t, "nested": False, "repeated": repeated}


def _walk(obj: dict[str, Any], prefix: str, found: dict[str, dict[str, Any]], record: bool,
          depth: int = 0) -> None:
    """Collect leaf field paths and their types. Objects nest up to three levels."""
    for key, v in obj.items():
        if not re.match(r"^[A-Za-z_][A-Za-z0-9_]*$", str(key)):
            continue
        path = f"{prefix}{key}"
        if isinstance(v, dict) and depth < 2:
            _walk(v, path + ".", found, record, depth + 1)
            continue
        f = found.setdefault(path, {"type": "", "nested": False, "repeated": False})
        if v is None:
            continue
        if isinstance(v, (dict, list)):
            if record and isinstance(v, list):
                f["repeated"] = True
                items = [x for x in v if x is not None]
                if items and isinstance(items[0], dict):
                    t = "RECORD"
                elif items and not isinstance(items[0], list):
                    t = _value_type(items[0], record)
                else:
                    t = "STRING"
                f["type"] = f["type"] or t
            elif record:
                f["type"] = "RECORD"
            else:
                f["nested"], f["type"] = True, "STRING"
            continue
        t = _value_type(v, record)
        if f["type"] and f["type"] != t:
            # Mixed types: numbers widen to FLOAT64, anything else becomes text.
            f["type"] = "FLOAT64" if {f["type"], t} <= {"INT64", "FLOAT64"} else "STRING"
        else:
            f["type"] = t
