import { isBigQuery, ridesId, seed } from "../env";
import { enc, expect, open, test, waitReady } from "../fixtures";

// Forecast, anomalies and key drivers use BigQuery AI functions. In local mode the
// Analyze button is not offered.
const url = `/datasets/${enc(ridesId)}/explore`;

test.describe("Analyze", () => {
  test("ANL-01 Forecast shows the history and the forecast with an interval", async ({ page, api }) => {
    await waitReady(api, ridesId);
    await open(page, url);
    if (!isBigQuery) {
      await expect(page.getByRole("button", { name: "Analyze" })).toHaveCount(0);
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
});
