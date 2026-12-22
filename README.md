# Cloud Data Wayfinder

Open-source data discovery for BigQuery and Google Cloud Storage, inspired by data discovery and data wrangling tools such as Oracle Big Data Discovery and Google Cloud DataPrep (RIP).

Cloud Data Wayfinder ("Wayfinder" for short) lets you find, analyze, prepare and present data held in BigQuery tables and views, and in CSV, JSON, Parquet, ORC, Avro and Iceberg files on Cloud Storage. It works fully without a language model.

**Version 2.5.** Skills for AI assistants, and tools for them to delete what they made. See [docs/release-notes.md](docs/release-notes.md).

![A dashboard, filtered to London rides](docs/images/dashboard.png)

**User guide:** [docs/user-guide](docs/user-guide/index.md). The same guide opens in the app from the **?** button, at the page for the screen you are on.

## The five areas

| Area | What you do there |
|---|---|
| [Library](docs/user-guide/library.md) | Add BigQuery tables and views, Cloud Storage files, or files from your computer (Excel, CSV, TSV, ZIP, GZIP). Find data sets, preview their rows, and see how full and how varied each column is |
| [Analyze](docs/user-guide/analyze.md) | See every column with its distribution, filter by clicking, build charts, and run [insights](docs/user-guide/insights.md) such as forecasts and outliers |
| [Wrangle](docs/user-guide/wrangle.md) | Clean and reshape data in steps, with a preview of each one. Publish the result as a new BigQuery table, once or on a schedule |
| [Dashboards](docs/user-guide/dashboards.md) | Put charts, tables, maps and key numbers on pages that filter together. Share, print, export or embed them |
| [Flows](docs/user-guide/flows.md) | Run published wrangles in order, now or on a schedule: one after another, together, or once others are done |

## Library

![The Library](docs/images/library.png)

The Library opens on the data sets you viewed last and the most popular ones. **View all data sets** lists every one, with filters on the left. Search looks across data sets, columns, tags and dashboards. Click a card to see its description, columns and related data sets. **Preview** shows its first rows:

![Previewing rows](docs/images/library-preview.png)

## Analyze

![Analyze, with one tile per column](docs/images/analyze.png)

Each column has a tile with a chart that suits its type. Click a value or a bar to filter; every tile updates. The filters show above the page, with the share of rows left. **Chart** builds a chart from up to four columns, which you can add to a dashboard.

**Insights** finds patterns in the filtered rows. Forecast, anomalies over time and key drivers use the BigQuery functions `AI.FORECAST`, `AI.DETECT_ANOMALIES` and `AI.KEY_DRIVERS`, with no model to train first. Outliers by group is plain SQL.

![Outliers by group](docs/images/insights.png)

Analyze runs on the sample made when the data set was added.

## Wrangle

![Wrangle, with the steps and the data](docs/images/wrangle.png)

Open the menu on a column heading for the steps that suit it. The buttons above the grid add steps that change the rows. Your steps are listed on the right. Wayfinder checks the sample and suggests steps, such as turning text into dates, with no AI.

| Step | What it does |
|---|---|
| Change a column | Type, case, spaces, rounding, date parts, find and replace, group values, bands, split, fill missing values, rename |
| Add a column | Any BigQuery SQL expression |
| Flatten, or one row per item | Turns records, JSON and lists into columns or rows |
| Join | Adds columns from another data set, matched on up to four columns |
| Aggregate | One row per group, with counts, totals and averages |
| Remove duplicates | Keeps one row per key |
| Validation rule | Keeps rows that pass a rule. Publishing writes the others to a table ending in `_errors` |
| Predict | Fills missing values with `AI.PREDICT` (BigQuery only) |
| Extract from text | Pulls a value out of text, described in words, with `AI.GENERATE` (BigQuery only) |
| Enrich text | Key terms in plain SQL. Language, sentiment and places with `AI.GENERATE` (BigQuery only) |

Each step is compiled to BigQuery SQL, which you can read. **Publish data set** writes the steps as a Dataform SQLX file, runs it on the whole source table, and adds the new table to the Library. It can then refresh every hour, day or week. **Use in Analyze only** changes the sample and nothing else. The source table is never changed.

## Dashboards

![Editing a dashboard](docs/images/dashboard-edit.png)

A dashboard has one or more pages of items: charts, key numbers, tables, pivot tables, word clouds, maps and containers. Drag items to arrange them. Choose a bar, a point, a region or a cell to filter everything on the page. Data sets that are linked on a column filter each other.

[Sharing](docs/user-guide/sharing.md) covers view and edit access for other people, bookmarks, snapshots, galleries, and export to CSV, BigQuery or Cloud Storage.

## Flows

![A flow, from source tables to the data sets it writes](docs/images/flow.png)

A flow refreshes several published data sets in order. A wrangle that reads the output of another one waits for it. Draw a line between two to set any other order. **Run now** starts the flow, and **Schedule** runs it every hour, day or week. If one fails, those after it are skipped and the rest carry on.

## Optional features

All three are off until an administrator turns them on, on the Administration page or with a setting.

| Feature | What it does |
|---|---|
| [MCP Server](docs/user-guide/ai-assistants.md) | An MCP server at `/mcp`. Claude, ChatGPT and others can add data, wrangle it, publish data sets, build dashboards, make, run and schedule flows, and delete what they made, when you ask in plain words. The server also gives them [skills](docs/user-guide/ai-assistants.md#skills): guides for common and advanced tasks. Each person signs in with Google, and the assistant has only that person's access. It runs inside your own installation: see [AI assistants](docs/install.md#ai-assistants) in the install guide |
| [Embedding](docs/user-guide/embedding.md) | Shows a dashboard, or one item from it, inside another web application. Access is by a key in the code, or by a token your server signs, which can also limit the rows |
| [Language model](docs/user-guide/language-model.md) | Ask a question in search, suggest descriptions, and describe a wrangling step in words. Uses Claude, through the Claude API or Vertex AI |

![A dashboard inside another application](docs/images/embedded.png)

For the language model, set `WAYFINDER_LLM_PROVIDER` to `anthropic`, with `ANTHROPIC_API_KEY`, or to `vertex` for Claude on Vertex AI in the query project. Install the extra with `pip install -e "backend[llm]"`. The model sees metadata only: names, descriptions, tags, column types and the most common values of each column. It never sees whole rows. An AI assistant connected through MCP can read rows, because the person asked it to.

## How it works

| Part | What it does |
|---|---|
| Samples | Copies a random sample (1 million rows by default) of each data set into a working dataset, then computes statistics, histograms and type hints for each column |
| Metadata | Stored in SQLite locally, or Cloud SQL for PostgreSQL on Cloud Run. Your data stays in BigQuery and Cloud Storage |
| Cloud Storage files | Read as BigQuery external tables (BigLake for Iceberg) in the working dataset. CSV, JSON, Parquet, ORC, Avro and Iceberg |
| Publishing | Dataform, in a repository Wayfinder creates (no Git remote) |

Wayfinder creates one working dataset per BigQuery location, named `wayfinder_work_<location>`, in the query project. It holds samples, external tables and uploaded files. Published tables go to `wayfinder_out_<location>`.

## Requirements

- Python 3.11 or later. On a Mac the built-in `python3` is 3.9, so install a newer one with `brew install python@3.12`.
- Node.js 20 or later
- A Google Cloud project with BigQuery enabled
- Google credentials: run `gcloud auth application-default login`

Your account needs BigQuery Data Viewer on the source datasets, and BigQuery Job User plus BigQuery Data Editor (or dataset create rights) on the query project.

## Run it

Backend:

```bash
cd backend
python3.12 -m venv .venv && source .venv/bin/activate
pip install --upgrade pip
pip install -e ".[dev]"
export WAYFINDER_GCP_PROJECT=my-project
uvicorn wayfinder.api:app --reload --port 8000
```

Frontend (in a second terminal):

```bash
cd frontend
npm install
npm run dev
```

Open http://localhost:5173, choose **+ Data set**, and pick a BigQuery table, a Cloud Storage file or a file from your computer.

## Users and sign-in

By default Wayfinder has one local user, who is the administrator. Set `WAYFINDER_AUTH=google` to let people sign in with their Google accounts:

- Wayfinder reads BigQuery and Cloud Storage with each user's own Google access, so each user sees only the projects, datasets and buckets that GCP IAM already lets them read.
- Each user has their own library, dashboards and wrangling steps, and their own working and output datasets (`wayfinder_work_u<id>_<location>`), which Wayfinder's service account creates and makes writable by that user and by Dataform.
- Users named in `WAYFINDER_ADMIN_EMAILS` are administrators. If none are named, the first user to sign in is. Administrators open **Administration** (gear icon) to change the Google Cloud settings below and manage users.
- `WAYFINDER_ALLOWED_DOMAINS` limits sign-in to your email domains.
- Every query job carries the label `wayfinder_user=u<id>`, so BigQuery billing can be split by user.
- Dataform publishes data sets as its own service account. Wayfinder first checks that the user can read the source.

Users need BigQuery Job User on the query project and read access to the data they use.

External tables over Google Sheets or Drive files also need Google Drive access. Wayfinder asks for read-only Drive access at sign-in; users who signed in before this was added sign out and in again. The sheet must be shared with the user. Publishing from such a table also needs the sheet shared with the Dataform service account. Without Google sign-in, Wayfinder uses its own credentials with Drive read access; for local gcloud credentials, run `gcloud auth application-default login --scopes=openid,https://www.googleapis.com/auth/userinfo.email,https://www.googleapis.com/auth/cloud-platform,https://www.googleapis.com/auth/drive.readonly`.

## Dataform setup

`deploy/install.sh` does this for you. For a manual installation, publishing needs these steps once per project. Dataform runs workflows as a service account ([strict act-as mode](https://cloud.google.com/dataform/docs/strict-act-as-mode)).

1. Enable the Dataform API.
2. Create a service account, for example `wayfinder-dataform@my-project.iam.gserviceaccount.com`. Give it BigQuery Job User on the project, BigQuery Data Editor on the project (or on the `wayfinder_out_*` datasets), and BigQuery Data Viewer on the source datasets.
3. Give your own account Dataform Editor, and Service Account User on that service account.
4. Give the Dataform service agent (`service-<project number>@gcp-sa-dataform.iam.gserviceaccount.com`) Service Account Token Creator on that service account.
5. Set `WAYFINDER_DATAFORM_SERVICE_ACCOUNT` to its email.

## Install on Cloud Run

`deploy/install.sh` installs Wayfinder in your own Google Cloud project: Cloud Run, Cloud SQL for PostgreSQL, Secret Manager, two service accounts and the IAM bindings. See [docs/install.md](docs/install.md).

```bash
deploy/install.sh --project my-project --admin-email you@example.com --domain example.com --grant-domain example.com
```

## Settings

Administrators can change the Google Cloud settings on the Administration page. Saved values replace these environment variables.

| Variable | Default | Meaning |
|---|---|---|
| `WAYFINDER_GCP_PROJECT` | none | Project that runs queries and holds working datasets |
| `WAYFINDER_SOURCE_PROJECTS` | query project | Comma-separated projects listed first in Add data |
| `WAYFINDER_SAMPLE_ROWS` | 1000000 | Rows sampled per dataset |
| `WAYFINDER_WORK_DATASET_PREFIX` | `wayfinder_work` | Prefix for working datasets |
| `WAYFINDER_META_DB` | `wayfinder.db` | SQLite metadata file |
| `WAYFINDER_DATABASE_URL` | none | Postgres URL for the metadata, instead of SQLite. Needed on Cloud Run |
| `WAYFINDER_AUTH` | `none` | `google` turns on Google sign-in |
| `WAYFINDER_GOOGLE_CLIENT_ID`, `WAYFINDER_GOOGLE_CLIENT_SECRET` | none | OAuth web client for sign-in |
| `WAYFINDER_SECRET_KEY` | none | Random string that encrypts stored Google refresh tokens |
| `WAYFINDER_PUBLIC_URL` | request address | Address users reach Wayfinder at. Sign-in redirects to `<url>/api/auth/callback` |
| `WAYFINDER_ADMIN_EMAILS` | none | Comma-separated administrators |
| `WAYFINDER_ALLOWED_DOMAINS` | any | Comma-separated email domains that may sign in |
| `WAYFINDER_STATIC_DIR` | none | Built front end for the backend to serve (set in the container) |
| `WAYFINDER_BIGLAKE_CONNECTION` | none | `project.location.connection` for Iceberg and BigLake tables |
| `WAYFINDER_DATAFORM_SERVICE_ACCOUNT` | none | Service account Dataform runs as. Needed for publishing |
| `WAYFINDER_DATAFORM_REGION` | `europe-west2` | Region of the Dataform repository |
| `WAYFINDER_DATAFORM_REPOSITORY` | `wayfinder` | Dataform repository id |
| `WAYFINDER_OUTPUT_DATASET_PREFIX` | `wayfinder_out` | Prefix for datasets that hold published data sets |
| `WAYFINDER_LLM_PROVIDER` | off | `anthropic` (Claude API) or `vertex` (Claude on Vertex AI) turns on the language-model features |
| `WAYFINDER_LLM_MODEL` | `claude-opus-5-5` | Model id |
| `WAYFINDER_LLM_VERTEX_REGION` | `global` | Vertex AI region for Claude |
| `ANTHROPIC_API_KEY` | none | Claude API key, for `anthropic` |
| `WAYFINDER_MCP` | off | `on` turns on the MCP server at `/mcp` |
| `WAYFINDER_EMBEDDING` | off | `on` lets dashboards be embedded |
| `WAYFINDER_EMBED_ORIGINS` | none | Comma-separated sites that may show an embedded dashboard, such as `https://intranet.example.com` |

## Tests

```bash
cd backend && pytest
```

End-to-end acceptance tests drive the app in a browser with Playwright. They run in local mode with no Google Cloud account, or against your own BigQuery project as a least-privilege service account. See [e2e/README.md](e2e/README.md) and the criteria in [e2e/ACCEPTANCE.md](e2e/ACCEPTANCE.md).

## Local mode

Set `WAYFINDER_WAREHOUSE=local` to run Wayfinder on DuckDB instead of BigQuery (`pip install -e "backend[local]"`). BigQuery SQL is translated with sqlglot, `gs://bucket/path` is read from `WAYFINDER_LOCAL_GCS_DIR/bucket/path`, and publishing runs in DuckDB instead of Dataform. `WAYFINDER_LOCAL_SEED` names a BigQuery SQL script to load at start-up, for example `e2e/seed/seed.sql`. Local mode is for tests and for trying Wayfinder out. It is not a full BigQuery emulator.

## Licence

Apache 2.0. See [LICENSE](LICENSE).
