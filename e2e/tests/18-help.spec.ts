import { ridesId } from "../env";
import { enc, expect, open, test } from "../fixtures";

test.describe("Help", () => {
  test("HLP-01 the help button opens the user guide for the current screen", async ({ page }) => {
    await open(page, "/");
    await page.getByRole("link", { name: "Help" }).click();
    await expect(page).toHaveURL(/\/help\/catalog$/);
    const body = page.locator(".help-body");
    await expect(body.getByRole("heading", { level: 1, name: "Catalog" })).toBeVisible();

    // Screenshots in the guide load.
    const img = body.getByRole("img", { name: "The Catalog overview" });
    await expect(img).toBeVisible();
    await expect.poll(() => img.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);

    // A link to another page and section moves within the app.
    await body.getByRole("link", { name: "Troubleshooting" }).first().click();
    await expect(page).toHaveURL(/\/help\/troubleshooting#google-sheets$/);
    await expect(page.getByRole("heading", { name: "Google Sheets" })).toBeInViewport();

    // The contents list every page.
    const nav = page.getByRole("navigation", { name: "User guide" });
    for (const name of ["Getting started", "Explore", "Transform", "Discover", "Share", "Administration"]) {
      await expect(nav.getByRole("link", { name, exact: true })).toBeVisible();
    }

    // From Explore, Help opens the Explore page of the guide.
    await open(page, `/datasets/${enc(ridesId)}/explore`);
    await page.getByRole("link", { name: "Help" }).click();
    await expect(page).toHaveURL(/\/help\/explore$/);
    await expect(page.locator(".help-body h1")).toHaveText("Explore");
  });
});
