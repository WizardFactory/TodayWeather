import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { linkedPages } from "../../scripts/landing-links.mjs";
import { buildSite, type PageProvider, type SiteTree } from "./build.ts";
import { catalogKeys, webCatalogKeys } from "./catalogs/index.ts";
import { checkTree } from "./check-tree.ts";
import { cities } from "./cities/policy.ts";
import { cityProvider, cityProviders } from "./cities/provider.ts";
import { answerFor, dataTimeOf, viewsOf } from "./cities/tests/fixtures.ts";
import { contentSourcePaths } from "./content-pages.ts";
import { languages, pageFile, type SiteManifest } from "./manifest.ts";
import { contentProviders, pageProviders } from "./pages.ts";
import { parseSitemap } from "./sitemap.ts";

// How a reader and a crawler find the pages of the whole site: 62 synthetic cities and the real content pages.

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
const marketingSitemap = read("landing/root/sitemap.xml");
const contentTime = "2026-12-01T00:00:00Z";
const releaseTime = "2026-12-03T05:51:00Z";
const topics = ["yesterday", "feels-like", "fine-dust", "uv-index", "warnings", "precipitation", "data-sources", "widgets"];
const marketing = ["/", "/ko/compare/", "/ko/widget/"];
const indexes = languages.map((language) => `/${language}/weather/`);
const content = languages.flatMap((language) => [
  ...["guide", "help", "about", "updates"].map((section) => `/${language}/${section}/`),
  ...topics.map((topic) => `/${language}/guide/${topic}/`),
]);
const cityAddresses = cities.map(({ language, slug }) => `/${language}/weather/${slug}/`);
const generated = [...indexes, ...content, ...cityAddresses];

const build = (...providers: PageProvider[]) => buildSite({
  providers, marketingSitemap, tokenStylesheet: "", siteStylesheet: "main { margin: 0; }",
  gitFacts: {
    sourceInstants: Object.fromEntries(contentSourcePaths.map((path) => [path, contentTime])),
    finalTags: [{ name: "ios/v2.1.0", instant: releaseTime }],
  },
});
const withCities = (shown: typeof cities) => cityProvider(cities, viewsOf(shown.map((city) => [city, answerFor(city)])));
const full = build(...pageProviders, withCities(cities), ...contentProviders);
const source = build(...pageProviders, ...cityProviders, ...contentProviders);
const marketingPages = linkedPages(read);
const options = { catalogKeys: [...catalogKeys, ...webCatalogKeys], marketingSitemap };
const inspect = (tree: SiteTree) => checkTree(tree, { ...options, marketingPages });
const html = (address: string, tree = full) => tree.get(pageFile(address))!.toString();

describe("the routes of the edge function", () => {
  const handler = runInNewContext(`${read("infra/landing/route-request.js")}\nhandler`);
  const request = (uri: string, method: string) =>
    handler({ request: { uri, method, headers: {}, querystring: { utm_source: { value: "google" }, flag: { value: "" } } } });

  it("lead both forms of all 153 generated addresses to their file", () => {
    expect(generated).toHaveLength(153);
    expect(new Set(generated).size).toBe(153);
    for (const method of ["GET", "HEAD"]) {
      for (const address of generated) {
        const { uri, statusCode } = request(address, method);
        expect([statusCode, uri]).toEqual([undefined, `/${pageFile(address)}`]);
        expect(full.has(uri.slice(1)), uri).toBe(true);
        const redirect = request(address.slice(0, -1), method);
        expect([redirect.statusCode, redirect.headers.location.value]).toEqual([301, `${address}?utm_source=google&flag`]);
      }
    }
  });

  it("find no file for a missing name and leave the not-found page alone", () => {
    for (const address of ["/en/weather/nowhere/", "/ko/guide/no-topic/", "/en/help/more/", "/de/about/x/", "/fr/updates/1/"]) {
      const { uri } = request(address, "GET");
      expect(uri).toBe(`${address}index.html`);
      expect(full.has(uri.slice(1)), uri).toBe(false);
    }
    expect(request("/404.html", "GET").uri).toBe("/404.html");
    expect(html("/404.html")).toContain('<meta name="robots" content="noindex">');
  });
});

interface Entry { loc: string; lastmod: string | undefined; alternates: string[][] }

/** Reads the sitemap without the module that writes it. */
function entriesOf(tree: SiteTree): Map<string, Entry> {
  const xml = tree.get("sitemap.xml")?.toString() ?? "";
  expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"')).toBe(true);
  const entries = [...xml.matchAll(/<url>([\s\S]*?)<\/url>/g)].map(([, body]) => ({
    loc: /<loc>([^<]+)<\/loc>/.exec(body)![1],
    lastmod: /<lastmod>([^<]*)<\/lastmod>/.exec(body)?.[1],
    alternates: [...body.matchAll(/<xhtml:link rel="alternate" hreflang="([^"]+)" href="([^"]+)"\/>/g)].map(([, language, href]) => [language, href]),
  }));
  const found = new Map(entries.map((entry) => [entry.loc.replace("https://todayweather.ai", ""), entry]));
  expect(found.size, "each address once").toBe(entries.length);
  return found;
}

describe("the sitemap", () => {
  it("has the 156 addresses of the full site", () => {
    const addresses = [...marketing, ...generated];
    expect(addresses).toHaveLength(156);
    expect([...entriesOf(full).keys()].sort()).toEqual(addresses.sort());
  });

  it("has the 94 addresses of the source build, whose city indexes are empty", () => {
    const addresses = [...marketing, ...indexes, ...content];
    expect(addresses).toHaveLength(94);
    expect([...entriesOf(source).keys()].sort()).toEqual(addresses.sort());
  });

  it("dates a city by its observation, content by its sources and neither an index nor a marketing page", () => {
    const entries = entriesOf(full);
    for (const address of [...marketing, ...indexes]) expect(entries.get(address)!.lastmod, address).toBeUndefined();
    for (const city of cities) expect(entries.get(`/${city.language}/weather/${city.slug}/`)!.lastmod).toBe(dataTimeOf(city));
    for (const address of content) {
      expect(entries.get(address)!.lastmod, address).toBe(address.endsWith("/updates/") ? releaseTime : contentTime);
    }
  });

  it("gives a page the same language versions as its HTML, and none to a city or a marketing page", () => {
    const entries = entriesOf(full);
    for (const address of [...marketing, ...cityAddresses]) expect(entries.get(address)!.alternates, address).toEqual([]);
    for (const address of [...indexes, ...content]) {
      const path = address.slice(4);
      const { alternates } = entries.get(address)!;
      expect(alternates, address).toEqual([
        ...languages.map((language) => [language, `https://todayweather.ai/${language}/${path}`]),
        ["x-default", `https://todayweather.ai/en/${path}`],
      ]);
      const inHtml = [...html(address).matchAll(/<link rel="alternate" hreflang="([^"]+)" href="([^"]+)">/g)].map(([, language, href]) => [language, href]);
      expect(alternates).toEqual(inHtml);
    }
  });

  it("leaves out exactly the cities without an answer, and a section that was not built", () => {
    const missing = ["tokyo", "paris", "seoul"];
    const reduced = build(...pageProviders, withCities(cities.filter(({ slug }) => !missing.includes(slug))), ...contentProviders);
    const absent = [...entriesOf(full).keys()].filter((address) => !entriesOf(reduced).has(address));
    expect(absent.sort()).toEqual(["/fr/weather/paris/", "/ja/weather/tokyo/", "/ko/weather/seoul/"]);
    expect(entriesOf(reduced).size).toBe(153);
    expect(inspect(reduced)).toEqual([]);
    const onlyCities = build(...pageProviders, withCities(cities));
    expect([...entriesOf(onlyCities).keys()].sort()).toEqual([...marketing, ...indexes, ...cityAddresses].sort());
    expect(checkTree(onlyCities, options)).toEqual([]);
  });
});

describe("the sitemap reader", () => {
  const home = "<loc>https://todayweather.ai/</loc>";
  const root = 'xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"';
  const prefix = 'xmlns:xhtml="http://www.w3.org/1999/xhtml"';
  const link = '<xhtml:link rel="alternate" hreflang="en" href="https://todayweather.ai/en/help/"/>';
  const sitemap = (entry: string, attributes = `${root} ${prefix}`) => `<urlset ${attributes}><url>${entry}</url></urlset>`;
  const entry = (changed = {}) => [{ address: "/", lastmod: null, alternates: [], ...changed }];

  it("reads the checked list of marketing pages and both built files", () => {
    expect(parseSitemap(marketingSitemap)).toEqual(marketing.map((address) => ({ address, lastmod: null, alternates: [] })));
    expect(parseSitemap(full.get("sitemap.xml")!.toString())).toHaveLength(156);
    expect(parseSitemap(source.get("sitemap.xml")!.toString())).toHaveLength(94);
  });

  it("needs the link namespace only where a link uses it", () => {
    expect(parseSitemap(sitemap(home, root))).toEqual(entry());
    expect(parseSitemap(sitemap(home))).toEqual(entry());
    expect(parseSitemap(sitemap(home + link))).toEqual(entry({ alternates: [{ language: "en", address: "/en/help/" }] }));
    expect(() => parseSitemap(sitemap(home + link, root))).toThrow("without its namespace");
    for (const other of ["http://www.w3.org/1999/xhtml/", "https://www.w3.org/1999/xhtml", ""]) {
      expect(() => parseSitemap(sitemap(home, `${root} xmlns:xhtml="${other}"`)), other).toThrow("not a urlset");
    }
  });

  it("decodes the five references of XML and refuses every other name", () => {
    const lastmod = "&lt;&amp;&gt;&quot;&apos;";
    expect(parseSitemap(sitemap(`${home}<lastmod>${lastmod}</lastmod>`))).toEqual(entry({ lastmod: "<&>\"'" }));
    for (const name of ["constructor", "valueOf", "nbsp", "unknown"]) {
      for (const changed of [`${home}<lastmod>&${name};</lastmod>`, home + link.replace('"en"', `"&${name};"`), home.replace("</loc>", `&${name};</loc>`)]) {
        expect(() => parseSitemap(sitemap(changed)), changed).toThrow("Unknown character reference");
      }
    }
  });

  it("takes the four characters of XML as white space and no other", () => {
    const lastmod = "2026-12-01T00:00:00Z";
    const spaced = (space: string) => `<urlset${space}${root}${space}>${space}<url${space}>${space}<loc>${space}https://todayweather.ai/${space}</loc>${space}`
      + `<lastmod>${space}${lastmod}${space}</lastmod>${space}</url>${space}</urlset>${space}`;
    for (const space of [" ", "\t", "\n", "\r", "\r\n\t "]) expect(parseSitemap(spaced(space)), JSON.stringify(space)).toEqual(entry({ lastmod }));
    const dated = `${home}<lastmod>${lastmod}</lastmod>`;
    for (const space of ["\u00a0", "\f", "\v", "\ufeff", "\u2028", "\u3000"]) {
      const clean = sitemap(dated, root);
      const places = [
        space + clean, clean + space, clean.replace("<url>", `${space}<url>`), clean.replace("<loc>", `${space}<loc>`),
        clean.replace("<loc>", `<loc>${space}`), clean.replace("</loc>", `${space}</loc>`), clean.replace("<urlset ", `<urlset${space}`),
        clean.replace("<url>", `<url${space}>`),
      ];
      for (const place of places) expect(() => parseSitemap(place), JSON.stringify(place)).toThrow();
      // A date is compared with the manifest, so the reader has to keep what is not white space.
      expect(parseSitemap(clean.replace("</lastmod>", `${space}</lastmod>`))).toEqual(entry({ lastmod: lastmod + space }));
    }
  });
});

type Json = Record<string, any>;
const blocksOf = (page: string): Json[] =>
  [...page.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map(([, body]) => JSON.parse(body));
const plain = (markup: string) => markup.replace(/<[^>]+>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
  .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&").trim();
const trail = (address: string, tree = full) => {
  const lists = blocksOf(html(address, tree)).filter((block) => block["@type"] === "BreadcrumbList");
  expect(lists, address).toHaveLength(1);
  expect(lists[0]["@context"]).toBe("https://schema.org");
  return lists[0].itemListElement.map((item: Json, index: number) => {
    expect([item["@type"], item.position]).toEqual(["ListItem", index + 1]);
    return [item.name, item.item.replace("https://todayweather.ai", "")];
  });
};

describe("structured data", () => {
  it("is a breadcrumb on every city, guide, help, about and updates page and questions on help only", () => {
    const { pages } = JSON.parse(full.get("manifest.json")!.toString()) as SiteManifest;
    const counts: Record<string, number> = {};
    for (const { address, kind } of pages) {
      const expected = ["city-index", "guide-index", "not-found"].includes(kind) ? []
        : kind === "help" ? ["BreadcrumbList", "FAQPage"] : ["BreadcrumbList"];
      expect(blocksOf(html(address)).map((block) => block["@type"]), address).toEqual(expected);
      expect(html(address).match(/<script\b/g)?.length ?? 0, address).toBe(expected.length);
      counts[kind] = (counts[kind] ?? 0) + 1;
    }
    expect(counts).toEqual({ city: 62, "city-index": 7, "guide-index": 7, guide: 56, help: 7, about: 7, updates: 7, "not-found": 1 });
  });

  it.each<[string, string[][]]>([
    ["/ko/weather/seoul/", [["오늘날씨", "/"], ["도시별 날씨", "/ko/weather/"], ["서울 날씨", "/ko/weather/seoul/"]]],
    ["/en/weather/london/", [["Weather by city", "/en/weather/"], ["London weather", "/en/weather/london/"]]],
    ["/ja/weather/tokyo/", [["都市別の天気", "/ja/weather/"], ["東京の天気", "/ja/weather/tokyo/"]]],
    ["/ko/guide/yesterday/", [["오늘날씨", "/"], ["날씨 가이드", "/ko/guide/"], ["어제와 비교하기", "/ko/guide/yesterday/"]]],
    ["/de/guide/uv-index/", [["TodayWeather", "/de/weather/"], ["Wetterratgeber", "/de/guide/"], ["UV-Index", "/de/guide/uv-index/"]]],
    ["/ko/help/", [["오늘날씨", "/"], ["오늘날씨 이용 안내", "/ko/help/"]]],
    ["/pt/about/", [["TodayWeather", "/pt/weather/"], ["Sobre o TodayWeather", "/pt/about/"]]],
    ["/fr/updates/", [["TodayWeather", "/fr/weather/"], ["Mises à jour de l'application TodayWeather", "/fr/updates/"]]],
  ])("leads to %s through the names a reader sees", (address, expected) => {
    expect(trail(address)).toEqual(expected);
  });

  it("names on every page only links and the heading of that page", () => {
    for (const address of [...cityAddresses, ...content.filter((page) => !page.endsWith("/guide/"))]) {
      const page = html(address);
      const links = new Set([...page.matchAll(/<a\b[^>]*?href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)].map(([, href, name]) => `${plain(name)} ${href}`));
      const items = trail(address);
      expect(items.at(-1)).toEqual([plain(/<h1>([\s\S]*?)<\/h1>/.exec(page)![1]), address]);
      for (const [name, target] of items.slice(0, -1)) expect(links, address).toContain(`${name} ${target}`);
      expect(new Set(items.map(([, target]: string[]) => target)).size).toBe(items.length);
    }
  });

  it("invents no parent in a partial tree", () => {
    const partial = build(({ gitFacts, ...inputs }) =>
      contentProviders.flatMap((provider) => provider({ gitFacts, ...inputs })).filter(({ kind }) => kind !== "guide-index"));
    expect(trail("/en/guide/uv-index/", partial)).toEqual([["TodayWeather", "/"], ["UV index", "/en/guide/uv-index/"]]);
    expect(trail("/en/help/", partial)).toEqual([["TodayWeather", "/"], ["Using TodayWeather", "/en/help/"]]);
  });

  it("answers the eight questions of each help page with the whole visible text", () => {
    for (const language of languages) {
      const page = html(`/${language}/help/`);
      const [, ...parts] = /<main\b[\s\S]*<\/main>/.exec(page)![0].split("<h2>");
      const visible = parts.map((part) => {
        const [question, rest] = part.split("</h2>");
        const answer = [...rest.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/g)].map(([, text]) => plain(text.replace(/<a\b[\s\S]*?<\/a>/g, ""))).filter(Boolean);
        return [plain(question), answer.join("\n\n")];
      });
      const faqs = blocksOf(page).filter((block) => block["@type"] === "FAQPage");
      expect(faqs, language).toHaveLength(1);
      expect(faqs[0]["@context"]).toBe("https://schema.org");
      const questions = faqs[0].mainEntity.map((item: Json) => {
        expect([item["@type"], item.acceptedAnswer["@type"]]).toEqual(["Question", "Answer"]);
        return [item.name, item.acceptedAnswer.text];
      });
      expect(questions).toHaveLength(8);
      expect(questions).toEqual(visible);
      expect(questions.map(([, text]: string[]) => text.split("\n\n").length)).toEqual([1, 1, 1, 2, 1, 1, 4, 1]);
    }
  });

  it("keeps the note on air and leaves link labels out of the answers", () => {
    const answers = blocksOf(html("/en/help/"))[1].mainEntity.map((item: Json) => item.acceptedAnswer.text);
    expect(answers[6]).toMatch(/\n\nThe sources above are the ones used in the web app\. This website shows no air quality readings\.$/);
    expect(answers.join("\n")).not.toMatch(/More about TodayWeather|Open external wind map|Open the web app|\{source\}/);
  });
});

describe("the way from the linked home page", () => {
  /** Follows the links of the pages without the code of the tree check. */
  const distances = (tree: SiteTree) => {
    const steps = new Map([["/", 0]]);
    for (const [address, step] of steps) {
      const page = marketingPages.get(address) ?? html(address, tree);
      for (const [, target] of page.matchAll(/<a\b[^>]*?\shref="(\/[^"#?]*)/g)) {
        if (!steps.has(target) && (marketingPages.has(target) || tree.has(pageFile(target)))) steps.set(target, step + 1);
      }
    }
    return steps;
  };
  const some = build(...pageProviders, withCities(cities.filter(({ slug }) => ["seoul", "tokyo", "new-york"].includes(slug))), ...contentProviders);

  it.each([["all 62 cities", full, 156], ["three cities", some, 97], ["no city", source, 94]] as const)("is at most three links with %s", (_name, tree, count) => {
    const steps = distances(tree);
    const addresses = [...entriesOf(tree).keys()];
    expect(addresses).toHaveLength(count);
    expect(addresses.filter((address) => !(steps.get(address)! <= 3))).toEqual([]);
    expect(inspect(tree)).toEqual([]);
  });

  it("is refused for a tree without the sections that the marketing pages link to", () => {
    const partial = build(...pageProviders, ...cityProviders);
    expect(checkTree(partial, options)).toEqual([]);
    expect(inspect(partial).map(({ address, detail }) => `${address} ${detail}`)).toEqual(marketing.flatMap((address) =>
      ["/ko/guide/", "/ko/help/"].map((target) => `${address} Unknown site path in href: ${target}`)));
  });

  it.each([
    ["no other language links to", () => ""],
    ["other languages link to only in a template", (link: string) => `<template>${link}</template>`],
  ])("is reported as lost for the pages of a language that %s", (_name, change) => {
    const tree = new Map(full);
    for (const [file, bytes] of full) {
      if (file.endsWith(".html") && !file.startsWith("de/")) tree.set(file, Buffer.from(bytes.toString().replace(/<a\b[^>]*\shref="\/de\/[^"]*"[^>]*>[\s\S]*?<\/a>/g, change)));
    }
    const lost = inspect(tree).filter(({ rule }) => rule === "reachability").map(({ address }) => address);
    expect(lost.sort()).toEqual([...entriesOf(full).keys()].filter((address) => address.startsWith("/de/")).sort());
  });
});

it("passes the site checks, full and from the sources alone", () => {
  expect(inspect(full)).toEqual([]);
  expect(inspect(source)).toEqual([]);
});
