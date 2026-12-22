import type { Locator, Page } from "@playwright/test";
import { ridesId, seed } from "../env";
import { expect, open, test, waitReady } from "../fixtures";

const frame = (page: Page, title: string) => page.getByRole("region", { name: title, exact: true });
const summaryValue = (page: Page) => frame(page, "Key numbers").locator(".metric-value").first();
const n = (v: number) => v.toLocaleString("en-GB");
let projectUrl = "";

async function addChart(page: Page, title: string, attrs: string[], type: string) {
  await page.getByRole("button", { name: "Add item" }).click();
  const d = page.getByRole("dialog", { name: "Add item" });
  await d.getByRole("radio", { name: /^Chart/ }).click();
  for (const [i, a] of attrs.entries()) await d.getByRole("combobox", { name: `Column ${i + 1}` }).selectOption(a);
  await d.getByRole("button", { name: new RegExp(`^${type}`) }).click();
  await d.getByLabel("Title").fill(title);
  await d.getByRole("button", { name: "Add to page" }).click();
  await expect(d).toHaveCount(0);
  return frame(page, title);
}

async function clearRefinements(page: Page) {
  await open(page, projectUrl);
  await expect(page.locator(".refine-chip")).toHaveCount(0);
}

test.describe.serial("Dashboard charts", () => {
  test.beforeAll(async ({ playwright }) => {
    const { apiURL } = await import("../env");
    const api = await playwright.request.newContext({ baseURL: apiURL });
    await waitReady(api, ridesId);
    const res = await api.post("/api/projects", { data: { name: "E2E charts dashboard", dataset_ids: [ridesId] } });
    projectUrl = `/dashboards/${(await res.json()).id}`;
    await api.dispose();
  });

  test("DSC-20 a pie chart shows each city's share and filters on click", async ({ page }) => {
    await open(page, projectUrl);
    const chart: Locator = await addChart(page, "City share", ["city"], "Pie");
    const london = chart.locator(".pie-legend li", { hasText: "London" });
    await expect(london).toContainText(n(seed.ridesByCity.London));
    await expect(london).toContainText("40%");
    // The middle of a slice's box can fall in the hole of the donut, so click the slice itself.
    await chart.locator("path.pickable").first().dispatchEvent("click");
    await expect(page.locator(".refine-chip")).toHaveCount(1);
  });

  test("DSC-21 a box plot shows the spread of price for each city", async ({ page }) => {
    await clearRefinements(page);
    const chart = await addChart(page, "Price spread", ["city", "price"], "Box plot");
    await expect(chart.getByRole("img", { name: "Box plot of price" })).toBeVisible();
    await expect(chart.locator("g.pickable")).toHaveCount(Object.keys(seed.ridesByCity).length);
  });

  test("DSC-22 dragging across a timeline filters to the date range", async ({ page }) => {
    await clearRefinements(page);
    const chart = await addChart(page, "Rides over time", ["ride_date"], "Timeline");
    const svg = chart.getByRole("img", { name: "Timeline chart" });
    await svg.scrollIntoViewIfNeeded();  // a new component starts a row at the end of the page
    const box = (await svg.boundingBox())!;
    await page.mouse.move(box.x + box.width * 0.3, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.6, box.y + box.height / 2, { steps: 5 });
    await page.mouse.up();
    await expect(page.locator(".refine-chip")).toHaveCount(1);
    await expect(page.locator(".refine-chip")).toContainText("ride_date");
    await expect.poll(async () => Number((await summaryValue(page).innerText()).replace(/,/g, "")))
      .toBeLessThan(seed.rides);
  });

  test("DSC-29 charts from an assistant or an earlier version keep their settings when edited", async ({ page, api }) => {
    const chart = (id: string, title: string, type: string, column: string, grain: string | null, measures: object[]) => ({
      id, title, type: "chart", dataset_id: ridesId, span: 1,
      config: { chart_type: type, measures, groups: [{ attribute: column, grain }],
        spec: { type: "grouped", dimensions: [{ attribute: column, ...(grain ? { grain } : {}) }], measures } },
    });
    const components = [
      chart("month", "Fare by month", "line", "ride_date", "month", [{ agg: "avg", attribute: "price" }]),
      // Two measures of one column: the column pickers cannot make this chart.
      chart("range", "Fare range", "column", "city", null, [{ agg: "min", attribute: "price" }, { agg: "max", attribute: "price" }]),
    ];
    const project = projectUrl.split("/").pop();
    const made = await api.post(`/api/projects/${project}/pages`, { data: { name: "Saved charts", components } });
    expect(made.ok()).toBeTruthy();
    const pageId = (await made.json()).id;
    const saved = async () => (await (await api.get(`/api/projects/${project}`)).json()).pages
      .find((p: { id: number }) => p.id === pageId).components.map((c: { title: string; config: object }) => c);

    await open(page, `${projectUrl}/pages/${pageId}`);
    await expect(frame(page, "Fare by month").getByText("Jan 2024")).toBeVisible();
    await page.getByRole("button", { name: "Edit Fare by month" }).click();
    const d = page.getByRole("dialog", { name: "Edit item" });
    await expect(d.getByRole("combobox", { name: "Column 1" })).toHaveValue("ride_date");
    await expect(d.getByRole("combobox", { name: "Column 2" })).toHaveValue("price");
    await expect(d.getByLabel("Period for ride_date")).toHaveValue("month");
    await d.getByLabel("Period for ride_date").selectOption("year");
    await d.getByRole("button", { name: "Save" }).click();
    await expect.poll(async () => (await saved())[0].config.spec).toMatchObject({
      dimensions: [{ attribute: "ride_date", grain: "year" }], measures: [{ agg: "avg", attribute: "price" }] });

    await page.getByRole("button", { name: "Edit Fare range" }).click();
    await expect(d.getByRole("button", { name: "Column (as saved)" })).toHaveClass("active");
    await d.getByLabel("Title").fill("Lowest and highest fare");
    await d.getByRole("button", { name: "Save", exact: true }).click();
    await expect(frame(page, "Lowest and highest fare")).toBeVisible();
    await expect.poll(async () => (await saved())[1].config.spec.measures).toMatchObject(components[1].config.measures);
  });
});
