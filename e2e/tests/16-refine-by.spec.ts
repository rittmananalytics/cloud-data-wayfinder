import type { Page } from "@playwright/test";
import { ridesId, seed } from "../env";
import { expect, open, test, waitReady } from "../fixtures";

let projectUrl = "";
const n = (v: number) => v.toLocaleString("en-GB");

async function facet(page: Page, name: string) {
  const panel = page.locator(".refine-by");
  await panel.getByRole("textbox", { name: "Find an attribute" }).fill(name);
  const f = panel.locator(".facet", { has: page.locator(".facet-name", { hasText: new RegExp(`^${name}$`) }) });
  if ((await f.locator(".facet-title").getAttribute("aria-expanded")) !== "true") await f.locator(".facet-title").click();
  return f;
}

test.describe.serial("Discover Refine By", () => {
  test.beforeAll(async ({ playwright }) => {
    const { apiURL } = await import("../env");
    const api = await playwright.request.newContext({ baseURL: apiURL });
    await waitReady(api, ridesId);
    const res = await api.post("/api/projects", { data: { name: "E2E refine project", dataset_ids: [ridesId] } });
    projectUrl = `/projects/${(await res.json()).id}`;
    await api.dispose();
  });

  test("DSC-26 a typed range refines numbers and dates; the panel shows records left", async ({ page }) => {
    await open(page, projectUrl);
    const left = page.getByLabel("Records left after refinement");
    await expect(left).toContainText(`${n(seed.rides)} of ${n(seed.rides)} records`);

    const price = await facet(page, "price");
    await price.getByLabel("price from").fill("10");
    await price.getByLabel("price to").fill("20");
    await price.getByRole("button", { name: "Apply" }).click();
    await expect(left).toContainText(`246 of ${n(seed.rides)} records`);
    await expect(page.locator(".refine-chip")).toContainText("price:");

    await price.getByLabel("price range type").selectOption("atleast");
    await price.getByLabel("price from").fill("50");
    await price.getByRole("button", { name: "Apply" }).click();
    await expect(left).toContainText(`120 of ${n(seed.rides)} records`);
    await expect(page.locator(".refine-chip")).toContainText("≥ 50");
    await page.getByRole("button", { name: "Clear refinements on this data set" }).click();
    await expect(left).toContainText(`${n(seed.rides)} of ${n(seed.rides)} records`);

    // Both ends of a date range are included.
    const date = await facet(page, "ride_date");
    await date.getByLabel("ride_date from").fill("2024-03-01");
    await date.getByLabel("ride_date to").fill("2024-03-31");
    await date.getByRole("button", { name: "Apply" }).click();
    await expect(left).toContainText(`53 of ${n(seed.rides)} records`);
    await page.getByRole("button", { name: "Clear refinements on this data set" }).click();
  });

  test("DSC-27 values: filter, select all matches, and a values view for numbers", async ({ page }) => {
    await open(page, projectUrl);
    const left = page.getByLabel("Records left after refinement");
    const city = await facet(page, "city");
    await city.getByLabel("Filter city").fill("e");
    // Manchester, Leeds and Edinburgh contain an "e"; London and Bristol do not.
    await city.getByRole("button", { name: /^Select all 3$/ }).click();
    const { Manchester, Leeds, Edinburgh } = seed.ridesByCity;
    await expect(left).toContainText(`${n(Manchester + Leeds + Edinburgh)} of ${n(seed.rides)} records`);
    await page.getByRole("button", { name: "Clear refinements on this data set" }).click();

    const stars = await facet(page, "stars");
    await stars.getByRole("button", { name: "Values" }).click();
    await expect(stars.locator(".facet-value").first()).toBeVisible();
    await stars.locator(".facet-value").first().click();
    await expect(page.locator(".refine-chip")).toContainText("stars:");
  });
});
