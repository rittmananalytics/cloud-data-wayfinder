#!/usr/bin/env bash
# Install or update Cloud Data Wayfinder on Cloud Run in your own Google Cloud project.
#
# Creates, in the project:
#   - service account wayfinder-app: the identity Cloud Run runs Wayfinder as
#   - service account wayfinder-dataform: the identity Dataform publishes data sets as
#   - Cloud SQL for PostgreSQL instance "wayfinder" with database and user "wayfinder"
#   - secrets in Secret Manager: OAuth client secret, encryption key, database URL
#   - Cloud Run service "wayfinder", built from this folder by Cloud Build
#   - with --hostname: a global external HTTPS load balancer with a static IP and a
#     Google-managed certificate, so Wayfinder runs at https://<hostname>
#
# Users sign in with Google. Wayfinder reads BigQuery and Cloud Storage with each
# user's own access. Each user also needs BigQuery Job User on the project
# (use --grant-domain or --grant-group to give it to everyone at once).
#
# Usage:
#   deploy/install.sh --project my-project --admin-email you@example.com
#       [--region europe-west2] [--domain example.com] [--grant-domain example.com]
#       [--grant-group wayfinder-users@example.com] [--service wayfinder]
#       [--db-tier db-f1-micro] [--client-id ID --client-secret SECRET]
#       [--llm anthropic|vertex|off] [--hostname wayfinder.example.com]
#
# --llm turns on the optional language-model features (Ask, suggested steps, suggested
# descriptions). anthropic uses the Claude API: the key is read from ANTHROPIC_API_KEY,
# or asked for, and kept in Secret Manager. vertex uses Claude on Vertex AI in this project
# (enable the Claude model in Vertex AI Model Garden first). off turns them off.
#
# --hostname serves Wayfinder at your own domain name through a load balancer. The script
# prints the IP address for the DNS A record and the sign-in redirect URI to add. Later runs
# keep the hostname without the option. See docs/install.md, "Your own domain name".
#
# Re-running is safe: existing resources are kept, and Wayfinder is rebuilt and redeployed.
set -euo pipefail

PROJECT=""; REGION="europe-west2"; ADMIN=""; DOMAIN=""; GRANT_DOMAIN=""; GRANT_GROUP=""
SERVICE="wayfinder"; DB_TIER="db-f1-micro"; CLIENT_ID=""; CLIENT_SECRET=""; LLM=""; HOSTNAME_=""
while [ $# -gt 0 ]; do
  case "$1" in
    --project) PROJECT="$2"; shift 2 ;;
    --region) REGION="$2"; shift 2 ;;
    --admin-email) ADMIN="$2"; shift 2 ;;
    --domain) DOMAIN="$2"; shift 2 ;;
    --grant-domain) GRANT_DOMAIN="$2"; shift 2 ;;
    --grant-group) GRANT_GROUP="$2"; shift 2 ;;
    --service) SERVICE="$2"; shift 2 ;;
    --db-tier) DB_TIER="$2"; shift 2 ;;
    --client-id) CLIENT_ID="$2"; shift 2 ;;
    --client-secret) CLIENT_SECRET="$2"; shift 2 ;;
    --llm) LLM="$2"; shift 2 ;;
    --hostname) HOSTNAME_="$2"; shift 2 ;;
    -h|--help) sed -n '2,36p' "$0"; exit 0 ;;
    *) echo "Unknown option $1 (see --help)"; exit 1 ;;
  esac
done
case "$LLM" in ""|anthropic|vertex|off) ;; *) echo "--llm must be anthropic, vertex or off"; exit 1 ;; esac
[ -n "$PROJECT" ] || { echo "--project is required (see --help)"; exit 1; }
[ -n "$ADMIN" ] || { echo "--admin-email is required: the Google account that administers Wayfinder"; exit 1; }
command -v gcloud >/dev/null || { echo "Install the Google Cloud CLI first: https://cloud.google.com/sdk/docs/install"; exit 1; }
command -v openssl >/dev/null || { echo "openssl is required"; exit 1; }

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
APP_SA="wayfinder-app@$PROJECT.iam.gserviceaccount.com"
DATAFORM_SA="wayfinder-dataform@$PROJECT.iam.gserviceaccount.com"
INSTANCE="wayfinder"
CONNECTION="$PROJECT:$REGION:$INSTANCE"
PROJECT_NUMBER="$(gcloud projects describe "$PROJECT" --format='value(projectNumber)')"
RUN_URL="https://$SERVICE-$PROJECT_NUMBER.$REGION.run.app"
G=(--project "$PROJECT" --quiet)
LB="$SERVICE-lb"
# Keep the hostname from an earlier run: it is the domain on the load balancer's certificate.
if [ -z "$HOSTNAME_" ]; then
  CERT="$(gcloud compute target-https-proxies describe "$LB-https" --global --project "$PROJECT" \
    --format='value(sslCertificates[0].basename())' 2>/dev/null || true)"
  [ -z "$CERT" ] || HOSTNAME_="$(gcloud compute ssl-certificates describe "$CERT" --global \
    --project "$PROJECT" --format='value(managed.domains[0])' 2>/dev/null || true)"
fi
HOSTNAME_="$(printf '%s' "$HOSTNAME_" | tr 'A-Z' 'a-z' | sed -e 's#^https://##' -e 's#^http://##' -e 's#/.*$##')"
URL="${HOSTNAME_:+https://$HOSTNAME_}"
URL="${URL:-$RUN_URL}"
REDIRECT="$URL/api/auth/callback"

step() { echo; echo "== $*"; }
exists() { "$@" >/dev/null 2>&1; }
bind() { gcloud projects add-iam-policy-binding "$PROJECT" --member "$1" --role "$2" \
  --condition=None --quiet >/dev/null; }
secret() {  # secret NAME VALUE: create the secret, or add a version if the value changed
  if ! exists gcloud secrets describe "$1" "${G[@]}"; then
    printf '%s' "$2" | gcloud secrets create "$1" --data-file=- --replication-policy=automatic "${G[@]}" >/dev/null
  elif [ "$(gcloud secrets versions access latest --secret "$1" "${G[@]}")" != "$2" ]; then
    printf '%s' "$2" | gcloud secrets versions add "$1" --data-file=- "${G[@]}" >/dev/null
  fi
  gcloud secrets add-iam-policy-binding "$1" --member "serviceAccount:$APP_SA" \
    --role roles/secretmanager.secretAccessor "${G[@]}" >/dev/null
}
read_secret() { gcloud secrets versions access latest --secret "$1" "${G[@]}" 2>/dev/null || true; }

step "Enabling APIs (takes a minute the first time)"
gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com \
  sqladmin.googleapis.com secretmanager.googleapis.com bigquery.googleapis.com \
  storage.googleapis.com dataform.googleapis.com iam.googleapis.com aiplatform.googleapis.com \
  cloudscheduler.googleapis.com "${G[@]}"
[ -z "$HOSTNAME_" ] || gcloud services enable compute.googleapis.com "${G[@]}"

step "Google sign-in (OAuth client)"
CLIENT_ID="${CLIENT_ID:-$(read_secret wayfinder-google-client-id)}"
CLIENT_SECRET="${CLIENT_SECRET:-$(read_secret wayfinder-google-client-secret)}"
if [ -z "$CLIENT_ID" ] || [ -z "$CLIENT_SECRET" ]; then
  cat <<EOT
Google does not let a script create a sign-in client, so do this once in the console:

 1. OAuth consent screen: https://console.cloud.google.com/auth/overview?project=$PROJECT
    Choose "Internal" if everyone is in your Google Workspace or Cloud Identity organization
    (no Google review needed). Otherwise choose "External", leave it in Testing and add each
    person under Test users. See docs/install.md, "Who can sign in".
    Under Data access, add the scopes .../auth/bigquery, .../auth/devstorage.read_only
    and .../auth/drive.readonly (Drive is only used for external tables over Google Sheets).
 2. Clients > Create client: https://console.cloud.google.com/auth/clients/create?project=$PROJECT
    Application type: Web application. Name: Cloud Data Wayfinder.
    Authorized redirect URI: $REDIRECT
 3. Paste the client ID and secret below.
EOT
  read -r -p "Client ID: " CLIENT_ID
  read -r -s -p "Client secret: " CLIENT_SECRET; echo
fi
[ -n "$CLIENT_ID" ] && [ -n "$CLIENT_SECRET" ] || { echo "The OAuth client ID and secret are required"; exit 1; }

step "Service accounts"
for sa in wayfinder-app wayfinder-dataform; do
  exists gcloud iam service-accounts describe "$sa@$PROJECT.iam.gserviceaccount.com" "${G[@]}" ||
    gcloud iam service-accounts create "$sa" --display-name "Wayfinder ($sa)" "${G[@]}"
done
# Wayfinder's own identity: creates each user's working datasets, runs Dataform, reads secrets.
bind "serviceAccount:$APP_SA" roles/bigquery.user
bind "serviceAccount:$APP_SA" roles/cloudsql.client
bind "serviceAccount:$APP_SA" roles/dataform.editor
# Scheduled refresh: the app keeps one Cloud Scheduler job per schedule, which calls
# Wayfinder with an OIDC token for the app's own service account.
bind "serviceAccount:$APP_SA" roles/cloudscheduler.admin
gcloud iam service-accounts add-iam-policy-binding "$APP_SA" --member "serviceAccount:$APP_SA" \
  --role roles/iam.serviceAccountUser "${G[@]}" >/dev/null
gcloud iam service-accounts add-iam-policy-binding "$DATAFORM_SA" --member "serviceAccount:$APP_SA" \
  --role roles/iam.serviceAccountUser "${G[@]}" >/dev/null
# Dataform's identity: reads the source tables and writes published data sets.
# Narrow this to specific datasets if users should not publish from every table.
bind "serviceAccount:$DATAFORM_SA" roles/bigquery.jobUser
bind "serviceAccount:$DATAFORM_SA" roles/bigquery.dataEditor
# Extract from text calls a Gemini model through BigQuery AI.GENERATE when a data set is published.
bind "serviceAccount:$DATAFORM_SA" roles/aiplatform.user
gcloud beta services identity create --service=dataform.googleapis.com "${G[@]}" >/dev/null 2>&1 || true
gcloud iam service-accounts add-iam-policy-binding "$DATAFORM_SA" \
  --member "serviceAccount:service-$PROJECT_NUMBER@gcp-sa-dataform.iam.gserviceaccount.com" \
  --role roles/iam.serviceAccountTokenCreator "${G[@]}" >/dev/null

step "Users' access to run queries in $PROJECT"
bind "user:$ADMIN" roles/bigquery.jobUser
[ -z "$GRANT_DOMAIN" ] || bind "domain:$GRANT_DOMAIN" roles/bigquery.jobUser
[ -z "$GRANT_GROUP" ] || bind "group:$GRANT_GROUP" roles/bigquery.jobUser
# Extract from text previews call a Gemini model (AI.GENERATE) with the user's own credentials.
bind "user:$ADMIN" roles/aiplatform.user
[ -z "$GRANT_DOMAIN" ] || bind "domain:$GRANT_DOMAIN" roles/aiplatform.user
[ -z "$GRANT_GROUP" ] || bind "group:$GRANT_GROUP" roles/aiplatform.user

step "Cloud SQL for PostgreSQL ($DB_TIER; the first run takes about 10 minutes)"
if ! exists gcloud sql instances describe "$INSTANCE" "${G[@]}"; then
  gcloud sql instances create "$INSTANCE" --database-version=POSTGRES_16 --edition=enterprise \
    --tier="$DB_TIER" --region="$REGION" --storage-size=10 --storage-auto-increase \
    --backup-start-time=03:00 "${G[@]}"
fi
exists gcloud sql databases describe wayfinder --instance "$INSTANCE" "${G[@]}" ||
  gcloud sql databases create wayfinder --instance "$INSTANCE" "${G[@]}"
DB_URL="$(read_secret wayfinder-database-url)"
if [ -z "$DB_URL" ]; then
  DB_PASSWORD="$(openssl rand -hex 24)"
  if exists gcloud sql users describe wayfinder --instance "$INSTANCE" "${G[@]}"; then
    gcloud sql users set-password wayfinder --instance "$INSTANCE" --password "$DB_PASSWORD" "${G[@]}"
  else
    gcloud sql users create wayfinder --instance "$INSTANCE" --password "$DB_PASSWORD" "${G[@]}"
  fi
  DB_URL="postgresql://wayfinder:$DB_PASSWORD@/wayfinder?host=/cloudsql/$CONNECTION"
fi

step "Secrets"
SECRET_KEY="$(read_secret wayfinder-secret-key)"
SECRET_KEY="${SECRET_KEY:-$(openssl rand -hex 32)}"
secret wayfinder-google-client-id "$CLIENT_ID"
secret wayfinder-google-client-secret "$CLIENT_SECRET"
secret wayfinder-secret-key "$SECRET_KEY"
secret wayfinder-database-url "$DB_URL"

SECRETS="WAYFINDER_GOOGLE_CLIENT_ID=wayfinder-google-client-id:latest,WAYFINDER_GOOGLE_CLIENT_SECRET=wayfinder-google-client-secret:latest,WAYFINDER_SECRET_KEY=wayfinder-secret-key:latest,WAYFINDER_DATABASE_URL=wayfinder-database-url:latest"
if [ "$LLM" = "anthropic" ]; then
  step "Language model: Claude API"
  KEY="${ANTHROPIC_API_KEY:-$(read_secret wayfinder-anthropic-api-key)}"
  [ -n "$KEY" ] || { read -r -s -p "Claude API key: " KEY; echo; }
  [ -n "$KEY" ] || { echo "A Claude API key is required for --llm anthropic"; exit 1; }
  secret wayfinder-anthropic-api-key "$KEY"
elif [ "$LLM" = "vertex" ]; then
  step "Language model: Claude on Vertex AI"
  gcloud services enable aiplatform.googleapis.com "${G[@]}"
  bind "serviceAccount:$APP_SA" roles/aiplatform.user
fi
# Keep the key mounted on later runs that do not pass --llm.
if [ "$LLM" != "off" ] && exists gcloud secrets describe wayfinder-anthropic-api-key "${G[@]}"; then
  SECRETS="$SECRETS,ANTHROPIC_API_KEY=wayfinder-anthropic-api-key:latest"
  [ -n "$LLM" ] || LLM="anthropic"
fi

step "Building and deploying $SERVICE (Cloud Build, about 5 minutes)"
ENV_VARS="WAYFINDER_AUTH=google,WAYFINDER_GCP_PROJECT=$PROJECT,WAYFINDER_PUBLIC_URL=$URL"
ENV_VARS="$ENV_VARS,WAYFINDER_ADMIN_EMAILS=$ADMIN,WAYFINDER_DATAFORM_REGION=$REGION"
ENV_VARS="$ENV_VARS,WAYFINDER_DATAFORM_SERVICE_ACCOUNT=$DATAFORM_SA"
ENV_VARS="$ENV_VARS,WAYFINDER_SCHEDULER_SERVICE_ACCOUNT=$APP_SA,WAYFINDER_SCHEDULER_REGION=$REGION"
[ -z "$DOMAIN" ] || ENV_VARS="$ENV_VARS,WAYFINDER_ALLOWED_DOMAINS=$DOMAIN"
case "$LLM" in
  anthropic|vertex) ENV_VARS="$ENV_VARS,WAYFINDER_LLM_PROVIDER=$LLM" ;;
  off) ENV_VARS="$ENV_VARS,WAYFINDER_LLM_PROVIDER=" ;;
esac
gcloud run deploy "$SERVICE" --source "$ROOT" --region "$REGION" \
  --service-account "$APP_SA" --add-cloudsql-instances "$CONNECTION" \
  --set-env-vars "$ENV_VARS" \
  --set-secrets "$SECRETS" \
  --memory 1Gi --cpu 1 --no-cpu-throttling --min-instances 0 --max-instances 3 \
  --cpu-boost --timeout 3600 --allow-unauthenticated "${G[@]}"
# Cloud Scheduler calls the service as the app service account, also when an organization
# policy blocks public access.
gcloud run services add-iam-policy-binding "$SERVICE" --region "$REGION" \
  --member "serviceAccount:$APP_SA" --role roles/run.invoker "${G[@]}" >/dev/null

if [ -n "$HOSTNAME_" ]; then
  step "Load balancer for https://$HOSTNAME_"
  exists gcloud compute addresses describe "$LB-ip" --global "${G[@]}" ||
    gcloud compute addresses create "$LB-ip" --global --ip-version=IPV4 "${G[@]}"
  IP="$(gcloud compute addresses describe "$LB-ip" --global --format='value(address)' "${G[@]}")"
  exists gcloud compute network-endpoint-groups describe "$LB-neg" --region "$REGION" "${G[@]}" ||
    gcloud compute network-endpoint-groups create "$LB-neg" --region "$REGION" \
      --network-endpoint-type=serverless --cloud-run-service="$SERVICE" "${G[@]}"
  if ! exists gcloud compute backend-services describe "$LB-backend" --global "${G[@]}"; then
    gcloud compute backend-services create "$LB-backend" --global \
      --load-balancing-scheme=EXTERNAL_MANAGED "${G[@]}"
    gcloud compute backend-services add-backend "$LB-backend" --global \
      --network-endpoint-group="$LB-neg" --network-endpoint-group-region="$REGION" "${G[@]}"
  fi
  exists gcloud compute url-maps describe "$LB-map" --global "${G[@]}" ||
    gcloud compute url-maps create "$LB-map" --default-service="$LB-backend" --global "${G[@]}"
  # A certificate's domain cannot change, so each hostname gets its own certificate.
  CERT="$SERVICE-cert-$(printf '%s' "$HOSTNAME_" | tr -c 'a-z0-9\n' '-' | cut -c1-40)"
  exists gcloud compute ssl-certificates describe "$CERT" --global "${G[@]}" ||
    gcloud compute ssl-certificates create "$CERT" --domains="$HOSTNAME_" --global "${G[@]}"
  if exists gcloud compute target-https-proxies describe "$LB-https" --global "${G[@]}"; then
    gcloud compute target-https-proxies update "$LB-https" --global --ssl-certificates="$CERT" \
      --global-ssl-certificates "${G[@]}" >/dev/null
  else
    gcloud compute target-https-proxies create "$LB-https" --global --url-map="$LB-map" \
      --ssl-certificates="$CERT" --global-ssl-certificates "${G[@]}"
  fi
  exists gcloud compute forwarding-rules describe "$LB-https" --global "${G[@]}" ||
    gcloud compute forwarding-rules create "$LB-https" --global --load-balancing-scheme=EXTERNAL_MANAGED \
      --address="$LB-ip" --target-https-proxy="$LB-https" --ports=443 "${G[@]}"
  # Plain http:// requests are sent on to https://.
  if ! exists gcloud compute url-maps describe "$LB-redirect" --global "${G[@]}"; then
    printf 'name: %s\ndefaultUrlRedirect:\n  httpsRedirect: true\n  redirectResponseCode: MOVED_PERMANENTLY_DEFAULT\n' \
      "$LB-redirect" | gcloud compute url-maps import "$LB-redirect" --global "${G[@]}"
  fi
  exists gcloud compute target-http-proxies describe "$LB-http" --global "${G[@]}" ||
    gcloud compute target-http-proxies create "$LB-http" --global --url-map="$LB-redirect" "${G[@]}"
  exists gcloud compute forwarding-rules describe "$LB-http" --global "${G[@]}" ||
    gcloud compute forwarding-rules create "$LB-http" --global --load-balancing-scheme=EXTERNAL_MANAGED \
      --address="$LB-ip" --target-http-proxy="$LB-http" --ports=80 "${G[@]}"
  CERT_STATUS="$(gcloud compute ssl-certificates describe "$CERT" --global \
    --format='value(managed.status)' "${G[@]}")"
  cat <<EOT

Your own domain name: https://$HOSTNAME_
 1. In your DNS, add an A record: $HOSTNAME_ -> $IP
    (Cloudflare: Proxy status "DNS only", grey cloud. Google can only issue and renew the
    certificate when the name points straight at this IP address.)
 2. In the OAuth client, add the authorized redirect URI: $REDIRECT
    https://console.cloud.google.com/auth/clients?project=$PROJECT
 3. Wait for the certificate. It is $CERT_STATUS now and turns ACTIVE 15 to 60 minutes
    after the A record resolves. Check it with:
    gcloud compute ssl-certificates describe $CERT --global --project $PROJECT --format='value(managed.status)'
 Sign-in only works at https://$HOSTNAME_ from now on, not at the run.app address.
EOT
fi

# People sign in to Wayfinder itself, so the service must answer requests from the internet.
# AI assistants (MCP) on the web call it from there too.
PUBLIC=yes
if [ "$(curl -s -o /dev/null -m 60 -w '%{http_code}' "$RUN_URL/api/health" || true)" = "403" ]; then PUBLIC=no; fi

cat <<EOT

Cloud Data Wayfinder is deployed: $URL

 - Sign in as $ADMIN to open Administration (gear icon) and check the settings.
 - Other people need: an account ${DOMAIN:+in $DOMAIN }that can sign in, BigQuery Job User on
   $PROJECT, and read access to the datasets and buckets they want to use.
 - AI assistants (MCP) and embedding are off. To let people connect Claude, ChatGPT or another
   assistant to this installation, turn on "MCP server" under Administration. Its address is
   $URL/mcp and people sign in with the same Google account as here.
 - To update Wayfinder, pull the latest code and run this script again.
EOT

if [ "$PUBLIC" = "no" ]; then
  cat <<EOT

ACTION NEEDED: Cloud Run refuses requests to this service, usually because an organization
policy (domain restricted sharing) does not allow public access. Until this is changed nobody
can sign in and no AI assistant can connect. Wayfinder checks who each person is itself.
If your organization agrees, turn off Cloud Run's own check for this service:
  gcloud run services update $SERVICE --no-invoker-iam-check --region $REGION --project $PROJECT
EOT
fi
