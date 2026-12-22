# Acceptance criteria

Each criterion is checked by the end-to-end test whose title starts with its ID. A criterion is met when its test passes. Unless marked, a test runs in both local and BigQuery mode.

Seed data: `wayfinder_e2e.rides` (1,200 rides in 5 cities), `wayfinder_e2e.cities` (7 rows), the view `wayfinder_e2e.london_rides` (480 rows) and `gs://<bucket>/e2e/talks.csv` (6 rows, text with quoted line breaks). See `seed/seed.sql`.

## Library

| ID | Criterion | Test file |
|---|---|---|
| CAT-01 | Lists registered data sets with description, rows and columns | `01-library.spec.ts` |
| CAT-02 | The Source facet filters the cards to one source type | `01-library.spec.ts` |
| CAT-03 | Search finds data sets by column name | `01-library.spec.ts` |
| CAT-04 | Preview shows the first 10 rows with every column | `01-library.spec.ts` |
| CAT-05 | Quick look shows data set info, column profiles and related data sets | `01-library.spec.ts` |
| CAT-06 | Tags can be added, used as a facet and removed | `01-library.spec.ts` |
| CAT-07 | The rows range filter and sort order work | `01-library.spec.ts` |
| CAT-08 | A data set can be removed and added again as a BigQuery table | `01-library.spec.ts` |
| CAT-09 | A CSV file on Cloud Storage is registered with its header names | `01-library.spec.ts` |
| CAT-10 | A missing Cloud Storage file gives a readable error | `01-library.spec.ts` |
| CAT-11 | The BigQuery dataset picker lists the seed dataset | `01-library.spec.ts` |
| CAT-12 | The Library and quick look fit the window, even with long names | `13-library-fit.spec.ts` |
| CAT-13 | Pick a data set, then the tables in it | `14-add-data.spec.ts` |
| CAT-14 | Browse a bucket and pick a file | `14-add-data.spec.ts` |
| CAT-15 | The Library opens on recently viewed and most popular data sets, with View all | `15-library-home.spec.ts` |
| CAT-16 | Select data sets and remove them in bulk | `17-library-tools.spec.ts` |
| CAT-17 | Create a data set from a file upload | `17-library-tools.spec.ts` |
| CAT-18 | Search suggestions as you type | `17-library-tools.spec.ts` |
| CAT-19 | Choose a project from the list or type any project ID | `14-add-data.spec.ts` |
| AUTH-01 | Sign-in page offers Google sign-in | `17-library-tools.spec.ts` |
| PAR-01 | Adding a partitioned table offers to read only the latest partition | `22-partitions.spec.ts` |
| PAR-02 | The Quick Look changes between every partition and the latest | `22-partitions.spec.ts` |
| PAR-03 | A table with a copy for each day is read, sampled and published from its latest day (BigQuery mode) | `22-partitions.spec.ts` |

## Analyze

| ID | Criterion | Test file |
|---|---|---|
| EXP-01 | Shows row and column counts and a tile for every column | `02-analyze.spec.ts` |
| EXP-02 | Tiles chart each column by type | `02-analyze.spec.ts` |
| EXP-03 | Clicking a value filters every tile and can be undone | `02-analyze.spec.ts` |
| EXP-04 | Clicking a histogram bar filters by a range | `02-analyze.spec.ts` |
| EXP-05 | The detail panel shows statistics, a box plot and the value list | `02-analyze.spec.ts` |
| EXP-06 | The toolbar filters by name and type, and hidden and favourite columns work | `02-analyze.spec.ts` |
| EXP-07 | Columns can be sorted by their relationship to one column | `02-analyze.spec.ts` |
| EXP-08 | The chart builds, changes and saves a chart | `02-analyze.spec.ts` |
| EXP-09 | The table view lists every column with its statistics | `02-analyze.spec.ts` |

## Wrangle: columns, steps and publishing

| ID | Criterion | Test file |
|---|---|---|
| TRN-01 | The grid shows the sample with each column's type | `03-wrangle.spec.ts` |
| TRN-02 | A quick transform changes values and Undo removes it | `03-wrangle.spec.ts` |
| TRN-03 | Add column previews and adds a SQL expression | `03-wrangle.spec.ts` |
| TRN-04 | A bad SQL expression shows the warehouse error and adds no step | `03-wrangle.spec.ts` |
| TRN-05 | The find and replace editor changes text values | `03-wrangle.spec.ts` |
| TRN-06 | Filtering on a grid value then Delete rows removes those rows | `03-wrangle.spec.ts` |
| TRN-07 | Steps can be reordered and deleted, and the SQL is shown | `03-wrangle.spec.ts` |
| TRN-08 | Use in Analyze only applies the steps to the sample used by Analyze | `03-wrangle.spec.ts` |
| TRN-09 | Publish data set runs the steps on the full table and adds it to the Library | `03-wrangle.spec.ts` |
| TRN-10 | A published data set can be refreshed now or on a schedule | `03-wrangle.spec.ts` |
| WRG-01 | The Wrangles tab starts a wrangle from a data set, and lists it before it is published | `23-wrangles.spec.ts` |
| WRG-02 | A published wrangle shows its last run, and can be refreshed, scheduled and opened | `23-wrangles.spec.ts` |

## Wrangle: shape and suggestions

| ID | Criterion | Test file |
|---|---|---|
| SHP-01 | Remove duplicates keeps one row per key and reports how many went | `06-wrangle-shape.spec.ts` |
| SHP-02 | Aggregate makes one row per group with the measures | `06-wrangle-shape.spec.ts` |
| SHP-03 | Split into rows makes a row for each part | `06-wrangle-shape.spec.ts` |
| SHP-04 | A validation rule keeps passing rows and counts the failures | `06-wrangle-shape.spec.ts` |
| SHP-05 | JSON text is suggested for flattening and becomes one column per field | `06-wrangle-shape.spec.ts` |
| SHP-06 | A text column that holds numbers gets a type suggestion | `06-wrangle-shape.spec.ts` |
| SHP-07 | Predict fills missing values with BigQuery AI.PREDICT (local mode: the option is hidden) | `06-wrangle-shape.spec.ts` |
| SHP-08 | Extract from text pulls a described value out of text with BigQuery AI.GENERATE (local mode: the option is hidden) | `06-wrangle-shape.spec.ts` |
| SHP-09 | Join adds columns from another data set, matched on a key | `06-wrangle-shape.spec.ts` |
| SHP-10 | Enrich text adds TF-IDF key terms, and model-based enrichments need BigQuery | `06-wrangle-shape.spec.ts` |

## Dashboards

| ID | Criterion | Test file |
|---|---|---|
| DSC-01 | A new dashboard from the Library starts with a summary and a table | `04-dashboards.spec.ts` |
| DSC-02 | The dashboard is listed in the Library and in the data set's quick look | `04-dashboards.spec.ts` |
| DSC-03 | A chart item is added and clicking a bar filters the whole page | `04-dashboards.spec.ts` |
| DSC-04 | The Filter by panel filters by a value | `04-dashboards.spec.ts` |
| DSC-05 | The table sorts and pages | `04-dashboards.spec.ts` |
| DSC-06 | A pivot table cell filters the page | `04-dashboards.spec.ts` |
| DSC-07 | Clicking a word filters the page | `04-dashboards.spec.ts` |
| DSC-08 | Items can be edited, moved, maximised and removed | `04-dashboards.spec.ts` |
| DSC-09 | The page layout and pages can be changed | `04-dashboards.spec.ts` |
| DSC-10 | A second data set gets its own items and filters | `04-dashboards.spec.ts` |
| DSC-11 | Analyze's Add to dashboard puts the chart on a dashboard page | `04-dashboards.spec.ts` |

## Dashboards: charts, layout and filters

| ID | Criterion | Test file |
|---|---|---|
| DSC-20 | A pie chart shows each city's share and filters on click | `11-charts.spec.ts` |
| DSC-21 | A box plot shows the spread of price for each city | `11-charts.spec.ts` |
| DSC-22 | Dragging across a timeline filters to the date range | `11-charts.spec.ts` |
| DSC-23 | Linking two data sets makes a filter on one filter the other | `12-layout.spec.ts` |
| DSC-24 | A tabbed container holds items in tabs | `12-layout.spec.ts` |
| DSC-25 | Items can be dragged to a new place and into a container | `12-layout.spec.ts` |
| DSC-26 | An item dropped beside another shares its row, up to the items per row | `12-layout.spec.ts` |
| DSC-27 | A typed range filters numbers and dates; the panel shows rows left | `16-filter-by.spec.ts` |
| DSC-28 | Values: filter, select all matches, and a values view for numbers | `16-filter-by.spec.ts` |
| DSC-29 | Charts from an assistant or an earlier version keep their settings when edited | `11-charts.spec.ts` |

## Insights

| ID | Criterion | Test file |
|---|---|---|
| ANL-01 | Forecast shows the history and the forecast with an interval (BigQuery mode) | `10-insights.spec.ts` |
| ANL-02 | Anomalies checks the latest periods (BigQuery mode) | `10-insights.spec.ts` |
| ANL-03 | Key drivers explains how filtered rows differ from the rest (BigQuery mode) | `10-insights.spec.ts` |
| ANL-04 | Outliers by group finds the groups far from the others | `10-insights.spec.ts` |

## Share

| ID | Criterion | Test file |
|---|---|---|
| SHR-01 | A bookmark keeps the page filters and reopens them | `08-share.spec.ts` |
| SHR-02 | An item snapshot is saved and shown | `08-share.spec.ts` |
| SHR-03 | A whole-page snapshot and a gallery of both | `08-share.spec.ts` |
| SHR-04 | Filtered rows download as CSV | `08-share.spec.ts` |
| SHR-05 | Filtered rows export to a new BigQuery table | `08-share.spec.ts` |

## Flows, and filters on the tabs

| ID | Criterion | Test file |
|---|---|---|
| FLT-01 | Wrangles are filtered by name, status, source, last run, schedule, flow and number of steps | `24-list-filters.spec.ts` |
| FLT-02 | Dashboards are filtered by data set, when they changed and number of pages | `24-list-filters.spec.ts` |
| FLT-03 | Flows are filtered by last run, schedule and wrangle | `24-list-filters.spec.ts` |
| FLT-04 | The page of a flow keeps the tabs, with their counts | `24-list-filters.spec.ts` |
| FLW-01 | The Flows tab makes a flow and adds published wrangles, in the order of their data | `21-flows.spec.ts` |
| FLW-02 | A wrangle can wait for others, by a line or by ticking them | `21-flows.spec.ts` |
| FLW-03 | Run now runs the wrangles in order and records the run | `21-flows.spec.ts` |
| FLW-04 | A flow can run on a schedule | `21-flows.spec.ts` |
| FLW-05 | The diagram shows which wrangle failed and why, and which were skipped | `21-flows.spec.ts` |
| FLW-06 | A flow can be renamed, described, changed and deleted | `21-flows.spec.ts` |

## Embedding

| ID | Criterion | Test file |
|---|---|---|
| EMB-01 | Embedding is off until an administrator turns it on and lists the sites | `19-embed.spec.ts` |
| EMB-02 | A whole dashboard shows in another application, and viewers can filter it | `19-embed.spec.ts` |
| EMB-03 | One item can be embedded on its own, with a filter that viewers cannot remove | `19-embed.spec.ts` |
| EMB-04 | A token signed by the other application limits the rows that a viewer sees | `19-embed.spec.ts` |
| EMB-05 | A token with the wrong signature or no expiry is refused | `19-embed.spec.ts` |
| EMB-06 | Turning an embed off stops it everywhere | `19-embed.spec.ts` |
| EMB-07 | Only the listed sites may show an embedded dashboard | `19-embed.spec.ts` |
| EMB-08 | The address in the code opens on its own, without a sign-in | `19-embed.spec.ts` |

## AI assistants

| ID | Criterion | Test file |
|---|---|---|
| MCP-01 | Assistants cannot connect until an administrator turns it on | `20-assistants.spec.ts` |
| MCP-02 | The assistants page gives the address to connect to | `20-assistants.spec.ts` |
| MCP-03 | An assistant wrangles a data set, and the steps show in Wrangle | `20-assistants.spec.ts` |
| MCP-04 | An assistant builds a dashboard that opens in Wayfinder | `20-assistants.spec.ts` |
| MCP-05 | An assistant deletes a dashboard and a published data set, but not one in use or a source table | `20-assistants.spec.ts` |
| MCP-06 | The server gives assistants its skills | `20-assistants.spec.ts` |

## Administration

| ID | Criterion | Test file |
|---|---|---|
| ADM-01 | An administrator sees the settings, the users and the installation | `07-admin.spec.ts` |
| ADM-02 | A saved setting stays until it is reset to the default | `07-admin.spec.ts` |
| ADM-03 | A setting that cannot work is refused with the reason | `07-admin.spec.ts` |
| ADM-04 | The MCP server's address shows, ready to copy, while the server is on | `07-admin.spec.ts` |

## Language model

| ID | Criterion | Test file |
|---|---|---|
| LLM-01 | The features are hidden when no model is set | `09-assist.spec.ts` |
| LLM-02 | Ask opens Analyze with the suggested filters | `09-assist.spec.ts` |
| LLM-03 | Suggested changes can be added to the steps | `09-assist.spec.ts` |
| LLM-04 | A suggested description can be edited and saved | `09-assist.spec.ts` |

## User guide

| ID | Criterion | Test file |
|---|---|---|
| HLP-01 | The help button opens the user guide for the current screen | `18-help.spec.ts` |

## Permissions (BigQuery mode only)

| ID | Criterion | Test file |
|---|---|---|
| PRM-01 | The account sees the seed dataset but not the private one | `05-permissions.spec.ts` |
| PRM-02 | Registering a table the account cannot read shows Access Denied | `05-permissions.spec.ts` |
| PRM-03 | Registering a file in a bucket the account cannot read names the missing permission | `05-permissions.spec.ts` |
| PRM-04 | A query against the private dataset is refused, not run | `05-permissions.spec.ts` |
