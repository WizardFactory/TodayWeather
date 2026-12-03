import { defineConfig } from "@playwright/test";
import { readFileSync } from "node:fs";
// The artifact under test is a parameter (WEB_E2E_DIST, default web/dist;
// #3277 build table). An ad-free artifact runs the ad-free suite under the
// bridge header, the production header until the ads release; its document
// policy cases (CS-3) run in Chromium, WebKit and Firefox and the rest in
// Chromium. An ads artifact runs the ads suite with the stub ad script under
// the reduced header; its policy cases (CS-4) run in the three browsers.
// Same default as web/e2e/artifact.ts (the config cannot share a module with
// the tests it loads).
const DIST = process.env.WEB_E2E_DIST ?? "web/dist";
let ADS = false;
try {
  ADS = JSON.parse(readFileSync(`${DIST}/release.json`, "utf8")).ads === true;
} catch {
  /* No artifact yet: the global setup reports it. */
}
// CODEX-3296-7: a run that names the kind it expects (WEB_E2E_EXPECT=ads or
// ad-free) fails before any test is selected when the artifact differs.
const EXPECT = process.env.WEB_E2E_EXPECT;
if (EXPECT !== undefined) {
  if (EXPECT !== "ads" && EXPECT !== "ad-free")
    throw Error(`WEB_E2E_EXPECT must be ads or ad-free, not "${EXPECT}"`);
  if ((EXPECT === "ads") !== ADS)
    throw Error(
      `WEB_E2E_EXPECT=${EXPECT}, but ${DIST}/release.json says "ads": ${ADS}; rebuild that artifact`,
    );
}
const ADS_SPECS = /ads-[^/]*\.spec\.ts$/;
const POLICY = ADS ? /ads-policy\.spec\.ts$/ : /document-policy\.spec\.ts$/;
const SUITE = ADS ? { testMatch: ADS_SPECS } : { testIgnore: ADS_SPECS };
// No test may reach an external host (CI-3296-1). In the browser, routes
// answer the API and the ad script and a catch-all aborts Google's ad hosts;
// CI runs every browser step in a network namespace with only loopback
// (scripts/web-e2e-offline.sh), which no browser behaviour can get around.
// Each run of the workflow keeps its own results (WEB_E2E_OUTPUT), because a
// run empties its output directory first.
const OUTPUT = process.env.WEB_E2E_OUTPUT ?? "test-results";
export default defineConfig({
  testDir: "./web/e2e",
  outputDir: OUTPUT,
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
          process.env.WEB_BROWSER_RESULTS ?? `${OUTPUT}/browser-results.json`,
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
      ...SUITE,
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
    command: `node scripts/web-static-preview.mjs --root ${DIST} --header ${ADS ? "reduced" : "bridge"}`,
    url: "http://127.0.0.1:4174/index.html",
    reuseExistingServer: false,
    env: { PORT: "4174" },
  },
});
