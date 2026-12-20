import { defineConfig, devices } from "@playwright/test";

const mode = process.env.E2E_MODE ?? "local";
const apiPort = process.env.E2E_API_PORT ?? "8100";
const webPort = process.env.E2E_WEB_PORT ?? "5180";

export default defineConfig({
  testDir: "./tests",
  // Tests share one backend and build on each other's data, so they run in order.
  fullyParallel: false,
  workers: 1,
  timeout: mode === "bigquery" ? 180_000 : 60_000,
  expect: { timeout: mode === "bigquery" ? 60_000 : 15_000 },
  retries: process.env.CI ? 1 : 0,
  reporter: [["list"], ["html", { open: "never" }], ["json", { outputFile: "test-results/results.json" }]],
  globalSetup: "./global-setup.ts",
  globalTeardown: "./global-teardown.ts",
  use: {
    ...devices["Desktop Chrome"],
    baseURL: `http://localhost:${webPort}`,
    viewport: { width: 1440, height: 1000 },
    screenshot: "on",
    trace: "off",
  },
  webServer: [
    {
      command: "./scripts/start-backend.sh",
      url: `http://localhost:${apiPort}/api/health`,
      env: { E2E_MODE: mode, E2E_API_PORT: apiPort },
      timeout: 120_000,
      reuseExistingServer: false,
      stdout: "pipe",
      stderr: "pipe",
    },
    {
      command: `npm --prefix ../frontend run dev -- --port ${webPort} --strictPort --bypass-lock`,
      url: `http://localhost:${webPort}`,
      env: { WAYFINDER_API: `http://localhost:${apiPort}` },
      timeout: 120_000,
      reuseExistingServer: false,
    },
  ],
});
