import { forbiddenTable, forbiddenURI, isBigQuery, location, project, seedDataset } from "../env";
import { expect, open, test } from "../fixtures";

// These run only against BigQuery, as the least-privilege test service account
// created by setup/gcp-setup.sh. The account can read wayfinder_e2e and the test
// bucket, write its own working datasets, and nothing else.
test.describe("Permissions (BigQuery only)", () => {
  test.skip(!isBigQuery, "needs real BigQuery permissions");

  test("PRM-01 the account sees the seed dataset but not the private one", async ({ api }) => {
    const sources = await api.get("/api/sources").then((r) => r.json());
    const ids = sources.map((s: { id: string }) => s.id);
    expect(ids).toContain(seedDataset);
    expect(ids).not.toContain(forbiddenTable.split(".").slice(0, 2).join("."));
  });

  test("PRM-02 registering a table the account cannot read shows Access Denied", async ({ page, consoleErrors }) => {
    await open(page, "/?view=all");
    await page.getByRole("button", { name: "Data set", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Add data" });
    await dialog.getByRole("tab", { name: "BigQuery table" }).click();
    await dialog.getByPlaceholder("project.dataset.table").fill(forbiddenTable);
    await dialog.getByRole("button", { name: "Add" }).click();
    await expect(dialog.locator(".error")).toContainText(/Access Denied|permission|403/i);
    await expect(dialog.locator(".error")).not.toContainText("Internal Server Error");
    consoleErrors.length = 0;
  });

  test("PRM-03 registering a file in a bucket the account cannot read names the missing permission", async ({ page, consoleErrors }) => {
    await open(page, "/?view=all");
    await page.getByRole("button", { name: "Data set", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Add data" });
    await dialog.getByRole("tab", { name: "Cloud Storage files" }).click();
    await dialog.getByLabel("Name").fill("Private file");
    await dialog.getByLabel(/GCS URI/).fill(forbiddenURI);
    await dialog.getByLabel("BigQuery location").fill(location);
    await dialog.getByRole("button", { name: "Add" }).click();
    await expect(dialog.locator(".error")).toContainText(/storage\.objects\.(get|list)|Access Denied|403/i);
    consoleErrors.length = 0;
  });

  test("PRM-04 a query against the private dataset is refused, not run", async ({ api }) => {
    const res = await api.post("/api/datasets/table", { data: { table_id: forbiddenTable } });
    expect(res.status()).toBe(400);
    const body = await res.json();
    expect(body.detail).toMatch(/Access Denied|permission/i);
    expect(project.length).toBeGreaterThan(0);
  });
});
