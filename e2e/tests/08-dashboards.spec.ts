import type { Locator, Page } from "@playwright/test";
import { citiesId, ridesId, seed } from "../env";
import { addItem, done, editPanel, enc, expect, frame, menu, number, open, settings, test, trail } from "../fixtures";

const n = (v: number) => v.toLocaleString("en-GB");
const stops = (page: Page) => page.locator(".stop-count");
const titles = (page: Page) => page.locator(".frame > .frame-head h2").allInnerTexts();
let url = "";

/** Open the dashboard in edit mode. */
async function edit(page: Page) {
  await open(page, url);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(editPanel(page)).toBeVisible();
}

/** Choose the column that the chart in the settings groups by. */
async function groupBy(page: Page, form: Locator, column: string) {
  await form.getByRole("group", { name: "What the chart shows" }).getByTitle("Group by").first().click();
  await page.getByRole("list", { name: "Columns to group by" }).getByRole("button", { name: column, exact: true }).click();
}

test.describe.serial("Dashboards", () => {
  test("DSH-01 a new dashboard starts with a row count and a table", async ({ page }) => {
    await open(page, "/dashboards");
    await page.getByRole("button", { name: "New dashboard" }).click();
    const dialog = page.getByRole("dialog", { name: "New dashboard" });
    await dialog.getByLabel(/^Data set/).selectOption(ridesId);
    await expect(dialog.getByLabel("Name")).toHaveValue("rides");
    await dialog.getByLabel("Name").fill("E2E rides dashboard");
    await dialog.getByRole("button", { name: "Create dashboard" }).click();
    await expect(page).toHaveURL(/\/dashboards\/\d+\/pages\/\d+\?edit=1/);
    url = new URL(page.url()).pathname;
    await expect(page.getByLabel("Dashboard name")).toHaveValue("E2E rides dashboard");
    await expect(number(page)).toHaveText(n(seed.rides));
    await expect(frame(page, "Rows")).toContainText(`of ${n(seed.rides)} rows`);
    await page.getByRole("button", { name: "Done", exact: true }).click();
    await expect(page.getByRole("heading", { name: "E2E rides dashboard" })).toBeVisible();
  });

  test("DSH-02 the list shows each dashboard and filters by name or data set", async ({ page }) => {
    await open(page, "/dashboards");
    const card = page.getByRole("list", { name: "Dashboards" }).getByRole("listitem").filter({ hasText: "E2E rides dashboard" });
    await expect(card).toContainText("1 page, from rides");
    await page.getByLabel("Filter dashboards").fill("nothing like this");
    await expect(card).toHaveCount(0);
    await page.getByLabel("Filter dashboards").fill("rides dash");
    await expect(card).toBeVisible();
    await card.getByRole("link", { name: "E2E rides dashboard" }).click();
    await expect(number(page)).toHaveText(n(seed.rides));
  });

  test("DSH-03 a chart is added, and clicking it filters the whole page", async ({ page }) => {
    await edit(page);
    await addItem(page, "Chart", "Rides by city");
    await groupBy(page, settings(page), "city");
    await expect(frame(page, "Rides by city").locator("svg").first()).toBeVisible();
    await done(page);

    await frame(page, "Rides by city").locator(".pickable").first().click();
    await expect(number(page)).not.toHaveText(n(seed.rides));
    await expect(page).toHaveURL(/[?&]r=/);
    // The filters are part of the address.
    await page.reload();
    await expect(stops(page)).toHaveCount(2);
    await page.getByRole("button", { name: /^Remove filter: city is / }).click();
    await expect(number(page)).toHaveText(n(seed.rides));
  });

  test("DSH-04 a filter is added above the items and applies to all of them", async ({ page }) => {
    await open(page, url);
    await trail(page).getByRole("button", { name: "Add filter" }).click();
    await page.getByRole("list", { name: "Columns to filter by" }).getByRole("button", { name: "car", exact: true }).click();
    await page.getByRole("dialog", { name: "Add a filter" }).getByRole("checkbox", { name: "Exec" }).click();
    await expect(number(page)).toHaveText(n(seed.cars.Exec));
    await expect(frame(page, "Key numbers")).toContainText(`of ${n(seed.rides)}`);
    await expect(frame(page, "Rows")).toContainText(`of ${n(seed.cars.Exec)} rows`);
  });

  test("DSH-05 the table sorts and pages", async ({ page }) => {
    await open(page, url);
    const table = frame(page, "Rows");
    await expect(table).toContainText(`1 to 25 of ${n(seed.rides)} rows`);
    const first = await table.locator("tbody tr").first().innerText();
    await table.getByRole("button", { name: "Next" }).click();
    await expect(table).toContainText("26 to 50");
    await expect(table.locator("tbody tr").first()).not.toHaveText(first);
    await table.getByRole("button", { name: "Previous" }).click();
    await expect(table).toContainText("1 to 25");
    const price = (await table.locator("thead th").allInnerTexts()).findIndex((t) => t.trim() === "price");
    const top = () => table.locator("tbody tr").first().locator("td").nth(price).innerText().then(Number);
    await table.getByRole("button", { name: "price", exact: true }).click();
    await expect.poll(top).toBeLessThan(15);
    await table.getByRole("button", { name: "price", exact: true }).click();
    await expect.poll(top).toBeGreaterThan(30);
  });

  test("DSH-06 a cell of a pivot filters by both of its columns", async ({ page }) => {
    await edit(page);
    await addItem(page, "Pivot", "City by car");
    await settings(page).getByLabel("Down the side").selectOption("city");
    await settings(page).getByLabel("Across the top").selectOption("car");
    await done(page);
    const pivot = frame(page, "City by car");
    await expect(pivot.locator("tbody tr", { hasText: "London" })).toContainText("120");
    await pivot.locator("tbody tr", { hasText: "Leeds" }).locator("td.pickable-cell").first().click();
    await expect(number(page)).toHaveText("45");
    await expect(stops(page)).toHaveCount(3);
  });

  test("DSH-07 clicking a word filters the page", async ({ page }) => {
    await edit(page);
    await addItem(page, "Words", "Rider notes");
    await settings(page).getByLabel("Column").selectOption("rider_note");
    await done(page);
    // rider_note has four values, so whole values are shown.
    await frame(page, "Rider notes").getByRole("button", { name: "Friendly driver, clean car" }).click();
    await expect(number(page)).toHaveText("200");
  });

  test("DSH-08 items can be renamed, moved, made larger and removed, and changes undone", async ({ page }) => {
    await edit(page);
    await page.getByRole("button", { name: "Edit Rides by city" }).click();
    await settings(page).getByLabel("Title").fill("Rides per city");
    const place = async () => (await titles(page)).indexOf("Rides per city");
    const before = await place();
    await menu(page, "Move Rides per city", "Move earlier");
    await expect.poll(place).toBe(before - 1);

    await page.getByRole("button", { name: "Remove Rider notes" }).click();
    await expect(frame(page, "Rider notes")).toHaveCount(0);
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await expect(frame(page, "Rider notes")).toBeVisible();
    await page.getByRole("button", { name: "Remove Rider notes" }).click();
    await done(page);
    await page.reload();
    await expect(frame(page, "Rides per city")).toBeVisible();
    await expect(frame(page, "Rider notes")).toHaveCount(0);

    await menu(page, "More for Rides per city", "Make larger");
    const large = page.getByRole("dialog", { name: "Rides per city" });
    await expect(large.locator("svg").first()).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(large).toHaveCount(0);
  });

  test("DSH-09 pages can be added, named, laid out and deleted", async ({ page }) => {
    await edit(page);
    const row = editPanel(page).getByRole("tablist", { name: "Most items in a row" });
    await row.getByRole("tab", { name: "3" }).click();
    await expect(page.getByText("Changes saved")).toBeVisible();
    await page.reload();
    await expect(row.getByRole("tab", { name: "3" })).toHaveAttribute("aria-selected", "true");

    const pages = page.getByRole("navigation", { name: "Pages" });
    await page.getByRole("button", { name: "Add a page" }).click();
    await expect(pages.getByRole("link")).toHaveCount(2);
    await expect(page.getByText("This page is empty.")).toBeVisible();
    await editPanel(page).getByLabel("Name").fill("Second page");
    await expect(pages.getByRole("link", { name: "Second page" })).toBeVisible();
    await editPanel(page).getByRole("button", { name: "Delete page" }).click();
    await expect(pages.getByRole("link")).toHaveCount(1);
    await expect(editPanel(page).getByRole("button", { name: "Delete page" })).toHaveCount(0);
  });

  test("DSH-10 a second data set has its own items and filters", async ({ page }) => {
    await edit(page);
    await editPanel(page).getByRole("button", { name: "Add or join data" }).click();
    const dialog = page.getByRole("dialog", { name: "Data on this dashboard" });
    await dialog.getByLabel("Data set to add").selectOption(citiesId);
    await dialog.getByRole("button", { name: "Add", exact: true }).click();
    await expect(dialog.getByRole("list", { name: "Data sets on this dashboard" }).getByRole("listitem")).toHaveCount(2);
    await dialog.getByRole("button", { name: "Done" }).click();

    await addItem(page, "Numbers", "City count");
    await settings(page).getByLabel("Data set").selectOption(citiesId);
    await addItem(page, "Map", "Cities by nation");
    await settings(page).getByLabel("Place").selectOption("nation");
    await expect(frame(page, "Cities by nation").locator("svg path").first()).toBeVisible();
    await done(page);
    // The data sets are not joined, so a filter on rides leaves the cities as they are.
    const cities = await number(page, "City count").innerText();
    await frame(page, "Rides per city").locator(".pickable").first().click();
    await expect(number(page)).not.toHaveText(n(seed.rides));
    await expect(number(page, "City count")).toHaveText(cities);
  });

  test("DSH-11 a chart from Analyze can be added to a dashboard", async ({ page }) => {
    await open(page, `/datasets/${enc(ridesId)}/analyze`);
    await page.getByRole("button", { name: "Make a chart of car" }).click();
    await page.getByRole("button", { name: "Add to dashboard" }).click();
    const dialog = page.getByRole("dialog", { name: "Add chart to a dashboard" });
    await dialog.getByLabel("Chart title").fill("Rides by car");
    await dialog.getByRole("button", { name: "Add chart" }).click();
    await expect(dialog).toContainText("The chart is on the dashboard.");
    await dialog.getByRole("link", { name: "Open the dashboard" }).click();
    await expect(frame(page, "Rides by car").locator("svg").first()).toBeVisible();
  });

  test("DSH-12 a dashboard can be renamed and deleted", async ({ page, api }) => {
    const made = await (await api.post("/api/projects", { data: { name: "E2E to delete", dataset_ids: [ridesId] } })).json();
    await open(page, `/dashboards/${made.id}?edit=1`);
    await page.getByLabel("Dashboard name").fill("E2E renamed");
    await page.getByLabel("Dashboard name").press("Enter");
    await expect.poll(async () => (await (await api.get(`/api/projects/${made.id}`)).json()).name).toBe("E2E renamed");
    await open(page, "/dashboards");
    await menu(page, "More for E2E renamed", "Delete");
    await expect(page.getByRole("link", { name: "E2E renamed" })).toHaveCount(0);
    expect((await api.get(`/api/projects/${made.id}`)).status()).toBe(404);
  });
});
