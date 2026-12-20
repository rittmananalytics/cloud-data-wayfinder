import { readFileSync } from "node:fs";
import { ridesId, seed, workDataset } from "../env";
import { expect, open, test, waitReady } from "../fixtures";

const n = (v: number) => v.toLocaleString("en-GB");
let projectUrl = "";

test.describe.serial("Share", () => {
  test("SHR-01 a bookmark keeps the page refinements and reopens them", async ({ page, api }) => {
    await waitReady(api, ridesId);
    const res = await api.post("/api/projects", { data: { name: "E2E share project", dataset_ids: [ridesId] } });
    expect(res.ok()).toBeTruthy();
    projectUrl = `/projects/${(await res.json()).id}`;

    await open(page, `${projectUrl}?r=${encodeURIComponent(JSON.stringify({ [ridesId]: [{ attribute: "car", op: "in", values: ["Exec"] }] }))}`);
    await expect(page.locator(".refine-chip")).toHaveCount(1);
    await page.getByRole("button", { name: "Bookmark", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Add bookmark" });
    await expect(dialog).toContainText("Exec");
    await dialog.getByLabel("Name").fill("Exec rides");
    await dialog.getByRole("button", { name: "Save bookmark" }).click();
    await expect(dialog).toHaveCount(0);

    // Open the project with no refinements, then open the bookmark.
    await open(page, projectUrl);
    await expect(page.locator(".refine-chip")).toHaveCount(0);
    await page.getByRole("tab", { name: /Bookmarks/ }).click();
    await page.getByRole("button", { name: /^Exec rides/ }).click();
    await expect(page.locator(".refine-chip")).toHaveCount(1);
    await expect(page.locator(".metric-value").first()).toHaveText(n(seed.cars.Exec));
  });

  test("SHR-02 a component snapshot is saved and shown", async ({ page }) => {
    await open(page, projectUrl);
    await page.getByRole("button", { name: "Snapshot Summary" }).click();
    const dialog = page.getByRole("dialog", { name: "New snapshot" });
    await expect(dialog.getByRole("img", { name: "Snapshot preview" })).toBeVisible();
    await dialog.getByLabel("Title").fill("Ride count");
    await dialog.getByLabel("Comment").fill("All rides");
    await dialog.getByRole("button", { name: "Save snapshot" }).click();
    await expect(dialog).toHaveCount(0);
    await page.getByRole("tab", { name: /Snapshots/ }).click();
    const item = page.locator(".snapshot-item", { hasText: "Ride count" });
    await expect(item).toBeVisible();
    // The stored image is a PNG.
    await expect.poll(async () => item.locator("img").evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  });

  test("SHR-03 a whole-page snapshot and a gallery of both", async ({ page, promptAnswers }) => {
    await open(page, projectUrl);
    await page.getByRole("tab", { name: /Snapshots/ }).click();
    await page.getByRole("button", { name: "Snapshot page" }).click();
    const dialog = page.getByRole("dialog", { name: "New snapshot" });
    await dialog.getByLabel("Title").fill("Whole page");
    await dialog.getByRole("button", { name: "Save snapshot" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.locator(".snapshot-item")).toHaveCount(2);

    promptAnswers.push("E2E gallery");
    await page.getByRole("button", { name: /New gallery/ }).click();
    const gallery = page.getByRole("dialog", { name: "Gallery" });
    await expect(gallery.getByLabel("Gallery title")).toHaveValue("E2E gallery");
    await expect(gallery.locator(".gallery-thumb")).toHaveCount(2);
    await gallery.getByRole("button", { name: "Next snapshot" }).click();
    await gallery.getByRole("button", { name: "Close" }).click();
    await expect(page.locator(".share-item", { hasText: "E2E gallery" })).toContainText("2 snapshots");
  });

  test("SHR-04 refined records download as CSV", async ({ page }) => {
    await open(page, `${projectUrl}?r=${encodeURIComponent(JSON.stringify({ [ridesId]: [{ attribute: "car", op: "in", values: ["Exec"] }] }))}`);
    await page.getByRole("button", { name: "Export", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Export data" });
    await expect(dialog).toContainText(`${n(seed.cars.Exec)} of ${n(seed.rides)}`);
    const [download] = await Promise.all([page.waitForEvent("download"), dialog.getByRole("button", { name: "Export", exact: true }).click()]);
    const text = readFileSync(await download.path(), "utf8").trim().split(/\r?\n/);
    expect(text[0]).toContain("car");
    expect(text.length - 1).toBe(seed.cars.Exec);
    await expect(dialog.getByRole("status")).toContainText(`Downloaded ${n(seed.cars.Exec)} records`);
  });

  test("SHR-05 refined records export to a new BigQuery table", async ({ page }) => {
    const target = `${workDataset}.e2e_export_${Date.now()}`;
    await open(page, `${projectUrl}?r=${encodeURIComponent(JSON.stringify({ [ridesId]: [{ attribute: "car", op: "in", values: ["Exec"] }] }))}`);
    await page.getByRole("button", { name: "Export", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Export data" });
    await dialog.getByLabel("BigQuery table").check();
    await dialog.getByLabel("New table (project.dataset.table)").fill(target);
    await dialog.getByRole("button", { name: "Export", exact: true }).click();
    await expect(dialog.getByRole("status")).toContainText(`Created ${target} with ${n(seed.cars.Exec)} records`);
    // A second export to the same table is refused.
    await dialog.getByRole("button", { name: "Export", exact: true }).click();
    await expect(dialog.getByRole("alert")).toContainText(/exists/i);
  });
});
