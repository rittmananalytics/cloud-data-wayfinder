# Library

The Library lists every data set you have added. It opens on an overview with **Recently viewed data sets** (your own) and **Most popular data sets** (views by all users).

![The Library overview](../images/library.png)

- **View all data sets** shows the full list. **Back to overview** returns.
- A search or a filter always shows the full list of matches.
- **Sort** (in the full list) orders cards by name, last updated, most viewed or most rows.

The **Wrangles** tab lists the steps you have built and the data sets you publish from them. See [The Wrangles tab](wrangle.md#the-wrangles-tab).

The **Dashboards** tab lists your dashboards, and dashboards other users have shared with you. See [Dashboards](dashboards.md). The **Flows** tab lists your [flows](flows.md).

### Filtering the other tabs

Wrangles, Dashboards and Flows have a **Filter by** panel on the left, like the Library. The number beside each choice says how many would show.

| Tab | Filter by |
|---|---|
| Wrangles | Name, status (published or not), source, last run, schedule, flow, number of steps |
| Dashboards | Name, owner, data set, when it was updated, number of pages |
| Flows | Name, last run, schedule, wrangle, number of wrangles |

A dashboard shared with you does not say which data sets it uses, so the data set filter leaves it out. **Name** also looks in descriptions. The number on each tab counts everything, not only what the filters show.

## Data set cards

Each card shows the name, description, source, row count and column count. A calendar icon means the data set has dates; a pin means it has locations. **New** marks data sets added in the last 7 days. A status such as **profiling** or **error** shows until profiling finishes.

**Preview** on a card shows the first rows of the data set, with every column, in a window in the middle of the page. Choose 10, 50, 100 or 500 under **Rows to show**. The window also says how many rows the data set has. Close it with × or Escape.

![Previewing rows](../images/library-preview.png)

## Quick Look

Click a card to open its Quick Look under the row of cards. The arrows move to the previous or next data set.

![Quick Look](../images/library-details.png)

| Tab | Contents |
|---|---|
| **Data set info** | Tags, description, source, type, location, sample size and status |
| **Columns** | Each column with its type and profile |
| **Related data sets** | Data sets with a column of the same name whose values overlap: at least half of the smaller set of distinct values, and at least 3 values, appear in both samples. Free text, true/false, lists and nested records are not compared |

Actions: **Analyze**, **Wrangle**, **New dashboard with this data set**, **Preview**, **Re-profile** (take a new sample) and **Remove from Library**.

Add a tag in **Add tag** and press Enter. Remove one with its ×. **Edit description** changes the description.

## Filter by

The panel on the left narrows the list:

| Group | Filters by |
|---|---|
| Source | BigQuery table, BigQuery view, external table, Cloud Storage files or uploaded files |
| Contains | Data sets with dates or locations |
| Tags | Tags added in Quick Look |
| Number of rows, Number of columns | A minimum, a maximum, or both |

Each filter shows as a chip above the cards. Remove one with its ×, or all with **Clear all**.

## Searching

Type in the search box in the top bar. Suggestions appear as you type, in five groups, with the matching text highlighted:

![Search suggestions](../images/search.png)

| Group | Choosing it |
|---|---|
| Library filters | Filters the Library by an original source (BigQuery data set, Cloud Storage bucket or File upload) or a tag |
| Dashboard filters | Shows the dashboards that use a matching data set |
| Keyword search | Searches names, descriptions, tags and column names for the words you typed |
| Dashboards | Opens a matching dashboard. Shows when it was created, by whom, and its data sets |
| Data sets | Opens a matching data set in Analyze. Shows when it last changed |

Use the arrow keys to move through suggestions and Enter to choose one. Enter with nothing highlighted runs the keyword search. Escape closes the list.

## Adding data

Choose **+ Data set**. The **Add data** dialog has four tabs.

### BigQuery dataset

![Adding tables from a BigQuery data set](../images/add-bigquery.png)

1. Choose the **Project**. Click the box and type to filter. The list shows the projects your administrator set as sources first (marked **Source**), then every other project you have a role on, loaded page by page. To use a project that is not listed, such as one where you can only read a single data set, type its ID and choose **Use project**. The same project is used on the Cloud Storage files tab to list buckets.
2. Filter and choose a BigQuery data set. The list loads page by page, so the first data sets show at once.
3. Tick the tables and views to add, or **Select all tables**. Tables already in the Library are marked **In Library**.
4. If a table you ticked is partitioned by time, choose whether to [read only the latest partition](#tables-partitioned-by-time).
5. Choose **Add N tables**.

### BigQuery table

Type a table or view ID in the form `project.dataset.table` and choose **Add**. Tick **If partitioned by time, read only the latest partition** if you need it.

### Tables partitioned by time

BigQuery can split a table into partitions, such as one for each day. Wayfinder shows this next to the table's name.

- **Load time.** Some tables are split by the time their rows were loaded, which BigQuery keeps out of the table's columns (as `_PARTITIONTIME`). Wayfinder shows it as the column `partition_time`. Use that name in steps and formulas.
- **Latest partition only.** Some tables hold a full copy of their data for each day. Read together, every row repeats. Tick **Read only the latest partition** to use the newest copy alone. BigQuery then reads, and charges for, only that partition when it takes a sample and when it publishes.

To change the choice later, open the data set's Quick Look and use **Read only the latest day** (or hour, month or year). Wayfinder takes a new sample. If you published a data set from this table before the change, publish it again.

A published data set finds the latest partition each time it runs, so a [refresh schedule](wrangle.md#refreshing-a-data-set) or a [flow](flows.md) picks up the newest copy. The Library and Analyze show the copy that was the latest when the sample was taken. **Re-profile** takes a new one.

The latest partition is the newest one with rows. If a day's copy has no rows, the day before is used. If a table was added before version 2.3, choose **Re-profile** to see its partitions.

### Cloud Storage files

1. Choose a bucket, or type its name in **Bucket to open** and choose **Open** (for a bucket you can read but not list).
2. Open folders, then pick a file, or **Use all .csv files here** (or the matching type) for every file of that type in the folder.
3. Check the **GCS URI**, **Name**, **Format** and **BigQuery location**. Wildcards such as `gs://bucket/path/*.parquet` are allowed.
4. Choose **Add**.

Wayfinder creates a BigQuery external table over the files in your working data set. Formats: CSV, JSON, Parquet, ORC, Avro and Iceberg (Iceberg needs a BigLake connection set by your administrator). Google Sheets can be added as external tables too; see [Fixing problems](fixing-problems.md#google-sheets).

### File upload

Upload a file from your computer: Excel (.xlsx), CSV, TSV or TXT, or a ZIP or GZIP file that holds one delimited file. The limit is 30 MB; put larger files in Cloud Storage and use the Cloud Storage files tab.

1. **Choose file**: drop a file on the box, or choose **browse**. Then **Next**.
2. **Preview**: check the data.
   - **My data includes a header row**: untick if the first row is data. Columns are then named `column_1`, `column_2` and so on.
   - **Rows to skip**: lines to leave out at the top, such as a title.
   - **Sheet**: for an Excel file with more than one sheet.
   - Untick a column to leave it out. Click a header to rename it. The type Wayfinder will use shows under each name.
   - Then **Next**.
3. **Create**: enter a **Name**, an optional **Description**, and a **Table name** (filled in from the name). If a table with that name exists, enter a different one. Then **Create**.
4. Choose **Add another data set** or **Return to Library**.

![Previewing an upload](../images/add-upload.png)

The file is loaded into a new BigQuery table, `upload_<table name>`, in your working data set. Text with leading zeros, such as `0123`, stays text.

## Removing data sets

To remove one data set, use **Remove from Library** in its Quick Look.

To remove several:

1. Choose **Select**, next to **+ Data set**. Check boxes appear on the cards.
2. Tick data sets, or **Select all N shown**. Search or filter first to narrow the list.
3. Choose **Remove N from Library**, then **Confirm remove**. **Done** leaves select mode.

![Selecting data sets](../images/library-select.png)

Removing a data set removes it from your Library only. Its BigQuery table or Cloud Storage files are not changed. The exception is a data set made from an uploaded file: its table exists only in your working data set, so it is deleted too. If the data set has a [refresh schedule](wrangle.md#refreshing-a-data-set), that ends.

An [AI assistant](ai-assistants.md#deleting) can also delete a data set you published together with its BigQuery table.
