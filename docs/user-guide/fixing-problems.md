# Fixing problems

Most messages come straight from BigQuery or Cloud Storage. This page lists the common ones.

## Signing in

| Message | What to do |
|---|---|
| Accounts from *domain* cannot sign in to this Wayfinder | Use an account from an allowed domain, or ask an administrator to add yours |
| Allow Wayfinder to use BigQuery and Cloud Storage when you sign in | Sign in again, and tick every permission that Google asks for |
| Sign in again so Wayfinder can use your Google access | Your Google access has ended. Sign out and in again |
| Your Wayfinder account is disabled. Ask an administrator. | See [Users](administration.md#users) |
| Google sign-in is not set up | The installation has no OAuth client. See the [install guide](https://github.com/rittmananalytics/cloud-data-wayfinder/blob/main/docs/install.md) |

## Access denied

Wayfinder reads data with your own Google account. **Access Denied** or **Permission denied** means that your account cannot read that table, view or file. Ask the owner of the Google Cloud project for:

- **BigQuery Data Viewer** on the dataset, to read tables.
- **Storage Object Viewer** on the bucket, to read files.
- **BigQuery Job User** on the billing project, to run queries.

A view also needs read access to the tables behind it, unless it is an authorised view.

## Buckets and files

| Message | What to do |
|---|---|
| Your account cannot list the buckets in *project* | Type the bucket's name under **Bucket to open** and choose **Open** |
| URI must start with gs:// | Enter an address such as `gs://bucket/folder/file.csv` |
| Iceberg tables need a BigLake connection | Ask an administrator to set it |
| Error while reading data … CSV | The file does not match the format. Check the delimiter, quotes and header |
| The file is larger than 30 MB | Put it in Cloud Storage and add it from there |
| A table named *name* already exists | Enter another table name |

Formulas in an Excel file are read as their last saved values.

## Locations

BigQuery cannot join or copy data between locations, such as `EU` and `europe-west2`.

- For Cloud Storage files, choose the **BigQuery location** that matches the bucket.
- Data sets that you join or link must be in the same location.
- Export to a BigQuery dataset in the same location as the data.

## Google Sheets

A BigQuery table over a Google Sheet needs access to Google Drive too. If you see "This table reads a Google Sheet or Drive file":

1. Sign out of Wayfinder and in again. Tick the Google Drive permission when Google asks.
2. Check that the sheet is shared with your Google account.
3. To publish from such a table, share the sheet with the Dataform service account too.

Without Google sign-in, share the sheet with the account that Wayfinder runs as.

## A histogram without its first bar

Before version 2.0, histograms of some number and date columns left out the first bar. Choose **Re-profile** in the data set's Quick Look to correct data sets that you added before then.

## Insights

| Message | What to do |
|---|---|
| Needs BigQuery | This insight is not available in local mode |
| Not enough data, or an error about the time series | Choose a longer period, such as month in place of week, or remove filters |
| A function is not found or not enabled | Ask an administrator. The billing project must allow BigQuery AI functions |

## Publishing

Publishing runs in Dataform, as the service account that your administrator set.

| Message | What to do |
|---|---|
| Dataform is not configured | Ask an administrator to set the region, repository and service account |
| Dataform could not compile the steps | Look for a step that is marked, then change or delete it |
| Access Denied during a run | The service account needs **BigQuery Data Viewer** on the source and **BigQuery Data Editor** on the output dataset |

## Embedding

| What you see | What to do |
|---|---|
| **Embed** does not show on a dashboard | An administrator must turn on [embedding](administration.md#embedding) |
| The browser refuses to show the frame | Add the site to **Sites that may show them**. Give `https://` and the port, if it has one |
| This dashboard is no longer available here | The embed was turned off, or the dashboard was deleted |
| The token for this dashboard is not valid | Check the signing secret, that the token is signed with HS256, and that it has `exp` |
| The token for this dashboard must expire within 24 hours | Use a shorter time |

## AI assistants

| What you see | What to do |
|---|---|
| The assistant cannot reach the address | Check that Wayfinder is open to the internet over HTTPS, and that the address ends in `/mcp` |
| **AI assistants** is not in the person menu | An administrator must turn on the [MCP server](administration.md#ai-assistants) |
| The person's Google sign-in has expired | Sign in to Wayfinder again in your browser, then ask again |
| The [skills](ai-assistants.md#skills) do not show in Claude | Wait up to a day, and check that skills are turned on for your plan. Until then, ask the assistant to use its `read_skill` tool |
| A new tool is missing after an upgrade | Disconnect the assistant and connect it again |
| The assistant cannot delete a data set | The message names what still uses it. Change or delete that first. Tables you did not publish from Wayfinder can only be taken out of the Library |

## Something else

- A page that keeps updating: reload it. Filters are kept in the address.
- A data set that stays unfinished or shows an error: open its Quick Look and choose **Re-profile**.
- Report a problem on [GitHub](https://github.com/rittmananalytics/cloud-data-wayfinder/issues).
