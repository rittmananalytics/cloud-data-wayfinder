# Filters

Filters work the same way in Analyze, in Wrangle and on dashboards. They show in a row above the data, in the order you added them.

![Filters on a data set](../images/filters.png)

## The filter row

The row starts with all the rows. Each filter is a stop after it, with the number of rows left at that point, so you can see how much each filter takes away.

- Choose a filter to change it.
- Choose its × to remove it.
- **Clear filters** removes them all. It shows when there are two or more.

Different filters combine: a row must match all of them. Several values in one filter keep rows that match any of them.

## Adding a filter

There are two ways:

- **Click the data.** Click a value, a bar, a slice, a region on a map, a word or a table cell. Drag across a histogram or a timeline to choose a range.
- **Add filter.** Choose a column, then its values or a range.

| Column | How to filter |
|---|---|
| Text, yes or no | Tick values. Search a long list, then tick every match at once |
| Long text | Tick words. Rows that hold any ticked word are kept |
| Number | **Range**: between two numbers, at least, or at most. **Values**: tick numbers from a list |
| Date | **Range**: between two dates, on or after, or on or before. Both ends are included |

For any column you can also keep only the rows with a missing value, or only the rows with a value.

## Filters in the address

Filters are part of the page's address. Copy the address to send the filtered view to someone, or bookmark it in your browser. On a dashboard you can also save the view with a name. See [Bookmarks](sharing.md#bookmarks).

**Analyze** and **Wrangle** keep the filters when you go from one to the other.
