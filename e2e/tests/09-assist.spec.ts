import type { Page } from "@playwright/test";
import { citiesId, ridesId, seed } from "../env";
import { enc, expect, open, test, waitReady } from "../fixtures";

// The language-model features are off by default, and the suite does not call a model.
// These tests stand in for the model's answers (the backend tests check how answers are
// validated) and check that the pages use them with the real backend.

async function llmOn(page: Page) {
  await page.route("**/api/me", async (route) => {
    const res = await route.fetch();
    await route.fulfill({ response: res, json: { ...(await res.json()), llm: true } });
  });
}

test.describe("Language-model features", () => {
  test("LLM-01 the features are hidden when no model is set", async ({ page }) => {
    await open(page, "/?view=all");
    await expect(page.getByLabel("Ask a question")).toHaveCount(0);
    await open(page, `/datasets/${enc(citiesId)}/wrangle`);
    await expect(page.locator(".data-grid")).toBeVisible();
    await expect(page.getByLabel("Describe a change")).toHaveCount(0);
  });

  test("LLM-02 Ask opens Analyze with the suggested filters", async ({ page, api }) => {
    await waitReady(api, ridesId);
    await llmOn(page);
    await page.route("**/api/ask", (route) => route.fulfill({
      json: {
        dataset: { id: ridesId, name: "rides" },
        refinements: [{ attribute: "car", op: "in", values: ["Exec"] }],
        labels: ["car is Exec"], attributes: ["price"],
        explanation: "The rides data set has a car column.",
      },
    }));
    await open(page, "/?view=all");
    await page.getByLabel("Ask a question").fill("How many exec rides were there?");
    await page.getByRole("button", { name: "Ask", exact: true }).click();
    await expect(page.getByRole("status")).toContainText("car is Exec");
    await page.getByRole("link", { name: "Analyze rides" }).click();
    await expect(page).toHaveURL(/\/analyze\?r=/);
    await expect(page.locator(".explore-counts strong").first())
      .toHaveText(seed.cars.Exec.toLocaleString("en-GB"));
  });

  test("LLM-03 suggested changes can be added to the steps", async ({ page, api }) => {
    await waitReady(api, citiesId);
    await llmOn(page);
    const step = { kind: "case", attribute: "city", params: { mode: "upper" }, new_attribute: "", condition: [] };
    await page.route("**/transform/assist", (route) => route.fulfill({
      json: { steps: [{ ...step, label: "Upper case city", reason: "same case" }],
        explanation: "Upper-cases the city names.", problems: [] },
    }));
    await open(page, `/datasets/${enc(citiesId)}/wrangle`);
    await page.getByLabel("Describe a change").fill("make city upper case");
    await page.getByRole("button", { name: "Suggest steps" }).click();
    await page.getByRole("button", { name: "Add: Upper case city" }).click();
    await expect(page.locator(".script-steps li")).toHaveCount(1);
    await expect(page.locator(".script-steps li").first()).toContainText("Upper case city");
    // Leave the cities script as it was.
    await api.put(`/api/datasets/${enc(citiesId)}/transform`, { data: { steps: [] } });
  });

  test("LLM-04 a suggested description can be edited and saved", async ({ page, api }) => {
    await llmOn(page);
    await page.route("**/describe", (route) => route.fulfill({
      json: { description: "One row per city.", tags: ["places"], attribute_notes: [] },
    }));
    await open(page, `/?q=cities`);
    await page.locator(".card", { hasText: "cities" }).first().click();
    await page.getByRole("button", { name: /Suggest description/ }).click();
    const box = page.getByLabel("Description");
    await expect(box).toHaveValue("One row per city.");
    await box.fill("One row per city, with its region.");
    await page.getByRole("button", { name: "Save description" }).click();
    // The box closes once the server has the text.
    await expect(box).toHaveCount(0);
    await expect(page.locator(".ql-info")).toContainText("One row per city, with its region.");
    const ds = await (await api.get(`/api/datasets/${enc(citiesId)}`)).json();
    expect(ds.description).toBe("One row per city, with its region.");
  });
});
