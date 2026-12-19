import datetime as dt

from wayfinder import profiling as p
from wayfinder.profiling import Column


def test_information_potential_degenerate_cases():
    assert p.information_potential(100, 0, 1, [100]) == 0.0      # one value
    assert p.information_potential(100, 0, 100, [1] * 20) == 0.0  # key-like
    assert p.information_potential(100, 100, None, []) == 0.0    # all null


def test_information_potential_even_beats_skewed():
    even = p.information_potential(100, 0, 4, [25, 25, 25, 25])
    skewed = p.information_potential(100, 0, 4, [97, 1, 1, 1])
    assert even > 0.99
    assert skewed < 0.2


def test_information_potential_penalises_nulls():
    full = p.information_potential(100, 0, 4, [25, 25, 25, 25])
    half = p.information_potential(100, 50, 4, [13, 13, 12, 12])
    assert half < full


def test_bucketed_information_potential():
    even = p.bucketed_information_potential(100, 0, 100, [5] * 20)
    bunched = p.bucketed_information_potential(100, 0, 100, [95] + [0] * 18 + [5])
    assert even > 0.99 and bunched < 0.15
    assert p.bucketed_information_potential(100, 0, 1, [100]) == 0.0


def test_continuous_numbers_score_from_histogram_but_integer_keys_do_not():
    cols = [Column("price", "FLOAT64"), Column("id", "INT64")]
    stats = {"_rows": 100, "c0_nulls": 0, "c0_distinct": 100, "c0_min": 0.0, "c0_max": 10.0, "c0_top": [],
             "c1_nulls": 0, "c1_distinct": 100, "c1_min": 1, "c1_max": 100, "c1_top": []}
    hist = {"price": [(b, 5) for b in range(1, 21)], "id": [(b, 5) for b in range(1, 21)]}
    price, ident = p.summarise(cols, stats, hist)
    assert price.information_potential > 0.99
    assert ident.information_potential == 0.0


def test_sample_sql_variants():
    assert p.sample_sql("a.b.c", 10, 100, True) == "SELECT * FROM `a.b.c`"
    assert "TABLESAMPLE SYSTEM" in p.sample_sql("a.b.c", 10_000_000, 1_000_000, True)
    assert "RAND()" in p.sample_sql("a.b.c", 10_000_000, 1_000_000, False)
    assert p.sample_sql("a.b.c", None, 5, False).endswith("LIMIT 5")


def test_stats_sql_covers_types():
    cols = [Column("amount", "FLOAT64"), Column("name", "STRING"),
            Column("tags", "STRING", "REPEATED"), Column("loc", "GEOGRAPHY")]
    sql = p.stats_sql("x.y.z", cols)
    assert "AVG(CAST(`amount` AS FLOAT64)) AS c0_mean" in sql
    assert "c1_as_date" in sql
    assert "ARRAY_LENGTH(`tags`)" in sql
    assert "c3_distinct" not in sql


def test_summarise_with_histogram():
    cols = [Column("amount", "INT64"), Column("when", "DATE"), Column("city", "STRING")]
    stats = {
        "_rows": 10,
        "c0_nulls": 0, "c0_distinct": 5, "c0_min": 0, "c0_max": 20, "c0_mean": 8.0,
        "c0_quartiles": [0, 2, 5, 10, 20], "c0_top": [{"value": 5, "count": 4}],
        "c1_nulls": 1, "c1_distinct": 3, "c1_min": dt.date(2024, 1, 1),
        "c1_max": dt.date(2024, 1, 21), "c1_top": [],
        "c2_nulls": 0, "c2_distinct": 2, "c2_top": [{"value": "Leeds", "count": 6},
                                                   {"value": "York", "count": 4}],
        "c2_avglen": 5, "c2_as_number": 0, "c2_as_date": 0, "c2_as_bool": 0, "c2_as_geo": 0,
    }
    hist = {"amount": [(1, 3), (20, 7)]}
    out = p.summarise(cols, stats, hist)
    assert [a.kind for a in out] == ["number", "date", "string"]
    assert len(out[0].histogram) == p.HISTOGRAM_BUCKETS
    assert out[0].histogram[0]["count"] == 3 and out[0].histogram[-1]["count"] == 7
    assert out[2].semantic_type == "place"
    assert out[2].information_potential > 0.9


def test_histogram_sql_dates_and_skips_flat():
    cols = [(Column("d", "DATE"), 0.0, 100.0), (Column("n", "INT64"), 5.0, 5.0)]
    sql = p.histogram_sql("x.y.z", cols)
    assert "UNIX_DATE(`d`)" in sql and "'n'" not in sql
