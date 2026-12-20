"""Local warehouse: runs Wayfinder on DuckDB instead of BigQuery.

Used for the end-to-end test suite's fast mode and for trying Wayfinder
without a Google Cloud project. BigQuery SQL is translated to DuckDB with
sqlglot, plus a few macros for functions DuckDB lacks. Coverage is good
enough for Wayfinder's own SQL and common Transform expressions; it is not
a full BigQuery emulator.

GCS files are read from a local folder: gs://bucket/path maps to
<gcs_dir>/bucket/path.
"""

from __future__ import annotations

import datetime as dt
import re
import threading
import uuid
from pathlib import Path
from typing import Any

from .bq import TableInfo
from .dataform import RunStatus
from .profiling import Column

MACROS = [
    # BigQuery RANGE_BUCKET: number of boundaries <= x.
    "CREATE OR REPLACE MACRO range_bucket(x, arr) AS len(list_filter(arr, lambda b: b <= x))",
    # BigQuery APPROX_TOP_COUNT: list of {value, count}, most frequent first.
    "CREATE OR REPLACE MACRO wf_top_count(x, k) AS list_transform(list_slice(list_reverse_sort("
    "list_transform(map_entries(histogram(x)), lambda e: {'count': e.value, 'value': e.key})), 1, k), "
    "lambda e: {'value': e.value, 'count': e.count})",
    "CREATE OR REPLACE MACRO wf_parse_date(fmt, s) AS CAST(try_strptime(s, fmt) AS DATE)",
    "CREATE OR REPLACE MACRO wf_geog(s) AS NULL",
    "CREATE OR REPLACE MACRO farm_fingerprint(s) AS hash(s)",
    "CREATE OR REPLACE MACRO to_json_string(s) AS CAST(to_json(s) AS VARCHAR)",
    "CREATE OR REPLACE MACRO initcap(s) AS array_to_string(list_transform(string_split(lower(s), ' '), "
    "lambda w: upper(w[1]) || w[2:]), ' ')",
]

DUCK_TYPES = {
    "VARCHAR": "STRING", "BIGINT": "INT64", "INTEGER": "INT64", "HUGEINT": "INT64",
    "SMALLINT": "INT64", "TINYINT": "INT64", "UBIGINT": "INT64", "UINTEGER": "INT64",
    "DOUBLE": "FLOAT64", "FLOAT": "FLOAT64", "BOOLEAN": "BOOL", "DATE": "DATE",
    "TIMESTAMP WITH TIME ZONE": "TIMESTAMP", "TIMESTAMP": "DATETIME", "TIME": "TIME",
    "BLOB": "BYTES", "JSON": "JSON",
}

BQ_TO_DUCK = {"STRING": "VARCHAR", "INT64": "BIGINT", "FLOAT64": "DOUBLE", "BOOL": "BOOLEAN",
              "DATE": "DATE", "TIMESTAMP": "TIMESTAMPTZ", "DATETIME": "TIMESTAMP",
              "NUMERIC": "DECIMAL(38, 9)", "TIME": "TIME", "BYTES": "BLOB"}


class LocalSQLError(Exception):
    pass


def _bq_type(duck_type: str) -> tuple[str, str]:
    t = duck_type.upper()
    if t.endswith("[]"):
        return _bq_type(t[:-2])[0], "REPEATED"
    if t.startswith("DECIMAL"):
        return "NUMERIC", "NULLABLE"
    if t.startswith("STRUCT"):
        return "STRUCT", "NULLABLE"
    return DUCK_TYPES.get(t, "STRING"), "NULLABLE"


def table_name(table_id: str) -> str:
    """DuckDB identifier for a BigQuery table id (one quoted name with dots)."""
    return '"' + table_id.replace('"', '""') + '"'


def translate(sql: str) -> str:
    """Translate one BigQuery statement to DuckDB."""
    import sqlglot
    from sqlglot import exp

    # Functions that sqlglot cannot map are renamed to macros first.
    sql = re.sub(r"\bSAFE\.PARSE_DATE\(", "WF_PARSE_DATE(", sql, flags=re.I)
    sql = re.sub(r"\bSAFE\.ST_GEOGFROMTEXT\(", "WF_GEOG(", sql, flags=re.I)
    sql = re.sub(r"\bAPPROX_TOP_COUNT\(", "WF_TOP_COUNT(", sql, flags=re.I)
    tree = sqlglot.parse_one(sql, read="bigquery")

    def fix(node: exp.Expression) -> exp.Expression:
        if isinstance(node, exp.Table) and node.args.get("db"):
            parts = [p.name for p in (node.args.get("catalog"), node.args.get("db"), node.this) if p]
            new = exp.Table(this=exp.to_identifier(".".join(parts), quoted=True))
            if node.alias:
                new.set("alias", node.args.get("alias"))
            for key in ("sample", "joins", "laterals", "pivots"):
                if node.args.get(key):
                    new.set(key, node.args[key])
            return new
        if isinstance(node, exp.DateAdd | exp.DateSub):
            this = node.this
            if isinstance(this, exp.Cast) and this.to.this == exp.DataType.Type.DATE:
                return exp.Cast(this=node.copy(), to=exp.DataType.build("DATE"))
        return node

    tree = tree.transform(fix)
    return tree.sql(dialect="duckdb")


class LocalWarehouse:
    """Warehouse protocol on DuckDB. Thread-safe through one lock."""

    def __init__(self, project: str, db_path: str = ":memory:", gcs_dir: str = "",
                 location: str = "EU") -> None:
        import duckdb

        self.project = project or "local"
        self.location = location
        self.gcs_dir = Path(gcs_dir) if gcs_dir else None
        self.con = duckdb.connect(db_path)
        self._lock = threading.RLock()
        for m in MACROS:
            self.con.execute(m)
        self.con.execute(
            "CREATE TABLE IF NOT EXISTS _wf_tables (id VARCHAR PRIMARY KEY, table_type VARCHAR, "
            "description VARCHAR, source_uris VARCHAR, source_format VARCHAR)")
        self.con.execute(
            "CREATE TABLE IF NOT EXISTS _wf_datasets (id VARCHAR PRIMARY KEY, location VARCHAR)")

    # Protocol

    def list_datasets(self, project: str) -> list[dict[str, str]]:
        with self._lock:
            rows = self.con.execute(
                "SELECT id, location FROM _wf_datasets WHERE id LIKE ? ORDER BY id",
                [f"{project}.%"]).fetchall()
        return [{"id": r[0], "location": r[1]} for r in rows]

    def list_tables(self, project: str, dataset: str) -> list[str]:
        with self._lock:
            rows = self.con.execute("SELECT id FROM _wf_tables WHERE id LIKE ? ORDER BY id",
                                    [f"{project}.{dataset}.%"]).fetchall()
        return [r[0] for r in rows if r[0].count(".") == 2]

    # Paged listing and Cloud Storage browsing (page tokens are offsets).

    def list_datasets_page(self, project: str, page_token: str = "",
                           limit: int = 100) -> tuple[list[dict[str, str]], str]:
        return _page(self.list_datasets(project), page_token, limit)

    def list_tables_page(self, project: str, dataset: str, page_token: str = "",
                         limit: int = 500) -> tuple[list[dict[str, str]], str]:
        with self._lock:
            rows = self.con.execute("SELECT id, table_type FROM _wf_tables WHERE id LIKE ? ORDER BY id",
                                    [f"{project}.{dataset}.%"]).fetchall()
        items = [{"id": r[0], "type": r[1] or "TABLE"} for r in rows if r[0].count(".") == 2]
        return _page(items, page_token, limit)

    def list_buckets_page(self, project: str, page_token: str = "",
                          limit: int = 200) -> tuple[list[dict[str, str]], str]:
        if not self.gcs_dir or not self.gcs_dir.is_dir():
            return [], ""
        items = [{"name": d.name, "location": self.location}
                 for d in sorted(self.gcs_dir.iterdir()) if d.is_dir()]
        return _page(items, page_token, limit)

    def list_objects_page(self, bucket: str, prefix: str = "", page_token: str = "",
                          limit: int = 500) -> tuple[list[str], list[dict[str, Any]], str]:
        root = Path(self._gcs_path(f"gs://{bucket}/"))
        folder = root / prefix if prefix else root
        if not folder.is_dir():
            return [], [], ""
        prefixes, files = [], []
        for p in sorted(folder.iterdir()):
            rel = p.relative_to(root).as_posix()
            if p.is_dir():
                prefixes.append(rel + "/")
            else:
                files.append({"name": rel, "size": p.stat().st_size, "updated": ""})
        page, token = _page([("p", x) for x in prefixes] + [("f", x) for x in files], page_token, limit)
        return [x for k, x in page if k == "p"], [x for k, x in page if k == "f"], token

    def get_table(self, table_id: str) -> TableInfo:
        with self._lock:
            meta = self.con.execute(
                "SELECT table_type, description, source_uris, source_format FROM _wf_tables "
                "WHERE id = ?", [table_id]).fetchone()
            if not meta:
                from google.api_core.exceptions import NotFound

                raise NotFound(f"Not found: Table {table_id}")
            cols = self.con.execute(f"DESCRIBE {table_name(table_id)}").fetchall()
            num_rows = None
            if meta[0] == "TABLE":
                num_rows = self.con.execute(f"SELECT COUNT(*) FROM {table_name(table_id)}").fetchone()[0]
            # Inside the lock: DuckDB refuses a second call on a busy connection.
            location = self._dataset_location(table_id.rsplit(".", 1)[0])
        columns = [Column(c[0], *_bq_type(c[1])) for c in cols]
        return TableInfo(table_id, meta[0], location, num_rows,
                         meta[1] or "", columns, [u for u in (meta[2] or "").split(",") if u],
                         meta[3] or "")

    def ensure_dataset(self, dataset_id: str, location: str) -> None:
        with self._lock:
            self.con.execute("INSERT OR IGNORE INTO _wf_datasets VALUES (?, ?)",
                             [dataset_id, location or self.location])

    def table_exists(self, table_id: str) -> bool:
        with self._lock:
            return self.con.execute("SELECT 1 FROM _wf_tables WHERE id = ?", [table_id]).fetchone() is not None

    def load_rows(self, table_id: str, columns: list[tuple[str, str]], rows: list[list[Any]],
                  location: str, description: str = "") -> None:
        duck = {"INT64": "BIGINT", "FLOAT64": "DOUBLE", "BOOL": "BOOLEAN", "DATE": "DATE",
                "TIMESTAMP": "TIMESTAMP"}
        cols = ", ".join(f"{table_name(n)} {duck.get(t, 'VARCHAR')}" for n, t in columns)
        with self._lock:
            if self.table_exists(table_id):
                raise LocalSQLError(f"Already Exists: Table {table_id}")
            self.con.execute(f"CREATE TABLE {table_name(table_id)} ({cols})")
            if rows:
                marks = ", ".join("?" for _ in columns)
                self.con.executemany(f"INSERT INTO {table_name(table_id)} VALUES ({marks})", rows)
            self.ensure_dataset(table_id.rsplit(".", 1)[0], location)
            self._register(table_id, "TABLE", description)

    def validate(self, sql: str, location: str | None = None) -> None:
        self.query(f"SELECT * FROM ({sql}) AS _check LIMIT 0", location)

    def read_head(self, uri: str, nbytes: int = 65536) -> bytes:
        with open(self._gcs_path(uri), "rb") as f:
            return f.read(nbytes)

    def query(self, sql: str, location: str | None = None) -> list[dict[str, Any]]:
        from google.api_core.exceptions import BadRequest

        with self._lock:
            try:
                return self._run(sql.strip().rstrip(";"))
            except LocalSQLError as exc:
                raise BadRequest(str(exc)) from exc
            except Exception as exc:  # noqa: BLE001 - DuckDB and sqlglot errors become 400s
                if type(exc).__module__.startswith(("duckdb", "_duckdb", "sqlglot")):
                    raise BadRequest(str(exc).split("\n")[0]) from exc
                raise

    # Statements

    def run_script(self, sql: str, project: str | None = None) -> None:
        """Run a ;-separated BigQuery script, such as the E2E seed file."""
        sql = sql.replace("@PROJECT@", project or self.project)
        sql = re.sub(r"^\s*--.*$", "", sql, flags=re.M)
        for stmt in [s.strip() for s in sql.split(";\n") if s.strip()]:
            self.query(stmt)

    def _run(self, sql: str) -> list[dict[str, Any]]:
        m = re.match(r"CREATE (?:SCHEMA|DATASET)(?: IF NOT EXISTS)? `([^`]+)`"
                     r"(?:\s+OPTIONS\s*\(.*location\s*=\s*'([^']+)'.*\))?", sql, re.S | re.I)
        if m:
            self.ensure_dataset(m.group(1), m.group(2) or self.location)
            return []
        m = re.match(r"CREATE OR REPLACE EXTERNAL TABLE `([^`]+)`\s*(\((.*?)\))?\s*"
                     r"(?:WITH CONNECTION `[^`]+`\s*)?OPTIONS\s*\((.*)\)\s*$", sql, re.S | re.I)
        if m:
            return self._external(m.group(1), m.group(3), m.group(4))
        m = re.match(r"CREATE OR REPLACE (TABLE|VIEW) `([^`]+)`\s*"
                     r"(?:OPTIONS\s*\((.*?)\)\s*)?AS\s+(.*)$", sql, re.S | re.I)
        if m:
            kind, table_id, options, body = m.groups()
            desc = re.search(r"description\s*=\s*'((?:[^'\\]|\\.)*)'", options or "")
            self._drop(table_id)
            self.con.execute(f"CREATE {kind.upper()} {table_name(table_id)} AS {translate(body)}")
            self._register(table_id, kind.upper(), desc.group(1) if desc else "")
            return []
        m = re.match(r"DROP (?:EXTERNAL )?(TABLE|VIEW)(?: IF EXISTS)? `([^`]+)`$", sql, re.I)
        if m:
            self._drop(m.group(2))
            self.con.execute("DELETE FROM _wf_tables WHERE id = ?", [m.group(2)])
            return []
        cur = self.con.execute(translate(sql))
        if cur.description is None:
            return []
        names = [d[0] for d in cur.description]
        return [dict(zip(names, (_py(v) for v in row))) for row in cur.fetchall()]

    def _external(self, table_id: str, columns: str | None, options: str) -> list[dict[str, Any]]:
        fmt = re.search(r"format\s*=\s*'([^']+)'", options, re.I).group(1).upper()
        uri = re.search(r"uris\s*=\s*\[\s*'([^']+)'", options, re.I).group(1)
        path = self._gcs_path(uri)
        if not Path(path).exists():
            from google.api_core.exceptions import Forbidden

            raise Forbidden(f"Access Denied: File {uri}: not found in the local GCS folder")
        if fmt == "CSV":
            skip = re.search(r"skip_leading_rows\s*=\s*(\d+)", options, re.I)
            header = bool(skip and int(skip.group(1)) > 0)
            source = f"read_csv('{path}', header = {str(header).lower()}, all_varchar = true)"
        elif fmt == "NEWLINE_DELIMITED_JSON":
            source = f"read_json_auto('{path}')"
        elif fmt == "PARQUET":
            source = f"read_parquet('{path}')"
        else:
            raise LocalSQLError(f"Local mode does not read {fmt} files")
        select = "*"
        if columns:
            src_cols = [r[0] for r in self.con.execute(f"DESCRIBE SELECT * FROM {source}").fetchall()]
            defs = re.findall(r"`((?:[^`\\]|\\.)+)`\s+(\w+)", columns)
            select = ", ".join(
                f'CAST("{s}" AS {BQ_TO_DUCK.get(t.upper(), "VARCHAR")}) AS {table_name(n)}'
                for s, (n, t) in zip(src_cols, defs))
        elif fmt == "CSV":
            src_cols = [r[0] for r in self.con.execute(f"DESCRIBE SELECT * FROM {source}").fetchall()]
            # BigQuery names all-text columns string_field_N when it can't see the header.
            select = ", ".join(f'"{s}" AS string_field_{i}' for i, s in enumerate(src_cols))
        self._drop(table_id)
        self.con.execute(f"CREATE VIEW {table_name(table_id)} AS SELECT {select} FROM {source}")
        self._register(table_id, "EXTERNAL", "", uri, fmt)
        return []

    def _drop(self, table_id: str) -> None:
        name = table_id
        if self.con.execute("SELECT 1 FROM duckdb_views() WHERE view_name = ?", [name]).fetchone():
            self.con.execute(f"DROP VIEW {table_name(name)}")
        if self.con.execute("SELECT 1 FROM duckdb_tables() WHERE table_name = ?", [name]).fetchone():
            self.con.execute(f"DROP TABLE {table_name(name)}")

    def _register(self, table_id: str, table_type: str, description: str = "",
                  source_uris: str = "", source_format: str = "") -> None:
        self.ensure_dataset(table_id.rsplit(".", 1)[0], self.location)
        self.con.execute("INSERT OR REPLACE INTO _wf_tables VALUES (?, ?, ?, ?, ?)",
                         [table_id, table_type, description, source_uris, source_format])

    def _dataset_location(self, dataset_id: str) -> str:
        row = self.con.execute("SELECT location FROM _wf_datasets WHERE id = ?",
                               [dataset_id]).fetchone()
        return row[0] if row else self.location

    def _gcs_path(self, uri: str) -> str:
        if not self.gcs_dir:
            raise LocalSQLError("Local mode has no GCS folder (set WAYFINDER_LOCAL_GCS_DIR)")
        if not uri.startswith("gs://") or ".." in uri:
            raise LocalSQLError(f"Bad GCS URI: {uri}")
        return str(self.gcs_dir / uri[len("gs://"):])


def _page(items: list[Any], page_token: str, limit: int) -> tuple[list[Any], str]:
    start = int(page_token or 0)
    end = start + max(1, limit)
    return items[start:end], (str(end) if end < len(items) else "")


def _py(v: Any) -> Any:
    if isinstance(v, list):
        return [_py(x) for x in v]
    if isinstance(v, dict):
        return {k: _py(x) for k, x in v.items()}
    if isinstance(v, dt.datetime) and v.tzinfo is not None:
        return v.astimezone(dt.timezone.utc)
    return v


class LocalDataformRunner:
    """Runs "Create data set" scripts directly in the local warehouse."""

    def __init__(self, wh: LocalWarehouse) -> None:
        self.wh = wh
        self.runs: dict[str, RunStatus] = {}

    def start(self, path: str, contents: str, project: str, location: str,
              schema: str, name: str) -> str:
        body = contents.split("-- Steps:", 1)[1].split("\n", 1)[1].strip()
        post = ""
        if "\npost_operations {" in body:
            body, post = body.split("\npost_operations {", 1)
            post = post.strip().removesuffix("}").strip()
        invocation = f"local-{uuid.uuid4().hex[:8]}"
        try:
            self.wh.ensure_dataset(f"{project}.{schema}", location)
            self.wh.query(f"CREATE OR REPLACE TABLE `{project}.{schema}.{name}` AS\n{body.strip()}")
            if post:
                self.wh.query(post)
            self.runs[invocation] = RunStatus("succeeded")
        except Exception as exc:  # noqa: BLE001 - reported on the run
            self.runs[invocation] = RunStatus("failed", str(exc))
        return invocation

    def status(self, invocation: str) -> RunStatus:
        return self.runs.get(invocation, RunStatus("failed", "Unknown run"))
