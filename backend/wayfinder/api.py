"""HTTP API."""

from __future__ import annotations

import logging
from functools import lru_cache
from typing import Any

from fastapi import BackgroundTasks, Depends, FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

from . import __version__
from .catalog import Catalog, CatalogError
from .config import get_settings
from .explore import Dimension, Explorer, ExploreError, Measure, Refinement
from .meta import MetaStore
from .dataform import DataformError, GoogleDataformRunner
from .transform import Step, TransformError
from .transform_service import Transformer

log = logging.getLogger("wayfinder")

app = FastAPI(title="Wayfinder", version=__version__)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@lru_cache
def get_catalog() -> Catalog:
    from .bq import BigQueryWarehouse

    settings = get_settings()
    return Catalog(settings, MetaStore(settings.meta_db), BigQueryWarehouse(settings.gcp_project))


@lru_cache
def get_explorer() -> Explorer:
    catalog = get_catalog()
    return Explorer(catalog.store, catalog.wh)


class RegisterTable(BaseModel):
    table_id: str
    name: str | None = None
    description: str | None = None


class RegisterFiles(BaseModel):
    uri: str
    format: str
    name: str
    location: str
    description: str = ""
    csv_skip_header: bool = True


class ScanDataset(BaseModel):
    dataset: str  # project.dataset


class Tags(BaseModel):
    tags: list[str]


def _run_profile(catalog: Catalog, table_id: str) -> None:
    try:
        catalog.profile(table_id)
    except Exception:  # noqa: BLE001 - stored on the dataset by Catalog.profile
        log.exception("Profiling failed for %s", table_id)


@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok", "version": __version__}


@app.get("/api/sources")
def sources(catalog: Catalog = Depends(get_catalog)) -> list[dict[str, str]]:
    return catalog.list_sources()


@app.post("/api/sources/scan")
def scan(body: ScanDataset, tasks: BackgroundTasks,
         catalog: Catalog = Depends(get_catalog)) -> dict[str, Any]:
    ids = catalog.scan_dataset(body.dataset, profile=False)
    for table_id in ids:
        tasks.add_task(_run_profile, catalog, table_id)
    return {"registered": ids}


@app.get("/api/datasets")
def list_datasets(
    q: str = "",
    source_type: str | None = None,
    tag: str | None = None,
    has_dates: bool | None = None,
    has_geo: bool | None = None,
    min_rows: int | None = None,
    max_rows: int | None = None,
    min_attributes: int | None = None,
    max_attributes: int | None = None,
    sort: str = "name",
    catalog: Catalog = Depends(get_catalog),
) -> dict[str, Any]:
    return catalog.search(q=q, source_type=source_type, tag=tag, has_dates=has_dates,
                          has_geo=has_geo, min_rows=min_rows, max_rows=max_rows,
                          min_attributes=min_attributes, max_attributes=max_attributes,
                          sort=sort)


@app.post("/api/datasets/table")
def register_table(body: RegisterTable, tasks: BackgroundTasks,
                   catalog: Catalog = Depends(get_catalog)) -> dict[str, Any]:
    ds = catalog.register_table(body.table_id, profile=False, name=body.name,
                                description=body.description)
    tasks.add_task(_run_profile, catalog, body.table_id)
    return ds


@app.post("/api/datasets/files")
def register_files(body: RegisterFiles, tasks: BackgroundTasks,
                   catalog: Catalog = Depends(get_catalog)) -> dict[str, Any]:
    try:
        ds = catalog.register_gcs(body.uri, body.format, body.name, body.location,
                                  description=body.description,
                                  csv_skip_header=body.csv_skip_header, profile=False)
    except CatalogError as exc:
        raise HTTPException(400, str(exc)) from exc
    tasks.add_task(_run_profile, catalog, ds["id"])
    return ds


@app.get("/api/datasets/{dataset_id}")
def dataset_detail(dataset_id: str, catalog: Catalog = Depends(get_catalog)) -> dict[str, Any]:
    try:
        ds = catalog.detail(dataset_id)
    except KeyError as exc:
        raise HTTPException(404, "Dataset not found") from exc
    catalog.store.record_view(dataset_id)
    return ds


@app.get("/api/datasets/{dataset_id}/preview")
def dataset_preview(dataset_id: str, limit: int = Query(10, le=500),
                    catalog: Catalog = Depends(get_catalog)) -> dict[str, Any]:
    try:
        return catalog.preview(dataset_id, limit)
    except KeyError as exc:
        raise HTTPException(404, "Dataset not found") from exc


@app.post("/api/datasets/{dataset_id}/profile")
def reprofile(dataset_id: str, tasks: BackgroundTasks,
              catalog: Catalog = Depends(get_catalog)) -> dict[str, str]:
    if not catalog.store.get_dataset(dataset_id):
        raise HTTPException(404, "Dataset not found")
    tasks.add_task(_run_profile, catalog, dataset_id)
    return {"status": "profiling"}


@app.put("/api/datasets/{dataset_id}/tags")
def set_tags(dataset_id: str, body: Tags, catalog: Catalog = Depends(get_catalog)) -> list[str]:
    if not catalog.store.get_dataset(dataset_id):
        raise HTTPException(404, "Dataset not found")
    catalog.store.set_tags(dataset_id, body.tags)
    return catalog.store.get_tags(dataset_id)


@app.delete("/api/datasets/{dataset_id}")
def delete_dataset(dataset_id: str, catalog: Catalog = Depends(get_catalog)) -> dict[str, str]:
    """Remove a dataset from the catalog. The source table is not touched."""
    catalog.store.delete_dataset(dataset_id)
    return {"status": "deleted"}


# Explore

class RefinementIn(BaseModel):
    attribute: str
    op: str = "in"
    values: list[str | float | int | bool] = []
    lo: float | None = None
    hi: float | None = None
    inclusive: bool = False


class ExploreQuery(BaseModel):
    refinements: list[RefinementIn] = []


class RelationshipQuery(ExploreQuery):
    target: str


class DimensionIn(BaseModel):
    attribute: str
    grain: str | None = None


class MeasureIn(BaseModel):
    agg: str = "count"
    attribute: str | None = None


class ChartQuery(ExploreQuery):
    type: str = "bar"
    dimensions: list[DimensionIn] = []
    measures: list[MeasureIn] = []


class PrefIn(BaseModel):
    favourite: bool | None = None
    hidden: bool | None = None


class SavedChartIn(BaseModel):
    title: str
    config: dict[str, Any]


def _refinements(q: ExploreQuery) -> list[Refinement]:
    return [Refinement(**r.model_dump()) for r in q.refinements]


def _explore_call(fn: Any) -> Any:
    try:
        return fn()
    except KeyError as exc:
        raise HTTPException(404, "Dataset not found") from exc
    except ExploreError as exc:
        raise HTTPException(400, str(exc)) from exc


@app.post("/api/datasets/{dataset_id}/explore")
def explore(dataset_id: str, body: ExploreQuery,
            explorer: Explorer = Depends(get_explorer)) -> dict[str, Any]:
    result = _explore_call(lambda: explorer.attributes(dataset_id, _refinements(body)))
    return {**result, "prefs": explorer.store.get_prefs(dataset_id)}


@app.post("/api/datasets/{dataset_id}/relationships")
def relationships(dataset_id: str, body: RelationshipQuery,
                  explorer: Explorer = Depends(get_explorer)) -> dict[str, float]:
    return _explore_call(lambda: explorer.relationships(dataset_id, body.target, _refinements(body)))


@app.post("/api/datasets/{dataset_id}/chart")
def chart(dataset_id: str, body: ChartQuery,
          explorer: Explorer = Depends(get_explorer)) -> dict[str, Any]:
    dims = [Dimension(**d.model_dump()) for d in body.dimensions]
    measures = [Measure(**m.model_dump()) for m in body.measures]
    return _explore_call(lambda: explorer.chart(dataset_id, dims, measures, body.type,
                                                _refinements(body)))


@app.put("/api/datasets/{dataset_id}/attributes/{name}/prefs")
def set_pref(dataset_id: str, name: str, body: PrefIn,
             catalog: Catalog = Depends(get_catalog)) -> dict[str, dict[str, bool]]:
    catalog.store.set_pref(dataset_id, name, body.favourite, body.hidden)
    return catalog.store.get_prefs(dataset_id)


@app.get("/api/datasets/{dataset_id}/charts")
def list_charts(dataset_id: str, catalog: Catalog = Depends(get_catalog)) -> list[dict[str, Any]]:
    return catalog.store.list_charts(dataset_id)


@app.post("/api/datasets/{dataset_id}/charts")
def save_chart(dataset_id: str, body: SavedChartIn,
               catalog: Catalog = Depends(get_catalog)) -> dict[str, Any]:
    if not catalog.store.get_dataset(dataset_id):
        raise HTTPException(404, "Dataset not found")
    chart_id = catalog.store.save_chart(dataset_id, body.title, body.config)
    return {"id": chart_id}


@app.delete("/api/charts/{chart_id}")
def delete_chart(chart_id: int, catalog: Catalog = Depends(get_catalog)) -> dict[str, str]:
    catalog.store.delete_chart(chart_id)
    return {"status": "deleted"}


# Transform

@lru_cache
def get_transformer() -> Transformer:
    catalog = get_catalog()
    settings = catalog.settings

    def runner() -> GoogleDataformRunner:
        return GoogleDataformRunner(settings.gcp_project or settings.projects[0],
                                    settings.dataform_region, settings.dataform_repository,
                                    settings.dataform_service_account)

    return Transformer(catalog, runner)


class StepIn(BaseModel):
    kind: str
    attribute: str = ""
    params: dict[str, Any] = {}
    new_attribute: str = ""
    condition: list[RefinementIn] = []


class ScriptIn(BaseModel):
    steps: list[StepIn] = []


class PreviewIn(ScriptIn):
    refinements: list[RefinementIn] = []
    limit: int = 100
    measure_last: bool = True


class CreateDatasetIn(ScriptIn):
    name: str
    description: str = ""


def _steps(body: ScriptIn) -> list[Step]:
    return [Step.from_dict(s.model_dump()) for s in body.steps]


def _transform_call(fn: Any) -> Any:
    try:
        return fn()
    except KeyError as exc:
        raise HTTPException(404, "Not found") from exc
    except TransformError as exc:
        detail: dict[str, Any] = {"message": str(exc)}
        if exc.step is not None:
            detail["step"] = exc.step
        raise HTTPException(400, detail) from exc
    except (ExploreError, DataformError) as exc:
        raise HTTPException(400, {"message": str(exc)}) from exc
    except Exception as exc:  # noqa: BLE001 - BigQuery errors in user expressions
        message = getattr(exc, "message", None) or str(exc)
        if type(exc).__name__ in ("BadRequest", "NotFound", "Forbidden"):
            raise HTTPException(400, {"message": message}) from exc
        raise


@app.get("/api/datasets/{dataset_id}/transform")
def get_script(dataset_id: str, t: Transformer = Depends(get_transformer)) -> dict[str, Any]:
    return _transform_call(lambda: t.get_script(dataset_id))


@app.put("/api/datasets/{dataset_id}/transform")
def save_script(dataset_id: str, body: ScriptIn,
                t: Transformer = Depends(get_transformer)) -> dict[str, Any]:
    return _transform_call(lambda: t.save_script(dataset_id, _steps(body)))


@app.post("/api/datasets/{dataset_id}/transform/preview")
def preview_script(dataset_id: str, body: PreviewIn,
                   t: Transformer = Depends(get_transformer)) -> dict[str, Any]:
    refs = [Refinement(**r.model_dump()) for r in body.refinements]
    return _transform_call(lambda: t.preview(dataset_id, _steps(body), refs,
                                             limit=min(body.limit, 500),
                                             measure_last=body.measure_last))


class ValuesIn(ScriptIn):
    attribute: str


@app.post("/api/datasets/{dataset_id}/transform/values")
def script_values(dataset_id: str, body: ValuesIn,
                  t: Transformer = Depends(get_transformer)) -> list[dict[str, Any]]:
    return _transform_call(lambda: t.values(dataset_id, _steps(body), body.attribute))


@app.post("/api/datasets/{dataset_id}/transform/commit")
def commit_script(dataset_id: str, body: ScriptIn,
                  t: Transformer = Depends(get_transformer)) -> dict[str, Any]:
    return _transform_call(lambda: t.commit(dataset_id, _steps(body)))


@app.post("/api/datasets/{dataset_id}/transform/create")
def create_from_script(dataset_id: str, body: CreateDatasetIn,
                       t: Transformer = Depends(get_transformer)) -> dict[str, Any]:
    return _transform_call(lambda: t.create_dataset(dataset_id, _steps(body), body.name,
                                                    body.description))


@app.get("/api/transform-runs/{run_id}")
def transform_run(run_id: int, tasks: BackgroundTasks,
                  t: Transformer = Depends(get_transformer)) -> dict[str, Any]:
    run = _transform_call(lambda: t.refresh_run(run_id))
    if run.pop("profile_needed", False):
        tasks.add_task(_run_profile, t.catalog, run["target_table"])
    return run
