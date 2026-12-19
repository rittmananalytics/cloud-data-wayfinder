"""Runtime settings, read from environment variables."""

from __future__ import annotations

import os
from dataclasses import dataclass, field


def _list(value: str | None) -> list[str]:
    return [v.strip() for v in (value or "").split(",") if v.strip()]


@dataclass(frozen=True)
class Settings:
    # Project that runs (and pays for) queries.
    gcp_project: str = field(default_factory=lambda: os.getenv("WAYFINDER_GCP_PROJECT", ""))
    # Projects whose datasets can be scanned into the catalog. Defaults to gcp_project.
    source_projects: list[str] = field(
        default_factory=lambda: _list(os.getenv("WAYFINDER_SOURCE_PROJECTS"))
    )
    # Prefix for the working datasets that hold samples and external tables.
    # One working dataset is created per BigQuery location, e.g. wayfinder_work_eu.
    work_dataset_prefix: str = field(
        default_factory=lambda: os.getenv("WAYFINDER_WORK_DATASET_PREFIX", "wayfinder_work")
    )
    # Number of rows sampled from each source table.
    sample_rows: int = field(
        default_factory=lambda: int(os.getenv("WAYFINDER_SAMPLE_ROWS", "1000000"))
    )
    # SQLite file holding catalog metadata.
    meta_db: str = field(
        default_factory=lambda: os.getenv("WAYFINDER_META_DB", "wayfinder.db")
    )
    # Optional BigQuery connection used for BigLake tables (for example Iceberg),
    # in the form project.location.connection_id.
    biglake_connection: str = field(
        default_factory=lambda: os.getenv("WAYFINDER_BIGLAKE_CONNECTION", "")
    )

    # Transform: Dataform repository that runs "Create data set".
    # Region of the Dataform repository (BigQuery location is set per run).
    dataform_region: str = field(
        default_factory=lambda: os.getenv("WAYFINDER_DATAFORM_REGION", "europe-west2")
    )
    # Repository id. Created on first use if it does not exist.
    dataform_repository: str = field(
        default_factory=lambda: os.getenv("WAYFINDER_DATAFORM_REPOSITORY", "wayfinder")
    )
    # Service account that Dataform runs as. Required by Dataform's strict act-as mode.
    # The person running Wayfinder needs Service Account User on it.
    dataform_service_account: str = field(
        default_factory=lambda: os.getenv("WAYFINDER_DATAFORM_SERVICE_ACCOUNT", "")
    )
    # Prefix for the datasets that hold Transform output, one per location,
    # e.g. wayfinder_out_europe_west2.
    output_dataset_prefix: str = field(
        default_factory=lambda: os.getenv("WAYFINDER_OUTPUT_DATASET_PREFIX", "wayfinder_out")
    )

    # Warehouse: "bigquery" (default) or "local" (DuckDB, for tests and trying Wayfinder out).
    warehouse: str = field(default_factory=lambda: os.getenv("WAYFINDER_WAREHOUSE", "bigquery"))
    # Local mode: DuckDB file, folder standing in for GCS (gs://bucket/x is <dir>/bucket/x),
    # and an optional BigQuery SQL script run at start-up to load data.
    local_db: str = field(default_factory=lambda: os.getenv("WAYFINDER_LOCAL_DB", ":memory:"))
    local_gcs_dir: str = field(default_factory=lambda: os.getenv("WAYFINDER_LOCAL_GCS_DIR", ""))
    local_seed: str = field(default_factory=lambda: os.getenv("WAYFINDER_LOCAL_SEED", ""))

    @property
    def projects(self) -> list[str]:
        return self.source_projects or ([self.gcp_project] if self.gcp_project else [])


def get_settings() -> Settings:
    return Settings()
