import { apiURL, citiesId, isBigQuery, ridesId } from "../env";
import { enc, expect, open, test, waitReady } from "../fixtures";

/** Long enough for a wrangle to run in Dataform. */
const RUN = isBigQuery ? 540_000 : 30_000;
const NAME = "e2e_wrangles_tab";
const upper = { kind: "case", attribute: "city", params: { mode: "upper" } };

test.describe.configure({ mode: "serial" });

test.describe("Wrangles tab", () => {
  test.afterAll(async ({ playwright }) => {
    const api = await playwright.request.newContext({ baseURL: apiURL });
    const { items } = await (await api.get("/api/datasets")).json();
    const ids = items.map((d: { id: string }) => d.id).filter((id: string) => id.endsWith(`.${NAME}`));
    for (const id of ids) await api.delete(`/api/schedules?table=${enc(id)}`);
    if (ids.length) await api.post("/api/datasets/remove", { data: { ids } });
    await api.put(`/api/datasets/${enc(citiesId)}/transform`, { data: { steps: [] } });
    await api.dispose();
  });

  test("WRG-01 the Wrangles tab starts a wrangle from a data set, and lists it before it is published", async ({ page, api }) => {
    await Promise.all([waitReady(api, ridesId), waitReady(api, citiesId)]);
    await api.put(`/api/datasets/${enc(citiesId)}/transform`, { data: { steps: [] } });
    await open(page, "/");
    await page.getByRole("button", { name: /^Wrangles/ }).click();
    await expect(page).toHaveURL(/\/wrangles$/);
    await page.getByRole("button", { name: "Wrangle", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "New wrangle" });
    await dialog.getByLabel("Filter data sets").fill(citiesId.split(".").slice(-2).join("."));
    await dialog.getByRole("link", { name: "cities", exact: true }).click();
    await expect(page.getByRole("heading", { name: "cities", exact: true })).toBeVisible();
    await expect(page.getByText("No steps yet.")).toBeVisible();
    await page.getByRole("button", { name: "Change city", exact: true }).click();
    await page.getByRole("button", { name: "Upper, lower or title case" }).click();
    await page.getByRole("button", { name: "UPPER CASE" }).click();
    await expect(page.locator(".script-steps li")).toHaveCount(1);
    await page.locator(".back-link", { hasText: "Wrangles" }).click();
    const card = page.getByRole("list", { name: "Wrangles" }).getByRole("listitem").filter({ has: page.getByRole("heading", { name: "cities", exact: true }) });
    await expect(card).toContainText("1 step on cities");
    await expect(card).toContainText("Not published yet");
    await expect(card.getByRole("button", { name: "Refresh now" })).toHaveCount(0);
  });

  test("WRG-02 a published wrangle shows its last run, and can be refreshed, scheduled and opened", async ({ page, api }) => {
    test.setTimeout(RUN * 3);
    const res = await api.post(`/api/datasets/${enc(ridesId)}/transform/create`, { data: { steps: [upper], name: NAME, description: "City names in capitals." } });
    expect(res.ok(), await res.text()).toBeTruthy();
    let run = await res.json();
    await expect(async () => {
      run = await (await api.get(`/api/transform-runs/${run.id}`)).json();
      expect(run.state, run.error).toBe("succeeded");
    }).toPass({ timeout: RUN });
    const flow = await (await api.post("/api/flows", { data: { name: "e2e wrangles flow" } })).json();
    await api.post(`/api/flows/${flow.id}/steps`, { data: { tables: [run.target_table] } });

    await open(page, "/wrangles");
    const card = page.getByRole("list", { name: "Wrangles" }).getByRole("listitem").filter({ has: page.getByRole("heading", { name: NAME }) });
    await expect(card).toContainText("City names in capitals.");
    await expect(card).toContainText("1 step on rides");
    await expect(card).toContainText("Last run done");
    await expect(card.getByRole("link", { name: "e2e wrangles flow" })).toHaveAttribute("href", `/flows/${flow.id}`);

    // The refresh is followed to its end without leaving the page.
    const started = page.waitForResponse((r) => r.url().endsWith("/api/schedules/run-now"));
    await card.getByRole("button", { name: "Refresh now" }).click();
    const again = await (await started).json();
    expect(again.id).toBeGreaterThan(run.id);
    await expect(async () => {
      const w = (await (await api.get("/api/wrangles")).json()).find((x: { table: string }) => x.table === run.target_table);
      expect(w.last_run).toMatchObject({ id: again.id, state: "succeeded" });
    }).toPass({ timeout: RUN });
    await expect(card).toContainText("Last run done", { timeout: 15_000 });

    await card.getByRole("button", { name: "Schedule", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: `Schedule ${NAME}` });
    await dialog.getByRole("button", { name: "Schedule refresh…" }).click();
    await dialog.getByRole("button", { name: /^Save/ }).click();
    await expect(dialog.getByRole("button", { name: "Change" })).toBeVisible();
    await dialog.getByRole("button", { name: "Close" }).click();
    await expect(card).toContainText(/Every (hour|day)/);
    await card.getByRole("link", { name: "Data set" }).click();
    await expect(page.getByRole("region", { name: "Quick look" })).toContainText(NAME);
    await api.delete(`/api/flows/${flow.id}`);
  });
});
