import { ridesId } from "../env";
import { enc, expect, open, test } from "../fixtures";

test.describe("Help", () => {
  test("HLP-01 the help button opens the user guide for the current screen", async ({ page }) => {
    await open(page, "/");
    await page.getByRole("link", { name: "Help" }).click();
    await expect(page).toHaveURL(/\/help\/library$/);
    const body = page.locator(".help-body");
    await expect(body.getByRole("heading", { level: 1, name: "Library" })).toBeVisible();

    // Screenshots in the guide load.
    const img = body.getByRole("img", { name: "The Library overview" });
    await expect(img).toBeVisible();
    await expect.poll(() => img.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);

    // A link to another page and section moves within the app.
    await body.getByRole("link", { name: "Fixing problems" }).first().click();
    await expect(page).toHaveURL(/\/help\/fixing-problems#google-sheets$/);
    await expect(page.getByRole("heading", { name: "Google Sheets" })).toBeInViewport();

    // The contents list every page.
    const nav = page.getByRole("navigation", { name: "User guide" });
    for (const name of ["Getting started", "Analyze", "Wrangle", "Insights", "Dashboards", "Sharing", "Embedding", "AI assistants", "Administration"]) {
      await expect(nav.getByRole("link", { name, exact: true }).first()).toBeVisible();
    }

    // From Analyze, Help opens the Analyze page of the guide.
    await open(page, `/datasets/${enc(ridesId)}/analyze`);
    await page.getByRole("link", { name: "Help" }).click();
    await expect(page).toHaveURL(/\/help\/analyze$/);
    await expect(page.locator(".help-body h1")).toHaveText("Analyze");
  });
});
