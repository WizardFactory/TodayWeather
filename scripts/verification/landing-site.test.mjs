import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { readTree } from "../../landing/site/build.ts";
import { catalogKeys, webCatalogKeys } from "../../landing/site/catalogs/index.ts";
import { checkTree } from "../../landing/site/check-tree.ts";

const root = fileURLToPath(new URL("../../", import.meta.url));
const allKeys = [...catalogKeys, ...webCatalogKeys];
const workflow = readFileSync(join(root, ".github/workflows/landing.yml"), "utf8");

test("the built source tree passes the site checks", () => {
  const tree = readTree(join(root, "site-dist"));
  assert.ok(tree.has("404.html"), "The source build must include the not-found page");
  assert.deepEqual(checkTree(tree, { catalogKeys: allKeys }), []);
  // The source build has no weather answer: the Korean city index is there, empty, and no city page is.
  const cityFiles = [...tree.keys()].filter((file) => file.split("/")[1] === "weather");
  assert.deepEqual(cityFiles, ["ko/weather/index.html"]);
  const index = tree.get("ko/weather/index.html").toString("utf8");
  assert.match(index, /<h1>도시별 날씨<\/h1>/);
  assert.ok(index.includes('<link rel="canonical" href="https://todayweather.ai/ko/weather/">'));
  assert.doesNotMatch(index, /city-list|data-weather/);
});

test("the built tree check reports leaked site and WebApp catalog keys", () => {
  const tree = new Map(readTree(join(root, "site-dist")));
  const page = tree.get("en/help/index.html").toString("utf8");
  for (const key of ["sectionGuides", "help.title"]) {
    tree.set("en/help/index.html", Buffer.from(page.replace("</main>", `<p>${key}</p></main>`)));
    assert.deepEqual(checkTree(tree, { catalogKeys: allKeys }).map(({ address, rule }) => [address, rule]), [["/en/help/", "text"]]);
  }
});

test("the site source adds no HTML indexes to the marketing check", () => {
  const siteFiles = readdirSync(join(root, "landing/site"), { recursive: true });
  assert.equal(siteFiles.some((file) => /(^|[/\\])index\.html$/.test(file)), false);
});

test("the landing workflow includes every required input on both events", () => {
  assert.deepEqual(checkWorkflowPaths(workflow), []);
});

test("the landing workflow check detects a difference in the lists", () => {
  const changed = workflow.replace("'web/public/theme.js', ", "");
  assert.notEqual(changed, workflow);
  assert.deepEqual(checkWorkflowPaths(changed), ["pull_request and push path lists differ"]);
});

test("the landing workflow check detects a required input removed from both lists", () => {
  const changed = workflow.replaceAll("'web/public/theme.js', ", "");
  assert.notEqual(changed, workflow);
  assert.deepEqual(checkWorkflowPaths(changed), ["Missing required path: web/public/theme.js"]);
});

for (const path of [
  "server/lib/aqi.converter.js",
  "server/controllers/lifeIndexKmaController.js",
  "server/lib/VC/vcConverter.js",
]) {
  test(`the landing workflow check detects ${path} missing from one or both lists`, () => {
    assert.deepEqual(checkWorkflowPaths(workflow.replace(`'${path}', `, "")), ["pull_request and push path lists differ"]);
    assert.deepEqual(checkWorkflowPaths(workflow.replaceAll(`'${path}', `, "")), [`Missing required path: ${path}`]);
  });
}

const requiredInputs = [
  "landing/**",
  "packages/design-tokens/**",
  "packages/weather-core/**",
  "web/src/i18n/**",
  "web/src/locale.ts",
  "web/public/theme.js",
  "scripts/pwa-theme-generate.mjs",
  "server/lib/aqi.converter.js",
  "server/controllers/lifeIndexKmaController.js",
  "server/lib/VC/vcConverter.js",
  "scripts/verification/landing-site.test.mjs",
  "package.json",
  "package-lock.json",
  ".github/workflows/landing.yml",
];

function workflowPaths(source, event) {
  const section = new RegExp(`^  ${event}: *\\r?\\n((?:^    [^\\r\\n]*\\r?\\n)*)`, "m").exec(source)?.[1];
  const list = section?.match(/^    paths: \[([^\r\n]*)\] *\r?$/m)?.[1];
  if (list === undefined) return undefined;
  const items = list.split(",").map((item) => /^'([^']+)'$/.exec(item.trim())?.[1]);
  return items.every(Boolean) ? items : undefined;
}

function checkWorkflowPaths(source) {
  const pullRequest = workflowPaths(source, "pull_request");
  const push = workflowPaths(source, "push");
  if (!pullRequest || !push) return ["Cannot read pull_request and push path lists"];
  if (pullRequest.length !== push.length || pullRequest.some((path, index) => path !== push[index])) {
    return ["pull_request and push path lists differ"];
  }
  return requiredInputs.filter((path) => !pullRequest.includes(path)).map((path) => `Missing required path: ${path}`);
}
