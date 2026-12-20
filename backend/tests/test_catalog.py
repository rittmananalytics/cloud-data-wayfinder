from wayfinder.bq import TableInfo
from wayfinder.catalog import Catalog, CatalogError
from wayfinder.config import Settings
from wayfinder.meta import MetaStore
from wayfinder.profiling import Column

import pytest


class FakeWarehouse:
    def __init__(self):
        self.tables = {
            "p.sales.orders": TableInfo("p.sales.orders", "TABLE", "EU", 1000, "Orders",
                                        [Column("order_id", "INT64"), Column("country", "STRING"),
                                         Column("order_date", "DATE")], [], ""),
            "p.sales.customers": TableInfo("p.sales.customers", "VIEW", "EU", None, "",
                                           [Column("customer_id", "INT64"),
                                            Column("country", "STRING")], [], ""),
        }
        self.queries = []
        self.datasets = []

    def list_datasets(self, project):
        return [{"id": f"{project}.sales", "location": "EU"},
                {"id": f"{project}.wayfinder_work_eu", "location": "EU"}]

    def list_tables(self, project, dataset):
        return [t for t in self.tables if t.startswith(f"{project}.{dataset}.")]

    def get_table(self, table_id):
        if table_id not in self.tables:
            # External tables created through register_gcs.
            self.tables[table_id] = TableInfo(table_id, "EXTERNAL", "EU", None, "",
                                              [Column("a", "STRING")], ["gs://b/f.csv"], "CSV")
        return self.tables[table_id]

    def ensure_dataset(self, dataset_id, location):
        self.datasets.append((dataset_id, location))

    def table_exists(self, table_id):
        return table_id in self.tables

    def load_rows(self, table_id, columns, rows, location, description=""):
        self.loaded = (table_id, columns, rows)
        self.tables[table_id] = TableInfo(table_id, "TABLE", location, len(rows), description,
                                          [Column(n, t) for n, t in columns], [], "")

    shared_values = 40

    def query(self, sql, location=None):
        self.queries.append(sql)
        if sql.startswith("SELECT COUNT(*) AS n"):
            return [{"n": 50}]
        if sql.startswith("SELECT\n  COUNT(*) AS _rows"):
            return [{"_rows": 50, "c0_nulls": 0, "c0_distinct": 50, "c0_min": 1, "c0_max": 50,
                     "c0_top": [], "c1_nulls": 0, "c1_distinct": 3,
                     "c1_top": [{"value": "UK", "count": 20}], "c1_avglen": 2,
                     "c1_as_number": 0, "c1_as_date": 0, "c1_as_bool": 0, "c1_as_geo": 0}]
        if "AS i, COUNT(*) AS n" in sql:  # related data sets: values found in both samples
            import re
            return [{"i": int(i), "n": self.shared_values} for i in re.findall(r"SELECT (\d+) AS i", sql)]
        if "RANGE_BUCKET" in sql:
            return [{"attribute": "order_id", "bucket": 1, "n": 50}]
        if sql.startswith("SELECT * FROM"):
            return [{"order_id": 1, "country": "UK"}]
        return []


@pytest.fixture
def catalog(tmp_path):
    settings = Settings(gcp_project="p", source_projects=["p"],
                        meta_db=str(tmp_path / "m.db"), sample_rows=100)
    return Catalog(settings, MetaStore(settings.meta_db), FakeWarehouse())


def test_sources_hide_work_datasets(catalog):
    assert [s["id"] for s in catalog.list_sources()] == ["p.sales"]


def test_scan_and_profile(catalog):
    ids = catalog.scan_dataset("p.sales")
    assert set(ids) == {"p.sales.orders", "p.sales.customers"}
    orders = catalog.detail("p.sales.orders")
    assert orders["status"] == "ready"
    assert orders["sample_table"] == "p.wayfinder_work_eu.sample_p_sales_orders"
    assert [a["name"] for a in orders["attributes"]][:2] == ["order_id", "country"]
    assert orders["has_geo"] == 1
    assert orders["related"][0]["id"] == "p.sales.customers"
    assert orders["related"][0]["matches"][0]["overlap"] >= 0.5
    # Same names but no values in common: not related.
    catalog.wh.shared_values = 0
    catalog._related_cache.clear()
    assert catalog.detail("p.sales.orders")["related"] == []
    catalog.wh.shared_values = 40
    customers = catalog.detail("p.sales.customers")
    assert customers["num_rows"] == 50  # counted because views have no row count


def test_search_and_facets(catalog):
    catalog.scan_dataset("p.sales")
    catalog.store.set_tags("p.sales.orders", ["finance"])
    res = catalog.search(q="country")
    assert res["total"] == 2
    assert res["facets"]["source_type"] == {"table": 1, "view": 1}
    assert catalog.search(tag="finance")["total"] == 1
    assert catalog.search(q="order_date")["items"][0]["id"] == "p.sales.orders"
    assert catalog.search(source_type="view")["items"][0]["id"] == "p.sales.customers"


def test_register_gcs(catalog):
    ds = catalog.register_gcs("gs://b/f.csv", "csv", "My File", "EU")
    assert ds["id"] == "p.wayfinder_work_eu.ext_my_file"
    assert ds["source_type"] == "gcs"
    assert any("CREATE OR REPLACE EXTERNAL TABLE" in q and "skip_leading_rows = 1" in q
               for q in catalog.wh.queries)
    with pytest.raises(CatalogError):
        catalog.register_gcs("gs://b/t/metadata.json", "iceberg", "t", "EU")


def test_preview(catalog):
    catalog.scan_dataset("p.sales")
    res = catalog.preview("p.sales.orders")
    assert res["columns"] == ["order_id", "country"]


def test_register_csv_uses_header_names(catalog):
    from wayfinder.catalog import csv_header

    wh = catalog.wh
    table_id = "p.wayfinder_work_eu.ext_talks"
    wh.tables[table_id] = TableInfo(table_id, "EXTERNAL", "EU", None, "",
                                    [Column("string_field_0", "STRING"),
                                     Column("string_field_1", "STRING")],
                                    ["gs://b/talks.csv"], "CSV")
    wh.read_head = lambda uri, nbytes=65536: b'title,"transcript text"\n"A","line one\nline two"\n'
    catalog.register_gcs("gs://b/talks.csv", "csv", "talks", "EU", profile=False)
    creates = [q for q in wh.queries if q.startswith("CREATE OR REPLACE EXTERNAL TABLE")]
    assert len(creates) == 2
    assert "(`title` STRING, `transcript_text` STRING)" in creates[1]
    assert "allow_quoted_newlines = true" in creates[1]
    # Duplicates and blanks get unique names; a header cut off mid-record gives none.
    assert csv_header(b"a,a,,1x\n1,2,3,4\n") == ["a", "a_2", "column_3", "_1x"]
    assert csv_header(b'a,"b') == []


def test_sources_skip_projects_the_user_cannot_read(tmp_path):
    from wayfinder.catalog import Catalog
    from wayfinder.config import Settings
    from wayfinder.meta import MetaStore

    class Wh(FakeWarehouse):
        def list_projects(self):
            return ["p", "locked"]

        def list_datasets(self, project):
            if project == "locked":
                raise PermissionError("403 no bigquery.datasets.list")
            return super().list_datasets(project)

    settings = Settings(auth="google", gcp_project="p", meta_db=str(tmp_path / "m.db"))
    catalog = Catalog(settings, MetaStore(settings.meta_db), Wh())
    assert catalog.list_sources() == [{"id": "p.sales", "location": "EU"}]


def test_project_list_puts_configured_projects_first_and_pages(tmp_path):
    from wayfinder.catalog import Catalog
    from wayfinder.config import Settings
    from wayfinder.meta import MetaStore

    pages = {"": ([{"id": "a-proj", "name": "A"}, {"id": "p", "name": "Main"}], "t2"),
             "t2": ([{"id": "z-proj", "name": ""}], "")}

    class Wh(FakeWarehouse):
        def list_projects_page(self, page_token="", limit=200):
            return pages[page_token]

    settings = Settings(auth="google", gcp_project="p", meta_db=str(tmp_path / "m.db"))
    catalog = Catalog(settings, MetaStore(settings.meta_db), Wh())
    first = catalog.source_projects_page()
    assert first["items"] == [{"id": "p", "name": "Main", "source": True},
                              {"id": "a-proj", "name": "A", "source": False}]
    assert first["next_page_token"] == "t2"
    assert catalog.source_projects_page("t2")["items"] == [{"id": "z-proj", "name": "", "source": False}]

    # With Source projects set by the administrator, only those are listed.
    import dataclasses
    limited = dataclasses.replace(settings, source_projects=["s1", "s2"])
    assert [p["id"] for p in Catalog(limited, MetaStore(settings.meta_db), Wh()).source_projects_page()["items"]] \
        == ["s1", "s2"]

    # A failed listing still offers the configured projects.
    class Broken(Wh):
        def list_projects_page(self, page_token="", limit=200):
            raise PermissionError("403")

    settings2 = Settings(auth="google", gcp_project="p", meta_db=str(tmp_path / "m2.db"))
    broken = Catalog(settings2, MetaStore(settings2.meta_db), Broken()).source_projects_page()
    assert [p["id"] for p in broken["items"]] == ["p"] and broken["error"]


def test_related_by_top_values():
    from wayfinder.catalog import _top_value_match

    def p(kind, *values):
        return {"name": "type", "kind": kind, "top_values": [{"value": v, "count": 1} for v in values]}

    assert _top_value_match(p("string", "DEBIT", "CREDIT", "FEE"), p("string", "Ride", "Run", "Walk")) == []
    m = _top_value_match(p("string", "UK", "FR", "DE", "ES"), p("string", "uk ", "fr", "de", "it"))
    assert m and m[0]["overlap"] == 0.75 and m[0]["shared_values"] == 3
    assert _top_value_match(p("number", 1, 2, 3), p("number", 1.0, 2.0, 3.0))[0]["overlap"] == 1.0
