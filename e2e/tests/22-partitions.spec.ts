import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { citiesId, isBigQuery, location, project, ridesId, seedDataset } from "../env";
import { enc, expect, open, test, waitReady } from "../fixtures";

const outDataset = `${process.env.E2E_OUTPUT_PREFIX || "wayfinder_e2e_out"}_${location.toLowerCase().replace(/-/g, "_")}`;

test.describe("Tables partitioned by time", () => {
  test("PAR-01 adding a partitioned table offers to read only the latest partition", async ({ page }) => {
    // The sample data has no partitioned table, so the list is changed on its way to the page.
    await page.route("**/api/sources/tables?*", async (route) => {
      const body = await (await route.fetch()).json();
      for (const t of body.items) Object.assign(t, { registered: false, partitioned_by: t.id === ridesId ? "day" : "" });
      await route.fulfill({ json: body });
    });
    const sent: { tables: string[]; latest_only: boolean }[] = [];
    await page.route("**/api/sources/scan", (route) => {
      sent.push(route.request().postDataJSON());
      return route.fulfill({ json: { registered: [] } });
    });
    await open(page, "/?view=all");
    await page.getByRole("button", { name: "Data set", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Add data" });
    await dialog.getByLabel("Filter data sets").fill(seedDataset.split(".")[1]);
    await dialog.getByRole("list", { name: "BigQuery data sets" }).getByRole("button", { name: /^wayfinder_e2e\b/ }).click();
    const row = (id: string) => dialog.getByRole("list", { name: "Tables and views" })
      .locator("li", { has: page.locator(".picker-name", { hasText: new RegExp(`^${id.split(".").pop()}$`) }) });
    const latest = dialog.getByRole("checkbox", { name: /^Read only the latest partition/ });
    await row(citiesId).getByRole("checkbox").check();
    await expect(latest).toHaveCount(0);
    await expect(row(ridesId)).toContainText("partitioned by day");
    await row(ridesId).getByRole("checkbox").check();
    await latest.check();
    await dialog.getByRole("button", { name: "Add 2 tables" }).click();
    await expect(dialog).toHaveCount(0);
    expect(sent).toHaveLength(1);
    expect(sent[0].tables.sort()).toEqual([citiesId, ridesId].sort());
    expect(sent[0].latest_only).toBe(true);
  });

  test("PAR-02 the Quick Look changes between every partition and the latest", async ({ page }) => {
    let latest = 0;
    await page.route(`**/api/datasets/${enc(ridesId)}`, async (route) => {
      if (route.request().method() === "PATCH") {
        latest = Number(route.request().postDataJSON().latest_only);
        return route.fulfill({ json: { id: ridesId, latest_only: latest, status: "ready" } });
      }
      const body = await (await route.fetch()).json();
      return route.fulfill({ json: { ...body, latest_only: latest, partition: { every: "day", column: "partition_time", load_time: true } } });
    });
    await open(page, "/?q=rides");
    await page.locator(".card", { hasText: /^rides/ }).first().click();
    const look = page.getByRole("region", { name: "Quick look" });
    await expect(look).toContainText("One for each day, by load time (column partition_time)");
    const box = look.getByRole("checkbox", { name: "Read only the latest day" });
    await expect(box).not.toBeChecked();
    await box.click();
    await expect(box).toBeChecked();
    expect(latest).toBe(1);
  });

  test("PAR-03 a table with a copy for each day is read, sampled and published from its latest day", async ({ page, api }) => {
    test.skip(!isBigQuery, "BigQuery only");
    test.setTimeout(900_000);
    const python = process.env.E2E_PYTHON || (existsSync("../backend/.venv/bin/python") ? "../backend/.venv/bin/python" : "python");
    execFileSync(python, ["scripts/make-partitioned-table.py", outDataset, "e2e_daily"], { stdio: "inherit", timeout: 300_000 });
    const id = `${project}.${outDataset}.e2e_daily`;

    // Every day: 3 + 3 + 2 rows, and the load time is a column.
    expect((await api.post("/api/datasets/table", { data: { table_id: id } })).ok()).toBeTruthy();
    let ds = await waitReady(api, id);
    expect(ds.num_rows).toBe(8);
    expect(ds.attributes.map((a: { name: string }) => a.name)).toContain("partition_time");

    // Only the latest day, chosen in the Quick Look.
    await open(page, `/?q=${enc("e2e daily")}`);
    await page.locator(".card", { hasText: "e2e daily" }).first().click();
    const look = page.getByRole("region", { name: "Quick look" });
    await look.getByRole("checkbox", { name: "Read only the latest day" }).click();
    await expect(look.getByRole("heading").first()).toContainText("(2 rows)", { timeout: 120_000 });
    ds = await waitReady(api, id);
    expect(ds.num_rows).toBe(2);

    // Dataform finds the latest day itself. The rule makes it write a second table in the same run.
    const steps = [
      { kind: "filter", params: { mode: "keep", expression: "partition_time IS NOT NULL" } },
      { kind: "validate", params: { rule: "Over 15 rides", expression: "rides > 15" } },
    ];
    const res = await api.post(`/api/datasets/${enc(id)}/transform/create`, { data: { steps, name: "e2e_daily_latest" } });
    expect(res.ok(), await res.text()).toBeTruthy();
    let run = await res.json();
    await expect(async () => {
      run = await (await api.get(`/api/transform-runs/${run.id}`)).json();
      expect(run.state, run.error).not.toBe("running");
    }).toPass({ timeout: 540_000 });
    expect(run.state, run.error).toBe("succeeded");
    // Leeds has 12 rides on the latest day and York 22.
    const out = await waitReady(api, run.target_table);
    expect(out.num_rows).toBe(1);
    const failed = `${run.target_table}_errors`;
    expect((await api.post("/api/datasets/table", { data: { table_id: failed } })).ok()).toBeTruthy();
    expect((await waitReady(api, failed)).num_rows).toBe(1);
    await api.post("/api/datasets/remove", { data: { ids: [id, run.target_table, failed] } });
  });
});
