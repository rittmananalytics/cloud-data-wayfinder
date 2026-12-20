import base from "./playwright.config";
import { defineConfig } from "@playwright/test";

/** Takes the screenshots in docs/images for the README and the user guide.
 *  Run with: npx playwright test -c playwright.docs.config.ts (local mode). */
export default defineConfig({
  ...base,
  testDir: "./docs-shots",
  reporter: [["list"]],
  timeout: 180_000,
  use: { ...base.use, viewport: { width: 1440, height: 900 }, screenshot: "off" },
});
