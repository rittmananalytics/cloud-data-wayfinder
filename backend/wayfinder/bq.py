"""Thin wrapper over the BigQuery client.

Kept small so tests can replace it with a fake.
"""

from __future__ import annotations

import logging
import re
from dataclasses import dataclass
from typing import Any, Protocol

from . import partitions
from .profiling import Column

log = logging.getLogger("wayfinder.bq")


@dataclass
class TableInfo:
    id: str                 # project.dataset.table
    table_type: str         # TABLE, VIEW, EXTERNAL, MATERIALIZED_VIEW, SNAPSHOT
    location: str
    num_rows: int | None
    description: str
    columns: list[Column]
    source_uris: list[str]
    source_format: str
    partition: partitions.Partition | None = None  # tables partitioned by time


class Warehouse(Protocol):
    def list_datasets(self, project: str) -> list[dict[str, str]]: ...
    def list_tables(self, project: str, dataset: str) -> list[str]: ...
    def get_table(self, table_id: str) -> TableInfo: ...
    def query(self, sql: str, location: str | None = None) -> list[dict[str, Any]]: ...
    def ensure_dataset(self, dataset_id: str, location: str) -> None: ...


def work_dataset_name(prefix: str, location: str) -> str:
    """Working dataset name for a location, e.g. wayfinder_work_europe_west2."""
    return f"{prefix}_{re.sub(r'[^a-z0-9]', '_', location.lower())}"


def _columns(schema: Any) -> list[Column]:
    return [Column(f.name, f.field_type, f.mode or "NULLABLE") for f in schema]


APP_SCOPES = [
    "https://www.googleapis.com/auth/cloud-platform",
    # External tables over Google Sheets and Drive files need a Drive scope.
    "https://www.googleapis.com/auth/drive.readonly",
]


def app_credentials() -> Any:
    """The application's own credentials (service account or local ADC), with Drive read access
    so external tables over Google Sheets work. User ADC from gcloud keeps the scopes it was
    created with."""
    import google.auth

    try:
        return google.auth.default(scopes=APP_SCOPES)[0]
    except Exception:  # noqa: BLE001 - no credentials: let the client report it
        return None


def explain_error(message: str) -> str:
    """Add advice to BigQuery errors people can fix themselves."""
    if "Drive credentials" in message or ("Drive" in message and "Permission denied" in message):
        return ("This table reads a Google Sheet or Drive file. Sign out of Wayfinder and sign in again, "
                "allowing Google Drive access, and check that the sheet is shared with you "
                "(or, without Google sign-in, with the account Wayfinder runs as). "
                f"BigQuery said: {message}")
    return message


class BigQueryWarehouse:
    """BigQuery access for one user.

    With ``credentials`` (a signed-in user's Google credentials) every query and
    lookup runs with that user's own permissions. ``owner_email`` and ``system``
    (a client using Wayfinder's own service account) let Wayfinder create the
    user's working datasets and give the user, plus ``writers``, write access.
    """

    def __init__(self, project: str, credentials: Any = None, owner_email: str = "",
                 system: Any = None, writers: tuple[str, ...] = (),
                 labels: dict[str, str] | None = None) -> None:
        from google.cloud import bigquery

        self._bq = bigquery
        self.credentials = credentials
        # Labels on every query job, so BigQuery billing can be split by user.
        config = bigquery.QueryJobConfig(labels={"app": "wayfinder", **(labels or {})})
        self.client = bigquery.Client(project=project or None, credentials=credentials or app_credentials(),
                                      default_query_job_config=config)
        self.owner_email = owner_email
        self.system = system
        self.writers = tuple(w for w in writers if w)

    def list_projects(self) -> list[str]:
        return sorted(p.project_id for p in self.client.list_projects())

    def list_projects_page(self, page_token: str = "", limit: int = 200) -> tuple[list[dict[str, str]], str]:
        """One page of the projects this account has a role on, with their display names."""
        it = self.client.list_projects(max_results=limit, page_token=page_token or None)
        page = next(it.pages, None)
        items = [{"id": p.project_id, "name": p.friendly_name or ""} for p in (page or [])]
        return items, it.next_page_token or ""

    def list_datasets(self, project: str) -> list[dict[str, str]]:
        out: list[dict[str, str]] = []
        token = ""
        while True:
            items, token = self.list_datasets_page(project, token, 1000)
            out.extend(items)
            if not token:
                return out

    def list_datasets_page(self, project: str, page_token: str = "",
                           limit: int = 100) -> tuple[list[dict[str, str]], str]:
        """One page of datasets. The list call returns each dataset's location,
        so there is no lookup per dataset."""
        it = self.client.list_datasets(project, max_results=limit, page_token=page_token or None)
        page = next(it.pages, None)
        items = [{"id": f"{project}.{d.dataset_id}", "location": d._properties.get("location", "")}
                 for d in (page or [])]
        return items, it.next_page_token or ""

    def list_tables(self, project: str, dataset: str) -> list[str]:
        return [f"{project}.{dataset}.{t.table_id}"
                for t in self.client.list_tables(f"{project}.{dataset}")]

    def list_tables_page(self, project: str, dataset: str, page_token: str = "",
                         limit: int = 500) -> tuple[list[dict[str, str]], str]:
        it = self.client.list_tables(f"{project}.{dataset}", max_results=limit,
                                     page_token=page_token or None)
        page = next(it.pages, None)
        items = [{"id": f"{project}.{dataset}.{t.table_id}", "type": t.table_type or "TABLE",
                  "partitioned_by": partitions.UNITS.get((t.partitioning_type or "").upper(), "")}
                 for t in (page or [])]
        return items, it.next_page_token or ""

    def _gcs(self, path: str, params: dict[str, Any]) -> dict[str, Any]:
        """GET from the Cloud Storage JSON API with this user's credentials."""
        from google.api_core import exceptions
        from google.auth.transport.requests import AuthorizedSession

        session = AuthorizedSession(self.client._credentials)
        r = session.get(f"https://storage.googleapis.com/storage/v1/{path}",
                        params={k: v for k, v in params.items() if v}, timeout=60)
        if r.status_code >= 400:
            raise exceptions.from_http_response(r)
        return r.json()

    def list_buckets_page(self, project: str, page_token: str = "",
                          limit: int = 200) -> tuple[list[dict[str, str]], str]:
        data = self._gcs("b", {"project": project, "maxResults": limit, "pageToken": page_token,
                               "fields": "items(name,location),nextPageToken"})
        items = [{"name": b["name"], "location": b.get("location", "")}
                 for b in data.get("items", [])]
        return items, data.get("nextPageToken", "")

    def list_objects_page(self, bucket: str, prefix: str = "", page_token: str = "",
                          limit: int = 500) -> tuple[list[str], list[dict[str, Any]], str]:
        """Folders and files directly under ``prefix``."""
        from urllib.parse import quote

        data = self._gcs(f"b/{quote(bucket, safe='')}/o", {
            "prefix": prefix, "delimiter": "/", "maxResults": limit, "pageToken": page_token,
            "fields": "prefixes,items(name,size,updated),nextPageToken"})
        files = [{"name": o["name"], "size": int(o.get("size", 0)), "updated": o.get("updated", "")}
                 for o in data.get("items", []) if not o["name"].endswith("/")]
        return data.get("prefixes", []), files, data.get("nextPageToken", "")

    def get_table(self, table_id: str) -> TableInfo:
        t = self.client.get_table(table_id)
        ext = t.external_data_configuration
        columns = _columns(t.schema)
        time = t.time_partitioning if t.table_type == "TABLE" else None
        return TableInfo(
            id=table_id,
            table_type=t.table_type or "TABLE",
            location=t.location or "",
            num_rows=t.num_rows if t.table_type == "TABLE" else None,
            description=t.description or "",
            columns=columns,
            source_uris=list(ext.source_uris) if ext else [],
            source_format=(ext.source_format or "") if ext else "",
            partition=partitions.find(time.field or "", time.type_, columns) if time else None,
        )

    def query(self, sql: str, location: str | None = None) -> list[dict[str, Any]]:
        job = self.client.query(sql, location=location or None)
        return [dict(row.items()) for row in job.result()]

    def validate(self, sql: str, location: str | None = None) -> None:
        """Dry-run a query: raises the BigQuery error if the SQL is invalid. Costs nothing."""
        config = self._bq.QueryJobConfig(dry_run=True, use_query_cache=False)
        self.client.query(sql, job_config=config, location=location or None)

    def result_schema(self, sql: str, location: str | None = None) -> list[Any]:
        """The result columns of a query, with nested fields, from a dry run. Costs nothing."""
        config = self._bq.QueryJobConfig(dry_run=True, use_query_cache=False)
        return list(self.client.query(sql, job_config=config, location=location or None).schema or [])

    def read_head(self, uri: str, nbytes: int = 65536) -> bytes:
        """Read the first bytes of a GCS object with the application's credentials."""
        import google.auth
        from google.auth.transport.requests import AuthorizedSession
        from urllib.parse import quote as urlquote

        bucket, _, name = uri[len("gs://"):].partition("/")
        creds = self.credentials or google.auth.default(
            scopes=["https://www.googleapis.com/auth/devstorage.read_only"])[0]
        url = (f"https://storage.googleapis.com/storage/v1/b/{urlquote(bucket, safe='')}"
               f"/o/{urlquote(name, safe='')}?alt=media")
        resp = AuthorizedSession(creds).get(url, headers={"Range": f"bytes=0-{nbytes - 1}"},
                                            timeout=30)
        resp.raise_for_status()
        return resp.content[:nbytes]

    def can_read_uri(self, uri: str) -> None:
        """Raise if these credentials cannot read the GCS object (or, with a
        wildcard, list the objects) at ``uri``. Reads metadata only."""
        import google.auth
        from google.auth.transport.requests import AuthorizedSession
        from urllib.parse import quote as urlquote

        bucket, _, name = uri[len("gs://"):].partition("/")
        creds = self.credentials or google.auth.default(
            scopes=["https://www.googleapis.com/auth/devstorage.read_only"])[0]
        base = f"https://storage.googleapis.com/storage/v1/b/{urlquote(bucket, safe='')}/o"
        if "*" in name:
            url = f"{base}?maxResults=1&prefix={urlquote(name.split('*')[0], safe='')}"
        else:
            url = f"{base}/{urlquote(name, safe='')}"
        AuthorizedSession(creds).get(url, timeout=30).raise_for_status()

    def table_exists(self, table_id: str) -> bool:
        from google.api_core.exceptions import NotFound

        try:
            self.client.get_table(table_id)
            return True
        except NotFound:
            return False

    def load_rows(self, table_id: str, columns: list[tuple[str, str]], rows: list[list[Any]],
                  location: str, description: str = "") -> None:
        """Create ``table_id`` from rows of JSON values. Fails if the table exists."""
        bq = self._bq
        config = bq.LoadJobConfig(
            schema=[bq.SchemaField(n, t, mode="NULLABLE") for n, t in columns],
            write_disposition=bq.WriteDisposition.WRITE_EMPTY,
            create_disposition=bq.CreateDisposition.CREATE_IF_NEEDED,
        )
        names = [n for n, _ in columns]
        records = [dict(zip(names, r)) for r in rows]
        self.client.load_table_from_json(records, table_id, job_config=config,
                                         location=location or None).result()
        if description:
            t = self.client.get_table(table_id)
            t.description = description
            self.client.update_table(t, ["description"])

    def ensure_dataset(self, dataset_id: str, location: str) -> None:
        from google.api_core.exceptions import NotFound

        if self.owner_email and self.system is not None:
            self._ensure_user_dataset(dataset_id, location)
            return

        # Check first: an account with access to an existing dataset may not be
        # allowed to create datasets, and create_dataset asks for that permission.
        try:
            self.client.get_dataset(dataset_id)
            return
        except NotFound:
            pass
        ds = self._bq.Dataset(dataset_id)
        ds.location = location
        ds.description = "Wayfinder working dataset: samples and external tables."
        self.client.create_dataset(ds, exists_ok=True)

    def _ensure_user_dataset(self, dataset_id: str, location: str) -> None:
        """Create a user's own dataset with Wayfinder's service account and make
        sure the user (and Dataform) can write to it."""
        from google.api_core.exceptions import NotFound

        try:
            ds = self.system.get_dataset(dataset_id)
        except NotFound:
            ds = self._bq.Dataset(dataset_id)
            ds.location = location
            ds.description = f"Wayfinder dataset for {self.owner_email}."
            ds.labels = {"wayfinder": "user"}
            ds = self.system.create_dataset(ds, exists_ok=True)
        entries = list(ds.access_entries)
        have = {(e.role, e.entity_id) for e in entries}
        missing = [m for m in (self.owner_email, *self.writers) if ("WRITER", m) not in have]
        if missing:
            from google.api_core.exceptions import Forbidden

            entries += [self._bq.AccessEntry("WRITER", "userByEmail", m) for m in missing]
            ds.access_entries = entries
            try:
                self.system.update_dataset(ds, ["access_entries"])
            except Forbidden as exc:
                # A dataset made before this install (not owned by Wayfinder's service
                # account). Carry on: the user may already have access to it.
                log.warning("Could not grant %s write access to %s: %s", missing, dataset_id, exc)
