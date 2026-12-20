# Catalog

The Catalog lists every data set you have registered. It opens on an overview with **Recently viewed data sets** (your own) and **Most popular data sets** (views by all users).

![The Catalog overview](../images/catalog-overview.png)

- **View all data sets** shows the full list. **Back to overview** returns.
- **View more** under Most popular shows more than two rows.
- A search or a refinement always shows the full list of matches.
- **Sort** (in the full list) orders cards by name, last updated, most viewed or most records.

The **Projects** tab lists your Discover projects, and projects other users have shared with you. See [Discover](discover.md).

## Data set cards

Each card shows the name, description, source, record count and attribute count. A calendar icon means the data set has dates; a pin means it has locations. **New** marks data sets added in the last 7 days. A status such as **profiling** or **error** shows until profiling finishes.

**Preview** on a card shows the first 10 records with every attribute.

## Quick Look

Click a card to open its Quick Look under the row of cards. The arrows move to the previous or next data set.

![Quick Look](../images/catalog-quick-look.png)

| Tab | Contents |
|---|---|
| **Data set info** | Tags, description, source, type, location, sample size and status |
| **Attributes** | Each attribute with its type and profile |
| **Related data sets** | Data sets with an attribute of the same name whose values overlap: at least half of the smaller set of distinct values, and at least 3 values, appear in both samples. Free text, true/false, lists and records are not compared |

Actions: **Explore**, **Transform**, **New project with this data set**, **Preview**, **Re-profile** (take a new sample) and **Remove from catalog**.

Add a tag in **Add tag** and press Enter. Remove one with its ×. **Edit description** changes the description.

## Refine by

The panel on the left narrows the list:

| Group | Refines by |
|---|---|
| Source | BigQuery table, BigQuery view, external table, Cloud Storage files or uploaded files |
| Contains | Data sets with dates or locations |
| Tags | Tags added in Quick Look |
| Number of records, Number of attributes | A minimum, a maximum, or both |

Each refinement shows as a chip above the cards. Remove one with its ×, or all with **Clear all**.

## Searching

Type in the search box in the top bar. Suggestions appear as you type, in five groups, with the matching text highlighted:

![Search suggestions](../images/catalog-search.png)

| Group | Choosing it |
|---|---|
| Data sets refinements | Refines the Catalog by an original source (BigQuery data set, Cloud Storage bucket or File upload) or a tag |
| Projects refinements | Shows the projects that use a matching data set |
| Keyword search | Searches names, descriptions, tags and attribute names for the words you typed |
| Projects | Opens a matching project. Shows when it was created, by whom, and its data sets |
| Data sets | Opens a matching data set in Explore. Shows when it last changed |

Use the arrow keys to move through suggestions and Enter to choose one. Enter with nothing highlighted runs the keyword search. Escape closes the list.

## Adding data

Choose **+ Data set**. The **Add data** dialog has four tabs.

### BigQuery dataset

![Adding tables from a BigQuery data set](../images/add-data-bigquery.png)

1. Choose the **Project**. Click the box and type to filter. The list shows the projects your administrator set as sources first (marked **Source**), then every other project you have a role on, loaded page by page. To use a project that is not listed, such as one where you can only read a single data set, type its ID and choose **Use project**. The same project is used on the Cloud Storage files tab to list buckets.
2. Filter and choose a BigQuery data set. The list loads page by page, so the first data sets show at once.
3. Tick the tables and views to add, or **Select all tables**. Tables already in the Catalog are marked **In catalog**.
4. Choose **Add N tables**.

### BigQuery table

Type a table or view ID in the form `project.dataset.table` and choose **Add**.

### Cloud Storage files

1. Choose a bucket, or type its name in **Bucket to open** and choose **Open** (for a bucket you can read but not list).
2. Open folders, then pick a file, or **Use all .csv files here** (or the matching type) for every file of that type in the folder.
3. Check the **GCS URI**, **Name**, **Format** and **BigQuery location**. Wildcards such as `gs://bucket/path/*.parquet` are allowed.
4. Choose **Add**.

Wayfinder creates a BigQuery external table over the files in your working data set. Formats: CSV, JSON, Parquet, ORC, Avro and Iceberg (Iceberg needs a BigLake connection set by your administrator). Google Sheets can be added as external tables too; see [Troubleshooting](troubleshooting.md#google-sheets).

### File upload

Upload a file from your computer: Excel (.xlsx), CSV, TSV or TXT, or a ZIP or GZIP file that holds one delimited file. The limit is 30 MB; put larger files in Cloud Storage and use the Cloud Storage files tab.

1. **Choose file**: drop a file on the box, or choose **browse**. Then **Next**.
2. **Preview**: check the data.
   - **My data includes a header row**: untick if the first row is data. Attributes are then named `column_1`, `column_2` and so on.
   - **Rows to skip**: lines to leave out at the top, such as a title.
   - **Sheet**: for an Excel file with more than one sheet.
   - Untick an attribute to leave it out. Click a header to rename it. The type Wayfinder will use shows under each name.
   - Then **Next**.
3. **Create**: enter a **Name**, an optional **Description**, and a **Table name** (filled in from the name). If a table with that name exists, enter a different one. Then **Create**.
4. Choose **Add another data set** or **Return to Catalog**.

![Previewing an upload](../images/add-data-upload.png)

The file is loaded into a new BigQuery table, `upload_<table name>`, in your working data set. Text with leading zeros, such as `0123`, stays text.

## Removing data sets

To remove one data set, use **Remove from catalog** in its Quick Look.

To remove several:

1. Choose **Select**, next to **+ Data set**. Check boxes appear on the cards.
2. Tick data sets, or **Select all N shown**. Search or refine first to narrow the list.
3. Choose **Remove N from catalog**, then **Confirm remove**. **Done** leaves select mode.

![Selecting data sets](../images/catalog-select.png)

Removing a data set removes it from your Catalog only. Its BigQuery table or Cloud Storage files are not changed. The exception is a data set made from an uploaded file: its table exists only in your working data set, so it is deleted too.
