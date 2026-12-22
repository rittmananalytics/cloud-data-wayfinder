import { createHmac } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { Page } from "@playwright/test";
import { apiURL, ridesId, seed } from "../env";
import { expect, open, test, waitReady } from "../fixtures";

const n = (v: number) => v.toLocaleString("en-GB");
let url = "";
let embedId = "";
let secret = "";
let code = "";
let server: Server;
/** Another application: a plain web page on its own address. */
let host = "";
let body = "";
let token = () => "";

/** A token as the other application's server would sign it. */
function sign(claims: Record<string, unknown>, key = secret) {
  const part = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");
  const head = `${part({ alg: "HS256", typ: "JWT" })}.${part(claims)}`;
  return `${head}.${createHmac("sha256", key).update(head).digest("base64url")}`;
}
const inAnHour = () => Math.floor(Date.now() / 1000) + 3600;

async function embedForm(page: Page) {
  await page.getByRole("button", { name: "Get embed code" }).click();
  return page.getByRole("form", { name: "Get embed code" });
}

test.describe.serial("Embed", () => {
  test.beforeAll(async ({ playwright }) => {
    server = createServer((req, res) => {
      const isToken = req.url === "/wayfinder-token";
      res.setHeader("Content-Type", isToken ? "text/plain" : "text/html");
      res.end(isToken ? token() : `<!doctype html><title>Intranet</title><h1>Intranet</h1>${body}`);
    });
    await new Promise<void>((ready) => { server.listen(0, "localhost", ready); });
    host = `http://localhost:${(server.address() as AddressInfo).port}`;
    const api = await playwright.request.newContext({ baseURL: apiURL });
    await waitReady(api, ridesId);
    const made = await (await api.post("/api/projects", { data: { name: "E2E embed", dataset_ids: [ridesId] } })).json();
    url = `/dashboards/${made.id}`;
    await api.dispose();
  });
  test.afterAll(async ({ playwright }) => {
    server.close();
    const api = await playwright.request.newContext({ baseURL: apiURL });
    await api.put("/api/admin/settings", { data: { values: { embedding: null, embed_origins: null } } });
    await api.dispose();
  });

  test("EMB-01 embedding is off until an administrator turns it on and lists the sites", async ({ page }) => {
    await open(page, url);
    await expect(page.getByRole("button", { name: "Export" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Embed", exact: true })).toHaveCount(0);

    await open(page, "/admin");
    const section = page.getByRole("region", { name: "Embedding" });
    await section.getByRole("tab", { name: "On" }).click();
    await section.getByLabel("Sites that may show them").fill(host);
    await page.getByRole("button", { name: "Save settings" }).click();
    await expect(page.getByRole("status")).toContainText("Settings saved");
    await open(page, url);
    await page.getByRole("button", { name: "Embed", exact: true }).click();
    await expect(page.getByRole("button", { name: "Get embed code" })).toBeVisible();
  });

  test("EMB-02 a whole dashboard shows in another application, and viewers can filter it", async ({ page }) => {
    await open(page, url);
    await page.getByRole("button", { name: "Embed", exact: true }).click();
    await (await embedForm(page)).getByRole("button", { name: "Create code" }).click();
    const drawer = page.getByRole("dialog", { name: "Embed E2E embed" });
    await expect(drawer).toContainText(`Works on ${host}.`);
    code = await drawer.getByLabel("Code for E2E embed", { exact: true }).innerText();
    expect(code).toMatch(/^<iframe src="http:\/\/localhost:\d+\/embed#t=/);

    body = code;
    await page.goto(host);
    const view = page.frameLocator("iframe");
    await expect(view.getByRole("heading", { name: "E2E embed" })).toBeVisible();
    await expect(view.locator(".metric-value").first()).toHaveText(n(seed.rides));
    await view.locator("td.pickable-cell", { hasText: /^London$/ }).first().click();
    await expect(view.locator(".metric-value").first()).toHaveText(n(seed.ridesByCity.London));
    // Nothing leads from the embedded view into Wayfinder.
    await expect(view.getByRole("banner").getByRole("link")).toHaveCount(0);
  });

  test("EMB-08 the address in the code opens on its own, without a sign-in", async ({ browser }) => {
    const visitor = await browser.newContext();
    const page = await visitor.newPage();
    await page.goto(/src="([^"]+)"/.exec(code)![1]);
    await expect(page.getByRole("heading", { name: "E2E embed" })).toBeVisible();
    await expect(page.locator(".metric-value").first()).toHaveText(n(seed.rides));
    await visitor.close();
  });

  test("EMB-03 one item can be embedded on its own, with a filter that viewers cannot remove", async ({ page }) => {
    const r = encodeURIComponent(JSON.stringify({ [ridesId]: [{ attribute: "car", op: "in", values: ["Exec"] }] }));
    await open(page, `${url}?r=${r}`);
    await page.getByRole("button", { name: "Embed Key numbers" }).click();
    const form = page.getByRole("form", { name: "Get embed code" });
    await expect(form.getByLabel("What to embed").locator("option:checked")).toHaveText("Key numbers");
    await form.getByLabel(/^Always filter by/).check();
    await form.getByLabel("Viewers can filter").uncheck();
    await form.getByRole("button", { name: "Create code" }).click();
    body = await page.locator('pre[aria-label^="Code for "]').innerText();
    await page.goto(host);
    const view = page.frameLocator("iframe");
    await expect(view.locator(".metric-value").first()).toHaveText(n(seed.cars.Exec));
    await expect(view.locator(".frame")).toHaveCount(1);
    await expect(view.getByText("Filtered by")).toHaveCount(0);
  });

  test("EMB-04 a token signed by the other application limits the rows that a viewer sees", async ({ page }) => {
    await open(page, url);
    await page.getByRole("button", { name: "Embed", exact: true }).click();
    const form = await embedForm(page);
    await form.getByRole("tab", { name: "Signed by your server" }).click();
    await form.getByRole("button", { name: "Create code" }).click();
    body = await page.locator('pre[aria-label^="Code for "]').innerText();
    secret = await page.getByLabel("Signing secret", { exact: true }).innerText();
    embedId = /wayfinder-([\w-]+)"/.exec(body)![1];

    token = () => sign({ embed: embedId, exp: inAnHour(), filters: { rides: { city: ["London"] } } });
    await page.goto(host);
    const view = page.frameLocator("iframe");
    await expect(view.locator(".metric-value").first()).toHaveText(n(seed.ridesByCity.London));
    // The frame grows to the height of the dashboard.
    await expect.poll(async () => (await page.locator("iframe").boundingBox())!.height).toBeGreaterThan(450);
  });

  test("EMB-05 a token with the wrong signature or no expiry is refused", async ({ page }) => {
    token = () => sign({ embed: embedId, exp: inAnHour() }, "not-the-secret-that-was-given-to-the-server");
    await page.goto(host);
    const alert = page.frameLocator("iframe").getByRole("alert");
    await expect(alert).toBeVisible();
    await expect(page.frameLocator("iframe").locator(".metric-value")).toHaveCount(0);
    token = () => sign({ embed: embedId });
    await page.goto(host);
    await expect(alert).toBeVisible();
  });

  test("EMB-06 turning an embed off stops it everywhere", async ({ page }) => {
    await open(page, url);
    await page.getByRole("button", { name: "Embed", exact: true }).click();
    const list = page.getByRole("list", { name: "Embeds" });
    await expect(list.getByRole("listitem")).toHaveCount(3);
    await expect(list).toContainText("last shown");
    for (let left = 3; left > 0; left -= 1) {
      await list.getByRole("button", { name: /^Turn off / }).first().click();
      await expect(list.getByRole("listitem")).toHaveCount(left - 1);
    }
    body = code;
    await page.goto(host);
    await expect(page.frameLocator("iframe").getByRole("alert")).toBeVisible();
  });

  test("EMB-07 only the listed sites may show an embedded dashboard", async ({ api }) => {
    const embed = await api.get("/embed");
    expect(embed.headers()["content-security-policy"]).toContain(`frame-ancestors 'self' ${host}`);
    // Every other page refuses to be framed.
    const home = await api.get("/api/health");
    expect(home.headers()["content-security-policy"] ?? "").not.toContain(host);
  });
});
