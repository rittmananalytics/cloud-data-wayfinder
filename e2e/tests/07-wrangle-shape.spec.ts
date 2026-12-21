import type { APIRequestContext, Page } from "@playwright/test";
import { citiesId, isBigQuery, ridesId, seed } from "../env";
import { changeColumn, enc, expect, open, result, steps, test, tool } from "../fixtures";

// Steps that change the shape of the data, and suggested steps. These run on
// the rides table and leave it with no steps.
const url = `/datasets/${enc(ridesId)}/wrangle`;
const base = `/api/datasets/${enc(ridesId)}/transform`;
const heads = (page: Page) => page.locator(".data-grid thead .col-name").allInnerTexts();
const heading = (page: Page, name: string | RegExp) => page.locator(".data-grid thead .col-name", { hasText: name });
const form = (page: Page, name: string) => page.getByRole("region", { name });
const n = (v: number) => v.toLocaleString("en-GB");
const clear = (api: APIRequestContext) => api.put(base, { data: { steps: [] } });
const undo = (page: Page) => page.getByRole("button", { name: "Undo", exact: true }).click();

test.describe.serial("Wrangle: shape and suggestions", () => {
  test.beforeEach(async ({ api }) => { await clear(api); });
  test.afterAll(async ({ api }) => { await clear(api); });

  test("SHP-01 Remove duplicates keeps one row for each key and says how many went", async ({ page }) => {
    await open(page, url);
    await expect(result(page)).toContainText(`${n(seed.rides)} rows`);
    await tool(page, "Remove duplicates").click();
    const f = form(page, "Remove duplicates");
    const keys = f.getByRole("group", { name: "Compare columns" });
    await keys.getByLabel("city", { exact: true }).check();
    await keys.getByLabel("car", { exact: true }).check();
    await f.getByLabel("Keep").selectOption("last");
    await f.getByLabel("Ordered by").selectOption("ride_date");
    await f.getByRole("button", { name: "Preview" }).click();
    await expect(f.getByRole("status")).toContainText("1,180 duplicate rows removed");
    await f.getByRole("button", { name: "Add step" }).click();
    await expect(steps(page).first()).toContainText("Remove duplicates on city, car, keep last by ride_date");
    await expect(result(page)).toContainText("20 rows");
    await undo(page);
    await expect(result(page)).toContainText(`${n(seed.rides)} rows`);
  });

  test("SHP-02 Group makes one row for each group, with the measures", async ({ page }) => {
    await open(page, url);
    await tool(page, "Group").click();
    const f = form(page, "Group and summarise");
    await f.getByRole("group", { name: "Group by" }).getByLabel("city", { exact: true }).check();
    await f.getByRole("button", { name: "Add measure" }).click();
    await f.getByLabel("Measure 2", { exact: true }).selectOption("avg");
    await f.getByLabel("Measure 2 column").selectOption("price");
    await f.getByRole("button", { name: "Add step" }).click();
    await expect(result(page)).toHaveText(`Result: ${Object.keys(seed.ridesByCity).length} rows, 3 columns`);
    await expect.poll(() => heads(page)).toEqual(["city", "records", "avg_price"]);
  });

  test("SHP-03 Split into rows makes a row for each part", async ({ page }) => {
    await open(page, url);
    const note = await changeColumn(page, "rider_note");
    await note.getByRole("menuitem", { name: "Split into rows" }).click();
    const f = form(page, "Split into rows");
    await f.getByLabel("Split at").fill(" ");
    await f.getByLabel(/Add rider_note_position/).check();
    await f.getByRole("button", { name: "Add step" }).click();
    // 200 notes each of 5, 5, 6 and 4 words, and 400 empty notes kept once.
    await expect(result(page)).toContainText("4,400 rows");
    await expect.poll(() => heads(page)).toContain("rider_note_position");
  });

  test("SHP-04 Check rows keeps the rows that pass and counts the others", async ({ page }) => {
    await open(page, url);
    await tool(page, "Check rows").click();
    const f = form(page, "Check rows");
    await f.getByLabel("Name of the check").fill("Price over 20");
    await f.getByLabel("Condition").fill("price > 20");
    await f.getByRole("button", { name: "Preview" }).click();
    await expect(f.getByRole("status")).toContainText("366 rows fail the check");
    await f.getByRole("button", { name: "Add step" }).click();
    await expect(steps(page).first()).toContainText("Check: Price over 20");
    await expect(result(page)).toContainText(`${n(seed.rides - 366)} rows`);
  });

  test("SHP-05 JSON text gets a suggestion to flatten it into a column for each field", async ({ page, api }) => {
    await api.put(base, { data: { steps: [{ kind: "custom", new_attribute: "trip_json", params: {
      expression: "TO_JSON_STRING(STRUCT(price AS fare, STRUCT(city AS name) AS place))", type: "STRING" } }] } });
    await open(page, url);
    await page.getByRole("button", { name: "Open: Flatten trip_json" }).click();
    const f = form(page, "Flatten");
    await expect(f.getByRole("heading", { name: "Flatten trip_json" })).toBeVisible();
    await expect(f.getByLabel("Name for fare")).toHaveValue("trip_json_fare");
    await expect(f.getByLabel("Type for fare")).toHaveValue("FLOAT64");
    await expect(f.getByLabel("Name for place.name")).toHaveValue("trip_json_place_name");
    await f.getByRole("button", { name: "Add step" }).click();
    await expect(steps(page)).toHaveCount(2);
    await expect.poll(() => heads(page)).toEqual(expect.arrayContaining(["trip_json_fare", "trip_json_place_name"]));
    expect(await heads(page)).not.toContain("trip_json");
  });

  test("SHP-06 a text column that holds numbers gets a type suggestion", async ({ page, api }) => {
    // CSV files often load every column as text. A text copy of price stands in for one,
    // because BigQuery and DuckDB detect CSV types differently.
    await api.put(base, { data: { steps: [
      { kind: "custom", new_attribute: "price_text", params: { expression: "CAST(price AS STRING)", type: "STRING" } },
    ] } });
    await open(page, url);
    const apply = page.getByRole("button", { name: "Apply: Change price_text to a number" });
    await apply.click();
    await expect(steps(page)).toHaveCount(2);
    await expect(apply).toHaveCount(0);
    const c = await changeColumn(page, "price_text");
    await expect(c.getByRole("menuitem", { name: /^Change type ?Number/ })).toBeVisible();
  });

  test("SHP-07 Predict fills empty cells with BigQuery AI.PREDICT", async ({ page }) => {
    await open(page, url);
    if (!isBigQuery) {
      // Local mode has no AI.PREDICT, so the tool is not shown.
      await expect(tool(page, "Check rows")).toBeVisible();
      await expect(tool(page, "Predict")).toHaveCount(0);
      return;
    }
    test.setTimeout(300_000);
    await tool(page, "Predict").click();
    const f = form(page, "Predict empty cells");
    await f.getByLabel("Column to predict").selectOption("stars");
    const from = f.getByRole("group", { name: "Predict from" });
    for (const name of ["trip_id", "rider_note", "city", "rider_country"]) await from.getByLabel(name, { exact: true }).uncheck();
    await f.getByRole("button", { name: "Add step" }).click();
    await expect(steps(page).first()).toContainText("Predict empty stars", { timeout: 240_000 });
    const stars = await changeColumn(page, "stars");
    await expect(stars).toContainText("100% filled", { timeout: 240_000 });
  });

  test("SHP-08 Extract text finds a described value with BigQuery AI.GENERATE", async ({ page }) => {
    await open(page, url);
    if (!isBigQuery) {
      // Local mode has no AI.GENERATE, so the tool is not shown.
      await expect(tool(page, "Check rows")).toBeVisible();
      await expect(tool(page, "Extract text")).toHaveCount(0);
      return;
    }
    test.setTimeout(300_000);
    await tool(page, "Extract text").click();
    const f = form(page, "Extract from text");
    await f.getByLabel("What to extract").fill("the word that describes the driver");
    await f.getByLabel("Text to extract from").selectOption("rider_note");
    await f.getByLabel("Add a new column").check();
    await f.getByLabel("New column name").fill("driver_word");
    await f.getByRole("button", { name: "Add step" }).click();
    await expect(steps(page).first()).toContainText("Extract the word that describes the driver from rider_note as driver_word", { timeout: 240_000 });
    await expect(heading(page, "driver_word")).toBeVisible({ timeout: 240_000 });
  });

  test("SHP-09 Join adds columns from another data set, matched on a key", async ({ page }) => {
    await open(page, url);
    await tool(page, "Join").click();
    const f = form(page, "Join data sets");
    await f.getByLabel("Data set to join").selectOption(citiesId);
    // The name that both have is the first key.
    await expect(f.getByLabel("Key 1 in this data set")).toHaveValue("city");
    await expect(f.getByLabel("Key 1 in the other data set")).toHaveValue("city");
    await f.getByRole("group", { name: "Columns to add" }).getByLabel("population", { exact: true }).uncheck();
    await f.getByRole("button", { name: "Preview" }).click();
    await expect(f.getByRole("status")).toContainText(`${n(seed.rides)} rows became ${n(seed.rides)} rows`);
    await f.getByRole("button", { name: "Add step" }).click();
    await expect(steps(page).first()).toContainText("Join cities on city");
    await expect(heading(page, "nation")).toBeVisible();
    await expect(heading(page, /^population/)).toHaveCount(0);
  });

  test("SHP-10 Enrich text adds key terms, and the other methods need BigQuery", async ({ page, api }) => {
    await open(page, url);
    await tool(page, "Enrich text").click();
    const f = form(page, "Enrich text");
    await f.getByLabel("Text to enrich").selectOption("rider_note");
    const methods = f.getByRole("radiogroup", { name: "Find" });
    if (isBigQuery) await expect(methods.getByLabel(/^Sentiment/)).toBeEnabled();
    else await expect(methods.getByLabel(/^Sentiment/)).toBeDisabled();
    await methods.getByLabel(/^Key terms/).check();
    await f.getByLabel("Terms per row").fill("3");
    await expect(f).toContainText("Adds rider_note_key_terms.");
    await f.getByRole("button", { name: "Add step" }).click();
    await expect(steps(page).first()).toContainText("Enrich rider_note: key terms");
    await expect(heading(page, "rider_note_key_terms")).toBeVisible();
    const res = await api.post(`${base}/preview`, {
      data: { steps: [{ kind: "enrich", params: { method: "keywords", source: "rider_note", top: 3 } }], refinements: [] },
    }).then((r) => r.json());
    const row = res.rows.find((r: { rider_note: string }) => r.rider_note === "Car was clean and comfortable");
    expect(row.rider_note_key_terms[0]).toBe("comfortable");
  });
});
