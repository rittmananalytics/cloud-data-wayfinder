import { citiesId, location, talksURI, workDataset } from "../env";
import { enc, expect, open, test, waitReady } from "../fixtures";

const CSV = [
  "Report: test upload",            // a title line, skipped
  "code,city name,fare,trip date,notes",
  "0101,London,12.5,2024-03-01,first",
  "0102,Leeds,8,2024-03-02,",
  "0103,Leeds,9.25,2024-03-03,third",
].join("\n");

test.describe("Catalog tools", () => {
  test("CAT-16 select data sets and remove them in bulk", async ({ page, api }) => {
    for (const name of ["Bulk remove A", "Bulk remove B"]) {
      const r = await api.post("/api/datasets/files", { data: { uri: talksURI, format: "csv", name, location } });
      expect(r.ok()).toBeTruthy();
    }
    await open(page, "/?q=Bulk%20remove");
    await page.getByRole("button", { name: "Select", exact: true }).click();
    const bar = page.getByRole("toolbar", { name: "Bulk actions" });
    const remove = bar.getByRole("button", { name: /^Remove/ });
    await expect(remove).toBeDisabled();
    await page.getByRole("checkbox", { name: "Select Bulk remove A" }).check();
    await expect(bar).toContainText("1 selected");
    await bar.getByLabel(/Select all 2 shown/).check();
    await expect(bar).toContainText("2 selected");
    await remove.click();
    await expect(bar).toContainText("Remove 2 data sets from the catalog?");
    if (process.env.E2E_SHOTS) await page.screenshot({ path: "/tmp/wf-shots/bulk.png" });
    await bar.getByRole("button", { name: "Confirm remove" }).click();
    await expect(page.getByText("No data sets match.")).toBeVisible();
    const left = await (await api.get(`/api/datasets?${new URLSearchParams({ q: "Bulk remove" })}`)).json();
    expect(left.total).toBe(0);
  });

  test("CAT-17 create a data set from a file upload", async ({ page, api }) => {
    const table = `e2e_upload_${Date.now()}`;
    await open(page, "/?view=all");
    await page.getByRole("button", { name: "Data set", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Add data" });
    await dialog.getByRole("tab", { name: "File upload" }).click();
    const next = dialog.getByRole("button", { name: "Next" });
    await expect(next).toBeDisabled();
    await dialog.getByLabel("File to upload").setInputFiles({ name: "fares.csv", mimeType: "text/csv", buffer: Buffer.from(CSV) });
    await expect(dialog).toContainText("fares.csv");
    await next.click();

    // Preview: skip the title line, then rename and leave out columns.
    await dialog.getByLabel("Rows to skip").fill("1");
    await expect(dialog.getByLabel("Name of column 2")).toHaveValue("city_name");
    await expect(dialog).toContainText("3 records, 5 of 5 attributes included");
    await expect(dialog.locator(".col-type").nth(0)).toHaveText("string"); // leading zeros stay text
    await expect(dialog.locator(".col-type").nth(2)).toHaveText("float64");
    await dialog.getByLabel("Name of column 2").fill("City");
    await dialog.getByRole("checkbox", { name: "Include notes" }).uncheck();
    await expect(dialog).toContainText("4 of 5 attributes included");
    await dialog.getByLabel("My data includes a header row").uncheck();
    await expect(dialog.getByLabel("Name of column 1")).toHaveValue("column_1");
    await dialog.getByLabel("My data includes a header row").check();
    await expect(dialog.getByLabel("Name of column 2")).toHaveValue("city_name");
    await dialog.getByLabel("Name of column 2").fill("City");
    await dialog.getByRole("checkbox", { name: "Include notes" }).uncheck();
    if (process.env.E2E_SHOTS) await page.screenshot({ path: "/tmp/wf-shots/upload-preview.png" });
    await next.click();

    // Create: name, description, table name.
    await dialog.getByLabel("Name", { exact: true }).fill("Uploaded fares");
    await expect(dialog.getByLabel("Table name")).toHaveValue("uploaded_fares");
    await dialog.getByLabel("Description (optional)").fill("Fares from a test file");
    await dialog.getByLabel("Table name").fill(table);
    await dialog.getByLabel("BigQuery location").fill(location);
    await dialog.getByRole("button", { name: "Create" }).click();
    await expect(dialog.getByRole("status")).toContainText("Uploaded fares was added to the catalog");
    if (process.env.E2E_SHOTS) await page.screenshot({ path: "/tmp/wf-shots/upload-done.png" });
    const id = `${workDataset}.upload_${table}`;
    const ds = await waitReady(api, id);
    expect(ds.num_rows).toBe(3);
    expect(ds.attributes.map((a: { name: string }) => a.name)).toEqual(["code", "City", "fare", "trip_date"]);
    expect(ds.source_type).toBe("upload");

    // The same table name again is refused.
    await dialog.getByRole("button", { name: "Add another data set" }).click();
    await dialog.getByLabel("File to upload").setInputFiles({ name: "fares.csv", mimeType: "text/csv", buffer: Buffer.from(CSV) });
    await next.click();
    await dialog.getByLabel("Rows to skip").fill("1");
    await expect(dialog).toContainText("3 records");
    await next.click();
    await dialog.getByLabel("Table name").fill(table);
    await dialog.getByLabel("BigQuery location").fill(location);
    await dialog.getByRole("button", { name: "Create" }).click();
    await expect(dialog.locator(".error")).toContainText("already exists");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    // Removing an uploaded data set deletes its table too.
    expect((await api.delete(`/api/datasets/${enc(id)}`)).ok()).toBeTruthy();
    const left = await (await api.get(`/api/sources/tables?${new URLSearchParams({ dataset: workDataset })}`)).json();
    expect(left.items.map((t: { id: string }) => t.id)).not.toContain(id);
  });

  test("CAT-18 search suggestions as you type", async ({ page, api }) => {
    const project = await (await api.post("/api/projects", { data: { name: "Citizen city review" } })).json();
    await api.post(`/api/projects/${project.id}/datasets`, { data: { dataset_id: citiesId } });
    await open(page, "/?view=all");
    await page.getByRole("combobox", { name: "Search" }).fill("citi");
    const panel = page.getByRole("listbox", { name: "Search suggestions" });
    await expect(panel).toContainText("Data sets refinements");
    await expect(panel).toContainText("Keyword search");
    await expect(panel.getByRole("option", { name: /Citizen city review/ })).toBeVisible();
    await expect(panel.getByRole("option", { name: /Data sets: cities \(1\)/ })).toBeVisible();
    const dsOption = panel.getByRole("option", { name: /^cities\s*Last modified/ });
    await expect(dsOption.locator("mark")).toHaveText("citi");
    // Keyword search runs the catalog search.
    await page.getByRole("combobox", { name: "Search" }).press("Enter");
    await expect(page).toHaveURL(/\?q=citi/);
    await expect(panel).toHaveCount(0);
    // A project refinement shows the projects that use the data set.
    await page.getByRole("combobox", { name: "Search" }).click();
    await panel.getByRole("option", { name: /Data sets: cities/ }).click();
    await expect(page).toHaveURL(/tab=projects/);
    await expect(page.getByText("Data set: cities")).toBeVisible();
    // A data set opens in Explore.
    await page.getByRole("combobox", { name: "Search" }).click();
    await panel.getByRole("option", { name: /^cities\s*Last modified/ }).click();
    await expect(page).toHaveURL(new RegExp(`/datasets/${enc(citiesId).replace(/\./g, "\\.")}/explore`));
    await api.delete(`/api/projects/${project.id}`);
  });

  test("AUTH-01 sign-in page offers Google sign-in", async ({ page }) => {
    await page.route("**/api/me", (r) => r.fulfill({ json: { auth: "google", user: null, llm: false } }));
    await open(page, "/");
    const link = page.getByRole("link", { name: "Sign in with Google" });
    await expect(link).toHaveAttribute("href", "/api/auth/login");
    await expect(page.getByRole("heading", { name: "Cloud Data Wayfinder" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Source code on GitHub" })).toHaveAttribute("href", "https://github.com/rittmananalytics/cloud-data-wayfinder");
    await page.setViewportSize({ width: 1280, height: 800 });
    if (process.env.E2E_SHOTS) await page.screenshot({ path: "/tmp/wf-shots/signin.png" });
  });
});
