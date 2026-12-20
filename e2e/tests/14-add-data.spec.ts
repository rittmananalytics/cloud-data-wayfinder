import { bucket, citiesId, isBigQuery, location, project, seed, talksURI, workDataset } from "../env";
import { enc, expect, open, test, waitReady } from "../fixtures";

test.describe("Add data", () => {
  test("CAT-13 pick a data set, then the tables in it", async ({ page, api }) => {
    expect((await api.delete(`/api/datasets/${enc(citiesId)}`)).ok()).toBeTruthy();
    await open(page, "/?view=all");
    await page.getByRole("button", { name: "Data set", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Add data" });
    await dialog.getByLabel("Filter data sets").fill("wayfinder_e2e");
    await dialog.getByRole("list", { name: "BigQuery data sets" }).getByRole("button", { name: /^wayfinder_e2e\b/ }).click();
    const tables = dialog.getByRole("list", { name: "Tables and views" });
    // Tables already in the catalog are marked and cannot be added twice.
    const rides = tables.locator("li", { hasText: /^rides/ });
    await expect(rides).toContainText("In catalog");
    await expect(rides.getByRole("checkbox")).toBeDisabled();
    const add = dialog.getByRole("button", { name: /^Add/ });
    await expect(add).toBeDisabled();
    await dialog.getByLabel("Filter tables").fill("citi");
    await expect(tables.locator("li")).toHaveCount(1);
    await tables.getByRole("checkbox").check();
    await expect(add).toHaveText("Add 1 table");
    await add.click();
    await expect(dialog).toHaveCount(0);
    const ds = await waitReady(api, citiesId);
    expect(ds.num_rows).toBe(seed.cities);
  });

  test("CAT-14 browse a bucket and pick a file", async ({ page, api }) => {
    await open(page, "/?view=all");
    await page.getByRole("button", { name: "Data set", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Add data" });
    await dialog.getByRole("tab", { name: "Cloud Storage files" }).click();
    if (!isBigQuery) {
      // The test account in BigQuery mode can read the bucket but not list the project's buckets.
      await expect(dialog.getByRole("list", { name: "Buckets" }).getByRole("button", { name: new RegExp(`^${bucket}\\b`) })).toBeVisible();
    }
    await dialog.getByLabel("Bucket to open").fill(bucket);
    await dialog.getByRole("button", { name: "Open", exact: true }).click();
    const items = dialog.getByRole("list", { name: "Files and folders" });
    await items.getByRole("button", { name: /^e2e\// }).click();
    await items.getByRole("button", { name: /^talks\.csv/ }).click();
    await expect(dialog.getByLabel(/GCS URI/)).toHaveValue(talksURI);
    await expect(dialog.getByLabel("Format")).toHaveValue("csv");
    await expect(dialog.getByLabel("Name")).toHaveValue("talks");
    await expect(dialog.getByRole("button", { name: "Use all .csv files here" })).toBeVisible();
    await dialog.getByLabel("Name").fill("Talks from browser");
    await dialog.getByLabel("BigQuery location").fill(location);
    await dialog.getByRole("button", { name: "Add", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    const ds = await waitReady(api, `${workDataset}.ext_talks_from_browser`);
    expect(ds.num_rows).toBe(seed.talks);
  });

  test("CAT-19 choose a project from the list or type any project ID", async ({ page }) => {
    await open(page, "/?view=all");
    await page.getByRole("button", { name: "Data set", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Add data" });
    const box = dialog.getByRole("combobox", { name: "Project" });
    await expect(box).toHaveValue(new RegExp(`^${project}`));
    // The configured project is listed first and marked as a source.
    await box.click();
    const list = dialog.getByRole("listbox", { name: "Projects" });
    await expect(list.getByRole("option").first()).toContainText(project);
    await expect(list.getByRole("option").first()).toContainText("Source");
    // A project that is not listed can be typed.
    await box.fill("other-project-123");
    await list.getByRole("button", { name: "Use project other-project-123" }).click();
    await expect(box).toHaveValue("other-project-123");
    // Back to the configured project with the keyboard.
    await box.click();
    await box.fill(project);
    await box.press("Enter");
    await expect(box).toHaveValue(new RegExp(`^${project}`));
    await dialog.getByLabel("Filter data sets").fill("wayfinder_e2e");
    await expect(dialog.getByRole("list", { name: "BigQuery data sets" }).getByRole("button", { name: /^wayfinder_e2e\b/ })).toBeVisible();
  });
});
