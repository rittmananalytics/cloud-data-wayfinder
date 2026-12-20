"""Read an uploaded file (CSV, TSV, TXT, Excel, or a ZIP or GZIP holding one
delimited file) into named, typed columns for preview and loading."""

from __future__ import annotations

import csv
import datetime as dt
import gzip
import io
import math
import re
import zipfile
from dataclasses import dataclass, field
from typing import Any

# Cloud Run refuses requests over 32 MiB, so stay below that with the form overhead.
MAX_UPLOAD_BYTES = 30 * 1024 * 1024
# Unpacked size limit for ZIP and GZIP files.
MAX_UNPACKED_BYTES = 200 * 1024 * 1024
DELIMITED = (".csv", ".tsv", ".txt")
EXCEL = (".xlsx", ".xlsm")
PREVIEW_ROWS = 50


class UploadError(Exception):
    pass


@dataclass
class Table:
    format: str                       # "delimited" or "excel"
    columns: list[str]                # unique, cleaned names
    types: list[str]                  # BigQuery types
    rows: list[list[str | None]]      # data rows, as text, padded to the column count
    sheets: list[str] = field(default_factory=list)
    sheet: str = ""


def _lower(name: str) -> str:
    return name.lower().rsplit("/", 1)[-1]


def _unwrap(filename: str, data: bytes) -> tuple[str, bytes]:
    """Return the inner file name and bytes for ZIP and GZIP files."""
    name = _lower(filename)
    if name.endswith(".zip"):
        try:
            zf = zipfile.ZipFile(io.BytesIO(data))
        except zipfile.BadZipFile as exc:
            raise UploadError("The ZIP file could not be opened.") from exc
        members = [m for m in zf.infolist()
                   if not m.is_dir() and not _lower(m.filename).startswith((".", "__macosx"))
                   and "__MACOSX" not in m.filename]
        if len(members) != 1:
            raise UploadError(f"A ZIP file must hold exactly one delimited file; this one holds {len(members)}.")
        m = members[0]
        if not _lower(m.filename).endswith(DELIMITED):
            raise UploadError("The file inside the ZIP must be a CSV, TSV or TXT file.")
        if m.file_size > MAX_UNPACKED_BYTES:
            raise UploadError("The file inside the ZIP is larger than 200 MB.")
        return m.filename, zf.read(m)
    if name.endswith((".gz", ".gzip")):
        inner = re.sub(r"\.(gz|gzip)$", "", name)
        try:
            with gzip.GzipFile(fileobj=io.BytesIO(data)) as gz:
                out = gz.read(MAX_UNPACKED_BYTES + 1)
        except OSError as exc:
            raise UploadError("The GZIP file could not be opened.") from exc
        if len(out) > MAX_UNPACKED_BYTES:
            raise UploadError("The unpacked file is larger than 200 MB.")
        if not inner.endswith(DELIMITED):
            inner += ".csv"
        return inner, out
    return filename, data


def _decode(data: bytes) -> str:
    for enc in ("utf-8-sig", "cp1252"):
        try:
            return data.decode(enc)
        except UnicodeDecodeError:
            continue
    return data.decode("latin-1")


def _delimited(name: str, data: bytes, skip_lines: int = 0) -> list[list[str]]:
    text = _decode(data)
    if skip_lines:
        # Skip whole lines (titles, notes) before parsing, so they cannot confuse the delimiter check.
        parts = text.split("\n", skip_lines)
        text = parts[skip_lines] if len(parts) > skip_lines else ""
    if _lower(name).endswith(".tsv"):
        delimiter = "\t"
    else:
        sample = text[:65536]
        try:
            delimiter = csv.Sniffer().sniff(sample, delimiters=",\t;|").delimiter
        except csv.Error:
            delimiter = "\t" if sample.count("\t") > sample.count(",") else ","
    csv.field_size_limit(16 * 1024 * 1024)
    return [row for row in csv.reader(io.StringIO(text, newline=""), delimiter=delimiter)]


def _cell(v: Any) -> str:
    if v is None:
        return ""
    if isinstance(v, bool):
        return "true" if v else "false"
    if isinstance(v, dt.datetime):
        if v.time() == dt.time(0):
            return v.date().isoformat()
        return v.isoformat(sep=" ")
    if isinstance(v, (dt.date, dt.time)):
        return v.isoformat()
    if isinstance(v, float) and v.is_integer() and abs(v) < 1e15:
        return str(int(v))
    return str(v)


def _excel(data: bytes, sheet: str | None) -> tuple[list[str], str, list[list[str]]]:
    import openpyxl

    try:
        wb = openpyxl.load_workbook(io.BytesIO(data), read_only=True, data_only=True)
    except Exception as exc:  # noqa: BLE001 - openpyxl raises many kinds
        raise UploadError("The Excel file could not be opened. Save it as .xlsx and try again.") from exc
    try:
        names = wb.sheetnames
        chosen = sheet if sheet in names else names[0]
        rows = [[_cell(v) for v in row] for row in wb[chosen].iter_rows(values_only=True)]
    finally:
        wb.close()
    return names, chosen, rows


# Type inference

_INT = re.compile(r"^[+-]?(0|[1-9]\d{0,17})$")
_DATE = re.compile(r"^\d{4}[-/]\d{2}[-/]\d{2}$")
_TS = re.compile(r"^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}:?\d{2})?$")
_BOOL = {"true", "false"}


def _is_float(v: str) -> bool:
    if re.match(r"^[+-]?0\d", v):  # leading zeros: codes such as 0123, keep as text
        return False
    try:
        f = float(v)
    except ValueError:
        return False
    return math.isfinite(f) and not v.lower().startswith(("nan", "inf", "+inf", "-inf"))


def _is_date(v: str) -> bool:
    if not _DATE.match(v):
        return False
    try:
        dt.date.fromisoformat(v.replace("/", "-"))
    except ValueError:
        return False
    return True


def _is_ts(v: str) -> bool:
    if not _TS.match(v):
        return False
    try:
        dt.datetime.fromisoformat(v.replace("Z", "+00:00"))
    except ValueError:
        return False
    return True


CHECKS = [("BOOL", lambda v: v.lower() in _BOOL), ("INT64", lambda v: bool(_INT.match(v))),
          ("FLOAT64", _is_float), ("DATE", _is_date), ("TIMESTAMP", _is_ts)]


def infer_type(values: list[str | None]) -> str:
    present = [v.strip() for v in values if v is not None and v.strip() != ""]
    if not present:
        return "STRING"
    for name, check in CHECKS:
        if all(check(v) for v in present):
            return name
    return "STRING"


def convert(value: str | None, bq_type: str) -> Any:
    """Turn text into the JSON value BigQuery and DuckDB load for ``bq_type``."""
    if value is None or value.strip() == "":
        return None
    v = value.strip()
    if bq_type == "BOOL":
        return v.lower() == "true"
    if bq_type == "INT64":
        return int(v)
    if bq_type == "FLOAT64":
        return float(v)
    if bq_type == "DATE":
        return v.replace("/", "-")
    if bq_type == "TIMESTAMP":
        t = dt.datetime.fromisoformat(v.replace("Z", "+00:00"))
        if t.tzinfo is not None:  # store as UTC, the zone BigQuery uses
            t = t.astimezone(dt.timezone.utc).replace(tzinfo=None)
        return t.isoformat(sep=" ")
    return value


# Column names

def clean_name(name: str) -> str:
    """A column name BigQuery and DuckDB both accept."""
    s = re.sub(r"[^0-9A-Za-z_]+", "_", name.strip()).strip("_")
    if not s:
        return ""
    if s[0].isdigit():
        s = "_" + s
    return s[:300]


def unique_names(names: list[str]) -> list[str]:
    out: list[str] = []
    seen: set[str] = set()
    for i, n in enumerate(names):
        base = clean_name(n) or f"column_{i + 1}"
        name, k = base, 2
        while name.lower() in seen:
            name, k = f"{base}_{k}", k + 1
        seen.add(name.lower())
        out.append(name)
    return out


def read_table(filename: str, data: bytes, sheet: str | None = None, header: bool = True,
               skip_rows: int = 0) -> Table:
    if len(data) > MAX_UPLOAD_BYTES:
        raise UploadError("The file is larger than 30 MB. Put it in Cloud Storage and add it from there.")
    name = _lower(filename)
    if name.endswith(".xls"):
        raise UploadError("Old .xls files are not supported. Save the file as .xlsx and try again.")
    if name.endswith(EXCEL):
        sheets, chosen, rows = _excel(data, sheet)
        rows = rows[max(0, skip_rows):]
        fmt = "excel"
    else:
        inner, payload = _unwrap(filename, data)
        if not _lower(inner).endswith(DELIMITED):
            raise UploadError("Choose a CSV, TSV, TXT, Excel (.xlsx), ZIP or GZIP file.")
        sheets, chosen, rows = [], "", _delimited(inner, payload, max(0, skip_rows))
        fmt = "delimited"
    # Drop blank rows: Excel sheets and text files often end with some.
    rows = [r for r in rows if any(c.strip() for c in r)]
    width = max((len(r) for r in rows), default=0)
    if width == 0:
        raise UploadError("The file has no data.")
    rows = [r + [""] * (width - len(r)) for r in rows]
    if header:
        head, body = rows[0], rows[1:]
    else:
        head, body = [f"column_{i + 1}" for i in range(width)], rows
    columns = unique_names(head)
    data_rows: list[list[str | None]] = [[c if c != "" else None for c in r] for r in body]
    types = [infer_type([r[i] for r in data_rows]) for i in range(width)]
    return Table(fmt, columns, types, data_rows, sheets, chosen)
