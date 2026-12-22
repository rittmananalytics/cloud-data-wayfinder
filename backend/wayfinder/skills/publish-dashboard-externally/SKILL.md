---
name: publish-dashboard-externally
description: Prepare a Cloud Data Wayfinder dashboard for people outside the company and show it on a website or in another application, public or limited to each viewer's own rows. Use when someone asks to publish, embed, share publicly or give clients a dashboard.
---

# Publish a dashboard externally

An embedded dashboard shows in another web page. Viewers do not sign in to Wayfinder.

You can prepare and check the data and the dashboard with the tools. **The person makes the embed in Wayfinder**: no tool can do it, so that nobody publishes data by accident. Do your part first, then give them the steps.

## 1. Find out who will see it

Ask, unless they have said:

- Which dashboard?
- Who will see it: anyone, or named clients who must each see only their own rows?
- Where will it show: which website or application?

| Who | Access to choose |
|---|---|
| Anyone may see all of it | **Anyone with the code** |
| It is behind a sign-in, and every viewer may see all of it | **Signed by your server**. **Anyone with the code** also works, but a viewer can pass the address on |
| Each viewer sees different rows | **Signed by your server** |

A signed embed needs a developer, and a site with its own sign-in.

## 2. Check what it would show

Viewers see the data through the access of the person who makes the embed.

1. `get_dashboard` lists every page, item and data set.
2. For each data set, `describe_data_set`. Look for names, emails, phone numbers, addresses, ids, prices, margins and internal notes.
3. Look at the items. A `table` with no `columns` shows every column. Charts show the values they group by. If viewers can filter, they can filter by any column shown.
4. Look at small groups. A total for one person or one client can identify them.

Tell the person what an outsider would see, and name the columns that cause concern. They decide.

If the dashboard shows internal data, make a separate one for outside use. Do not change the internal one.

## 3. Make a version that is safe to show

1. On the data set, add steps that keep only what outsiders need: `filter` the rows, `aggregate` to totals, `delete_attribute` for the rest.
2. For each viewer's own rows, keep the column that says whose they are, such as `client_id`, in **every** data set.
3. `publish_data_set` with a name that says what it is for, such as `client_monthly_totals_external`.
4. `describe_data_set` on the new one. Check its columns again.
5. `create_dashboard` on it, with titles that make sense to someone outside. Use no other data sets.

Steps on a list are shared by everything published from that data set. If it already has steps, publish a tidy version and work from that, so you do not disturb them.

Totals also make figures exact, because dashboards read a sample of large tables, and keep BigQuery costs low.

## 4. Turn embedding on

An administrator does this once for each site:

1. Open **Administration**, then **Embedding**, and turn on **Embedded dashboards**.
2. Under **Sites that may show them**, add the site, such as `https://www.example.com`. Include `https://`, and the port if it has one.
3. Choose **Save settings**.

## 5. Make the embed

The person who owns the dashboard does this:

1. Open the dashboard. Give them its `url`.
2. If some filters must always apply, set them now.
3. Choose **Embed**, then **Get embed code**.
4. Choose the whole dashboard or one item.
5. Choose who can see it, from the table above.
6. Clear **Viewers can filter** for a fixed view. Tick **Always filter by** to keep the filters from step 2.
7. Choose **Create code**.

**Anyone with the code**: paste the code into the page. The address inside it holds a key, so treat it as public. It also opens as a page of its own, so it can be sent as a link.

**Signed by your server**: the signing secret shows once. It goes in the server's secret store. Tell the person not to paste it into this conversation. Then follow [references/signed-tokens.md](references/signed-tokens.md) and write the code for their server.

## 6. Check it

Ask the person to:

- open the page in a private window, where they are not signed in
- check that the columns and rows are only those agreed
- for signed embeds, open it as two different clients, and check that each sees only their own rows

| What they see | Cause |
|---|---|
| No **Embed** button | Embedding is off, or they do not own the dashboard |
| The browser refuses to show the frame | The site is not on the list, or differs in `https://`, `www` or port |
| This dashboard is no longer available here | The embed was turned off, or the dashboard was deleted |
| The token is not valid | Wrong secret, not HS256, or no `exp` |
| The token must expire within 24 hours | Use a shorter time |

## 7. Say what happens next

- **Changes show at once.** An item or column added to the dashboard later is public too. Keep this dashboard for outside use only.
- **To keep the data current**, add its wrangle to a flow. See the `use-wayfinder` skill.
- **Cost.** Queries run in the owner's name and are billed to Wayfinder's project. Each embed can make 600 requests a minute.
- **To stop it**, open **Embed** on the dashboard and choose the bin beside it. It stops everywhere at once. If a link or a secret leaks, do this and make a new one.
- It also stops if the owner's account is disabled or the dashboard is deleted.
