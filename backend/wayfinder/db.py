"""One small database API over SQLite (default) and Postgres (Cloud Run, shared servers).

SQL is written for SQLite with ``?`` or ``:name`` placeholders. For Postgres the
placeholders and the auto-increment key are translated here.
"""

from __future__ import annotations

import re
import sqlite3
import threading
from typing import Any

_NAMED = re.compile(r"(?<![:\w]):([A-Za-z_]\w*)")
# Held while tables are created: two servers that create the same table at once would fail.
SETUP_LOCK = 0x57465342
SCHEMA_NAME = re.compile(r"^[a-z_][a-z0-9_]{0,62}$")


def is_postgres(url: str) -> bool:
    return url.startswith(("postgres://", "postgresql://"))


def _pg_sql(sql: str) -> str:
    sql = sql.replace("%", "%%")
    sql = _NAMED.sub(r"%(\1)s", sql)
    return sql.replace("?", "%s")


def _pg_schema(script: str) -> str:
    # Drop -- comments first: the script is split on ";" and a comment may hold one.
    script = re.sub(r"--[^\n]*", "", script)
    return script.replace("INTEGER PRIMARY KEY AUTOINCREMENT", "BIGSERIAL PRIMARY KEY")


class Database:
    """A single connection guarded by a lock. ``schema`` selects a Postgres schema;
    for SQLite each schema is a separate file next to ``url``."""

    def __init__(self, url: str, schema: str = "") -> None:
        if schema and not SCHEMA_NAME.match(schema):
            raise ValueError(f"Bad schema name: {schema}")
        self.url = url
        self.schema = schema
        self.postgres = is_postgres(url)
        self._lock = threading.Lock()
        self._conn: Any = None
        self._connect()

    def _connect(self) -> None:
        if self.postgres:
            import psycopg
            from psycopg.rows import dict_row

            self._conn = psycopg.connect(self.url, autocommit=True, row_factory=dict_row)
            if self.schema:
                self._set_up([f'CREATE SCHEMA IF NOT EXISTS "{self.schema}"'])
                self._conn.execute(f'SET search_path TO "{self.schema}"')
        else:
            path = self.url
            if self.schema and path != ":memory:":
                stem, dot, ext = path.rpartition(".")
                path = f"{stem}_{self.schema}.{ext}" if dot and "/" not in ext else f"{path}_{self.schema}"
            self._conn = sqlite3.connect(path, check_same_thread=False)
            self._conn.row_factory = sqlite3.Row

    def _set_up(self, statements: list[str]) -> None:
        self._conn.execute("SELECT pg_advisory_lock(%s)", (SETUP_LOCK,))
        try:
            for s in statements:
                self._conn.execute(s)
        finally:
            self._conn.execute("SELECT pg_advisory_unlock(%s)", (SETUP_LOCK,))

    def _run(self, fn: Any) -> Any:
        with self._lock:
            try:
                return fn()
            except Exception as exc:  # reconnect once if Postgres dropped the connection
                if self.postgres and type(exc).__name__ in ("OperationalError", "InterfaceError"):
                    self._connect()
                    return fn()
                raise

    def script(self, sql: str) -> None:
        if self.postgres:
            statements = [s.strip() for s in _pg_schema(sql).split(";") if s.strip()]
            self._run(lambda: self._set_up(statements))
        else:
            def run() -> None:
                self._conn.executescript(sql)
            self._run(run)

    def execute(self, sql: str, params: tuple | dict = ()) -> list[dict[str, Any]]:
        if self.postgres:
            def run() -> list[dict[str, Any]]:
                cur = self._conn.execute(_pg_sql(sql), params or None)
                return list(cur.fetchall()) if cur.description else []
        else:
            def run() -> list[dict[str, Any]]:
                cur = self._conn.execute(sql, params)
                rows = [dict(r) for r in cur.fetchall()]
                self._conn.commit()
                return rows
        return self._run(run)

    def insert(self, sql: str, params: tuple | dict = ()) -> int:
        """Run an INSERT and return the new row's ``id``."""
        return int(self.execute(f"{sql} RETURNING id", params)[0]["id"])

    def columns(self, table: str) -> set[str]:
        if self.postgres:
            rows = self.execute(
                "SELECT column_name FROM information_schema.columns "
                "WHERE table_name = ? AND table_schema = current_schema()", (table,))
            return {r["column_name"] for r in rows}
        return {r["name"] for r in self.execute(f"PRAGMA table_info({table})")}
