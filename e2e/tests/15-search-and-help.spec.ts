import { citiesId, ridesId } from "../env";
import { enc, expect, open, test, waitReady } from "../fixtures";

test.describe("Search, addresses and help", () => {
  test("SCH-01 search finds columns, data sets and dashboards from any page", async ({ page, api }) => {
    await waitReady(api, citiesId);
    await waitReady(api, ridesId);
    const made = await (await api.post("/api/projects", { data: { name: "Citizen city review", dataset_ids: [citiesId] } })).json();
    await open(page, "/dashboards");
    await page.keyboard.press("Control+k");
    const dialog = page.getByRole("dialog", { name: "Search" });
    const box = dialog.getByRole("combobox", { name: "Search" });
    const results = dialog.getByRole("listbox", { name: "Results" });
    await box.fill("citi");
    await expect(results.getByRole("region", { name: "Dashboards", exact: true }).getByRole("option", { name: /^Citizen city review/ })).toBeVisible();
    const cities = results.getByRole("region", { name: "Data sets", exact: true }).getByRole("option", { name: /^cities/ });
    await expect(cities.locator("mark").first()).toHaveText("citi");
    // A dashboard filter shows the dashboards that use the data set.
    await results.getByRole("region", { name: "Filter dashboards" }).getByRole("option", { name: /^cities/ }).click();
    await expect(page).toHaveURL(/\/dashboards\?dataset=/);
    await expect(page.getByRole("link", { name: "Citizen city review" }).first()).toBeVisible();

    // The keyboard moves through the results, and Enter opens one.
    await page.keyboard.press("Control+k");
    await box.fill("cities");
    await expect(cities).toBeVisible();
    for (let i = 0; i < 20 && (await cities.getAttribute("aria-selected")) !== "true"; i += 1) await box.press("ArrowDown");
    await box.press("Enter");
    await expect(dialog).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp(`/datasets/${enc(citiesId).replace(/\./g, "\\.")}/analyze`));
    await api.delete(`/api/projects/${made.id}`);
  });

  test("SCH-02 a search can continue in the Library", async ({ page }) => {
    await open(page, "/");
    await page.getByRole("button", { name: "Search or ask" }).click();
    await page.getByRole("combobox", { name: "Search" }).fill("rides");
    await page.getByRole("option", { name: /^Search the Library/ }).click();
    await expect(page).toHaveURL(/\?q=rides/);
    await expect(page.getByRole("button", { name: "rides", exact: true })).toBeVisible();
  });

  test("SCH-03 addresses from version 1 open the page that replaced them", async ({ page, api }) => {
    await waitReady(api, ridesId);
    const r = enc(JSON.stringify([{ attribute: "car", op: "in", values: ["Exec"] }]));
    await open(page, `/datasets/${enc(ridesId)}/explore?r=${r}`);
    await expect(page).toHaveURL(/\/analyze\?r=/);
    await open(page, `/datasets/${enc(ridesId)}/transform`);
    await expect(page).toHaveURL(/\/wrangle$/);
    await open(page, "/?tab=projects");
    await expect(page).toHaveURL(/\/dashboards$/);
    const made = await (await api.post("/api/projects", { data: { name: "E2E old address", dataset_ids: [ridesId] } })).json();
    await open(page, `/projects/${made.id}`);
    await expect(page).toHaveURL(new RegExp(`/dashboards/${made.id}`));
    await expect(page.getByRole("heading", { level: 1, name: "E2E old address" })).toBeVisible();
    await api.delete(`/api/projects/${made.id}`);
  });

  test("HLP-01 the user guide opens at the page for the current screen", async ({ page, api }) => {
    await waitReady(api, ridesId);
    const body = page.locator(".help-body");
    for (const [path, title] of [["/", "Library"], [`/datasets/${enc(ridesId)}/analyze`, "Analyze"],
      [`/datasets/${enc(ridesId)}/wrangle`, "Wrangle"], ["/dashboards", "Dashboards"], ["/assistants", "AI assistants"], ["/admin", "Administration"]]) {
      await open(page, path);
      await page.getByRole("banner").getByRole("link", { name: "User guide" }).click();
      await expect(body.getByRole("heading", { level: 1, name: title })).toBeVisible();
    }
    // The contents list every page.
    const nav = page.getByRole("navigation", { name: "User guide" });
    for (const name of ["Contents", "Getting started", "Filters", "Library", "Analyze", "Insights", "Wrangle", "Dashboards", "Sharing",
      "Embedding", "AI assistants", "Language model", "Administration", "Fixing problems"]) {
      await expect(nav.getByRole("link", { name, exact: true }).first()).toBeVisible();
    }
  });

  test("HLP-02 every link and picture in the guide works", async ({ page }) => {
    await open(page, "/help");
    const nav = page.getByRole("navigation", { name: "User guide" });
    const pages = await nav.locator("> div > a").evaluateAll((links) => links.map((a) => a.getAttribute("href")!));
    const anchors = new Set<string>();
    const links: string[] = [];
    const broken: string[] = [];
    for (const p of pages) {
      await page.goto(p);
      await page.locator(".help-body h1").waitFor();
      const found = await page.locator(".help-body").evaluate(async (el) => {
        await Promise.all([...el.querySelectorAll("img")].map((i) => i.decode().catch(() => undefined)));
        return {
          ids: [...el.querySelectorAll("[id]")].map((x) => x.id),
          links: [...el.querySelectorAll("a")].map((a) => a.getAttribute("href")!),
          noPicture: [...el.querySelectorAll("img")].filter((i) => !i.naturalWidth).map((i) => i.alt),
        };
      });
      anchors.add(p);
      found.ids.forEach((id) => anchors.add(`${p}#${id}`));
      links.push(...found.links.filter((l) => !/^https?:/.test(l)).map((l) => (l.startsWith("#") ? p + l : l)));
      broken.push(...found.noPicture.map((alt) => `${p}: picture "${alt}"`));
    }
    broken.push(...links.filter((l) => !anchors.has(l)));
    expect(broken).toEqual([]);
  });

  test("HLP-03 the guide can be searched, and pages from version 1 move", async ({ page }) => {
    await open(page, "/help");
    await page.getByRole("searchbox", { name: "Search the guide" }).fill("google sheets");
    const results = page.getByRole("region", { name: "Search results" });
    await results.getByRole("link").first().click();
    await expect(page.locator(".help-body")).toContainText("Google Sheets");
    await open(page, "/help/transform");
    await expect(page).toHaveURL(/\/help\/wrangle$/);
  });

  test("AUTH-01 the sign-in page offers Google sign-in", async ({ page }) => {
    await page.route("**/api/me", (r) => r.fulfill({ json: { auth: "google", user: null, llm: false } }));
    await open(page, "/");
    await expect(page.getByRole("heading", { name: "Find your way around your data" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Sign in with Google" })).toHaveAttribute("href", "/api/auth/login");
    await expect(page.getByRole("link", { name: "Source code on GitHub" })).toHaveAttribute("href", "https://github.com/rittmananalytics/cloud-data-wayfinder");
  });
});
