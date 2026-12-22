"""Make a table partitioned by load time, with one full copy of its data for each of three days (BigQuery mode).

Usage: make-partitioned-table.py <dataset> <table>

The test account can only read the output dataset, so Dataform makes the table there, as it does for Wrangle.
The dataset's tables expire after a day (see setup/gcp-setup.sh).
"""

import os
import sys
import time

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "backend"))
from wayfinder.dataform import GoogleDataformRunner  # noqa: E402

SQLX = """config { type: "operations", schema: "%(schema)s", name: "%(name)s", hasOutput: true }

DROP TABLE IF EXISTS ${self()}
---
CREATE TABLE ${self()} (id INT64, city STRING, rides INT64) PARTITION BY _PARTITIONDATE
---
INSERT INTO ${self()} (_PARTITIONTIME, id, city, rides)
SELECT TIMESTAMP(day), id, city, rides + offset
FROM UNNEST([DATE '2026-12-18', DATE '2026-12-19', DATE '2026-12-20']) AS day WITH OFFSET AS offset
CROSS JOIN UNNEST([STRUCT(1 AS id, 'Leeds' AS city, 10 AS rides), (2, 'York', 20), (3, 'Hull', 30)])
-- A row that the newest copy no longer has.
WHERE NOT (id = 3 AND day = DATE '2026-12-20')
"""

schema, name = sys.argv[1:3]
project = os.environ["E2E_PROJECT"]
runner = GoogleDataformRunner(
    project, os.environ.get("E2E_DATAFORM_REGION") or "europe-west2",
    os.environ.get("E2E_DATAFORM_REPOSITORY") or "wayfinder-e2e",
    os.environ.get("E2E_DATAFORM_SERVICE_ACCOUNT") or "", workspace="e2e-setup")
run = runner.start(f"definitions/{name}.sqlx", SQLX % {"schema": schema, "name": name}, project,
                   os.environ.get("E2E_LOCATION") or "EU", schema, name)
for _ in range(60):
    status = runner.status(run)
    if status.state != "running":
        break
    time.sleep(3)
if status.state != "succeeded":
    sys.exit(f"Could not make {name}: {status.state} {status.error}")
