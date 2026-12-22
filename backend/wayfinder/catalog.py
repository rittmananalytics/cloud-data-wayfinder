"""Catalog service: register, profile, search and preview datasets."""

from __future__ import annotations

import csv
import io
import logging
import re
import time
from concurrent.futures import ThreadPoolExecutor
from typing import Any

from .bq import TableInfo, Warehouse, explain_error, work_dataset_name
from .config import Settings
from .meta import MetaStore
from . import partitions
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


log = logging.getLogger("wayfinder.catalog")
SOURCE_CACHE_SECONDS = 300


class CatalogError(Exception):
    pass


GENERIC_COLUMN = re.compile(r"^[a-z0-9]+_field_\d+$")


def csv_header(head: bytes) -> list[str]:
    """Return the first CSV record in ``head`` as column names, or [] if incomplete."""
    text = head.decode("utf-8-sig", errors="replace")
    rows = csv.reader(io.StringIO(text))
    try:
        first = next(rows)
        next(rows)  # the header must end inside the bytes read
    except (StopIteration, csv.Error):
        return []
    names, seen = [], set()
    for i, raw in enumerate(first):
        name = re.sub(r"[^A-Za-z0-9_]+", "_", raw.strip()).strip("_") or f"column_{i + 1}"
        if name[0].isdigit():
            name = f"_{name}"
        base, n = name[:300], 2
        name = base
        while name.lower() in seen:
            name, n = f"{base}_{n}", n + 1
        seen.add(name.lower())
        names.append(name)
    return names


class Catalog:
    def __init__(self, settings: Settings, store: MetaStore, warehouse: Warehouse) -> None:
        self.settings = settings
        self.store = store
        self.wh = warehouse
        self._cache: dict[str, tuple[float, Any]] = {}
        # Related data sets per pair of data sets, until either is profiled again.
        self._related_cache: dict[tuple[Any, ...], list[dict[str, Any]]] = {}

    # Sources

    def source_projects(self) -> list[str]:
        """Projects shown in the dataset picker."""
        projects = list(self.settings.projects)
        if self.settings.multi_user and not self.settings.source_projects:
            # Every project this user can see in BigQuery.
            projects = self._cached("projects", lambda: getattr(
                self.wh, "list_projects", lambda: projects)())
        return projects

    def _cached(self, key: str, fn: Any) -> Any:
        """Keep picker lists for a few minutes: listing projects is slow."""
        now = time.monotonic()
        hit = self._cache.get(key)
        if hit and now - hit[0] < SOURCE_CACHE_SECONDS:
            return hit[1]
        value = fn()
        self._cache[key] = (now, value)
        return value

    def _project_datasets(self, project: str) -> list[dict[str, str]]:
        found = self._cached(f"datasets:{project}", lambda: self.wh.list_datasets(project))
        return [d for d in found
                if not d["id"].split(".")[-1].startswith(self.settings.work_dataset_prefix)]

    def list_sources(self, project: str | None = None) -> list[dict[str, str]]:
        """Datasets in one project, or in every source project."""
        if project:
            return sorted(self._project_datasets(project), key=lambda d: d["id"])
        projects = self.source_projects()
        out: list[dict[str, str]] = []

        def datasets(p: str) -> list[dict[str, str]]:
            try:
                return self._project_datasets(p)
            except Exception as exc:  # noqa: BLE001 - one unreadable project should not hide the rest
                if len(projects) == 1:
                    raise
                log.info("Skipping project %s in Sources: %s", p, exc)
                return []

        with ThreadPoolExecutor(max_workers=8) as pool:
            for found in pool.map(datasets, projects):
                out.extend(found)
        return sorted(out, key=lambda d: d["id"])

    # Add data picker: one page at a time, so the first page shows at once.

    def source_projects_page(self, page_token: str = "", limit: int = 200) -> dict[str, Any]:
        """Projects for the Add data picker.

        The configured projects come first, marked "source". When the
        administrator has not set Source projects (multi-user), every other
        project the user has a role on follows, a page at a time.
        """
        configured = list(self.settings.projects)
        items: list[dict[str, Any]] = []
        if not page_token:
            items = [{"id": p, "name": "", "source": True} for p in configured]
        pager = getattr(self.wh, "list_projects_page", None)
        if not (self.settings.multi_user and not self.settings.source_projects and pager):
            return {"items": items, "next_page_token": ""}
        try:
            found, token = pager(page_token, limit)
        except Exception as exc:  # noqa: BLE001 - the configured projects still work
            if page_token:
                raise CatalogError(f"Could not list more projects: {exc}") from exc
            log.info("Could not list projects: %s", exc)
            return {"items": items, "next_page_token": "", "error": "Could not list your other projects"}
        names = {p["id"]: p["name"] for p in found}
        for item in items:
            item["name"] = names.get(item["id"], "")
        items += [{**p, "source": False} for p in found if p["id"] not in configured]
        return {"items": items, "next_page_token": token}

    def source_datasets_page(self, project: str, page_token: str = "",
                             limit: int = 100) -> dict[str, Any]:
        pager = getattr(self.wh, "list_datasets_page", None)
        if pager:
            items, token = pager(project, page_token, limit)
        else:
            items, token = self.wh.list_datasets(project), ""
        prefix = self.settings.work_dataset_prefix
        items = [d for d in items if not d["id"].split(".")[-1].startswith(prefix)]
        return {"items": items, "next_page_token": token}

    def source_tables_page(self, bq_dataset: str, page_token: str = "",
                           limit: int = 500) -> dict[str, Any]:
        project, dataset = _split_dataset(bq_dataset)
        pager = getattr(self.wh, "list_tables_page", None)
        if pager:
            items, token = pager(project, dataset, page_token, limit)
        else:
            items, token = [{"id": t, "type": ""} for t in self.wh.list_tables(project, dataset)], ""
        known = {d["id"] for d in self.store.list_datasets()}
        out = [{"id": t["id"], "name": t["id"].split(".")[-1],
                "type": SOURCE_TYPES.get(t["type"], "table") if t["type"] else "",
                "registered": t["id"] in known, "partitioned_by": t.get("partitioned_by", "")} for t in items]
        return {"items": out, "next_page_token": token}

    def source_buckets_page(self, project: str, page_token: str = "",
                            limit: int = 200) -> dict[str, Any]:
        pager = getattr(self.wh, "list_buckets_page", None)
        if not pager:
            raise CatalogError("Browsing Cloud Storage is not available here")
        try:
            items, token = pager(project, page_token, limit)
        except Exception as exc:  # noqa: BLE001 - a refusal is common and expected
            if getattr(exc, "code", None) == 403:
                raise CatalogError(f"Your account cannot list the buckets in {project}. "
                                   "Open a bucket you can read by name instead.") from exc
            raise
        return {"items": items, "next_page_token": token}

    def source_objects_page(self, bucket: str, prefix: str = "", page_token: str = "",
                            limit: int = 500) -> dict[str, Any]:
        pager = getattr(self.wh, "list_objects_page", None)
        if not pager:
            raise CatalogError("Browsing Cloud Storage is not available here")
        if not re.fullmatch(r"[a-z0-9][a-z0-9._-]{1,221}", bucket) or ".." in prefix:
            raise CatalogError(f"Bad bucket name: {bucket}")
        folders, files, token = pager(bucket, prefix, page_token, limit)
        return {"folders": folders, "files": files, "next_page_token": token}

    def register_tables(self, bq_dataset: str, tables: list[str],
                        profile: bool = True, latest_only: bool = False) -> list[str]:
        """Register chosen tables from one dataset. ``latest_only`` applies to those partitioned by time."""
        _split_dataset(bq_dataset)
        ids = []
        for table_id in tables:
            if table_id.rsplit(".", 1)[0] != bq_dataset:
                raise CatalogError(f"{table_id} is not in {bq_dataset}")
            self.register_table(table_id, profile=profile, latest_only=latest_only or None)
            ids.append(table_id)
        return ids

    def scan_dataset(self, bq_dataset: str, profile: bool = True) -> list[str]:
        """Register every table and view in a BigQuery dataset (project.dataset)."""
        project, dataset = _split_dataset(bq_dataset)
        ids = []
        for table_id in self.wh.list_tables(project, dataset):
            self.register_table(table_id, profile=profile)
            ids.append(table_id)
        return ids

    def register_table(self, table_id: str, profile: bool = True,
                       name: str | None = None, description: str | None = None,
                       created_by: str = "", latest_only: bool | None = None) -> dict[str, Any]:
        """``latest_only`` reads only the newest partition, if the table is partitioned by time.
        None keeps the choice already made."""
        info = self.wh.get_table(table_id)
        existing = self.store.get_dataset(table_id)
        source_type = SOURCE_TYPES.get(info.table_type, "table")
        fields: dict[str, Any] = dict(
            id=table_id,
            name=name or (existing or {}).get("name") or _display_name(table_id),
            description=description if description is not None
            else (existing or {}).get("description") or info.description,
            source_type="upload" if self._is_upload_table(table_id) else source_type,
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
        if latest_only is not None:
            fields["latest_only"] = int(latest_only and info.partition is not None)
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
            raise CatalogError("Iceberg tables need a BigLake connection")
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
        create = (f"CREATE OR REPLACE EXTERNAL TABLE {prof.quote(table_id)}@COLUMNS@"
                  f"{connection}\nOPTIONS ({', '.join(options)})")
        self.wh.query(create.replace("@COLUMNS@", ""), location=location)
        if fmt == "CSV" and csv_skip_header:
            self._name_csv_columns(table_id, uri, create, location)
        ds = self.register_table(table_id, profile=False, name=name,
                                 description=description, created_by=created_by)
        self.store.update_dataset(table_id, source_type="gcs", source_uri=uri, file_format=fmt)
        if profile:
            self.profile(table_id)
        return self.store.get_dataset(table_id) or ds

    def remove(self, dataset_id: str) -> None:
        """Remove a data set from the catalog. Source tables and files stay, except
        for uploaded files: their table lives only in Wayfinder's working data set,
        so it is deleted too."""
        ds = self.store.get_dataset(dataset_id)
        if ds and ds.get("source_type") == "upload" and self._is_upload_table(dataset_id):
            from google.api_core.exceptions import NotFound

            try:
                self.wh.query(f"DROP TABLE IF EXISTS {prof.quote(dataset_id)}",
                              location=ds.get("location") or None)
            except NotFound:
                pass
        self.store.delete_dataset(dataset_id)

    def _is_upload_table(self, table_id: str) -> bool:
        """True for an upload_ table in one of Wayfinder's working data sets."""
        parts = table_id.split(".")
        return (len(parts) == 3 and parts[1].startswith(self.settings.work_prefix)
                and parts[2].startswith("upload_"))

    def create_from_upload(self, table: Any, keep: list[int], names: list[str], name: str,
                           table_name: str, location: str, description: str = "",
                           created_by: str = "") -> dict[str, Any]:
        """Load an uploaded file (read by uploads.read_table) into a table in the
        working dataset and register it. Only the columns in ``keep`` are loaded,
        under ``names``."""
        from . import uploads

        if not keep:
            raise CatalogError("Choose at least one column to include.")
        if any(i < 0 or i >= len(table.columns) for i in keep):
            raise CatalogError("Unknown column.")
        safe = uploads.clean_name(table_name).lower()
        if not safe:
            raise CatalogError("Enter a table name with letters or digits.")
        columns = uploads.unique_names(names)
        types = [table.types[i] for i in keep]
        work = self._work_dataset(location)
        table_id = f"{work}.upload_{safe}"[:1024]
        if self.wh.table_exists(table_id) or self.store.get_dataset(table_id):
            raise CatalogError(f"A table named {table_name} already exists. Enter a different table name.")
        rows = [[uploads.convert(r[i], t) for i, t in zip(keep, types)] for r in table.rows]
        self.wh.load_rows(table_id, list(zip(columns, types)), rows, location, description)
        ds = self.register_table(table_id, profile=False, name=name, description=description,
                                 created_by=created_by)
        self.store.update_dataset(table_id, source_type="upload")
        return self.store.get_dataset(table_id) or ds

    def _name_csv_columns(self, table_id: str, uri: str, create: str, location: str) -> None:
        """Use the CSV header for column names when BigQuery could not detect it.

        BigQuery names columns string_field_0, string_field_1 and so on when every
        column is text, because it cannot tell the header row from the data.
        """
        read_head = getattr(self.wh, "read_head", None)
        if read_head is None or "*" in uri:
            return
        columns = self.wh.get_table(table_id).columns
        if not columns or not all(GENERIC_COLUMN.match(c.name) for c in columns):
            return
        try:
            names = csv_header(read_head(uri))
        except Exception:  # noqa: BLE001 - keep BigQuery's names if the file can't be read
            return
        if len(names) != len(columns):
            return
        cols = ", ".join(f"{prof.quote(n)} {c.bq_type}" for n, c in zip(names, columns))
        self.wh.query(create.replace("@COLUMNS@", f" ({cols})"), location=location)

    # Profiling

    def _work_dataset(self, location: str) -> str:
        project = self.settings.gcp_project or self.settings.projects[0]
        dataset_id = f"{project}.{work_dataset_name(self.settings.work_prefix, location)}"
        self.wh.ensure_dataset(dataset_id, location)
        return dataset_id

    def latest_partition(self, table_id: str, part: partitions.Partition, location: str) -> str:
        """The newest partition as SQL, for queries that run now."""
        rows = self.wh.query(partitions.latest_sql(table_id, part), location=location or None)
        return partitions.bound(part, rows[0]["latest"] if rows else None)

    def set_latest_only(self, dataset_id: str, on: bool) -> None:
        """Read only the newest partition, or all of them. The data set must be profiled again after."""
        if on and self.wh.get_table(dataset_id).partition is None:
            raise CatalogError("This table is not partitioned by time, so it has no latest partition")
        self.store.update_dataset(dataset_id, latest_only=int(on), status="profiling")

    def profile(self, table_id: str, info: TableInfo | None = None) -> dict[str, Any]:
        info = info or self.wh.get_table(table_id)
        part = info.partition
        latest = bool(part and (self.store.get_dataset(table_id) or {}).get("latest_only"))
        self.store.update_dataset(table_id, status="profiling", error="")
        try:
            since = self.latest_partition(table_id, part, info.location) if part and latest else ""
            read = partitions.read_sql(table_id, part, since)
            num_rows = None if latest else info.num_rows
            if num_rows is None:
                where = read.partition(" WHERE ")[2]
                rows = self.wh.query(f"SELECT COUNT(*) AS n FROM {prof.quote(table_id)}"
                                     + (f" WHERE {where}" if where else ""), location=info.location)
                num_rows = int(rows[0]["n"])
            work = self._work_dataset(info.location)
            sample_table = f"{work}.sample_{_safe_name(table_id).lower()}"
            sample = prof.sample_sql(table_id, num_rows, self.settings.sample_rows,
                                     native=info.table_type == "TABLE" and not latest, read=read)
            self.wh.query(f"CREATE OR REPLACE TABLE {prof.quote(sample_table)} AS\n{sample}",
                          location=info.location)
            self.profile_sample(table_id, sample_table, partitions.columns_with(info.columns, part),
                                info.location, num_rows=num_rows)
            # Kept with the sample: a sample made before version 2.3 has no load time column.
            self.store.update_dataset(table_id, partitioning=partitions.to_json(part))
        except Exception as exc:  # noqa: BLE001 - recorded for the user, then re-raised
            self.store.update_dataset(table_id, status="error", error=explain_error(str(exc))[:2000])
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
               sort: str = "name", origin: str | None = None) -> dict[str, Any]:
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
            if origin and original_source(d) != origin:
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
        facets: dict[str, dict[str, int]] = {"source_type": {}, "origin": {}, "tag": {}, "contains": {}}
        for d in items:
            facets["source_type"][d["source_type"]] = facets["source_type"].get(d["source_type"], 0) + 1
            stored_in = original_source(d)
            facets["origin"][stored_in] = facets["origin"].get(stored_in, 0) + 1
            for t in d["tags"]:
                facets["tag"][t] = facets["tag"].get(t, 0) + 1
            if d["has_dates"]:
                facets["contains"]["dates"] = facets["contains"].get("dates", 0) + 1
            if d["has_geo"]:
                facets["contains"]["locations"] = facets["contains"].get("locations", 0) + 1
        for d in items:
            d.pop("attribute_names", None)
        return {"total": len(items), "items": items, "facets": facets}

    def suggest(self, q: str, author: str = "", limit: int = 6) -> dict[str, Any]:
        """Typeahead for search: sources and tags, columns, dashboards and data sets matching ``q``."""
        term = q.strip().lower()
        if not term:
            return {"dataset_refinements": [], "project_refinements": [], "projects": [], "datasets": [],
                    "columns": [], "dataset_total": 0}
        datasets = self.store.list_datasets()
        by_id = {d["id"]: d for d in datasets}

        origins: dict[str, int] = {}
        tags: dict[str, int] = {}
        for d in datasets:
            o = original_source(d)
            if term in o.lower():
                origins[o] = origins.get(o, 0) + 1
            for t in d["tags"]:
                if term in t.lower():
                    tags[t] = tags.get(t, 0) + 1
        refinements = ([{"attribute": "origin", "label": "Stored in", "value": v, "count": n}
                        for v, n in sorted(origins.items(), key=lambda x: (-x[1], x[0]))]
                       + [{"attribute": "tag", "label": "Tag", "value": v, "count": n}
                          for v, n in sorted(tags.items(), key=lambda x: (-x[1], x[0]))])

        projects = self.store.list_projects()
        in_projects: dict[str, int] = {}
        for p in projects:
            for ds_id in p["dataset_ids"]:
                in_projects[ds_id] = in_projects.get(ds_id, 0) + 1
        name_hits = [d for d in datasets if term in d["name"].lower()]
        project_refinements = [{"label": "Data sets", "value": d["name"], "dataset_id": d["id"],
                                "count": in_projects[d["id"]]}
                               for d in name_hits if d["id"] in in_projects]

        matched_projects = []
        for p in projects:
            names = [by_id[i]["name"] for i in p["dataset_ids"] if i in by_id]
            hits = [n for n in names if term in n.lower()]
            if term in p["name"].lower() or hits:
                matched_projects.append({"id": p["id"], "name": p["name"], "created_at": p["created_at"],
                                         "author": author, "datasets": hits or names[:3],
                                         "dataset_count": len(names)})

        columns: dict[str, list[dict[str, str]]] = {}
        for d in sorted(datasets, key=lambda d: d["name"].lower()):
            for name in d["attribute_names"]:
                if term in name.lower():
                    columns.setdefault(name, []).append({"id": d["id"], "name": d["name"]})

        found = self.search(q=q)["items"]
        # Name matches first, then matches on description, attributes and tags.
        found.sort(key=lambda d: (term not in d["name"].lower(), d["name"].lower()))
        return {
            "dataset_refinements": refinements[:limit],
            "project_refinements": project_refinements[:limit],
            "projects": matched_projects[:limit],
            # Whole-name matches first, then the names that start with the text.
            "columns": [{"name": n, "datasets": ds} for n, ds in sorted(
                columns.items(), key=lambda x: (x[0].lower() != term, not x[0].lower().startswith(term),
                                                -len(x[1]), x[0].lower()))[:limit]],
            "datasets": [{"id": d["id"], "name": d["name"], "updated_at": d.get("updated_at") or "",
                          "source_type": d["source_type"]} for d in found[:limit]],
            "dataset_total": len(found),
        }

    def detail(self, dataset_id: str) -> dict[str, Any]:
        ds = self.store.get_dataset(dataset_id)
        if not ds:
            raise KeyError(dataset_id)
        ds["attributes"] = self.store.get_profiles(dataset_id)
        part = partitions.of(ds)
        ds["partition"] = {"every": partitions.UNITS[part.unit], "column": part.shown_as,
                           "load_time": not part.field} if part else None
        ds["related"] = self.related(dataset_id)
        ds["projects"] = self.store.projects_for_dataset(dataset_id)
        return ds

    def related(self, dataset_id: str, limit: int = 5) -> list[dict[str, Any]]:
        """Data sets with attributes of the same name whose values overlap.

        A shared name is not enough: "status" or "description" turn up in many tables that
        have nothing to do with each other. A pair counts when it has the same kind of
        values and at least RELATED_MIN_OVERLAP of the smaller set of distinct values
        appears in both samples. Free text, true/false, lists and records are not compared.
        """
        me = self.store.get_dataset(dataset_id)
        if not me:
            return []
        mine = {p["name"].lower(): p for p in self.store.get_profiles(dataset_id)
                if p.get("kind") in RELATED_KINDS}
        if not mine:
            return []
        candidates: list[tuple[dict[str, Any], list[tuple[dict[str, Any], dict[str, Any]]]]] = []
        for d in self.store.list_datasets():
            if d["id"] == dataset_id or not mine.keys() & {n.lower() for n in d["attribute_names"]}:
                continue
            theirs = {p["name"].lower(): p for p in self.store.get_profiles(d["id"])}
            pairs = [(mine[n], theirs[n]) for n in sorted(mine.keys() & theirs.keys())
                     if theirs[n].get("kind") == mine[n].get("kind")]
            if pairs:
                candidates.append((d, pairs))
        results: dict[str, list[dict[str, Any]]] = {}
        to_query: list[tuple[dict[str, Any], dict[str, Any], dict[str, Any]]] = []
        for d, pairs in candidates:
            key = (dataset_id, me.get("updated_at"), d["id"], d.get("updated_at"))
            if key in self._related_cache:
                results[d["id"]] = self._related_cache[key]
                continue
            same_place = (me.get("sample_table") and d.get("sample_table")
                          and (me.get("location") or "").lower() == (d.get("location") or "").lower())
            for a, b in pairs:
                if same_place:
                    to_query.append((d, a, b))
                else:
                    results.setdefault(d["id"], []).extend(_top_value_match(a, b))
        shared: dict[int, int] | None = {}
        if to_query:
            shared = self._shared_values(me, to_query[:RELATED_MAX_PAIRS])
            for i, (d, a, b) in enumerate(to_query[:RELATED_MAX_PAIRS]):
                if shared is None:  # the query failed: fall back to the profiled top values
                    found = _top_value_match(a, b)
                else:
                    found = _match(a, b, shared.get(i, 0))
                results.setdefault(d["id"], []).extend(found)
        out = []
        for d, _ in candidates:
            found = sorted(results.get(d["id"], []), key=lambda m: m["name"])
            key = (dataset_id, me.get("updated_at"), d["id"], d.get("updated_at"))
            if shared is not None and d["id"] not in {x[0]["id"] for x in to_query[RELATED_MAX_PAIRS:]}:
                self._related_cache[key] = found
            if found:
                out.append({"id": d["id"], "name": d["name"],
                            "shared_attributes": [m["name"] for m in found], "matches": found})
        out.sort(key=lambda r: (-len(r["matches"]), -max(m["overlap"] for m in r["matches"])))
        return out[:limit]

    def _shared_values(self, me: dict[str, Any],
                       pairs: list[tuple[dict[str, Any], dict[str, Any], dict[str, Any]]]
                       ) -> dict[int, int] | None:
        """Count the distinct values found in both samples, for each attribute pair, in one query."""
        parts = []
        for i, (d, a, b) in enumerate(pairs):
            va, vb = _value_sql(a), _value_sql(b)
            parts.append(
                f"SELECT {i} AS i, COUNT(*) AS n FROM "
                f"(SELECT DISTINCT {va} AS v FROM {prof.quote(me['sample_table'])} WHERE {va} IS NOT NULL) x "
                f"JOIN (SELECT DISTINCT {vb} AS v FROM {prof.quote(d['sample_table'])} WHERE {vb} IS NOT NULL) y "
                f"ON x.v = y.v")
        try:
            rows = self.wh.query("\nUNION ALL\n".join(parts), location=me.get("location") or None)
        except Exception as exc:  # noqa: BLE001 - related data sets are a hint, never an error
            log.warning("Related data sets: %s", exc)
            return None
        return {int(r["i"]): int(r["n"] or 0) for r in rows}

    def preview(self, dataset_id: str, limit: int = 10) -> dict[str, Any]:
        ds = self.store.get_dataset(dataset_id)
        if not ds:
            raise KeyError(dataset_id)
        table = ds.get("sample_table") or dataset_id
        rows = self.wh.query(f"SELECT * FROM {prof.quote(table)} LIMIT {int(limit)}",
                             location=ds.get("location") or None)
        columns = list(rows[0].keys()) if rows else [p["name"] for p in self.store.get_profiles(dataset_id)]
        return {"columns": columns, "rows": rows}


# Related data sets: which attributes are compared, and how much their values must overlap.
RELATED_KINDS = {"string", "number", "date"}
RELATED_MIN_OVERLAP = 0.5
RELATED_MIN_SHARED = 3
RELATED_MAX_PAIRS = 40


def _value_sql(p: dict[str, Any]) -> str:
    """An attribute's values in a form two tables can compare."""
    c = prof.quote(p["name"])
    if p.get("kind") == "number":
        return f"CAST(CAST({c} AS FLOAT64) AS STRING)"
    if p.get("kind") == "date":
        return f"CAST(CAST({c} AS DATE) AS STRING)"
    return f"LOWER(TRIM(CAST({c} AS STRING)))"


def _match(a: dict[str, Any], b: dict[str, Any], shared: int) -> list[dict[str, Any]]:
    distinct = [x for x in (a.get("distinct"), b.get("distinct")) if x]
    smaller = min(distinct) if distinct else 0
    if shared < RELATED_MIN_SHARED or not smaller:
        return []
    overlap = min(1.0, shared / smaller)
    if overlap < RELATED_MIN_OVERLAP:
        return []
    return [{"name": a["name"], "overlap": round(overlap, 2), "shared_values": shared}]


def _norm(p: dict[str, Any], v: Any) -> str:
    if p.get("kind") == "number":
        try:
            return repr(float(v))
        except (TypeError, ValueError):
            return str(v)
    if p.get("kind") == "date":
        return str(v)[:10]
    return str(v).strip().lower()


def _top_value_match(a: dict[str, Any], b: dict[str, Any]) -> list[dict[str, Any]]:
    """Compare the profiled most common values, when the samples cannot be queried together."""
    va = {_norm(a, t["value"]) for t in a.get("top_values") or [] if t.get("value") is not None}
    vb = {_norm(b, t["value"]) for t in b.get("top_values") or [] if t.get("value") is not None}
    shared = len(va & vb)
    if shared < RELATED_MIN_SHARED or not va or not vb:
        return []
    overlap = shared / min(len(va), len(vb))
    if overlap < RELATED_MIN_OVERLAP:
        return []
    return [{"name": a["name"], "overlap": round(overlap, 2), "shared_values": shared}]


def prof_now() -> str:
    from datetime import datetime, timezone

    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def original_source(d: dict[str, Any]) -> str:
    """Where a data set came from: its BigQuery data set, Cloud Storage bucket, or a file upload."""
    if d.get("source_type") == "upload":
        return "File upload"
    uri = (d.get("source_uri") or "").split(",")[0]
    if uri.startswith("gs://"):
        return "gs://" + uri[len("gs://"):].split("/", 1)[0]
    return d["id"].rsplit(".", 1)[0]


def _split_dataset(bq_dataset: str) -> tuple[str, str]:
    parts = bq_dataset.split(".")
    if len(parts) != 2 or not all(parts):
        raise CatalogError(f"Expected project.dataset, got {bq_dataset}")
    return parts[0], parts[1]
