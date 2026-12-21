# Dashboards

A dashboard shows charts, tables and maps from one or more data sets, on one or more pages. Clicking any part of it filters everything else. Like Analyze, it works on each data set's [sample](getting-started.md#samples).

![A dashboard](../images/dashboard.png)

## The list

![The list of dashboards](../images/dashboards.png)

The **Dashboards** tab lists your dashboards, and those that other people have shared with you. Filter by name or by data set. The menu on each one pins it to the top bar or deletes it.

## Making a dashboard

1. Choose **New dashboard**.
2. Choose a data set, and enter a name.
3. Choose **Create dashboard**.

The first page starts with a row count and a table, ready to edit. You can also start from a data set's details in the Library, or with **Add to dashboard** on a chart in Analyze.

## Filtering

Click a bar, a slice, a region, a word or a table cell. Drag across a timeline for a range of dates. Or choose **Add filter** above the items. See [Filters](filters.md).

If a dashboard uses several data sets, each has its own filters. A filter on one applies to another only if they are [joined](#joining-data-sets).

## Editing

Choose **Edit**. The panel on the right adds items, and changes the one you choose. Changes save as you make them. **Undo** goes back one change at a time. Choose **Done** when you finish.

![Editing a dashboard](../images/dashboard-edit.png)

To rename the dashboard, type over its name.

### Items

Click a kind of item to add it at the end, or drag it to its place.

| Item | What it shows |
|---|---|
| **Chart** | Any chart from [Analyze](analyze.md#chart), set with the same sentence |
| **Numbers** | Row counts, totals and averages in large type |
| **Table** | The rows, with sorting and pages |
| **Pivot** | One column down the side and another across the top |
| **Map** | Regions shaded by a value, or locations as points |
| **Words** | The most common words or values, sized by how often they occur |
| **Timeline** | Rows over time, with a range to drag |
| **Tabs** | Several items in one place, in tabs or stacked |

Choose an item to change its title, data set and settings.

### Arranging

Drag an item by its title and drop it on another one. A line shows where it will go.

| Drop on | Result |
|---|---|
| The left or right edge | Beside it, in the same row. The items share the width equally |
| The top or bottom half | In a new row above or below |
| A tab | Inside that tab |

**Side by side** sets how many items can share a row: 1, 2 or 3. **Move earlier** and **Move later** in an item's menu do the same job without dragging.

### Pages

The plus beside the page names adds a page. In edit mode the panel names a page or deletes it.

### Joining data sets

1. In edit mode choose **Add or join data**.
2. Add the second data set.
3. Under **Join two data sets**, choose the column that they share, then **Join**.

A filter on one then also filters the other, to the rows whose value matches. This applies to every item and to exports. A join goes one step: if A joins B and B joins C, a filter on A does not reach C. Both data sets must be in the same BigQuery location.

## Items when you view

The menu on each item has **Make larger**, **Open in Analyze**, **Take a snapshot** and, if embedding is on, **Embed**.

To pass a dashboard on, see [Sharing](sharing.md) and [Embedding](embedding.md).
