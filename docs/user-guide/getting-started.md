# Getting started

## Signing in

If your installation uses Google sign-in, open Wayfinder and choose **Sign in with Google**. Wayfinder reads BigQuery and Cloud Storage with your own Google account, so you see only the projects, data sets and buckets you can already read in Google Cloud.

![The sign-in page](../images/sign-in.png)

An installation without sign-in has one local user, who is also the administrator.

## The screen

The dark bar at the top is on every page:

| Item | What it does |
|---|---|
| **cloud data wayfinder** logo | Goes back to the Catalog |
| Search box | Searches data sets, attributes and tags as you type. See [Searching](catalog.md#searching) |
| Gear | Administration (administrators only) |
| **?** | Opens this guide at the page for the screen you are on |
| Person | Your name, role and **Sign out** |

## The four areas

1. **Catalog**: find data sets, see what they contain, and add new ones.
2. **Explore**: look at one data set attribute by attribute, and refine it to the records you care about.
3. **Transform**: clean and reshape a data set, then save the result as a new table.
4. **Discover**: build pages of charts and tables in a project, and share them.

You can move between Explore, Transform and Discover with the links at the top right of each page.

## Terms

| Term | Meaning |
|---|---|
| Data set | A BigQuery table or view, a set of Cloud Storage files, or an uploaded file, registered in the Catalog |
| Attribute | A column of a data set |
| Record | A row of a data set |
| Sample | A random sample of up to 1 million records (set by your administrator) that Wayfinder copies when it profiles a data set. Explore, Transform and Discover work on the sample |
| Profile | Statistics for each attribute: type, distinct values, missing values, range and most common values |
| Refinement | A filter, such as `city: London` or `price 10–20`. Refinements show as chips under **Refined by** |
| Project | A group of data sets with pages of components, in Discover |
| Working data set | A BigQuery data set Wayfinder creates for you (`wayfinder_work_…`) to hold samples, external tables and uploaded files |

## Samples

When you add a data set, Wayfinder copies a random sample of up to 1 million records into your working data set and profiles it. Explore, Transform and Discover all work on this sample, so they stay fast and cheap on large tables. If the source has more records than the sample, Explore shows both counts.

- Your administrator sets the sample size (**Rows sampled from each source table**).
- **Re-profile** in Quick Look takes a new sample, for example after the source table changes.
- To work on every record, use **Create data set…** in [Transform](transform.md#saving-the-result), which runs on the full source table.

## A first session

1. In the Catalog, choose **+ Data set** and add a BigQuery table or a file. See [Adding data](catalog.md#adding-data).
2. Wait for the card's status to change from **profiling** to ready (a minute or two for large tables).
3. Click the card to open its Quick Look, then choose **Explore**.
4. Click a value in any tile to refine. Every other tile updates.
5. Choose **Transform** to fix values, or **New project with this data set** in the Quick Look to start a Discover page.
