# Acceptance criteria

Each criterion is checked by the end-to-end test whose title starts with its ID. A criterion is met when its test passes. Unless marked, a test runs in both local and BigQuery mode.

Seed data: `wayfinder_e2e.rides` (1,200 rides in 5 cities), `wayfinder_e2e.cities` (7 rows), the view `wayfinder_e2e.london_rides` (480 rows) and `gs://<bucket>/e2e/talks.csv` (6 rows, text with quoted line breaks). See `seed/seed.sql`.

## Catalog

| ID | Criterion | Test file |
|---|---|---|
| CAT-01 | Lists registered data sets with description, records and attributes | `01-catalog.spec.ts` |
| CAT-02 | The Source facet filters the cards to one source type | `01-catalog.spec.ts` |
| CAT-03 | Search finds data sets by attribute name | `01-catalog.spec.ts` |
| CAT-04 | Preview shows the first 10 rows with every column | `01-catalog.spec.ts` |
| CAT-05 | Quick look shows data set info, attribute profiles and related data sets | `01-catalog.spec.ts` |
| CAT-06 | Tags can be added, used as a facet and removed | `01-catalog.spec.ts` |
| CAT-07 | The records range filter and sort order work | `01-catalog.spec.ts` |
| CAT-08 | A data set can be removed and added again as a BigQuery table | `01-catalog.spec.ts` |
| CAT-09 | A CSV file on Cloud Storage is registered with its header names | `01-catalog.spec.ts` |
| CAT-10 | A missing Cloud Storage file gives a readable error | `01-catalog.spec.ts` |
| CAT-11 | The BigQuery dataset picker lists the seed dataset | `01-catalog.spec.ts` |
| CAT-12 | The catalog and quick look fit the window, with no sideways scrolling, even with long data set names | `13-catalog-fit.spec.ts` |
| CAT-13 | Add data lists data sets, then the tables in the chosen one; tables already in the catalog are marked; only the chosen tables are added | `14-add-data.spec.ts` |
| CAT-14 | Add data browses a bucket and its folders; picking a file fills in the URI, format and name | `14-add-data.spec.ts` |
| CAT-15 | The catalog opens on recently viewed (this user) and most popular (all users) data sets; View all shows every data set; a search shows the full list | `15-catalog-home.spec.ts` |
| CAT-16 | Select mode ticks single data sets or all shown, and removes them from the catalog after a confirm | `17-catalog-tools.spec.ts` |
| CAT-17 | File upload: choose a file, preview with rows to skip, header row, renamed and excluded columns, then create; the table name must be new | `17-catalog-tools.spec.ts` |
| CAT-18 | The header search shows refinements, keyword search, projects and data sets as you type, with the match highlighted | `17-catalog-tools.spec.ts` |
| CAT-19 | Add data lists the configured project first, then other projects the user can access; any project ID can be typed | `14-add-data.spec.ts` |
| AUTH-01 | The sign-in page offers Google sign-in | `17-catalog-tools.spec.ts` |
| HLP-01 | The help button opens the user guide at the page for the current screen, with its screenshots and working links | `18-help.spec.ts` |

## Explore

| ID | Criterion | Test file |
|---|---|---|
| EXP-01 | Shows record and attribute counts and a tile for every attribute | `02-explore.spec.ts` |
| EXP-02 | Tiles chart each attribute by type | `02-explore.spec.ts` |
| EXP-03 | Clicking a value refines every tile and can be undone | `02-explore.spec.ts` |
| EXP-04 | Clicking a histogram bar refines by a range | `02-explore.spec.ts` |
| EXP-05 | The detail panel shows statistics, a box plot and the value list | `02-explore.spec.ts` |
| EXP-06 | The toolbar filters by name and type, and hidden and favourite attributes work | `02-explore.spec.ts` |
| EXP-07 | Attributes can be sorted by their relationship to one attribute | `02-explore.spec.ts` |
| EXP-08 | The scratchpad builds, changes and saves a chart | `02-explore.spec.ts` |
| EXP-09 | The table view lists every attribute with its statistics | `02-explore.spec.ts` |

## Transform

| ID | Criterion | Test file |
|---|---|---|
| TRN-01 | The grid shows the sample with each attribute's type | `03-transform.spec.ts` |
| TRN-02 | A quick transform changes values and Undo removes it | `03-transform.spec.ts` |
| TRN-03 | Add attribute previews and adds a SQL expression | `03-transform.spec.ts` |
| TRN-04 | A bad SQL expression shows the warehouse error and adds no step | `03-transform.spec.ts` |
| TRN-05 | The find and replace editor changes text values | `03-transform.spec.ts` |
| TRN-06 | Refining on a grid value then Delete records removes those records | `03-transform.spec.ts` |
| TRN-07 | Steps can be reordered and deleted, and the SQL is shown | `03-transform.spec.ts` |
| TRN-08 | Commit to project applies the script to the sample used by Explore | `03-transform.spec.ts` |
| TRN-09 | Create data set runs the script on the full table and adds it to the Catalog | `03-transform.spec.ts` |
| TRN-10 | A created data set can be refreshed now, or hourly, daily or weekly on a schedule | `03-transform.spec.ts` |

## Discover

| ID | Criterion | Test file |
|---|---|---|
| DSC-01 | A new project from the Catalog starts with a summary and a results table | `04-discover.spec.ts` |
| DSC-02 | The project is listed in the Catalog and in the data set's quick look | `04-discover.spec.ts` |
| DSC-03 | A chart component is added and clicking a bar refines the whole page | `04-discover.spec.ts` |
| DSC-04 | The Refine By panel refines by a value | `04-discover.spec.ts` |
| DSC-05 | The results table sorts and pages | `04-discover.spec.ts` |
| DSC-06 | A pivot table cell refines the page | `04-discover.spec.ts` |
| DSC-07 | Clicking a tag cloud entry refines the page | `04-discover.spec.ts` |
| DSC-08 | Components can be edited, moved, maximised and removed | `04-discover.spec.ts` |
| DSC-09 | The page layout and pages can be changed | `04-discover.spec.ts` |
| DSC-10 | A second data set gets its own components and refinements | `04-discover.spec.ts` |
| DSC-11 | Explore's Add to Discover page puts the scratchpad chart on a project page | `04-discover.spec.ts` |

## Discover: more charts

| ID | Criterion | Test file |
|---|---|---|
| DSC-20 | A pie chart shows each city's share, and a slice refines the page | `11-charts.spec.ts` |
| DSC-21 | A box plot shows the spread of price for each city | `11-charts.spec.ts` |
| DSC-22 | Dragging across a timeline refines the page to the date range | `11-charts.spec.ts` |
| DSC-23 | Linking two data sets on a key makes a refinement on one refine the other | `12-layout.spec.ts` |
| DSC-24 | A tabbed container holds components in tabs, saved with the page | `12-layout.spec.ts` |
| DSC-25 | Components can be dragged to a new place on the page and into a container tab | `12-layout.spec.ts` |
| DSC-26 | A component dropped on another's edge joins its row and the row's components share the width, up to the components per row; a full row or a lower Layout puts components in new rows | `12-layout.spec.ts` |
| DSC-26 | Refine By takes a typed range (Between, At least, At most; dates include both ends) and shows the records left with a bar | `16-refine-by.spec.ts` |
| DSC-27 | Refine By value lists have a filter and Select all for the matches; number attributes can show their values as a list | `16-refine-by.spec.ts` |

## Transform: shape and suggestions

| ID | Criterion | Test file |
|---|---|---|
| SHP-01 | Remove duplicates keeps one record per key and reports how many went | `06-transform-shape.spec.ts` |
| SHP-02 | Aggregate makes one record per group with the measures | `06-transform-shape.spec.ts` |
| SHP-03 | Split into records makes a record for each part | `06-transform-shape.spec.ts` |
| SHP-04 | A validation rule keeps passing records and counts the failures | `06-transform-shape.spec.ts` |
| SHP-05 | JSON text is suggested for flattening and becomes one attribute per field | `06-transform-shape.spec.ts` |
| SHP-06 | A text attribute that holds numbers gets a type suggestion | `06-transform-shape.spec.ts` |
| SHP-07 | Predict fills missing values with BigQuery AI.PREDICT (local mode: the option is hidden) | `06-transform-shape.spec.ts` |
| SHP-08 | Extract from text adds an attribute pulled out of text with BigQuery AI.GENERATE (local mode: the option is hidden) | `06-transform-shape.spec.ts` |
| SHP-09 | Join adds chosen attributes from another catalog data set, matched on a key (same name by default), without repeating records | `06-transform-shape.spec.ts` |
| SHP-10 | Enrich text adds TF-IDF key terms in plain SQL; language, sentiment and places (AI.GENERATE) are offered only on BigQuery | `06-transform-shape.spec.ts` |

The errors table that Create data set writes for validation rules is checked by the backend tests (`test_local.py`).

## Administration

| ID | Criterion | Test file |
|---|---|---|
| ADM-01 | The user menu names the administrator and opens Administration | `07-admin.spec.ts` |
| ADM-02 | A saved setting replaces the default until it is reset | `07-admin.spec.ts` |

Google sign-in, roles, allowed domains and per-user isolation are tested in the backend
(`backend/tests/test_users.py`), with Google's sign-in calls faked.

## Share

| ID | Criterion | Test file |
|---|---|---|
| SHR-01 | A bookmark keeps the page refinements and reopens them | `08-share.spec.ts` |
| SHR-02 | A component snapshot is saved and its image is shown | `08-share.spec.ts` |
| SHR-03 | A whole-page snapshot, and a gallery of both snapshots | `08-share.spec.ts` |
| SHR-04 | Refined records download as CSV with the right row count | `08-share.spec.ts` |
| SHR-05 | Refined records export to a new BigQuery table, and an existing table is refused | `08-share.spec.ts` |

## Language-model features

The suite never calls a model. These tests stand in for the model's answers; `backend/tests/test_assist.py`
checks that answers naming unknown data sets, attributes or invalid steps are dropped.

| ID | Criterion | Test file |
|---|---|---|
| LLM-01 | Ask and suggested steps are hidden when no model is set | `09-assist.spec.ts` |
| LLM-02 | Ask opens Explore with the suggested refinements applied | `09-assist.spec.ts` |
| LLM-03 | A suggested transform step can be added to the script | `09-assist.spec.ts` |
| LLM-04 | A suggested description can be edited and saved | `09-assist.spec.ts` |

## Analyze (BigQuery mode; local mode checks the button is hidden)

| ID | Criterion | Test file |
|---|---|---|
| ANL-01 | Forecast (AI.FORECAST) shows history, forecast and prediction interval | `10-analyze.spec.ts` |
| ANL-02 | Anomalies (AI.DETECT_ANOMALIES) checks the latest periods against the earlier ones | `10-analyze.spec.ts` |
| ANL-03 | Key drivers (AI.KEY_DRIVERS) compares refined records with the rest | `10-analyze.spec.ts` |
| ANL-04 | Outliers by group compares the measure for each value of an attribute with the median of all of them and flags the ones far away (local and BigQuery) | `10-analyze.spec.ts` |

## Permissions (BigQuery mode only)

| ID | Criterion | Test file |
|---|---|---|
| PRM-01 | The account sees the seed dataset but not the private one | `05-permissions.spec.ts` |
| PRM-02 | Registering a table the account cannot read shows Access Denied | `05-permissions.spec.ts` |
| PRM-03 | Registering a file in a bucket the account cannot read names the missing permission | `05-permissions.spec.ts` |
| PRM-04 | A query against the private dataset is refused, not run | `05-permissions.spec.ts` |

## Not covered yet

- Map points from latitude and longitude, and thematic maps in Explore tiles (the seed has no coordinates).
- Parquet, JSON, ORC, Avro and Iceberg files (only CSV is tested).
- Dataform failure paths, such as a missing service account permission (these need a second backend configuration).
- Export to Cloud Storage files.
