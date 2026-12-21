import type { Locator, Page } from "@playwright/test";
import { ridesId, seed } from "../env";
import { enc, expect, open, test, trail } from "../fixtures";

const url = `/datasets/${enc(ridesId)}/analyze`;
const stop = (page: Page, i: number) => trail(page).locator(".stop").nth(i);
const count = (page: Page, i: number) => stop(page, i).locator(".stop-count");
const n = (v: number) => v.toLocaleString("en-GB");

/** Tick a box or radio. Its state follows the address, so it changes a moment after the click. */
async function pick(box: Locator) {
  await box.click();
  await expect(box).toBeChecked();
}

/** Open the form for one column from "Add filter". */
async function addFilter(page: Page, column: string) {
  await trail(page).getByRole("button", { name: "Add filter" }).click();
  await page.getByRole("list", { name: "Columns to filter by" }).getByRole("button", { name: column, exact: true }).click();
  return page.getByRole("dialog", { name: "Add a filter" });
}

test.describe("Filters", () => {
  test("FLT-01 filters are a trail that shows the rows left after each one", async ({ page }) => {
    await open(page, url);
    await expect(count(page, 0)).toHaveText(n(seed.rides));
    let form = await addFilter(page, "city");
    await pick(form.getByRole("checkbox", { name: "London" }));
    await form.getByRole("button", { name: "Done" }).click();
    await expect(count(page, 1)).toHaveText("480");
    form = await addFilter(page, "car");
    await pick(form.getByRole("checkbox", { name: "Exec" }));
    await form.getByRole("button", { name: "Done" }).click();
    await expect(count(page, 1)).toHaveText("480");
    await expect(count(page, 2)).toHaveText("120");
    // A filter is changed by clicking it.
    await stop(page, 1).getByRole("button", { name: /city/ }).first().click();
    const change = page.getByRole("dialog", { name: "Filter on city" });
    await pick(change.getByRole("checkbox", { name: "Leeds" }));
    await expect(count(page, 1)).toHaveText(String(seed.ridesByCity.London + seed.ridesByCity.Leeds));
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Clear filters" }).click();
    await expect(trail(page).locator(".stop")).toHaveCount(1);
  });

  test("FLT-02 number ranges are typed: between, at least or at most", async ({ page }) => {
    await open(page, url);
    const form = await addFilter(page, "price");
    await form.getByLabel("From").fill("10");
    await form.getByLabel("To", { exact: true }).fill("20");
    await form.getByRole("button", { name: "Apply" }).click();
    await expect(count(page, 1)).toHaveText("246");
    await form.getByLabel("Kind of range").selectOption("atleast");
    await form.getByLabel("From").fill("50");
    await form.getByRole("button", { name: "Apply" }).click();
    await expect(count(page, 1)).toHaveText("120");
  });

  test("FLT-03 a date range includes both ends", async ({ page }) => {
    await open(page, url);
    const form = await addFilter(page, "ride_date");
    await form.getByLabel("From").fill("2024-03-01");
    await form.getByLabel("To", { exact: true }).fill("2024-03-31");
    await form.getByRole("button", { name: "Apply" }).click();
    await expect(count(page, 1)).toHaveText("53");
    await expect(form.getByLabel("To", { exact: true })).toHaveValue("2024-03-31");
  });

  test("FLT-04 numbers can be filtered by value, and missing values can be kept or left out", async ({ page }) => {
    await open(page, url);
    const form = await addFilter(page, "stars");
    await form.getByRole("tab", { name: "Values" }).click();
    const first = form.getByRole("list", { name: "Values of stars" }).locator("li").first();
    const rows = await first.locator(".num").innerText();
    await pick(first.getByRole("checkbox"));
    await expect(count(page, 1)).toHaveText(rows);
    await pick(form.getByRole("checkbox", { name: `Only the ${seed.starsMissing} rows with no value` }));
    await expect(count(page, 1)).toHaveText(String(seed.starsMissing));
    await pick(form.getByRole("checkbox", { name: "Only rows with a value" }));
    await expect(count(page, 1)).toHaveText(n(seed.rides - seed.starsMissing));
  });

  test("FLT-05 a long list of values can be searched and the matches ticked together", async ({ page }) => {
    await open(page, url);
    // trip_id has 1,200 values, so part of one can be typed.
    const form = await addFilter(page, "trip_id");
    await form.getByLabel("Find a value of trip_id").fill("R1000");
    await form.getByRole("button", { name: /^Contains/ }).click();
    await expect(count(page, 1)).toHaveText("10"); // R10000 to R10009
  });
});
