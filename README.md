# Cloud Data Wayfinder

Open-source data discovery for BigQuery and Google Cloud Storage, inspired by Oracle Big Data Discovery.

Cloud Data Wayfinder ("Wayfinder" for short) lets you find, profile, explore, prepare and present data held in BigQuery tables and views, and in CSV, JSON, Parquet, ORC, Avro and Iceberg files on Cloud Storage. Optional LLM features add natural-language search and suggestions; everything works without them.

Status: v1.5. Catalog, Explore, Transform, Discover, sharing and the optional LLM layer work. See [docs/release-notes.md](docs/release-notes.md) for what changed.

**User guide:** [docs/user-guide](docs/user-guide/index.md). The same guide opens in the app from the **?** button in the top bar, at the page for the screen you are on.

## How it works

| Part | What it does |
|---|---|
| Catalog | Registers BigQuery tables, views, GCS files and uploaded files (Excel, CSV, TSV, ZIP, GZIP). Profiles each one on a sample and lists them with search-as-you-type, facets and bulk remove |
| Profiling | Copies a random sample (default 1 million rows) into a working dataset, then computes per-attribute statistics, histograms, type hints and an information potential score |
| Metadata | Stored in SQLite locally, or Cloud SQL for PostgreSQL on Cloud Run. Your data stays in BigQuery and GCS |
| GCS files | Exposed as BigQuery external tables (BigLake for Iceberg) in the working dataset |

Wayfinder creates one working dataset per BigQuery location, named `wayfinder_work_<location>`, in the query project. It holds sample tables and external tables. You can delete it at any time; re-profiling recreates what is needed.

## Catalog

The Catalog opens on your recently viewed and most popular data sets. Search as you type across data sets, attributes, tags and projects, narrow the list with the Refine by panel, and click a card for its Quick Look: description, tags, attribute profiles and related data sets. **+ Data set** adds BigQuery tables and views, Cloud Storage files, or a file uploaded from your computer. See [Catalog](docs/user-guide/catalog.md) in the user guide.

![The Catalog](docs/images/catalog-overview.png)

## Explore

![Explore, refined to London rides](docs/images/explore.png)

Open a data set from the Catalog and choose Explore. Each attribute shows as a tile with a chart that suits its type. Click a value or a bar to refine; every tile updates. Click a tile name for statistics, a box plot and the value list. The relationship button sorts the other attributes by how much they tell you about the chosen one. Add up to four attributes to the scratchpad to build a chart, then save it. Explore queries run on the sample table made during profiling.

### Analyze

With BigQuery, **Analyze** in Explore runs BigQuery's AI functions on the sample, with the current refinements. None of them needs a model to be trained first.

- **Forecast**: a measure (records, or the sum or average of a number) by day, week, month, quarter or year, forecast ahead with `AI.FORECAST` and a 90% prediction interval.
- **Anomalies over time**: `AI.DETECT_ANOMALIES` checks the latest quarter of the periods against the ones before them and marks the outliers.
- **Outliers by group**: finds the values of any attribute, such as a supplier, whose measure is far from the others (robust z-score). It needs no AI function, so it also runs in local mode.
- **Key drivers**: `AI.KEY_DRIVERS` finds the segments (combinations of up to 6 attributes) that explain the difference between the refined records and the rest, or between records after and before a date.

## Transform

![Transform, with the data grid and the transform script](docs/images/transform.png)

Choose Transform from Explore or the Catalog. The data grid shows the sample after your script. Open a column's menu for quick transforms (change type, trim, case, round, truncate or extract dates, delete) or an editor (group values, bin numbers, split, find and replace, fill missing values, convert with a format, rename). **Add attribute** opens the transformation editor for any BigQuery SQL expression, with function and attribute lists. Click a grid value to refine, then **Delete records** or **Keep records**.

Steps that change the shape of the data:

| Step | Where | What it does |
|---|---|---|
| Flatten | Column menu of a record, JSON or JSON text attribute | One attribute per field. Wayfinder reads the fields from sampled values. |
| Unnest / Split into records | Column menu of a list or text attribute | One record per list item or text part, with an optional position. |
| Remove duplicates | Toolbar | Keeps one record per key: any, or the first or last by an attribute. |
| Aggregate | Toolbar | One record per group, with count, count distinct, sum, average, minimum and maximum. |
| Validation rule | Toolbar | Keeps records that pass. **Create data set** also writes the records that fail, with the rule name, to a table ending in `_errors`. |
| Predict | Toolbar or column menu (BigQuery only) | Fills missing values, or adds a new attribute, with BigQuery `AI.PREDICT`. No model training is needed. The sample's predictions are saved to a work table for 7 days, so previews do not run the prediction again. `AI.PREDICT` is in Preview at Google and is charged as a query. |
| Extract from text | Toolbar or column menu (BigQuery only) | Pulls a value out of text, described in words (such as "customer name"), with BigQuery `AI.GENERATE`. Fills missing values of another attribute or adds a new one. |
| Join | Toolbar | Adds attributes from another Catalog data set, matched on up to four keys. Keeps all records here, matching only, or all from both. |
| Enrich text | Toolbar or column menu | Key terms (TF-IDF in SQL), or with BigQuery `AI.GENERATE` (BigQuery only): language, sentiment with a score, and places with country and a map point. |

**Suggestions** above the grid lists steps found by checking the sample, with no AI: text columns that hold numbers, dates or true/false words (common in CSV files), whitespace, case differences, JSON text, records and lists, empty attributes and duplicate records. **Apply** adds the step; **Open** starts its editor.

Each step is compiled to BigQuery SQL, one CTE per step. **Preview** runs the script on the sample and highlights what changes. The script panel lists the steps, with edit, reorder, delete and undo.

- **Commit to project (sample)** writes the script's output over the sample, so Explore shows the transformed data. The source table is not changed.
- **Create data set** writes the script as a Dataform SQLX file to `definitions/wayfinder/<name>.sqlx` in a Wayfinder Dataform repository, runs it on the full source table, and adds the output table (in `wayfinder_out_<location>`) to the Catalog when the run finishes.
- **Refresh schedule** reruns the latest SQLX for a created data set now, or every hour, day or week. On Cloud Run each schedule has a Cloud Scheduler job that calls Wayfinder at the set time.

### Dataform setup

Dataform runs workflows as a service account ([strict act-as mode](https://cloud.google.com/dataform/docs/strict-act-as-mode)). Once per project:

1. Enable the Dataform API.
2. Create a service account, for example `wayfinder-dataform@my-project.iam.gserviceaccount.com`, and give it BigQuery Job User on the project, BigQuery Data Editor on the project (or on the `wayfinder_out_*` datasets), and BigQuery Data Viewer on the source datasets.
3. Give your own account Dataform Editor and Service Account User on that service account.
4. Give the Dataform service agent (`service-<project number>@gcp-sa-dataform.iam.gserviceaccount.com`) Service Account Token Creator on that service account.
5. Set `WAYFINDER_DATAFORM_SERVICE_ACCOUNT` to its email.

Wayfinder creates the repository (no Git remote) and a `wayfinder` workspace on first use.

## Discover

![A Discover page with a chart, a pivot table and a tag cloud](docs/images/discover.png)

A project groups one or more data sets with a set of pages. Create one from the **Projects** tab in the Catalog, or with **New project with this data set** in a data set's quick look. A new project starts with one page holding a record count and a results table.

Each page is a set of rows of components, with up to one, two or three per row (Layout). The components: chart (column, bar, line, area, scatter, pie, box plot and timeline), summary bar, results table, pivot table, tag cloud, map and container. Drag across a timeline to refine to a date range. Use **Add component** to pick a type, a data set and its settings. Each component can be edited, maximised or removed. Drag a component by its title bar onto the left or right edge of another to put them side by side (the row's components shrink to share its width), or onto its top or bottom half to start a new row. The arrow buttons swap neighbours. Add, rename and delete pages with the tabs at the bottom.

A **container** holds other components, either in tabs or stacked in one column. Add a component to it with its plus button, or drag one onto a tab. Containers cannot hold other containers.

**Links** join two data sets in a project on a key, such as `city` in rides and in cities. Set them in **Data sets** on the page toolbar; the editor suggests an attribute both data sets share. A refinement on one linked data set then refines the other to the records whose key matches. Links work one step at a time: if A links to B and B links to C, a refinement on A does not reach C. Linked data sets must be in the same location.

Refine from the **Refine by** panel or by clicking a bar, point, map region, word, table cell or pivot cell. Refinements show as chips above the page and apply to every component on the same data set. They are kept in the page URL, so a refined view can be bookmarked.

In Explore, **Add to Discover page** on the scratchpad saves the current chart to a page in any project that uses the data set.

### Share

- **Bookmarks** save a page with its refinements. Open one from the Bookmarks tab, or copy its link.
- **Snapshots** save a picture of one component (camera icon) or the whole page, with a title, a comment and the refinements at the time.
- **Galleries** put snapshots in order with a caption each. Print a gallery to PDF from its viewer.
- **Export** writes the refined records of a data set's sample to a CSV download (up to 200,000 rows), a new BigQuery table, or Cloud Storage files (CSV or Parquet).
- **Share** (with Google sign-in on) gives other users view or edit access to a project. It appears under **Shared with me** in their Catalog. Queries run with the recipient's own Google access, so Wayfinder gives them read access to the project's sample tables only for data sets whose source they can already read, and warns about the rest. Editors can change pages, bookmarks, snapshots and galleries; only the owner can rename, delete, share or change the project's data sets.

## Language-model features (optional)

Wayfinder works fully without a language model. An administrator can turn these on:

- **Ask** in the Catalog: type a question in plain words. The model picks a data set and refinements, and **Explore** opens with them applied.
- **Describe a change** in Transform: the model proposes steps. Each step is compiled before it is shown; preview it, then add it.
- **Suggest description** in a data set's quick look: a description, tags and notes on unclear attributes, to edit before saving.

The model sees metadata only: data set names, descriptions and tags, attribute names and types, and the most common values of each attribute. It never sees whole records. Answers that name unknown data sets or attributes, or steps that do not compile, are dropped.

Set `WAYFINDER_LLM_PROVIDER` (or **Language model** on the Administration page) to `anthropic` for the Claude API, with `ANTHROPIC_API_KEY` set, or `vertex` for Claude on Vertex AI in the query project. The default model is `claude-opus-5-5`. Install the extra with `pip install -e "backend[llm]"`.

See [docs/release-notes.md](docs/release-notes.md) for what each version includes.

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

Open http://localhost:5173, choose **+ Data set**, and register a BigQuery dataset, table or GCS path.

## Users and sign-in

By default Wayfinder has one local user, who is the administrator. Set `WAYFINDER_AUTH=google` to let people sign in with their Google accounts:

- Wayfinder reads BigQuery and Cloud Storage with each user's own Google access, so each user sees only the projects, datasets and buckets that GCP IAM already lets them read.
- Each user has their own catalog, projects and Transform scripts, and their own working and output datasets (`wayfinder_work_u<id>_<location>`), which Wayfinder's service account creates and makes writable by that user and by Dataform.
- Users named in `WAYFINDER_ADMIN_EMAILS` are administrators. If none are named, the first user to sign in is. Administrators open **Administration** (gear icon) to change the Google Cloud settings below and manage users.
- `WAYFINDER_ALLOWED_DOMAINS` limits sign-in to your email domains.
- Every query job carries the label `wayfinder_user=u<id>`, so BigQuery billing can be split by user.
- Dataform still runs "Create data set" as its own service account. Wayfinder first checks the user can read the source.

Users need BigQuery Job User on the query project and read access to the data they use.

External tables over Google Sheets or Drive files also need Google Drive access. Wayfinder asks for read-only Drive access at sign-in; users who signed in before this was added sign out and in again. The sheet must be shared with the user. "Create data set" from such a table also needs the sheet shared with the Dataform service account. Without Google sign-in, Wayfinder uses its own credentials with Drive read access; for local gcloud credentials, run `gcloud auth application-default login --scopes=openid,https://www.googleapis.com/auth/userinfo.email,https://www.googleapis.com/auth/cloud-platform,https://www.googleapis.com/auth/drive.readonly`.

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
| `WAYFINDER_SOURCE_PROJECTS` | query project | Comma-separated projects listed as sources |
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
| `WAYFINDER_DATAFORM_SERVICE_ACCOUNT` | none | Service account Dataform runs as. Needed for Create data set |
| `WAYFINDER_DATAFORM_REGION` | `europe-west2` | Region of the Dataform repository |
| `WAYFINDER_DATAFORM_REPOSITORY` | `wayfinder` | Dataform repository id |
| `WAYFINDER_OUTPUT_DATASET_PREFIX` | `wayfinder_out` | Prefix for datasets that hold Create data set output |
| `WAYFINDER_LLM_PROVIDER` | off | `anthropic` (Claude API) or `vertex` (Claude on Vertex AI) turns on the language-model features |
| `WAYFINDER_LLM_MODEL` | `claude-opus-5-5` | Model id |
| `WAYFINDER_LLM_VERTEX_REGION` | `global` | Vertex AI region for Claude |
| `ANTHROPIC_API_KEY` | none | Claude API key, for `anthropic` |

## Tests

```bash
cd backend && pytest
```

End-to-end acceptance tests drive the app in a browser with Playwright. They run in local mode with no Google Cloud account, or against your own BigQuery project as a least-privilege service account. See [e2e/README.md](e2e/README.md) and the criteria in [e2e/ACCEPTANCE.md](e2e/ACCEPTANCE.md).

## Local mode

Set `WAYFINDER_WAREHOUSE=local` to run Wayfinder on DuckDB instead of BigQuery (`pip install -e "backend[local]"`). BigQuery SQL is translated with sqlglot, `gs://bucket/path` is read from `WAYFINDER_LOCAL_GCS_DIR/bucket/path`, and Create data set runs in DuckDB instead of Dataform. `WAYFINDER_LOCAL_SEED` names a BigQuery SQL script to load at start-up, for example `e2e/seed/seed.sql`. Local mode is for tests and for trying Wayfinder out. It is not a full BigQuery emulator.

## Licence

Apache 2.0. See [LICENSE](LICENSE).

Oracle and Big Data Discovery are trademarks of Oracle Corporation. Wayfinder is not affiliated with or endorsed by Oracle.
