#!/usr/bin/env bash
# Start the Wayfinder backend for the E2E suite.
#   E2E_MODE=local     DuckDB with the seed data (no Google Cloud needed)
#   E2E_MODE=bigquery  Real BigQuery, GCS and Dataform. Needs E2E_PROJECT and
#                      application-default credentials (gcloud auth or CI federation).
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
STATE="${E2E_STATE_DIR:-$HERE/.state}"
rm -rf "$STATE" && mkdir -p "$STATE"

export WAYFINDER_META_DB="$STATE/meta.db"
export WAYFINDER_WORK_DATASET_PREFIX="${E2E_WORK_PREFIX:-wayfinder_e2e_work}"
export WAYFINDER_OUTPUT_DATASET_PREFIX="${E2E_OUTPUT_PREFIX:-wayfinder_e2e_out}"
export WAYFINDER_SAMPLE_ROWS="${E2E_SAMPLE_ROWS:-100000}"

if [ "${E2E_MODE:-local}" = "local" ]; then
  BUCKET="${E2E_BUCKET:-wayfinder-e2e-local}"
  mkdir -p "$STATE/gcs/$BUCKET/e2e"
  cp "$HERE/seed/files/talks.csv" "$STATE/gcs/$BUCKET/e2e/talks.csv"
  export WAYFINDER_WAREHOUSE=local
  export WAYFINDER_GCP_PROJECT="${E2E_PROJECT:-wayfinder-local}"
  export WAYFINDER_LOCAL_GCS_DIR="$STATE/gcs"
  export WAYFINDER_LOCAL_SEED="$HERE/seed/seed.sql"
else
  : "${E2E_PROJECT:?Set E2E_PROJECT to the Google Cloud project that holds wayfinder_e2e}"
  export WAYFINDER_WAREHOUSE=bigquery
  export WAYFINDER_GCP_PROJECT="$E2E_PROJECT"
  export WAYFINDER_DATAFORM_REPOSITORY="${E2E_DATAFORM_REPOSITORY:-wayfinder-e2e}"
  export WAYFINDER_DATAFORM_REGION="${E2E_DATAFORM_REGION:-europe-west2}"
  export WAYFINDER_DATAFORM_SERVICE_ACCOUNT="${E2E_DATAFORM_SERVICE_ACCOUNT:-}"
fi
cd "$HERE/../backend"
# Use the backend virtual environment when there is one (macOS has no plain "python").
if [ -n "${E2E_PYTHON:-}" ]; then PY="$E2E_PYTHON"
elif [ -x .venv/bin/python ]; then PY=.venv/bin/python
elif command -v python >/dev/null; then PY=python
else PY=python3; fi
exec "$PY" -m uvicorn wayfinder.api:app --port "${E2E_API_PORT:-8100}"
