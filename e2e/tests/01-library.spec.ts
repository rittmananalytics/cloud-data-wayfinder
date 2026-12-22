import type { Page } from "@playwright/test";
import { citiesId, location, ridesId, seed, talksURI } from "../env";
import { enc, expect, menu, open, test, waitReady } from "../fixtures";

const row = (page: Page, name: string) =>
  page.getByRole("list", { name: "Data sets" }).locator(".ds-card", { has: page.getByRole("button", { name, exact: true }) });
const rows = (page: Page) => page.getByRole("list", { name: "Data sets" }).locator(".ds-card");
const details = (page: Page) => page.getByRole("complementary", { name: "Data set details" });
const n = (v: number) => v.toLocaleString("en-GB");

test.describe("Library", () => {
  test("LIB-01 shows a card for each data set, with description, source, rows and columns", async ({ page }) => {
    await open(page, "/?view=all");
    await expect(page.getByRole("heading", { level: 1, name: "Library" })).toBeVisible();
    const rides = row(page, "rides");
    await expect(rides).toContainText("1,200 made-up taxi rides");
    await expect(rides).toContainText("BigQuery table");
    await expect(rides).toContainText(`${n(seed.rides)} rows, ${seed.ridesAttributes} columns`);
    await expect(rides.getByRole("img", { name: "Dates" })).toBeVisible();
    await expect(row(page, "cities")).toContainText(`${seed.cities} rows`);
    // Cards sit side by side.
    const [a, b] = await Promise.all([0, 1].map((i) => rows(page).nth(i).boundingBox()));
    expect(b!.y).toBe(a!.y);
    expect(b!.x).toBeGreaterThan(a!.x + a!.width);
  });

  test("LIB-02 the Source filter keeps one kind of source and shows its choice", async ({ page }) => {
    await open(page, "/?view=all");
    await menu(page, "Source", /^BigQuery view/);
    await expect(rows(page)).toHaveCount(1);
    await expect(row(page, "london rides")).toBeVisible();
    await expect(page.getByRole("button", { name: "Source: BigQuery view" })).toBeVisible();
    await page.getByRole("button", { name: "Clear filters" }).click();
    await expect.poll(() => rows(page).count()).toBeGreaterThanOrEqual(3);
  });

  test("LIB-03 the filter box finds data sets by column name", async ({ page }) => {
    await open(page, "/?view=all");
    await page.getByRole("textbox", { name: "Filter the Library" }).fill("rider_note");
    await expect(row(page, "cities")).toHaveCount(0);
    await expect(row(page, "rides")).toBeVisible();
    await expect(page).toHaveURL(/q=rider_note/);
    await page.getByRole("textbox", { name: "Filter the Library" }).fill("nothing has this name");
    await expect(page.getByText("No data sets match these filters.")).toBeVisible();
  });

  test("LIB-04 Preview shows the first rows in the middle of the page, with a choice of how many", async ({ page }) => {
    await open(page, "/?view=all");
    await page.getByRole("button", { name: "Preview rides", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Preview of rides" });
    await expect(dialog.getByRole("status")).toHaveText(`First 50 of ${n(seed.rides)} rows, ${seed.ridesAttributes} columns`);
    await expect(dialog.locator("tbody tr")).toHaveCount(50);
    const box = (await dialog.boundingBox())!;
    expect(Math.abs(box.x + box.width / 2 - page.viewportSize()!.width / 2)).toBeLessThan(10);
    await expect(dialog.locator("thead th")).toHaveCount(seed.ridesAttributes);
    await expect(dialog.locator("thead")).toContainText("rider_country");
    await dialog.getByRole("tab", { name: "10", exact: true }).click();
    await expect(dialog.locator("tbody tr")).toHaveCount(10);
    await dialog.getByRole("tab", { name: "500", exact: true }).click();
    await expect(dialog.locator("tbody tr")).toHaveCount(500);
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    // A small data set shows all of its rows.
    await page.getByRole("button", { name: "Preview cities" }).click();
    await expect(page.getByRole("dialog", { name: "Preview of cities" }).getByRole("status")).toContainText(`All ${seed.cities} rows`);
  });

  test("LIB-05 the details open under the card and show facts, columns, first rows and related data sets", async ({ page }) => {
    await open(page, "/?view=all");
    await row(page, "rides").click();
    const panel = details(page);
    await expect(panel.getByRole("heading", { name: "rides", exact: true })).toBeVisible();
    const [card, under] = [(await row(page, "rides").boundingBox())!, (await panel.boundingBox())!];
    expect(under.y).toBeGreaterThanOrEqual(card.y + card.height);
    expect(under.width).toBeGreaterThan(card.width * 2);
    await expect(panel).toContainText(`${n(seed.rides)}rows`);
    await expect(panel).toContainText(location);
    await expect(panel).toContainText("cities on city");
    await panel.getByRole("tab", { name: `${seed.ridesAttributes} columns` }).click();
    const columns = panel.getByRole("table", { name: "Columns" }).locator("tbody tr");
    await expect(columns).toHaveCount(seed.ridesAttributes);
    await expect(columns.filter({ has: page.getByRole("link", { name: "city", exact: true }) }).locator("td").nth(2)).toHaveText("5");
    await panel.getByRole("tab", { name: "Preview" }).click();
    await expect(panel.getByRole("table", { name: "First rows" }).locator("tbody tr")).toHaveCount(10);
    await panel.getByRole("button", { name: "Show more rows" }).click();
    await expect(page.getByRole("dialog", { name: "Preview of rides" }).locator("tbody tr")).toHaveCount(50);
    await page.keyboard.press("Escape");
    await panel.getByRole("tab", { name: "Related" }).click();
    await expect(panel.locator(".related")).toContainText("cities shares city (100% of values match)");
    await panel.getByRole("button", { name: "Previous data set" }).click();
    await expect(panel.getByRole("heading", { name: "rides", exact: true })).toHaveCount(0);
    await panel.getByRole("button", { name: "Close details" }).click();
    await expect(panel).toHaveCount(0);
  });

  test("LIB-06 tags can be added, used as a filter and removed", async ({ page }) => {
    await open(page, "/?view=all");
    await row(page, "rides").click();
    await details(page).getByRole("button", { name: "Add tag" }).click();
    await details(page).getByRole("textbox", { name: "Tag name" }).fill("e2e-tag");
    await details(page).getByRole("textbox", { name: "Tag name" }).press("Enter");
    await expect(details(page).locator(".chip", { hasText: "e2e-tag" })).toBeVisible();
    await open(page, "/?view=all");
    await menu(page, "Tags", /^e2e-tag/);
    await expect(rows(page)).toHaveCount(1);
    await row(page, "rides").click();
    await details(page).getByRole("button", { name: "Remove tag e2e-tag" }).click();
    await expect(details(page).locator(".chip", { hasText: "e2e-tag" })).toHaveCount(0);
  });

  test("LIB-07 the size filter and Sort narrow and order the cards", async ({ page }) => {
    await open(page, "/?view=all");
    await page.getByRole("button", { name: "Rows and columns" }).click();
    const sizes = page.getByRole("dialog", { name: "Rows and columns" });
    await sizes.getByLabel("Rows from").fill("1000");
    await sizes.getByRole("button", { name: "Apply" }).click();
    await expect(rows(page)).toHaveCount(1);
    await expect(row(page, "rides")).toBeVisible();
    await expect(page.getByRole("button", { name: "Rows and columns: 1000 or more rows" })).toBeVisible();
    await page.getByRole("button", { name: "Clear filters" }).click();
    await menu(page, "Sort: Name", "Most rows");
    await expect(rows(page).first().locator(".ds-name")).toHaveText("rides");
    await expect(page.getByRole("button", { name: "Sort: Most rows" })).toBeVisible();
  });

  test("LIB-08 the Library opens on recent work, recently viewed and most popular data sets, and All shows the rest", async ({ page, api }) => {
    // Opening a data set's details counts as a view.
    for (const id of [ridesId, citiesId]) expect((await api.get(`/api/datasets/${enc(id)}`)).ok()).toBeTruthy();
    await open(page, `/datasets/${enc(ridesId)}/analyze`);
    await expect.poll(async () => (await (await api.get("/api/recent?limit=3")).json())[0]?.ref).toBe(ridesId);
    await open(page, "/");
    const work = page.getByRole("region", { name: "Pick up where you left off" });
    await expect(work.getByRole("link", { name: /rides/ }).first()).toBeVisible();
    const group = (name: string) => page.getByRole("region", { name }).locator(".ds-card");
    await expect(group("Recently viewed").first().locator(".ds-name")).toHaveText("rides");
    await expect(group("Recently viewed").nth(1).locator(".ds-name")).toHaveText("cities");
    await expect(group("Most popular").filter({ has: page.getByRole("button", { name: "rides", exact: true }) })).toHaveCount(1);
    // A data set in both groups opens where it was chosen, once.
    await group("Most popular").getByRole("button", { name: "rides", exact: true }).click();
    await expect(details(page)).toHaveCount(1);
    await expect(page.getByRole("region", { name: "Most popular" }).getByRole("complementary", { name: "Data set details" })).toBeVisible();
    await details(page).getByRole("button", { name: "Close details" }).click();
    // Text in the filter box searches every data set.
    await page.getByRole("textbox", { name: "Filter the Library" }).fill("cities");
    await expect(row(page, "cities")).toBeVisible();
    await expect(group("Recently viewed")).toHaveCount(0);
    await page.getByRole("tab", { name: "Recent and popular" }).click();
    await expect(group("Recently viewed").first()).toBeVisible();
    await page.getByRole("tab", { name: "All", exact: true }).click();
    await expect(page).toHaveURL(/view=all/);
    await expect(row(page, "rides")).toBeVisible();
    await expect(work).toHaveCount(0);
    await page.getByRole("tab", { name: "Recent and popular" }).click();
    await work.getByRole("link", { name: /rides/ }).first().click();
    await expect(page).toHaveURL(/\/analyze/);
  });

  test("LIB-09 a pinned data set is in the menu on every page", async ({ page }) => {
    await open(page, `/?ds=${enc(ridesId)}`);
    await details(page).getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: "Pin to the menu" }).click();
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Dashboards" }).click();
    await page.getByRole("button", { name: "Pinned" }).click();
    await page.getByRole("menuitem", { name: "rides", exact: true }).click();
    await expect(page).toHaveURL(/\/analyze/);
    await open(page, `/?ds=${enc(ridesId)}`);
    await details(page).getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: "Unpin from the menu" }).click();
    await expect(page.getByRole("button", { name: "Pinned" })).toHaveCount(0);
  });

  test("LIB-10 the page fits the window, even with long names", async ({ page, api }) => {
    const name = "a_very_long_data_set_name_with_no_spaces_that_would_push_the_list_wider_than_the_window";
    const res = await api.post("/api/datasets/files", { data: { uri: talksURI, format: "csv", name, location } });
    expect(res.ok()).toBeTruthy();
    const { id } = await res.json();
    await waitReady(api, id);
    const overflow = () => page.evaluate(() => {
      const m = document.querySelector(".sheet")!;
      return { page: document.documentElement.scrollWidth - window.innerWidth, main: m.scrollWidth - m.clientWidth };
    });
    for (const width of [1024, 1288, 1440, 2000]) {
      await page.setViewportSize({ width, height: 900 });
      await open(page, "/?view=all");
      expect(await overflow(), `list at ${width}`).toEqual({ page: 0, main: 0 });
      await row(page, name).click();
      await expect(details(page).getByRole("link", { name: "Analyze" })).toBeInViewport();
      expect(await overflow(), `details at ${width}`).toEqual({ page: 0, main: 0 });
    }
    expect((await api.delete(`/api/datasets/${enc(id)}`)).ok()).toBeTruthy();
  });
});
