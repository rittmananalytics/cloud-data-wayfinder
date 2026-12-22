# Dashboards

## Plan the page

Start from the question the page must answer. One page answers one question. Use `add_page` for the next.

A good page has 4 to 8 items:

1. `numbers`: two to four key figures.
2. A `line` chart: how the main figure changes over time.
3. One or two `bar` or `column` charts: what makes up the figure.
4. A `table` with the columns people will want to look up.

Give each item a title that says what it shows, with the unit: "Revenue by region (GBP)".

## Choose the item

| To show | Use |
|---|---|
| Key figures | `numbers`, up to 8 measures |
| Change over time | `chart` with `line`, first group a date, with a `period` |
| Compare groups | `chart` with `column`, or `bar` when names are long |
| Parts of a whole, few parts | `chart` with `pie`, count or sum by one text column |
| How two numbers relate | `chart` with `scatter`, two number columns as measures |
| Spread of a number | `chart` with `box`, optionally by one group |
| Two groups at once | `pivot` with `down` and `across` |
| Places | `map` with a column of regions or locations |
| Common values or words | `words` with a text column |
| Rows | `table` with chosen `columns` |

Leave `chart` out to get the best fit. A group with hundreds of values is hard to read: use a `table`, or group the values in Wrangle first.

`beside_previous: true` puts an item in the same row as the one before it, up to three.

```json
{
  "name": "Orders", "data_sets": ["project.dataset.orders_tidy"],
  "items": [
    {"type": "numbers", "data_set": "project.dataset.orders_tidy", "title": "This year",
     "measures": [{"function": "count"}, {"function": "sum", "column": "revenue"}]},
    {"type": "chart", "chart": "line", "data_set": "project.dataset.orders_tidy", "title": "Revenue by month",
     "measures": [{"function": "sum", "column": "revenue"}], "group_by": [{"column": "order_date", "period": "month"}]},
    {"type": "chart", "chart": "bar", "data_set": "project.dataset.orders_tidy", "title": "Revenue by region",
     "measures": [{"function": "sum", "column": "revenue"}], "group_by": [{"column": "region"}], "beside_previous": true}
  ]
}
```

Dashboards read the sample. For exact totals on a large table, publish the totals and chart those.

If a data set already holds totals, use `sum` on its measure columns. `count` counts the groups, not the original rows. Do not average averages.

## Several data sets

Add another with `add_data_to_dashboard`. Give a `join` so that a filter on one also filters the other:

```json
{"dashboard": 12, "data_set": "project.dataset.customers", "join": {"column": "id", "other_data_set": "project.dataset.orders_tidy", "other_column": "customer_id"}}
```

A filter goes one join, not two: from A to B, but not on to C. Join each data set to the main one. To put columns from two data sets in one chart, use a `join` step in Wrangle instead.

## Change a dashboard

1. `list_dashboards` finds it, and `get_dashboard` gives the `page_id` and `item_id` values.
2. `replace_item` changes one item in place, and needs the whole item, not only the part that changes. `add_items` adds to the end. `remove_items` takes items off.

`update_dashboard` changes the name or description.

An item inside tabs can only be changed in Wayfinder. So can the order of items.
