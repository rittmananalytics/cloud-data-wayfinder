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
