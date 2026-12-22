# Cloud Data Wayfinder release notes

## v2.5 (2026-12-22)

### New

- **Skills for AI assistants.** The MCP server gives assistants two guides: `use-wayfinder`, for common and advanced tasks, and `publish-dashboard-externally`. Claude loads them from the connection. Other assistants read them with the new `read_skill` tool. See [Skills](user-guide/ai-assistants.md#skills).
- **Deleting for AI assistants.** New tools delete a dashboard, a page and a published data set with its BigQuery table, and take data sets off a dashboard or out of the Library. A data set that is still in use is not deleted, and neither is any table that you did not publish from Wayfinder. See [Deleting](user-guide/ai-assistants.md#deleting).

### Fixed

- A published data set with a refresh schedule came back to the Library after you removed it. Removing it now ends the schedule.
- Assistants are now told that they can turn **Latest partition only** off again.

### After upgrading

Run `deploy/install.sh` again with the same options. There are no database changes. Assistants that are already connected get the new tools, including those that delete.

**Tests.** Playwright: 121 criteria.

## v2.4 (2026-12-22)

- **Wrangles tab.** The Library has a tab that lists your wrangles: the source, the number of steps, the schedule, the last run and the flows that use each one. Open, refresh or schedule one from its card, or start a new one with **+ Wrangle**. Steps you have not published are listed too. See [The Wrangles tab](user-guide/wrangle.md#the-wrangles-tab).
- **Filters on every tab.** Wrangles, Dashboards and Flows have a **Filter by** panel on the left, like the Library. See [Filtering the other tabs](user-guide/library.md#filtering-the-other-tabs).
- **Tabs on the page of a flow.** They stay in view, so you can go from a flow to any other list.

Run `deploy/install.sh` again with the same options to upgrade. There are no database changes.

**Tests.** Playwright: 114 criteria.

## v2.3 (2026-12-22)

### New

- **Tables partitioned by load time.** BigQuery keeps the load time out of a table's columns, so Wayfinder could not show or use it. It is now the column `partition_time`.
- **Latest partition only.** For tables that hold a full copy of their data for each day, hour, month or year. Choose it when you add a table, or later in the Quick Look. Samples, counts, joins and published data sets then use the newest copy alone. See [Tables partitioned by time](user-guide/library.md#tables-partitioned-by-time).
- **For AI assistants.** `add_tables` and `update_data_set` take `latest_partition_only`. `browse_sources` and `describe_data_set` say when a table is partitioned.

### After upgrading

Run `deploy/install.sh` again with the same options. For partitioned tables already in the Library, choose **Re-profile**, then publish again any data set made from them.

**Tests.** Playwright: 112 criteria.

## v2.2 (2026-12-22)

### New

- **Flows.** Run published wrangles in order: one after another, several together, or one that waits for the rest. A new **Flows** tab in the Library lists them. Each flow has a diagram from its source tables to the data sets it writes, **Run now**, **Stop**, a schedule (hourly, daily or weekly), and a history of runs. See [Flows](user-guide/flows.md).
- **Flows for AI assistants.** The MCP server has 12 new tools to list, read, create, change, delete, run, stop and schedule flows.

### Fixed

- With Google sign-in on, versions 2.0 and 2.1 had two faults with scheduled refreshes. A refresh failed if its owner had used Wayfinder since the server started. If it ran before they did, they got errors on every page until the server restarted. Both now work.

### After upgrading

Run `deploy/install.sh` again with the same options. The new database tables are made when the server first starts.

An assistant that is already connected may need to disconnect and connect again to see the new tools.

**Tests.** Playwright: 109 criteria.

## v2.1 (2026-12-22)

The screens go back to the version 1 layout. The version 2 names and features stay.

### Changed

- **Look.** The dark bar at the top, panels, cards and tiles from version 1. The sign-in page is unchanged.
- **Library.** **Filter by** panel on the left, with **Library** and **Dashboards** tabs. Opens on the data sets you viewed last and the most popular. A card opens its Quick Look, and **Preview** shows up to 500 rows with the row count.
- **Analyze.** One tile for each column, a chart panel, and **Insights** in the toolbar.
- **Wrangle.** A menu on each column heading, buttons above the grid for steps that change rows, and the steps on the right.
- **Dashboards.** Page tabs at the bottom, a side panel for filters, bookmarks and snapshots, and buttons on each item. **Embed** is in the toolbar and on each item.
- **User guide.** Text and screenshots match these screens.

### Kept from version 2.0

Names, the MCP server for AI assistants, embedding, the Administration settings, and every fix. Data sets, steps, dashboards, bookmarks, embeds and connected assistants carry over. Old addresses open the right pages.

### Fixed

- Charts now draw negative values below the axis, leave a gap in a line where a period has no value, and show averages of a split side by side.

### After upgrading

Run `deploy/install.sh` again with the same options. There are no database changes.

**Tests.** Playwright: 103 criteria.

## v2.0 (2026-12-21)

A new design for every screen, clearer names, and two new optional features: embedding and an MCP server for AI assistants.

### New names

| Version 1 | Version 2 |
|---|---|
| Catalog, Data Sets | Library |
| Explore | Analyze |
| Analyze (the panel in Explore) | Insights |
| Transform | Wrangle |
| Projects, Discover | Dashboards |
| Attribute, record, refinement | Column, row, filter |
| Create data set | Publish data set |
| Commit to project | Use in Analyze only |

Old addresses and bookmarks open the new pages.

### Changed

- **Look.** White work area, indigo accent, square corners, and the four areas as tabs along the top.
- **Library.** Opens on your recent work, recently viewed and most popular data sets; **All** shows every data set. Cards with filters above them. The details of the chosen data set open under its card, and **Preview** shows its first rows in the middle of the page.
- **Filters.** One filter row on every page. It shows each filter in order, with the number of rows left after it.
- **Analyze.** One row for each column, with its distribution, how full it is and a typical value. Charts and Insights are tabs on the same page.
- **Wrangle.** The steps are listed on the left as a path. A column heading opens a menu of the steps that suit it, and their forms open above the grid.
- **Dashboards.** A project and its pages are now one thing, a dashboard. It opens for viewing; choose **Edit** to change it, with undo.
- **User guide.** Rewritten for the new screens, with new pages on filters, Insights, embedding and AI assistants. All screenshots are new.

### New

- **AI assistants.** An MCP server at `/mcp` lets Claude, ChatGPT and other assistants add data sets, wrangle, publish, and build dashboards. Each person signs in with Google when they connect, and the assistant has only that person's access. It is part of every installation, at that installation's own address. Off by default; see [AI assistants](install.md#ai-assistants) in the install guide.
- **Embedding.** Show a dashboard, or one item from it, in another web application. Use a key in the code, or a token signed by your server that can limit the rows. Off by default; the administrator lists the allowed sites.

### Fixed

- Histograms could lose their first bar. Data sets added before this version need **Profile again** in their Library menu.
- On Cloud Run, the lists of bookmarks, snapshots and galleries returned "not found".
- When Cloud Run ran several copies of the server, a setting changed on the Administration page reached only one of them until the others restarted. It now reaches all of them within 5 seconds. The same applies to a person's access after they sign in again.
- Two copies that set up the same tables at once could show an error on the first visit.

### After upgrading

1. Run `deploy/install.sh` again with the same options. It keeps your data and settings. Database changes are made at the first start.
2. Choose **Profile again** on data sets where a histogram looks wrong.
3. To use AI assistants or embedding, turn them on under **Administration**.

**Tests.** Playwright: 112 criteria.

## v1.5 (2026-12-20)

- **Join** (Transform). Adds attributes from another data set in the Catalog, matched on up to four key pairs. Keep all records here, matching records only, or all records from both. One match per record (on by default) stops records repeating. A prefix avoids name clashes. Both data sets must be in the same location.
- **Scheduled refresh** (Transform). A created data set can be refreshed now, or every hour, day or week at a time in your time zone. A refresh reruns the latest SQLX on the full source table, as the user who set it. Schedules are kept in the metadata database. The server checks them every minute while it runs; on Cloud Run each schedule also has a Cloud Scheduler job that calls `/api/schedules/tick` with an OIDC token, so refreshes run when nobody has Wayfinder open. Rerun `deploy/install.sh`: it enables the Cloud Scheduler API and gives `wayfinder-app` Cloud Scheduler Admin and Service Account User on itself.
- **Enrich text** (Transform). Adds attributes found in a text attribute: **key terms** (TF-IDF in plain SQL, also in local mode), **language**, **sentiment** (label and score) and **places** (place, country and a map point). Language, sentiment and places use a Gemini model in BigQuery (`AI.GENERATE`) and are BigQuery only.
- **Discover data sets dialog**: the Add a data set box no longer runs past the right edge.
- **Related data sets** (Catalog): a shared attribute name is no longer enough. The sampled values must overlap too (at least half of the smaller set of distinct values, and 3 or more values), checked in one BigQuery query over both samples, or on the profiled top values when the samples are in different locations. Free text, true/false, lists and records are not compared. Quick Look shows the share of values that match.
- **Flatten on records** (Transform): field types now come from the BigQuery schema, not from sampled values. A field that was empty in every sampled record (for example `device.time_zone_offset_seconds` in GA4 exports) was read as text, and committing the step then failed with "No matching signature for function LENGTH". Steps saved before this fix cast such fields to text, so they run.
- **Own domain name** (install). `deploy/install.sh --hostname wayfinder.example.com` puts a global HTTPS load balancer with a Google-managed certificate in front of Cloud Run, sets the public URL and prints the DNS A record and sign-in redirect URI to add. Scheduled refresh jobs saved under the old address keep working.
- **Tests.** Backend: 128 tests (SQLite and Postgres). Playwright: 88 criteria (SHP-09, SHP-10 and TRN-10 added).

## v1.4 (2026-12-20)

- **Extract from text** (Transform, BigQuery only). Describe what to pull out of a text attribute in plain words, such as "customer name" from an opportunity name. A Gemini model in BigQuery (`AI.GENERATE`) reads each value. Fill the missing values of another attribute or create a new one. Previews are capped at 10,000 records of the sample. The installer gives users and the Dataform service account the Vertex AI User role and enables the Vertex AI API.
- **Predict checks its training data.** Predict now refuses to run when fewer than 20 records have a value, or, for text and true/false, when there is only one value or fewer than 3 records per value. Before, a few labelled records gave the same prediction for almost every record.
- **Choose any project in Add data.** The Project box lists the configured source projects first, then every other project you have a role on, loaded page by page with display names. Type to filter, or type the ID of a project that is not listed (for example one where you can read only one data set).
- **Outliers by group** (Explore, Analyze). Finds the values of any attribute, such as a supplier, whose measure (count, sum, average, minimum or maximum) is far from the others, with a robust z-score from the median absolute deviation. The Anomalies tab is renamed **Anomalies over time**, because `AI.DETECT_ANOMALIES` only handles time series. Outliers by group also runs in local mode, so the Analyze button now shows there with the other tabs disabled.
- **Tests.** Backend: 115 tests. Playwright: 86 criteria (SHP-08, CAT-19 and ANL-04 added).

## v1.3 (2026-12-20)

- **User guide.** A guide to every part of Wayfinder, with screenshots, in `docs/user-guide`. The **?** button in the top bar opens it in the app, at the page for the screen you are on.
- **Discover rows.** Drop a component on the left or right edge of another to put them side by side; the components in the row shrink to share its width. The top or bottom half puts it in a new row. **Layout** now sets the most components per row (1 to 3). Pages made before this keep their layout.
- **README.** Screenshots of the Catalog, Explore, Transform and Discover replace the early mockups.
- **Tests.** Playwright: 83 criteria (HLP-01 and DSC-26 added). `e2e/docs-shots` retakes the guide's screenshots from the local seed data.

## v1.2 (2026-12-20)

### Catalog

- **Remove in bulk.** Select, next to + Data set, puts check boxes on the cards. Tick data sets, or Select all shown, then Remove. Only the catalog entries go; source tables and files are not changed. A data set made from an uploaded file is the exception: its table lives only in Wayfinder's working data set, so removing it deletes the table too.
- **File upload.** A File upload tab in Add data takes an Excel (.xlsx), CSV, TSV or TXT file, or a ZIP or GZIP file holding one delimited file, up to 30 MB. Preview the data, untick attributes to leave out, rename headers, set rows to skip and whether the file has a header row, and choose the Excel sheet. Then give a name, a description and a table name. The data is loaded into a new BigQuery table (`upload_<table name>`) in your working data set.
- **Search as you type.** The header search shows data set refinements (original source, tags), project refinements (projects that use a matching data set), the keyword search, matching projects and matching data sets, with the match highlighted. Arrow keys and Enter work.

### Sign-in

- A new sign-in page: a data network background in the Wayfinder colours, with a framed card and a Sign in with Google button.

### Tests

- Backend: 110 tests. Playwright: 81 criteria. After a run, the suite deletes the tables the upload test made, including any left by earlier runs that stopped part way.

## v1.1 (2026-12-20)

### Discover

- **Links between data sets.** Link two data sets in a project on a key (Data sets, then Links). A refinement on one refines the other to the records whose key matches. Applies to every component, the Refine by counts, the record counts and Export.
- **Containers.** A container component holds other components in tabs, or stacked in one column.
- **Refine By panel.** The panel shows the data set with a bar and "N of M records". Number and date attributes take a typed range (Between, At least or At most; for dates, On or after and On or before) as well as clicks on the histogram, and can switch to a list of values. Every value list has a filter, and Select all adds every match.
- **Drag and drop.** Drag a component by its title bar to reorder the page, or onto a container tab to move it into the container.

### Catalog

- **Add data, BigQuery.** The data set list shows the first page at once and loads the rest in the background, with a filter. Choose a data set to see its tables and views, then tick the ones to add. Tables already in the catalog are marked.
- **Add data, Cloud Storage.** Browse buckets and folders, then pick a file or use every file of one type in a folder. The URI, format, name and BigQuery location are filled in. A bucket you can read but not list can be opened by name.
- **Catalog overview.** The Data Sets tab opens on Recently viewed (your own views) and Most popular (views by all users, with a View more link). View all shows every data set; a search or refinement shows the full list of matches.
- The catalog grid stays inside the window.

### Tests

- Backend: 98 tests. Playwright: 77 criteria; local mode 71 pass, 6 skipped (BigQuery-only checks).

## v1 (2026-12-20)

First full version. Covers all four areas (Catalog, Explore, Transform and Discover), plus sharing, users and optional language-model features.

### Catalog

- Browse BigQuery tables and Cloud Storage files (CSV, JSON, Parquet, Avro through external tables) as data sets.
- Quick look with attribute profiles, description, tags and actions.
- Dataset picker: choose a project, then its datasets.
- **Ask** (language model, optional): a question in plain words opens Explore on a chosen data set with refinements applied.
- **Suggest description** (language model, optional): description, tags and attribute notes to edit before saving.

### Explore

- Attribute tiles with charts picked by type, refinements, detail panel, relationship sort and scratchpad.
- Thematic maps (country and region outlines, no web tiles).
- **Analyze** (BigQuery only): forecast with `AI.FORECAST`, anomalies with `AI.DETECT_ANOMALIES`, key drivers with `AI.KEY_DRIVERS`.

### Transform

- Data grid with column menu and editors; steps compile to BigQuery SQL.
- Flatten JSON and STRUCT columns, unnest arrays, remove duplicates, aggregate, validation rules, type suggestions, rule-based suggestion cards, `AI.PREDICT` step.
- Commit to the sample, or create a new data set through a Dataform run.
- **Describe a change** (language model, optional): proposed steps, each compiled before it is shown.

### Discover

- Projects with pages of one to three columns.
- Components: chart (column, bar, line, area, scatter, pie, box plot, timeline), summary bar, results table, pivot table, tag cloud, map.
- Refine by panel, click-to-refine on charts, maps, tables and tag clouds; drag across a timeline to refine to a date range. Refinements are kept in the page URL.

### Share

- Bookmarks, snapshots (component or page), galleries with a print-to-PDF viewer.
- Export refined records to CSV, a BigQuery table, or Cloud Storage (CSV or Parquet).
- Share a project with other users, view or edit.

### Users and install

- Google sign-in; each user's queries run with their own Google Cloud access.
- Administrators set the project, service accounts and language model on the Administration page.
- Per-user work and output datasets.
- Cloud Run install script (`deploy/install.sh`) with Cloud SQL Postgres and Secret Manager. See [install.md](install.md).
- Local mode on DuckDB for trying Wayfinder without Google Cloud.

### Tests

- Backend: 93 tests.
- Playwright acceptance suite: 68 criteria in `e2e/ACCEPTANCE.md`. Local mode: 62 pass, 6 skipped (BigQuery-only checks). BigQuery mode needs `npm run test:bq`.

### Known gaps

- Enrichment modules (TF-IDF, language detection, geotagging, sentiment), interest sort in the Catalog, per-dataset sample size and browser upload.
