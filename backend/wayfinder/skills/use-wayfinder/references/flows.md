# Flows

A flow runs published wrangles again so that their data sets hold current data. It holds an order and a schedule, and no data.

## Make one

1. `list_published_wrangles` shows what can go in, and what each one reads. A wrangle that is missing is not published yet.
2. `create_flow` with the `data_set` ids. Leave `after` out: a wrangle then starts after the ones it reads from.
3. Read the answer. `starts_after` shows the order. `notes` warns if a wrangle can read old data.
4. `run_flow` once, and check that every wrangle is done before you set a schedule.
5. `schedule_flow` with the person's time zone, such as `Europe/London`. The default is UTC.

## Set the order

Use `after` when you create the flow, or `set_flow_order` later. Each call replaces what that wrangle waited for.

| To do this | Set |
|---|---|
| B follows A | B after `[A]` |
| B and C start together when A finishes | B after `[A]`, C after `[A]` |
| D waits for everything | D after `[A, B, C]` |
| E starts at once | E after `[]` |

`list_flows` finds a flow you made before. `add_to_flow` puts more wrangles in it, `remove_from_flow` takes some out, and `update_flow` renames it. When one is taken out, those after it follow those before it.

Schedule the flow for after its source tables load. Ask when that is.

## Runs

- `run_flow` waits a short time. If it is still running, check with `get_flow`. The run carries on without you.
- If one wrangle fails, the ones after it are skipped and the rest finish. The error is in the step.
- Fix the cause, then run the flow again. If the steps were wrong, change them, publish again with the same name, then run it.
- `stop_flow` starts no more wrangles. Those already running finish.

If a data set in the flow also has its own refresh schedule in Wayfinder, it runs twice. The tools cannot see or turn off that schedule, so ask the person to check it.

A flow runs the steps as they were last published. After you change steps, publish again.
