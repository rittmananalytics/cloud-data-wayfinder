# Discover

Discover builds pages of charts, tables and maps in a project. Everyone who opens the project can refine the data with clicks, and every component updates together. Like Explore, Discover works on each data set's sample. See [Getting started](getting-started.md#samples).

![A Discover page](../images/discover.png)

## Projects

The **Projects** tab in the Catalog lists your projects and, under **Shared with me**, projects other users have shared with you.

To make a project, choose **Create a project** (or **New project with this data set** in Quick Look, or **Add to Discover page** in the Explore scratchpad). Enter a **Name**, an optional **Description**, and a first data set, or **None for now**. Then **Create project**.

To rename a project, click its name at the top of the page. **Delete** on the project list removes it.

## Data sets and links

**Data sets (N)** in the toolbar lists the project's data sets. **Add a data set…** adds one; **Remove** takes one out; **Explore** and **Transform** open it.

**Links** joins two data sets on a key. Choose the **First data set**, the **Second data set** and the **Key…** attribute on each side, then **Link**. A refinement on one data set then refines the other to the records whose key matches. Links apply to every component, to the Refine by counts, to the record counts and to Export.

Limits: a link goes one step (A to B, not on to C), and both data sets must be in the same BigQuery location.

## Pages

Pages are tabs at the bottom of the screen.

- The plus button adds a page.
- Double-click a tab to rename it.
- The arrows move a page earlier or later; the bin deletes it.
- **Layout** sets how many components can sit side by side in a row: 1, up to 2, or up to 3.

## Components

Choose **Add component**, pick a type, then choose the data set and attributes.

| Type | What it shows |
|---|---|
| **Chart** | Column, bar, line, area, scatter, pie, box plot or timeline chart from up to 4 attributes |
| **Summary bar** | Headline numbers such as record count, totals and averages. **+ Add metric** adds more |
| **Results table** | The records themselves, with sorting and paging. Tick the attributes to show, or none for all |
| **Pivot table** | Totals for one attribute down the side (**Rows**) and optionally another across the top (**Columns**) |
| **Tag cloud** | The most common values or words, sized by how often they occur |
| **Map** | Values shaded by country or region (**Shade by**), or locations as points |
| **Container** | Holds other components in **Tabs**, or **Stacked** in one column. One level only |

A new component starts a row of its own at the end of the page. Drag it to place it beside or below another one. See [Arranging components](#arranging-components).

Buttons on each component's title bar:

| Button | What it does |
|---|---|
| Arrows | Move the component earlier or later |
| Pencil | **Edit** the component |
| Camera | Take a snapshot. See [Share](share.md#snapshots) |
| Square | **Maximise** the component to the full page; **Restore** returns |
| × | **Remove** the component |

A container must be empty before you remove it.

## Arranging components

A page is a set of rows. Components in a row sit side by side and share its width equally.

Drag a component by its title bar and drop it on another component. A blue line shows where it will go:

| Drop on | Result |
|---|---|
| The left or right edge | It joins that row, to the left or right. The components in the row shrink to make room |
| The top or bottom half | It goes in a new row above or below |
| **Drop here** at the end of the page | It goes in a new row at the end |
| A container tab | It moves into the container |

A row holds as many components as **Layout** allows. When a row is full, a drop on its edge goes above or below instead. If you lower **Layout**, rows with too many components wrap onto the next row.

The arrows on a component swap it with the one before or after it.

## Refining

Click a bar, a slice, a map region, a table cell or a word in a tag cloud to refine. Drag across a timeline to refine to a date range. The refinements show under **Refined by** at the top, and every component on every page updates. **Clear all** removes them all.

Refinements are kept in the page address, so a copied link opens the same view.

![The page refined to one city](../images/discover-refined.png)

## Refine By panel

The side panel has three tabs: **Refine**, **Bookmarks** and **Snapshots**. The arrow at its edge hides or shows it.

**Refine** lists each data set in the project with a bar and "N of M records". Under each data set:

- **Find an attribute** filters the attribute list.
- Open an attribute to see its values with record counts. Tick values to refine.
- Every value list has a filter. **Select all** adds every value that matches the filter.
- Numbers and dates show a histogram. Click a bar, or Shift-click to widen the range. Or type a range: **Between**, **At least** or **At most**; for dates, **On or after** and **On or before**. Then **Apply**.
- The **Range** / **Values** toggle switches a number or date attribute between the histogram and a list of values.
- Long text shows common words. Records that contain any ticked word are kept.
- **Clear** removes the refinements on that data set.

## Bookmarks, snapshots, export and sharing

See [Share](share.md).
