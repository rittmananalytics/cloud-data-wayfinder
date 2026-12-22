# Deleting

## What each tool does

| Tool | Goes | Stays |
|---|---|---|
| `remove_items` | Items on a page | The data |
| `delete_page` | A page and its items | The data. The last page cannot go: delete the dashboard |
| `delete_dashboard` | Pages, bookmarks, snapshots, galleries, shares and embeds | The data sets |
| `remove_data_from_dashboard` | The data set's place on that dashboard, and its joins | The data set |
| `delete_flow` | The order, schedule and run history | The wrangles and data sets |
| `remove_steps` | Steps that are saved | The source, and what was published |
| `delete_published_data_sets` | The BigQuery table, its refresh schedule and the steps saved on it | The data set it was made from, with its steps |
| `remove_from_library` | The entry in the Library, with its tags and saved charts | The BigQuery table or files. An uploaded file's table is deleted |

Tables that were not made in Wayfinder cannot be deleted here. `remove_from_library` takes them off the list.

## The order

A data set cannot go while something uses it. The message says what does. Work from the end back:

1. Flows
2. Dashboards
3. Published data sets. Give all their ids in one call, so that those made from each other can go together
4. Library entries for the source tables

## Before you delete

1. List what you will delete, in a table: name, kind, and whether a BigQuery table goes too.
2. Say what cannot be undone. A dashboard cannot be brought back.
3. Leave out anything that was there before you started, unless the person named it. Say that you left it.
4. Wait for a yes. If the person has already named these things and asked you to delete them, that is the yes.

## Undo your own changes

- **Steps you added**: `remove_steps`. The numbers change after each call, so remove them in one call.
- **Latest partition only**: `update_data_set` with `latest_partition_only: false` reads every partition again.
- **A description or tags you changed**: put the old ones back with `update_data_set`. Read them before you change them.

At the end, say what was deleted, what stays and where it is.
