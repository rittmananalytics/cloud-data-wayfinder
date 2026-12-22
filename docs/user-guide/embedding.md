# Embedding

You can show a dashboard, or one item from it, inside another web application. Viewers do not need to sign in to Wayfinder.

![A dashboard on an intranet page](../images/embedded.png)

Embedding is off until an administrator turns it on and lists the sites that may show dashboards. See [Administration](administration.md#embedding).

## Getting the code

1. Open the dashboard and choose **Embed** in the toolbar, then **Get embed code**. For one item, choose the embed button on its title bar.
2. Choose what to embed: the whole dashboard, or one item.
3. Choose who can see it.
4. Choose whether viewers can filter. If you have filters on now, tick **Always filter by** to keep them on for every viewer.
5. Choose **Create code**, and paste it into the other application's page.

![Getting the code](../images/embed-code.png)

| Who can see it | Use it when | How it works |
|---|---|---|
| **Anyone with the code** | The page is private already, or the data is public | The code holds a key. Anyone who can open the page, or who has its address, can see the data |
| **Signed by your server** | Different people must see different rows, or access must end | Your server signs a short-lived token for each viewer |

Viewers see the data through **your** access, because they have not signed in. Embed only what every viewer may see, or use signed tokens to limit the rows.

An embed shows later changes to the dashboard. It never shows the SQL, other dashboards, or columns that are not on the dashboard. The **Embed** dialog lists each one and when it was last shown. The bin turns one off, everywhere, at once.

With **Anyone with the code**, the address inside the code also opens as a page of its own. You can send it as a link to people who have no page to show it in.

An [AI assistant](ai-assistants.md#skills) connected to Wayfinder can check what outsiders would see, make a version that is safe to show and take you through these steps.

## Signed tokens

With **Signed by your server**, Wayfinder gives you code for the page and a signing secret. The secret shows once. Keep it on your server, and never put it in the page.

The token is a JSON Web Token (JWT) signed with HS256. It holds:

| Claim | Meaning |
|---|---|
| `embed` | The embed's ID: the text after `wayfinder-` in the code |
| `exp` | When the token ends, in seconds since 1970. Required, and at most 24 hours ahead |
| `filters` | Optional. The rows this viewer may see, by data set and column |

This token shows only the rows for London and Leeds in the rides data set:

```json
{
  "embed": "e0123456789abcdef",
  "exp": 1798000000,
  "filters": { "rides": { "city": ["London", "Leeds"] } }
}
```

The viewer cannot see or remove these filters. If a filter names a data set or a column that does not exist, nothing is shown. A filter applies to other data sets on the dashboard only if they are [linked](dashboards.md#data-sets-and-links), so name each data set that needs a limit.

In Node.js, with the `jsonwebtoken` package:

```js
app.get("/wayfinder-token", requireLogin, (req, res) => {
  res.type("text").send(jwt.sign(
    { embed: "e0123456789abcdef", filters: { rides: { city: req.user.cities } } },
    process.env.WAYFINDER_EMBED_SECRET, { expiresIn: "10m" }));
});
```

In Python, with the `PyJWT` package:

```python
token = jwt.encode(
    {"embed": "e0123456789abcdef", "exp": int(time.time()) + 600,
     "filters": {"rides": {"city": user.cities}}},
    os.environ["WAYFINDER_EMBED_SECRET"], algorithm="HS256")
```

## The script

The code for signed embeds uses `embed.js`, which Wayfinder serves:

```html
<div id="rides"></div>
<script src="https://wayfinder.example.com/embed.js"></script>
<script>
  Wayfinder.embed("#rides", { token: () => fetch("/wayfinder-token").then((r) => r.text()) });
</script>
```

| Option | Meaning |
|---|---|
| `token` | The token, or a function that returns one. A function is called again when the token ends, so the page keeps working |
| `title` | A name for screen readers |
| `height` | A fixed height, such as `"600px"`. Without it, the frame is as tall as the dashboard |
| `url` | Wayfinder's address, if the script is served from somewhere else |

`Wayfinder.embed` returns an object with `iframe` and `remove()`.

## Limits

- Each embed can make 600 requests a minute.
- Queries run in your name and are billed to Wayfinder's project.
- An embed stops if you delete the dashboard, or if your account is disabled.
