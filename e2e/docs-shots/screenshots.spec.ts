import type { Locator, Page } from "@playwright/test";
import { citiesId, londonId, ridesId } from "../env";
import { enc, expect, open, test } from "../fixtures";

const OUT = "../docs/images";
const shot = (page: Page, name: string, clip?: Locator) =>
  clip ? clip.screenshot({ path: `${OUT}/${name}.png` }) : page.screenshot({ path: `${OUT}/${name}.png` });
const tile = (page: Page, name: string) =>
  page.locator(".tile", { has: page.locator(".tile-title", { hasText: new RegExp(`^${name}$`) }) });
/** Wait for Explore and Transform to finish their queries. */
const settled = async (page: Page) => {
  await page.waitForLoadState("networkidle");
  await expect(page.getByText("Updating…")).toHaveCount(0);
  await page.waitForTimeout(300);
};
const frame = (page: Page, title: string) => page.getByRole("region", { name: title, exact: true });

async function addComponent(page: Page, type: string, setup: (d: Locator) => Promise<void>) {
  await page.getByRole("button", { name: "Add component" }).click();
  const dialog = page.getByRole("dialog", { name: "Add component" });
  await dialog.getByRole("radio", { name: new RegExp(`^${type}`) }).click();
  await setup(dialog);
  await dialog.getByRole("button", { name: "Add to page" }).click();
  await expect(dialog).toHaveCount(0);
}

const CSV = ["region,month,revenue,orders", "North,2024-01-01,12500,310", "South,2024-01-01,9800,250",
  "North,2024-02-01,13900,342", "South,2024-02-01,10400,266", "East,2024-02-01,7100,180"].join("\n");

test.describe.serial("Screenshots for the documentation", () => {
  test("setup", async ({ api }) => {
    const desc: Record<string, [string, string[]]> = {
      [ridesId]: ["Taxi rides in five UK cities, with fare, distance, rating and rider notes.", ["rides", "transport"]],
      [citiesId]: ["UK cities with nation and population.", ["reference", "geography"]],
      [londonId]: ["Rides that started in London (a view over rides).", ["rides", "london"]],
    };
    for (const [id, [d, tags]] of Object.entries(desc)) {
      await api.patch(`/api/datasets/${enc(id)}`, { data: { description: d } });
      await api.put(`/api/datasets/${enc(id)}/tags`, { data: { tags } });
    }
    // Views feed Recently viewed and Most popular.
    for (const id of [ridesId, ridesId, ridesId, citiesId, citiesId, londonId]) await api.get(`/api/datasets/${enc(id)}`);
  });

  test("catalog", async ({ page }) => {
    await open(page, "/");
    await expect(page.getByRole("list", { name: "Most popular data sets" })).toBeVisible();
    await shot(page, "catalog-overview");
    await open(page, "/?view=all");
    await page.locator("article.card", { has: page.locator("h3", { hasText: /^rides$/ }) }).first().click();
    await expect(page.getByRole("region", { name: "Quick look" })).toBeVisible();
    await page.waitForTimeout(500);
    await shot(page, "catalog-quick-look");
    await page.getByRole("combobox", { name: "Search" }).fill("ride");
    await expect(page.getByRole("listbox", { name: "Search suggestions" })).toContainText("Data sets");
    await page.waitForTimeout(300);
    await shot(page, "catalog-search");
  });

  test("add data", async ({ page }) => {
    await open(page, "/?view=all");
    await page.getByRole("button", { name: "Data set", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Add data" });
    await dialog.getByLabel("Filter data sets").fill("wayfinder_e2e");
    await dialog.getByRole("list", { name: "BigQuery data sets" }).getByRole("button", { name: /^wayfinder_e2e\b/ }).click();
    await expect(dialog.getByRole("list", { name: "Tables and views" })).toBeVisible();
    await shot(page, "add-data-bigquery");
    await dialog.getByRole("tab", { name: "File upload" }).click();
    await dialog.getByLabel("File to upload").setInputFiles({ name: "sales.csv", mimeType: "text/csv", buffer: Buffer.from(CSV) });
    await dialog.getByRole("button", { name: "Next" }).click();
    await expect(dialog.getByLabel("Name of column 1")).toHaveValue("region");
    await shot(page, "add-data-upload");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await page.getByRole("button", { name: "Select", exact: true }).click();
    await page.getByRole("checkbox", { name: "Select london rides" }).check().catch(() => undefined);
    await shot(page, "catalog-select");
  });

  test("explore", async ({ page }) => {
    await open(page, `/datasets/${enc(ridesId)}/explore`);
    await expect(page.locator(".tile").first()).toBeVisible();
    await tile(page, "city").locator(".bar-row", { hasText: "London" }).click();
    await expect(page.locator(".refine-chip")).toContainText("London");
    await settled(page);
    await shot(page, "explore");
    await tile(page, "price").locator(".tile-title").click();
    await expect(page.locator(".detail")).toBeVisible();
    await settled(page);
    await shot(page, "explore-detail");
    await open(page, `/datasets/${enc(ridesId)}/explore`);
    await tile(page, "city").getByTitle("Add to scratchpad").click();
    await settled(page);
    await tile(page, "price").getByTitle("Add to scratchpad").click();
    await expect(page.locator(".scratchpad")).toContainText("price");
    await expect(page.locator(".scratchpad svg").first()).toBeVisible();
    await settled(page);
    await page.evaluate(() => window.scrollTo(0, 0));
    await shot(page, "explore-scratchpad");
  });

  test("transform", async ({ page }) => {
    await open(page, `/datasets/${enc(ridesId)}/transform`);
    await expect(page.getByRole("button", { name: "Add attribute" })).toBeVisible();
    await page.waitForLoadState("networkidle");
    const item = (label: string) => page.getByRole("menu").getByRole("button", { name: new RegExp(`^${label}\\s*›?$`) });
    await page.getByRole("button", { name: "Transform rider_note", exact: true }).click();
    await item("Upper, lower or title case").click();
    await item("UPPER CASE").click();
    await settled(page);
    await page.evaluate(() => document.querySelectorAll("*").forEach((el) => { if (el.scrollLeft) el.scrollLeft = 0; }));
    await page.waitForLoadState("networkidle");
    await shot(page, "transform");
    await page.getByRole("button", { name: "Add attribute" }).click();
    await page.waitForTimeout(400);
    await shot(page, "transform-editor");
  });

  test("discover", async ({ page }) => {
    await open(page, "/?tab=projects");
    await page.getByRole("button", { name: "Project", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "New project" });
    await dialog.getByLabel("First data set").selectOption(ridesId);
    await dialog.getByLabel("Name").fill("UK taxi rides");
    await dialog.getByRole("button", { name: "Create project" }).click();
    await expect(page).toHaveURL(/\/projects\/\d+/);
    await addComponent(page, "Chart", async (d) => {
      await d.getByLabel("Title").fill("Rides by city");
      await d.getByRole("combobox", { name: "Attribute 1" }).selectOption("city");
    });
    await addComponent(page, "Pivot table", async (d) => {
      await d.getByLabel("Title").fill("City by car");
      await d.locator("label", { hasText: /^Rows/ }).locator("select").selectOption("city");
      await d.locator("label", { hasText: /^Columns/ }).locator("select").selectOption("car");
    });
    await addComponent(page, "Tag cloud", async (d) => {
      await d.getByLabel("Title").fill("Rider notes");
      await d.locator("label", { hasText: /^Attribute/ }).locator("select").selectOption("rider_note");
    });
    await page.getByRole("button", { name: "Remove Records" }).click();
    await expect(frame(page, "Records")).toHaveCount(0);
    await page.locator(".layout-pick select").selectOption("2");
    await page.waitForLoadState("networkidle");
    // Put the pivot table beside the chart: drop it on the chart's right edge.
    const box = (await frame(page, "Rides by city").boundingBox())!;
    await frame(page, "City by car").locator(".frame-head").first()
      .dragTo(frame(page, "Rides by city"), { targetPosition: { x: box.width * 0.9, y: box.height / 2 } });
    await expect(page.locator(".page-row").nth(1).locator(".frame")).toHaveCount(2);
    await page.waitForLoadState("networkidle");
    await expect(frame(page, "Rides by city").locator("svg").first()).toBeVisible();
    await page.waitForTimeout(500);
    await shot(page, "discover");
    await frame(page, "Rides by city").locator(".pickable").first().click();
    await expect(page.locator(".refine-chip")).toHaveCount(1);
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(500);
    await shot(page, "discover-refined");
  });

  test("admin and sign-in", async ({ page }) => {
    await open(page, "/admin");
    await page.waitForTimeout(300);
    await shot(page, "admin");
    await page.route("**/api/me", (r) => r.fulfill({ json: { auth: "google", user: null, llm: false } }));
    await open(page, "/");
    await shot(page, "sign-in");
  });
});
