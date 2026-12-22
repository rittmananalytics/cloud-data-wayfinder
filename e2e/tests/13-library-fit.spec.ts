import { location, talksURI } from "../env";
import { expect, open, test, waitReady } from "../fixtures";

const overflow = (page: import("@playwright/test").Page) => page.evaluate(() => {
  const m = document.querySelector(".catalog-main")!;
  return { page: document.documentElement.scrollWidth - window.innerWidth, main: m.scrollWidth - m.clientWidth };
});

test("CAT-12 the Library and quick look fit the window, even with long names", async ({ page, request }) => {
  const name = "a_very_long_data_set_name_with_no_spaces_that_would_push_the_card_grid_wider_than_the_window";
  const res = await request.post("/api/datasets/files", { data: { uri: talksURI, format: "csv", name, location } });
  expect(res.ok()).toBeTruthy();
  await waitReady(request, (await res.json()).id);
  for (const width of [1024, 1288, 1440, 2000]) {
    await page.setViewportSize({ width, height: 900 });
    await open(page, "/?view=all");
    expect(await overflow(page)).toEqual({ page: 0, main: 0 });
    // Every card sits inside the panel.
    const outside = await page.evaluate(() => {
      const right = document.querySelector(".catalog-main")!.getBoundingClientRect().right;
      return Array.from(document.querySelectorAll(".card")).filter((c) => c.getBoundingClientRect().right > right).length;
    });
    expect(outside).toBe(0);
    await page.locator(".card", { hasText: name.slice(0, 20) }).first().click();
    await expect(page.locator(".quicklook")).toBeVisible();
    expect(await overflow(page)).toEqual({ page: 0, main: 0 });
    await expect(page.locator(".ql-side").getByText("Analyze", { exact: true })).toBeInViewport();
  }
});
