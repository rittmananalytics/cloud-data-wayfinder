# Wayfinder end-to-end tests

Playwright tests that drive Wayfinder in a real browser and check each feature against its acceptance criteria. The criteria are listed in [ACCEPTANCE.md](ACCEPTANCE.md). Each test's title starts with its criterion ID.

## Two modes

| Mode | Needs | What it proves |
|---|---|---|
| `local` | Python, Node | The UI and the API work end to end. Wayfinder runs on DuckDB with the same seed data, and publishing runs locally instead of through Dataform. |
| `bigquery` | A Google Cloud project set up with `setup/gcp-setup.sh` | The same tests pass against real BigQuery, Cloud Storage and Dataform, running as a least-privilege service account. The permission tests (PRM) also check that the account is refused where it has no access. |

Both modes use the seed in `seed/seed.sql` and `seed/files/talks.csv`, so the expected counts are the same.

## Run in local mode

```bash
pip install -e "backend[local]"
(cd frontend && npm install)
cd e2e && npm install && npx playwright install chromium
npm run test:local
```

Playwright starts the backend (port 8100) and the frontend (port 5180) itself. The HTML report is in `playwright-report/` (`npm run report`).

## Run against BigQuery

1. Set up the project once. This needs Owner, or IAM and BigQuery admin rights:

   ```bash
   ./setup/gcp-setup.sh --project my-project --location EU \
     --developer you@example.com --github-repo owner/wayfinder
   ```

   `--developer` lets you run the suite as the test service account. `--github-repo` sets up Workload Identity Federation for GitHub Actions. If you rename the repository, run the script again with the new name. Leave either out if you don't need it. The script prints the settings to use.

2. Sign in as the test service account and run the suite:

   ```bash
   gcloud auth application-default login --impersonate-service-account=wayfinder-e2e-runner@my-project.iam.gserviceaccount.com
   cd e2e
   E2E_PROJECT=my-project E2E_BUCKET=my-project-wayfinder-e2e E2E_LOCATION=EU \
     E2E_DATAFORM_SERVICE_ACCOUNT=wayfinder-e2e-dataform@my-project.iam.gserviceaccount.com \
     npm run test:bq
   ```

The suite writes only to its own datasets (`wayfinder_e2e_work_*` and `wayfinder_e2e_out_*`) and the Dataform repository `wayfinder-e2e`. Output tables expire after a day.

## Screenshots for the user guide

`docs-shots/` holds a script that takes the screenshots in `docs/images` from the local seed data. It is not part of the test run.

```bash
cd e2e
npx playwright test -c playwright.docs.config.ts
```

Check the images before you commit them.

## Settings

| Variable | Default | Meaning |
|---|---|---|
| `E2E_MODE` | `local` | `local` or `bigquery` |
| `E2E_PROJECT` | `wayfinder-local` | Project that holds `wayfinder_e2e` and runs queries |
| `E2E_LOCATION` | `EU` | BigQuery location of the seed data |
| `E2E_BUCKET` | `wayfinder-e2e-local` | Bucket holding `e2e/talks.csv` |
| `E2E_DATAFORM_SERVICE_ACCOUNT` | | Service account Dataform runs as (BigQuery mode) |
| `E2E_DATAFORM_REGION` | `europe-west2` | Region of the Dataform repository |
| `E2E_PYTHON` | `backend/.venv/bin/python` | Python that runs the backend |
| `E2E_API_PORT`, `E2E_WEB_PORT` | `8100`, `5180` | Ports for the test servers |

## In GitHub Actions

`.github/workflows/e2e.yml` runs the backend unit tests and the local-mode suite on every push and pull request. The BigQuery job runs only when the repository has the variables printed by the setup script, and never for pull requests from forks. Reports are kept as workflow artifacts for 14 days.
