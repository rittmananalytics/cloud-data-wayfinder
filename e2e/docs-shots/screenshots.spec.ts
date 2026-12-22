import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { APIRequestContext, Page } from "@playwright/test";
import { apiURL, citiesId, londonId, ridesId } from "../env";
import { enc, expect, open, test, waitReady } from "../fixtures";

const OUT = "../docs/images";
const shot = (page: Page, name: string) => page.screenshot({ path: `${OUT}/${name}.png`, animations: "disabled" });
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

const tile = (page: Page, name: string) =>
  page.locator(".tile", { has: page.locator(".tile-title", { hasText: new RegExp(`^${name}$`) }) });
const card = (page: Page, name: string) =>
  page.locator("article.card", { has: page.locator("h3", { hasText: new RegExp(`^${name}$`) }) }).first();
const columnMenu = (page: Page, name: string) => page.getByRole("button", { name: `Change ${name}`, exact: true });
const menuItem = (page: Page, label: string) =>
  page.getByRole("menu").getByRole("button", { name: new RegExp(`^${label}\\s*›?$`) });
const filtered = (path: string) => `${path}?r=${enc(JSON.stringify({ [ridesId]: london }))}`;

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

  test("Library", async ({ page, api }) => {
    for (const id of [ridesId, ridesId, ridesId, citiesId, citiesId, londonId]) await api.get(`/api/datasets/${enc(id)}`);
    await open(page, "/");
    await expect(page.getByRole("list", { name: "Most popular data sets" })).toBeVisible();
    await settled(page);
    await shot(page, "library");
    await open(page, `/?ds=${enc(ridesId)}`);
    await expect(page.getByRole("region", { name: "Quick look" })).toBeVisible();
    await settled(page);
    await shot(page, "library-details");
    await open(page, "/?view=all");
    await card(page, "rides").getByRole("button", { name: "Preview" }).click();
    await expect(page.getByRole("dialog", { name: "Preview of rides" }).locator("tbody tr").first()).toBeVisible();
    await settled(page);
    await shot(page, "library-preview");
    await open(page, "/");
    await page.getByRole("combobox", { name: "Search" }).fill("cit");
    await expect(page.getByRole("option", { name: /^cities/ }).first()).toBeVisible();
    await settled(page);
    await shot(page, "search");
    await open(page, "/?view=all");
    await page.getByRole("button", { name: "Select", exact: true }).click();
    await page.getByRole("checkbox", { name: "Select london_rides" }).or(page.getByRole("checkbox", { name: /london/ })).first().check();
    await settled(page);
    await shot(page, "library-select");
  });

  test("Add data", async ({ page }) => {
    await open(page, "/?add");
    const dialog = page.getByRole("dialog", { name: "Add data" });
    await dialog.getByLabel("Filter data sets").fill("wayfinder_e2e");
    await dialog.getByRole("list", { name: "BigQuery data sets" }).getByRole("button", { name: /^wayfinder_e2e\b/ }).first().click();
    await expect(dialog.getByRole("list", { name: "Tables and views" })).toBeVisible();
    await settled(page);
    await shot(page, "add-bigquery");
    await dialog.getByRole("tab", { name: "File upload" }).click();
    await dialog.getByLabel("File to upload").setInputFiles({ name: "regional_revenue.csv", mimeType: "text/csv", buffer: Buffer.from(CSV) });
    await dialog.getByRole("button", { name: "Next" }).click();
    await expect(dialog.getByLabel("Name of column 1")).toHaveValue("region");
    await settled(page);
    await shot(page, "add-upload");
  });

  test("Analyze", async ({ page }) => {
    await open(page, `${analyze}?r=${enc(JSON.stringify(london))}`);
    await expect(page.locator(".tile").first()).toBeVisible();
    await settled(page);
    await shot(page, "analyze");
    await tile(page, "price").locator(".tile-title").click();
    await expect(page.locator(".detail")).toBeVisible();
    await settled(page);
    await shot(page, "analyze-column");
    await open(page, analyze);
    await tile(page, "city").getByTitle("Add to chart").click();
    await settled(page);
    await tile(page, "price").getByTitle("Add to chart").click();
    await expect(page.locator(".scratchpad svg").first()).toBeVisible();
    await settled(page);
    await page.evaluate(() => window.scrollTo(0, 0));
    await shot(page, "analyze-chart");
  });

  test("Insights", async ({ page }) => {
    await open(page, analyze);
    await page.getByRole("button", { name: "Insights" }).click();
    const panel = page.getByRole("region", { name: "Insights" });
    await panel.getByRole("tab", { name: "Outliers by group" }).click();
    await panel.getByLabel("Group by").selectOption("city");
    await panel.getByLabel("Sensitivity").selectOption({ label: "High" }).catch(() => undefined);
    await panel.getByRole("button", { name: "Run" }).click();
    await expect(panel.locator("table")).toContainText("London");
    await settled(page);
    await shot(page, "insights");
  });

  test("Wrangle", async ({ page, api }) => {
    await api.put(`/api/datasets/${enc(ridesId)}/transform`, { data: { steps: STEPS } });
    await open(page, wrangle);
    await expect(page.locator(".data-grid tbody tr").first()).toBeVisible();
    await settled(page);
    await shot(page, "wrangle");
    await columnMenu(page, "car").click();
    await menuItem(page, "Upper, lower or title case").click();
    await settled(page);
    await shot(page, "wrangle-column");
    await open(page, wrangle);
    await page.getByRole("button", { name: "Add column" }).click();
    await page.getByLabel("Column name").fill("price_band");
    await page.getByLabel("Expression").fill("CASE WHEN price > 30 THEN 'High' ELSE 'Normal' END");
    await page.getByRole("button", { name: "Preview", exact: true }).click();
    await expect(page.locator(".data-grid thead th.preview")).toContainText("price_band");
    await settled(page);
    await shot(page, "wrangle-formula");
    await open(page, wrangle);
    await page.getByRole("button", { name: "Publish data set…" }).click();
    const box = page.locator(".create-box");
    await box.getByLabel("Name").fill("rides_clean");
    await box.getByRole("button", { name: "Publish", exact: true }).click();
    await expect(page.locator(".run-state")).toContainText("Published.");
    await settled(page);
    await shot(page, "wrangle-publish");
    await api.put(`/api/datasets/${enc(ridesId)}/transform`, { data: { steps: [] } });
  });

  test("Dashboards", async ({ page }) => {
    await open(page, "/dashboards");
    await settled(page);
    await shot(page, "dashboards");
    await open(page, dashboard);
    await expect(page.locator(".frame svg").first()).toBeVisible();
    await settled(page);
    await shot(page, "dashboard");
    await open(page, filtered(dashboard));
    await expect(page.locator(".refine-chip")).toHaveCount(1);
    await settled(page);
    await shot(page, "dashboard-filtered");
    await page.getByRole("button", { name: "Edit Rides by city" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await settled(page);
    await shot(page, "dashboard-edit");
  });

  test("Flows", async ({ page, api }) => {
    const publish = async (source: string, name: string, steps: object[]) => {
      let run = await (await api.post(`/api/datasets/${enc(source)}/transform/create`, { data: { name, steps } })).json();
      await expect(async () => {
        run = await (await api.get(`/api/transform-runs/${run.id}`)).json();
        expect(run.state, run.error).toBe("succeeded");
      }).toPass();
      await waitReady(api, run.target_table);
      return run.target_table as string;
    };
    const join = (dataset: string, column: string, prefix: string) => ({ kind: "join",
      params: { dataset, how: "left", keys: [{ left: "city", right: "city" }], columns: [column], prefix } });
    const rides = await publish(ridesId, "rides_tidy", [STEPS[1], STEPS[2]]);
    const londonRides = await publish(londonId, "london_tidy", [STEPS[2]]);
    const report = await publish(citiesId, "city_report", [join(rides, "price_per_km", ""), join(londonRides, "price", "london_")]);
    const exec = await publish(rides, "exec_rides", [{ kind: "filter", params: { mode: "keep" }, condition: [{ attribute: "car", op: "in", values: ["Exec"] }] }]);
    const make = async (name: string, description: string, tables: string[]) => {
      const f = await (await api.post("/api/flows", { data: { name, description } })).json();
      await api.post(`/api/flows/${f.id}/steps`, { data: { tables } });
      return f.id as number;
    };
    const small = await make("Exec rides", "Exec rides for the Monday review.", [rides, exec]);
    const id = await make("Morning refresh", "Refreshes the ride tables before the operations team starts work.", [report, rides, londonRides, exec]);
    await api.put(`/api/flows/${id}/schedule`, { data: { frequency: "daily", hour: 6, minute: 30, timezone: "Europe/London" } });
    await api.put(`/api/flows/${small}/schedule`, { data: { frequency: "weekly", hour: 5, weekday: 0, timezone: "Europe/London" } });
    await open(page, `/flows/${id}`);
    await settled(page);
    await shot(page, "flow");
    await page.getByRole("button", { name: "Run now" }).click();
    await expect(page.getByRole("table", { name: "Runs" }).locator("tbody tr").first()).toContainText("Done");
    await page.getByRole("button", { name: /^Wrangle city_report/ }).click();
    await settled(page);
    await shot(page, "flow-run");
    await open(page, "/flows");
    await settled(page);
    await shot(page, "flows");
    await api.put("/api/schedules", { data: { table: report, frequency: "daily", hour: 7, minute: 0, timezone: "Europe/London" } });
    await open(page, "/wrangles");
    await settled(page);
    await shot(page, "wrangles");
    await api.delete(`/api/schedules?table=${enc(report)}`);
    for (const f of [id, small]) await api.delete(`/api/flows/${f}`);
    await api.post("/api/datasets/remove", { data: { ids: [exec, report, londonRides, rides] } });
  });

  test("Sharing and embedding", async ({ page, promptAnswers }) => {
    await open(page, filtered(dashboard));
    await page.getByRole("tab", { name: /Snapshots/ }).click();
    for (const [title, button] of [["London in one page", "Snapshot page"], ["Rides by month in London", "Snapshot Rides by month"]]) {
      await page.getByRole("button", { name: button }).click();
      const dialog = page.getByRole("dialog", { name: "New snapshot" });
      await dialog.getByLabel("Title").fill(title);
      await dialog.getByLabel("Comment").fill("480 of the 1,200 rides start in London, and the average fare is 29.85.");
      await dialog.getByRole("button", { name: "Save snapshot" }).click();
      await expect(dialog).toHaveCount(0);
    }
    promptAnswers.push("Monday review");
    await page.getByRole("button", { name: /New gallery/ }).click();
    await expect(page.getByRole("dialog", { name: "Gallery" }).locator(".gallery-thumb")).toHaveCount(2);
    await settled(page);
    await shot(page, "gallery");

    await open(page, dashboard);
    await page.getByRole("button", { name: "Embed", exact: true }).click();
    await page.getByRole("button", { name: "Get embed code" }).click();
    await settled(page);
    await shot(page, "embed-code");
    await page.getByRole("form", { name: "Get embed code" }).getByRole("button", { name: "Create code" }).click();
    embed = await page.locator('pre[aria-label^="Code for "]').innerText();
    await page.goto(host);
    await expect(page.frameLocator("iframe").locator(".metric-value").first()).toBeVisible();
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
