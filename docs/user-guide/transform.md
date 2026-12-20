# Transform

Transform cleans and reshapes a data set. You build a script of steps. Each step shows at once on the sample, and the whole script compiles to BigQuery SQL. When you are done you either commit the script to the sample or create a new data set from the full source table through Dataform.

Open Transform with **Transform** in Explore, or from Quick Look.

![Transform](../images/transform.png)

## The page

| Part | What it shows |
|---|---|
| **Refined by** | Refinements made in Explore or by clicking a value in the grid. Use them with **Delete records** or **Keep records** |
| **Suggestions** | Steps Wayfinder thinks the data needs, found by checking the sample. No AI is used |
| **Data grid** | The first records of the sample after the script. The toggle switches between the grid and a list of attributes with type and value counts |
| **Transform script** (right) | Your steps in order, with Undo, Show SQL, Commit and Create data set |

## Adding steps

### From a column menu

Open the menu on a column header in the grid.

![The transformation editor](../images/transform-editor.png)

The menu shows the steps that fit the attribute's type, in three groups.

**Quick transforms** apply at once:

| Step | What it does |
|---|---|
| **Change type** | Converts to another BigQuery type, such as STRING, INT64, FLOAT64, NUMERIC, BOOL, DATE, DATETIME or TIMESTAMP |
| **Trim whitespace** | Removes spaces at the start and end of text |
| **Upper, lower or title case** | **UPPER CASE**, **lower case** or **Title Case** |
| **Round** | Rounds numbers to 0, 1 or 2 decimal places |
| **Truncate** | Truncates dates to the year, quarter, month, week, day or hour |
| **Extract to new attribute** | Puts a part of a date, such as the year, month or day of the week, in a new attribute |

**Advanced** steps open an editor first:

| Step | What it does |
|---|---|
| **Group values…** | Maps several values to one |
| **Bin numbers…** | Puts numbers into ranges |
| **Split…** | Splits text on a delimiter into new attributes |
| **Find and replace…** | Replaces text, optionally as a regular expression |
| **Convert with a format…**, **Format as text…** | Converts text to a date or number with a format, or a date to text |
| **Flatten…**, **Flatten JSON…** | Turns the fields of a STRUCT or JSON value into attributes |
| **Unnest into records…** | Turns each item of a list into its own record |
| **Split into records…** | Splits text on a delimiter into one record per part |
| **Predict missing values…** | Fills missing values with BigQuery `AI.PREDICT` (BigQuery only) |
| **Extract from text…** | Pulls a value you describe in words out of a text attribute, with BigQuery `AI.GENERATE` (BigQuery only) |

**Other**:

| Step | What it does |
|---|---|
| **Fill missing values…** | Fills empty values with a fixed value |
| **Custom transform (SQL)…** | Any BigQuery SQL expression, in the transformation editor |
| **Rename…** | Gives the attribute a new name |
| **Delete attribute** | Leaves the attribute out |

### The transformation editor

**Add attribute** above the grid, and **Custom transform (SQL)…**, open the transformation editor:

1. Enter a **New attribute name**, or keep the name to replace the attribute.
2. Write a BigQuery SQL expression. The **Functions** and **Attributes** lists insert text at the cursor.
3. Choose the **Data type**.
4. **Preview** highlights the changed attributes in the grid.
5. **Add to script** adds the step.

### Steps that change the records

The buttons above the grid add steps that work on whole records:

| Button | What it does |
|---|---|
| **Remove duplicates** | Keeps one record for each combination of the attributes you choose. Choose which one: any record, the first or the last by an attribute |
| **Aggregate** | Groups by attributes and adds measures such as count, count distinct, sum, average, minimum and maximum |
| **Validation rule** | Keeps the records that meet a condition, such as "price is positive", or compares two attributes |
| **Delete records** | Deletes the records that match the current refinements |
| **Keep records** | Keeps only the records that match the refinements |
| **Predict** | Adds an attribute predicted by BigQuery `AI.PREDICT` from attributes you choose |
| **Extract from text** | Pulls a value out of text with a language model, described in words (see below) |
| **Join** | Adds attributes from another data set in the Catalog, matched on one to four keys (see below) |
| **Enrich text** | Adds key terms, language, sentiment or places found in a text attribute (see below) |

Prediction learns from the records that already have a value for the attribute, and fills only the records that are empty. It needs at least 20 records with a value. For text or true/false it can only predict values it has seen, and needs at least 3 records for each value on average. With fewer, the step reports an error instead of guessing the same value for every record. Choose attributes to predict from that are related to the one you predict: a free-text name or ID usually gives poor results.

**Extract from text** reads each value of a text attribute and returns the part you describe in plain words, such as "customer name" from an opportunity name like "Rapha - Data Migration + BQ". It can fill the missing values of another text attribute, leaving existing values as they are, or create a new attribute. It is not a pattern or regular expression: a Gemini model in BigQuery (`AI.GENERATE`) reads the text. Records where the model finds nothing stay empty. The model runs once for each record, so previews on the sample stop at 10,000 records, and Google charges for each call. Previews run with your own Google credentials, so you need the Vertex AI User role (`roles/aiplatform.user`) in the Wayfinder project; **Create data set** runs it as the Dataform service account, which the installer gives the same role. Check a sample of the results: a model can return a wrong value.

**Join** adds attributes from another data set in the Catalog. Choose the data set, then the key pairs: an attribute here and the matching attribute there (the same name is chosen when there is one). Choose the attributes to add; by default all of them except the keys. **Keep all records here** keeps records with no match, with the new attributes empty. **Keep matching records only** drops them. **Keep all records from both** also adds the other data set's records that match nothing here. **One match per record** (on by default) takes one matching record when the other data set has several, so records are not repeated. If an added attribute has the same name as one here, enter a **Prefix**. Both data sets must be in the same BigQuery location. Joined data sets are read in full, not from their sample.

**Enrich text** adds attributes found in a text attribute. It is also on a text column's menu. Choose the text, then what to find:

| Choice | Adds | How |
|---|---|---|
| **Key terms** | `<name>_key_terms`, a list of words | TF-IDF: words frequent in the text and rare in the other records score highest. Common English words and words under 3 letters are left out. Choose 1 to 20 terms per record. Plain SQL, so it runs in local mode too |
| **Language** | `<name>_language`, such as English | A Gemini model in BigQuery (`AI.GENERATE`) |
| **Sentiment** | `<name>_sentiment` (positive, negative, neutral or mixed) and `<name>_sentiment_score` (-1 to 1) | The same model |
| **Places** | `<name>_place`, `<name>_country` and `<name>_location`, a map point | The same model. It names the main place in the text and gives its coordinates. Records that name no place stay empty |

`<name>` is the text attribute's name unless you enter another under **Name new attributes after**. Language, sentiment and places need BigQuery, call the model once for each record with text (previews stop at 10,000 records), and have the same cost and permission needs as **Extract from text**. Key terms depend on all the records in the data, so the sample and a created data set can give different terms for the same text. To refine on single key terms in Explore, add **Unnest into records** for the list, which Suggestions offers.

**Show whitespace** marks leading and trailing spaces in the grid.

### Suggestions

**Suggestions (N)** lists issues found in the sample: text that holds numbers, dates or yes/no values, values with spaces at the start or end, inconsistent case, JSON or STRUCT values to flatten, lists to unnest, attributes that are always empty, and exact duplicate records. **Apply** adds the step; **Open…** opens its editor first; × dismisses the card.

### Describe a change

If your administrator has turned on a language model, **Describe a change** takes a request in plain words, such as "split name into first and last name". It proposes steps, each checked by compiling it first. **Preview** shows a step on the grid; **Add** adds it. See [Language-model features](language-model.md).

## The script

Each step shows in **Transform script**. Use the arrows to move a step up or down, **Edit** to change it, and the bin to delete it. **Undo** reverses the last change. **Show SQL** shows the BigQuery SQL for the whole script.

## Saving the result

You have two choices.

**Commit to project (sample)** applies the script to the sample. Explore and Discover then show the transformed data. The source table is not changed. Committed steps are marked **committed**. To go back, delete the steps and commit again; the sample returns to the source data.

**Create data set…** makes a new BigQuery table from the full source table:

1. Enter a **Table name** and an optional **Description**.
2. Choose **Run in Dataform**. Wayfinder writes a Dataform SQLX file and runs it.
3. **Dataform output** shows the file path and the run state. When it shows **Done**, choose **Explore** with the new name. The new table is in your output data set and in the Catalog.

**Show SQLX** shows the Dataform file.

### Refreshing a data set

After a data set is created, **Refresh schedule** shows under **Dataform output**. A refresh runs the latest SQLX again on the full source table, so the table picks up new source data. If you change the script, create the data set again with the same table name: later refreshes use the new SQLX.

- **Refresh now** runs it at once.
- **Schedule refresh…** runs it every hour (at the minutes past the hour you choose), every day at a time, or every week on a day and time. Times are in your browser's time zone. The box shows the next and last refresh, and the error if the last one failed.
- **Change**, then **Repeat: Off**, removes the schedule.

A refresh that is still running when the next one is due skips that one. Refreshes run as you: if your Wayfinder account is disabled, or your Google sign-in is revoked, they fail until you sign in again. On Cloud Run, each schedule has a Cloud Scheduler job that wakes Wayfinder at the set time (the installer grants what it needs).

Dataform runs as the service account your administrator set, so that account needs to read the source table. See [Troubleshooting](troubleshooting.md#dataform).
