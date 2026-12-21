import type { Page } from "@playwright/test";
import { isBigQuery, ridesId, seed } from "../env";
import { enc, expect, open, test } from "../fixtures";

// Forecasts, anomalies over time and key drivers use BigQuery AI functions, so local mode offers
// only Outliers by group.
const url = `/datasets/${enc(ridesId)}/analyze?tab=insights`;
const tool = (page: Page, name: string) => page.getByRole("tablist", { name: "Kind of insight" }).getByRole("tab", { name: new RegExp(`^${name}`) });
const result = (page: Page) => page.getByRole("region", { name: "Result" });

/** Change one word of the sentence. */
async function say(page: Page, pill: string, choice: string | RegExp) {
  await page.getByTitle(pill, { exact: true }).click();
  const list = page.getByRole("dialog", { name: pill });
  await list.getByRole("menuitem", { name: choice }).or(list.getByRole("button", { name: choice })).first().click();
}

test.describe("Insights", () => {
  test("INS-01 Outliers by group finds the groups far from the others", async ({ page }) => {
    await open(page, url);
    await tool(page, "Outliers by group").click();
    await say(page, "Group by", /^city$/);
    await say(page, "Sensitivity", "High");
    await page.getByRole("button", { name: "Run", exact: true }).click();
    // Rides per city: London 480, Manchester 300, Leeds 180, Bristol 120, Edinburgh 120; median 180.
    await expect(result(page).getByRole("heading", { name: "1 of 5 city values is an outlier" })).toBeVisible({ timeout: 120_000 });
    await expect(result(page)).toContainText("the median is 180");
    const first = result(page).getByRole("table").locator("tbody tr").first();
    await expect(first).toContainText("London");
    await expect(first).toContainText("High");
  });

  test("INS-02 in local mode the BigQuery insights are off and say why", async ({ page }) => {
    test.skip(isBigQuery, "Local mode only");
    await open(page, url);
    for (const name of ["Forecast", "Anomalies over time", "Key drivers"]) {
      await expect(tool(page, name)).toBeDisabled();
      await expect(tool(page, name)).toContainText("Needs BigQuery");
    }
  });

  test("INS-03 Forecast shows the history and the forecast with an interval", async ({ page }) => {
    test.skip(!isBigQuery, "BigQuery only");
    await open(page, url);
    await say(page, "Date column", /^ride_date$/);
    await say(page, "Periods ahead", "3 months");
    await page.getByRole("button", { name: "Run", exact: true }).click();
    await expect(result(page).getByRole("img", { name: /Number of rows by month, with a forecast/ })).toBeVisible({ timeout: 120_000 });
    await expect(result(page)).toContainText("Prediction interval");
    await expect(result(page).getByRole("table", { name: "Forecast values" }).locator("tbody tr")).toHaveCount(3);
  });

  test("INS-04 Anomalies over time checks the latest periods", async ({ page }) => {
    test.skip(!isBigQuery, "BigQuery only");
    await open(page, url);
    await tool(page, "Anomalies over time").click();
    await say(page, "Period", "Week");
    await page.getByRole("button", { name: "Run", exact: true }).click();
    await expect(result(page).getByRole("heading", { name: /of the last \d+ weeks|in the last \d+ weeks/ })).toBeVisible({ timeout: 120_000 });
  });

  test("INS-05 Key drivers explains how filtered rows differ from the rest", async ({ page }) => {
    test.skip(!isBigQuery, "BigQuery only");
    const r = [{ attribute: "car", op: "in", values: ["Exec"] }];
    await open(page, `${url}&r=${enc(JSON.stringify(r))}`);
    await tool(page, "Key drivers").click();
    await page.getByRole("button", { name: "Run", exact: true }).click();
    // The Exec rides against the other cars.
    await expect(result(page)).toContainText(`${seed.cars.Exec}number of rows in the filtered rows`, { timeout: 120_000 });
    await expect(result(page).getByRole("table", { name: "Key drivers" }).locator("tbody tr").first()).toBeVisible();
  });
});
