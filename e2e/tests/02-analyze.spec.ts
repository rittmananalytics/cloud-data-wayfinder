import type { Page } from "@playwright/test";
import { ridesId, seed } from "../env";
import { enc, expect, open, test } from "../fixtures";

const url = `/datasets/${enc(ridesId)}/analyze`;
const tile = (page: Page, name: string) =>
  page.locator(".tile", { has: page.locator(".tile-title", { hasText: new RegExp(`^${name}$`) }) });
const counts = (page: Page) => page.locator(".explore-counts");
const n = (v: number) => v.toLocaleString("en-GB");

test.describe("Analyze", () => {
  test("EXP-01 shows row and column counts and a tile for every column", async ({ page }) => {
    await open(page, url);
    await expect(page.locator("h1")).toHaveText("rides");
    await expect(counts(page)).toContainText(`${n(seed.rides)} of ${n(seed.rides)} sampled rows`);
    await expect(counts(page)).toContainText(`${seed.ridesAttributes} columns`);
    await expect(page.locator(".tile")).toHaveCount(seed.ridesAttributes);
  });

  test("EXP-02 tiles chart each column by type", async ({ page }) => {
    await open(page, url);
    const city = tile(page, "city");
    await expect(city.locator(".bar-row", { hasText: "London" })).toContainText("480");
    await expect(city.locator(".tile-meta")).toContainText("5 values");
    await expect(tile(page, "price").getByRole("img", { name: "Distribution of price" })).toBeVisible();
    await expect(tile(page, "ride_date").getByRole("img", { name: "Distribution of ride_date" })).toBeVisible();
    await expect(tile(page, "stars").locator(".tile-meta")).toContainText("95% present");
  });

  test("EXP-03 clicking a value filters every tile and can be undone", async ({ page }) => {
    await open(page, url);
    await tile(page, "city").locator(".bar-row", { hasText: "London" }).click();
    await expect(page.locator(".refine-chip")).toContainText("London");
    await expect(counts(page)).toContainText(`480 of ${n(seed.rides)} sampled rows`);
    await expect(tile(page, "car").locator(".bar-row", { hasText: "Exec" })).toContainText("120");
    await expect(page).toHaveURL(/r=/);
    // The refinement is kept in the URL.
    await page.reload();
    await expect(counts(page)).toContainText(`480 of ${n(seed.rides)} sampled rows`);
    await page.getByRole("button", { name: "Remove filter on city" }).click();
    await expect(counts(page)).toContainText(`${n(seed.rides)} of ${n(seed.rides)} sampled rows`);
  });

  test("EXP-04 clicking a histogram bar filters by a range", async ({ page }) => {
    await open(page, url);
    await tile(page, "price").locator("rect.pickable, g.pickable").first().click();
    await expect(page.locator(".refine-chip")).toContainText("price");
    const count = () => counts(page).locator("strong").innerText().then((t) => Number(t.replace(/,/g, "")));
    await expect.poll(count).toBeLessThan(seed.rides);
    expect(await count()).toBeGreaterThan(0);
    await page.getByRole("button", { name: "Clear all" }).click();
    await expect(page.locator(".refine-chip")).toHaveCount(0);
  });

  test("EXP-05 the detail panel shows statistics, a box plot and the value list", async ({ page }) => {
    await open(page, url);
    await tile(page, "price").locator(".tile-title").click();
    const detail = page.locator(".detail");
    // The mean is 29.875. BigQuery adds floats in any order, so it can show as 29.87 or 29.88.
    await expect(detail.locator(".stats-table")).toContainText(/Mean29\.8[78]/);
    await detail.getByRole("button", { name: "Box plot" }).click();
    await expect(detail.getByRole("img", { name: "Box plot of price" })).toBeVisible();
    await detail.getByRole("button", { name: "Details" }).click();
    await expect(detail.locator(".value-table tbody tr").first()).toBeVisible();
    await detail.getByTitle("Close").click();
    await expect(detail).toHaveCount(0);
  });

  test("EXP-06 the toolbar filters by name and type, and hidden and favourite columns work", async ({ page }) => {
    await open(page, url);
    await page.getByRole("textbox", { name: "Filter by name" }).fill("ride");
    await expect(page.locator(".tile")).toHaveCount(3); // ride_date, rider_note, rider_country
    await page.getByRole("textbox", { name: "Filter by name" }).fill("");
    await page.getByRole("combobox", { name: "Data type" }).selectOption("number");
    await expect(page.locator(".tile")).toHaveCount(3); // price, distance_km, stars
    await page.getByRole("combobox", { name: "Data type" }).selectOption("");

    await tile(page, "trip_id").getByTitle("Hide").click();
    await expect(tile(page, "trip_id")).toHaveCount(0);
    await page.getByRole("button", { name: /Show hidden/ }).click();
    await tile(page, "trip_id").getByTitle("Show").click();
    await expect(tile(page, "trip_id")).toBeVisible();
    await expect(tile(page, "trip_id")).not.toHaveClass(/is-hidden/);

    await tile(page, "car").getByTitle("Add to favourites").click();
    await page.locator(".explore-toolbar").getByRole("button", { name: "Favourites", exact: true }).click();
    await expect(page.locator(".tile")).toHaveCount(1);
    await page.locator(".explore-toolbar").getByRole("button", { name: "Favourites", exact: true }).click();
    await tile(page, "car").getByTitle("Remove from favourites").click();
  });

  test("EXP-07 columns can be sorted by their relationship to one column", async ({ page }) => {
    await open(page, url);
    await tile(page, "city").getByTitle(/relationship to this one/).click();
    await expect(page.locator("label.sort select")).toHaveValue("relationship");
    await expect(page.locator(".tile-score").first()).toBeVisible();
  });

  test("EXP-08 the chart builds, changes and saves a chart", async ({ page }) => {
    await open(page, url);
    // Two clicks with no pause: the second must not undo the first.
    const second = await tile(page, "price").getByTitle("Add to chart").elementHandle();
    await tile(page, "city").getByTitle("Add to chart").evaluate((first: HTMLElement, next) => {
      first.click();
      (next as HTMLElement).click();
    }, second);
    const pad = page.locator(".scratchpad");
    await expect(pad.locator(".scratch-attrs .chip")).toHaveCount(2);
    await expect(pad.locator(".scratch-body svg").first()).toBeVisible();
    await pad.getByRole("combobox", { name: "Aggregate for price" }).selectOption("avg");
    await pad.getByRole("button", { name: "Show SQL" }).click();
    await expect(pad.locator("pre.sql")).toContainText("AVG");
    const types = pad.locator(".chart-types button");
    expect(await types.count()).toBeGreaterThan(1);
    await types.nth(1).click();
    await expect(types.nth(1)).toHaveClass(/active/);
    await pad.getByRole("button", { name: "Save chart" }).click();
    await expect(pad.getByRole("combobox", { name: "Open a saved chart" })).toBeVisible();
    await pad.getByRole("button", { name: "Clear" }).click();
    await expect(pad.locator(".scratch-attrs .chip")).toHaveCount(0);
    const saved = pad.getByRole("combobox", { name: "Open a saved chart" });
    await saved.selectOption({ index: 1 });
    await expect(pad.locator(".scratch-attrs .chip")).toHaveCount(2);
  });

  test("EXP-09 the table view lists every column with its statistics", async ({ page }) => {
    await open(page, url);
    await page.getByRole("button", { name: "Table", exact: true }).click();
    const rows = page.locator(".attr-table tbody tr");
    await expect(rows).toHaveCount(seed.ridesAttributes);
    await expect(page.locator(".attr-table tbody tr", { hasText: "rider_country" })).toContainText("3");
  });
});
