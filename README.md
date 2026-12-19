# Wayfinder

Open-source data discovery for BigQuery and Google Cloud Storage, inspired by Oracle Big Data Discovery.

Wayfinder lets you find, profile, explore, prepare and present data held in BigQuery tables and views, and in CSV, JSON, Parquet, ORC, Avro and Iceberg files on Cloud Storage. Optional LLM features add natural-language search and suggestions; everything works without them.

Status: early development. The Catalog works. Explore, Transform (with Dataform) and Discover are next. See [docs/ui-feature-reference.md](docs/ui-feature-reference.md) for the full feature list.

## How it works

| Part | What it does |
|---|---|
| Catalog | Registers BigQuery tables, views and GCS files. Profiles each one on a sample and lists them with search and facets |
| Profiling | Copies a random sample (default 1 million rows) into a working dataset, then computes per-attribute statistics, histograms, type hints and an information potential score |
| Metadata | Stored in a local SQLite file. Your data stays in BigQuery and GCS |
| GCS files | Exposed as BigQuery external tables (BigLake for Iceberg) in the working dataset |

Wayfinder creates one working dataset per BigQuery location, named `wayfinder_work_<location>`, in the query project. It holds sample tables and external tables. You can delete it at any time; re-profiling recreates what is needed.

Screen mockups are in [docs/ui-feature-reference.md](docs/ui-feature-reference.md#screen-mockups).

## Explore

Open a data set from the Catalog and choose Explore. Each attribute shows as a tile with a chart that suits its type. Click a value or a bar to refine; every tile updates. Click a tile name for statistics, a box plot and the value list. The relationship button sorts the other attributes by how much they tell you about the chosen one. Add up to four attributes to the scratchpad to build a chart, then save it. Explore queries run on the sample table made during profiling.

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

## Settings

| Variable | Default | Meaning |
|---|---|---|
| `WAYFINDER_GCP_PROJECT` | none | Project that runs queries and holds working datasets |
| `WAYFINDER_SOURCE_PROJECTS` | query project | Comma-separated projects listed as sources |
| `WAYFINDER_SAMPLE_ROWS` | 1000000 | Rows sampled per dataset |
| `WAYFINDER_WORK_DATASET_PREFIX` | `wayfinder_work` | Prefix for working datasets |
| `WAYFINDER_META_DB` | `wayfinder.db` | SQLite metadata file |
| `WAYFINDER_BIGLAKE_CONNECTION` | none | `project.location.connection` for Iceberg and BigLake tables |

## Tests

```bash
cd backend && pytest
```

## Licence

Apache 2.0. See [LICENSE](LICENSE).

Oracle and Big Data Discovery are trademarks of Oracle Corporation. Wayfinder is not affiliated with or endorsed by Oracle.
