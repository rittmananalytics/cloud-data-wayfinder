#!/usr/bin/env bash
# One-off setup for running the Wayfinder E2E suite against real BigQuery, GCS and Dataform.
#
# Creates, in your project:
#   - dataset wayfinder_e2e with the seed tables and view (seed/seed.sql)
#   - bucket gs://<bucket> with e2e/talks.csv, and gs://<bucket>-private with a file the tests must NOT read
#   - dataset wayfinder_e2e_private with a table the tests must NOT read
#   - working and output datasets wayfinder_e2e_work_<loc> and wayfinder_e2e_out_<loc>
#   - service account wayfinder-e2e-runner: the least-privilege identity the tests run as
#   - service account wayfinder-e2e-dataform: the identity Dataform runs "Create data set" as
#   - optionally, Workload Identity Federation so GitHub Actions can act as the runner (no keys)
#
# Usage:
#   ./gcp-setup.sh --project my-project [--location EU] [--dataform-region europe-west2]
#                  [--bucket my-project-wayfinder-e2e] [--github-repo owner/repo]
#                  [--developer you@example.com]
#
# Re-running is safe: existing resources are kept and bindings are re-applied.
set -euo pipefail

PROJECT=""; LOCATION="EU"; DF_REGION="europe-west2"; BUCKET=""; REPO=""; DEVELOPER=""
while [ $# -gt 0 ]; do
  case "$1" in
    --project) PROJECT="$2"; shift 2 ;;
    --location) LOCATION="$2"; shift 2 ;;
    --dataform-region) DF_REGION="$2"; shift 2 ;;
    --bucket) BUCKET="$2"; shift 2 ;;
    --github-repo) REPO="$2"; shift 2 ;;
    --developer) DEVELOPER="$2"; shift 2 ;;
    *) echo "Unknown option $1"; exit 1 ;;
  esac
done
[ -n "$PROJECT" ] || { echo "--project is required"; exit 1; }
BUCKET="${BUCKET:-$PROJECT-wayfinder-e2e}"
HERE="$(cd "$(dirname "$0")/.." && pwd)"
LOC_SUFFIX="$(echo "$LOCATION" | tr 'A-Z-' 'a-z_')"
WORK_DS="wayfinder_e2e_work_$LOC_SUFFIX"
OUT_DS="wayfinder_e2e_out_$LOC_SUFFIX"
RUNNER="wayfinder-e2e-runner@$PROJECT.iam.gserviceaccount.com"
DATAFORM_SA="wayfinder-e2e-dataform@$PROJECT.iam.gserviceaccount.com"
PROJECT_NUMBER="$(gcloud projects describe "$PROJECT" --format='value(projectNumber)')"

step() { echo; echo "== $*"; }

step "Enabling APIs"
gcloud services enable bigquery.googleapis.com storage.googleapis.com dataform.googleapis.com \
  iam.googleapis.com iamcredentials.googleapis.com sts.googleapis.com aiplatform.googleapis.com \
  --project "$PROJECT"

step "Seed data in BigQuery ($LOCATION)"
sed "s/@PROJECT@/$PROJECT/g; s/location = 'EU'/location = '$LOCATION'/" "$HERE/seed/seed.sql" \
  | bq query --project_id="$PROJECT" --location="$LOCATION" --use_legacy_sql=false --nouse_cache >/dev/null
for ds in "$WORK_DS" "$OUT_DS" wayfinder_e2e_private; do
  bq --location="$LOCATION" mk --dataset --force "$PROJECT:$ds" >/dev/null 2>&1 || true
done
# Tables made by the "Create data set" test expire after a day.
bq update --default_table_expiration 86400 "$PROJECT:$OUT_DS" >/dev/null
bq query --project_id="$PROJECT" --location="$LOCATION" --use_legacy_sql=false \
  "CREATE OR REPLACE TABLE \`$PROJECT.wayfinder_e2e_private.secret\` AS SELECT 'not for the test account' AS note" >/dev/null

step "Buckets gs://$BUCKET and gs://$BUCKET-private"
for b in "$BUCKET" "$BUCKET-private"; do
  gcloud storage buckets describe "gs://$b" >/dev/null 2>&1 || \
    gcloud storage buckets create "gs://$b" --project "$PROJECT" --location "$LOCATION" --uniform-bucket-level-access
done
gcloud storage cp "$HERE/seed/files/talks.csv" "gs://$BUCKET/e2e/talks.csv"
gcloud storage cp "$HERE/seed/files/talks.csv" "gs://$BUCKET-private/secret.csv"

step "Service accounts"
for sa in wayfinder-e2e-runner wayfinder-e2e-dataform; do
  gcloud iam service-accounts describe "$sa@$PROJECT.iam.gserviceaccount.com" --project "$PROJECT" >/dev/null 2>&1 || \
    gcloud iam service-accounts create "$sa" --project "$PROJECT" --display-name "Wayfinder E2E ${sa#wayfinder-e2e-}"
done

grant_dataset() { # dataset role member
  local ds="$1" role="$2" member="$3" tmp; tmp="$(mktemp)"
  bq show --format=prettyjson "$PROJECT:$ds" > "$tmp"
  python3 - "$tmp" "$role" "$member" <<'PY'
import json, sys
path, role, member = sys.argv[1:]
d = json.load(open(path))
entry = {"role": role, "userByEmail": member}
if entry not in d.setdefault("access", []):
    d["access"].append(entry)
json.dump(d, open(path, "w"))
PY
  bq update --source "$tmp" "$PROJECT:$ds" >/dev/null
  rm -f "$tmp"
}

step "Roles for the runner (what Wayfinder itself needs)"
gcloud projects add-iam-policy-binding "$PROJECT" --member "serviceAccount:$RUNNER" \
  --role roles/bigquery.jobUser --condition=None >/dev/null
gcloud projects add-iam-policy-binding "$PROJECT" --member "serviceAccount:$RUNNER" \
  --role roles/dataform.editor --condition=None >/dev/null
# Extract from text calls a Gemini model through BigQuery AI.GENERATE.
gcloud projects add-iam-policy-binding "$PROJECT" --member "serviceAccount:$RUNNER" \
  --role roles/aiplatform.user --condition=None >/dev/null
grant_dataset wayfinder_e2e READER "$RUNNER"
grant_dataset "$WORK_DS" WRITER "$RUNNER"
# A person who signs in to Wayfinder can write to the dataset of what they publish, so that they can delete it.
grant_dataset "$OUT_DS" WRITER "$RUNNER"
gcloud storage buckets add-iam-policy-binding "gs://$BUCKET" --member "serviceAccount:$RUNNER" \
  --role roles/storage.objectViewer >/dev/null
gcloud iam service-accounts add-iam-policy-binding "$DATAFORM_SA" --project "$PROJECT" \
  --member "serviceAccount:$RUNNER" --role roles/iam.serviceAccountUser >/dev/null

step "Roles for the Dataform service account"
gcloud projects add-iam-policy-binding "$PROJECT" --member "serviceAccount:$DATAFORM_SA" \
  --role roles/bigquery.jobUser --condition=None >/dev/null
gcloud projects add-iam-policy-binding "$PROJECT" --member "serviceAccount:$DATAFORM_SA" \
  --role roles/aiplatform.user --condition=None >/dev/null
grant_dataset wayfinder_e2e READER "$DATAFORM_SA"
grant_dataset "$OUT_DS" WRITER "$DATAFORM_SA"
gcloud iam service-accounts add-iam-policy-binding "$DATAFORM_SA" --project "$PROJECT" \
  --member "serviceAccount:service-$PROJECT_NUMBER@gcp-sa-dataform.iam.gserviceaccount.com" \
  --role roles/iam.serviceAccountTokenCreator >/dev/null 2>&1 || \
  echo "   Note: the Dataform service agent does not exist yet. Open Dataform in the console once, then re-run this script."

if [ -n "$DEVELOPER" ]; then
  step "Letting $DEVELOPER run the suite as the runner"
  gcloud iam service-accounts add-iam-policy-binding "$RUNNER" --project "$PROJECT" \
    --member "user:$DEVELOPER" --role roles/iam.serviceAccountTokenCreator >/dev/null
fi

PROVIDER=""
if [ -n "$REPO" ]; then
  step "Workload Identity Federation for GitHub repository $REPO"
  POOL=wayfinder-github
  gcloud iam workload-identity-pools describe "$POOL" --project "$PROJECT" --location global >/dev/null 2>&1 || \
    gcloud iam workload-identity-pools create "$POOL" --project "$PROJECT" --location global \
      --display-name "Wayfinder GitHub Actions"
  # Update a provider that exists, so that running this again works after the repository is renamed.
  ACTION=create-oidc
  if gcloud iam workload-identity-pools providers describe github --project "$PROJECT" --location global \
    --workload-identity-pool "$POOL" >/dev/null 2>&1; then ACTION=update-oidc; fi
  gcloud iam workload-identity-pools providers "$ACTION" github --project "$PROJECT" --location global \
    --workload-identity-pool "$POOL" --display-name "GitHub" \
    --issuer-uri "https://token.actions.githubusercontent.com" \
    --attribute-mapping "google.subject=assertion.sub,attribute.repository=assertion.repository" \
    --attribute-condition "assertion.repository == '$REPO'"
  gcloud iam service-accounts add-iam-policy-binding "$RUNNER" --project "$PROJECT" \
    --role roles/iam.workloadIdentityUser \
    --member "principalSet://iam.googleapis.com/projects/$PROJECT_NUMBER/locations/global/workloadIdentityPools/$POOL/attribute.repository/$REPO" >/dev/null
  PROVIDER="projects/$PROJECT_NUMBER/locations/global/workloadIdentityPools/$POOL/providers/github"
fi

cat <<OUT

Done. Settings for the suite:

  E2E_PROJECT=$PROJECT
  E2E_LOCATION=$LOCATION
  E2E_BUCKET=$BUCKET
  E2E_DATAFORM_REGION=$DF_REGION
  E2E_DATAFORM_SERVICE_ACCOUNT=$DATAFORM_SA

Run it on your machine as the least-privilege runner:

  gcloud auth application-default login --impersonate-service-account=$RUNNER
  cd e2e && E2E_PROJECT=$PROJECT E2E_BUCKET=$BUCKET E2E_LOCATION=$LOCATION \\
    E2E_DATAFORM_SERVICE_ACCOUNT=$DATAFORM_SA npm run test:bq
OUT
if [ -n "$PROVIDER" ]; then
cat <<OUT

For GitHub Actions, add these repository variables (Settings > Secrets and variables > Actions > Variables):

  GCP_WORKLOAD_IDENTITY_PROVIDER=$PROVIDER
  GCP_SERVICE_ACCOUNT=$RUNNER
  E2E_PROJECT=$PROJECT
  E2E_LOCATION=$LOCATION
  E2E_BUCKET=$BUCKET
  E2E_DATAFORM_SERVICE_ACCOUNT=$DATAFORM_SA
OUT
fi
