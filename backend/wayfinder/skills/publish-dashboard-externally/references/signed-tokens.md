# Signed tokens

The other application's server signs a short-lived token for each viewer. The token says which rows they may see. The viewer cannot see or remove those filters.

## What the token holds

A JSON Web Token signed with HS256 and the signing secret:

| Claim | Meaning |
|---|---|
| `embed` | The embed's id: the text after `wayfinder-` in the code Wayfinder gave |
| `exp` | When it ends, in seconds since 1970. Required, at most 24 hours ahead. Use about 10 minutes |
| `filters` | The rows this viewer may see: data set name, then column, then a list of values |

```json
{"embed": "e0123456789abcdef", "exp": 1798000000, "filters": {"client_monthly_totals_external": {"client_id": ["C042"]}}}
```

## Rules that keep rows private

- **Name every data set on the dashboard in `filters`.** A filter reaches another data set only if the two are joined on the dashboard.
- Take the values from the signed-in user's record on the server. Never take them from the page's address or from what the browser sends.
- If the user has no value, return an error. Do not sign a token without `filters`: it shows every row.
- Sign on the server only. The secret never goes in the page, the repository or a log.
- The names must match Wayfinder exactly. If a data set or column does not exist, nothing is shown.

## Server code

Change the route, the sign-in check and the filter to fit the application.

Node.js, with `jsonwebtoken`:

```js
app.get("/wayfinder-token", requireLogin, (req, res) => {
  if (!req.user.clientId) return res.sendStatus(403);
  res.set("Cache-Control", "no-store").type("text").send(jwt.sign(
    { embed: "e0123456789abcdef", filters: { client_monthly_totals_external: { client_id: [req.user.clientId] } } },
    process.env.WAYFINDER_EMBED_SECRET, { algorithm: "HS256", expiresIn: "10m" }));
});
```

Python, with `PyJWT` and Flask:

```python
@app.get("/wayfinder-token")
@login_required
def wayfinder_token():
    if not current_user.client_id:
        abort(403)
    token = jwt.encode(
        {"embed": "e0123456789abcdef", "exp": int(time.time()) + 600,
         "filters": {"client_monthly_totals_external": {"client_id": [current_user.client_id]}}},
        os.environ["WAYFINDER_EMBED_SECRET"], algorithm="HS256")
    return token, 200, {"Content-Type": "text/plain", "Cache-Control": "no-store"}
```

## Page code

Wayfinder gives this with the right address and id:

```html
<div id="wayfinder-e0123456789abcdef"></div>
<script src="https://wayfinder.example.com/embed.js"></script>
<script>
  Wayfinder.embed("#wayfinder-e0123456789abcdef", { token: () => fetch("/wayfinder-token").then((r) => r.text()) });
</script>
```

The function runs again when a token ends, so the page keeps working. Options: `title` for screen readers, and `height`, such as `"600px"`, for a fixed height.
