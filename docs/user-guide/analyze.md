# Analyze

Analyze shows one data set column by column. Each column has a tile with a chart chosen for its type. Click values to filter the data set to the rows you care about.

Open Analyze from a data set card, from **Analyze** in Quick Look, or by choosing a data set in the search suggestions.

![Analyze, filtered to London](../images/analyze.png)

## The page

| Part | What it shows |
|---|---|
| Title | The data set name, then "N of M sampled rows", the row count in the source if it is larger, and the number of columns |
| **Analyze** / **Wrangle** | Switch between Analyze and Wrangle for this data set. Filters carry over |
| **Filtered by** | Your filters, the share of sampled rows left, and **Clear all** |
| **Chart** | A chart of the columns you add to it. See [The chart panel](#the-chart-panel) |
| Toolbar | Insights, Favourites, data type, name filter, Show hidden, Sort, and Tiles or Table view |
| Tiles | One tile per column |

Analyze works on a sample of each data set. See [Samples](getting-started.md#samples).

## Filtering

Click a value or a bar in any tile. The data set is filtered to the matching rows and every tile updates. Each filter shows as a chip under **Filtered by**. Remove one with its ×.

- Click more values in the same column to keep rows that match any of them.
- Filters on different columns combine: a row must match all of them.
- For numbers and dates, click a histogram bar to filter to that range.
- Filters are kept in the page address, so you can bookmark or send the link. See [Filters](filters.md).

## Column tiles

Each tile shows the column name, its type, how many rows have a value, and a chart:

| Type | Chart |
|---|---|
| Text with few values | Bar chart of the most common values |
| Text with many values | Most common values and the number of unique values |
| Number | Histogram, with minimum and maximum |
| Date and time | Histogram over time |
| Place (country, region, location) | Map, if the values match known places |
| True or false | Bar chart of the two values |

Buttons on each tile:

| Button | What it does |
|---|---|
| Star | **Add to favourites**. Use **Favourites** in the toolbar to show only favourites |
| Arrows | **Sort other columns by their relationship to this one**. The tiles reorder by how much of this column's variation each one explains |
| Eye | **Hide** the tile. **Show hidden** in the toolbar brings hidden tiles back |
| Chart | **Add to chart** |

Click the tile name to open its detail.

## Toolbar

| Control | What it does |
|---|---|
| **Insights** | Finds forecasts, anomalies, outliers and key drivers. See [Insights](insights.md) |
| **Favourites** | Shows only favourite columns |
| **All data types** | Shows only text, number, date, place or other types |
| **Filter by name** | Shows columns whose name contains the text |
| **Show hidden** | Shows hidden tiles, with a count |
| **Sort** | **Information potential** (columns with the most to tell first), **Name**, or **Relationship** to a chosen column |
| Tiles / Table | Tiles, or a table with type, values present, unique values, most common value, minimum and maximum |

## Column detail

![Column detail](../images/analyze-column.png)

The detail panel has two tabs:

- **Overview**: a larger chart. Numbers have **Histogram** and **Box plot** views. Places have a map.
- **Details**: statistics such as valid and missing values, unique values, information potential, mean, median, quartiles, minimum and maximum, and the most common values.

The panel also has **Add to chart**, **Favourite**, **Sort by relationship** and **Hide**.

## The chart panel

The chart panel builds a chart from up to four columns. Add columns with the chart button on a tile or in the detail panel.

![The chart panel with city and price](../images/analyze-chart.png)

1. Add one or more columns. Wayfinder suggests a chart type.
2. Change the chart type if you want. The list shows the types that fit the columns, such as **Column**, **Bar**, **Line**, **Area**, **Scatter**, **Pie**, **Box plot**, **Timeline**, **Map** or **Table**. The first is marked **(suggested)**.
3. For a number, choose how to combine it: sum, average, median, minimum, maximum or count of distinct values.
4. For a date, choose the period: day, week, month, quarter or year. **Automatic period** picks one that suits the range.
5. Give the chart a title.

Then:

- **Save chart** keeps the chart with this data set. Open it again from **Open a saved chart**.
- **Add to dashboard** puts the chart on a page of a new or existing dashboard. Choose **Open the page** or **Stay in Analyze**.
- **Show SQL** shows the query behind the chart.
- **Clear** empties the chart panel.
