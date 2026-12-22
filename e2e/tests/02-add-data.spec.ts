import { bucket, citiesId, isBigQuery, location, project, seed, talksURI, workDataset } from "../env";
import { enc, expect, open, test, waitReady } from "../fixtures";

const CSV = [
  "Report: test upload",            // a title line, skipped
  "code,city name,fare,trip date,notes",
  "0101,London,12.5,2024-03-01,first",
  "0102,Leeds,8,2024-03-02,",
  "0103,Leeds,9.25,2024-03-03,third",
].join("\n");

test.describe("Add data", () => {
  test("ADD-01 choose a dataset, then the tables in it", async ({ page, api }) => {
    await open(page, `/?ds=${enc(citiesId)}`);
    await page.getByRole("complementary", { name: "Data set details" }).getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: "Remove from the Library" }).click();
    await expect(page.getByRole("button", { name: "cities", exact: true })).toHaveCount(0);

    await page.getByRole("link", { name: "Add data" }).click();
    const form = page.getByRole("region", { name: "BigQuery" });
    await form.getByLabel("Filter datasets").fill("wayfinder_e2e");
    await form.getByRole("list", { name: "BigQuery datasets" }).getByRole("button", { name: /^wayfinder_e2e\b(?!_)/ }).click();
    const tables = form.getByRole("table", { name: "Tables and views" }).locator("tbody tr");
    // Tables already in the Library are marked and cannot be added twice.
    const rides = tables.filter({ hasText: /^rides/ });
    await expect(rides).toContainText("In Library");
    await expect(rides.getByRole("checkbox")).toHaveCount(0);
    await expect(form.getByRole("button", { name: "Add data sets" })).toBeDisabled();
    await form.getByLabel("Filter tables").fill("citi");
    await expect(tables).toHaveCount(1);
    await tables.getByRole("checkbox").check();
    await form.getByRole("button", { name: "Add 1 data set" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Library" })).toBeVisible();
    const ds = await waitReady(api, citiesId);
    expect(ds.num_rows).toBe(seed.cities);
    await expect(page.getByRole("button", { name: "cities", exact: true })).toBeVisible();
  });

  test("ADD-02 add a table by its ID", async ({ page, api }) => {
    expect((await api.delete(`/api/datasets/${enc(citiesId)}`)).ok()).toBeTruthy();
    await open(page, "/add");
    await page.getByRole("button", { name: "Add by ID" }).click();
    const form = page.getByRole("dialog", { name: "Add a table by its ID" });
    await form.getByLabel("Table or view ID").fill(citiesId);
    await form.getByRole("button", { name: "Add" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Library" })).toBeVisible();
    expect((await waitReady(api, citiesId)).num_rows).toBe(seed.cities);
  });

  test("ADD-03 choose a project from the list or type any project ID", async ({ page }) => {
    await open(page, "/add");
    const box = page.getByRole("combobox", { name: "Project" });
    await expect(box).toHaveValue(new RegExp(`^${project}`));
    // The configured project is listed first and marked as a source.
    await box.click();
    const list = page.getByRole("listbox", { name: "Projects" });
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
    await expect(page.getByRole("list", { name: "BigQuery datasets" }).getByRole("button", { name: /^wayfinder_e2e\b(?!_)/ })).toBeVisible();
  });

  test("ADD-04 browse a bucket and pick a file", async ({ page, api }) => {
    await open(page, "/add");
    await page.getByRole("tab", { name: /Cloud Storage/ }).or(page.getByRole("button", { name: /Cloud Storage/ })).first().click();
    const form = page.getByRole("form", { name: "Cloud Storage" });
    if (!isBigQuery) {
      // The test account in BigQuery mode can read the bucket but not list the project's buckets.
      await expect(form.getByRole("list", { name: "Buckets" }).getByRole("button", { name: new RegExp(`^${bucket}\\b`) })).toBeVisible();
    }
    await form.getByLabel("Bucket to open").fill(bucket);
    await form.getByRole("button", { name: "Open", exact: true }).click();
    const items = form.getByRole("list", { name: "Files and folders" });
    await items.getByRole("button", { name: /^e2e\// }).click();
    await items.getByRole("button", { name: /^talks\.csv/ }).click();
    await expect(form.getByLabel("Files to add")).toHaveValue(talksURI);
    await expect(form.getByLabel("Format")).toHaveValue("csv");
    await expect(form.getByLabel("Name", { exact: true })).toHaveValue("talks");
    await expect(form.getByRole("button", { name: "Use all .csv files here" })).toBeVisible();
    await form.getByLabel("Name", { exact: true }).fill("Podcast talks");
    await form.getByLabel("BigQuery location").fill(location);
    await form.getByRole("button", { name: "Add data set" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Library" })).toBeVisible();
    const ds = await waitReady(api, `${workDataset}.ext_podcast_talks`);
    expect(ds.num_rows).toBe(seed.talks);

    // The header names are read, and quoted line breaks stay inside one value.
    await open(page, "/?view=all");
    await page.getByRole("button", { name: "Preview Podcast talks" }).click();
    const preview = page.getByRole("dialog", { name: "Preview of Podcast talks" });
    for (const col of seed.talksColumns) await expect(preview.locator("thead")).toContainText(col);
    await expect(preview.locator("tbody tr")).toHaveCount(seed.talks);
    await expect(preview.locator("tbody")).toContainText('it\'s "great" to be here');
  });

  test("ADD-05 a missing Cloud Storage file gives a readable error", async ({ page }) => {
    await open(page, "/add?from=storage");
    const form = page.getByRole("form", { name: "Cloud Storage" });
    await form.getByLabel("Files to add").fill(talksURI.replace("talks.csv", "no-such-file.csv"));
    await form.getByLabel("Name", { exact: true }).fill("Missing file");
    await form.getByLabel("Format").selectOption("csv");
    await form.getByLabel("BigQuery location").fill(location);
    await form.getByRole("button", { name: "Add data set" }).click();
    const error = form.getByRole("alert");
    await expect(error).toContainText(/no-such-file\.csv|not found/i);
    await expect(error).not.toContainText("Internal Server Error");
  });

  test("ADD-06 add a file from this computer", async ({ page, api }) => {
    const table = `e2e_upload_${Date.now()}`;
    const file = { name: "fares.csv", mimeType: "text/csv", buffer: Buffer.from(CSV) };
    await open(page, "/add?from=computer");
    const form = page.getByRole("region", { name: "This computer" });
    await form.getByLabel("File to upload").setInputFiles(file);

    // Skip the title line, then rename and leave out columns.
    await form.getByLabel("Rows to skip").fill("1");
    await expect(form.getByLabel("Name of column 2")).toHaveValue("city_name");
    await expect(form).toContainText("3 rows, 5 of 5 columns included");
    await expect(form.locator(".col-type").nth(0)).toHaveText("Text"); // leading zeros stay text
    await expect(form.locator(".col-type").nth(2)).toHaveText("Decimal number");
    await form.getByLabel("First row has column names").uncheck();
    await expect(form.getByLabel("Name of column 1")).toHaveValue("column_1");
    await form.getByLabel("First row has column names").check();
    await expect(form.getByLabel("Name of column 2")).toHaveValue("city_name");
    await form.getByLabel("Name of column 2").fill("City");
    await form.getByRole("checkbox", { name: "Include notes" }).uncheck();
    await expect(form).toContainText("4 of 5 columns included");

    await form.getByLabel("Data set name").fill("Uploaded fares");
    await expect(form.getByLabel("BigQuery table name")).toHaveValue("uploaded_fares");
    await form.getByLabel("Description").fill("Fares from a test file");
    await form.getByLabel("BigQuery table name").fill(table);
    await form.getByLabel("BigQuery location").fill(location);
    await form.getByRole("button", { name: "Add data set" }).click();
    await expect(form.getByRole("status")).toContainText("Uploaded fares is in the Library");
    const id = `${workDataset}.upload_${table}`;
    const ds = await waitReady(api, id);
    expect(ds.num_rows).toBe(3);
    expect(ds.attributes.map((a: { name: string }) => a.name)).toEqual(["code", "City", "fare", "trip_date"]);
    expect(ds.source_type).toBe("upload");

    // The same table name again is refused.
    await form.getByRole("button", { name: "Add another file" }).click();
    await form.getByLabel("File to upload").setInputFiles(file);
    await form.getByLabel("Rows to skip").fill("1");
    await expect(form).toContainText("3 rows");
    await form.getByLabel("BigQuery table name").fill(table);
    await form.getByLabel("BigQuery location").fill(location);
    await form.getByRole("button", { name: "Add data set" }).click();
    await expect(form.getByRole("alert")).toContainText("already exists");
    // Removing an uploaded data set deletes its table too.
    expect((await api.delete(`/api/datasets/${enc(id)}`)).ok()).toBeTruthy();
    const left = await (await api.get(`/api/sources/tables?${new URLSearchParams({ dataset: workDataset })}`)).json();
    expect(left.items.map((t: { id: string }) => t.id)).not.toContain(id);
  });

  test("ADD-07 select data sets and remove them together", async ({ page, api }) => {
    for (const name of ["Bulk remove A", "Bulk remove B"]) {
      const r = await api.post("/api/datasets/files", { data: { uri: talksURI, format: "csv", name, location } });
      expect(r.ok()).toBeTruthy();
    }
    await open(page, "/?q=Bulk%20remove");
    await page.getByRole("button", { name: "Select", exact: true }).click();
    const bar = page.getByRole("toolbar", { name: "Selected data sets" });
    const remove = bar.getByRole("button", { name: "Remove from the Library" });
    await expect(remove).toBeDisabled();
    await page.getByRole("checkbox", { name: "Select Bulk remove A" }).check();
    await expect(bar).toContainText("1 selected");
    await page.getByRole("button", { name: "Select all 2" }).click();
    await expect(bar).toContainText("2 selected");
    await remove.click();
    await expect(bar).toContainText("Remove 2 data sets from the Library?");
    await bar.getByRole("button", { name: "Yes, remove" }).click();
    await expect(page.getByText("No data sets match these filters.")).toBeVisible();
    const left = await (await api.get(`/api/datasets?${new URLSearchParams({ q: "Bulk remove" })}`)).json();
    expect(left.total).toBe(0);
  });
});
