import type { Page } from "@playwright/test";
import { isBigQuery, londonId, project } from "../env";
import { enc, expect, open, test, waitReady } from "../fixtures";

// Transform works on the London view (480 records), so the rides table stays
// unchanged for the Discover tests.
const url = `/datasets/${enc(londonId)}/transform`;
const total = (page: Page) =>
  page.locator(".explore-counts strong").innerText().then((t) => Number(t.replace(/,/g, "")));
const columnCells = async (page: Page, name: string) => {
  const heads = await page.locator(".data-grid thead .col-name").allInnerTexts();
  const i = heads.indexOf(name);
  if (i < 0) return [];
  return page.locator(`.data-grid tbody tr td:nth-child(${i + 1})`).allInnerTexts();
};
const steps = (page: Page) => page.locator(".script-steps li");
/** Step buttons show on hover, as a user sees them. */
const stepButton = async (page: Page, i: number, name: string) => {
  await steps(page).nth(i).hover();
  return steps(page).nth(i).getByRole("button", { name });
};
const openMenu = async (page: Page, column: string) =>
  page.getByRole("button", { name: `Transform ${column}`, exact: true }).click();
const menuItem = (page: Page, label: string) =>
  page.getByRole("menu").getByRole("button", { name: new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*›?$`) });

test.describe.serial("Transform", () => {
  test("TRN-01 the grid shows the sample with each attribute's type", async ({ page }) => {
    await open(page, url);
    await expect.poll(() => total(page)).toBe(480);
    await expect(page.locator(".data-grid thead .col-name")).toHaveCount(11);
    await expect(page.locator(".data-grid tbody tr").first()).toBeVisible();
    expect(new Set(await columnCells(page, "city"))).toEqual(new Set(["London"]));
  });

  test("TRN-02 a quick transform changes values and Undo removes it", async ({ page }) => {
    await open(page, url);
    await openMenu(page, "city");
    await menuItem(page, "Upper, lower or title case").click();
    await menuItem(page, "UPPER CASE").click();
    await expect(steps(page)).toHaveCount(1);
    await expect.poll(async () => new Set(await columnCells(page, "city"))).toEqual(new Set(["LONDON"]));
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(steps(page)).toHaveCount(0);
    await expect.poll(async () => new Set(await columnCells(page, "city"))).toEqual(new Set(["London"]));
  });

  test("TRN-03 Add attribute previews and adds a SQL expression", async ({ page }) => {
    await open(page, url);
    await page.getByRole("button", { name: "Add attribute" }).click();
    const editor = page.locator(".step-editor");
    await editor.getByRole("textbox", { name: "Expression" }).fill("CASE WHEN price > 30 THEN 'High' ELSE 'Normal' END");
    await editor.getByPlaceholder("weather").fill("price_band");
    await editor.getByRole("button", { name: "Preview" }).click();
    await expect(page.locator(".data-grid thead th.preview")).toContainText("price_band");
    await editor.getByRole("button", { name: "Add to script" }).click();
    await expect(steps(page)).toHaveCount(1);
    await expect.poll(async () => new Set(await columnCells(page, "price_band"))).toEqual(new Set(["High", "Normal"]));
  });

  test("TRN-04 a bad SQL expression shows the warehouse error and adds no step", async ({ page, consoleErrors }) => {
    await open(page, url);
    await page.getByRole("button", { name: "Add attribute" }).click();
    const editor = page.locator(".step-editor");
    await editor.getByRole("textbox", { name: "Expression" }).fill("NO_SUCH_FUNCTION(price)");
    await editor.getByPlaceholder("weather").fill("broken");
    await editor.getByRole("button", { name: "Add to script" }).click();
    await expect(page.locator(".editor-status.error, .inline-error").first()).toContainText(/NO_SUCH_FUNCTION|no_such_function/i);
    await editor.getByRole("button", { name: "Cancel" }).click();
    await expect(steps(page)).toHaveCount(1);
    consoleErrors.length = 0;
  });

  test("TRN-05 the find and replace editor changes text values", async ({ page, api }) => {
    await open(page, url);
    await openMenu(page, "rider_note");
    await menuItem(page, "Find and replace…").click();
    const editor = page.locator(".step-editor");
    await editor.getByLabel("Find").fill("Driver");
    await editor.getByLabel("Replace with").fill("Chauffeur");
    await editor.getByRole("button", { name: "Add to script" }).click();
    await expect(steps(page)).toHaveCount(2);
    // The grid shows only the first 100 sample rows, and BigQuery may return
    // rows without a note first, so check every value through the API.
    const id = encodeURIComponent(londonId);
    const script = await (await api.get(`/api/datasets/${id}/transform`)).json();
    const res = await api.post(`/api/datasets/${id}/transform/values`, {
      data: { steps: script.steps, attribute: "rider_note" },
    });
    expect(res.ok()).toBeTruthy();
    const values = new Map<string, number>(
      (await res.json()).map((v: { value: string; count: number }) => [v.value, v.count]),
    );
    expect(values.get("Chauffeur was friendly and quick")).toBe(80);
    expect(values.has("Driver was friendly and quick")).toBe(false);
  });

  test("TRN-06 refining on a grid value then Delete records removes those records", async ({ page }) => {
    await open(page, url);
    await page.locator(".data-grid tbody td", { hasText: /^Ireland$/ }).first().click();
    await expect(page.locator(".refine-chip")).toContainText("Ireland");
    await page.getByRole("button", { name: "Delete records" }).click();
    await expect(steps(page)).toHaveCount(3);
    await expect(page.locator(".refine-chip")).toHaveCount(0);
    await expect.poll(() => total(page)).toBe(480 - 48);
    await expect(steps(page).nth(2)).toContainText("48 records removed");
  });

  test("TRN-07 steps can be reordered and deleted, and the SQL is shown", async ({ page }) => {
    await open(page, url);
    const first = await steps(page).nth(0).locator(".step-label").innerText();
    await (await stepButton(page, 0, "Move down")).click();
    await expect(steps(page).nth(1).locator(".step-label")).toHaveText(first);
    await (await stepButton(page, 1, "Move up")).click();
    await expect(steps(page).nth(0).locator(".step-label")).toHaveText(first);
    await page.getByRole("button", { name: "Show SQL" }).click();
    await expect(page.locator(".script-panel pre")).toContainText("price_band");
    // Delete the find and replace step.
    await (await stepButton(page, 1, "Delete step")).click();
    await expect(steps(page)).toHaveCount(2);
  });

  test("TRN-08 Commit to project applies the script to the sample used by Explore", async ({ page }) => {
    await open(page, url);
    await page.getByRole("button", { name: "Commit to project (sample)" }).click();
    await expect(page.locator(".step-tag", { hasText: "committed" })).toHaveCount(2);
    await open(page, `/datasets/${enc(londonId)}/explore`);
    await expect(page.locator(".tile-title", { hasText: /^price_band$/ })).toBeVisible();
    await expect(page.locator(".explore-counts")).toContainText("432 of 432");
  });

  test("TRN-09 Create data set runs the script on the full table and adds it to the Catalog", async ({ page, api }) => {
    test.setTimeout(isBigQuery ? 600_000 : 60_000);
    const name = `e2e_london_${Date.now().toString(36)}`;
    await open(page, url);
    await page.getByRole("button", { name: "Create data set…" }).click();
    await page.locator(".create-box").getByLabel("Table name").fill(name);
    await page.locator(".create-box").getByRole("button", { name: "Run in Dataform" }).click();
    await expect(page.locator(".dataform-box code")).toContainText(`definitions/wayfinder/${name}.sqlx`);
    await expect(page.locator(".run-state")).toContainText("Done.", { timeout: isBigQuery ? 540_000 : 30_000 });
    await page.getByRole("button", { name: "Show SQLX" }).click();
    await expect(page.locator(".sql-box")).toContainText('type: "table"');
    const outputs = await api.get(`/api/datasets?q=${name}`).then((r) => r.json());
    const out = outputs.items.find((d: { name: string }) => d.name === name);
    expect(out, "output table is in the Catalog").toBeTruthy();
    expect(out.id.startsWith(`${project}.`)).toBe(true);
    const ds = await waitReady(api, out.id);
    expect(ds.num_rows).toBe(432);
    await page.getByRole("link", { name: `Explore ${name}` }).click();
    await expect(page.locator(".explore-counts")).toContainText("432 of 432");
    await expect(page.locator(".tile-title", { hasText: /^price_band$/ })).toBeVisible();
  });

  test("TRN-10 A created data set can be refreshed now or on a schedule", async ({ page }) => {
    test.setTimeout(isBigQuery ? 600_000 : 60_000);
    await open(page, url);
    const box = page.getByLabel("Refresh schedule");
    await expect(box).toContainText("Not scheduled");
    await box.getByRole("button", { name: "Schedule refresh…" }).click();
    await box.getByLabel("Repeat").selectOption("weekly");
    await box.getByLabel("Day").selectOption("Wednesday");
    await box.getByLabel("Time").fill("07:30");
    await box.getByRole("button", { name: "Save" }).click();
    await expect(box.locator(".schedule-summary")).toHaveText(/^Every Wednesday at 07:30 \(.+\)$/);
    await expect(box).toContainText("Next refresh:");
    // Refresh now reruns the latest SQLX.
    await box.getByRole("button", { name: "Refresh now" }).click();
    await expect(page.locator(".dataform-box")).toContainText("earlier run");
    await expect(page.locator(".run-state")).toContainText("Done.", { timeout: isBigQuery ? 540_000 : 30_000 });
    // Turn the schedule off again.
    await box.getByRole("button", { name: "Change" }).click();
    await box.getByLabel("Repeat").selectOption("off");
    await box.getByRole("button", { name: "Save" }).click();
    await expect(box).toContainText("Not scheduled");
  });
});
