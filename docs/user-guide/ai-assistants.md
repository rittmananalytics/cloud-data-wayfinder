# AI assistants

You can use Wayfinder from an AI assistant such as Claude or ChatGPT. Ask in plain words, and the assistant adds data, wrangles it, publishes data sets, builds dashboards and sets up flows in Wayfinder for you.

This uses the Model Context Protocol (MCP), a standard way for assistants to use other software. It is off until an administrator turns it on. See [Administration](administration.md#ai-assistants).

![The AI assistants page](../images/assistants.png)

## Connecting

Open the person menu at the top right and choose **AI assistants**. Copy the address, which ends in `/mcp`.

### Claude

1. Open **Connectors**, choose **Add**, then **Add custom connector**.
2. Paste the address and choose **Add**.
3. Choose **Connect**. Wayfinder opens.
4. Sign in with Google, if you are not signed in to Wayfinder already.
5. Check the name of the assistant and choose **Allow**.

On Team and Enterprise plans, an owner adds the connector first, under **Organization settings**, **Connectors**. Then each person connects.

### ChatGPT

In ChatGPT on the web:

1. Open **Plugins**, choose the plus button, then **Add custom MCP server**.
2. Enter a name, paste the address as the server URL and choose **OAuth**.
3. Choose **Create as a plugin** and install it.
4. Sign in with Google and choose **Allow**.

Your workspace may need an administrator to allow this. ChatGPT asks you to confirm each change by default.

### Other assistants

Any assistant that supports MCP over HTTP with OAuth can connect with the same address. Claude and ChatGPT on the web connect from the internet, so Wayfinder must be reachable from there.

## Signing in and access

Each person signs in with their own Google account when they connect. The assistant then works as that person:

- It can read only the data that your Google account can read.
- The same sign-in rules apply, such as the allowed email domains.
- The assistant never sees your Google password or Google access. It gets a separate key for Wayfinder.
- A connection that is not used for 30 days ends.

To end a connection, choose **Disconnect** on the AI assistants page.

What the assistant reads, such as column names, values and rows, goes to the company that runs it. Check that this is allowed for your data.

## What to ask

- "Add the rides table from the london dataset and tell me what is in it"
- "Remove rows with no city, group the fares by month and publish the result as Monthly fares"
- "Add the daily opportunities report and use only the latest day"
- "Make a dashboard from Monthly fares with a line chart by month and a table"
- "Make a flow that refreshes Rides tidy, then Monthly fares, and run it every day at 6"

The assistant sends you links, and what it makes is in Wayfinder for you to change.

## What an assistant can do

| Area | Actions |
|---|---|
| Library | Search, describe a data set, read rows, work out totals and averages, browse BigQuery and Cloud Storage, add tables and files, change a description or tags, read only the [latest partition](library.md#tables-partitioned-by-time) of a table |
| Wrangle | List, suggest, try, add, change and remove steps, and see a column's values |
| Publish | Publish a data set, and check how it is going |
| Flows | List, read, create, change and delete flows, set the order, run, stop and check them, and put them on a schedule |
| Dashboards | List, read, create and rename dashboards, add and link data, add pages, and add, change or remove items |

A flow holds only an order and a schedule, so deleting one deletes no data. An assistant cannot delete data sets or dashboards, share or embed anything, or change settings.

## Without Google sign-in

If sign-in is off, only assistants on the same computer can connect, such as Claude Code:

```bash
claude mcp add --transport http wayfinder http://localhost:8000/mcp
```
