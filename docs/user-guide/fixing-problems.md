# Troubleshooting

Most messages come straight from BigQuery or Cloud Storage. This page lists the common ones and what to do.

## Signing in

| Message | What to do |
|---|---|
| Accounts from *domain* cannot sign in to this Wayfinder | Your administrator limits sign-in to some email domains. Sign in with an account from an allowed domain, or ask them to add yours |
| Allow Wayfinder to use BigQuery and Cloud Storage when you sign in | Sign in again and tick every permission Google asks for |
| Sign in again so Wayfinder can use your Google access | Your Google access has expired or was withdrawn. Sign out and sign in again |
| Your Wayfinder account is disabled. Ask an administrator. | An administrator has disabled your account. See [Users](administration.md#users) |
| Google sign-in is not set up | The installation is missing its OAuth client. See the [install guide](https://github.com/rittmananalytics/cloud-data-wayfinder/blob/main/docs/install.md) |

## Access denied

Wayfinder reads data with your own Google account. If BigQuery says **Access Denied** or **Permission denied**, your account cannot read that table, view or file. Ask the owner of the Google Cloud project for:

- **BigQuery Data Viewer** on the data set, to read tables.
- **Storage Object Viewer** on the bucket, to read files.
- **BigQuery Job User** on the project that runs queries (shown on the Administration page), to run queries.

A view also needs read access to the tables it reads, unless it is an authorised view.

## Buckets and files

| Message | What to do |
|---|---|
| Your account cannot list the buckets in *project*. Open a bucket you can read by name instead. | You can read some buckets but not list them all. Type the bucket name in **Bucket to open** and choose **Open** |
| URI must start with gs:// | Enter a Cloud Storage address such as `gs://bucket/folder/file.csv` |
| Iceberg tables need WAYFINDER_BIGLAKE_CONNECTION to be set | Ask your administrator to set the BigLake connection |
| Error while reading data … CSV | The file does not parse as the format chosen. Check the delimiter, quoting and header. Text with line breaks inside quotes is supported |

## Location

BigQuery cannot join or copy data between locations, such as `EU` and `europe-west2`.

- Wayfinder keeps a working data set for each location you use, so samples stay next to their source.
- For Cloud Storage files, choose the **BigQuery location** that matches the bucket.
- **Linked data sets must be in the same location**: a link in Discover can only join data sets in the same location.
- Export to a BigQuery table in the same location as the data set.

## Google Sheets

A BigQuery external table over a Google Sheet needs Google Drive access as well as BigQuery access. If you see "This table reads a Google Sheet or Drive file":

1. Sign out of Wayfinder and sign in again. Tick the Google Drive permission when Google asks.
2. Check that the sheet is shared with your Google account.
3. Without Google sign-in, share the sheet with the account Wayfinder runs as.

## Uploads

| Message | What to do |
|---|---|
| The file is larger than 30 MB. Put it in Cloud Storage and add it from there. | Upload the file to a bucket, then use the Cloud Storage files tab |
| A table named *name* already exists. Enter a different table name. | Enter a new table name on the Create step |
| Choose at least one attribute to include. | Tick at least one attribute on the Preview step |

An Excel file is read from its first sheet unless you choose another. Formulas are read as their last saved values.

## Analyze

| Message | What to do |
|---|---|
| Analyze needs BigQuery. It is not available in local mode. | Use a BigQuery installation |
| Key drivers needs a count or a sum | Choose **Number of records** or a sum as the measure |
| Enter the split date as YYYY-MM-DD | Type the date in that form |
| Not enough data, or a BigQuery error about the time series | Forecast and anomaly detection need enough periods with data. Choose a coarser grain or remove refinements |

The BigQuery AI functions need the project that runs queries to allow them. If BigQuery says a function is not found or not enabled, ask your administrator.

## Dataform

**Create data set…** in Transform runs in Dataform as the service account your administrator set.

| Message | What to do |
|---|---|
| Dataform is not configured | Ask your administrator to set the Dataform region, repository and service account |
| Dataform could not compile the script | A step does not compile. Use **Show SQL** to find it, then edit or delete the step |
| A run fails with Access Denied | The Dataform service account needs **BigQuery Data Viewer** on the source data set and **BigQuery Data Editor** on the output data set |
| *table* already exists. Choose a new table name. | Enter a different table name |

## Something else

- **Updating…** that does not clear: reload the page. Refinements are kept in the address.
- A data set stuck on **profiling** or showing **error**: open its Quick Look and choose **Re-profile**.
- Report a problem on [GitHub](https://github.com/rittmananalytics/cloud-data-wayfinder/issues).
