# Explore

Explore shows one data set attribute by attribute. Each attribute has a tile with a chart chosen for its type. Click values to refine the data set to the records you care about.

Open Explore from a data set card, from **Explore** in Quick Look, or by choosing a data set in the search suggestions.

![Explore, refined to London](../images/explore.png)

## The page

| Part | What it shows |
|---|---|
| Title | The data set name, then "N of M sampled records", the record count in the source if it is larger, and the number of attributes |
| **Explore** / **Transform** | Switch between Explore and Transform for this data set. Refinements carry over |
| **Refined by** | Your refinements, the share of sampled records left, and **Clear all** |
| Scratchpad | A chart of the attributes you add to it. See [The scratchpad](#the-scratchpad) |
| Toolbar | Analyze, Favourites, data type, name filter, Show hidden, Sort, and Tiles or Table view |
| Tiles | One tile per attribute |

Explore works on a sample of each data set. See [Samples](getting-started.md#samples).

## Refining

Click a value or a bar in any tile. The data set is refined to the matching records and every tile updates. Each refinement shows as a chip under **Refined by**. Remove one with its ×.

- Click more values in the same attribute to keep records that match any of them.
- Refinements on different attributes combine: a record must match all of them.
- For numbers and dates, click a histogram bar to refine to that range.
- Refinements are kept in the page address, so you can bookmark or send the link.

## Attribute tiles

Each tile shows the attribute name, its type, how many records have a value, and a chart:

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
| Arrows | **Sort other attributes by their relationship to this one**. The tiles reorder by how much of this attribute's variation each one explains |
| Eye | **Hide** the tile. **Show hidden** in the toolbar brings hidden tiles back |
| Plus | **Add to scratchpad** |

Click the tile name to open its detail.

## Toolbar

| Control | What it does |
|---|---|
| **Analyze** | Opens forecasting, anomaly and key-driver analysis. BigQuery only. See [Analyze](#analyze) |
| **Favourites** | Shows only favourite attributes |
| **All data types** | Shows only text, number, date, place or other types |
| **Filter by name** | Shows attributes whose name contains the text |
| **Show hidden** | Shows hidden tiles, with a count |
| **Sort** | **Information potential** (attributes with the most to tell first), **Name**, or **Relationship** to a chosen attribute |
| Tiles / Table | Tiles, or a table with type, values present, unique values, most common value, minimum and maximum |

## Attribute detail

![Attribute detail](../images/explore-detail.png)

The detail panel has two tabs:

- **Overview**: a larger chart. Numbers have **Histogram** and **Box plot** views. Places have a map.
- **Details**: statistics such as valid and missing values, unique values, information potential, mean, median, quartiles, minimum and maximum, and the most common values.

The panel also has **Add to scratchpad**, **Favourite**, **Sort by relationship** and **Hide**.

## The scratchpad

The scratchpad builds a chart from up to four attributes. Add attributes with the plus button on a tile or in the detail panel.

![The scratchpad with city and price](../images/explore-scratchpad.png)

1. Add one or more attributes. Wayfinder suggests a chart type.
2. Change the chart type if you want. The list shows the types that fit the attributes, such as **Column**, **Bar**, **Line**, **Area**, **Scatter**, **Pie**, **Box plot**, **Timeline**, **Map** or **Table**. The first is marked **(suggested)**.
3. For a number, choose how to combine it: sum, average, median, minimum, maximum or count of distinct values.
4. Give the chart a title.

Then:

- **Save chart** keeps the chart with this data set. Open it again from **Open a saved chart**.
- **Add to Discover page** puts the chart on a page in a new or existing project. Choose **Open the page** or **Stay in Explore**.
- **Show SQL** shows the query behind the chart.
- **Clear** empties the scratchpad.

## Analyze

**Analyze** finds patterns in the sample. Forecast, Anomalies over time and Key drivers use BigQuery AI functions and need BigQuery; in local mode only **Outliers by group** is available. Each tab runs on the records left after your refinements.

| Tab | What it does | Inputs |
|---|---|---|
| **Forecast** | Forecasts a measure forward with `AI.FORECAST`, with a prediction interval | Date attribute, measure, grain (day, week, month and so on), periods ahead |
| **Anomalies over time** | Marks periods that fall outside the expected range, with `AI.DETECT_ANOMALIES` | Date attribute, measure, grain |
| **Outliers by group** | Finds the values of an attribute (for example each supplier) whose measure is far from the others | Attribute to group by, measure, sensitivity, minimum records per group |
| **Key drivers** | Finds the segments that differ most between two groups, with `AI.KEY_DRIVERS` | Compare refined records with the rest, or after a date with before it; up to 6 attributes to break down by; a measure |

Choose **Run**. Point at the chart to see values. Missing values in a break-down attribute show as **(missing)**.

### Outliers by group

`AI.DETECT_ANOMALIES` only works on a time series: it learns the pattern of a measure over time and checks the latest periods against it. To find a supplier, city or product that stands out, use **Outliers by group**. It works out the measure for each value of the attribute, such as the sum of spend per supplier, then compares each one with the median of all of them. The score is how far a value is from the median, in typical spreads (a robust z-score, based on the median absolute deviation, so one very large value does not hide the others). **Sensitivity** sets the score that counts as an outlier: High 2.5, Normal 3.5, Low 5. The table shows the values furthest from the median first, with the typical range shaded and outliers marked **High** or **Low**.

Two tips:

- With **Average** of a measure, set **Min. records** so that groups with only one or two records do not show as outliers by chance.
- Sums and counts per group are often skewed: a few large suppliers can look like outliers simply because they are large. To find unusual behaviour rather than size, use an average, such as the average invoice value per supplier.

Outliers by group needs no model and no AI function, so it is quick, has no extra charge beyond the query, and also works in local mode.

BigQuery charges for these functions. See [Troubleshooting](troubleshooting.md#analyze) if a run fails.
