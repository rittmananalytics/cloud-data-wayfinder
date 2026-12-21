# Analyze

Analyze shows one data set. It has three views: **Columns**, **Chart** and **Insights**. The [filters](filters.md) above them apply to all three.

Open it from the Library, from search, or from the **Analyze** tab. The name at the top changes data set. **Wrangle** opens the same data set in [Wrangle](wrangle.md) with the same filters.

## Columns

![The columns of a data set](../images/analyze.png)

Each row is one column of the data.

| Heading | What it shows |
|---|---|
| **Type** | Text, number, date, yes or no, list or record. "Place" marks names of countries and regions |
| **Distribution** | A small chart of the values. With filters, the dark part is the rows that are left |
| **Filled** | The share of rows with a value |
| **Different values** | How many different values there are |
| **Typical** | The most common value, the median, or the range of dates |

- **Find a column** and the type menu narrow the list.
- The star marks a favourite. **Favourites** shows only those.
- **Hidden** shows the columns that you have hidden.
- **Sort by** puts the most informative columns first, or sorts by name or table order. Choose a column under **Sort by** to see how much each of the others explains it.
- The chart button starts a chart of that column.

## One column

Click a row to see the column in full.

![One column](../images/analyze-column.png)

- Figures such as the lowest, median, average and highest value.
- A chart of the values. Click a bar to filter to it, or drag across a histogram for a range. **Show as a table** lists the values.
- For a number, a box that marks the middle half of the values.
- For a place, a map.
- **What moves with** the column: the other columns that explain it best, with a small chart of each.

**Favourite**, **Hide** and **Make a chart** are at the top. The list on the left opens another column.

## Chart

A chart is a sentence. Change any highlighted word to change the chart.

![A chart](../images/analyze-chart.png)

1. Choose what to show: the number of rows, or the total, average, median, lowest, highest or number of different values of a column. **Add a measure** adds another.
2. Choose what to group by. For a date, choose the period, such as month.
3. **Split** divides each group by a second column. **Swap** exchanges the two.
4. Choose a chart type. Types that do not suit the sentence are off, and say what they need when you point at them.

| Type | Needs |
|---|---|
| Columns, Bars | One or two groups |
| Line, Area | A date or number to group by |
| Timeline | One measure, by one date |
| Scatter | Two number columns |
| Box plot | One number, with an optional group |
| Donut | A count or total, by one text column |
| Map | Countries, US states or UK nations |
| Table | Anything |

Click part of a chart to filter to it. Then:

- **Save chart** keeps the chart with this data set. **Saved** lists your charts.
- **Add to dashboard** puts it on a new or existing [dashboard](dashboards.md).
- **Show SQL** shows the query.

## Insights

Forecasts, anomalies, outliers and key drivers. See [Insights](insights.md).
