# Insights

Insights finds patterns in a data set. Open the data set in Analyze and choose **Insights** in the toolbar. The panel opens above the tiles.

![Outliers by group](../images/insights.png)

It works on the sample. Forecast, Anomalies over time and Key drivers use BigQuery AI functions and need BigQuery; in local mode only **Outliers by group** is available. Each tab runs on the rows left after your filters.

| Tab | What it does | Inputs |
|---|---|---|
| **Forecast** | Forecasts a measure forward with `AI.FORECAST`, with a prediction interval | Date column, measure, grain (day, week, month and so on), periods ahead |
| **Anomalies over time** | Marks periods that fall outside the expected range, with `AI.DETECT_ANOMALIES` | Date column, measure, grain |
| **Outliers by group** | Finds the values of a column (for example each supplier) whose measure is far from the others | Column to group by, measure, sensitivity, minimum rows per group |
| **Key drivers** | Finds the segments that differ most between two groups, with `AI.KEY_DRIVERS` | Compare filtered rows with the rest, or after a date with before it; up to 6 columns to break down by; a measure |

Choose **Run**. **Close** hides the panel. Point at the chart to see values. Missing values in a break-down column show as **(missing)**.

## Outliers by group

`AI.DETECT_ANOMALIES` only works on a time series: it learns the pattern of a measure over time and checks the latest periods against it. To find a supplier, city or product that stands out, use **Outliers by group**. It works out the measure for each value of the column, such as the sum of spend per supplier, then compares each one with the median of all of them. The score is how far a value is from the median, in typical spreads (a robust z-score, based on the median absolute deviation, so one very large value does not hide the others). **Sensitivity** sets the score that counts as an outlier: High 2.5, Normal 3.5, Low 5. The table shows the values furthest from the median first, with the typical range shaded and outliers marked **High** or **Low**.

Two tips:

- With **Average** of a measure, set **Min. rows** so that groups with only one or two rows do not show as outliers by chance.
- Sums and counts per group are often skewed: a few large suppliers can look like outliers simply because they are large. To find unusual behaviour rather than size, use an average, such as the average invoice value per supplier.

Outliers by group needs no model and no AI function, so it is quick, has no extra charge beyond the query, and also works in local mode.

BigQuery charges for the `AI` functions. See [Fixing problems](fixing-problems.md#insights) if a run fails.
