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
// Network isolation (CI-3296-1) is checked in every browser of either suite.
const ISOLATION = /network-isolation\.spec\.ts$/;
const POLICY = ADS ? /ads-policy\.spec\.ts$/ : /document-policy\.spec\.ts$/;
const SUITE = ADS
  ? { testMatch: [ADS_SPECS, ISOLATION] }
  : { testIgnore: ADS_SPECS };
// CI-3296-1, CODEX-3296-8: every browser sends anything that no route
// answers to the isolation proxy the global setup starts
// (web/e2e/isolation-proxy.ts, same default port), which refuses and records
// it, so no test reaches an external host, also when a service worker
// controls the page and a browser does not show its requests to the routes
// (WebKit). Only loopback (the previews) bypasses it.
const PROXY_PORT = Number(process.env.WEB_E2E_PROXY_PORT ?? 4176);
const ISOLATED = {
  proxy: {
    server: `http://127.0.0.1:${PROXY_PORT}`,
    bypass: "127.0.0.1,localhost",
  },
};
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
              ...ISOLATED,
              executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH,
              args: ["--no-sandbox"],
            }
          : ISOLATED,
      },
    },
    {
      name: "webkit",
      use: { browserName: "webkit", launchOptions: ISOLATED },
      testMatch: [POLICY, ISOLATION],
    },
    {
      name: "firefox",
      use: {
        browserName: "firefox",
        launchOptions: {
          ...ISOLATED,
          // Firefox sends loopback through a configured proxy unless told
          // not to, which would ignore the bypass list and refuse the previews.
          firefoxUserPrefs: { "network.proxy.allow_hijacking_localhost": false },
        },
      },
      testMatch: [POLICY, ISOLATION],
    },
  ],
  webServer: {
    command: `node scripts/web-static-preview.mjs --root ${DIST} --header ${ADS ? "reduced" : "bridge"}`,
    url: "http://127.0.0.1:4174/index.html",
    reuseExistingServer: false,
    env: { PORT: "4174" },
  },
});
