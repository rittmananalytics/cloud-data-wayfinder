# Library

The Library holds every data set you have added. It opens on the ones you are most likely to want.

![The Library](../images/library.png)

| Part | What it shows |
|---|---|
| **Pick up where you left off** | Your recent work. Choose a card to go back to it |
| **Recently viewed** | The last 8 data sets you opened |
| **Most popular** | The 8 data sets that people open most |

Choose **All** at the top right to see every data set. Choose **Recent and popular** to go back.

Each data set has a card with its name, description, source, rows, columns, how many times it was opened and when it last changed. A calendar means it has dates, and a pin means it has places. **New** marks data sets added in the last 7 days.

## Finding a data set

| Control | What it does |
|---|---|
| Filter box | Searches every data set. Finds words in names, descriptions, tags and column names |
| **Source** | Kind of source, and the BigQuery dataset or bucket it is stored in |
| **Contains** | Data sets with dates or places |
| **Tags** | Tags that you have added |
| **Rows and columns** | A smallest and largest size |
| **Recent and popular**, **All** | The view the Library opens on, or every data set |
| **Sort** | In **All**: by name, last updated, most rows or most viewed |

## Previewing rows

Choose **Preview** on a card to see the first rows of a data set in the middle of the page. Choose 10, 50, 100 or 500 rows. **Analyze** opens the data set. Escape closes the preview.

![Preview of a data set](../images/library-preview.png)

## Details of a data set

Choose a card to open its details under it, across the page. **Analyze**, **Wrangle** and **Add to dashboard** are at the top right. The arrows go to the data set before or after. Choose the card again to close them.

![Details of a data set](../images/library-details.png)

| Tab | Contents |
|---|---|
| **Overview** | Size, how many cells are filled, the most useful columns, the source, and the dashboards that use it |
| **Columns** | Every column, with its type, values and missing values |
| **Preview** | The first rows |
| **Related** | Data sets that hold a column with the same name and matching values, ready to join |

Two columns count as related when at least half of the different values in the smaller one, and at least 3 values, are in both. Long text, yes or no columns, lists and records are not compared.

From here you can edit the description, add and remove tags, and choose **Analyze**, **Wrangle** or **Add to dashboard**. The menu at the end has:

- **Pin to the menu**, so that the data set is one click away on every page.
- **Profile again**, which takes a new sample.
- **Suggest a description**, if a [language model](language-model.md) is turned on.
- **Remove from the Library**.

## Adding data

Choose **Add data**, then where the data is.

### BigQuery

![Adding BigQuery tables](../images/add-bigquery.png)

1. Choose the **Project**. Projects set by your administrator come first, marked **Source**, then every other project you have a role on. If a project is not listed, type its ID and choose **Use project**.
2. Choose a dataset. Type in **Filter datasets** to narrow the list.
3. Tick the tables and views you want. Tables you already have are marked **In Library**.
4. Choose **Add data sets**.

If you know the full name of a table, choose **Add by ID** and enter `project.dataset.table`.

### Cloud Storage

1. Choose a bucket. If you can read a bucket but not list it, type its name under **Bucket to open** and choose **Open**.
2. Open folders, then choose a file. **Use all … files here** takes every file of the same type in the folder.
3. Check the files, name, format and BigQuery location. A `*` in the address stands for any text, such as `gs://bucket/path/*.parquet`.
4. Choose **Add data set**.

The files stay where they are, and BigQuery reads them from there. Formats: CSV, JSON, Parquet, ORC, Avro and Iceberg. Iceberg needs a BigLake connection, which your administrator sets.

### This computer

Add an Excel (.xlsx), CSV, TSV or TXT file, or a ZIP or GZIP file that holds one of these. The largest size is 30 MB. Put larger files in Cloud Storage.

![Adding a file](../images/add-upload.png)

1. Drop the file on the page, or choose **Choose a file**.
2. Check the rows shown:
   - Untick **First row has column names** if the first row is data.
   - Set the number of rows to skip at the top, such as a title.
   - Choose the sheet, if an Excel file has more than one.
   - Untick a column to leave it out, or type over its name to change it.
3. Enter a name, a description and the BigQuery table name.
4. Choose **Add data set**.

The file becomes a BigQuery table in your working dataset. Text with leading zeros, such as `0123`, stays text.

### Google Sheets

Add a sheet as a BigQuery table first, then add that table here. See [Google Sheets](fixing-problems.md#google-sheets).

## Removing data sets

To remove one, open its details and choose **Remove from the Library** from the menu.

To remove several, choose **Select**, tick their cards or choose **Select all**, then choose **Remove from the Library**.

The source table or files are not changed. The exception is a file you added from your computer: its table exists only in Wayfinder, so it is deleted.
