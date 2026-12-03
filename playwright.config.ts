import { defineConfig } from "@playwright/test";
// The document policy cases (CS-3, #3277) run in Chromium, WebKit and
// Firefox; the rest of the suite runs in Chromium.
const POLICY = /document-policy\.spec\.ts$/;
export default defineConfig({
  testDir: "./web/e2e",
  globalSetup: "./web/e2e/global-setup.ts",
  fullyParallel: false,
  workers: 1,
  timeout: 30000,
  expect: { timeout: 10000 },
  reporter: [
    ["list"],
    [
      "json",
      {
        outputFile:
          process.env.WEB_BROWSER_RESULTS ??
          "test-results/browser-results.json",
      },
    ],
  ],
  use: {
    baseURL: "http://127.0.0.1:4174",
    // The UI follows the browser language; specs assert Korean unless they
    // choose another locale.
    locale: "ko-KR",
    headless: true,
    trace: "retain-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: {
        browserName: "chromium",
        launchOptions: process.env.PLAYWRIGHT_EXECUTABLE_PATH
          ? {
              executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH,
              args: ["--no-sandbox"],
            }
          : undefined,
      },
    },
    { name: "webkit", use: { browserName: "webkit" }, testMatch: POLICY },
    { name: "firefox", use: { browserName: "firefox" }, testMatch: POLICY },
  ],
  webServer: {
    // Serves web/dist with the bridge header and its bootstrap hash, the
    // production header until the ads release.
    command: "node scripts/web-static-preview.mjs",
    url: "http://127.0.0.1:4174/index.html",
    reuseExistingServer: false,
    env: { PORT: "4174" },
  },
});
