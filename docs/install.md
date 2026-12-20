# Install Cloud Data Wayfinder on Cloud Run

`deploy/install.sh` installs Wayfinder in a Google Cloud project you own. Run it from a clone of the repository. Re-run it to update Wayfinder to the code you have checked out.

## What you need

- The [Google Cloud CLI](https://cloud.google.com/sdk/docs/install), signed in with `gcloud auth login` as someone with Owner (or Editor plus Project IAM Admin and Secret Manager Admin) on the project.
- Billing enabled on the project.
- `openssl`.

## Run it

```bash
deploy/install.sh --project my-project --admin-email you@example.com \
  --domain example.com --grant-domain example.com
```

| Option | Meaning |
|---|---|
| `--project` | Project to install into. Required |
| `--admin-email` | Google account that administers Wayfinder. Required |
| `--region` | Cloud Run, Cloud SQL and Dataform region. Default `europe-west2` |
| `--domain` | Only accounts in this email domain can sign in |
| `--grant-domain`, `--grant-group` | Give everyone in this domain or Google group BigQuery Job User, so they can run queries |
| `--service` | Cloud Run service name. Default `wayfinder` |
| `--db-tier` | Cloud SQL machine type. Default `db-f1-micro` |
| `--client-id`, `--client-secret` | OAuth client. If left out, the script asks for them |
| `--llm` | `anthropic`, `vertex` or `off`. Turns the optional language-model features on or off. `anthropic` reads the key from `ANTHROPIC_API_KEY` or asks for it, and keeps it in Secret Manager. `vertex` gives the app's service account Vertex AI User; enable the Claude model in Vertex AI Model Garden first |

## One manual step: the sign-in client

Google does not let a script create an OAuth client, so the script stops once and asks for it. It prints the links and the redirect address to use:

1. On the OAuth consent screen, choose **Internal** if every user is in your Google Workspace. Google does not need to review an internal app. Add the scopes `.../auth/bigquery` and `.../auth/devstorage.read_only`.
2. Create a **Web application** client with the redirect URI the script prints (`https://<service>-<project number>.<region>.run.app/api/auth/callback`).
3. Paste the client ID and secret into the script. They are kept in Secret Manager, so re-runs do not ask again.

## What it creates

| Resource | Purpose |
|---|---|
| Service account `wayfinder-app` | Cloud Run identity. BigQuery User (creates each user's datasets), Cloud SQL Client, Dataform Editor, Service Account User on `wayfinder-dataform` |
| Service account `wayfinder-dataform` | Runs "Create data set". BigQuery Job User and Data Editor on the project. Narrow these if Transform should reach fewer tables |
| Cloud SQL instance `wayfinder` | PostgreSQL 16 holding users, settings, catalogs and projects. Daily backups |
| Secrets `wayfinder-*` | OAuth client, encryption key for refresh tokens, database URL |
| Cloud Run service | Built from the `Dockerfile` by Cloud Build. Scales to zero; CPU stays allocated while an instance runs so background profiling finishes |

Cost when idle is mainly Cloud SQL: about £8 to £10 a month for `db-f1-micro`. BigQuery queries are billed to the project as usual and labelled by user.

## Users

Each user signs in with Google and grants Wayfinder access to BigQuery and Cloud Storage. They then see the data their own account can read. A user needs:

- an account in an allowed domain (if `--domain` was set),
- BigQuery Job User on the project (from `--grant-domain`, `--grant-group`, or granted one by one),
- read access to the datasets and buckets they want to explore.

Administrators manage users and settings on the **Administration** page.

## If something fails

- **"Allow unauthenticated" refused**: an organization policy blocks public Cloud Run services. Wayfinder signs people in itself, so ask for an exception for this service, or put it behind Identity-Aware Proxy.
- **Sign-in says redirect_uri_mismatch**: the client's redirect URI must match the address the script printed exactly.
- **Create data set fails with a permission error**: check `wayfinder-dataform` can read the source table and that the Dataform service agent has Service Account Token Creator on it (the script grants this).
