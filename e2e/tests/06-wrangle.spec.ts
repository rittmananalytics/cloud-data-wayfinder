import type { Page } from "@playwright/test";
import { isBigQuery, londonId, project } from "../env";
import { changeColumn, enc, expect, menu, open, result, stepForm, steps, test, tool, trail, waitReady } from "../fixtures";

// These steps work on the London view (480 rows), so the rides table stays
// unchanged for the dashboard tests.
const url = `/datasets/${enc(londonId)}/wrangle`;
const heads = (page: Page) => page.locator(".data-grid thead .col-name");
const cells = async (page: Page, name: string) => {
  const i = (await heads(page).allInnerTexts()).indexOf(name);
  return i < 0 ? [] : page.locator(`.data-grid tbody tr td:nth-child(${i + 1})`).allInnerTexts();
};
const values = async (page: Page, name: string) => new Set(await cells(page, name));
const labels = (page: Page) => steps(page).locator(".step-label");

test.describe.serial("Wrangle", () => {
  test("WRG-01 the grid shows the sample, and a heading opens a menu of steps for that column", async ({ page }) => {
    await open(page, url);
    await expect(result(page)).toHaveText("Result: 480 rows, 11 columns");
    await expect(heads(page)).toHaveCount(11);
    await expect.poll(() => values(page, "city")).toEqual(new Set(["London"]));
    const price = await changeColumn(page, "price");
    await expect(price.getByRole("menuitem", { name: "Round" })).toBeVisible();
    await expect(price.getByRole("menuitem", { name: "Change case" })).toHaveCount(0);
    // The menu drops down from its heading.
    const [head, drop] = await Promise.all([page.locator(".data-grid thead").getByRole("button", { name: "Change price" }), price].map((l) => l.boundingBox()));
    expect(Math.abs(drop!.x - head!.x)).toBeLessThan(2);
    expect(drop!.y).toBeGreaterThanOrEqual(head!.y + head!.height);
    const city = await changeColumn(page, "city");
    await expect(price).toHaveCount(0);
    await expect(city.getByRole("menuitem", { name: "Change case" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(city).toHaveCount(0);
  });

  test("WRG-02 a step changes the values, and Undo takes it away", async ({ page }) => {
    await open(page, url);
    const city = await changeColumn(page, "city");
    await city.getByRole("menuitem", { name: "Change case" }).click();
    await city.getByRole("menuitem", { name: "UPPER CASE" }).click();
    await expect(labels(page)).toHaveText(["Upper case city"]);
    await expect.poll(() => values(page, "city")).toEqual(new Set(["LONDON"]));
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await expect(steps(page)).toHaveCount(0);
    await expect.poll(() => values(page, "city")).toEqual(new Set(["London"]));
  });

  test("WRG-03 Add column previews a formula, then adds it", async ({ page }) => {
    await open(page, url);
    await tool(page, "Add column").click();
    const form = page.getByRole("region", { name: "Formula" });
    await form.getByRole("textbox", { name: "Formula" }).fill("CASE WHEN price > 30 THEN 'High' ELSE 'Normal' END");
    await form.getByLabel("Column name").fill("price_band");
    await form.getByRole("button", { name: "Preview" }).click();
    await expect(page.locator(".data-grid thead th.preview")).toContainText("price_band");
    await expect(steps(page)).toHaveText([/New step/]);
    await form.getByRole("button", { name: "Add step" }).click();
    await expect(labels(page)).toHaveText(["Add price_band"]);
    await expect.poll(() => values(page, "price_band")).toEqual(new Set(["High", "Normal"]));
  });

  test("WRG-04 a formula that fails shows the reason and adds no step", async ({ page, consoleErrors }) => {
    await open(page, url);
    await tool(page, "Add column").click();
    const form = page.getByRole("region", { name: "Formula" });
    await form.getByRole("textbox", { name: "Formula" }).fill("NO_SUCH_FUNCTION(price)");
    await form.getByLabel("Column name").fill("broken");
    await form.getByRole("button", { name: "Preview" }).click();
    await expect(form.getByRole("status")).toContainText(/NO_SUCH_FUNCTION/i);
    await form.getByRole("button", { name: "Cancel" }).click();
    await expect(steps(page)).toHaveCount(1);
    consoleErrors.length = 0;
  });

  test("WRG-05 Find and replace changes text, and a step can be changed later", async ({ page, api }) => {
    await open(page, url);
    await (await changeColumn(page, "rider_note")).getByRole("menuitem", { name: "Find and replace" }).click();
    const note = stepForm(page, "Find and replace: rider_note");
    await note.getByLabel("Find", { exact: true }).fill("Driver");
    await note.getByLabel("Replace with").fill("Pilot");
    await note.getByRole("button", { name: "Add step" }).click();
    await expect(labels(page).nth(1)).toHaveText("Replace 'Driver' in rider_note");
    // Open the step again and change it.
    await labels(page).nth(1).click();
    await expect(note.getByLabel("Replace with")).toHaveValue("Pilot");
    await note.getByLabel("Replace with").fill("Chauffeur");
    await note.getByRole("button", { name: "Update step" }).click();
    await expect(steps(page)).toHaveCount(2);
    await expect(note.getByRole("button", { name: "Update step" })).toHaveCount(0);
    // The grid shows only the first rows, so check every value through the API.
    const base = `/api/datasets/${enc(londonId)}/transform`;
    const script = await (await api.get(base)).json();
    const res = await api.post(`${base}/values`, { data: { steps: script.steps, attribute: "rider_note" } });
    expect(res.ok()).toBeTruthy();
    const found = new Map<string, number>((await res.json()).map((v: { value: string; count: number }) => [v.value, v.count]));
    expect(found.get("Chauffeur was friendly and quick")).toBe(80);
    expect(found.has("Driver was friendly and quick")).toBe(false);
  });

  test("WRG-06 a value in the grid filters the rows, and Remove these rows deletes them", async ({ page }) => {
    await open(page, url);
    await page.locator(".data-grid tbody td", { hasText: /^Ireland$/ }).first().click();
    await expect(trail(page)).toContainText("Ireland");
    await expect(trail(page)).toContainText("48");
    await page.getByRole("button", { name: "Remove these rows" }).click();
    await expect(steps(page)).toHaveCount(3);
    await expect(trail(page)).not.toContainText("Ireland");
    await expect(result(page)).toContainText("432 rows");
    await expect(steps(page).nth(2)).toContainText("48 rows removed");
  });

  test("WRG-07 steps can be moved and deleted, and their SQL shown", async ({ page }) => {
    await open(page, url);
    const button = async (i: number, name: string) => {
      await steps(page).nth(i).hover();
      await steps(page).nth(i).getByRole("button", { name }).click();
    };
    const first = await labels(page).nth(0).innerText();
    await button(0, "Move down");
    await expect(labels(page).nth(1)).toHaveText(first);
    await button(1, "Move up");
    await expect(labels(page).nth(0)).toHaveText(first);
    await page.getByRole("button", { name: "Show SQL" }).click();
    await expect(page.getByLabel("SQL for these steps")).toContainText("price_band");
    await button(1, "Delete step");
    await expect(steps(page)).toHaveCount(2);
  });

  test("WRG-08 the columns can be shown as a list", async ({ page }) => {
    await open(page, url);
    await menu(page, "Grid options", "Show a list of columns");
    await expect(page.locator(".wrangle-main table tbody tr")).toHaveCount(12);
    await page.locator(".wrangle-main table").getByRole("button", { name: "Change city", exact: true }).click();
    await expect(page.getByRole("menu", { name: "Change city" }).getByRole("menuitem", { name: "Change case" })).toBeVisible();
    await page.keyboard.press("Escape");
    await menu(page, "Grid options", "Show the rows");
    await expect(heads(page)).toHaveCount(12);
  });

  test("WRG-09 Use in Analyze only shows the steps in Analyze without a new table", async ({ page }) => {
    await open(page, url);
    await page.getByRole("button", { name: "Use in Analyze only" }).click();
    await expect(page.getByText("Analyze and dashboards now show this data set after 2 steps.")).toBeVisible();
    await page.getByRole("link", { name: "Open in Analyze" }).click();
    await expect(page).toHaveURL(/\/analyze$/);
    await expect(trail(page)).toContainText("432");
    await expect(page.getByText("price_band", { exact: true }).first()).toBeVisible();
  });

  test("WRG-10 Publish runs the steps on the full table and adds the result to the Library", async ({ page, api }) => {
    test.setTimeout(isBigQuery ? 600_000 : 60_000);
    const name = `e2e_london_${Date.now().toString(36)}`;
    await open(page, url);
    await page.getByRole("button", { name: "Publish data set" }).click();
    const form = page.getByRole("region", { name: "Publish data set" });
    await form.getByLabel("Name", { exact: true }).fill(name);
    await form.getByLabel("Description").fill("London rides without Ireland");
    await form.getByRole("button", { name: "Publish", exact: true }).click();
    await expect(form.locator("code")).toContainText(`definitions/wayfinder/${name}.sqlx`);
    await expect(form.locator(".run-state")).toContainText("Published.", { timeout: isBigQuery ? 540_000 : 30_000 });
    await form.getByRole("button", { name: "Show file" }).click();
    await expect(form.locator(".sql-box")).toContainText('type: "table"');
    const found = await api.get(`/api/datasets?q=${name}`).then((r) => r.json());
    const out = found.items.find((d: { name: string }) => d.name === name);
    expect(out, "the new data set is in the Library").toBeTruthy();
    expect(out.id.startsWith(`${project}.`)).toBe(true);
    const ds = await waitReady(api, out.id);
    expect(ds.num_rows).toBe(432);
    await form.getByRole("link", { name: `Open ${name}` }).click();
    await expect(trail(page)).toContainText("432");
    await expect(page.getByText("price_band", { exact: true }).first()).toBeVisible();
  });

  test("WRG-11 a published data set can be refreshed now or on a schedule", async ({ page }) => {
    test.setTimeout(isBigQuery ? 600_000 : 60_000);
    await open(page, url);
    await page.getByRole("button", { name: "Publish data set" }).click();
    const form = page.getByRole("region", { name: "Publish data set" });
    const box = page.getByRole("region", { name: "Refresh schedule" });
    await expect(box).toContainText("Not scheduled");
    await box.getByRole("button", { name: "Schedule refresh" }).click();
    await box.getByLabel("Repeat").selectOption("weekly");
    await box.getByLabel(/^Day/).selectOption("Wednesday");
    await box.getByLabel("Time", { exact: true }).fill("07:30");
    await box.getByRole("button", { name: "Save" }).click();
    await expect(box.locator(".schedule-summary")).toHaveText(/^Every Wednesday at 07:30 \(.+\)$/);
    await expect(box).toContainText("Next refresh:");
    await box.getByRole("button", { name: "Refresh now" }).click();
    await expect(form).toContainText("1 earlier run");
    await expect(form.locator(".run-state")).toContainText("Published.", { timeout: isBigQuery ? 540_000 : 30_000 });
    await box.getByRole("button", { name: "Change" }).click();
    await box.getByLabel("Repeat").selectOption("off");
    await box.getByRole("button", { name: "Save" }).click();
    await expect(box).toContainText("Not scheduled");
  });
});
