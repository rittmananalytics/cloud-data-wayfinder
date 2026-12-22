# Wrangle

Wrangle cleans and reshapes a data set. You build a list of steps. Each step shows at once on the sample, and the steps compile to BigQuery SQL. When you are done, publish a new data set from the full source table through Dataform, or use the steps in Analyze only.

Open Wrangle with **Wrangle** in Analyze, from Quick Look, or from the **Wrangles** tab in the Library.

![Wrangle](../images/wrangle.png)

## The page

| Part | What it shows |
|---|---|
| **Filtered by** | Filters made in Analyze or by clicking a value in the grid. Use them with **Delete rows** or **Keep rows** |
| **Suggestions** | Steps Wayfinder thinks the data needs, found by checking the sample. No AI is used |
| **Data grid** | The first rows of the sample after the steps. The toggle switches between the grid and a list of columns with type and value counts |
| **Steps** (right) | Your steps in order, with Undo, Show SQL, **Use in Analyze only** and **Publish data set…** |

## Adding steps

### From a column menu

Open the menu on a column header in the grid.

![A column menu](../images/wrangle-column.png)

The menu shows the steps that fit the column's type, in three groups.

**Quick changes** apply at once:

| Step | What it does |
|---|---|
| **Change type** | Converts to another BigQuery type, such as STRING, INT64, FLOAT64, NUMERIC, BOOL, DATE, DATETIME or TIMESTAMP |
| **Trim whitespace** | Removes spaces at the start and end of text |
| **Upper, lower or title case** | **UPPER CASE**, **lower case** or **Title Case** |
| **Round** | Rounds numbers to 0, 1 or 2 decimal places |
| **Truncate** | Truncates dates to the year, quarter, month, week, day or hour |
| **Extract to new column** | Puts a part of a date, such as the year, month or day of the week, in a new column |

**Advanced** steps open an editor first:

| Step | What it does |
|---|---|
| **Group values…** | Maps several values to one |
| **Bin numbers…** | Puts numbers into ranges |
| **Split…** | Splits text on a delimiter into new columns |
| **Find and replace…** | Replaces text, optionally as a regular expression |
| **Convert with a format…**, **Format as text…** | Converts text to a date or number with a format, or a date to text |
| **Flatten…**, **Flatten JSON…** | Turns the fields of a STRUCT or JSON value into columns |
| **Unnest into rows…** | Turns each item of a list into its own row |
| **Split into rows…** | Splits text on a delimiter into one row per part |
| **Predict missing values…** | Fills missing values with BigQuery `AI.PREDICT` (BigQuery only) |
| **Extract from text…** | Pulls a value you describe in words out of a text column, with BigQuery `AI.GENERATE` (BigQuery only) |
| **Enrich text…** | Adds key terms, language, sentiment or places found in the text |

**Other**:

| Step | What it does |
|---|---|
| **Fill missing values…** | Fills empty values with a fixed value |
| **Custom formula (SQL)…** | Any BigQuery SQL expression, in the formula editor |
| **Rename…** | Gives the column a new name |
| **Delete column** | Leaves the column out |

### The formula editor

![The formula editor](../images/wrangle-formula.png)

**Add column** above the grid, and **Custom formula (SQL)…**, open the formula editor:

1. Enter a **New column name**, or keep the name to replace the column.
2. Write a BigQuery SQL expression. The **Functions** and **Columns** lists insert text at the cursor.
3. Choose the **Data type**.
4. **Preview** highlights the changed columns in the grid.
5. **Add to steps** adds the step.

### Steps that change the rows

The buttons above the grid add steps that work on whole rows:

| Button | What it does |
|---|---|
| **Remove duplicates** | Keeps one row for each combination of the columns you choose. Choose which one: any row, the first or the last by a column |
| **Aggregate** | Groups by columns and adds measures such as count, count distinct, sum, average, minimum and maximum |
| **Validation rule** | Keeps the rows that meet a condition, such as "price is positive", or compares two columns |
| **Delete rows** | Deletes the rows that match the current filters |
| **Keep rows** | Keeps only the rows that match the filters |
| **Predict** | Adds a column predicted by BigQuery `AI.PREDICT` from columns you choose |
| **Extract from text** | Pulls a value out of text with a language model, described in words (see below) |
| **Join** | Adds columns from another data set in the Library, matched on one to four keys (see below) |
| **Enrich text** | Adds key terms, language, sentiment or places found in a text column (see below) |

Prediction learns from the rows that already have a value for the column, and fills only the rows that are empty. It needs at least 20 rows with a value. For text or true/false it can only predict values it has seen, and needs at least 3 rows for each value on average. With fewer, the step reports an error instead of guessing the same value for every row. Choose columns to predict from that are related to the one you predict: a free-text name or ID usually gives poor results.

**Extract from text** reads each value of a text column and returns the part you describe in plain words, such as "customer name" from an opportunity name like "Acme - Data migration". It can fill the missing values of another text column, leaving existing values as they are, or create a new column. It is not a pattern or regular expression: a Gemini model in BigQuery (`AI.GENERATE`) reads the text. Rows where the model finds nothing stay empty. The model runs once for each row, so previews on the sample stop at 10,000 rows, and Google charges for each call. Previews run with your own Google credentials, so you need the Vertex AI User role (`roles/aiplatform.user`) in the Wayfinder project; **Publish data set** runs it as the Dataform service account, which the installer gives the same role. Check a sample of the results: a model can return a wrong value.

**Join** adds columns from another data set in the Library. Choose the data set, then the key pairs: a column here and the matching column there (the same name is chosen when there is one). Choose the columns to add; by default all of them except the keys. **Keep all rows here** keeps rows with no match, with the new columns empty. **Keep matching rows only** drops them. **Keep all rows from both** also adds the other data set's rows that match nothing here. **One match per row** (on by default) takes one matching row when the other data set has several, so rows are not repeated. If an added column has the same name as one here, enter a **Prefix**. Both data sets must be in the same BigQuery location. Joined data sets are read in full, not from their sample.

**Enrich text** adds columns found in a text column. It is also on a text column's menu. Choose the text, then what to find:

| Choice | Adds | How |
|---|---|---|
| **Key terms** | `<name>_key_terms`, a list of words | TF-IDF: words frequent in the text and rare in the other rows score highest. Common English words and words under 3 letters are left out. Choose 1 to 20 terms per row. Plain SQL, so it runs in local mode too |
| **Language** | `<name>_language`, such as English | A Gemini model in BigQuery (`AI.GENERATE`) |
| **Sentiment** | `<name>_sentiment` (positive, negative, neutral or mixed) and `<name>_sentiment_score` (-1 to 1) | The same model |
| **Places** | `<name>_place`, `<name>_country` and `<name>_location`, a map point | The same model. It names the main place in the text and gives its coordinates. Rows that name no place stay empty |

`<name>` is the text column's name unless you enter another under **Name new columns after**. Language, sentiment and places need BigQuery, call the model once for each row with text (previews stop at 10,000 rows), and have the same cost and permission needs as **Extract from text**. Key terms depend on all the rows in the data, so the sample and a published data set can give different terms for the same text. To filter on single key terms in Analyze, add **Unnest into rows** for the list, which Suggestions offers.

**Show whitespace** marks leading and trailing spaces in the grid.

### Suggestions

**Suggestions (N)** lists issues found in the sample: text that holds numbers, dates or yes/no values, values with spaces at the start or end, inconsistent case, JSON or STRUCT values to flatten, lists to unnest, columns that are always empty, and exact duplicate rows. **Apply** adds the step; **Open…** opens its editor first; × dismisses the card.

### Describe a change

If your administrator has turned on a language model, **Describe a change** takes a request in plain words, such as "split name into first and last name". It proposes steps, each checked by compiling it first. **Preview** shows a step on the grid; **Add** adds it. See [Language model](language-model.md).

## The steps

Each step shows in **Steps**, on the right. Use the arrows to move a step up or down, **Edit** to change it, and the bin to delete it. **Undo** reverses the last change. **Show SQL** shows the BigQuery SQL for all the steps.

## Saving the result

You have two choices.

**Use in Analyze only** applies the steps to the sample. Analyze and dashboards then show the changed data. The source table is not changed. These steps are marked **in use**. To go back, delete the steps and choose **Use in Analyze only** again; the sample returns to the source data.

**Publish data set…** makes a new BigQuery table from the full source table:

1. Enter a **Table name** and an optional **Description**.
2. Choose **Publish**. Wayfinder writes a Dataform SQLX file and runs it.
3. **Published data set** shows the file path and the run state. When it shows **Published**, choose **Analyze** with the new name. The new table is in your output data set and in the Library.

**Show SQLX** shows the Dataform file.

![Publishing a data set](../images/wrangle-publish.png)

### The Wrangles tab

The **Wrangles** tab in the Library lists your wrangles, with the latest first. **+ Wrangle** starts one: choose the data set to work on.

![The Wrangles tab](../images/wrangles.png)

Each data set you have published is one wrangle, with its source, number of steps, schedule, last run and the flows it is in. Steps that are not published show under the name of their data set, as **Not published yet**.

| Action | What it does |
|---|---|
| **Open** | Opens the steps |
| **Refresh now** | Runs the published steps again on the full source table |
| **Schedule** | Sets or changes the refresh schedule |
| **Data set** | Opens the published data set in the Library |

A data set has one list of steps. If you published several data sets from the same source, **Open** shows the steps as they are now for all of them.

To take a published wrangle off the list, remove its data set from the Library.

### Refreshing a data set

After a data set is published, **Refresh schedule** shows under **Published data set**. A refresh runs the latest SQLX again on the full source table, so the table picks up new source data. If you change the steps, publish again with the same table name: later refreshes use the new SQLX. If the data set reads only the [latest partition](library.md#tables-partitioned-by-time) of its table, each refresh finds the newest one.

- **Refresh now** runs it at once.
- **Schedule refresh…** runs it every hour (at the minutes past the hour you choose), every day at a time, or every week on a day and time. Times are in your browser's time zone. The box shows the next and last refresh, and the error if the last one failed.
- **Change**, then **Repeat: Off**, removes the schedule.

To refresh several data sets in order, use a [flow](flows.md).

A refresh that is still running when the next one is due skips that one. Refreshes run as you: if your Wayfinder account is disabled, or your Google sign-in is revoked, they fail until you sign in again. On Cloud Run, each schedule has a Cloud Scheduler job that wakes Wayfinder at the set time (the installer grants what it needs).

Dataform runs as the service account your administrator set, so that account needs to read the source table. See [Fixing problems](fixing-problems.md#publishing).
