import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { buildSite, type SiteTree } from "../../build.ts";
import { catalogKeys, catalogs, webCatalogKeys } from "../../catalogs/index.ts";
import { checkTree } from "../../check-tree.ts";
import { languages, pageFile, type SiteManifest } from "../../manifest.ts";
import { pageProviders } from "../../pages.ts";
import { decideCity } from "../answer.ts";
import { cities, CityError, releasePolicy, siteRequest, type SitePolicy } from "../policy.ts";
import { cityProvider, cityProviders } from "../provider.ts";
import { answerFor, cityOf, dataTime, dataTimeOf, marketingSitemap, runAt, syntheticPolicy, viewsOf } from "./fixtures.ts";

const styles = { tokenStylesheet: "", siteStylesheet: "main { margin: 0; }", marketingSitemap };
const site = (names: readonly string[], policy: SitePolicy = releasePolicy) => {
  const answers = cities.filter(({ slug }) => names.includes(slug))
    .map((city) => [city, answerFor(city, policy === releasePolicy ? "none" : "airkorea")] as const);
  return buildSite({ ...styles, providers: [...pageProviders, cityProvider(cities, viewsOf(answers, policy))] });
};
const all = ["seoul", "busan", "daegu"];
const keys = [...catalogKeys, ...webCatalogKeys];
const inspect = (tree: SiteTree, grants = Object.values(releasePolicy.air)) => checkTree(tree, { catalogKeys: keys, airGrants: grants, marketingSitemap });
const manifestOf = (tree: SiteTree) => JSON.parse(tree.get("manifest.json")!.toString()) as SiteManifest;
const index = (tree: SiteTree) => tree.get("ko/weather/index.html")!.toString();
const seoulFile = "ko/weather/seoul/index.html";
/** The files whose bytes differ, or the file list itself. Vitest would compare each byte as an item, which is slow for 62 cities. */
const differences = (first: SiteTree, second: SiteTree) => {
  const files = [...first.keys()];
  if (JSON.stringify(files) !== JSON.stringify([...second.keys()])) return ["file list"];
  return files.filter((file) => !first.get(file)!.equals(second.get(file)!));
};

describe("cityProvider", () => {
  it("gives the source build an empty index in each language and no city page", () => {
    const tree = buildSite({ ...styles, providers: [...pageProviders, ...cityProviders] });
    const { pages } = manifestOf(tree);
    expect(pages.map(({ address, lastmod }) => [address, lastmod]).sort())
      .toEqual([["/404.html", null], ...languages.map((language) => [`/${language}/weather/`, null])].sort());
    expect(index(tree)).toContain("<h1>도시별 날씨</h1>");
    expect(index(tree)).toContain('<link rel="canonical" href="https://todayweather.ai/ko/weather/">');
    expect(index(tree)).toContain("지금은 확인할 수 있는 도시별 날씨 페이지가 없어요.");
    for (const language of languages) {
      const { alternates } = pages.find(({ address }) => address === `/${language}/weather/`)!;
      expect(alternates.map((version) => version.address).sort()).toEqual(languages.filter((version) => version !== language).map((version) => `/${version}/weather/`).sort());
      expect(tree.get(`${language}/weather/index.html`)!.toString()).toContain(`<h1>${catalogs[language].sectionWeather}</h1>`);
    }
    expect(inspect(tree)).toEqual([]);
  });

  it.each([[all], [["seoul", "daegu"]], [["busan"]], [[]]])("builds a complete tree with answers for %j", (names) => {
    const tree = site(names);
    const pages = manifestOf(tree).pages.filter(({ kind }) => kind === "city");
    expect(pages.map(({ address, lastmod }) => [address, lastmod]).sort()).toEqual(names.map((name) => [`/ko/weather/${name}/`, dataTime]).sort());
    expect([...index(tree).matchAll(/<li><a href="([^"]+)"/g)].map(([, address]) => address)).toEqual(names.map((name) => `/ko/weather/${name}/`));
    for (const { address } of pages) expect(tree.has(pageFile(address))).toBe(true);
    expect(inspect(tree)).toEqual([]);
  });

  it("leaves out only the city that got another city's answer", () => {
    const busan = cityOf("busan");
    const views = new Map(all.map(cityOf).flatMap((city) => {
      const answer = answerFor(city.slug === "seoul" ? busan : city);
      const outcome = decideCity({ request: siteRequest(city, releasePolicy), policy: releasePolicy, now: runAt, fetched: { answer } });
      return "view" in outcome ? [[city.slug, outcome.view] as const] : [];
    }));
    const tree = buildSite({ ...styles, providers: [...pageProviders, cityProvider(cities, views)] });
    expect(differences(tree, site(["busan", "daegu"]))).toEqual([]);
    expect(tree.has(seoulFile)).toBe(false);
  });

  it("gives the same bytes for the same answers", () => {
    const every = cities.map(({ slug }) => slug);
    expect(differences(site(every), site(every))).toEqual([]);
  });

  it("would show a changed byte, a missing file and another order", () => {
    const tree = site(["seoul"]);
    const bytes = Buffer.from(tree.get(seoulFile)!);
    bytes[bytes.length - 1] ^= 1;
    expect(differences(tree, new Map(tree))).toEqual([]);
    expect(differences(tree, new Map(tree).set(seoulFile, bytes))).toEqual([seoulFile]);
    expect(differences(tree, new Map([...tree].filter(([file]) => file !== seoulFile)))).toEqual(["file list"]);
    expect(differences(tree, new Map([...tree].reverse()))).toEqual(["file list"]);
  });

  it("builds all 62 cities under the index of their language", () => {
    const tree = site(cities.map(({ slug }) => slug));
    const { pages } = manifestOf(tree);
    expect(pages.filter(({ kind }) => kind === "city").map(({ address, lastmod }) => [address, lastmod]).sort())
      .toEqual(cities.map((city) => [`/${city.language}/weather/${city.slug}/`, dataTimeOf(city)]).sort());
    for (const language of languages) {
      const links = [...tree.get(`${language}/weather/index.html`)!.toString().matchAll(/<li><a href="([^"]+)">([^<]+)<\/a>/g)];
      expect(links.map(([, address, name]) => [address, name]))
        .toEqual(cities.filter((city) => city.language === language).map(({ slug, name }) => [`/${language}/weather/${slug}/`, name]));
    }
    expect(inspect(tree)).toEqual([]);
  });

  it("keeps the other 60 pages as they are when one city is missing and one has no readable time", () => {
    const full = site(cities.map(({ slug }) => slug));
    const views = new Map(cities.flatMap((city) => {
      const answer = answerFor(city);
      if (city.slug === "paris") answer.thisTime[1].stnDateTime = "soon";
      const fetched = city.slug === "tokyo" ? { failure: new CityError("timeout", "No answer") } : { answer };
      const outcome = decideCity({ request: siteRequest(city, releasePolicy), policy: releasePolicy, now: runAt, fetched });
      return "view" in outcome ? [[city.slug, outcome.view] as const] : [];
    }));
    expect(views.size).toBe(60);
    const reduced = buildSite({ ...styles, providers: [...pageProviders, cityProvider(cities, views)] });
    const changed = [...full.keys()].filter((file) => !reduced.get(file)?.equals(full.get(file)!)).sort();
    expect(changed).toEqual(["fr/weather/index.html", "fr/weather/paris/index.html", "ja/weather/index.html", "ja/weather/tokyo/index.html", "manifest.json", "sitemap.xml"]);
    expect(reduced.get("fr/weather/index.html")!.toString()).not.toContain("paris");
    expect(inspect(reduced)).toEqual([]);
  });

  it("cannot be reached by the test inputs from any source of the build", () => {
    const root = fileURLToPath(new URL("../../", import.meta.url));
    const sources = (readdirSync(root, { recursive: true }) as string[])
      .filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts") && !file.startsWith(join("cities", "tests")));
    expect(sources).toContain("build.ts");
    expect(sources.filter((file) => /tests\/|fixtures/.test(readFileSync(join(root, file), "utf8")))).toEqual([]);
  });
});

describe("the tree check of city pages", () => {
  const grants = Object.values(syntheticPolicy.air);
  const plain = site(all);
  const aired = site(all, syntheticPolicy);
  const edit = (tree: SiteTree, from: string | RegExp, to: string, file = seoulFile): SiteTree => {
    const source = tree.get(file)!.toString();
    const changed = source.replace(from, to);
    expect(changed).not.toBe(source);
    return new Map(tree).set(file, Buffer.from(changed));
  };
  const time = `<time data-weather datetime="${dataTime}">`;

  it("accepts a permitted source and refuses it without the permission", () => {
    expect(inspect(aired, grants)).toEqual([]);
    expect(inspect(aired).map(({ address, rule }) => [address, rule])).toEqual(["busan", "daegu", "seoul"].map((name) => [`/ko/weather/${name}/`, "city"]));
  });

  it.each<[string, string | RegExp, string]>([
    ["no air source", ' data-air-source="none"', ""],
    ["an unknown air source", 'data-air-source="none"', 'data-air-source="google"'],
    ["a second main element", "</main>", '</main><main data-air-source="none"></main>'],
    ["no weather time", " data-weather", ""],
    ["a second weather time", "</main>", `${time}</time></main>`],
    ["a weather time of another instant", /data-weather datetime="[^"]+"/, 'data-weather datetime="2026-09-24T08:00:00+09:00"'],
    ["the same instant in another form", /data-weather datetime="[^"]+"/, 'data-weather datetime="2026-09-23T23:50:00Z"'],
    ["an air section", "</main>", '<section data-air-section="airkorea"></section></main>'],
    ["an air credit", "</main>", '<a data-air-credit href="https://www.airkorea.or.kr/">AirKorea</a></main>'],
    ["an unmarked air value", "</main>", "<p>31 µg/m³</p></main>"],
    ["an unmarked link to an air source", "</main>", '<a href="https://www.airkorea.or.kr/">Source</a></main>'],
  ])("reports %s on a page without air", (_name, from, to) => {
    const found = inspect(edit(plain, from, to));
    expect(found).toContainEqual(expect.objectContaining({ address: "/ko/weather/seoul/", rule: "city" }));
    expect(new Set(found.map(({ address }) => address))).toEqual(new Set(["/ko/weather/seoul/"]));
  });

  it.each<[string, string | RegExp, string]>([
    ["none on its main element", 'data-air-source="airkorea"', 'data-air-source="none"'],
    ["another section source", 'data-air-section="airkorea"', 'data-air-section="openweather"'],
    ["no section", / data-air-section="airkorea"/, ""],
    ["a second section", "</main>", '<section data-air-section="airkorea"></section></main>'],
    ["a hidden section", 'data-air-section="airkorea"', 'data-air-section="airkorea" hidden'],
    ["no value", / data-air-value/g, ""],
    ["an empty value", /<dd data-air-value>[^<]*/, "<dd data-air-value>"],
    ["no observation time", " data-air-time", ""],
    ["an observation time without an offset", /data-air-time datetime="[^"]+"/, 'data-air-time datetime="2026-09-24T09:00:00"'],
    ["no credit", " data-air-credit", ""],
    ["another credit link", 'data-air-credit href="https://www.airkorea.or.kr/"', 'data-air-credit href="https://example.invalid/"'],
    ["another credit text", /(data-air-credit [^>]+>)[^<]+/, "$1Other"],
    ["no notice", " data-air-notice", ""],
    ["another notice", /(<p data-air-notice>)[^<]+/, "$1Other"],
    ["a value outside the section", "</main>", "<p data-air-value>31</p></main>"],
  ])("reports %s on a page with air", (_name, from, to) => {
    expect(inspect(edit(aired, from, to), grants)).toContainEqual(expect.objectContaining({ address: "/ko/weather/seoul/", rule: "city" }));
  });

  it.each(["today", "2026-09-24 08:50", "2026-02-30T00:00:00Z", ""])("reports the time %j in both the page and the manifest", (value) => {
    const tree = new Map(edit(plain, `data-weather datetime="${dataTime}"`, `data-weather datetime="${value}"`));
    const manifest = manifestOf(tree);
    manifest.pages.find(({ address }) => address === "/ko/weather/seoul/")!.lastmod = value;
    tree.set("manifest.json", Buffer.from(JSON.stringify(manifest)));
    // The sitemap of the build has the right time, so it differs from this manifest, too.
    expect(inspect(tree)).toEqual([
      { address: "/sitemap.xml", rule: "sitemap", detail: "Wrong lastmod of /ko/weather/seoul/" },
      expect.objectContaining({ address: "/ko/weather/seoul/", rule: "city" }),
    ]);
  });

  it("reports air marks on other pages and a city that its index does not list", () => {
    const marked = edit(plain, "</main>", '<section data-air-section="airkorea"></section></main>', "ko/weather/index.html");
    expect(inspect(marked)).toEqual([expect.objectContaining({ address: "/ko/weather/", rule: "city" })]);
    const unlisted = edit(plain, /<li><a href="\/ko\/weather\/seoul\/"[\s\S]*?<\/li>/, "", "ko/weather/index.html");
    expect(inspect(unlisted)).toEqual([expect.objectContaining({ address: "/ko/weather/seoul/", rule: "city" })]);
  });
});

// The checks that run before `npm ci` import these modules with Node alone.
it("leaves the build and the source providers usable without an installation", () => {
  const folder = mkdtempSync(join(tmpdir(), "no-install-"));
  try {
    for (const path of ["landing/site", "landing/root/sitemap.xml", "web/src/i18n"]) {
      cpSync(new URL(`../../../../${path}`, import.meta.url), join(folder, path), { recursive: true });
    }
    const script = `
      import { readFileSync } from "node:fs";
      import { buildSite } from "./landing/site/build.ts";
      import { contentProviders, pageProviders } from "./landing/site/pages.ts";
      const tree = buildSite({
        providers: pageProviders, tokenStylesheet: "", siteStylesheet: "", marketingSitemap: readFileSync("landing/root/sitemap.xml", "utf8"),
      });
      console.log(contentProviders.length, tree.has("404.html"), tree.get("sitemap.xml").toString().split("<url>").length - 1);`;
    const output = execFileSync(process.execPath, ["--input-type=module", "--eval", script], {
      cwd: folder, encoding: "utf8", env: { ...process.env, NODE_OPTIONS: "" }, stdio: ["ignore", "pipe", "pipe"],
    });
    expect(output).toBe("1 true 3\n");
  } finally {
    rmSync(folder, { recursive: true });
  }
});
