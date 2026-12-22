import type { APIRequestContext } from "@playwright/test";
import { apiURL, citiesId, ridesId, seed } from "../env";
import { expect, open, test, waitReady } from "../fixtures";

// Signing an assistant in with Google is covered by the backend tests (tests/test_mcp.py).
// Here sign-in is off, so an assistant on this computer connects without it.

/** Call the MCP server the way an assistant does. */
async function rpc(api: APIRequestContext, method: string, params: object) {
  return api.post("/mcp", {
    data: { jsonrpc: "2.0", id: 1, method, params },
    headers: { Accept: "application/json, text/event-stream", "MCP-Protocol-Version": "2025-11-25" },
  });
}

async function call(api: APIRequestContext, name: string, args: object) {
  const { result } = await (await rpc(api, "tools/call", { name, arguments: args })).json();
  expect(result.isError ?? false, result.content[0].text).toBe(false);
  return JSON.parse(result.content[0].text);
}

test.describe.serial("AI assistants", () => {
  let dashboard = "";
  let made = "";

  test.afterAll(async ({ playwright }) => {
    const api = await playwright.request.newContext({ baseURL: apiURL });
    await api.put("/api/admin/settings", { data: { values: { mcp: null } } });
    await api.put(`/api/datasets/${encodeURIComponent(citiesId)}/transform`, { data: { steps: [] } });
    if (dashboard) await api.delete(`/api/projects/${dashboard}`);
    // MCP-05 deletes this. If it failed, the data set must not reach the tests that follow.
    if (made) await api.post("/api/datasets/remove", { data: { ids: [made] } });
    await api.dispose();
  });

  test("MCP-01 assistants cannot connect until an administrator turns it on", async ({ page, api }) => {
    expect((await rpc(api, "tools/list", {})).status()).toBe(404);
    await open(page, "/assistants");
    await expect(page.getByText("The connection for AI assistants is off.")).toBeVisible();
    await page.getByRole("button", { name: "User" }).click();
    await expect(page.getByRole("menuitem", { name: "AI assistants" })).toHaveCount(0);

    await open(page, "/admin");
    const section = page.getByRole("region", { name: "AI assistants" });
    await section.getByRole("tab", { name: "On" }).click();
    await page.getByRole("button", { name: "Save settings" }).click();
    await expect(page.getByRole("status")).toContainText("Settings saved");
    await expect(section).toContainText("/mcp");
    expect((await rpc(api, "tools/list", {})).status()).toBe(200);
  });

  test("MCP-02 the assistants page gives the address to connect to", async ({ page }) => {
    await open(page, "/");
    await page.getByRole("button", { name: "User" }).click();
    await page.getByRole("menuitem", { name: "AI assistants" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "AI assistants" })).toBeVisible();
    await expect(page.getByLabel("Address", { exact: true })).toContainText(/^http.*\/mcp$/);
    await expect(page.getByText("Sign-in is off, so only assistants on this computer can connect")).toBeVisible();
  });

  test("MCP-03 an assistant wrangles a data set, and the steps show in Wrangle", async ({ page, api }) => {
    await waitReady(api, citiesId);
    await call(api, "add_steps", {
      data_set: citiesId, steps: [{ kind: "case", attribute: "city", params: { mode: "upper" } }],
    });
    await open(page, `/datasets/${encodeURIComponent(citiesId)}/wrangle`);
    const steps = page.locator(".script-steps > li");
    await expect(steps).toHaveCount(1);
    await expect(page.locator(".data-grid tbody")).toContainText("LONDON");
  });

  test("MCP-04 an assistant builds a dashboard that opens in Wayfinder", async ({ page, api }) => {
    await waitReady(api, ridesId);
    const made = await call(api, "create_dashboard", {
      name: "E2E assistant", data_sets: [ridesId],
      items: [
        { type: "numbers", data_set: ridesId, title: "Rides" },
        { type: "chart", data_set: ridesId, title: "Rides by city", group_by: [{ column: "city" }] },
      ],
    });
    dashboard = made.id;
    await open(page, `/dashboards/${dashboard}`);
    const item = page.getByRole("region", { name: "Rides by city", exact: true });
    await expect(item).toBeVisible();
    await expect(item).toContainText("London");
    await expect(page.locator(".metric-value").first()).toHaveText(seed.rides.toLocaleString("en-GB"));
  });

  test("MCP-05 an assistant deletes a dashboard and a published data set, but not one in use or a source table", async ({ page, api }) => {
    test.setTimeout(240_000);
    let run = await call(api, "publish_data_set", { data_set: citiesId, name: "e2e_assistant_cities" });
    while (run.state === "running") run = await call(api, "publish_status", { run: run.run });
    expect(run.state, run.error).toBe("succeeded");
    made = run.data_sets[0].id;
    await waitReady(api, made);
    const d = await call(api, "create_dashboard", { name: "E2E to delete", data_sets: [made] });

    const refused = await (await rpc(api, "tools/call", { name: "delete_published_data_sets", arguments: { data_sets: [made] } })).json();
    expect(refused.result.isError).toBe(true);
    expect(refused.result.content[0].text).toContain("the dashboard E2E to delete");
    const source = await (await rpc(api, "tools/call", { name: "delete_published_data_sets", arguments: { data_sets: [ridesId] } })).json();
    expect(source.result.content[0].text).toContain("not published from Wayfinder");

    await call(api, "delete_dashboard", { dashboard: d.id });
    expect((await call(api, "delete_published_data_sets", { data_sets: [made] })).tables_deleted).toEqual([made]);
    await open(page, "/dashboards");
    await expect(page.getByText("E2E assistant").first()).toBeVisible();
    await expect(page.getByText("E2E to delete")).toHaveCount(0);
    // The table has gone, so it cannot be added again.
    const again = await (await rpc(api, "tools/call", { name: "add_tables", arguments: { tables: [made] } })).json();
    expect(again.result.isError).toBe(true);
  });

  test("MCP-06 the server gives assistants its skills", async ({ page, api }) => {
    const version = "2026-07-28";
    const res = await api.post("/mcp", {
      data: { jsonrpc: "2.0", id: 1, method: "skills/list", params: { _meta: {
        "io.modelcontextprotocol/protocolVersion": version, "io.modelcontextprotocol/clientCapabilities": {},
        "io.modelcontextprotocol/clientInfo": { name: "e2e", version: "1" } } } },
      headers: { Accept: "application/json, text/event-stream", "MCP-Protocol-Version": version, "Mcp-Method": "skills/list" },
    });
    const names = (await res.json()).result.skills.map((s: { frontmatter: { name: string } }) => s.frontmatter.name).sort();
    expect(names).toEqual(["publish-dashboard-externally", "use-wayfinder"]);
    expect((await call(api, "read_skill", {})).text).toContain("# Use Wayfinder");
    await open(page, "/assistants");
    const listed = page.getByRole("region", { name: "Skills" });
    for (const name of names) await expect(listed).toContainText(name);
  });
});
