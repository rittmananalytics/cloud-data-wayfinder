import { citiesId, ridesId } from "../env";
import { enc, expect, open, test } from "../fixtures";

test("CAT-15 the Library opens on recently viewed and most popular data sets, with View all", async ({ page, api }) => {
  // Opening a data set's details counts as a view.
  expect((await api.get(`/api/datasets/${enc(ridesId)}`)).ok()).toBeTruthy();
  expect((await api.get(`/api/datasets/${enc(citiesId)}`)).ok()).toBeTruthy();
  const home = await (await api.get("/api/catalog/home")).json();
  expect(home.recent.slice(0, 2).map((d: { id: string }) => d.id)).toEqual([citiesId, ridesId]);
  expect(home.popular.map((d: { id: string }) => d.id)).toContain(ridesId);

  await open(page, "/");
  const recent = page.getByRole("list", { name: "Recently viewed data sets" });
  await expect(recent.locator("article.card h3").first()).toHaveText("cities");
  await expect(page.getByRole("list", { name: "Most popular data sets" }).locator("article.card h3", { hasText: /^rides$/ })).toBeVisible();

  await page.getByRole("button", { name: "View all data sets" }).click();
  await expect(page).toHaveURL(/view=all/);
  const total = (await (await api.get("/api/datasets")).json()).total;
  await expect(page.getByRole("list", { name: "Data sets" }).locator("article.card")).toHaveCount(total);
  await page.getByRole("button", { name: "Back to overview" }).click();
  await expect(recent).toBeVisible();

  // A search shows the full list of matches, not the overview.
  await open(page, "/?q=rides");
  await expect(page.getByRole("list", { name: "Recently viewed data sets" })).toHaveCount(0);
  await expect(page.getByRole("list", { name: "Data sets" })).toBeVisible();
});
