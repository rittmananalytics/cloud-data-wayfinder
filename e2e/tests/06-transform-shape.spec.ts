import type { APIRequestContext, Page } from "@playwright/test";
import { citiesId, isBigQuery, ridesId, seed } from "../env";
import { enc, expect, open, test } from "../fixtures";

// Steps that change the shape of the data, and suggested steps. These run on
// the rides table after the Discover tests, and leave its script empty.
const url = `/datasets/${enc(ridesId)}/transform`;
const total = (page: Page) =>
  page.locator(".explore-counts strong").innerText().then((t) => Number(t.replace(/,/g, "")));
const heads = (page: Page) => page.locator(".data-grid thead .col-name").allInnerTexts();
const steps = (page: Page) => page.locator(".script-steps li");
const editor = (page: Page) => page.locator(".step-editor");
const clearScript = (api: APIRequestContext, id: string) =>
  api.put(`/api/datasets/${enc(id)}/transform`, { data: { steps: [] } });

test.describe.serial("Transform: shape and suggestions", () => {
  test.beforeAll(async ({ api }) => {
    await clearScript(api, ridesId);
  });
  test.afterAll(async ({ api }) => {
    await clearScript(api, ridesId);
  });

  test("SHP-01 Remove duplicates keeps one record per key and reports how many went", async ({ page }) => {
    await open(page, url);
    await expect.poll(() => total(page)).toBe(seed.rides);
    await page.getByRole("button", { name: "Remove duplicates" }).click();
    const ed = editor(page);
    const keys = ed.getByRole("group", { name: "Compare attributes" });
    await keys.getByLabel("city", { exact: true }).check();
    await keys.getByLabel("car", { exact: true }).check();
    await ed.getByLabel("Keep").selectOption("last");
    await ed.getByLabel("Ordered by").selectOption("ride_date");
    await ed.getByRole("button", { name: "Preview" }).click();
    await expect(ed.locator(".editor-status")).toContainText("1,180 records removed as duplicates");
    await ed.getByRole("button", { name: "Add to script" }).click();
    await expect(steps(page)).toHaveCount(1);
    await expect(steps(page).first()).toContainText("Remove duplicates on city, car, keep last by ride_date");
    await expect.poll(() => total(page)).toBe(20);
    await page.getByRole("button", { name: "Undo" }).click();
    await expect.poll(() => total(page)).toBe(seed.rides);
  });

  test("SHP-02 Aggregate makes one record per group with the measures", async ({ page }) => {
    await open(page, url);
    await page.getByRole("button", { name: "Aggregate" }).click();
    const ed = editor(page);
    await ed.getByRole("group", { name: "Group by" }).getByLabel("city", { exact: true }).check();
    await ed.getByRole("button", { name: "Add measure" }).click();
    await ed.getByLabel("Measure 2", { exact: true }).selectOption("avg");
    await ed.getByLabel("Measure 2 attribute").selectOption("price");
    await ed.getByRole("button", { name: "Add to script" }).click();
    await expect.poll(() => total(page)).toBe(Object.keys(seed.ridesByCity).length);
    await expect.poll(() => heads(page)).toEqual(["city", "records", "avg_price"]);
    await page.getByRole("button", { name: "Undo" }).click();
    await expect.poll(() => total(page)).toBe(seed.rides);
  });

  test("SHP-03 Split into records makes a record for each part", async ({ page }) => {
    await open(page, url);
    await page.getByRole("button", { name: "Transform rider_note", exact: true }).click();
    await page.getByRole("menu").getByRole("button", { name: /^Split into records…/ }).click();
    const ed = editor(page);
    await ed.getByLabel("Delimiter").fill(" ");
    await ed.getByLabel(/Add rider_note_position/).check();
    await ed.getByRole("button", { name: "Add to script" }).click();
    // 200 notes each of 5, 5, 6 and 4 words, and 400 empty notes kept once.
    await expect.poll(() => total(page)).toBe(4400);
    await expect.poll(() => heads(page)).toContain("rider_note_position");
    await page.getByRole("button", { name: "Undo" }).click();
    await expect.poll(() => total(page)).toBe(seed.rides);
  });

  test("SHP-04 a validation rule keeps passing records and counts the failures", async ({ page }) => {
    await open(page, url);
    await page.getByRole("button", { name: "Validation rule" }).click();
    const ed = editor(page);
    await ed.getByLabel("Rule name").fill("Price over 20");
    await ed.getByLabel("Condition").fill("price > 20");
    await ed.getByRole("button", { name: "Preview" }).click();
    await expect(ed.locator(".editor-status")).toContainText("366 records fail the rule");
    await ed.getByRole("button", { name: "Add to script" }).click();
    await expect(steps(page).first()).toContainText("Validate: Price over 20");
    await expect.poll(() => total(page)).toBe(seed.rides - 366);
    await page.getByRole("button", { name: "Undo" }).click();
  });

  test("SHP-05 JSON text is suggested for flattening and becomes one attribute per field", async ({ page }) => {
    await open(page, url);
    await page.getByRole("button", { name: "Add attribute" }).click();
    const custom = editor(page);
    await custom.getByRole("textbox", { name: "Expression" }).fill("TO_JSON_STRING(STRUCT(price AS fare, STRUCT(city AS name) AS place))");
    await custom.getByPlaceholder("weather").fill("trip_json");
    await custom.getByRole("button", { name: "Add to script" }).click();
    await expect(steps(page)).toHaveCount(1);

    const suggestion = page.locator(".suggestion-card", { hasText: "Flatten trip_json" });
    await expect(suggestion).toBeVisible();
    await expect(page.locator(".suggestions")).toContainText("No AI is used");
    await suggestion.getByRole("button", { name: /^Open/ }).click();
    const ed = editor(page);
    await expect(ed.getByRole("heading", { name: "Flatten" })).toBeVisible();
    await expect(ed.getByLabel("Name for fare")).toHaveValue("trip_json_fare");
    await expect(ed.getByLabel("Type for fare")).toHaveValue("FLOAT64");
    await expect(ed.getByLabel("Name for place.name")).toHaveValue("trip_json_place_name");
    await ed.getByRole("button", { name: "Add to script" }).click();
    await expect(steps(page)).toHaveCount(2);
    await expect.poll(() => heads(page)).toEqual(expect.arrayContaining(["trip_json_fare", "trip_json_place_name"]));
    expect(await heads(page)).not.toContain("trip_json");
    const london = page.locator(".data-grid tbody td", { hasText: /^London$/ });
    await expect(london.first()).toBeVisible();
  });

  test("SHP-06 a text attribute that holds numbers gets a type suggestion", async ({ page, api }) => {
    // CSV files often load every column as text. A text copy of price stands in for one,
    // because BigQuery and DuckDB detect CSV types differently.
    await api.put(`/api/datasets/${enc(ridesId)}/transform`, { data: { steps: [
      { kind: "custom", new_attribute: "price_text", params: { expression: "CAST(price AS STRING)", type: "STRING" } },
    ] } });
    await open(page, url);
    const suggestion = page.locator(".suggestion-card", { hasText: "Change price_text to a number" });
    await expect(suggestion).toBeVisible();
    await suggestion.getByRole("button", { name: /^Apply/ }).click();
    await expect(steps(page)).toHaveCount(2);
    await expect(page.locator(".data-grid thead th", { hasText: "price_text" })).toContainText("#");
    await expect(page.locator(".suggestion-card", { hasText: "Change price_text to a number" })).toHaveCount(0);
    await clearScript(api, ridesId);
  });

  test("SHP-07 Predict fills missing values with BigQuery AI.PREDICT", async ({ page, api }) => {
    await open(page, url);
    if (!isBigQuery) {
      // Local mode has no AI.PREDICT, so the option is not offered.
      await expect(page.getByRole("button", { name: "Predict", exact: true })).toHaveCount(0);
      return;
    }
    test.setTimeout(300_000);
    await clearScript(api, ridesId);
    await open(page, url);
    await page.getByRole("button", { name: "Predict", exact: true }).click();
    const ed = editor(page);
    await ed.getByLabel("Attribute to predict").selectOption("stars");
    const from = ed.getByRole("group", { name: "Predict from" });
    for (const name of ["trip_id", "rider_note", "city", "rider_country"]) await from.getByLabel(name, { exact: true }).uncheck();
    await ed.getByRole("button", { name: "Add to script" }).click();
    await expect(steps(page)).toHaveCount(1, { timeout: 240_000 });
    await expect(steps(page).first()).toContainText("Predict missing stars");
    // The attribute list shows how many values are missing after the script.
    await page.getByRole("button", { name: "Attribute list" }).click();
    const row = page.locator("tr", { has: page.locator("td.attr-name", { hasText: /^stars$/ }) });
    await expect(row.locator("td.num").first()).toHaveText("100%", { timeout: 240_000 });
  });

  test("SHP-08 Extract from text pulls a described value out of text with BigQuery AI.GENERATE", async ({ page, api }) => {
    await open(page, url);
    if (!isBigQuery) {
      // Local mode has no AI.GENERATE, so the option is not offered.
      await expect(page.getByRole("button", { name: "Extract from text", exact: true })).toHaveCount(0);
      return;
    }
    test.setTimeout(300_000);
    await clearScript(api, ridesId);
    await open(page, url);
    await page.getByRole("button", { name: "Extract from text", exact: true }).click();
    const ed = editor(page);
    await ed.getByLabel("What to extract").fill("the word that describes the driver");
    await ed.getByLabel("Text to extract from").selectOption("rider_note");
    await ed.getByLabel("Create a new attribute").check();
    await ed.getByLabel("New attribute name").fill("driver_word");
    await ed.getByRole("button", { name: "Add to script" }).click();
    await expect(steps(page)).toHaveCount(1, { timeout: 240_000 });
    await expect(steps(page).first()).toContainText("Extract the word that describes the driver from rider_note as driver_word");
    await expect(page.locator(".data-grid thead th", { hasText: "driver_word" })).toBeVisible({ timeout: 240_000 });
    await clearScript(api, ridesId);
  });

  test("SHP-09 Join adds attributes from another data set, matched on a key", async ({ page, api }) => {
    await clearScript(api, ridesId);
    await open(page, url);
    await page.getByRole("button", { name: "Join", exact: true }).click();
    const ed = editor(page);
    await ed.getByLabel("Data set to join").selectOption(citiesId);
    // The shared attribute name is the default key.
    await expect(ed.getByLabel("Key 1 in this data set")).toHaveValue("city");
    await expect(ed.getByLabel("Key 1 in the other data set")).toHaveValue("city");
    await ed.getByRole("group", { name: "Attributes to add" }).getByLabel("population", { exact: true }).uncheck();
    await ed.getByRole("button", { name: "Preview" }).click();
    await expect(ed).toContainText(`${seed.rides.toLocaleString()} records became ${seed.rides.toLocaleString()} records`);
    await ed.getByRole("button", { name: "Add to script" }).click();
    await expect(steps(page).first()).toContainText("Join cities on city");
    await expect(page.locator(".data-grid thead th", { hasText: "nation" })).toBeVisible();
    await expect(page.locator(".data-grid thead th", { hasText: /^population/ })).toHaveCount(0);
    await clearScript(api, ridesId);
  });

  test("SHP-10 Enrich text adds TF-IDF key terms, and model-based enrichments need BigQuery", async ({ page, api }) => {
    await clearScript(api, ridesId);
    await open(page, url);
    await page.getByRole("button", { name: "Enrich text" }).click();
    const ed = editor(page);
    await ed.getByLabel("Text to enrich").selectOption("rider_note");
    const methods = ed.getByRole("radiogroup", { name: "Find" });
    if (isBigQuery) await expect(methods.getByLabel(/^Sentiment/)).toBeEnabled();
    else await expect(methods.getByLabel(/^Sentiment/)).toBeDisabled();
    await methods.getByLabel(/^Key terms/).check();
    await ed.getByLabel("Terms per record").fill("3");
    await expect(ed).toContainText("Adds rider_note_key_terms.");
    await ed.getByRole("button", { name: "Add to script" }).click();
    await expect(steps(page).first()).toContainText("Enrich rider_note: key terms");
    await expect(page.locator(".data-grid thead th", { hasText: "rider_note_key_terms" })).toBeVisible();
    const res = await api.post(`/api/datasets/${enc(ridesId)}/transform/preview`, {
      data: { steps: [{ kind: "enrich", params: { method: "keywords", source: "rider_note", top: 3 } }], refinements: [] },
    }).then((r) => r.json());
    const row = res.rows.find((r: { rider_note: string }) => r.rider_note === "Car was clean and comfortable");
    expect(row.rider_note_key_terms[0]).toBe("comfortable");
    await clearScript(api, ridesId);
  });
});
