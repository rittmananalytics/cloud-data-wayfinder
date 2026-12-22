import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { APIRequestContext, Locator, Page } from "@playwright/test";
import { apiURL, citiesId, londonId, ridesId } from "../env";
import { changeColumn, editPanel, enc, expect, filtered, menu, open, result, steps, test, tool, trail, waitReady } from "../fixtures";

const OUT = "../docs/images";
const shot = (page: Page, name: string, part?: Locator) => (part ?? page).screenshot({ path: `${OUT}/${name}.png`, animations: "disabled" });
const settled = async (page: Page) => {
  await page.waitForLoadState("networkidle");
  await page.mouse.move(700, 2);
  await page.waitForTimeout(400);
};
const analyze = `/datasets/${enc(ridesId)}/analyze`;
const wrangle = `/datasets/${enc(ridesId)}/wrangle`;
const london = [{ attribute: "city", op: "in", values: ["London"] }];

const CSV = ["region,month,revenue,orders", "North,2024-01-01,12500,310", "South,2024-01-01,9800,250",
  "North,2024-02-01,13900,342", "South,2024-02-01,10400,266", "East,2024-02-01,7100,180"].join("\n");

const STEPS = [
  { kind: "case", attribute: "city", params: { mode: "upper" } },
  { kind: "custom", new_attribute: "price_per_km", params: { expression: "ROUND(price / NULLIF(distance_km, 0), 2)", type: "FLOAT64" } },
  { kind: "filter", params: { mode: "keep", expression: "NOT is_cancelled" } },
];

let dashboard = "";
let host = "";
let server: Server;
let embed = "";

async function mcp(api: APIRequestContext, name: string, args: object) {
  const res = await api.post("/mcp", {
    data: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } },
    headers: { Accept: "application/json, text/event-stream", "MCP-Protocol-Version": "2025-11-25" },
  });
  const { result: r } = await res.json();
  expect(r.isError ?? false, r.content[0].text).toBe(false);
  return JSON.parse(r.content[0].text);
}

/** As the page looks with Google sign-in on. */
async function signedIn(page: Page) {
  await page.route("**/api/me", async (route) => {
    const res = await route.fetch();
    const me = await res.json();
    await route.fulfill({ response: res, json: { ...me, auth: "google", mcp_url: "https://wayfinder.example.com/mcp",
      user: { ...me.user, name: "Ann Example", email: "ann@example.com" } } });
  });
}

test.describe.serial("Screenshots for the documentation", () => {
  test.beforeAll(async ({ playwright }) => {
    server = createServer((_req, res) => {
      res.setHeader("Content-Type", "text/html");
      res.end(`<!doctype html><title>Intranet</title><style>body{margin:0;font:16px/1.5 Georgia,serif;color:#222}
        header{background:#1d4d3a;color:#fff;padding:16px 40px;font-size:20px}main{max-width:1160px;margin:0 auto;padding:24px 40px}h1{font-size:28px;margin:0 0 8px}</style>
        <header>Northway Taxis intranet</header><main><h1>Rides this year</h1><p>The operations team reviews these figures each Monday.</p>${embed}</main>`);
    });
    await new Promise<void>((ready) => { server.listen(0, "localhost", ready); });
    host = `http://localhost:${(server.address() as AddressInfo).port}`;

    const api = await playwright.request.newContext({ baseURL: apiURL });
    for (const id of [ridesId, citiesId, londonId]) await waitReady(api, id);
    const about: Record<string, [string, string[]]> = {
      [ridesId]: ["Taxi rides in five UK cities, with fare, distance, rating and rider notes.", ["rides", "transport"]],
      [citiesId]: ["UK cities with nation and population.", ["reference", "geography"]],
      [londonId]: ["Rides that started in London (a view over rides).", ["rides", "london"]],
    };
    for (const [id, [description, tags]] of Object.entries(about)) {
      await api.patch(`/api/datasets/${enc(id)}`, { data: { description } });
      await api.put(`/api/datasets/${enc(id)}/tags`, { data: { tags } });
    }
    await api.put("/api/admin/settings", { data: { values: { mcp: "on", embedding: "on", embed_origins: host } } });
    const made = await mcp(api, "create_dashboard", { name: "Rides overview", data_sets: [ridesId], items: [
      { type: "numbers", data_set: ridesId, title: "Key numbers", measures: [{}, { function: "avg", column: "price" }, { function: "sum", column: "price" }, { function: "avg", column: "stars" }] },
      { type: "chart", data_set: ridesId, title: "Rides by month", chart: "line", group_by: [{ column: "ride_date", period: "month" }] },
      { type: "chart", data_set: ridesId, title: "Rides by city", chart: "bar", group_by: [{ column: "city" }], beside_previous: true },
      { type: "pivot", data_set: ridesId, title: "Average fare by city and car", down: "city", across: "car", measures: [{ function: "avg", column: "price" }] },
      { type: "words", data_set: ridesId, title: "Rider notes", column: "rider_note", beside_previous: true },
    ] });
    dashboard = `/dashboards/${made.id}`;
    await mcp(api, "create_dashboard", { name: "City reference", data_sets: [citiesId], items: [
      { type: "numbers", data_set: citiesId, title: "Key numbers" },
      { type: "chart", data_set: citiesId, title: "Population by city", chart: "bar", measures: [{ function: "sum", column: "population" }], group_by: [{ column: "city" }] },
    ] });
    await api.dispose();
  });
  test.afterAll(() => { server.close(); });

  test("Analyze", async ({ page }) => {
    await open(page, `${analyze}?r=${enc(JSON.stringify(london))}`);
    await settled(page);
    await shot(page, "analyze");
    await open(page, `${analyze}?col=price`);
    await settled(page);
    await shot(page, "analyze-column");
    await open(page, analyze);
    await page.getByRole("button", { name: "Make a chart of city" }).click();
    await page.getByRole("group", { name: "What the chart shows" }).getByRole("button", { name: "number of rows" }).click();
    const measure = page.getByRole("dialog", { name: "Measure" });
    await measure.getByRole("button", { name: "Average" }).click();
    await measure.getByRole("list", { name: "Columns to measure" }).getByRole("button", { name: "price" }).click();
    await page.getByRole("button", { name: "Split", exact: true }).click();
    await page.getByRole("list", { name: "Columns to group by" }).getByRole("button", { name: "car", exact: true }).click();
    await settled(page);
    await shot(page, "analyze-chart");
  });

  test("Filters", async ({ page }) => {
    await open(page, `${analyze}?r=${enc(JSON.stringify([...london, { attribute: "price", op: "range", lo: 10, hi: 30, inclusive: true }]))}`);
    await trail(page).getByRole("button", { name: "Add filter" }).click();
    await page.getByRole("list", { name: "Columns to filter by" }).getByRole("button", { name: "car", exact: true }).click();
    await page.getByRole("dialog", { name: "Add a filter" }).getByRole("checkbox", { name: "Exec" }).click();
    await settled(page);
    await shot(page, "filters");
  });

  test("Insights", async ({ page }) => {
    await open(page, `${analyze}?tab=insights`);
    await page.getByRole("tab", { name: /^Outliers by group/ }).click();
    await page.getByTitle("Group by", { exact: true }).click();
    await page.getByRole("dialog", { name: "Group by" }).getByRole("button", { name: /^city$/ }).or(page.getByRole("menuitem", { name: /^city$/ })).first().click();
    await page.getByTitle("Sensitivity", { exact: true }).click();
    await page.getByRole("dialog", { name: "Sensitivity" }).getByRole("menuitem", { name: "High" }).or(page.getByRole("dialog", { name: "Sensitivity" }).getByRole("button", { name: "High" })).first().click();
    await page.getByRole("button", { name: "Run", exact: true }).click();
    await expect(page.getByRole("region", { name: "Result" })).toContainText("London");
    await settled(page);
    await shot(page, "insights");
  });

  test("Wrangle", async ({ page, api }) => {
    await api.put(`/api/datasets/${enc(ridesId)}/transform`, { data: { steps: STEPS } });
    await open(page, wrangle);
    await expect(result(page)).toContainText("rows");
    await settled(page);
    await shot(page, "wrangle");
    await (await changeColumn(page, "car")).getByRole("menuitem", { name: "Change case" }).click();
    await settled(page);
    await shot(page, "wrangle-column");
    await page.keyboard.press("Escape");
    await (await changeColumn(page, "rider_note")).getByRole("menuitem", { name: "Find and replace" }).click();
    await page.getByLabel("Find", { exact: true }).fill("Driver");
    await page.getByLabel("Replace with").fill("Chauffeur");
    await page.getByRole("button", { name: "Preview", exact: true }).click();
    await expect(page.locator(".data-grid thead th.preview")).toContainText("rider_note");
    await settled(page);
    await shot(page, "wrangle-replace");
    await open(page, wrangle);
    await tool(page, "Add column").click();
    const form = page.getByRole("region", { name: "Formula" });
    await form.getByRole("textbox", { name: "Formula" }).fill("CASE WHEN price > 30 THEN 'High' ELSE 'Normal' END");
    await form.getByLabel("Column name").fill("price_band");
    await form.getByRole("button", { name: "Preview" }).click();
    await expect(page.locator(".data-grid thead th.preview")).toContainText("price_band");
    await settled(page);
    await shot(page, "wrangle-formula");
    await form.getByRole("button", { name: "Cancel" }).click();
    await expect(steps(page)).toHaveCount(3);
    await page.getByRole("button", { name: "Publish data set" }).click();
    const publish = page.getByRole("region", { name: "Publish data set" });
    await publish.getByLabel("Name", { exact: true }).fill("rides_clean");
    await publish.getByLabel("Description").fill("Completed rides, with the fare for each kilometre");
    await publish.getByRole("button", { name: "Publish", exact: true }).click();
    await expect(publish.locator(".run-state")).toContainText("Published.");
    await settled(page);
    await shot(page, "wrangle-publish");
    await api.put(`/api/datasets/${enc(ridesId)}/transform`, { data: { steps: [] } });
  });

  test("Library", async ({ page, api }) => {
    for (const id of [ridesId, ridesId, ridesId, citiesId, citiesId, londonId]) await api.get(`/api/datasets/${enc(id)}`);
    await open(page, "/");
    await settled(page);
    await shot(page, "library");
    await open(page, `/?ds=${enc(ridesId)}`);
    await settled(page);
    await shot(page, "library-details");
    await open(page, "/?view=all");
    await page.getByRole("button", { name: "Preview rides", exact: true }).click();
    await expect(page.getByRole("dialog", { name: "Preview of rides" }).locator("tbody tr").first()).toBeVisible();
    await settled(page);
    await shot(page, "library-preview");
    await open(page, "/");
    await page.getByRole("button", { name: "Search or ask" }).click();
    await page.getByRole("combobox", { name: "Search" }).fill("cit");
    await expect(page.getByRole("option", { name: /^cities/ }).first()).toBeVisible();
    await settled(page);
    await shot(page, "search");
  });

  test("Add data", async ({ page }) => {
    await open(page, "/add");
    const form = page.getByRole("region", { name: "BigQuery" });
    await form.getByRole("list", { name: "BigQuery datasets" }).getByRole("button", { name: /^wayfinder_e2e\b(?!_)/ }).click();
    await expect(form.getByRole("table", { name: "Tables and views" }).locator("tbody tr").first()).toBeVisible();
    await settled(page);
    await shot(page, "add-bigquery");
    await open(page, "/add?from=computer");
    const upload = page.getByRole("region", { name: "This computer" });
    await upload.getByLabel("File to upload").setInputFiles({ name: "regional_revenue.csv", mimeType: "text/csv", buffer: Buffer.from(CSV) });
    await upload.getByLabel("Data set name").fill("Regional revenue");
    await settled(page);
    await shot(page, "add-upload");
  });

  test("Dashboards", async ({ page }) => {
    await open(page, "/dashboards");
    await settled(page);
    await shot(page, "dashboards");
    await open(page, filtered(dashboard, { [ridesId]: london }));
    await settled(page);
    await shot(page, "dashboard");
    await open(page, `${dashboard}?edit=1`);
    await page.getByRole("button", { name: "Edit Rides by city" }).click();
    await expect(editPanel(page)).toBeVisible();
    await settled(page);
    await shot(page, "dashboard-edit");
  });

  test("Sharing and embedding", async ({ page }) => {
    await open(page, filtered(dashboard, { [ridesId]: london }));
    await page.getByRole("button", { name: "Share", exact: true }).click();
    const drawer = page.getByRole("dialog", { name: "Share Rides overview" });
    await drawer.getByRole("button", { name: "Save this view" }).click();
    await drawer.getByLabel("Name").fill("London rides");
    await drawer.getByRole("button", { name: "Save bookmark" }).click();
    for (const title of ["London in one page", "Fares in London"]) {
      await drawer.getByRole("button", { name: "Take a snapshot" }).click();
      const dialog = page.getByRole("dialog", { name: "Save snapshot" });
      await dialog.getByLabel("Title").fill(title);
      await dialog.getByLabel("Comment").fill("480 of the 1,200 rides start in London, and the average fare is 29.85.");
      await dialog.getByRole("button", { name: "Save snapshot" }).click();
      await expect(dialog).toHaveCount(0);
    }
    await settled(page);
    await shot(page, "share");
    await drawer.getByRole("button", { name: "Make a gallery" }).click();
    await drawer.getByLabel("Gallery name").fill("Monday review");
    await drawer.getByRole("button", { name: "Make gallery" }).click();
    await expect(page.locator(".slide")).toBeVisible();
    await settled(page);
    await shot(page, "gallery");

    await open(page, dashboard);
    await menu(page, "More for Rides by city", "Embed");
    await settled(page);
    await shot(page, "embed-code");
    const form = page.getByRole("form", { name: "Get embed code" });
    await form.getByLabel("What to embed").selectOption("");
    await form.getByRole("button", { name: "Create code" }).click();
    embed = await page.locator('pre[aria-label^="Code for "]').innerText();
    await page.goto(host);
    await expect(page.frameLocator("iframe").locator(".number-value").first()).toBeVisible();
    await settled(page);
    await shot(page, "embedded");
  });

  test("Assistants, administration and sign-in", async ({ page }) => {
    await signedIn(page);
    await page.route("**/api/assistants", (r) => r.fulfill({ json: [
      { id: "1", name: "Claude", created_at: Date.now() / 1000 - 6 * 86400, last_used: Date.now() / 1000 },
    ] }));
    await open(page, "/assistants");
    await settled(page);
    await shot(page, "assistants");
    await open(page, "/admin");
    await settled(page);
    await shot(page, "admin");
    await page.unroute("**/api/me");
    await page.route("**/api/me", (r) => r.fulfill({ json: { auth: "google", user: null, llm: false } }));
    await open(page, "/");
    await settled(page);
    await shot(page, "sign-in");
  });
});
