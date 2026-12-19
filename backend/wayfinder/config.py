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

    @property
    def projects(self) -> list[str]:
        return self.source_projects or ([self.gcp_project] if self.gcp_project else [])


def get_settings() -> Settings:
    return Settings()
