import { test as base, expect, type APIRequestContext, type Page } from "@playwright/test";
import { apiURL } from "./env";

type Fixtures = {
  api: APIRequestContext;
  /** Console errors seen so far. A test fails if any remain at the end, unless it clears them. */
  consoleErrors: string[];
  /** Answers for the next browser prompts, in order. Otherwise prompts get their default. */
  promptAnswers: string[];
};

export const test = base.extend<Fixtures>({
  api: async ({ playwright }, use) => {
    const ctx = await playwright.request.newContext({ baseURL: apiURL });
    await use(ctx);
    await ctx.dispose();
  },
  consoleErrors: async ({}, use) => {
    await use([]);
  },
  promptAnswers: async ({}, use) => {
    await use([]);
  },
  page: async ({ page, consoleErrors, promptAnswers }, use) => {
    page.on("pageerror", (e) => consoleErrors.push(`page error: ${e.message}`));
    page.on("console", (m) => {
      // Failed requests are checked by the tests that expect them.
      if (m.type() === "error" && !m.text().startsWith("Failed to load resource")) {
        consoleErrors.push(`console: ${m.text()}`);
      }
    });
    page.on("dialog", (d) => d.accept(promptAnswers.length ? promptAnswers.shift() : d.defaultValue() || undefined));
    await use(page);
    expect(consoleErrors, "no JavaScript errors in the browser").toEqual([]);
  },
});

export { expect };

/** Wait until a data set has finished profiling. */
export async function waitReady(api: APIRequestContext, id: string, timeoutMs = 120_000) {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const res = await api.get(`/api/datasets/${encodeURIComponent(id)}`);
    if (res.ok()) {
      const ds = await res.json();
      if (ds.status === "ready") return ds;
      if (ds.status === "error") throw new Error(`${id} failed to profile: ${ds.error}`);
    }
    if (Date.now() > end) throw new Error(`${id} not ready after ${timeoutMs} ms`);
    await new Promise((r) => setTimeout(r, 1000));
  }
}

export const enc = encodeURIComponent;

/** Open a page and wait for the network to settle. */
export async function open(page: Page, path: string) {
  await page.goto(path);
  await page.waitForLoadState("networkidle");
}

/** Open a menu button and choose one of its lines. */
export async function menu(page: Page, button: string | RegExp, item: string | RegExp) {
  await page.getByRole("button", { name: button, exact: typeof button === "string" }).click();
  await page.getByRole("menu").getByRole("menuitem", { name: item }).or(page.getByRole("menu").getByRole("menuitemradio", { name: item })).first().click();
}

/** The row of filters on Analyze, Wrangle, or a dashboard's first data set. */
export const trail = (page: Page) => page.getByRole("group", { name: /^Filters on / }).first();

/** The rows and columns that the steps on the Wrangle page give, such as "480 rows, 11 columns". */
export const result = (page: Page) => page.getByRole("complementary", { name: "Steps" }).getByText(/^Result: /);

export const steps = (page: Page) => page.getByRole("list", { name: "Steps in order" }).getByRole("listitem");

/** Choose a tool above the grid on the Wrangle page. */
export const tool = (page: Page, name: string) =>
  page.getByRole("toolbar", { name: "Add a step" }).getByRole("button", { name, exact: true });

/** Open the menu under a column heading on the Wrangle page. */
export async function changeColumn(page: Page, name: string) {
  await page.locator(".data-grid thead").getByRole("button", { name: `Change ${name}`, exact: true }).click();
  return page.getByRole("menu", { name: `Change ${name}`, exact: true });
}

/** The form for a step that changes one column, above the grid. */
export const stepForm = (page: Page, title: string) => page.getByRole("region", { name: title, exact: true });

/** One item on a dashboard, by its title. */
export const frame = (page: Page, title: string) => page.getByRole("region", { name: title, exact: true });

/** The first large number of a Numbers item. */
export const number = (page: Page, title = "Key numbers") => frame(page, title).locator(".number-value").first();

/** The panel beside a dashboard that is being edited. */
export const editPanel = (page: Page) => page.getByRole("complementary", { name: "Edit dashboard" });

/** The settings of the chosen item. */
export const settings = (page: Page) => editPanel(page).getByRole("region", { name: "Item settings" });

/** Add an item at the end of the page, and give it a title. The page must be in edit mode. */
export async function addItem(page: Page, type: string, title: string) {
  await editPanel(page).getByRole("region", { name: "Add to this page" }).getByRole("button", { name: type, exact: true }).click();
  await settings(page).getByLabel("Title").fill(title);
  await expect(frame(page, title)).toBeVisible();
}

/** Leave edit mode once every change is saved. */
export async function done(page: Page) {
  await expect(page.getByText("Changes saved")).toBeVisible();
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await expect(editPanel(page)).toHaveCount(0);
}

/** The address of a dashboard with filters on its data sets. */
export const filtered = (url: string, filters: Record<string, unknown[]>) => `${url}?r=${enc(JSON.stringify(filters))}`;
