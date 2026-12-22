import type { Page } from "@playwright/test";
import { citiesId, ridesId, seed } from "../env";
import { expect, open, test, waitReady } from "../fixtures";

const frame = (page: Page, title: string) => page.getByRole("region", { name: title, exact: true });
const count = async (page: Page, title: string) =>
  Number((await frame(page, title).locator(".metric-value").first().innerText()).replace(/,/g, ""));
const titles = (page: Page) => page.locator(".page-grid > .page-row > .drop-slot > .frame > .frame-head > h3").allInnerTexts();
/** Titles of the page's components, row by row. */
const rows = (page: Page) => page.locator(".page-grid > .page-row").evaluateAll((els) =>
  els.map((r) => Array.from(r.querySelectorAll(":scope > .drop-slot > .frame > .frame-head > h3")).map((h) => h.textContent ?? "")));
/** Drag a component by its title bar to a point on another one, as fractions of its size. */
async function dragOnto(page: Page, from: string, to: string, fx: number, fy: number) {
  const box = (await frame(page, to).boundingBox())!;
  await frame(page, from).locator(".frame-head").first().dragTo(frame(page, to), { targetPosition: { x: box.width * fx, y: box.height * fy } });
}
let projectUrl = "";

test.describe.serial("Dashboard layout and linked data sets", () => {
  test.beforeAll(async ({ playwright }) => {
    const { apiURL } = await import("../env");
    const api = await playwright.request.newContext({ baseURL: apiURL });
    await waitReady(api, ridesId);
    await waitReady(api, citiesId);
    const res = await api.post("/api/projects", { data: { name: "E2E layout dashboard", dataset_ids: [ridesId, citiesId] } });
    projectUrl = `/dashboards/${(await res.json()).id}`;
    await api.dispose();
  });

  test("DSC-23 linking two data sets makes a filter on one filter the other", async ({ page }) => {
    await open(page, projectUrl);
    await page.getByRole("button", { name: /^Data sets/ }).click();
    const d = page.getByRole("dialog", { name: "Dashboard data sets" });
    // The editor suggests the attribute both data sets share.
    await expect(d.getByRole("combobox", { name: "Key in rides" })).toHaveValue("city");
    await expect(d.getByRole("combobox", { name: "Key in cities" })).toHaveValue("city");
    await d.getByRole("button", { name: "Link", exact: true }).click();
    await expect(d.getByRole("list", { name: "Links between data sets" })).toContainText("rides.city");
    await d.getByRole("button", { name: "Close" }).click();

    // Refine cities to Scotland: the rides summary counts only Edinburgh's rides.
    const r = encodeURIComponent(JSON.stringify({ [citiesId]: [{ attribute: "nation", op: "in", values: ["Scotland"] }] }));
    await open(page, `${projectUrl}?r=${r}`);
    await expect.poll(() => count(page, "Key numbers")).toBe(seed.ridesByCity.Edinburgh);
    await expect(page.locator(".linked-note")).toContainText("rides");
    await expect(frame(page, "Rows").locator("tbody tr").first()).toContainText("Edinburgh");
  });

  test("DSC-24 a tabbed container holds items in tabs", async ({ page }) => {
    await open(page, projectUrl);
    await page.getByRole("button", { name: "Add item", exact: true }).click();
    const d = page.getByRole("dialog", { name: "Add item" });
    await d.getByRole("radio", { name: /^Container/ }).click();
    await d.getByLabel("Tab 1 title").fill("By city");
    await d.getByLabel("Tab 2 title").fill("By car");
    await d.getByLabel("Title", { exact: true }).fill("Breakdowns");
    await d.getByRole("button", { name: "Add to page" }).click();
    const box = frame(page, "Breakdowns");
    await expect(box.getByRole("tab", { name: "By city" })).toHaveAttribute("aria-selected", "true");

    await box.getByRole("tab", { name: "By car" }).click();
    await box.getByRole("button", { name: "Add item to Breakdowns" }).click();
    const e = page.getByRole("dialog", { name: "Add item" });
    await expect(e.getByRole("radio", { name: /^Container/ })).toHaveCount(0);
    await e.getByRole("radio", { name: /^Chart/ }).click();
    await e.getByRole("combobox", { name: "Column 1" }).selectOption("car");
    await e.getByLabel("Title").fill("Rides by car");
    await e.getByRole("button", { name: "Add to page" }).click();
    await expect(frame(page, "Rides by car")).toBeVisible();
    await expect(box.getByRole("tab", { name: /By car \(1\)/ })).toBeVisible();

    // The chart lives in the second tab only, and stays there after a reload.
    await box.getByRole("tab", { name: "By city" }).click();
    await expect(frame(page, "Rides by car")).toHaveCount(0);
    await page.reload();
    await frame(page, "Breakdowns").getByRole("tab", { name: /By car/ }).click();
    await expect(frame(page, "Rides by car").locator("svg").first()).toBeVisible();
  });

  test("DSC-25 items can be dragged to a new place and into a container", async ({ page }) => {
    await open(page, projectUrl);
    expect(await titles(page)).toEqual(["Key numbers", "Rows", "Breakdowns"]);
    // The top half of a component puts the dragged one in a new row above it.
    await dragOnto(page, "Rows", "Key numbers", 0.5, 0.2);
    await expect.poll(() => titles(page)).toEqual(["Rows", "Key numbers", "Breakdowns"]);

    // Drag the summary into the first tab of the container.
    await frame(page, "Key numbers").locator(".frame-head").dragTo(frame(page, "Breakdowns").getByRole("tab", { name: "By city" }));
    await expect.poll(() => titles(page)).toEqual(["Rows", "Breakdowns"]);
    await expect(frame(page, "Breakdowns").getByRole("region", { name: "Key numbers" })).toBeVisible();

    await page.reload();
    await expect.poll(() => titles(page)).toEqual(["Rows", "Breakdowns"]);
    await expect(frame(page, "Breakdowns").getByRole("region", { name: "Key numbers" })).toBeVisible();
  });

  test("DSC-26 an item dropped beside another shares its row, up to the items per row", async ({ page }) => {
    await open(page, projectUrl);
    expect(await rows(page)).toEqual([["Rows"], ["Breakdowns"]]);
    await page.getByLabel("Layout").selectOption("2");
    const before = (await frame(page, "Rows").boundingBox())!;

    // The right edge of Records puts Breakdowns beside it; both shrink to share the row.
    await dragOnto(page, "Breakdowns", "Rows", 0.9, 0.5);
    await expect.poll(() => rows(page)).toEqual([["Rows", "Breakdowns"]]);
    const a = (await frame(page, "Rows").boundingBox())!;
    const b = (await frame(page, "Breakdowns").boundingBox())!;
    expect(Math.abs(a.y - b.y)).toBeLessThan(2);
    expect(b.x).toBeGreaterThan(a.x + a.width - 1);
    expect(a.width).toBeLessThan(before.width * 0.6);
    expect(Math.abs(a.width - b.width)).toBeLessThan(4);

    // The row is full at 2 per row: a drop on an edge of a full row goes above or below it instead.
    await page.getByRole("button", { name: "Add item", exact: true }).click();
    const editor = page.getByRole("dialog", { name: "Add item" });
    await editor.getByRole("radio", { name: /^Numbers/ }).click();
    await editor.getByLabel("Title").fill("Count");
    await editor.getByRole("button", { name: "Add to page" }).click();
    await expect.poll(() => rows(page)).toEqual([["Rows", "Breakdowns"], ["Count"]]);
    await dragOnto(page, "Count", "Rows", 0.05, 0.8);
    await expect.poll(() => rows(page)).toEqual([["Rows", "Breakdowns"], ["Count"]]);

    // The left edge of Count puts Records beside it, leaving room in the first row.
    await dragOnto(page, "Rows", "Count", 0.05, 0.5);
    await expect.poll(() => rows(page)).toEqual([["Breakdowns"], ["Rows", "Count"]]);

    // One per row wraps the rows; the layout is kept after a reload.
    await page.getByLabel("Layout").selectOption("1");
    await expect.poll(() => rows(page)).toEqual([["Breakdowns"], ["Rows"], ["Count"]]);
    await page.getByLabel("Layout").selectOption("2");
    await page.reload();
    await expect.poll(() => rows(page)).toEqual([["Breakdowns"], ["Rows"], ["Count"]]);
  });
});
