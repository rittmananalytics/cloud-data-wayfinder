# Dashboards

A dashboard has pages of charts, tables and maps. Everyone who opens the dashboard can filter the data with clicks, and every item updates together. Like Analyze, dashboards work on each data set's sample. See [Getting started](getting-started.md#samples).

![A dashboard](../images/dashboard.png)

## The list of dashboards

The **Dashboards** tab in the Library lists your dashboards and, under **Shared with me**, dashboards other users have shared with you.

![The list of dashboards](../images/dashboards.png)

To make a dashboard, choose **+ Dashboard** (or **New dashboard with this data set** in Quick Look, or **Add to dashboard** in the chart panel in Analyze). Enter a **Name**, an optional **Description**, and a first data set, or **None for now**. Then **Create dashboard**.

To rename a dashboard, click its name at the top of the page. **Delete** in the list removes it.

## Data sets and links

**Data sets (N)** in the toolbar lists the dashboard's data sets. **Add a data set…** adds one; **Remove** takes one out; **Analyze** and **Wrangle** open it.

**Links** joins two data sets on a key. Choose the **First data set**, the **Second data set** and the **Key…** column on each side, then **Link**. A filter on one data set then filters the other to the rows whose key matches. Links apply to every item, to the counts in the **Filter** panel, to the row counts and to Export.

Limits: a link goes one step (A to B, not on to C), and both data sets must be in the same BigQuery location.

## Pages

Pages are tabs at the bottom of the screen.

- The plus button adds a page.
- Double-click a tab to rename it.
- The arrows move a page earlier or later; the bin deletes it.
- **Layout** sets how many items can sit side by side in a row: 1, up to 2, or up to 3.

## Items

Choose **+ Add item**, pick a type, then choose the data set and columns.

| Type | What it shows |
|---|---|
| **Chart** | Column, bar, line, area, scatter, pie, box plot or timeline chart from up to 4 columns |
| **Numbers** | Key numbers such as row count, totals and averages. **+ Add metric** adds more |
| **Table** | The rows themselves, with sorting and paging. Tick the columns to show, or none for all |
| **Pivot table** | Totals for one column down the side (**Rows**) and optionally another across the top (**Columns**) |
| **Words** | The most common values or words, sized by how often they occur |
| **Map** | Values shaded by country or region (**Shade by**), or locations as points |
| **Container** | Holds other items in **Tabs**, or **Stacked** in one column. One level only |

![Editing an item](../images/dashboard-edit.png)

A new item starts a row of its own at the end of the page. Drag it to place it beside or below another one. See [Arranging items](#arranging-items).

Buttons on each item's title bar:

| Button | What it does |
|---|---|
| Arrows | Move the item earlier or later |
| Pencil | **Edit** the item |
| Camera | Take a snapshot. See [Sharing](sharing.md#snapshots) |
| Frame | **Embed** the item, if embedding is on. See [Embedding](embedding.md) |
| Square | **Maximise** the item to the full page; **Restore** returns |
| × | **Remove** the item |

A container must be empty before you remove it.

## Arranging items

A page is a set of rows. Items in a row sit side by side and share its width equally.

Drag an item by its title bar and drop it on another item. A blue line shows where it will go:

| Drop on | Result |
|---|---|
| The left or right edge | It joins that row, to the left or right. The items in the row shrink to make room |
| The top or bottom half | It goes in a new row above or below |
| **Drop here** at the end of the page | It goes in a new row at the end |
| A container tab | It moves into the container |

A row holds as many items as **Layout** allows. When a row is full, a drop on its edge goes above or below instead. If you lower **Layout**, rows with too many items wrap onto the next row.

The arrows on an item swap it with the one before or after it.

## Filtering

Click a bar, a slice, a map region, a table cell or a word to filter. Drag across a timeline to filter to a date range. The filters show under **Filtered by** at the top, and every item on every page updates. **Clear all** removes them all.

Filters are kept in the page address, so a copied link opens the same view.

![The page filtered to one city](../images/dashboard-filtered.png)

## The Filter by panel

The side panel has three tabs: **Filter**, **Bookmarks** and **Snapshots**. The arrow at its edge hides or shows it.

**Filter** lists each data set in the dashboard with a bar and "N of M rows". Under each data set:

- **Find a column** filters the column list.
- Open a column to see its values with row counts. Tick values to filter.
- Every value list has a filter. **Select all** adds every value that matches the filter.
- Numbers and dates show a histogram. Click a bar, or Shift-click to widen the range. Or type a range: **Between**, **At least** or **At most**; for dates, **On or after** and **On or before**. Then **Apply**.
- The **Range** / **Values** toggle switches a number or date column between the histogram and a list of values.
- Long text shows common words. Rows that contain any ticked word are kept.
- **Clear** removes the filters on that data set.

## Bookmarks, snapshots, export and sharing

See [Sharing](sharing.md). To show a dashboard inside another application, see [Embedding](embedding.md).
