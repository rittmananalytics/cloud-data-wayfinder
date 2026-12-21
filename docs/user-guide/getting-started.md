# Getting started

## Signing in

If your installation uses Google sign-in, open Wayfinder and choose **Sign in with Google**. Wayfinder reads BigQuery and Cloud Storage with your own Google account, so you see only the data that you can already read in Google Cloud.

![The sign-in page](../images/sign-in.png)

An installation without sign-in has one local user, who is also the administrator.

## The screen

The bar at the top is on every page.

| Item | What it does |
|---|---|
| **Library**, **Analyze**, **Wrangle**, **Dashboards** | The four areas. The tab for the area you are in is filled |
| **Search or ask** | Finds data sets, columns and dashboards. See [Search](#search) |
| Pin | Your pinned data sets and dashboards. Shows once you have pinned one |
| **?** | Opens this guide at the page for the screen you are on |
| Gear | Administration, for administrators only |
| Your initials or picture | Your name and role, **AI assistants** if they are turned on, and **Sign out** |

## The four areas

1. **Library**: find a data set, see what it holds, and add new ones.
2. **Analyze**: look at one data set column by column, draw charts, and find patterns.
3. **Wrangle**: clean and reshape a data set, then publish the result as a new one.
4. **Dashboards**: put charts, tables and maps on pages, and share them.

**Analyze** and **Wrangle** open on a list of your data sets. Choose one to start. To change data set later, choose the name at the top of the page.

## Search

Choose **Search or ask**, or press Ctrl+K (Cmd+K on a Mac), from any page.

![Search](../images/search.png)

Type part of a name. Results are grouped: columns, data sets, dashboards, and filters for the Library and for dashboards. Use the arrow keys and Enter, or click. **Search the Library** lists every data set that matches.

Before you type, it lists your recent work.

If your administrator has turned on a language model, you can also type a question. See [Language model](language-model.md#ask).

## A first session

1. In the Library, choose **Add data** and add a BigQuery table or a file. See [Adding data](library.md#adding-data).
2. Wait while Wayfinder reads it. Large tables take a minute or two.
3. Choose **Preview** on its card to see the first rows, or the card to see its details.
4. Choose **Analyze**. Click a column to see its values, then click a value to filter by it.
5. Choose **Wrangle** to fix values, or **Chart** to draw a chart and add it to a dashboard.

## Terms

| Term | Meaning |
|---|---|
| Data set | A BigQuery table or view, a set of Cloud Storage files, or a file from your computer, listed in the Library |
| BigQuery dataset (one word) | A folder of tables in BigQuery |
| Sample | A copy of up to 1 million random rows that Wayfinder makes when you add a data set. Your administrator sets the size |
| Filter | A condition that keeps some rows, such as "city is London" |
| Step | One change to a data set in Wrangle, such as "Upper case city" |
| Publish | Run the steps on the whole source table and save the result as a new data set |
| Item | One chart, table, map or set of numbers on a dashboard |
| Working dataset | A BigQuery dataset that Wayfinder creates for you (`wayfinder_work_…`) to hold samples, tables over files, and uploads |

## Samples

Analyze, Wrangle and Dashboards work on the sample, so they stay fast and cheap on large tables. If the source has more rows than the sample, the page shows both numbers.

- To take a new sample after the source changes, choose **Profile again** in the data set's details.
- To work on every row, [publish](wrangle.md#publishing) from Wrangle. It runs on the whole source table.

## Moving from version 1

| Version 1 | Version 2 |
|---|---|
| Catalog | Library |
| Explore | Analyze |
| Transform | Wrangle |
| Projects and Discover pages | Dashboards |
| Analyze (forecasts, anomalies and so on) | Insights, a tab in Analyze |
| Attributes and records | Columns and rows |
| Refinements | Filters |
| Scratchpad | Chart, a tab in Analyze |
| Create data set | Publish data set |
| Commit to project | Use in Analyze only |
| Container | Tabs |
| Linked data sets | Joined data sets |

Your data sets, steps, dashboards, bookmarks and schedules carry over. Links to version 1 pages open the pages that replaced them.
