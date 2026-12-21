"""Runtime settings, read from environment variables."""

from __future__ import annotations

import os
import re
from dataclasses import dataclass, field


def _list(value: str | None) -> list[str]:
    return [v.strip() for v in (value or "").split(",") if v.strip()]


def _switch(value: str | None) -> str:
    """An on/off setting as "on" or "off"."""
    return "on" if (value or "").strip().lower() in ("on", "1", "true", "yes") else "off"


# A site address: scheme and host, with an optional port. "*." covers every subdomain.
ORIGIN = re.compile(r"^https?://(\*\.)?[a-z0-9]([a-z0-9.-]*[a-z0-9])?(:\d{1,5})?$")


def clean_origins(value: str) -> list[str]:
    """Site addresses from a comma-separated list. Raises ValueError for one that is not valid."""
    out = []
    for item in _list(value):
        origin = item.lower().rstrip("/")
        if not ORIGIN.match(origin):
            raise ValueError(f"{item} is not a site address. Use the form https://app.example.com")
        if origin not in out:
            out.append(origin)
    return out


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
    # Where Wayfinder keeps its metadata: a SQLite file, or a Postgres URL
    # (postgresql://user:password@host/db, or ...@/db?host=/cloudsql/<instance> on Cloud Run).
    meta_db: str = field(
        default_factory=lambda: os.getenv("WAYFINDER_DATABASE_URL")
        or os.getenv("WAYFINDER_META_DB", "wayfinder.db")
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
    # Scheduled refresh of Transform output. The server checks schedules every minute
    # while it runs. On Cloud Run, where a server can stop between requests, a Cloud
    # Scheduler job also calls /api/schedules/tick with an OIDC token for this service account.
    scheduler_service_account: str = field(
        default_factory=lambda: os.getenv("WAYFINDER_SCHEDULER_SERVICE_ACCOUNT", "")
    )
    # Region for the Cloud Scheduler jobs. Defaults to the Dataform region.
    scheduler_region: str = field(default_factory=lambda: os.getenv("WAYFINDER_SCHEDULER_REGION", ""))
    schedule_loop: bool = field(
        default_factory=lambda: os.getenv("WAYFINDER_SCHEDULE_LOOP", "true").lower() not in ("0", "false", "no")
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

    # Sign-in: "none" (one local user, the default) or "google" (each user signs in
    # with Google and Wayfinder reads data with that user's own access).
    auth: str = field(default_factory=lambda: os.getenv("WAYFINDER_AUTH", "none"))
    google_client_id: str = field(default_factory=lambda: os.getenv("WAYFINDER_GOOGLE_CLIENT_ID", ""))
    google_client_secret: str = field(
        default_factory=lambda: os.getenv("WAYFINDER_GOOGLE_CLIENT_SECRET", ""))
    # Encrypts stored Google refresh tokens. Any long random string; keep it secret.
    secret_key: str = field(default_factory=lambda: os.getenv("WAYFINDER_SECRET_KEY", ""))
    # Address users reach Wayfinder at, e.g. https://wayfinder-abc-nw.a.run.app.
    # The Google sign-in redirect is <public_url>/api/auth/callback.
    public_url: str = field(default_factory=lambda: os.getenv("WAYFINDER_PUBLIC_URL", ""))
    # Email addresses that are always administrators. If empty, the first user
    # to sign in becomes the administrator.
    admin_emails: list[str] = field(
        default_factory=lambda: [e.lower() for e in _list(os.getenv("WAYFINDER_ADMIN_EMAILS"))])
    # Email domains allowed to sign in, e.g. example.com. Empty allows any Google account.
    allowed_domains: list[str] = field(
        default_factory=lambda: [d.lower() for d in _list(os.getenv("WAYFINDER_ALLOWED_DOMAINS"))])
    # Built front end to serve from the backend (the Cloud Run container sets this).
    static_dir: str = field(default_factory=lambda: os.getenv("WAYFINDER_STATIC_DIR", ""))
    # Optional language-model features: "" (off, the default), "anthropic" (Claude API,
    # needs ANTHROPIC_API_KEY) or "vertex" (Claude on Vertex AI in gcp_project).
    llm_provider: str = field(default_factory=lambda: os.getenv("WAYFINDER_LLM_PROVIDER", "").strip().lower())
    llm_model: str = field(default_factory=lambda: os.getenv("WAYFINDER_LLM_MODEL", "claude-opus-5-5"))
    llm_vertex_region: str = field(default_factory=lambda: os.getenv("WAYFINDER_LLM_VERTEX_REGION", "global"))
    # Optional: let dashboards be shown inside other applications. Off by default.
    embedding: str = field(default_factory=lambda: _switch(os.getenv("WAYFINDER_EMBEDDING")))
    # Sites that may show an embedded dashboard, e.g. https://intranet.example.com.
    embed_origins: list[str] = field(default_factory=lambda: _list(os.getenv("WAYFINDER_EMBED_ORIGINS")))
    # Optional MCP server at /mcp, so AI assistants can use Wayfinder for a signed-in
    # user. Off by default.
    mcp: str = field(default_factory=lambda: _switch(os.getenv("WAYFINDER_MCP")))
    # Added to working and output dataset names so each user has their own, e.g. "_u3".
    user_suffix: str = ""

    @property
    def multi_user(self) -> bool:
        return self.auth == "google"

    @property
    def work_prefix(self) -> str:
        return self.work_dataset_prefix + self.user_suffix

    @property
    def output_prefix(self) -> str:
        return self.output_dataset_prefix + self.user_suffix

    @property
    def projects(self) -> list[str]:
        return self.source_projects or ([self.gcp_project] if self.gcp_project else [])


def get_settings() -> Settings:
    return Settings()


# Settings an administrator can change on the Admin page. Values set there
# replace the environment variables.
ADMIN_SETTINGS: dict[str, str] = {
    "gcp_project": "GCP project that runs and pays for queries",
    "source_projects": "Projects listed first in Add data (comma-separated). Empty lists every project the user can see",
    "work_dataset_prefix": "Prefix for working datasets (samples and file tables)",
    "output_dataset_prefix": "Prefix for the datasets that hold published data sets",
    "sample_rows": "Rows sampled from each source table",
    "biglake_connection": "BigLake connection for Iceberg files (project.location.connection)",
    "dataform_region": "Dataform region",
    "dataform_repository": "Dataform repository",
    "dataform_service_account": "Service account Dataform runs as",
    "llm_provider": "Language model for Ask and suggested steps: empty (off), anthropic or vertex",
    "llm_model": "Language model id",
    "embedding": "Embedding of dashboards in other applications: on or off",
    "embed_origins": "Sites that may show an embedded dashboard (comma-separated)",
    "mcp": "MCP server for AI assistants: on or off",
    "allowed_domains": "Email domains allowed to sign in (comma-separated). Empty allows any Google account",
}
LIST_SETTINGS = {"source_projects", "allowed_domains", "embed_origins"}
SWITCHES = {"embedding", "mcp"}
# Settings where an empty value means something, so it is kept and not treated as "use the default".
EMPTY_ALLOWED = {"source_projects", "allowed_domains", "biglake_connection", "llm_provider", "embed_origins"}


def apply_overrides(settings: Settings, values: dict[str, str]) -> Settings:
    """Settings with the administrator's saved values applied."""
    import dataclasses

    changes: dict[str, object] = {}
    for key, value in values.items():
        if key not in ADMIN_SETTINGS:
            continue
        if key in LIST_SETTINGS:
            items = _list(value)
            changes[key] = [i.lower() for i in items] if key == "allowed_domains" else items
        elif key == "sample_rows":
            try:
                changes[key] = max(1, int(value))
            except ValueError:
                continue
        elif key in SWITCHES:
            changes[key] = _switch(value)
        elif key == "llm_provider":
            changes[key] = value.strip().lower()
        else:
            changes[key] = value.strip()
    return dataclasses.replace(settings, **changes)
