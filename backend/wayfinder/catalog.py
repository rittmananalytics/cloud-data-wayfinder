"""Catalog service: register, profile, search and preview datasets."""

from __future__ import annotations

import re
from typing import Any

from .bq import TableInfo, Warehouse, work_dataset_name
from .config import Settings
from .meta import MetaStore
from . import profiling as prof

FILE_FORMATS = {
    "csv": "CSV",
    "json": "NEWLINE_DELIMITED_JSON",
    "parquet": "PARQUET",
    "orc": "ORC",
    "avro": "AVRO",
    "iceberg": "ICEBERG",
}

SOURCE_TYPES = {
    "TABLE": "table",
    "VIEW": "view",
    "MATERIALIZED_VIEW": "view",
    "SNAPSHOT": "table",
    "EXTERNAL": "external",
}


def _safe_name(text: str) -> str:
    return re.sub(r"[^A-Za-z0-9_]", "_", text)[:900]


def _display_name(table_id: str) -> str:
    return table_id.split(".")[-1].replace("_", " ")


class CatalogError(Exception):
    pass


class Catalog:
    def __init__(self, settings: Settings, store: MetaStore, warehouse: Warehouse) -> None:
        self.settings = settings
        self.store = store
        self.wh = warehouse

    # Sources

    def list_sources(self) -> list[dict[str, str]]:
        out = []
        for project in self.settings.projects:
            for d in self.wh.list_datasets(project):
                if d["id"].split(".")[-1].startswith(self.settings.work_dataset_prefix):
                    continue
                out.append(d)
        return out

    def scan_dataset(self, bq_dataset: str, profile: bool = True) -> list[str]:
        """Register every table and view in a BigQuery dataset (project.dataset)."""
        project, dataset = bq_dataset.split(".", 1)
        ids = []
        for table_id in self.wh.list_tables(project, dataset):
            self.register_table(table_id, profile=profile)
            ids.append(table_id)
        return ids

    def register_table(self, table_id: str, profile: bool = True,
                       name: str | None = None, description: str | None = None,
                       created_by: str = "") -> dict[str, Any]:
        info = self.wh.get_table(table_id)
        existing = self.store.get_dataset(table_id)
        source_type = SOURCE_TYPES.get(info.table_type, "table")
        fields: dict[str, Any] = dict(
            id=table_id,
            name=name or (existing or {}).get("name") or _display_name(table_id),
            description=description if description is not None
            else (existing or {}).get("description") or info.description,
            source_type=source_type,
            location=info.location,
            num_rows=info.num_rows,
            num_attributes=len(info.columns),
            status="registered",
        )
        if info.source_uris:
            fields["source_uri"] = ",".join(info.source_uris)
            fields["file_format"] = info.source_format
        if created_by:
            fields["created_by"] = created_by
        self.store.upsert_dataset(**fields)
        if profile:
            self.profile(table_id, info)
        return self.store.get_dataset(table_id)

    def register_gcs(self, uri: str, file_format: str, name: str, location: str,
                     description: str = "", csv_skip_header: bool = True,
                     profile: bool = True, created_by: str = "") -> dict[str, Any]:
        """Create a BigQuery external table over GCS files and register it.

        For Iceberg, ``uri`` is the table's metadata JSON file and a BigLake
        connection must be configured.
        """
        fmt = FILE_FORMATS.get(file_format.lower())
        if not fmt:
            raise CatalogError(f"Unsupported format: {file_format}")
        if not uri.startswith("gs://"):
            raise CatalogError("URI must start with gs://")
        if fmt == "ICEBERG" and not self.settings.biglake_connection:
            raise CatalogError("Iceberg tables need WAYFINDER_BIGLAKE_CONNECTION to be set")
        work = self._work_dataset(location)
        table_id = f"{work}.ext_{_safe_name(name).lower()}"
        options = [f"format = '{fmt}'", f"uris = ['{uri}']"]
        if fmt == "CSV":
            # Text fields such as transcripts often hold line breaks inside quotes.
            options.append("allow_quoted_newlines = true")
            if csv_skip_header:
                options.append("skip_leading_rows = 1")
        connection = ""
        if self.settings.biglake_connection:
            connection = f" WITH CONNECTION `{self.settings.biglake_connection}`"
        self.wh.query(
            f"CREATE OR REPLACE EXTERNAL TABLE {prof.quote(table_id)}{connection}\n"
            f"OPTIONS ({', '.join(options)})",
            location=location,
        )
        ds = self.register_table(table_id, profile=False, name=name,
                                 description=description, created_by=created_by)
        self.store.update_dataset(table_id, source_type="gcs", source_uri=uri, file_format=fmt)
        if profile:
            self.profile(table_id)
        return self.store.get_dataset(table_id) or ds

    # Profiling

    def _work_dataset(self, location: str) -> str:
        project = self.settings.gcp_project or self.settings.projects[0]
        dataset_id = f"{project}.{work_dataset_name(self.settings.work_dataset_prefix, location)}"
        self.wh.ensure_dataset(dataset_id, location)
        return dataset_id

    def profile(self, table_id: str, info: TableInfo | None = None) -> dict[str, Any]:
        info = info or self.wh.get_table(table_id)
        self.store.update_dataset(table_id, status="profiling", error="")
        try:
            num_rows = info.num_rows
            if num_rows is None:
                rows = self.wh.query(f"SELECT COUNT(*) AS n FROM {prof.quote(table_id)}",
                                     location=info.location)
                num_rows = int(rows[0]["n"])
            work = self._work_dataset(info.location)
            sample_table = f"{work}.sample_{_safe_name(table_id).lower()}"
            sample = prof.sample_sql(table_id, num_rows, self.settings.sample_rows,
                                     native=info.table_type == "TABLE")
            self.wh.query(f"CREATE OR REPLACE TABLE {prof.quote(sample_table)} AS\n{sample}",
                          location=info.location)
            self.profile_sample(table_id, sample_table, info.columns, info.location,
                                num_rows=num_rows)
        except Exception as exc:  # noqa: BLE001 - recorded for the user, then re-raised
            self.store.update_dataset(table_id, status="error", error=str(exc)[:2000])
            raise
        return self.store.get_dataset(table_id)

    def profile_sample(self, dataset_id: str, sample_table: str, columns: list[prof.Column],
                       location: str, num_rows: int | None = None) -> None:
        """Profile an existing sample table and make it the dataset's sample.

        Used after sampling a source, and when Transform commits a script to
        the sample.
        """
        stats = self.wh.query(prof.stats_sql(sample_table, columns), location=location)[0]
        first = prof.summarise(columns, stats)
        ranged = []
        for col, p in zip(columns, first):
            if (col.is_numeric or col.is_date) and p.min is not None and p.max is not None:
                lo, hi = prof.to_number(col, p.min), prof.to_number(col, p.max)
                if lo is not None and hi is not None and hi > lo:
                    ranged.append((col, lo, hi))
        histograms: dict[str, list[tuple[int, int]]] = {}
        hsql = prof.histogram_sql(sample_table, ranged)
        if hsql:
            for r in self.wh.query(hsql, location=location):
                histograms.setdefault(r["attribute"], []).append((int(r["bucket"]), int(r["n"])))
        profiles = prof.summarise(columns, stats, histograms)
        self.store.save_profiles(dataset_id, profiles)
        fields: dict[str, Any] = dict(
            status="ready",
            sample_rows=int(stats.get("_rows") or 0),
            sample_table=sample_table,
            num_attributes=len(profiles),
            has_dates=int(any(p.kind == "date" or p.semantic_type == "date" for p in profiles)),
            has_geo=int(any(p.kind == "geo" or p.semantic_type in ("geo", "place")
                            for p in profiles)),
            profiled_at=prof_now(),
        )
        if num_rows is not None:
            fields["num_rows"] = num_rows
        self.store.update_dataset(dataset_id, **fields)

    # Browsing

    def search(self, q: str = "", source_type: str | None = None, tag: str | None = None,
               has_dates: bool | None = None, has_geo: bool | None = None,
               min_rows: int | None = None, max_rows: int | None = None,
               min_attributes: int | None = None, max_attributes: int | None = None,
               sort: str = "name") -> dict[str, Any]:
        """Filter datasets and return facet counts for the filtered set."""
        terms = [t for t in q.lower().split() if t]

        def matches(d: dict[str, Any]) -> bool:
            if terms:
                text = " ".join([d["name"], d["id"], d.get("description") or "",
                                 " ".join(d["tags"]), " ".join(d["attribute_names"])]).lower()
                if not all(t in text for t in terms):
                    return False
            if source_type and d["source_type"] != source_type:
                return False
            if tag and tag not in d["tags"]:
                return False
            if has_dates is not None and bool(d["has_dates"]) != has_dates:
                return False
            if has_geo is not None and bool(d["has_geo"]) != has_geo:
                return False
            n = d.get("num_rows") or 0
            if min_rows is not None and n < min_rows:
                return False
            if max_rows is not None and n > max_rows:
                return False
            a = d.get("num_attributes") or 0
            if min_attributes is not None and a < min_attributes:
                return False
            if max_attributes is not None and a > max_attributes:
                return False
            return True

        items = [d for d in self.store.list_datasets() if matches(d)]
        sorters = {
            "name": (lambda d: d["name"].lower(), False),
            "updated": (lambda d: d.get("updated_at") or "", True),
            "views": (lambda d: d.get("views") or 0, True),
            "rows": (lambda d: d.get("num_rows") or 0, True),
        }
        key, reverse = sorters.get(sort, sorters["name"])
        items.sort(key=key, reverse=reverse)
        facets: dict[str, dict[str, int]] = {"source_type": {}, "tag": {}, "contains": {}}
        for d in items:
            facets["source_type"][d["source_type"]] = facets["source_type"].get(d["source_type"], 0) + 1
            for t in d["tags"]:
                facets["tag"][t] = facets["tag"].get(t, 0) + 1
            if d["has_dates"]:
                facets["contains"]["dates"] = facets["contains"].get("dates", 0) + 1
            if d["has_geo"]:
                facets["contains"]["locations"] = facets["contains"].get("locations", 0) + 1
        for d in items:
            d.pop("attribute_names", None)
        return {"total": len(items), "items": items, "facets": facets}

    def detail(self, dataset_id: str) -> dict[str, Any]:
        ds = self.store.get_dataset(dataset_id)
        if not ds:
            raise KeyError(dataset_id)
        ds["attributes"] = self.store.get_profiles(dataset_id)
        ds["related"] = self.related(dataset_id)
        ds["projects"] = self.store.projects_for_dataset(dataset_id)
        return ds

    def related(self, dataset_id: str, limit: int = 5) -> list[dict[str, Any]]:
        """Datasets that share attribute names with this one, most shared first."""
        mine = {p["name"].lower() for p in self.store.get_profiles(dataset_id)}
        if not mine:
            return []
        scored = []
        for d in self.store.list_datasets():
            if d["id"] == dataset_id:
                continue
            shared = mine & {n.lower() for n in d["attribute_names"]}
            if shared:
                scored.append({"id": d["id"], "name": d["name"],
                               "shared_attributes": sorted(shared)})
        scored.sort(key=lambda s: -len(s["shared_attributes"]))
        return scored[:limit]

    def preview(self, dataset_id: str, limit: int = 10) -> dict[str, Any]:
        ds = self.store.get_dataset(dataset_id)
        if not ds:
            raise KeyError(dataset_id)
        table = ds.get("sample_table") or dataset_id
        rows = self.wh.query(f"SELECT * FROM {prof.quote(table)} LIMIT {int(limit)}",
                             location=ds.get("location") or None)
        columns = list(rows[0].keys()) if rows else [p["name"] for p in self.store.get_profiles(dataset_id)]
        return {"columns": columns, "rows": rows}


def prof_now() -> str:
    from datetime import datetime, timezone

    return datetime.now(timezone.utc).isoformat(timespec="seconds")
