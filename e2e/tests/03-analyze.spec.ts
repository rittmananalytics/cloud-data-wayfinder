import type { Page } from "@playwright/test";
import { ridesId, seed } from "../env";
import { enc, expect, menu, open, test, trail } from "../fixtures";

const url = `/datasets/${enc(ridesId)}/analyze`;
const rows = (page: Page) => page.getByRole("table", { name: "Columns" }).locator("tbody tr");
const row = (page: Page, name: string) => rows(page).filter({ has: page.getByRole("button", { name, exact: true }) });
const detail = (page: Page, name: string) => page.getByRole("region", { name: `Details of ${name}` });

test.describe("Analyze", () => {
  test("ANA-01 lists every column with its type, distribution and typical value", async ({ page }) => {
    await open(page, url);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("rides");
    await expect(rows(page)).toHaveCount(seed.ridesAttributes);
    await expect(row(page, "city")).toContainText("London, 40%");
    await expect(row(page, "city").locator("td").nth(4)).toHaveText("5");
    await expect(row(page, "stars")).toContainText("95%");
    await expect(row(page, "price").locator("svg.spark")).toBeVisible();
  });

  test("ANA-02 the list can be searched, narrowed by type, hidden and favourited", async ({ page }) => {
    await open(page, url);
    const find = page.getByRole("textbox", { name: "Find a column" });
    await find.fill("ride");
    await expect(rows(page)).toHaveCount(3); // ride_date, rider_note, rider_country
    await find.fill("");
    await menu(page, "Type", "Number");
    await expect(rows(page)).toHaveCount(3); // price, distance_km, stars
    await menu(page, "Type", "All types");

    await row(page, "trip_id").click();
    await detail(page, "trip_id").getByRole("button", { name: "Hide", exact: true }).click();
    await detail(page, "trip_id").getByRole("button", { name: "Close details" }).click();
    await expect(rows(page)).toHaveCount(seed.ridesAttributes - 1);
    await page.getByRole("button", { name: "Hidden (1)" }).click();
    await row(page, "trip_id").click();
    await detail(page, "trip_id").getByRole("button", { name: "Show", exact: true }).click();
    await detail(page, "trip_id").getByRole("button", { name: "Close details" }).click();
    await expect(rows(page)).toHaveCount(seed.ridesAttributes);

    await page.getByRole("button", { name: "Favourite city" }).click();
    await page.getByRole("button", { name: "Favourites", exact: true }).click();
    await expect(rows(page)).toHaveCount(1);
    await page.getByRole("button", { name: "Favourite city" }).click();
    await expect(rows(page)).toHaveCount(0);
  });

  test("ANA-03 columns can be sorted by how much they explain one column", async ({ page }) => {
    await open(page, url);
    await menu(page, "Sort by", /^city$/);
    await expect(page.getByRole("columnheader", { name: "Explains city" })).toBeVisible();
    await expect(rows(page).first()).toContainText("city");
    await expect(rows(page).nth(1).locator("td").nth(6)).toHaveText(/%$/);
  });

  test("ANA-04 a number column shows its figures, a histogram and its middle half", async ({ page }) => {
    await open(page, url);
    await row(page, "price").click();
    await expect(page).toHaveURL(/col=price/);
    const d = detail(page, "price");
    // The mean is 29.875. BigQuery adds floats in any order, so it can show as 29.87 or 29.88.
    await expect(d.locator(".stat-row")).toContainText(/Average29\.8[78]/);
    await expect(d.getByRole("img", { name: "Distribution of price" })).toBeVisible();
    await expect(d.getByRole("img", { name: /^Middle half of price/ })).toBeVisible();
    await d.getByRole("button", { name: "Show as a table" }).click();
    await expect(d.getByRole("table", { name: "Values of price" }).locator("tbody tr").first()).toBeVisible();
    await d.getByRole("button", { name: "Show the chart" }).click();
    await expect(d).toContainText("What moves with price");
    // The list beside it opens another column.
    await page.getByRole("navigation", { name: "Columns" }).getByRole("button", { name: "car", exact: true }).click();
    await expect(detail(page, "car").locator(".bar-row", { hasText: "Exec" })).toContainText(String(seed.cars.Exec));
  });

  test("ANA-05 clicking a value filters every column; the filter is in the address and can be removed", async ({ page }) => {
    await open(page, `${url}?col=city`);
    await detail(page, "city").locator(".bar-row", { hasText: "London" }).click();
    await expect(trail(page).locator(".stop").nth(1)).toContainText("London480");
    await expect(detail(page, "city")).toContainText("With the filters");
    await page.reload();
    await expect(trail(page).locator(".stop").nth(1)).toContainText("London480");
    await page.getByRole("navigation", { name: "Columns" }).getByRole("button", { name: "car", exact: true }).click();
    await expect(detail(page, "car").locator(".bar-row", { hasText: "Exec" })).toContainText("120");
    await page.getByRole("button", { name: /^Remove filter: city/ }).click();
    await expect(detail(page, "car").locator(".bar-row", { hasText: "Exec" })).toContainText("300");
  });

  test("ANA-06 clicking a histogram bar filters to its range", async ({ page }) => {
    await open(page, `${url}?col=price`);
    await detail(page, "price").locator("g.bucket.pickable").first().click();
    const stop = trail(page).locator(".stop").nth(1);
    await expect(stop).toContainText("price");
    const left = () => stop.locator(".stop-count").innerText().then((t) => Number(t.replace(/,/g, "")));
    await expect.poll(left).toBeGreaterThan(0);
    expect(await left()).toBeLessThan(seed.rides);
  });

  test("ANA-07 a chart is built as a sentence, drawn in another type, and saved", async ({ page }) => {
    await open(page, url);
    await page.getByRole("button", { name: "Make a chart of city" }).click();
    const sentence = page.getByRole("group", { name: "What the chart shows" });
    const chart = page.getByRole("region", { name: "Chart", exact: true });
    await expect(chart.getByRole("heading", { name: "Number of rows by city" })).toBeVisible();
    await sentence.getByRole("button", { name: "number of rows" }).click();
    const measure = page.getByRole("dialog", { name: "Measure" });
    await measure.getByRole("button", { name: "Average" }).click();
    await measure.getByRole("list", { name: "Columns to measure" }).getByRole("button", { name: "price" }).click();
    await expect(chart.getByRole("heading", { name: "Average price by city" })).toBeVisible();
    await chart.getByRole("button", { name: "Show SQL" }).click();
    await expect(chart.locator("pre")).toContainText("AVG");
    await page.getByRole("radio", { name: "Bars" }).click();
    await expect(page.getByRole("radio", { name: "Bars" })).toHaveAttribute("aria-checked", "true");
    // A type that does not suit the sentence is off and says what it needs.
    await expect(page.getByRole("radio", { name: "Scatter" })).toBeDisabled();

    await chart.getByRole("button", { name: "Save chart" }).click();
    await page.getByLabel("Chart name").fill("Fare by city");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.getByRole("button", { name: "Clear", exact: true }).click();
    await expect(chart.getByRole("heading", { name: "Average price by city" })).toHaveCount(0);
    await chart.getByRole("button", { name: "Saved (1)" }).click();
    await page.getByRole("list", { name: "Saved charts" }).getByRole("button", { name: "Fare by city", exact: true }).click();
    await expect(chart.getByRole("heading", { name: "Average price by city" })).toBeVisible();
    await expect(page.getByRole("radio", { name: "Bars" })).toHaveAttribute("aria-checked", "true");
    await chart.getByRole("button", { name: "Saved (1)" }).click();
    await page.getByRole("button", { name: "Delete Fare by city" }).click();
    await page.keyboard.press("Escape");
    await expect(chart.getByRole("button", { name: /^Saved/ })).toHaveCount(0);
  });

  test("ANA-08 clicking part of a chart filters the data set, and a chart can be split", async ({ page }) => {
    await open(page, url);
    await page.getByRole("button", { name: "Make a chart of city" }).click();
    await page.getByRole("button", { name: "Split", exact: true }).click();
    await page.getByRole("list", { name: "Columns to group by" }).getByRole("button", { name: "is_cancelled" }).click();
    await expect(page.getByRole("heading", { name: "Number of rows by city and is_cancelled" }).or(page.getByRole("heading", { name: /by city, split by is_cancelled/ }))).toBeVisible();
    await page.locator(".chart-area rect.pickable").first().click();
    await expect(trail(page).locator(".stop")).toHaveCount(3); // all rides, city, is_cancelled
    await page.getByRole("button", { name: "Clear filters" }).click();
    await expect(trail(page).locator(".stop")).toHaveCount(1);
  });

  test("ANA-09 the title changes data set, and Wrangle opens with the same filters", async ({ page }) => {
    await open(page, `${url}?r=${enc(JSON.stringify([{ attribute: "city", op: "in", values: ["London"] }]))}`);
    await page.getByRole("link", { name: "Wrangle" }).last().click();
    await expect(page).toHaveURL(/\/wrangle\?r=/);
    await expect(trail(page).locator(".stop").nth(1)).toContainText("London480");
    await open(page, url);
    await page.getByRole("button", { name: "Change data set" }).or(page.getByTitle("Change data set")).first().click();
    await page.getByRole("textbox", { name: "Find a data set" }).fill("cit");
    await page.getByRole("menuitem", { name: /^cities/ }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("cities");
  });
});
