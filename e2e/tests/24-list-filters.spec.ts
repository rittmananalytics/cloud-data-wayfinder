import type { Page } from "@playwright/test";
import { expect, open, test } from "../fixtures";

const NOW = new Date().toISOString();
const run = (state: string) => ({ id: 1, state, error: "", created_at: NOW, started_at: NOW, finished_at: NOW, started_by: "person", stopping: false });
const source = (name: string) => ({ id: `p.d.${name}`, name, in_library: true });
const daily = { frequency: "daily", hour: 6, minute: 0, weekday: 0, timezone: "UTC", next_run_at: NOW, summary: "Every day at 06:00 (UTC)" };

const wrangle = (name: string, more: object) => ({
  table: `p.out.${name}`, name, description: "", steps: 2, source: source("orders"), last_run: run("succeeded"), schedule: "", frequency: "", flows: [], ...more });
const WRANGLES = [
  wrangle("orders_clean", { flows: [{ id: 7, name: "Nightly" }] }),
  wrangle("orders_monthly", { steps: 5, last_run: run("failed"), schedule: daily.summary, frequency: "daily" }),
  wrangle("customers", { table: "", source: source("customers"), last_run: null }),
];
const flow = (id: number, name: string, more: object) => ({
  id, name, description: "", steps: 1, wrangles: [{ table: "p.out.orders_clean", name: "orders_clean" }], schedule: null, last_run: null, created_at: NOW, updated_at: NOW, ...more });
const FLOWS = [
  flow(7, "Nightly", { schedule: daily, last_run: run("succeeded") }),
  flow(8, "Month end", { steps: 2, wrangles: [{ table: "p.out.orders_clean", name: "orders_clean" }, { table: "p.out.orders_monthly", name: "orders_monthly" }] }),
];
const dashboard = (id: number, name: string, days: number, pages: number, uses: string) => ({
  id, name, description: "", created_at: NOW, updated_at: new Date(Date.now() - days * 86400_000).toISOString(), views: 0, page_count: pages,
  dataset_ids: [`p.d.${uses}`], datasets: [{ ...source(uses), status: "ready" }] });
const DASHBOARDS = [dashboard(1, "Sales", 1, 3, "orders"), dashboard(2, "Churn", 60, 1, "customers")];

const panel = (page: Page) => page.getByRole("complementary", { name: "Filter by" });
const pick = (page: Page, name: string) => panel(page).getByRole("button", { name, exact: true });
const names = (page: Page) => page.locator(".project-card h3");

test.describe("Filters on Wrangles, Dashboards and Flows", () => {
  test.beforeEach(async ({ page }) => {
    await page.route("**/api/wrangles", (r) => r.fulfill({ json: WRANGLES }));
    await page.route("**/api/flows", (r) => r.fulfill({ json: FLOWS }));
    await page.route("**/api/projects", (r) => r.fulfill({ json: DASHBOARDS }));
  });

  test("FLT-01 wrangles are filtered by name, status, source, last run, schedule, flow and number of steps", async ({ page }) => {
    await open(page, "/wrangles");
    await expect(names(page)).toHaveText(["orders_clean", "orders_monthly", "customers"]);
    await pick(page, "orders 2").click();
    await expect(names(page)).toHaveText(["orders_clean", "orders_monthly"]);
    // The other counts follow, and this group still offers its other values.
    await expect(pick(page, "Failed 1")).toBeVisible();
    await expect(pick(page, "Not run yet 1")).toHaveCount(0);
    await expect(pick(page, "customers 1")).toBeVisible();
    await pick(page, "Failed 1").click();
    await expect(names(page)).toHaveText(["orders_monthly"]);
    await page.reload();
    await expect(names(page)).toHaveText(["orders_monthly"]);
    await page.getByRole("button", { name: "Remove last run filter" }).click();
    await expect(names(page)).toHaveCount(2);
    await page.getByRole("button", { name: "Clear all" }).click();
    await expect(names(page)).toHaveCount(3);

    for (const [choice, left] of [["Not published 1", "customers"], ["Daily 1", "orders_monthly"], ["Nightly 1", "orders_clean"]]) {
      await pick(page, choice).click();
      await expect(names(page)).toHaveText([left]);
      await pick(page, choice).click();
      await expect(names(page)).toHaveCount(3);
    }
    await panel(page).getByLabel("Number of steps minimum").fill("3");
    await panel(page).getByRole("button", { name: "Apply" }).click();
    await expect(names(page)).toHaveText(["orders_monthly"]);
    await panel(page).getByLabel("Name", { exact: true }).fill("clean");
    await expect(page.getByText("No wrangles match.")).toBeVisible();
    await page.getByRole("button", { name: "Clear all" }).click();
    await expect(panel(page).getByLabel("Number of steps minimum")).toHaveValue("");
    // The count on the tab is of all of them.
    await panel(page).getByLabel("Name", { exact: true }).fill("CLEAN");
    await expect(names(page)).toHaveText(["orders_clean"]);
    await expect(page.getByRole("button", { name: "Wrangles 3" })).toBeVisible();
  });

  test("FLT-02 dashboards are filtered by data set, when they changed and number of pages", async ({ page }) => {
    await open(page, "/dashboards");
    await pick(page, "orders 1").click();
    await expect(names(page)).toHaveText(["Sales"]);
    await page.getByRole("button", { name: "Remove data set filter" }).click();
    await pick(page, "Over 30 days ago 1").click();
    await expect(names(page)).toHaveText(["Churn"]);
    await page.getByRole("button", { name: "Clear all" }).click();
    await panel(page).getByLabel("Number of pages minimum").fill("2");
    await panel(page).getByRole("button", { name: "Apply" }).click();
    await expect(names(page)).toHaveText(["Sales"]);
    // Another tab starts without these filters.
    await page.getByRole("button", { name: /^Flows/ }).click();
    await expect(names(page)).toHaveCount(2);
  });

  test("FLT-03 flows are filtered by last run, schedule and wrangle", async ({ page }) => {
    await open(page, "/flows");
    await pick(page, "Not scheduled 1").click();
    await expect(names(page)).toHaveText(["Month end"]);
    await pick(page, "Not scheduled 1").click();
    await pick(page, "Done 1").click();
    await expect(names(page)).toHaveText(["Nightly"]);
    await pick(page, "Done 1").click();
    await pick(page, "orders_monthly 1").click();
    await expect(names(page)).toHaveText(["Month end"]);
  });
});

test("FLT-04 the page of a flow keeps the tabs, with their counts", async ({ page, api }) => {
  const f = await (await api.post("/api/flows", { data: { name: "e2e tabs" } })).json();
  try {
    await open(page, `/flows/${f.id}`);
    const tab = (name: string) => page.getByRole("button", { name: new RegExp(`^${name} \\d+$`) });
    for (const name of ["Library", "Wrangles", "Dashboards", "Flows"]) await expect(tab(name)).toBeVisible();
    await expect(tab("Flows")).toHaveClass(/active/);
    await tab("Flows").click();
    await expect(page).toHaveURL(/\/flows$/);
    await page.getByRole("link", { name: "e2e tabs" }).click();
    await tab("Dashboards").click();
    await expect(page).toHaveURL(/\/dashboards$/);
  } finally {
    await api.delete(`/api/flows/${f.id}`);
  }
});
