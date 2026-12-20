import type { Locator, Page } from "@playwright/test";
import { ridesId, seed } from "../env";
import { expect, open, test, waitReady } from "../fixtures";

const frame = (page: Page, title: string) => page.getByRole("region", { name: title, exact: true });
const summaryValue = (page: Page) => frame(page, "Summary").locator(".metric-value").first();
const n = (v: number) => v.toLocaleString("en-GB");
let projectUrl = "";

async function addChart(page: Page, title: string, attrs: string[], type: string) {
  await page.getByRole("button", { name: "Add component" }).click();
  const d = page.getByRole("dialog", { name: "Add component" });
  await d.getByRole("radio", { name: /^Chart/ }).click();
  for (const [i, a] of attrs.entries()) await d.getByRole("combobox", { name: `Attribute ${i + 1}` }).selectOption(a);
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

test.describe.serial("Discover charts", () => {
  test.beforeAll(async ({ playwright }) => {
    const { apiURL } = await import("../env");
    const api = await playwright.request.newContext({ baseURL: apiURL });
    await waitReady(api, ridesId);
    const res = await api.post("/api/projects", { data: { name: "E2E charts project", dataset_ids: [ridesId] } });
    projectUrl = `/projects/${(await res.json()).id}`;
    await api.dispose();
  });

  test("DSC-20 a pie chart shows each city's share and refines on click", async ({ page }) => {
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

  test("DSC-22 dragging across a timeline refines to the date range", async ({ page }) => {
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
});
