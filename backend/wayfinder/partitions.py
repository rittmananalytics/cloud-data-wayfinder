"""Tables partitioned by time: reading the load time, and only the newest partition.

A table partitioned by load time keeps that time in BigQuery's hidden column
``_PARTITIONTIME``. ``SELECT *`` leaves it out, and no table can have a column of
that name, so Wayfinder reads it as ``partition_time``.
"""

from __future__ import annotations

import json
import re
from dataclasses import asdict, dataclass
from typing import Any

from .profiling import Column, quote

LOAD_TIME = "_PARTITIONTIME"
UNITS = {"HOUR": "hour", "DAY": "day", "MONTH": "month", "YEAR": "year"}
# The first moment of each type. A table can insist on a filter on its partitions, so every query has one.
EARLIEST = {"TIMESTAMP": "1970-01-01 00:00:00+00", "DATETIME": "0001-01-01 00:00:00", "DATE": "0001-01-01"}
# What a query may compare with: a variable set by the published SQL, or a value read earlier.
BOUND = re.compile(r"^(wf_latest_\d+|(TIMESTAMP|DATETIME|DATE) '[0-9T :+.\-]+')$")


@dataclass
class Partition:
    field: str = ""          # the column it is partitioned by, or "" for the load time
    unit: str = "DAY"        # HOUR, DAY, MONTH or YEAR
    bq_type: str = "TIMESTAMP"
    column: str = ""         # the name the load time is read as; "" when partitioned by a column

    @property
    def sql(self) -> str:
        return quote(self.field) if self.field else LOAD_TIME

    @property
    def shown_as(self) -> str:
        """The column people see it as."""
        return self.field or self.column


def find(field: str, unit: str, columns: list[Column]) -> Partition | None:
    """How a table is partitioned by time, from BigQuery's description of it."""
    unit = (unit or "DAY").upper()
    if unit not in UNITS:
        return None
    if field:
        col = next((c for c in columns if c.name.lower() == field.lower()), None)
        return Partition(col.name, unit, col.bq_type) if col and col.bq_type in EARLIEST else None
    taken = {c.name.lower() for c in columns}
    name, n = "partition_time", 2
    while name in taken:
        name, n = f"partition_time_{n}", n + 1
    return Partition("", unit, "TIMESTAMP", name)


def to_json(part: Partition | None) -> str:
    return json.dumps(asdict(part)) if part else ""


def of(ds: dict[str, Any]) -> Partition | None:
    """The partitions of a data set as they were when it was last profiled."""
    text = ds.get("partitioning")
    return Partition(**json.loads(text)) if text else None


def columns_with(columns: list[Column], part: Partition | None) -> list[Column]:
    """The table's columns, and the load time where it has one."""
    return columns + [Column(part.column, "TIMESTAMP")] if part and part.column else columns


def latest_sql(table: str, part: Partition) -> str:
    """The start of the newest partition that has rows. Costs nothing for a table partitioned by load time."""
    return (f"SELECT {part.bq_type}_TRUNC(MAX({part.sql}), {part.unit}) AS latest FROM {quote(table)} "
            f"WHERE {part.sql} >= {part.bq_type} '{EARLIEST[part.bq_type]}'")


def bound(part: Partition, value: Any) -> str:
    """A value read with latest_sql, as SQL. An empty table has none, and then no row matches."""
    text = value.isoformat(sep=" ") if hasattr(value, "hour") else str(value or "9999-12-31")
    return f"{part.bq_type} '{text}'"


def read_sql(table: str, part: Partition | None, since: str = "") -> str:
    """SELECT for a table's rows, with its load time. ``since`` keeps the partitions from that one on.

    BigQuery reads only those partitions when ``since`` is a value or a variable. It reads them all when
    ``since`` is a subquery, so BOUND does not allow one.
    """
    if since and not BOUND.match(since):
        raise ValueError(f"Not a partition: {since}")
    load_time = f", {LOAD_TIME} AS {quote(part.column)}" if part and part.column else ""
    where = f" WHERE {part.sql} >= {since}" if part and since else ""
    return f"SELECT *{load_time} FROM {quote(table)}{where}"
