import gzip
import io
import json
import zipfile

import openpyxl
import pytest

from test_api import client  # noqa: F401 - fixture
from wayfinder import uploads

CSV = b"id,Name,price,when,ok,zip\n1,a,1.5,2024-03-01,true,0123\n2,b,2,2024-03-02,false,0456\n\n"


def test_types_and_names():
    t = uploads.read_table("x.csv", CSV)
    assert t.columns == ["id", "Name", "price", "when", "ok", "zip"]
    assert t.types == ["INT64", "STRING", "FLOAT64", "DATE", "BOOL", "STRING"]
    assert len(t.rows) == 2


def test_no_header_skip_rows_and_delimiters():
    t = uploads.read_table("x.txt", b"junk line\n1;x\n2;y\n", header=False, skip_rows=1)
    assert t.columns == ["column_1", "column_2"] and t.rows[0] == ["1", "x"]
    t = uploads.read_table("x.tsv", b"a b\tc\n1\t2\n")
    assert t.columns == ["a_b", "c"]


def test_zip_gzip_and_excel():
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("data.csv", CSV)
    assert uploads.read_table("x.zip", buf.getvalue()).columns[0] == "id"
    assert uploads.read_table("x.csv.gz", gzip.compress(CSV)).types[0] == "INT64"
    wb = openpyxl.Workbook()
    wb.active.title = "First"
    wb.create_sheet("Second").append(["n", "d"])
    wb["Second"].append([3, "x"])
    out = io.BytesIO()
    wb.save(out)
    t = uploads.read_table("x.xlsx", out.getvalue(), sheet="Second")
    assert t.sheets == ["First", "Second"] and t.sheet == "Second" and t.types == ["INT64", "STRING"]
    with pytest.raises(uploads.UploadError):
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w") as z:
            z.writestr("a.csv", CSV)
            z.writestr("b.csv", CSV)
        uploads.read_table("x.zip", buf.getvalue())
    with pytest.raises(uploads.UploadError):
        uploads.read_table("x.xls", b"old")


def test_upload_routes(client):  # noqa: F811
    files = {"file": ("prices.csv", CSV, "text/csv")}
    prev = client.post("/api/uploads/preview", files=files, data={"header": "true"}).json()
    assert prev["total"] == 2 and prev["columns"][2] == {"name": "price", "type": "FLOAT64"}
    opts = {"include": [0, 2], "names": ["ID", "Unit price"], "name": "Prices", "table": "prices",
            "description": "From a file", "location": "EU"}
    ds = client.post("/api/uploads", files=files, data={"options": json.dumps(opts)}).json()
    assert ds["id"] == "p.wayfinder_work_eu.upload_prices"
    assert ds["source_type"] == "upload" and ds["name"] == "Prices"
    again = client.post("/api/uploads", files=files, data={"options": json.dumps(opts)})
    assert again.status_code == 400 and "already exists" in again.json()["detail"]
    bad = client.post("/api/uploads/preview", files={"file": ("x.pdf", b"%PDF", "application/pdf")})
    assert bad.status_code == 400


def test_local_load_rows():
    from wayfinder.local import LocalWarehouse

    wh = LocalWarehouse("local")
    t = uploads.read_table("x.csv", CSV + b"3,c,,2024-03-03T10:00:00Z,true,0789\n")
    rows = [[uploads.convert(v, ty) for v, ty in zip(r, t.types)] for r in t.rows]
    wh.load_rows("local.w.up", list(zip(t.columns, t.types)), rows, "EU", "desc")
    assert wh.table_exists("local.w.up")
    info = wh.get_table("local.w.up")
    assert info.num_rows == 3 and info.description == "desc"
    assert [c.bq_type for c in info.columns] == ["INT64", "STRING", "FLOAT64", "STRING", "BOOL", "STRING"]
    with pytest.raises(Exception):
        wh.load_rows("local.w.up", [("a", "STRING")], [], "EU")


def test_removing_an_upload_drops_its_table(client):  # noqa: F811
    files = {"file": ("prices.csv", CSV, "text/csv")}
    opts = {"include": [0], "names": ["id"], "name": "Prices", "table": "gone", "location": "EU"}
    ds = client.post("/api/uploads", files=files, data={"options": json.dumps(opts)}).json()
    client.post("/api/sources/scan", json={"dataset": "p.sales"})
    assert client.post("/api/datasets/remove", json={"ids": [ds["id"], "p.sales.orders"]}).json() == {"removed": 2}
    from wayfinder import api

    wh = api.app.dependency_overrides[api.get_catalog]().wh
    drops = [q for q in wh.queries if q.startswith("DROP TABLE")]
    assert drops == ["DROP TABLE IF EXISTS `p.wayfinder_work_eu.upload_gone`"]


def test_re_registered_upload_table_is_an_upload(client):  # noqa: F811
    from wayfinder import api

    catalog = api.app.dependency_overrides[api.get_catalog]()
    catalog.wh.tables["p.wayfinder_work_eu.upload_old"] = catalog.wh.get_table("p.sales.orders")
    assert catalog.register_table("p.wayfinder_work_eu.upload_old", profile=False)["source_type"] == "upload"
    catalog.wh.tables["p.other.upload_x"] = catalog.wh.get_table("p.sales.orders")
    assert catalog.register_table("p.other.upload_x", profile=False)["source_type"] == "table"
    catalog.remove("p.other.upload_x")
    catalog.remove("p.wayfinder_work_eu.upload_old")
    assert [q for q in catalog.wh.queries if q.startswith("DROP")] == [
        "DROP TABLE IF EXISTS `p.wayfinder_work_eu.upload_old`"]
