# Insights

Insights finds patterns in a data set. Open a data set in Analyze and choose **Insights**.

![Outliers by group](../images/insights.png)

1. Choose the kind of insight on the left.
2. Change the highlighted words in the sentence.
3. Choose **Run**.

It uses the rows left after your [filters](filters.md).

| Kind | What it does | Needs |
|---|---|---|
| **Forecast** | Continues a measure into the future, with a range it should fall in | BigQuery, a date column |
| **Anomalies over time** | Marks recent periods that do not fit the pattern before them | BigQuery, a date column |
| **Outliers by group** | Finds groups, such as suppliers, that are far from the rest | Nothing more |
| **Key drivers** | Finds the segments that explain a difference | BigQuery |

The first, second and fourth use the BigQuery functions `AI.FORECAST`, `AI.DETECT_ANOMALIES` and `AI.KEY_DRIVERS`. Google charges for them as queries. They are not available in local mode.

## Forecast

Choose a measure, a period (day, week, month, quarter or year), the date column and how far ahead to look. The chart shows the history, the forecast and the range that 90% of results should fall in. The table lists the values.

## Anomalies over time

This checks the latest quarter of the periods against the ones before. A period is marked when it is outside the range expected from the pattern.

It works only on a series over time. To find a supplier, city or product that stands out, use Outliers by group.

## Outliers by group

Choose what to group by, a measure, and the sensitivity. Wayfinder works out the measure for each group and compares it with the median of them all. The score is the distance from the median in typical spreads. High sensitivity marks a score of 2.5 or more, normal 3.5 and low 5, above or below.

The table lists the groups furthest from the median first, with the typical range shaded.

Two tips:

- With an average, set the fewest rows in a group, so that groups with one or two rows do not stand out by chance.
- Totals and counts often mark the largest groups because they are large. To find unusual behaviour and not size, use an average, such as the average invoice for each supplier.

## Key drivers

Choose a measure and what to compare:

- the filtered rows with the rest, or
- the rows after a date with the rows before it.

Then choose up to 6 columns to break the difference down by. The result lists the segments that differ most. **Unexpected** is the part of a segment's difference that the larger segments around it do not explain. Missing values show as **(missing)**.

The measure must be a count or a total.
