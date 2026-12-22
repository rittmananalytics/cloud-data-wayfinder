# Getting started

## Signing in

If your installation uses Google sign-in, open Wayfinder and choose **Sign in with Google**. Wayfinder reads BigQuery and Cloud Storage with your own Google account, so you see only the data that you can already read in Google Cloud.

![The sign-in page](../images/sign-in.png)

An installation without sign-in has one local user, who is also the administrator.

## The screen

The dark bar at the top is on every page:

| Item | What it does |
|---|---|
| **cloud data wayfinder** logo | Goes back to the Library |
| Search box | Searches data sets, columns, tags and dashboards as you type. See [Searching](library.md#searching) |
| Gear | Administration (administrators only) |
| **?** | Opens this guide at the page for the screen you are on |
| Person | Your name and role, **AI assistants** if they are turned on, and **Sign out** |

## The five areas

1. **Library**: find a data set, see what it holds, and add new ones.
2. **Analyze**: look at one data set column by column, draw charts, and find patterns.
3. **Wrangle**: clean and reshape a data set, then publish the result as a new one. The list of wrangles is a tab in the Library.
4. **Dashboards**: put charts, tables and maps on pages, and share them. The list of dashboards is a tab in the Library.
5. **Flows**: run published wrangles in order, now or on a schedule. Also a tab in the Library.

You can move between Analyze, Wrangle and a dashboard with the links at the top right of each page.

## A first session

1. In the Library, choose **+ Data set** and add a BigQuery table or a file. See [Adding data](library.md#adding-data).
2. Wait for the card's status to change from **profiling** to ready. Large tables take a minute or two.
3. Choose **Preview** on the card to see the first rows, or click the card to open its Quick Look.
4. Choose **Analyze**. Click a value in any tile to filter. Every other tile updates.
5. Choose **Wrangle** to fix values, or **New dashboard with this data set** in the Quick Look to start a dashboard.

## Terms

| Term | Meaning |
|---|---|
| Data set | A BigQuery table or view, a set of Cloud Storage files, or a file from your computer, listed in the Library |
| BigQuery dataset (one word) | A folder of tables in BigQuery |
| Sample | A copy of up to 1 million random rows that Wayfinder makes when you add a data set. Your administrator sets the size |
| Filter | A condition that keeps some rows, such as "city is London" |
| Step | One change to a data set in Wrangle, such as "Upper case city" |
| Publish | Run the steps on the whole source table and save the result as a new data set |
| Flow | Published wrangles that run in a set order to refresh their data sets |
| Item | One chart, table, map or set of numbers on a dashboard |
| Working dataset | A BigQuery dataset that Wayfinder creates for you (`wayfinder_work_…`) to hold samples, tables over files, and uploads |

## Samples

Analyze, Wrangle and Dashboards work on the sample, so they stay fast and cheap on large tables. If the source has more rows than the sample, the page shows both numbers.

- To take a new sample after the source changes, choose **Re-profile** in the data set's Quick Look.
- To work on every row, [publish](wrangle.md#saving-the-result) from Wrangle. It runs on the whole source table.

## Names in version 1

| Version 1 | Version 2 |
|---|---|
| Catalog | Library |
| Explore | Analyze |
| Transform | Wrangle |
| Projects and Discover pages | Dashboards |
| Analyze (forecasts, anomalies and so on) | Insights, in Analyze |
| Attributes and records | Columns and rows |
| Refinements | Filters |
| Scratchpad | Chart, in Analyze |
| Create data set | Publish data set |
| Commit to project | Use in Analyze only |
| Summary bar, results table, tag cloud | Numbers, table, words |

Your data sets, steps, dashboards, bookmarks and schedules carry over. Links to version 1 pages open the pages that replaced them.
