# Acceptance criteria

Each criterion is checked by the end-to-end test whose title starts with its ID. A criterion is met when its test passes. Unless marked, a test runs in both local and BigQuery mode.

Seed data: `wayfinder_e2e.rides` (1,200 rides in 5 cities), `wayfinder_e2e.cities` (7 rows), the view `wayfinder_e2e.london_rides` (480 rows) and `gs://<bucket>/e2e/talks.csv` (6 rows, text with quoted line breaks). See `seed/seed.sql`.

## Library

| ID | Criterion | Test file |
|---|---|---|
| LIB-01 | Shows a card for each data set, with description, source, rows and columns | `01-library.spec.ts` |
| LIB-02 | The Source filter keeps one kind of source and shows its choice | `01-library.spec.ts` |
| LIB-03 | The filter box finds data sets by column name | `01-library.spec.ts` |
| LIB-04 | Preview shows the first rows in the middle of the page, with a choice of how many | `01-library.spec.ts` |
| LIB-05 | The details open under the card and show facts, columns, first rows and related data sets | `01-library.spec.ts` |
| LIB-06 | Tags can be added, used as a filter and removed | `01-library.spec.ts` |
| LIB-07 | The size filter and Sort narrow and order the cards | `01-library.spec.ts` |
| LIB-08 | The Library opens on recent work, recently viewed and most popular data sets, and All shows the rest | `01-library.spec.ts` |
| LIB-09 | A pinned data set is in the menu on every page | `01-library.spec.ts` |
| LIB-10 | The page fits the window, even with long names | `01-library.spec.ts` |

## Add data

| ID | Criterion | Test file |
|---|---|---|
| ADD-01 | Choose a dataset, then the tables in it | `02-add-data.spec.ts` |
| ADD-02 | Add a table by its ID | `02-add-data.spec.ts` |
| ADD-03 | Choose a project from the list or type any project ID | `02-add-data.spec.ts` |
| ADD-04 | Browse a bucket and pick a file | `02-add-data.spec.ts` |
| ADD-05 | A missing Cloud Storage file gives a readable error | `02-add-data.spec.ts` |
| ADD-06 | Add a file from this computer | `02-add-data.spec.ts` |
| ADD-07 | Select data sets and remove them together | `02-add-data.spec.ts` |

## Analyze

| ID | Criterion | Test file |
|---|---|---|
| ANA-01 | Lists every column with its type, distribution and typical value | `03-analyze.spec.ts` |
| ANA-02 | The list can be searched, narrowed by type, hidden and favourited | `03-analyze.spec.ts` |
| ANA-03 | Columns can be sorted by how much they explain one column | `03-analyze.spec.ts` |
| ANA-04 | A number column shows its figures, a histogram and its middle half | `03-analyze.spec.ts` |
| ANA-05 | Clicking a value filters every column; the filter is in the address and can be removed | `03-analyze.spec.ts` |
| ANA-06 | Clicking a histogram bar filters to its range | `03-analyze.spec.ts` |
| ANA-07 | A chart is built as a sentence, drawn in another type, and saved | `03-analyze.spec.ts` |
| ANA-08 | Clicking part of a chart filters the data set, and a chart can be split | `03-analyze.spec.ts` |
| ANA-09 | The title changes data set, and Wrangle opens with the same filters | `03-analyze.spec.ts` |

## Filters

| ID | Criterion | Test file |
|---|---|---|
| FLT-01 | Filters are a trail that shows the rows left after each one | `04-filters.spec.ts` |
| FLT-02 | Number ranges are typed: between, at least or at most | `04-filters.spec.ts` |
| FLT-03 | A date range includes both ends | `04-filters.spec.ts` |
| FLT-04 | Numbers can be filtered by value, and missing values can be kept or left out | `04-filters.spec.ts` |
| FLT-05 | A long list of values can be searched and the matches ticked together | `04-filters.spec.ts` |

## Insights

| ID | Criterion | Test file |
|---|---|---|
| INS-01 | Outliers by group finds the groups far from the others | `05-insights.spec.ts` |
| INS-02 | In local mode the BigQuery insights are off and say why (local mode) | `05-insights.spec.ts` |
| INS-03 | Forecast shows the history and the forecast with an interval (BigQuery mode) | `05-insights.spec.ts` |
| INS-04 | Anomalies over time checks the latest periods (BigQuery mode) | `05-insights.spec.ts` |
| INS-05 | Key drivers explains how filtered rows differ from the rest (BigQuery mode) | `05-insights.spec.ts` |

## Wrangle: columns, steps and publishing

| ID | Criterion | Test file |
|---|---|---|
| WRG-01 | The grid shows the sample, and a heading opens a menu of steps for that column | `06-wrangle.spec.ts` |
| WRG-02 | A step changes the values, and Undo takes it away | `06-wrangle.spec.ts` |
| WRG-03 | Add column previews a formula, then adds it | `06-wrangle.spec.ts` |
| WRG-04 | A formula that fails shows the reason and adds no step | `06-wrangle.spec.ts` |
| WRG-05 | Find and replace changes text, and a step can be changed later | `06-wrangle.spec.ts` |
| WRG-06 | A value in the grid filters the rows, and Remove these rows deletes them | `06-wrangle.spec.ts` |
| WRG-07 | Steps can be moved and deleted, and their SQL shown | `06-wrangle.spec.ts` |
| WRG-08 | The columns can be shown as a list | `06-wrangle.spec.ts` |
| WRG-09 | Use in Analyze only shows the steps in Analyze without a new table | `06-wrangle.spec.ts` |
| WRG-10 | Publish runs the steps on the full table and adds the result to the Library | `06-wrangle.spec.ts` |
| WRG-11 | A published data set can be refreshed now or on a schedule | `06-wrangle.spec.ts` |

## Wrangle: shape and fill

| ID | Criterion | Test file |
|---|---|---|
| SHP-01 | Remove duplicates keeps one row for each key and says how many went | `07-wrangle-shape.spec.ts` |
| SHP-02 | Group makes one row for each group, with the measures | `07-wrangle-shape.spec.ts` |
| SHP-03 | Split into rows makes a row for each part | `07-wrangle-shape.spec.ts` |
| SHP-04 | Check rows keeps the rows that pass and counts the others | `07-wrangle-shape.spec.ts` |
| SHP-05 | JSON text gets a suggestion to flatten it into a column for each field | `07-wrangle-shape.spec.ts` |
| SHP-06 | A text column that holds numbers gets a type suggestion | `07-wrangle-shape.spec.ts` |
| SHP-07 | Predict fills empty cells with BigQuery AI.PREDICT | `07-wrangle-shape.spec.ts` |
| SHP-08 | Extract text finds a described value with BigQuery AI.GENERATE | `07-wrangle-shape.spec.ts` |
| SHP-09 | Join adds columns from another data set, matched on a key | `07-wrangle-shape.spec.ts` |
| SHP-10 | Enrich text adds key terms, and the other methods need BigQuery | `07-wrangle-shape.spec.ts` |

## Dashboards

| ID | Criterion | Test file |
|---|---|---|
| DSH-01 | A new dashboard starts with a row count and a table | `08-dashboards.spec.ts` |
| DSH-02 | The list shows each dashboard and filters by name or data set | `08-dashboards.spec.ts` |
| DSH-03 | A chart is added, and clicking it filters the whole page | `08-dashboards.spec.ts` |
| DSH-04 | A filter is added above the items and applies to all of them | `08-dashboards.spec.ts` |
| DSH-05 | The table sorts and pages | `08-dashboards.spec.ts` |
| DSH-06 | A cell of a pivot filters by both of its columns | `08-dashboards.spec.ts` |
| DSH-07 | Clicking a word filters the page | `08-dashboards.spec.ts` |
| DSH-08 | Items can be renamed, moved, made larger and removed, and changes undone | `08-dashboards.spec.ts` |
| DSH-09 | Pages can be added, named, laid out and deleted | `08-dashboards.spec.ts` |
| DSH-10 | A second data set has its own items and filters | `08-dashboards.spec.ts` |
| DSH-11 | A chart from Analyze can be added to a dashboard | `08-dashboards.spec.ts` |
| DSH-12 | A dashboard can be renamed and deleted | `08-dashboards.spec.ts` |

## Dashboard items and layout

| ID | Criterion | Test file |
|---|---|---|
| DSH-20 | A donut shows each city's share and filters on click | `09-dashboard-items.spec.ts` |
| DSH-21 | A box plot shows the spread of price for each city | `09-dashboard-items.spec.ts` |
| DSH-22 | Dragging across a timeline filters to those dates | `09-dashboard-items.spec.ts` |
| DSH-23 | Joining two data sets makes a filter on one apply to the other | `09-dashboard-items.spec.ts` |
| DSH-24 | Tabs holds several items in one place | `09-dashboard-items.spec.ts` |
| DSH-25 | Items can be dragged to a new place and into a tab | `09-dashboard-items.spec.ts` |
| DSH-26 | An item dropped beside another shares its row, up to the most in a row | `09-dashboard-items.spec.ts` |
| DSH-27 | A new item can be dragged from the panel to its place | `09-dashboard-items.spec.ts` |

## Share

| ID | Criterion | Test file |
|---|---|---|
| SHR-01 | A bookmark keeps the filters of a page and opens them again | `10-share.spec.ts` |
| SHR-02 | A snapshot of one item is saved and shown | `10-share.spec.ts` |
| SHR-03 | Snapshots are put in a gallery and shown as slides | `10-share.spec.ts` |
| SHR-04 | The filtered rows download as CSV | `10-share.spec.ts` |
| SHR-05 | The filtered rows go to a new BigQuery table | `10-share.spec.ts` |
| SHR-06 | A bookmark, gallery and snapshots survive a reload and can be deleted | `10-share.spec.ts` |

## Embedding

| ID | Criterion | Test file |
|---|---|---|
| EMB-01 | Embedding is off until an administrator turns it on and lists the sites | `11-embed.spec.ts` |
| EMB-02 | A whole dashboard shows in another application, and viewers can filter it | `11-embed.spec.ts` |
| EMB-03 | One item can be embedded on its own, with a filter that viewers cannot remove | `11-embed.spec.ts` |
| EMB-04 | A token signed by the other application limits the rows that a viewer sees | `11-embed.spec.ts` |
| EMB-05 | A token with the wrong signature or no expiry is refused | `11-embed.spec.ts` |
| EMB-06 | Turning an embed off stops it everywhere | `11-embed.spec.ts` |
| EMB-07 | Only the listed sites may show an embedded dashboard | `11-embed.spec.ts` |

## AI assistants

| ID | Criterion | Test file |
|---|---|---|
| MCP-01 | Assistants cannot connect until an administrator turns it on | `12-assistants.spec.ts` |
| MCP-02 | The assistants page gives the address to connect to | `12-assistants.spec.ts` |
| MCP-03 | An assistant wrangles a data set, and the steps show in Wrangle | `12-assistants.spec.ts` |
| MCP-04 | An assistant builds a dashboard that opens in Wayfinder | `12-assistants.spec.ts` |

## Administration

| ID | Criterion | Test file |
|---|---|---|
| ADM-01 | An administrator sees the settings, the people and the installation | `13-admin.spec.ts` |
| ADM-02 | A saved setting stays until it is set back to the installation's value | `13-admin.spec.ts` |
| ADM-03 | A setting that cannot work is refused with the reason | `13-admin.spec.ts` |
| ADM-04 | The MCP server's address shows, ready to copy, while the server is on | `13-admin.spec.ts` |

## Language model

| ID | Criterion | Test file |
|---|---|---|
| LLM-01 | The features are hidden when no model is set | `14-assist.spec.ts` |
| LLM-02 | A question opens Analyze with the suggested filters | `14-assist.spec.ts` |
| LLM-03 | Suggested wrangle steps can be added | `14-assist.spec.ts` |
| LLM-04 | A suggested description can be edited and saved | `14-assist.spec.ts` |

## Search, addresses, user guide and sign-in

| ID | Criterion | Test file |
|---|---|---|
| SCH-01 | Search finds columns, data sets and dashboards from any page | `15-search-and-help.spec.ts` |
| SCH-02 | A search can continue in the Library | `15-search-and-help.spec.ts` |
| SCH-03 | Addresses from version 1 open the page that replaced them | `15-search-and-help.spec.ts` |
| HLP-01 | The user guide opens at the page for the current screen | `15-search-and-help.spec.ts` |
| HLP-02 | Every link and picture in the guide works | `15-search-and-help.spec.ts` |
| HLP-03 | The guide can be searched, and pages from version 1 move | `15-search-and-help.spec.ts` |
| AUTH-01 | The sign-in page offers Google sign-in | `15-search-and-help.spec.ts` |

## Permissions

| ID | Criterion | Test file |
|---|---|---|
| PRM-01 | The account sees the seed dataset but not the private one (BigQuery mode) | `16-permissions.spec.ts` |
| PRM-02 | Adding a table the account cannot read shows Access Denied (BigQuery mode) | `16-permissions.spec.ts` |
| PRM-03 | Adding a file in a bucket the account cannot read names the missing permission (BigQuery mode) | `16-permissions.spec.ts` |
| PRM-04 | A query against the private dataset is refused, not run (BigQuery mode) | `16-permissions.spec.ts` |
