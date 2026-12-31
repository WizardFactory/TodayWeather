import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { readTree } from "../../landing/site/build.ts";
import { catalogKeys, webCatalogKeys } from "../../landing/site/catalogs/index.ts";
import { checkTree } from "../../landing/site/check-tree.ts";
import { TARGETS } from "../site-links.mjs";
import { checkTargets } from "../site-target-check.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const allKeys = [...catalogKeys, ...webCatalogKeys];
const marketingSitemap = readFileSync(join(root, "landing/root/sitemap.xml"), "utf8");
const inspect = (tree) => checkTree(tree, { catalogKeys: allKeys, marketingSitemap });
const workflow = readFileSync(join(root, ".github/workflows/landing.yml"), "utf8");

test("the built source tree passes the site checks", () => {
  const tree = readTree(join(root, "site-dist"));
  assert.ok(tree.has("404.html"), "The source build must include the not-found page");
  assert.deepEqual(inspect(tree), []);
  // The source build has no weather answer: each language has its city index, empty, and no city page is there.
  const cityFiles = [...tree.keys()].filter((file) => file.split("/")[1] === "weather").sort();
  assert.deepEqual(cityFiles, ["de", "en", "es", "fr", "ja", "ko", "pt"].map((language) => `${language}/weather/index.html`));
  for (const file of cityFiles) assert.doesNotMatch(tree.get(file).toString("utf8"), /city-list|data-weather/);
  const index = tree.get("ko/weather/index.html").toString("utf8");
  assert.match(index, /<h1>도시별 날씨<\/h1>/);
  assert.ok(index.includes('<link rel="canonical" href="https://todayweather.ai/ko/weather/">'));
});

test("the built sitemap has 94 addresses: 91 pages of the sources and the three marketing pages", () => {
  const tree = readTree(join(root, "site-dist"));
  assert.ok(tree.has("sitemap.xml"), "The source build must include the sitemap");
  const addresses = [...tree.get("sitemap.xml").toString("utf8").matchAll(/<loc>https:\/\/todayweather\.ai([^<]+)<\/loc>/g)].map((match) => match[1]);
  const files = [...tree.keys()].filter((file) => file.endsWith("/index.html")).map((file) => `/${file.slice(0, -"index.html".length)}`);
  assert.equal(files.length, 91);
  assert.equal(addresses.length, 94);
  assert.deepEqual([...addresses].sort(), ["/", "/ko/compare/", "/ko/widget/", ...files].sort());
});

test("the built tree check reports a sitemap that is missing, stale or not alone", () => {
  const built = readTree(join(root, "site-dist"));
  const found = (change) => {
    const tree = new Map(built);
    change(tree);
    return inspect(tree).map(({ address, rule }) => [address, rule]);
  };
  assert.deepEqual(found((tree) => tree.delete("sitemap.xml")), [["/sitemap.xml", "sitemap"]]);
  assert.deepEqual(found((tree) => tree.set("sitemap.xml", Buffer.from(marketingSitemap))).filter(([, rule]) => rule !== "sitemap"), []);
  assert.notDeepEqual(found((tree) => tree.set("sitemap.xml", Buffer.from(marketingSitemap))), []);
  assert.deepEqual(found((tree) => tree.set("sitemap-2.xml", Buffer.from(""))), [["/sitemap-2.xml", "file"]]);
});

test("the built tree check reports leaked site and WebApp catalog keys", () => {
  const tree = new Map(readTree(join(root, "site-dist")));
  const page = tree.get("en/help/index.html").toString("utf8");
  for (const key of ["sectionGuides", "help.title"]) {
    tree.set("en/help/index.html", Buffer.from(page.replace("<h1>", `<p>${key}</p><h1>`)));
    assert.deepEqual(inspect(tree).map(({ address, rule }) => [address, rule]), [["/en/help/", "text"]]);
  }
});

test("the built pages the WebApp and the marketing pages may link to pass the live check", async () => {
  const tree = readTree(join(root, "site-dist"));
  const fetcher = async (url) =>
    new Response(tree.get(new URL(url).pathname.slice(1) + "index.html"), { headers: { "content-type": "text/html" } });
  for (const address of Object.keys(TARGETS)) {
    // Until SC-2 builds the city index, site-target-pages.test.mjs checks its template.
    if (address === "/ko/weather/" && !tree.has("ko/weather/index.html")) continue;
    assert.ok(tree.has(address.slice(1) + "index.html"), `The source build must include ${address}`);
    await checkTargets([address], { fetcher });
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

// The activation record and target check of a link to the site (SC-7b, #3459).
const linkGuardTests = ["site-activation", "site-links", "site-target-check", "site-target-pages"]
  .map((name) => `scripts/verification/${name}.test.mjs`);
const linkGuardInputs = [
  "scripts/site-activation.mjs", "scripts/site-links.mjs", "scripts/site-target-check.mjs", "web/index.html", ...linkGuardTests,
];

// What the city tests read outside landing/ (SC-3, #3455): the research points and the WebApp's own link code.
const cityInputs = [
  "docs/evidence/research/mobile-markets-2026-11-20/city-comparison.csv",
  "web/src/address-key.ts",
  "web/src/addresses.ts",
  "web/src/deeplink.ts",
];

// The edge function that serves the generated addresses, and its test (SC-5b, #3457).
const routeInputs = ["infra/landing/**", "scripts/verification/landing-edge.test.mjs"];

// The test of the hourly job's template (SC-4, #3456). The template is under infra/landing/.
const publishInputs = ["scripts/verification/landing-site-publish.test.mjs", "docs/operations/landing-deploy.md"];

for (const path of [
  "server/lib/aqi.converter.js",
  "server/controllers/lifeIndexKmaController.js",
  "server/lib/VC/vcConverter.js",
  ...cityInputs,
  ...linkGuardInputs,
  ...routeInputs,
  ...publishInputs,
]) {
  test(`the landing workflow check detects ${path} missing from one or both lists`, () => {
    assert.deepEqual(checkWorkflowPaths(workflow.replace(`'${path}', `, "")), ["pull_request and push path lists differ"]);
    assert.deepEqual(checkWorkflowPaths(workflow.replaceAll(`'${path}', `, "")), [`Missing required path: ${path}`]);
  });
}

test("the landing workflow runs the link guard tests before it installs packages", () => {
  const commands = [...workflow.matchAll(/^      - run: (.+)$/gm)].map((match) => match[1]);
  const guard = commands.indexOf(`node --test ${linkGuardTests.join(" ")}`);
  assert.notEqual(guard, -1, "The workflow must run the link guard tests");
  assert.ok(guard < commands.indexOf("npm ci --ignore-scripts"), "The link guard tests need no packages");
});

test("npm run test:site runs the tests of the job's template", () => {
  const { scripts } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  assert.match(scripts["test:site"], /tsx --test [^&]*scripts\/verification\/landing-site-publish\.test\.mjs/);
  assert.doesNotMatch(workflow, /publish:site|check:site-live|check:site-copies|schedule:/);
});

const requiredInputs = [
  ...cityInputs,
  ...routeInputs,
  ...publishInputs,
  ...linkGuardInputs,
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
