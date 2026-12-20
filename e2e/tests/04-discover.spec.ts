import type { Page } from "@playwright/test";
import { citiesId, ridesId, seed } from "../env";
import { enc, expect, open, test } from "../fixtures";

const frame = (page: Page, title: string) => page.getByRole("region", { name: title, exact: true });
const summaryValue = (page: Page) => frame(page, "Summary").locator(".metric-value").first();
const n = (v: number) => v.toLocaleString("en-GB");
let projectUrl = "";

async function addComponent(page: Page, type: string, setup: (dialog: import("@playwright/test").Locator) => Promise<void>) {
  await page.getByRole("button", { name: "Add component" }).click();
  const dialog = page.getByRole("dialog", { name: "Add component" });
  await dialog.getByRole("radio", { name: new RegExp(`^${type}`) }).click();
  await setup(dialog);
  await dialog.getByRole("button", { name: "Add to page" }).click();
  await expect(dialog).toHaveCount(0);
}

test.describe.serial("Discover", () => {
  test("DSC-01 a new project from the Catalog starts with a summary and a results table", async ({ page }) => {
    await open(page, "/?tab=projects");
    await page.getByRole("button", { name: "Project", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "New project" });
    await dialog.getByLabel("First data set").selectOption(ridesId);
    await dialog.getByLabel("Name").fill("E2E rides project");
    await dialog.getByRole("button", { name: "Create project" }).click();
    await expect(page).toHaveURL(/\/projects\/\d+/);
    projectUrl = new URL(page.url()).pathname;
    await expect(page.locator(".project-name h1")).toHaveText("E2E rides project");
    await expect(summaryValue(page)).toHaveText(n(seed.rides));
    await expect(frame(page, "Records")).toContainText(`of ${n(seed.rides)} records`);
  });

  test("DSC-02 the project is listed in the Catalog and in the data set's quick look", async ({ page }) => {
    await open(page, "/?tab=projects");
    const card = page.locator(".project-card", { hasText: "E2E rides project" });
    await expect(card).toContainText("1 page · 1 data set");
    await page.getByRole("button", { name: /Data Sets/ }).click();
    await page.locator("article.card", { has: page.locator("h3", { hasText: /^rides$/ }) }).first().click();
    await expect(page.getByRole("region", { name: "Quick look" })).toContainText("E2E rides project");
  });

  test("DSC-03 a chart component is added and clicking a bar refines the whole page", async ({ page }) => {
    await open(page, projectUrl);
    await addComponent(page, "Chart", async (d) => {
      await d.getByLabel("Title").fill("Rides by city");
      await d.getByRole("combobox", { name: "Attribute 1" }).selectOption("city");
    });
    const chart = frame(page, "Rides by city");
    await expect(chart.locator("svg").first()).toBeVisible();
    await chart.locator(".pickable").first().click();
    await expect(page.locator(".refine-chip")).toHaveCount(1);
    await expect(summaryValue(page)).not.toHaveText(n(seed.rides));
    await expect(page).toHaveURL(/r=/);
    // The refinement is kept in the URL.
    await page.reload();
    await expect(page.locator(".refine-chip")).toHaveCount(1);
    await page.getByRole("button", { name: "Clear all" }).click();
    await expect(summaryValue(page)).toHaveText(n(seed.rides));
  });

  test("DSC-04 the Refine By panel refines by a value", async ({ page }) => {
    await open(page, projectUrl);
    const panel = page.locator(".refine-by");
    await panel.getByRole("textbox", { name: "Find an attribute" }).fill("car");
    const facet = panel.locator(".facet", { has: page.locator(".facet-name", { hasText: /^car$/ }) });
    if ((await facet.locator(".facet-title").getAttribute("aria-expanded")) !== "true") await facet.locator(".facet-title").click();
    await facet.locator(".facet-value", { hasText: "Exec" }).click();
    await expect(summaryValue(page)).toHaveText(n(seed.cars.Exec));
    await expect(frame(page, "Records")).toContainText(`of ${n(seed.cars.Exec)} records`);
    await page.getByRole("button", { name: "Remove refinement on car" }).click();
    await expect(summaryValue(page)).toHaveText(n(seed.rides));
  });

  test("DSC-05 the results table sorts and pages", async ({ page }) => {
    await open(page, projectUrl);
    const table = frame(page, "Records");
    await expect(table).toContainText(`of ${n(seed.rides)} records`);
    const first = await table.locator("tbody tr").first().innerText();
    await table.getByRole("button", { name: "Next" }).click();
    await expect(table.locator("tbody tr").first()).not.toHaveText(first);
    await table.getByRole("button", { name: "Previous" }).click();
    await table.locator("thead th", { hasText: "price" }).click();
    await expect(table.locator("tbody tr").first()).toBeVisible();
  });

  test("DSC-06 a pivot table cell refines the page", async ({ page }) => {
    await open(page, projectUrl);
    await addComponent(page, "Pivot table", async (d) => {
      await d.getByLabel("Title").fill("City by car");
      await d.locator("label", { hasText: /^Rows/ }).locator("select").selectOption("city");
      await d.locator("label", { hasText: /^Columns/ }).locator("select").selectOption("car");
    });
    const pivot = frame(page, "City by car");
    await expect(pivot.locator("tbody tr", { hasText: "London" })).toContainText("120");
    await pivot.locator("tbody tr", { hasText: "Leeds" }).locator("td.pickable-cell").first().click();
    await expect(page.locator(".refine-chip").first()).toBeVisible();
    await expect(summaryValue(page)).toHaveText("45");
    await page.getByRole("button", { name: "Clear all" }).click();
  });

  test("DSC-07 clicking a tag cloud entry refines the page", async ({ page }) => {
    await open(page, projectUrl);
    await addComponent(page, "Tag cloud", async (d) => {
      await d.getByLabel("Title").fill("Rider notes");
      await d.locator("label", { hasText: /^Attribute/ }).locator("select").selectOption("rider_note");
    });
    const cloud = frame(page, "Rider notes");
    // rider_note has four distinct values, so the cloud shows whole values.
    await cloud.locator(".tag-word", { hasText: /^Friendly driver, clean car$/ }).click();
    await expect(summaryValue(page)).toHaveText("200");
    await page.getByRole("button", { name: "Clear all" }).click();
  });

  test("DSC-08 components can be edited, moved, maximised and removed", async ({ page }) => {
    await open(page, projectUrl);
    await page.getByRole("button", { name: "Edit Rides by city" }).click();
    const dialog = page.getByRole("dialog", { name: "Edit component" });
    await dialog.getByLabel("Title").fill("Rides per city");
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(frame(page, "Rides per city")).toBeVisible();

    const titles = () => page.locator(".frame h3").allInnerTexts();
    const before = await titles();
    const i = before.indexOf("Rides per city");
    await frame(page, "Rides per city").getByRole("button", { name: "Move earlier" }).click();
    await expect.poll(async () => (await titles()).indexOf("Rides per city")).toBe(i - 1);

    await frame(page, "Rides per city").getByRole("button", { name: "Maximise" }).click();
    await expect(page.locator(".frame.maximised")).toBeVisible();
    await page.getByRole("button", { name: "Restore" }).click();
    await expect(page.locator(".frame.maximised")).toHaveCount(0);

    await page.getByRole("button", { name: "Remove Rider notes" }).click();
    await expect(frame(page, "Rider notes")).toHaveCount(0);
    await page.reload();
    await expect(frame(page, "Rider notes")).toHaveCount(0);
    await expect(frame(page, "Rides per city")).toBeVisible();
  });

  test("DSC-09 the page layout and pages can be changed", async ({ page, promptAnswers }) => {
    await open(page, projectUrl);
    await page.locator(".layout-pick select").selectOption("3");
    await page.reload();
    await expect(page.locator(".layout-pick select")).toHaveValue("3");

    promptAnswers.push("Second page");
    await page.getByRole("button", { name: "Add page" }).click();
    await expect(page.locator(".page-toolbar h2")).toHaveText("Second page");
    await expect(page.getByText("This page is empty.")).toBeVisible();
    await page.getByRole("button", { name: "Delete page Second page" }).click();
    await expect(page.getByRole("button", { name: "Delete page Second page" })).toHaveCount(0);
  });

  test("DSC-10 a second data set gets its own components and refinements", async ({ page }) => {
    await open(page, projectUrl);
    await page.getByRole("button", { name: /Data sets \(1\)/ }).click();
    const dialog = page.getByRole("dialog", { name: "Project data sets" });
    await dialog.getByRole("combobox", { name: "Data set to add" }).selectOption(citiesId);
    await dialog.getByRole("button", { name: "Add", exact: true }).click();
    await expect(dialog.getByRole("button", { name: "Remove" })).toHaveCount(2);
    await dialog.getByRole("button", { name: "Close" }).click();
    await addComponent(page, "Map", async (d) => {
      await d.locator("label", { hasText: /^Data set/ }).locator("select").selectOption(citiesId);
      await d.getByLabel("Title").fill("Cities by nation");
      await d.locator("label", { hasText: /^Place or location/ }).locator("select").selectOption("nation");
    });
    await expect(frame(page, "Cities by nation").locator("svg path").first()).toBeVisible();
    // A refinement on rides leaves the cities map unchanged.
    await frame(page, "Rides per city").locator(".pickable").first().click();
    await expect(page.locator(".refine-chip")).toHaveCount(1);
    await expect(frame(page, "Cities by nation").locator(".error")).toHaveCount(0);
    await page.getByRole("button", { name: "Clear all" }).click();
  });

  test("DSC-11 Explore's Add to Discover page puts the scratchpad chart on a project page", async ({ page }) => {
    const s = encodeURIComponent(JSON.stringify({ attributes: ["car", "price"], aggs: { price: "avg" } }));
    await open(page, `/datasets/${enc(ridesId)}/explore?s=${s}`);
    await page.getByRole("button", { name: "Add to Discover page" }).click();
    const dialog = page.getByRole("dialog", { name: "Add chart to a Discover page" });
    await dialog.getByLabel("Chart title").fill("Average price by car");
    await dialog.getByRole("button", { name: "Add to page" }).click();
    await expect(dialog).toContainText("The chart is on the page.");
    await dialog.getByRole("link", { name: "Open the page" }).click();
    await expect(frame(page, "Average price by car").locator("svg").first()).toBeVisible();
  });
});
