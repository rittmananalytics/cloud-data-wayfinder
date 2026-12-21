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

  test("PRM-02 adding a table the account cannot read shows Access Denied", async ({ page }) => {
    await open(page, "/add");
    await page.getByRole("button", { name: "Add by ID" }).click();
    const form = page.getByRole("dialog", { name: "Add a table by its ID" });
    await form.getByLabel("Table or view ID").fill(forbiddenTable);
    await form.getByRole("button", { name: "Add" }).click();
    await expect(form.getByRole("alert")).toContainText(/Access Denied|permission|403/i);
    await expect(form.getByRole("alert")).not.toContainText("Internal Server Error");
  });

  test("PRM-03 adding a file in a bucket the account cannot read names the missing permission", async ({ page }) => {
    await open(page, "/add?from=storage");
    const form = page.getByRole("form", { name: "Cloud Storage" });
    await form.getByLabel("Files to add").fill(forbiddenURI);
    await form.getByLabel("Name", { exact: true }).fill("Private file");
    await form.getByLabel("Format").selectOption("csv");
    await form.getByLabel("BigQuery location").fill(location);
    await form.getByRole("button", { name: "Add data set" }).click();
    await expect(form.getByRole("alert")).toContainText(/storage\.objects\.(get|list)|Access Denied|403/i);
  });

  test("PRM-04 a query against the private dataset is refused, not run", async ({ api }) => {
    const res = await api.post("/api/datasets/table", { data: { table_id: forbiddenTable } });
    expect(res.status()).toBe(400);
    const body = await res.json();
    expect(body.detail).toMatch(/Access Denied|permission/i);
    expect(project.length).toBeGreaterThan(0);
  });
});
