# Wrangling recipes

`add_steps` lists every kind of step with its params. This page says which to use, and in what order.

## A good order

1. `filter` and `dedupe`: fewer rows, less to clean.
2. `trim`, `case`, `replace` and `group`: tidy text before you match or count on it.
3. `convert`: give numbers and dates their real types.
4. `join`: add columns from other data sets.
5. `custom`, `date_trunc`, `bin`: make new columns.
6. `aggregate`: last, because it leaves only the groups and measures.
7. `rename` and `delete_attribute`: leave clear names, and only what is needed.

Each step sees the columns the steps before it left. After `aggregate`, only its groups and measures exist.

Set `new_attribute` to write to a new column. Leave it empty to change the column in place.

## Recipes

**Text dates to dates.** Look at the values first, because `01/02/2026` can be January or February.

```json
{"kind": "convert", "attribute": "start_date", "params": {"to": "DATE", "format": "%d/%m/%Y"}}
```

If values are lost, `empty` for the column goes up in the result of `try_steps`. Compare it with the number before.

**One row for each key, keeping the newest.**

```json
{"kind": "dedupe", "attribute": "", "params": {"keys": ["customer_id"], "keep": "last", "order_by": "updated_at"}}
```

**One name for several spellings.** Get the spellings from `column_values`.

```json
{"kind": "group", "attribute": "city", "params": {"groups": [{"name": "London", "values": ["london", "LONDON ", "Ldn"]}], "other": "pass"}}
```

**A calculated column.** Expressions are BigQuery SQL. Use `SAFE_DIVIDE` so that a zero does not fail the step.

```json
{"kind": "custom", "attribute": "", "new_attribute": "margin", "params": {"expression": "SAFE_DIVIDE(revenue - cost, revenue)", "type": "FLOAT64"}}
```

**Totals by month.**

```json
[
  {"kind": "date_trunc", "attribute": "order_date", "new_attribute": "month", "params": {"grain": "MONTH"}},
  {"kind": "aggregate", "attribute": "", "params": {"group_by": ["month", "region"], "measures": [
    {"name": "orders", "fn": "count", "attribute": ""},
    {"name": "revenue", "fn": "sum", "attribute": "revenue"}]}}
]
```

**Columns from another data set.** Describe both first. Check that the keys have the same type and the same spelling.

```json
{"kind": "join", "attribute": "", "params": {"dataset": "project.dataset.customers", "how": "left", "keys": [{"left": "customer_id", "right": "id"}], "columns": ["name", "segment"], "prefix": "customer_"}}
```

- `left` keeps every row here. `inner` keeps rows that match. `full` also adds the other side's rows.
- One matching row is taken for each row here, so rows do not multiply. If you need totals from the other side, aggregate and publish it first, then join the result.
- A join reads the other data set's source, not its unpublished steps.
- Both must be in the same BigQuery location.
- Check the result: if the new columns are mostly empty, the keys do not match.

**JSON and records.** `column_values` lists the fields inside. Pass those to `flatten`. For a list, use `unnest` first to get a row for each entry. That repeats the other columns, so do not add them up afterwards.

**Keep only rows that pass a rule.** `validate` drops rows that fail. Say how many it dropped: compare `rows_after` with the number before.

## Steps that use a model

`extract`, `predict`, and `enrich` with `language`, `sentiment` or `places` run a model in BigQuery for the rows. They cost money, and can be wrong.

1. Say what it will do and on how many rows. Wait for a yes.
2. Use `try_steps` and show the person some results before you add the step.
3. Publish once and build on the published data set, so the model does not run again for each view.

| To do this | Use |
|---|---|
| Pull a name, product or amount from free text | `extract`, saying in plain words what to find |
| Fill gaps in a column from the text in another | `extract` with `mode: fill` |
| Fill gaps from other columns | `predict` with `mode: fill`. It needs at least 20 rows with a value |
| Common topics | `enrich` with `keywords`. Plain SQL, no model |

If the pattern is regular, such as a code in brackets, use `custom` with `REGEXP_EXTRACT`. It is free and gives the same answer each time.

## Changing steps later

`list_steps` gives the numbers. `replace_step` changes one, `remove_steps` removes some, and `position` in `add_steps` puts new ones in the middle. The numbers change after each call.

A published data set does not change until you publish again with the same name.
