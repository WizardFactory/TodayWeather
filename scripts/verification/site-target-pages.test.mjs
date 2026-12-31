/**
 * The live check accepts what the site generator writes (SC-7b, #3459): real
 * templates, shell and Korean catalog, without a network.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { buildSite } from "../../landing/site/build.ts";
import { catalogs } from "../../landing/site/catalogs/index.ts";
import { contentSourcePaths } from "../../landing/site/content-pages.ts";
import { contentProviders } from "../../landing/site/pages.ts";
import { cityIndexPage } from "../../landing/site/templates/city-index.ts";
import web from "../../web/src/i18n/ko.ts";
import { TARGETS } from "../site-links.mjs";
import { checkTargets } from "../site-target-check.mjs";

const instant = "2026-12-31T00:00:00Z";
const buildPages = (providers) =>
  buildSite({
    providers,
    tokenStylesheet: "",
    siteStylesheet: "",
    marketingSitemap: readFileSync(new URL("../../landing/root/sitemap.xml", import.meta.url), "utf8"),
    // Fixed dates: the pages are real, the Git history is not needed.
    gitFacts: { sourceInstants: Object.fromEntries(contentSourcePaths.map((path) => [path, instant])), finalTags: [] },
  });
const build = (cities) => buildPages([() => [cityIndexPage("ko", cities, instant)]]);
const serve = (html) => ({
  fetcher: async () => new Response(html, { headers: { "content-type": "text/html" } }),
});

test("the generated Korean city index passes, with and without cities", async () => {
  for (const cities of [[], [{ name: "서울 <중구>", address: "/ko/weather/seoul/" }]]) {
    const html = build(cities).get("ko/weather/index.html").toString("utf8");
    await checkTargets(["/ko/weather/"], serve(html));
    await assert.rejects(checkTargets(["/ko/weather/"], serve(html.replace("</h1>", " </h1><h1>x</h1>"))), /heading/);
    await assert.rejects(checkTargets(["/ko/guide/"], serve(html)), /canonical/);
  }
});

test("the generated Korean guide index and help page pass", async () => {
  const tree = buildPages(contentProviders);
  for (const [address, other] of [["/ko/guide/", "/ko/help/"], ["/ko/help/", "/ko/guide/"]]) {
    const html = tree.get(address.slice(1) + "index.html").toString("utf8");
    await checkTargets([address], serve(html));
    await assert.rejects(checkTargets([other], serve(html)), /canonical/);
    await assert.rejects(checkTargets([address], serve(html.replace(`<h1>${TARGETS[address]}</h1>`, "<h1>x</h1>"))), /heading/);
  }
});

test("the expected headings are those of the Korean catalogs", () => {
  const { sectionWeather, sectionGuides } = catalogs.ko;
  assert.deepEqual(Object.values(TARGETS), [sectionWeather, sectionGuides, web["help.title"]]);
});
