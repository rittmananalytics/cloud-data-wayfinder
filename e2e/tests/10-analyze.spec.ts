import { isBigQuery, ridesId, seed } from "../env";
import { enc, expect, open, test, waitReady } from "../fixtures";

// Forecast, anomalies over time and key drivers use BigQuery AI functions, so local
// mode offers only Outliers by group.
const url = `/datasets/${enc(ridesId)}/explore`;

test.describe("Analyze", () => {
  test("ANL-01 Forecast shows the history and the forecast with an interval", async ({ page, api }) => {
    await waitReady(api, ridesId);
    await open(page, url);
    if (!isBigQuery) {
      await page.getByRole("button", { name: "Analyze" }).click();
      const panel = page.getByRole("region", { name: "Analyze" });
      await expect(panel.getByRole("tab", { name: "Forecast" })).toBeDisabled();
      await expect(panel.getByRole("tab", { name: "Outliers by group" })).toHaveAttribute("aria-selected", "true");
      return;
    }
    test.setTimeout(180_000);
    await page.getByRole("button", { name: "Analyze" }).click();
    const panel = page.getByRole("region", { name: "Analyze" });
    await panel.getByLabel("Date attribute").selectOption("ride_date");
    await panel.getByLabel("Periods ahead").fill("3");
    await panel.getByRole("button", { name: "Run" }).click();
    await expect(panel.getByRole("img", { name: /Records by month, with a forecast/ })).toBeVisible({ timeout: 120_000 });
    await expect(panel).toContainText("Prediction interval");
  });

  test("ANL-02 Anomalies checks the latest periods", async ({ page }) => {
    test.skip(!isBigQuery, "BigQuery only");
    test.setTimeout(180_000);
    await open(page, url);
    await page.getByRole("button", { name: "Analyze" }).click();
    const panel = page.getByRole("region", { name: "Analyze" });
    await panel.getByRole("tab", { name: "Anomalies" }).click();
    await panel.getByLabel("Grain").selectOption("week");
    await panel.getByRole("button", { name: "Run" }).click();
    await expect(panel.getByText(/of the last \d+ periods are anomalies|No anomalies in the last \d+ periods/))
      .toBeVisible({ timeout: 120_000 });
  });

  test("ANL-03 Key drivers explains how refined records differ from the rest", async ({ page }) => {
    test.skip(!isBigQuery, "BigQuery only");
    test.setTimeout(180_000);
    const r = [{ attribute: "car", op: "in", values: ["Exec"] }];
    await open(page, `${url}?r=${enc(JSON.stringify(r))}`);
    await page.getByRole("button", { name: "Analyze" }).click();
    const panel = page.getByRole("region", { name: "Analyze" });
    await panel.getByRole("tab", { name: "Key drivers" }).click();
    await panel.getByRole("button", { name: "Run" }).click();
    // Records: the Exec rides against the other cars.
    await expect(panel).toContainText(`Records: ${seed.cars.Exec} in the refined records`, { timeout: 120_000 });
    await expect(panel.locator(".drivers-table tbody tr").first()).toBeVisible();
  });

  test("ANL-04 Outliers by group finds the groups far from the others", async ({ page }) => {
    await open(page, url);
    await page.getByRole("button", { name: "Analyze" }).click();
    const panel = page.getByRole("region", { name: "Analyze" });
    await panel.getByRole("tab", { name: "Outliers by group" }).click();
    await panel.getByLabel("Group by").selectOption("city");
    await panel.getByLabel("Measure").selectOption("count:");
    await panel.getByLabel("Sensitivity").selectOption({ label: "High" });
    await panel.getByRole("button", { name: "Run" }).click();
    // Rides per city: London 480, Manchester 300, Leeds 180, Bristol 120, Edinburgh 120; median 180.
    await expect(panel).toContainText("1 of 5 city values are outliers.", { timeout: 120_000 });
    await expect(panel).toContainText("median 180");
    const first = panel.locator(".outliers-table tbody tr").first();
    await expect(first).toContainText("London");
    await expect(first).toContainText("High");
    await expect(first).toHaveClass(/outlier/);
  });
});
