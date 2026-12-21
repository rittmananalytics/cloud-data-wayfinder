import type { Page } from "@playwright/test";
import { citiesId, ridesId, seed } from "../env";
import { enc, expect, menu, open, steps, test, tool, trail, waitReady } from "../fixtures";

// The language-model features are off by default, and these tests do not call a model.
// They stand in for the model's answers (the backend tests check how answers are
// validated) and check that the pages use them with the real backend.

async function llmOn(page: Page) {
  await page.route("**/api/me", async (route) => {
    const res = await route.fetch();
    await route.fulfill({ response: res, json: { ...(await res.json()), llm: true } });
  });
}

test.describe("Language model", () => {
  test("LLM-01 the features are hidden when no model is set", async ({ page, api }) => {
    await waitReady(api, citiesId);
    await open(page, "/");
    await page.keyboard.press("Control+k");
    await page.getByRole("combobox", { name: "Search" }).fill("how many cities");
    await expect(page.getByRole("option", { name: /^Search the Library/ })).toBeVisible();
    await expect(page.getByRole("option", { name: /^Ask: / })).toHaveCount(0);
    await open(page, `/datasets/${enc(citiesId)}/wrangle`);
    await expect(page.locator(".data-grid")).toBeVisible();
    await expect(tool(page, "Describe a change")).toHaveCount(0);
  });

  test("LLM-02 a question opens Analyze with the suggested filters", async ({ page, api }) => {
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
    await open(page, "/");
    await page.getByRole("button", { name: "Search or ask" }).click();
    const box = page.getByRole("combobox", { name: "Search" });
    await box.fill("How many exec rides were there?");
    await box.press("Enter");
    const answer = page.getByRole("dialog", { name: "Search" }).getByRole("status");
    await expect(answer).toContainText("car is Exec");
    await answer.getByRole("link", { name: "Open rides in Analyze" }).click();
    await expect(page).toHaveURL(/\/analyze\?r=/);
    await expect(trail(page)).toContainText(seed.cars.Exec.toLocaleString("en-GB"));
  });

  test("LLM-03 suggested wrangle steps can be added", async ({ page, api }) => {
    await waitReady(api, citiesId);
    await llmOn(page);
    const step = { kind: "case", attribute: "city", params: { mode: "upper" }, new_attribute: "", condition: [] };
    await page.route("**/transform/assist", (route) => route.fulfill({
      json: { steps: [{ ...step, label: "Upper case city", reason: "same case" }], explanation: "Upper-cases the city names.", problems: [] },
    }));
    await open(page, `/datasets/${enc(citiesId)}/wrangle`);
    await tool(page, "Describe a change").click();
    await page.getByRole("textbox", { name: "Describe a change" }).fill("make city upper case");
    await page.getByRole("button", { name: "Suggest steps" }).click();
    await page.getByRole("button", { name: "Add: Upper case city" }).click();
    await expect(steps(page)).toHaveCount(1);
    await expect(page.locator(".data-grid tbody")).toContainText("LONDON");
    // Leave the steps on cities as they were.
    await api.put(`/api/datasets/${enc(citiesId)}/transform`, { data: { steps: [] } });
  });

  test("LLM-04 a suggested description can be edited and saved", async ({ page, api }) => {
    await waitReady(api, citiesId);
    await llmOn(page);
    await page.route("**/describe", (route) => route.fulfill({
      json: { description: "One row per city.", tags: ["places"], attribute_notes: [] },
    }));
    await open(page, `/?ds=${enc(citiesId)}`);
    const panel = page.getByRole("complementary", { name: "Data set details" });
    await menu(page, "More actions", "Suggest a description");
    const box = panel.getByRole("textbox", { name: "Description" });
    await expect(box).toHaveValue("One row per city.");
    await box.fill("One row per city, with its region.");
    await panel.getByRole("button", { name: "Save description" }).click();
    await expect(panel).toContainText("One row per city, with its region.");
    const ds = await (await api.get(`/api/datasets/${enc(citiesId)}`)).json();
    expect(ds.description).toBe("One row per city, with its region.");
  });
});
