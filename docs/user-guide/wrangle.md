# Wrangle

Wrangle cleans and reshapes a data set. You add steps, and the grid shows the result of each one straight away on the sample. When the data is right, you publish it as a new data set. The source is never changed.

![Wrangle](../images/wrangle.png)

| Part | What it shows |
|---|---|
| **Steps**, on the left | Every step in order, from the source to the result |
| Filter row | [Filters](filters.md), which you can turn into steps |
| Buttons above the grid | Steps that change the rows or add columns |
| Suggestions | Steps that Wayfinder thinks the data needs |
| Grid | The first 100 rows of the sample, after the steps. Shaded cells are empty |

The menu at the end of the buttons shows spaces in text, or lists the columns in place of the rows.

## Changing a column

Click a column heading. A menu drops down with the steps that suit that column.

![Changing a column](../images/wrangle-column.png)

At the top of the menu you can change its type or **Rename** it. **Delete column** is at the end. Between them:

| Step | For | What it does |
|---|---|---|
| **Trim spaces** | Text | Removes spaces at the start and end |
| **Change case** | Text | UPPER CASE, lower case or Title Case |
| **Find and replace** | Text | Replaces text, with a regular expression if you need one |
| **Split and keep a part** | Text | Splits at a character and keeps one part |
| **Read as a date** | Text | Turns text into a date, using its format |
| **Round** | Numbers | To 0, 1 or 2 decimal places |
| **Group into bands** | Numbers | Puts numbers into ranges |
| **Start of the period** | Dates | Moves each date to the start of its month, week and so on |
| **Add a column for a part** | Dates | Adds the year, month, day of the week and so on |
| **Write as text** | Dates | Writes the date in a format you choose |
| **Group values** | Text, numbers | Maps several values to one |
| **Fill empty cells** | All | Uses a fixed value |
| **Predict empty cells** | Most | Uses BigQuery `AI.PREDICT`. See [Predict](#predict) |
| **Flatten**, **Flatten JSON** | Records, JSON | Makes a column for each field |
| **Make a row for each item** | Lists | One row for each item |
| **Split into rows** | Text | Splits at a character and makes a row for each part |
| **Extract from text** | Text | Finds a value that you describe. See [Extract text](#extract-text) |
| **Enrich text** | Text | Adds key terms, language, sentiment or places. See [Enrich text](#enrich-text) |
| **Write a formula** | All | Any BigQuery SQL expression |

Steps with choices apply at once. Steps that end in `…` open a short form above the grid, with **Preview** and **Add step**.

![Find and replace, previewed in the grid](../images/wrangle-replace.png)

## Filtering rows

Click a value in the grid, or use **Add filter**. Then choose **Keep these rows** or **Remove these rows** to make a step of it.

## Adding a column

**Add column** opens the formula editor.

![Adding a column with a formula](../images/wrangle-formula.png)

1. Enter a name. Use the name of a column that exists to change that column.
2. Write a BigQuery SQL expression. **Functions** and **Columns** on the right insert text for you.
3. **Preview** tints the new column in the grid.
4. **Add step**.

## Steps that change the rows

### Join

Adds columns from another data set in the Library.

1. Choose the data set.
2. Choose the matching columns, up to 4 pairs. If both have a column with the same name, it is chosen for you.
3. Choose what to keep: all rows here, only rows that match, or all rows from both.
4. Tick the columns to add.

By default each row takes one match, so rows are not repeated. If a name is in both data sets, enter a prefix. Both must be in the same BigQuery location. The other data set is read in full, not from its sample.

### Group

Makes one row for each group, with measures such as count, total, average, lowest and highest.

### Remove duplicates

Keeps one row for each combination of the columns you choose: any row, or the first or last in the order of a column.

### Check rows

Keeps the rows that pass a condition, such as "price is positive". When you publish, the rows that fail go to a second table ending in `_errors`, with the name of the check.

### Predict

Fills empty cells, or adds a column, from the other columns. BigQuery only. It learns from rows that have a value, and needs at least 20 of them. For text and yes or no columns it can predict only values it has seen, and needs at least 3 rows for each value on average. Choose columns that are related to the one you predict. A name or an ID is seldom useful.

### Extract text

Reads each value of a text column and returns the part you describe in plain words, such as "customer name" from "Rapha - Data Migration + BQ". It fills the empty cells of another column, or adds a new one. BigQuery only: a Gemini model reads the text (`AI.GENERATE`). Rows where it finds nothing stay empty. Check some of the results, because a model can be wrong.

### Enrich text

| Choice | Adds | How |
|---|---|---|
| **Key terms** | A list of words | Words that are common in the row and rare in the others. Also works in local mode |
| **Language** | The language's name | A Gemini model in BigQuery |
| **Sentiment** | Positive, negative, neutral or mixed, and a score from -1 to 1 | The same model |
| **Places** | The main place, its country and a map point | The same model |

Key terms depend on all the rows, so the sample and the published data can give different terms for the same text.

### Cost of the AI steps

Predict, Extract text, and the language, sentiment and places choices use Google models, and Google charges for each run. Extract and Enrich call the model once for each row, so previews stop at 10,000 rows. You need the Vertex AI User role in the project that runs queries. The installer can grant it.

## Suggestions

Wayfinder checks the sample for common problems: text that holds numbers, dates or yes and no; extra spaces; mixed case; JSON and records to flatten; lists; empty columns; and duplicate rows. No AI is used.

**Apply** adds the step. **Open** shows its form first. **Dismiss** hides it.

## Describe a change

If a language model is turned on, type what you want in plain words, such as "make city title case and remove rides under £5". See [Language model](language-model.md#describe-a-change).

## Changing steps

- Choose a step to change it.
- Point at a step to move it up or down, or delete it.
- **Undo** reverses the last change.
- The `<>` button shows the SQL for all the steps.

A step that no longer works is marked, with the reason.

## Using the result

There are two choices under the steps.

**Use in Analyze only** shows the steps in Analyze and on dashboards, on the sample. No new table is made. To go back, delete the steps and choose it again.

**Publish data set** makes a new table from the whole source.

## Publishing

![Publishing a data set](../images/wrangle-publish.png)

1. Enter a name and a description.
2. Choose **Publish**. Wayfinder writes the steps as a Dataform file and runs it.
3. When it shows **Published**, open the new data set. It is in the Library and in your output dataset in BigQuery.

**Show file** shows the Dataform file. **Publish again** replaces the data after you change the steps.

Dataform runs as the service account your administrator set, so that account must be able to read the source.

### Refreshing

A refresh runs the published steps on the source again, so the table picks up new data.

- **Refresh now** runs it at once.
- **Schedule refresh** runs it every hour, every day or every week, in your time zone.
- **Change**, then **Off**, stops the schedule.

If you change the steps, publish again: later refreshes then use the new steps. A refresh is skipped if the one before it is still running. Refreshes run as you, so they stop if your account is disabled or your Google sign-in is withdrawn.
