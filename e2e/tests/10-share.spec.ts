import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { ridesId, seed, workDataset } from "../env";
import { expect, filtered, frame, menu, number, open, test, trail, waitReady } from "../fixtures";

const n = (v: number) => v.toLocaleString("en-GB");
const exec = { [ridesId]: [{ attribute: "car", op: "in", values: ["Exec"] }] };
let url = "";

async function share(page: Page) {
  await page.getByRole("button", { name: "Share", exact: true }).click();
  return page.getByRole("dialog", { name: "Share E2E share" });
}

test.describe.serial("Share", () => {
  test("SHR-01 a bookmark keeps the filters of a page and opens them again", async ({ page, api }) => {
    await waitReady(api, ridesId);
    const res = await api.post("/api/projects", { data: { name: "E2E share", dataset_ids: [ridesId] } });
    expect(res.ok()).toBeTruthy();
    url = `/dashboards/${(await res.json()).id}`;

    await open(page, filtered(url, exec));
    let drawer = await share(page);
    await drawer.getByRole("button", { name: "Save this view" }).click();
    await expect(drawer).toContainText("Exec");
    await drawer.getByLabel("Name").fill("Exec rides");
    await drawer.getByRole("button", { name: "Save bookmark" }).click();
    await expect(drawer.getByRole("list", { name: "Bookmarks" })).toContainText("Exec rides");

    // Open the dashboard with no filters, then the bookmark.
    await open(page, url);
    await expect(number(page)).toHaveText(n(seed.rides));
    drawer = await share(page);
    await drawer.getByRole("button", { name: /^Exec rides/ }).click();
    await expect(trail(page)).toContainText("Exec");
    await expect(number(page)).toHaveText(n(seed.cars.Exec));
  });

  test("SHR-02 a snapshot of one item is saved and shown", async ({ page }) => {
    await open(page, url);
    await menu(page, "More for Key numbers", "Take a snapshot");
    const dialog = page.getByRole("dialog", { name: "Save snapshot" });
    await expect(dialog.getByRole("img", { name: "The snapshot" })).toBeVisible();
    await dialog.getByLabel("Title").fill("Ride count");
    await dialog.getByLabel("Comment").fill("All rides");
    await dialog.getByRole("button", { name: "Save snapshot" }).click();
    const drawer = page.getByRole("dialog", { name: "Share E2E share" });
    await drawer.getByRole("button", { name: /Ride count/ }).click();
    const picture = page.getByRole("img", { name: "Ride count" });
    await expect.poll(() => picture.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
    await expect(page.getByLabel("Comment")).toHaveValue("All rides");
    await page.getByRole("button", { name: "Back to the dashboard" }).click();
    await expect(frame(page, "Key numbers")).toBeVisible();
  });

  test("SHR-03 snapshots are put in a gallery and shown as slides", async ({ page }) => {
    await open(page, url);
    let drawer = await share(page);
    await drawer.getByRole("button", { name: "Take a snapshot" }).click();
    const dialog = page.getByRole("dialog", { name: "Save snapshot" });
    await dialog.getByLabel("Title").fill("Whole page");
    await dialog.getByRole("button", { name: "Save snapshot" }).click();
    await expect(dialog).toHaveCount(0);

    await drawer.getByRole("button", { name: "Make a gallery" }).click();
    await expect(drawer).toContainText("2 snapshots chosen");
    await drawer.getByLabel("Gallery name").fill("E2E gallery");
    await drawer.getByRole("button", { name: "Make gallery" }).click();
    await expect(page.getByLabel("Gallery name")).toHaveValue("E2E gallery");
    await expect(page).toHaveURL(/gallery=\d+/);
    // The oldest snapshot comes first.
    const slide = page.locator(".slide");
    await expect(slide.getByRole("heading")).toHaveText("Ride count");
    await expect(page.getByText("1 of 2")).toBeVisible();
    await page.getByRole("button", { name: "Next slide" }).click();
    await expect(slide.getByRole("heading")).toHaveText("Whole page");
    await expect(page.getByRole("button", { name: "Next slide" })).toBeDisabled();
    await page.getByRole("button", { name: "Back to the dashboard" }).click();
    drawer = await share(page);
    await expect(drawer.getByRole("button", { name: /E2E gallery/ })).toContainText("Gallery of 2");
  });

  test("SHR-04 the filtered rows download as CSV", async ({ page }) => {
    await open(page, filtered(url, exec));
    await (await share(page)).getByRole("button", { name: "Export data" }).click();
    const dialog = page.getByRole("dialog", { name: "Export data" });
    await expect(dialog).toContainText(`${n(seed.cars.Exec)} of ${n(seed.rides)}`);
    const [download] = await Promise.all([page.waitForEvent("download"), dialog.getByRole("button", { name: "Export", exact: true }).click()]);
    const text = readFileSync(await download.path(), "utf8").trim().split(/\r?\n/);
    expect(text[0]).toContain("car");
    expect(text.length - 1).toBe(seed.cars.Exec);
    await expect(dialog.getByRole("status")).toContainText(`Downloaded ${n(seed.cars.Exec)} rows`);
  });

  test("SHR-05 the filtered rows go to a new BigQuery table", async ({ page }) => {
    const target = `${workDataset}.e2e_export_${Date.now()}`;
    await open(page, filtered(url, exec));
    await (await share(page)).getByRole("button", { name: "Export data" }).click();
    const dialog = page.getByRole("dialog", { name: "Export data" });
    await dialog.getByLabel("A BigQuery table").check();
    await dialog.getByLabel("New table").fill(target);
    await dialog.getByRole("button", { name: "Export", exact: true }).click();
    await expect(dialog.getByRole("status")).toContainText(`Created ${target} with ${n(seed.cars.Exec)} rows`);
    // A second export to the same table is refused.
    await dialog.getByRole("button", { name: "Export", exact: true }).click();
    await expect(dialog.getByRole("alert")).toContainText(/exists/i);
  });

  test("SHR-06 a bookmark, gallery and snapshots survive a reload and can be deleted", async ({ page }) => {
    await open(page, url);
    const drawer = await share(page);
    await drawer.getByRole("button", { name: /E2E gallery/ }).click();
    await menu(page, "More for this gallery", "Delete gallery");
    await expect(frame(page, "Key numbers")).toBeVisible();
    await share(page);
    await expect(drawer.getByRole("list", { name: "Snapshots" }).getByRole("listitem")).toHaveCount(2);
    await drawer.getByRole("button", { name: "Delete bookmark Exec rides" }).click();
    await expect(drawer.getByRole("list", { name: "Bookmarks" }).getByRole("listitem")).toHaveCount(0);
  });
});
