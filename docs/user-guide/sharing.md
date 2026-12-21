# Sharing

Open a dashboard and choose **Share**. Everything here is in that panel.

![Sharing a dashboard](../images/share.png)

## People

This needs Google sign-in.

1. Enter an email address and choose **Can view** or **Can edit**.
2. Choose **Invite**.
3. Send them the dashboard's address. It is also under **Shared with you** in their list.

| Access | They can |
|---|---|
| **Can view** | Filter, open bookmarks and snapshots, and export |
| **Can edit** | Also change pages, items, bookmarks, snapshots and galleries |

Only the owner can delete the dashboard, share it or change its data sets.

People see only the data that their own Google account can read. Wayfinder gives them read access to the sample of a data set only if they can already read its source, and tells you about any that they cannot. Someone who has never signed in can be invited: the access starts when they first sign in.

## Bookmarks

A bookmark opens a page with the filters it had when you saved it. Filter the page, choose **Save this view**, and name it. The link button copies its address.

## Snapshots

A snapshot is a picture of a page or an item as it looks now. Choose **Take a snapshot** here for the page, or in an item's menu for one item. Add a title and a comment that says what it shows.

## Galleries

A gallery puts snapshots in order, as slides.

![A gallery](../images/gallery.png)

1. Choose **Make a gallery**, choose the snapshots and name it.
2. Edit each slide's title and comment. The menu moves a slide or takes it out.
3. **Present** shows the slides full screen. **Save as PDF** opens your browser's print window.

Deleting a gallery keeps its snapshots.

## Exporting data

**Export data** writes the rows left after the filters, from the sample.

| Send to | Notes |
|---|---|
| CSV download | Up to 200,000 rows |
| BigQuery table | A new table, `project.dataset.table`. You need permission to create it |
| Cloud Storage | A folder such as `gs://my-bucket/exports`, in Parquet or CSV |

## Printing

**Print or save as PDF** prints the page as it looks, with its filters.

## Another application

To show a dashboard on an intranet or in a product, see [Embedding](embedding.md).
