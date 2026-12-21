import type { Page } from "@playwright/test";
import { apiURL, citiesId, ridesId, seed } from "../env";
import { addItem, done, editPanel, expect, filtered, frame, number, open, settings, test, trail, waitReady } from "../fixtures";

const n = (v: number) => v.toLocaleString("en-GB");
const count = async (page: Page, title?: string) => Number((await number(page, title).innerText()).replace(/,/g, ""));
const heading = ":scope > .slot > .frame > .frame-head h2";
/** Titles of the items on the page, row by row. */
const rows = (page: Page) => page.locator(".page-grid > .page-row").evaluateAll((els, sel) =>
  els.map((r) => Array.from(r.querySelectorAll(sel)).map((h) => h.textContent ?? "")), heading);
const titles = async (page: Page) => (await rows(page)).flat();

/** Drag an item by its title bar to a point on another one, as fractions of its size. */
async function dragOnto(page: Page, from: string, to: string, fx: number, fy: number) {
  const box = (await frame(page, to).boundingBox())!;
  await frame(page, from).locator(".frame-head").first().dragTo(frame(page, to), { targetPosition: { x: box.width * fx, y: box.height * fy } });
}

/** Choose the type of the chart in the settings. */
const chartType = (page: Page, name: string) => settings(page).getByRole("radio", { name, exact: true }).click();

async function setGroup(page: Page, column: string) {
  await settings(page).getByTitle("Group by").first().click();
  await page.getByRole("list", { name: "Columns to group by" }).getByRole("button", { name: column, exact: true }).click();
}

async function make(playwright: typeof import("@playwright/test"), name: string, datasets: string[]) {
  const api = await (playwright as unknown as { request: typeof import("@playwright/test").request }).request.newContext({ baseURL: apiURL });
  for (const d of datasets) await waitReady(api, d);
  const res = await api.post("/api/projects", { data: { name, dataset_ids: datasets } });
  const id = (await res.json()).id;
  await api.dispose();
  return `/dashboards/${id}`;
}

test.describe.serial("Dashboard charts", () => {
  let url = "";
  test.beforeAll(async ({ playwright }) => { url = await make(playwright as never, "E2E charts", [ridesId]); });

  test("DSH-20 a donut shows each city's share and filters on click", async ({ page }) => {
    await open(page, `${url}?edit=1`);
    await addItem(page, "Chart", "City share");
    await setGroup(page, "city");
    await chartType(page, "Donut");
    await done(page);
    const chart = frame(page, "City share");
    const london = chart.locator("li", { hasText: "London" });
    await expect(london).toContainText(n(seed.ridesByCity.London));
    await expect(london).toContainText("40%");
    // The middle of a slice's box can fall in the hole of the donut, so click the slice itself.
    await chart.locator("path.pickable").first().dispatchEvent("click");
    await expect(number(page)).not.toHaveText(n(seed.rides));
  });

  test("DSH-21 a box plot shows the spread of price for each city", async ({ page }) => {
    await open(page, `${url}?edit=1`);
    await addItem(page, "Chart", "Price spread");
    await setGroup(page, "city");
    await settings(page).getByTitle("Measure").first().click();
    const measure = page.getByRole("dialog", { name: "Measure" });
    await measure.getByRole("button", { name: "Average" }).click();
    await measure.getByRole("list", { name: "Columns to measure" }).getByRole("button", { name: "price" }).click();
    await chartType(page, "Box plot");
    await done(page);
    const chart = frame(page, "Price spread");
    await expect(chart.getByRole("img", { name: "Box plot of price" })).toBeVisible();
    await expect(chart.locator("g.pickable")).toHaveCount(Object.keys(seed.ridesByCity).length);
  });

  test("DSH-22 dragging across a timeline filters to those dates", async ({ page }) => {
    await open(page, `${url}?edit=1`);
    await addItem(page, "Timeline", "Rides over time");
    await done(page);
    const svg = frame(page, "Rides over time").getByRole("img", { name: "Timeline chart" });
    await svg.scrollIntoViewIfNeeded();
    const box = (await svg.boundingBox())!;
    await page.mouse.move(box.x + box.width * 0.3, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.6, box.y + box.height / 2, { steps: 5 });
    await page.mouse.up();
    await expect(trail(page)).toContainText("ride_date");
    await expect.poll(() => count(page)).toBeLessThan(seed.rides);
  });
});

test.describe.serial("Dashboard layout and joined data sets", () => {
  let url = "";
  test.beforeAll(async ({ playwright }) => { url = await make(playwright as never, "E2E layout", [ridesId, citiesId]); });

  test("DSH-23 joining two data sets makes a filter on one apply to the other", async ({ page }) => {
    await open(page, `${url}?edit=1`);
    await editPanel(page).getByRole("button", { name: "Add or join data" }).click();
    const d = page.getByRole("dialog", { name: "Data on this dashboard" });
    // The form starts with the column that both data sets have.
    await expect(d.getByLabel("Column in the first data set")).toHaveValue("city");
    await expect(d.getByLabel("Column in the second data set")).toHaveValue("city");
    await d.getByRole("button", { name: "Join", exact: true }).click();
    await expect(d.getByRole("list", { name: "Joins" })).toContainText("rides");
    await d.getByRole("button", { name: "Done" }).click();

    // Filter cities to Scotland: only Edinburgh's rides are counted.
    await open(page, filtered(url, { [citiesId]: [{ attribute: "nation", op: "in", values: ["Scotland"] }] }));
    await expect.poll(() => count(page)).toBe(seed.ridesByCity.Edinburgh);
    await expect(page.getByRole("group", { name: "Filters on rides" }).or(trail(page)).first()).toContainText("cities where nation");
    await expect(frame(page, "Rows").locator("tbody tr").first()).toContainText("Edinburgh");
  });

  test("DSH-24 Tabs holds several items in one place", async ({ page }) => {
    await open(page, `${url}?edit=1`);
    await addItem(page, "Tabs", "Breakdowns");
    await settings(page).getByLabel("Tab 1 name").fill("By city");
    await settings(page).getByLabel("Tab 2 name").fill("By car");
    const box = frame(page, "Breakdowns");
    await expect(box.getByRole("tab", { name: "By city" })).toHaveAttribute("aria-selected", "true");

    await box.getByRole("tab", { name: "By car" }).click();
    await box.getByRole("button", { name: "Add an item to Breakdowns" }).click();
    await expect(page.getByRole("menuitem", { name: "Tabs" })).toHaveCount(0);
    await page.getByRole("menuitem", { name: "Chart" }).click();
    await settings(page).getByLabel("Title").fill("Rides by car");
    await setGroup(page, "car");
    await expect(frame(page, "Rides by car")).toBeVisible();

    // The chart is in the second tab only, and is still there after a reload.
    await box.getByRole("tab", { name: "By city" }).click();
    await expect(frame(page, "Rides by car")).toHaveCount(0);
    await done(page);
    await page.reload();
    await box.getByRole("tab", { name: "By car" }).click();
    await expect(frame(page, "Rides by car").locator("svg").first()).toBeVisible();
  });

  test("DSH-25 items can be dragged to a new place and into a tab", async ({ page }) => {
    await open(page, `${url}?edit=1`);
    await expect.poll(() => titles(page)).toEqual(["Key numbers", "Rows", "Breakdowns"]);
    // The top half of an item puts the dragged one in a new row above it.
    await dragOnto(page, "Rows", "Key numbers", 0.5, 0.2);
    await expect.poll(() => titles(page)).toEqual(["Rows", "Key numbers", "Breakdowns"]);

    await frame(page, "Key numbers").locator(".frame-head").dragTo(frame(page, "Breakdowns").getByRole("tab", { name: "By city" }));
    await expect.poll(() => titles(page)).toEqual(["Rows", "Breakdowns"]);
    await expect(frame(page, "Breakdowns").getByRole("region", { name: "Key numbers" })).toBeVisible();
    await done(page);
    await page.reload();
    await expect.poll(() => titles(page)).toEqual(["Rows", "Breakdowns"]);
    await expect(frame(page, "Breakdowns").getByRole("region", { name: "Key numbers" })).toBeVisible();
  });

  test("DSH-26 an item dropped beside another shares its row, up to the most in a row", async ({ page }) => {
    await open(page, `${url}?edit=1`);
    const most = editPanel(page).getByRole("tablist", { name: "Most items in a row" });
    const close = () => settings(page).getByRole("button", { name: "Close item settings" }).click();
    await expect.poll(() => rows(page)).toEqual([["Rows"], ["Breakdowns"]]);
    await most.getByRole("tab", { name: "2" }).click();
    const before = (await frame(page, "Rows").boundingBox())!;

    // The right edge of Rows puts Breakdowns beside it, and both shrink to share the row.
    await dragOnto(page, "Breakdowns", "Rows", 0.9, 0.5);
    await expect.poll(() => rows(page)).toEqual([["Rows", "Breakdowns"]]);
    const a = (await frame(page, "Rows").boundingBox())!;
    const b = (await frame(page, "Breakdowns").boundingBox())!;
    expect(Math.abs(a.y - b.y)).toBeLessThan(2);
    expect(b.x).toBeGreaterThan(a.x + a.width - 1);
    expect(a.width).toBeLessThan(before.width * 0.6);
    expect(Math.abs(a.width - b.width)).toBeLessThan(4);

    // The row is full at 2, so a drop on its edge goes above or below it instead.
    await addItem(page, "Numbers", "Count");
    await expect.poll(() => rows(page)).toEqual([["Rows", "Breakdowns"], ["Count"]]);
    await dragOnto(page, "Count", "Rows", 0.05, 0.8);
    await expect.poll(() => rows(page)).toEqual([["Rows", "Breakdowns"], ["Count"]]);

    // The left edge of Count puts Rows beside it, which leaves room in the first row.
    await dragOnto(page, "Rows", "Count", 0.05, 0.5);
    await expect.poll(() => rows(page)).toEqual([["Breakdowns"], ["Rows", "Count"]]);

    // At one in a row the rows split, and stay split.
    await close();
    await most.getByRole("tab", { name: "1" }).click();
    await expect.poll(() => rows(page)).toEqual([["Breakdowns"], ["Rows"], ["Count"]]);
    await most.getByRole("tab", { name: "2" }).click();
    await done(page);
    await page.reload();
    await expect.poll(() => rows(page)).toEqual([["Breakdowns"], ["Rows"], ["Count"]]);
  });

  test("DSH-27 a new item can be dragged from the panel to its place", async ({ page }) => {
    await open(page, `${url}?edit=1`);
    const box = (await frame(page, "Breakdowns").boundingBox())!;
    await editPanel(page).getByRole("button", { name: "Pivot", exact: true })
      .dragTo(frame(page, "Breakdowns"), { targetPosition: { x: box.width / 2, y: 8 } });
    await expect.poll(async () => (await rows(page)).length).toBe(4);
    expect((await rows(page))[1]).toEqual(["Breakdowns"]);
  });
});
