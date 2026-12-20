import type { Page } from "@playwright/test";
import { citiesId, ridesId, seed } from "../env";
import { expect, open, test, waitReady } from "../fixtures";

const frame = (page: Page, title: string) => page.getByRole("region", { name: title, exact: true });
const count = async (page: Page, title: string) =>
  Number((await frame(page, title).locator(".metric-value").first().innerText()).replace(/,/g, ""));
const titles = (page: Page) => page.locator(".page-grid > .drop-slot > .frame > .frame-head > h3").allInnerTexts();
let projectUrl = "";

test.describe.serial("Discover layout and linked data sets", () => {
  test.beforeAll(async ({ playwright }) => {
    const { apiURL } = await import("../env");
    const api = await playwright.request.newContext({ baseURL: apiURL });
    await waitReady(api, ridesId);
    await waitReady(api, citiesId);
    const res = await api.post("/api/projects", { data: { name: "E2E layout project", dataset_ids: [ridesId, citiesId] } });
    projectUrl = `/projects/${(await res.json()).id}`;
    await api.dispose();
  });

  test("DSC-23 linking two data sets makes a refinement on one refine the other", async ({ page }) => {
    await open(page, projectUrl);
    await page.getByRole("button", { name: /^Data sets/ }).click();
    const d = page.getByRole("dialog", { name: "Project data sets" });
    // The editor suggests the attribute both data sets share.
    await expect(d.getByRole("combobox", { name: "Key in rides" })).toHaveValue("city");
    await expect(d.getByRole("combobox", { name: "Key in cities" })).toHaveValue("city");
    await d.getByRole("button", { name: "Link", exact: true }).click();
    await expect(d.getByRole("list", { name: "Links between data sets" })).toContainText("rides.city");
    await d.getByRole("button", { name: "Close" }).click();

    // Refine cities to Scotland: the rides summary counts only Edinburgh's rides.
    const r = encodeURIComponent(JSON.stringify({ [citiesId]: [{ attribute: "nation", op: "in", values: ["Scotland"] }] }));
    await open(page, `${projectUrl}?r=${r}`);
    await expect.poll(() => count(page, "Summary")).toBe(seed.ridesByCity.Edinburgh);
    await expect(page.locator(".linked-note")).toContainText("rides");
    await expect(frame(page, "Records").locator("tbody tr").first()).toContainText("Edinburgh");
  });

  test("DSC-24 a tabbed container holds components in tabs", async ({ page }) => {
    await open(page, projectUrl);
    await page.getByRole("button", { name: "Add component" }).click();
    const d = page.getByRole("dialog", { name: "Add component" });
    await d.getByRole("radio", { name: /^Container/ }).click();
    await d.getByLabel("Tab 1 title").fill("By city");
    await d.getByLabel("Tab 2 title").fill("By car");
    await d.getByLabel("Title", { exact: true }).fill("Breakdowns");
    await d.getByRole("button", { name: "Add to page" }).click();
    const box = frame(page, "Breakdowns");
    await expect(box.getByRole("tab", { name: "By city" })).toHaveAttribute("aria-selected", "true");

    await box.getByRole("tab", { name: "By car" }).click();
    await box.getByRole("button", { name: "Add component to Breakdowns" }).click();
    const e = page.getByRole("dialog", { name: "Add component" });
    await expect(e.getByRole("radio", { name: /^Container/ })).toHaveCount(0);
    await e.getByRole("radio", { name: /^Chart/ }).click();
    await e.getByRole("combobox", { name: "Attribute 1" }).selectOption("car");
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

  test("DSC-25 components can be dragged to a new place and into a container", async ({ page }) => {
    await open(page, projectUrl);
    expect(await titles(page)).toEqual(["Summary", "Records", "Breakdowns"]);
    await frame(page, "Records").locator(".frame-head").dragTo(frame(page, "Summary"));
    await expect.poll(() => titles(page)).toEqual(["Records", "Summary", "Breakdowns"]);

    // Drag the summary into the first tab of the container.
    await frame(page, "Summary").locator(".frame-head").dragTo(frame(page, "Breakdowns").getByRole("tab", { name: "By city" }));
    await expect.poll(() => titles(page)).toEqual(["Records", "Breakdowns"]);
    await expect(frame(page, "Breakdowns").getByRole("region", { name: "Summary" })).toBeVisible();

    await page.reload();
    await expect.poll(() => titles(page)).toEqual(["Records", "Breakdowns"]);
    await expect(frame(page, "Breakdowns").getByRole("region", { name: "Summary" })).toBeVisible();
  });
});
