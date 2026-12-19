"""HTTP API."""

from __future__ import annotations

import logging
from functools import lru_cache
import uuid
from typing import Any, Literal

from fastapi import BackgroundTasks, Depends, FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from google.api_core import exceptions as google_exceptions
from pydantic import BaseModel, Field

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


@app.exception_handler(google_exceptions.GoogleAPICallError)
def google_error(_request: Any, exc: google_exceptions.GoogleAPICallError) -> JSONResponse:
    """Show BigQuery and Cloud Storage errors (bad file, no access, wrong location) to the user."""
    log.warning("Google API error: %s", exc)
    return JSONResponse(status_code=400, content={"detail": str(exc.message or exc)})


@lru_cache
def get_catalog() -> Catalog:
    settings = get_settings()
    if settings.warehouse == "local":
        from .local import LocalWarehouse

        wh: Any = LocalWarehouse(settings.gcp_project, settings.local_db, settings.local_gcs_dir)
        if settings.local_seed:
            with open(settings.local_seed) as f:
                wh.run_script(f.read(), settings.gcp_project or "local")
    else:
        from .bq import BigQueryWarehouse

        wh = BigQueryWarehouse(settings.gcp_project)
    return Catalog(settings, MetaStore(settings.meta_db), wh)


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
    return {"status": "ok", "version": __version__, "warehouse": get_settings().warehouse}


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


class RecordsQuery(ExploreQuery):
    columns: list[str] = []
    sort: str | None = None
    descending: bool = False
    limit: int = Field(50, ge=1, le=500)
    offset: int = Field(0, ge=0)


@app.post("/api/datasets/{dataset_id}/records")
def records(dataset_id: str, body: RecordsQuery,
            explorer: Explorer = Depends(get_explorer)) -> dict[str, Any]:
    return _explore_call(lambda: explorer.records(
        dataset_id, body.columns, _refinements(body), body.sort, body.descending,
        body.limit, body.offset))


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

    def runner() -> Any:
        if settings.warehouse == "local":
            from .local import LocalDataformRunner

            return LocalDataformRunner(catalog.wh)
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


@app.post("/api/datasets/{dataset_id}/transform/suggestions")
def script_suggestions(dataset_id: str, body: ScriptIn,
                       t: Transformer = Depends(get_transformer)) -> list[dict[str, Any]]:
    return _transform_call(lambda: t.suggestions(dataset_id, _steps(body)))


@app.post("/api/datasets/{dataset_id}/transform/fields")
def script_fields(dataset_id: str, body: ValuesIn,
                  t: Transformer = Depends(get_transformer)) -> list[dict[str, Any]]:
    return _transform_call(lambda: t.fields(dataset_id, _steps(body), body.attribute))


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


# Discover: projects and pages

class ComponentIn(BaseModel):
    id: str = Field(min_length=1, max_length=40)
    type: Literal["chart", "summary", "table", "pivot", "tagcloud", "map"]
    title: str = ""
    dataset_id: str
    span: int = Field(1, ge=1, le=3)
    config: dict[str, Any] = {}


class ProjectIn(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    description: str = ""
    dataset_ids: list[str] = []


class ProjectPatch(BaseModel):
    name: str | None = Field(None, min_length=1, max_length=200)
    description: str | None = None


class ProjectDatasetIn(BaseModel):
    dataset_id: str


class PageIn(BaseModel):
    title: str = Field("New page", min_length=1, max_length=200)
    columns: int = Field(2, ge=1, le=3)
    components: list[ComponentIn] = []


class PagePatch(BaseModel):
    title: str | None = Field(None, min_length=1, max_length=200)
    columns: int | None = Field(None, ge=1, le=3)
    position: int | None = None
    components: list[ComponentIn] | None = None


def _project(store: MetaStore, project_id: int) -> dict[str, Any]:
    p = store.get_project(project_id)
    if not p:
        raise HTTPException(404, "Project not found")
    return p


def _dataset_summary(store: MetaStore, dataset_id: str) -> dict[str, Any]:
    ds = store.get_dataset(dataset_id) or {"id": dataset_id, "name": dataset_id, "status": "missing"}
    keys = ("id", "name", "status", "location", "sample_rows", "num_rows", "num_attributes")
    return {k: ds.get(k) for k in keys}


def starter_components(dataset_id: str) -> list[dict[str, Any]]:
    """Components on a new project's first page: record count and a results table."""
    return [
        {"id": uuid.uuid4().hex[:12], "type": "summary", "title": "Summary", "dataset_id": dataset_id,
         "span": 3, "config": {"metrics": [{"agg": "count", "attribute": None}]}},
        {"id": uuid.uuid4().hex[:12], "type": "table", "title": "Records", "dataset_id": dataset_id,
         "span": 3, "config": {"columns": [], "page_size": 25}},
    ]


def _check_components(store: MetaStore, project_id: int, components: list[ComponentIn]) -> None:
    allowed = set(_project(store, project_id)["dataset_ids"])
    for c in components:
        if c.dataset_id not in allowed:
            raise HTTPException(400, f"Data set {c.dataset_id} is not in this project")


@app.get("/api/projects")
def list_projects(catalog: Catalog = Depends(get_catalog)) -> list[dict[str, Any]]:
    out = []
    for p in catalog.store.list_projects():
        p["datasets"] = [_dataset_summary(catalog.store, d) for d in p["dataset_ids"]]
        out.append(p)
    return out


@app.post("/api/projects")
def create_project(body: ProjectIn, catalog: Catalog = Depends(get_catalog)) -> dict[str, Any]:
    for d in body.dataset_ids:
        if not catalog.store.get_dataset(d):
            raise HTTPException(400, f"Unknown data set: {d}")
    store = catalog.store
    pid = store.create_project(body.name.strip(), body.description)
    for d in body.dataset_ids:
        store.add_project_dataset(pid, d)
    store.create_page(pid, "Page 1", 3, starter_components(body.dataset_ids[0]) if body.dataset_ids else [])
    return project_detail(pid, catalog, record=False)


@app.get("/api/projects/{project_id}")
def project_detail(project_id: int, catalog: Catalog = Depends(get_catalog),
                   record: bool = True) -> dict[str, Any]:
    p = _project(catalog.store, project_id)
    if record:
        catalog.store.record_project_view(project_id)
    p["datasets"] = [_dataset_summary(catalog.store, d) for d in p["dataset_ids"]]
    return p


@app.patch("/api/projects/{project_id}")
def update_project(project_id: int, body: ProjectPatch,
                   catalog: Catalog = Depends(get_catalog)) -> dict[str, Any]:
    _project(catalog.store, project_id)
    fields = {k: v for k, v in body.model_dump().items() if v is not None}
    if fields:
        catalog.store.update_project(project_id, **fields)
    return project_detail(project_id, catalog, record=False)


@app.delete("/api/projects/{project_id}")
def delete_project(project_id: int, catalog: Catalog = Depends(get_catalog)) -> dict[str, str]:
    _project(catalog.store, project_id)
    catalog.store.delete_project(project_id)
    return {"status": "deleted"}


@app.post("/api/projects/{project_id}/datasets")
def add_project_dataset(project_id: int, body: ProjectDatasetIn,
                        catalog: Catalog = Depends(get_catalog)) -> dict[str, Any]:
    _project(catalog.store, project_id)
    if not catalog.store.get_dataset(body.dataset_id):
        raise HTTPException(400, f"Unknown data set: {body.dataset_id}")
    catalog.store.add_project_dataset(project_id, body.dataset_id)
    return project_detail(project_id, catalog, record=False)


@app.delete("/api/projects/{project_id}/datasets/{dataset_id}")
def remove_project_dataset(project_id: int, dataset_id: str,
                           catalog: Catalog = Depends(get_catalog)) -> dict[str, Any]:
    p = _project(catalog.store, project_id)
    used = [pg["title"] for pg in p["pages"] if any(c["dataset_id"] == dataset_id for c in pg["components"])]
    if used:
        raise HTTPException(400, f"Remove the components that use this data set first (pages: {', '.join(used)})")
    catalog.store.remove_project_dataset(project_id, dataset_id)
    return project_detail(project_id, catalog, record=False)


@app.post("/api/projects/{project_id}/pages")
def create_page(project_id: int, body: PageIn, catalog: Catalog = Depends(get_catalog)) -> dict[str, Any]:
    _check_components(catalog.store, project_id, body.components)
    page_id = catalog.store.create_page(project_id, body.title, body.columns,
                                        [c.model_dump() for c in body.components])
    return catalog.store.get_page(page_id)  # type: ignore[return-value]


@app.patch("/api/pages/{page_id}")
def update_page(page_id: int, body: PagePatch, catalog: Catalog = Depends(get_catalog)) -> dict[str, Any]:
    page = catalog.store.get_page(page_id)
    if not page:
        raise HTTPException(404, "Page not found")
    fields = body.model_dump(exclude_none=True)
    if body.components is not None:
        _check_components(catalog.store, page["project_id"], body.components)
        fields["components"] = [c.model_dump() for c in body.components]
    if fields:
        catalog.store.update_page(page_id, **fields)
    return catalog.store.get_page(page_id)  # type: ignore[return-value]


@app.delete("/api/pages/{page_id}")
def delete_page(page_id: int, catalog: Catalog = Depends(get_catalog)) -> dict[str, str]:
    if not catalog.store.get_page(page_id):
        raise HTTPException(404, "Page not found")
    catalog.store.delete_page(page_id)
    return {"status": "deleted"}
