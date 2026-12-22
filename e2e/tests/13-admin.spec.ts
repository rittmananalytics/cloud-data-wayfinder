import { expect, open, test } from "../fixtures";

// Sign-in is off in these tests, so the one local user is an administrator.
// Google sign-in itself is covered by the backend tests (tests/test_users.py).
test.describe.serial("Administration", () => {
  test("ADM-01 an administrator sees the settings, the people and the installation", async ({ page }) => {
    await open(page, "/");
    await page.getByRole("button", { name: "Your account" }).click();
    await expect(page.getByRole("menu")).toContainText("Administrator");
    await page.keyboard.press("Escape");
    await page.getByRole("link", { name: "Administration" }).click();
    await expect(page).toHaveURL(/\/admin$/);
    const nav = page.getByRole("navigation", { name: "Administration sections" });
    for (const name of ["Google Cloud", "Sampling", "Publishing", "Language model", "AI assistants", "Embedding", "People", "Installation"]) {
      await expect(nav.getByRole("button", { name })).toBeVisible();
      await expect(page.getByRole("region", { name })).toHaveCount(1);
    }
    await nav.getByRole("button", { name: "Installation" }).click();
    const installation = page.getByRole("region", { name: "Installation" });
    await expect(installation).toBeInViewport();
    await expect(installation).toContainText("Off (one local user)");
    await expect(page.getByRole("region", { name: "People" }).locator("tbody tr")).toHaveCount(1);
  });

  test("ADM-02 a saved setting stays until it is set back to the installation's value", async ({ page }) => {
    await open(page, "/admin");
    const input = page.getByRole("textbox", { name: "Rows sampled from each table" });
    const original = await input.inputValue();
    const save = page.getByRole("button", { name: "Save changes" });
    await expect(save).toBeDisabled();
    await input.fill("1234");
    await expect(page.getByText("1 unsaved change")).toBeVisible();
    await save.click();
    await expect(page.getByRole("status")).toContainText("Changes saved");
    await page.reload();
    await expect(input).toHaveValue("1234");
    await page.getByRole("button", { name: "Use the installation's value for Rows sampled from each table" }).click();
    await expect(input).toHaveValue(original);
  });

  test("ADM-03 a setting that cannot work is refused with the reason", async ({ page }) => {
    await open(page, "/admin");
    await page.getByRole("textbox", { name: "Rows sampled from each table" }).fill("lots");
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByRole("form", { name: "Settings" }).getByRole("alert")).toContainText(/number/i);
  });

  test("ADM-04 the MCP server's address shows, ready to copy, while the server is on", async ({ page }) => {
    await page.request.put("/api/admin/settings", { data: { values: { mcp: "off" } } });
    await open(page, "/admin");
    const section = page.getByRole("region", { name: "AI assistants" });
    const choice = section.getByRole("tablist", { name: "MCP server" });
    const address = section.getByLabel("Server address");
    await expect(choice).toBeVisible();
    await expect(address).toHaveCount(0);
    await choice.getByRole("tab", { name: "On" }).click();
    await expect(address).toHaveText(/^https?:\/\/.+\/mcp$/);
    await expect(section).toContainText("The address works after you save the changes.");
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByRole("status")).toContainText("Changes saved");
    await expect(section).toContainText("People add this address to their assistant");
    await expect(section.getByRole("button", { name: "Copy" })).toBeVisible();
    await page.reload();
    await expect(address).toBeVisible();
    await choice.getByRole("tab", { name: "Off" }).click();
    await expect(address).toHaveCount(0);
    await page.request.put("/api/admin/settings", { data: { values: { mcp: null } } });
  });
});
