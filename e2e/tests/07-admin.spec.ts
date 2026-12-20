import { expect, open, test } from "../fixtures";

// Sign-in is off in the E2E suite, so the one local user is an administrator.
// Google sign-in itself is covered by the backend tests (tests/test_users.py).
test.describe.serial("Administration", () => {
  test("ADM-01 the user menu names the administrator and opens Administration", async ({ page }) => {
    await open(page, "/?view=all");
    await page.getByRole("button", { name: "User" }).click();
    const menu = page.getByRole("menu");
    await expect(menu).toContainText("Local user");
    await expect(menu).toContainText("Administrator");
    await menu.getByRole("menuitem", { name: "Administration" }).click();
    await expect(page).toHaveURL(/\/admin$/);
    await expect(page.locator(".admin-info")).toContainText("None (single local user)");
    await expect(page.getByRole("table")).toContainText("local");
  });

  test("ADM-02 a saved setting replaces the default until it is reset", async ({ page }) => {
    await open(page, "/admin");
    const form = page.getByRole("form", { name: "Google Cloud settings" });
    const rows = form.locator("label", { hasText: "Rows sampled from each source table" });
    const input = rows.getByRole("textbox");
    const original = await input.inputValue();
    await input.fill("1234");
    await form.getByRole("button", { name: "Save settings" }).click();
    await expect(page.locator(".notice")).toContainText("Settings saved");
    await page.reload();
    await expect(input).toHaveValue("1234");
    await rows.getByRole("button", { name: "Use default" }).click();
    await expect(input).toHaveValue(original);
    await expect(rows).toContainText("Default");
  });
});
