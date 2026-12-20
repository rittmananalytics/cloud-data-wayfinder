import { citiesId, location, seed, talksURI, workDataset } from "../env";
import { expect, open, test, waitReady } from "../fixtures";

const card = (page: import("@playwright/test").Page, name: string) =>
  page.locator("article.card", { has: page.locator("h3", { hasText: new RegExp(`^${name}$`) }) });

test.describe("Catalog", () => {
  test("CAT-01 lists registered data sets with description, records and attributes", async ({ page }) => {
    await open(page, "/?view=all");
    const rides = card(page, "rides");
    await expect(rides).toBeVisible();
    await expect(rides).toContainText("1,200 made-up taxi rides");
    await expect(rides).toContainText(`${seed.rides.toLocaleString("en-GB")} records`);
    await expect(rides).toContainText(`${seed.ridesAttributes} attributes`);
    await expect(card(page, "cities")).toContainText(`${seed.cities} records`);
  });

  test("CAT-02 the Source facet filters the cards to one source type", async ({ page }) => {
    await open(page, "/?view=all");
    await page.locator(".facet-value", { hasText: "BigQuery view" }).click();
    await expect(page.locator("article.card")).toHaveCount(1);
    await expect(card(page, "london rides")).toBeVisible();
    await page.getByRole("button", { name: "Clear all" }).click();
    await expect.poll(() => page.locator("article.card").count()).toBeGreaterThanOrEqual(3);
  });

  test("CAT-03 search finds data sets by attribute name", async ({ page }) => {
    await open(page, "/?view=all");
    await page.getByRole("combobox", { name: "Search" }).fill("rider_note");
    await page.getByRole("combobox", { name: "Search" }).press("Enter");
    await expect(card(page, "rides")).toBeVisible();
    await expect(card(page, "cities")).toHaveCount(0);
  });

  test("CAT-04 Preview shows the first 10 rows with every column", async ({ page }) => {
    await open(page, "/?view=all");
    await card(page, "rides").getByRole("button", { name: "Preview" }).click();
    const dialog = page.getByRole("dialog", { name: "Preview of rides" });
    await expect(dialog.locator("tbody tr")).toHaveCount(10);
    await expect(dialog.locator("thead th")).toHaveCount(seed.ridesAttributes);
    await expect(dialog.locator("thead")).toContainText("rider_country");
    await dialog.getByRole("button", { name: "Close" }).click();
    await expect(dialog).toHaveCount(0);
  });

  test("CAT-05 Quick look shows data set info, attribute profiles and related data sets", async ({ page }) => {
    await open(page, "/?view=all");
    await card(page, "rides").click();
    const ql = page.getByRole("region", { name: "Quick look" });
    await expect(ql).toContainText("rides");
    await expect(ql).toContainText(`(${seed.rides.toLocaleString("en-GB")} records)`);
    await expect(ql).toContainText(location);
    await expect(ql).toContainText("ready");
    await ql.getByRole("button", { name: /Attributes/ }).click();
    await expect(ql.locator("tbody tr")).toHaveCount(seed.ridesAttributes);
    await expect(ql.locator("tbody tr", { has: page.locator("td", { hasText: /^city$/ }) }).locator("td").nth(2)).toHaveText("5");
    await ql.getByRole("button", { name: /Related/ }).click();
    await expect(ql.locator(".related")).toContainText("cities");
    await ql.getByRole("button", { name: "Close quick look" }).click();
    await expect(ql).toHaveCount(0);
  });

  test("CAT-06 tags can be added, used as a facet and removed", async ({ page }) => {
    await open(page, "/?view=all");
    await card(page, "rides").click();
    const ql = page.getByRole("region", { name: "Quick look" });
    await ql.getByRole("textbox", { name: "Add tag" }).fill("e2e-tag");
    await ql.getByRole("textbox", { name: "Add tag" }).press("Enter");
    await expect(ql.locator(".chip", { hasText: "e2e-tag" })).toBeVisible();
    await page.reload();
    await page.locator(".facet-value", { hasText: "e2e-tag" }).click();
    await expect(page.locator("article.card")).toHaveCount(1);
    await card(page, "rides").click();
    await page.getByRole("button", { name: "Remove tag e2e-tag" }).click();
    await expect(page.locator(".quicklook .chip", { hasText: "e2e-tag" })).toHaveCount(0);
  });

  test("CAT-07 the records range filter and sort order work", async ({ page }) => {
    await open(page, "/?view=all");
    await page.getByRole("textbox", { name: "Number of records minimum" }).fill("1000");
    await page.locator(".facet", { hasText: "Number of records" }).getByRole("button", { name: "Apply" }).click();
    await expect(page.locator("article.card")).toHaveCount(1);
    await expect(card(page, "rides")).toBeVisible();
    await page.getByRole("button", { name: "Clear all" }).click();
    await page.locator("label.sort select").selectOption("rows");
    await expect(page.locator("article.card h3").first()).toHaveText("rides");
  });

  test("CAT-08 a data set can be removed and added again as a BigQuery table", async ({ page, api }) => {
    await open(page, "/?view=all");
    await card(page, "cities").click();
    await page.getByRole("region", { name: "Quick look" }).getByRole("button", { name: "Remove from catalog" }).click();
    await expect(card(page, "cities")).toHaveCount(0);

    await page.getByRole("button", { name: "Data set", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Add data" });
    await dialog.getByRole("tab", { name: "BigQuery table" }).click();
    await dialog.getByPlaceholder("project.dataset.table").fill(citiesId);
    await dialog.getByRole("button", { name: "Add" }).click();
    await expect(dialog).toHaveCount(0);
    await waitReady(api, citiesId);
    await page.reload();
    await expect(card(page, "cities")).toContainText(`${seed.cities} records`);
  });

  test("CAT-09 a CSV file on Cloud Storage is registered with its header names", async ({ page, api }) => {
    await open(page, "/?view=all");
    await page.getByRole("button", { name: "Data set", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Add data" });
    await dialog.getByRole("tab", { name: "Cloud Storage files" }).click();
    await dialog.getByLabel("Name").fill("Podcast talks");
    await dialog.getByLabel(/GCS URI/).fill(talksURI);
    await dialog.getByLabel("Format").selectOption("csv");
    await dialog.getByLabel("BigQuery location").fill(location);
    await dialog.getByRole("button", { name: "Add" }).click();
    await expect(dialog).toHaveCount(0);
    const id = `${workDataset}.ext_podcast_talks`;
    const ds = await waitReady(api, id);
    expect(ds.num_rows).toBe(seed.talks);
    await page.reload();
    await card(page, "Podcast talks").getByRole("button", { name: "Preview" }).click();
    const preview = page.getByRole("dialog", { name: "Preview of Podcast talks" });
    for (const col of seed.talksColumns) await expect(preview.locator("thead")).toContainText(col);
    await expect(preview.locator("tbody tr")).toHaveCount(seed.talks);
    // Quoted line breaks stay inside one value.
    await expect(preview.locator("tbody")).toContainText('it\'s "great" to be here');
  });

  test("CAT-10 a missing Cloud Storage file gives a readable error", async ({ page, consoleErrors }) => {
    await open(page, "/?view=all");
    await page.getByRole("button", { name: "Data set", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Add data" });
    await dialog.getByRole("tab", { name: "Cloud Storage files" }).click();
    await dialog.getByLabel("Name").fill("Missing file");
    await dialog.getByLabel(/GCS URI/).fill(talksURI.replace("talks.csv", "no-such-file.csv"));
    await dialog.getByLabel("BigQuery location").fill(location);
    await dialog.getByRole("button", { name: "Add" }).click();
    const error = dialog.locator(".error");
    await expect(error).toBeVisible();
    await expect(error).toContainText(/no-such-file\.csv|not found|Not found/i);
    await expect(error).not.toContainText("Internal Server Error");
    consoleErrors.length = 0;
  });

  test("CAT-11 the BigQuery dataset picker lists the seed dataset", async ({ page }) => {
    await open(page, "/?view=all");
    await page.getByRole("button", { name: "Data set", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Add data" });
    await expect(dialog.getByRole("list", { name: "BigQuery data sets" }).getByRole("button", { name: /^wayfinder_e2e\b/ })).toBeVisible();
  });
});
