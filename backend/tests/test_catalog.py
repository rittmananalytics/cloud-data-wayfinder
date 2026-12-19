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

    def query(self, sql, location=None):
        self.queries.append(sql)
        if sql.startswith("SELECT COUNT(*) AS n"):
            return [{"n": 50}]
        if sql.startswith("SELECT\n  COUNT(*) AS _rows"):
            return [{"_rows": 50, "c0_nulls": 0, "c0_distinct": 50, "c0_min": 1, "c0_max": 50,
                     "c0_top": [], "c1_nulls": 0, "c1_distinct": 3,
                     "c1_top": [{"value": "UK", "count": 20}], "c1_avglen": 2,
                     "c1_as_number": 0, "c1_as_date": 0, "c1_as_bool": 0, "c1_as_geo": 0}]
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
