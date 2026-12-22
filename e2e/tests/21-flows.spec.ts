import type { APIRequestContext, Page } from "@playwright/test";
import { citiesId, isBigQuery, ridesId } from "../env";
import { enc, expect, open, test, waitReady } from "../fixtures";

/** Long enough for a wrangle to run in Dataform. */
const RUN = isBigQuery ? 540_000 : 30_000;

async function publish(api: APIRequestContext, source: string, steps: object[], name: string): Promise<string> {
  const res = await api.post(`/api/datasets/${enc(source)}/transform/create`, { data: { steps, name } });
  expect(res.ok(), await res.text()).toBeTruthy();
  let run = await res.json();
  await expect(async () => {
    run = await (await api.get(`/api/transform-runs/${run.id}`)).json();
    expect(run.state, run.error).not.toBe("running");
  }).toPass({ timeout: RUN });
  expect(run.state, run.error).toBe("succeeded");
  await waitReady(api, run.target_table);
  return run.target_table;
}

const upper = (attribute: string) => ({ kind: "case", attribute, params: { mode: "upper" } });

test.describe.configure({ mode: "serial" });

test.describe("Flows", () => {
  let url = "";
  const node = (page: Page, name: string) => page.getByRole("button", { name: new RegExp(`^Wrangle ${name}(,|$)`) });
  const panel = (page: Page, name: string) => page.getByRole("complementary", { name: `Details of ${name}` });

  test("FLW-01 the Flows tab makes a flow and adds published wrangles, in the order of their data", async ({ page, api }) => {
    test.setTimeout(RUN * 3);
    await Promise.all([waitReady(api, ridesId), waitReady(api, citiesId)]);
    const [rides] = await Promise.all([
      publish(api, ridesId, [upper("city")], "e2e_flow_rides"),
      publish(api, citiesId, [upper("city")], "e2e_flow_cities"),
    ]);
    // Reads the first output, so it has to follow it.
    await publish(api, rides, [upper("car")], "e2e_flow_cars");

    await open(page, "/");
    await page.getByRole("button", { name: /^Flows/ }).click();
    await expect(page).toHaveURL(/\/flows$/);
    await page.getByRole("button", { name: "Flow", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "New flow" });
    await dialog.getByLabel("Name").fill("Nightly rides");
    await dialog.getByRole("button", { name: "Create flow" }).click();
    await expect(page).toHaveURL(/\/flows\/\d+$/);
    url = new URL(page.url()).pathname;
    await expect(page.getByRole("button", { name: "Run now" })).toBeDisabled();

    await page.getByRole("button", { name: "Add wrangles" }).first().click();
    const add = page.getByRole("dialog", { name: "Add wrangles" });
    for (const n of ["e2e_flow_cars", "e2e_flow_rides", "e2e_flow_cities"]) await add.getByRole("checkbox", { name: n }).check();
    await add.getByRole("button", { name: "Add 3" }).click();
    await expect(add).toBeHidden();
    await node(page, "e2e_flow_cars").click();
    const cars = panel(page, "e2e_flow_cars");
    await expect(cars.getByRole("checkbox", { name: "e2e_flow_rides" })).toBeChecked();
    await expect(cars.getByRole("checkbox", { name: "e2e_flow_cities" })).not.toBeChecked();
    await expect(page.locator(".flow-line.order")).toHaveCount(0);
    // The one that comes first cannot also wait for the one after it.
    await node(page, "e2e_flow_rides").click();
    await expect(panel(page, "e2e_flow_rides").getByRole("checkbox", { name: "e2e_flow_cars" })).toBeDisabled();
  });

  test("FLW-02 a wrangle can wait for others, by a line or by ticking them", async ({ page }) => {
    await open(page, url);
    // Draw a line from the output of one to the ring of another.
    await page.getByRole("button", { name: "Output e2e_flow_cars" }).scrollIntoViewIfNeeded();
    const from = (await page.getByRole("button", { name: "Output e2e_flow_cars" }).boundingBox())!;
    const to = (await node(page, "e2e_flow_cities").boundingBox())!;
    await page.mouse.move(from.x + 13, from.y + 13);
    await page.mouse.down();
    await page.mouse.move(to.x + 60, to.y + 40, { steps: 4 });
    await page.mouse.move(to.x + 25, to.y + 25, { steps: 4 });
    await page.mouse.up();
    await expect(page.locator(".flow-line.order")).toHaveCount(1);
    await node(page, "e2e_flow_cities").click();
    const p = panel(page, "e2e_flow_cities");
    await expect(p).toContainText("Starts when e2e_flow_cars has finished.");
    await p.getByRole("button", { name: "Wait for all others" }).click();
    await expect(p).toContainText("Starts when all 2 have finished.");
    await expect(page.locator(".flow-line.order")).toHaveCount(2);
    // Two can start together after one finishes.
    await p.getByRole("checkbox", { name: "e2e_flow_cars" }).uncheck();
    await expect(p).toContainText("Starts when e2e_flow_rides has finished.");
    await page.reload();
    await expect(page.locator(".flow-line.order")).toHaveCount(1);
  });

  test("FLW-03 Run now runs the wrangles in order and records the run", async ({ page }) => {
    test.setTimeout(RUN * 2);
    await open(page, url);
    await page.getByRole("button", { name: "Run now" }).click();
    const runs = page.getByRole("table", { name: "Runs" });
    await expect(runs.locator("tbody tr")).toHaveCount(1);
    await expect(runs.locator("tbody tr").first()).toContainText("Done", { timeout: RUN });
    for (const n of ["rides", "cars", "cities"]) await expect(node(page, `e2e_flow_${n}`)).toHaveAccessibleName(`Wrangle e2e_flow_${n}, done`);
    await expect(page.getByRole("button", { name: "Run now" })).toBeEnabled();
  });

  test("FLW-04 a flow can run on a schedule", async ({ page }) => {
    await open(page, url);
    await page.getByRole("button", { name: "Schedule" }).click();
    const box = page.getByRole("region", { name: "Flow schedule" });
    await box.getByLabel("Repeat").selectOption("weekly");
    await box.getByLabel("Day").selectOption({ label: "Friday" });
    await box.getByLabel("Time").fill("07:30");
    await box.getByRole("button", { name: "Save" }).click();
    await expect(page.locator(".flow-when")).toContainText("Every Friday at 07:30");
    await expect(page.locator(".flow-when")).toContainText("Next run: Fri");
    await open(page, "/flows");
    await expect(page.getByRole("listitem").filter({ hasText: "Nightly rides" })).toContainText("Every Friday at 07:30");
    await open(page, url);
    await page.getByRole("button", { name: "Schedule" }).click();
    await box.getByLabel("Repeat").selectOption("off");
    await box.getByRole("button", { name: "Save" }).click();
    await expect(page.locator(".flow-when")).toContainText("Not scheduled");
  });

  test("FLW-05 the diagram shows which wrangle failed and why, and which were skipped", async ({ page }) => {
    // The server's part, that nothing runs after a failure, is in backend/tests/test_flows.py.
    await page.route("**/api/flows/*", async (route) => {
      if (route.request().method() !== "GET") return route.continue();
      const flow = await (await route.fetch()).json();
      const bad = flow.steps.find((s: { name: string }) => s.name === "e2e_flow_rides").table;
      flow.runs[0].state = "failed";
      flow.runs[0].error = "e2e_flow_rides failed";
      for (const s of flow.runs[0].steps) Object.assign(s, s.table === bad ? { state: "failed", error: "Table not found" } : { state: "skipped" });
      return route.fulfill({ json: flow });
    });
    await open(page, url);
    await expect(node(page, "e2e_flow_cars")).toHaveAccessibleName("Wrangle e2e_flow_cars, skipped");
    await node(page, "e2e_flow_rides").click();
    await expect(panel(page, "e2e_flow_rides")).toContainText("Table not found");
  });

  test("FLW-06 a flow can be renamed, described, changed and deleted", async ({ page, api }) => {
    await open(page, url);
    await page.getByRole("button", { name: "Nightly rides" }).click();
    await page.getByLabel("Name").fill("Morning rides");
    await page.getByLabel("Name").press("Enter");
    await expect(page.getByRole("heading", { name: "Morning rides" })).toBeVisible();
    await page.getByRole("button", { name: "Add a description…" }).click();
    await page.getByLabel("Description").fill("Refreshes the ride tables.");
    await page.getByLabel("Description").press("Enter");
    await node(page, "e2e_flow_cities").click();
    await panel(page, "e2e_flow_cities").getByRole("button", { name: "Remove from flow" }).click();
    await expect(node(page, "e2e_flow_cities")).toHaveCount(0);
    await page.reload();
    await expect(page.getByText("Refreshes the ride tables.")).toBeVisible();
    await expect(node(page, "e2e_flow_cars")).toBeVisible();
    await page.getByRole("button", { name: "More" }).click();
    await page.getByRole("menuitem", { name: "Delete flow" }).click();
    await expect(page).toHaveURL(/\/flows$/);
    await expect(page.getByText("Morning rides")).toHaveCount(0);
    // The data sets stay. Take them out, so other tests see the Library as it was.
    const { items } = await (await api.get("/api/datasets")).json();
    const mine = items.map((d: { id: string }) => d.id).filter((id: string) => id.includes("e2e_flow_"));
    expect(mine).toHaveLength(3);
    await api.post("/api/datasets/remove", { data: { ids: mine } });
  });
});
