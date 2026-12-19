"""Transform actions: preview, save, commit to the sample, and create a data set."""

from __future__ import annotations

import re
from dataclasses import asdict
from typing import Any, Callable

from . import profiling as prof
from .bq import work_dataset_name
from .catalog import Catalog
from .dataform import DataformError, DataformRunner
from .explore import Refinement, column_from_profile
from .transform import (Compiled, Step, TransformError, column_stats_sql, compile_script,
                        effect_sql, sqlx)

PREVIEW_ROWS = 100
VALUE_LIMIT = 1000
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
            return ds, script, script["base_sample_table"], info.columns
        columns = [column_from_profile(p) for p in self.store.get_profiles(dataset_id)]
        return ds, script, ds["sample_table"], columns

    def _q(self, ds: dict[str, Any], sql: str) -> list[dict[str, Any]]:
        return self.wh.query(sql, location=ds.get("location") or None)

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
            labels = compile_script(table, cols, steps).labels
        except TransformError:
            pass
        return {**script, "labels": labels, "runs": self.store.list_runs(dataset_id)}

    def save_script(self, dataset_id: str, steps: list[Step]) -> dict[str, Any]:
        _, script, table, cols = self._base(dataset_id)
        compiled = compile_script(table, cols, steps)  # raises on an invalid script
        # Check the SQL with the warehouse too, so a bad expression is not saved.
        validate = getattr(self.wh, "validate", None)
        if validate is not None and steps:
            ds = self._dataset(dataset_id)
            validate(compiled.sql, location=ds.get("location") or None)
        committed = min(script["committed_steps"], len(steps))
        self.store.save_script(dataset_id, [_step_dict(s) for s in steps],
                               committed_steps=committed)
        return self.get_script(dataset_id)

    # Preview

    def preview(self, dataset_id: str, steps: list[Step], refinements: list[Refinement],
                limit: int = PREVIEW_ROWS, measure_last: bool = True) -> dict[str, Any]:
        ds, _, table, cols = self._base(dataset_id)
        compiled = compile_script(table, cols, steps, refinements)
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
            esql = effect_sql(table, cols, steps)
            if esql:
                effect = self._q(ds, esql)[0]
        return {
            "columns": columns, "rows": rows, "total": total,
            "labels": compiled.labels, "effect": effect, "sql": compiled.sql,
        }

    def values(self, dataset_id: str, steps: list[Step], attribute: str,
               limit: int = VALUE_LIMIT) -> list[dict[str, Any]]:
        """Value counts of an attribute after the script, for the Group values editor."""
        ds, _, table, cols = self._base(dataset_id)
        compiled = compile_script(table, cols, steps)
        col = next((c for c in compiled.columns if c.name == attribute), None)
        if col is None:
            raise TransformError(f"Unknown attribute: {attribute}")
        if col.repeated or col.bq_type in ("GEOGRAPHY", "RECORD", "STRUCT", "JSON"):
            raise TransformError(f"Cannot list the values of {attribute}")
        q = prof.quote(attribute)
        sql = (f"WITH t AS (\n{compiled.sql}\n)\n"
               f"SELECT CAST({q} AS STRING) AS value, COUNT(*) AS count FROM t "
               f"GROUP BY 1 ORDER BY count DESC, value LIMIT {int(limit)}")
        return [{"value": r["value"], "count": int(r["count"])} for r in self._q(ds, sql)]

    # Commit to the sample

    def commit(self, dataset_id: str, steps: list[Step]) -> dict[str, Any]:
        ds, script, table, cols = self._base(dataset_id)
        compiled = compile_script(table, cols, steps)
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
        schema = work_dataset_name(settings.output_dataset_prefix, ds.get("location") or "US")
        return project, schema, name

    def create_dataset(self, dataset_id: str, steps: list[Step], name: str,
                       description: str = "") -> dict[str, Any]:
        if not TABLE_NAME_RE.match(name):
            raise TransformError("Table names use letters, numbers and _, and start with a letter or _")
        ds = self._dataset(dataset_id)
        info = self.wh.get_table(dataset_id)
        compiled: Compiled = compile_script(dataset_id, info.columns, steps)
        project, schema, table = self.output_target(ds, name)
        body = sqlx(compiled, schema, table, description, dataset_id)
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
