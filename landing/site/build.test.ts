import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildSite, readTree, writeTree, type BuildInputs, type SiteTree } from "./build.ts";
import { catalogs } from "./catalogs/index.ts";
import { createManifest, languages, pageFile, type PageEntry } from "./manifest.ts";
import { pageProviders } from "./pages.ts";
import { cityIndexPage } from "./templates/city-index.ts";
import { escapeHtml } from "./templates/escape.ts";
import { renderShell } from "./templates/shell.ts";

const lastmod = "2026-12-13T01:02:03Z";
const tokenStylesheet = ":root { --sample: 1; }\n";
const siteStylesheet = "main { margin: 0; }\n";
const marketingSitemap = readFileSync(new URL("../root/sitemap.xml", import.meta.url), "utf8");
const help: PageEntry = {
  address: "/ko/help/", language: "ko", kind: "help", lastmod,
  title: "이용 안내", description: "오늘날씨 이용 안내", body: () => "<h1>이용 안내</h1>",
};
const city = (language: "ko" | "ja", slug: string, title: string): PageEntry => ({
  address: `/${language}/weather/${slug}/`, language, kind: "city",
  title, description: title, lastmod,
  body: ({ escape }) => `<h1>${escape(title)}</h1>`,
});
const cities = [city("ko", "seoul", "서울"), city("ko", "busan", "부산"), city("ja", "tokyo", "東京")];
const cityLinks = cities.map(({ title, address }) => ({ name: title, address }));
const inputs: BuildInputs = {
  tokenStylesheet, siteStylesheet, marketingSitemap, providers: [
    ...pageProviders,
    () => [...languages.map((language) => cityIndexPage(language, cityLinks)), help, ...cities],
  ],
};

function html(tree: SiteTree, address: string): string {
  return tree.get(pageFile(address))!.toString("utf8");
}

describe("buildSite", () => {
  it.each([
    ["ko", "오늘날씨", "개인정보처리방침", "고객지원", "한국어"],
    ["en", "TodayWeather", "Privacy policy", "Support", "English"],
    ["ja", "TodayWeather", "プライバシーポリシー", "サポート", "日本語"],
    ["de", "TodayWeather", "Datenschutzerklärung", "Support", "Deutsch"],
    ["fr", "TodayWeather", "Politique de confidentialité", "Assistance", "Français"],
    ["pt", "TodayWeather", "Política de privacidade", "Suporte", "Português"],
    ["es", "TodayWeather", "Política de privacidad", "Soporte", "Español"],
  ] as const)("renders the %s shared shell and language-specific policy links", (language, brand, privacy, support, name) => {
    const tree = buildSite(inputs);
    const page = html(tree, `/${language}/weather/`);
    const path = language === "ko" ? "/" : `/${language}/weather/`;
    const suffix = language === "ko" ? "" : `.${language}`;
    expect(page).toContain(`<html lang="${language}">`);
    expect(page).toMatch(/<header\b[\s\S]*<\/header>/);
    const footer = page.match(/<footer\b[\s\S]*<\/footer>/)?.[0];
    const markedOperator = '<span lang="ko">주식회사 플라잉</span>';
    if (language === "ko") {
      expect(footer).toContain("<p>주식회사 플라잉 ·");
      expect(footer).not.toContain(markedOperator);
    } else {
      expect(footer).toContain(markedOperator);
    }
    expect(page).toContain(`href="${path}">${brand}</a>`);
    expect(page).toContain(`href="/mobile/privacy${suffix}.html">${privacy}</a>`);
    expect(page).toContain(`href="/mobile/terms${suffix}.html"`);
    expect(page).toContain(`href="/mobile/support${suffix}.html">${support}</a>`);
    expect(page).toContain('href="mailto:todayweather@wizardfactory.net"');
    expect(page).toContain('href="#main"');
    expect(page).toContain('id="main"');
    const otherPage = html(tree, language === "ko" ? "/en/weather/" : "/ko/weather/");
    expect(otherPage).toContain(`href="/${language}/weather/">${name}</a>`);
    expect(page).toContain(`hreflang="${language}" href="https://todayweather.ai/${language}/weather/"`);
    expect(page).toContain('hreflang="x-default" href="https://todayweather.ai/en/weather/"');
  });

  it("renders section and home links only for the shell's language and its available pages", () => {
    const tree = buildSite(inputs);
    expect(html(tree, "/ko/weather/")).toContain('href="/ko/help/">이용 안내</a>');
    expect(html(tree, "/en/weather/")).not.toContain('href="/ko/help/"');
    expect(html(tree, "/en/weather/")).not.toContain('href="/en/help/"');
    const sourceTree = buildSite({ tokenStylesheet, siteStylesheet, marketingSitemap, providers: pageProviders });
    expect(html(sourceTree, "/404.html")).toContain('href="/">TodayWeather</a>');
    expect(html(sourceTree, "/404.html")).not.toContain("/en/weather/");
  });

  it("escapes titles, descriptions and catalog text before inserting them in HTML", () => {
    const test = { ...help, title: 'Title < & "', description: 'Description < & "' };
    const manifest = createManifest([test]);
    const page = renderShell(manifest.pages[0], manifest, {
      ...catalogs.ko, skipToContent: 'Skip < & "',
    }, "/site-assets/test/site.css", "");
    expect(page).toContain("<title>Title &lt; &amp; &quot;</title>");
    expect(page).toContain('content="Description &lt; &amp; &quot;"');
    expect(page).toContain('href="#main">Skip &lt; &amp; &quot;</a>');
    expect(escapeHtml("<&\"'>")).toBe("&lt;&amp;&quot;&#39;&gt;");
  });

  it("marks only the main element of a city page with its air source and escapes it", () => {
    const seoul = { ...cities[0], main: { airSource: "none" as const, request: "0a1b" } };
    const tree = buildSite({ ...inputs, providers: [() => [cityIndexPage("ko", cityLinks.slice(0, 1)), help, seoul]] });
    expect(html(tree, "/ko/weather/seoul/")).toContain('<main id="main" class="site-inner site-main" data-air-source="none" data-request="0a1b">');
    for (const address of ["/ko/weather/", "/ko/help/"]) expect(html(tree, address)).not.toMatch(/data-air-source|data-request/);
    expect(tree.get("manifest.json")!.toString()).not.toContain("airSource");
    const manifest = createManifest([seoul]);
    const hostile = renderShell(manifest.pages[0], manifest, catalogs.ko, "/s.css", "", { airSource: '"><b>' as "none", request: '"><i>' });
    expect(hostile).toContain('data-air-source="&quot;&gt;&lt;b&gt;" data-request="&quot;&gt;&lt;i&gt;">');
  });

  it("lists only the index language's cities in input order", () => {
    const tree = buildSite(inputs);
    const main = html(tree, "/ko/weather/").match(/<main\b[\s\S]*<\/main>/)![0];
    expect([...main.matchAll(/<a href="([^"]+)"/g)].map((match) => match[1])).toEqual([
      "/ko/weather/seoul/", "/ko/weather/busan/",
    ]);
    expect(main).toContain(">서울</a>");
    expect(main).toContain(">부산</a>");
    expect(main).not.toContain("東京");
    expect(html(tree, "/en/weather/")).toContain("<h1>Weather by city</h1>");
    expect(html(tree, "/en/weather/")).toContain("No city pages are available right now.");
  });

  it("puts noindex and links to only the registered city indexes on the 404", () => {
    const partial = buildSite({
      tokenStylesheet, siteStylesheet, marketingSitemap,
      providers: [...pageProviders, () => [cityIndexPage("ko", []), help]],
    });
    const page = html(partial, "/404.html");
    expect(page).toContain('<meta name="robots" content="noindex">');
    expect(page).toContain("<h1>Page not found</h1>");
    expect(page).toContain('href="/ko/weather/">한국어</a>');
    expect(page).not.toContain('href="/ko/help/"');
    for (const language of languages.slice(1)) expect(page).not.toContain(`href="/${language}/weather/"`);
    expect(page).not.toContain("hreflang");
    expect(Object.keys(JSON.parse(partial.get("manifest.json")!.toString()))).toContain("pages");
  });

  it("uses a SHA-256 address of the exact token and site stylesheet bytes", () => {
    const first = buildSite(inputs);
    const css = Buffer.from(tokenStylesheet + siteStylesheet);
    const hash = createHash("sha256").update(css).digest("hex").slice(0, 12);
    const path = `site-assets/${hash}/site.css`;
    expect(first.get(path)).toEqual(css);
    expect(html(first, "/404.html")).toContain(`href="/${path}"`);
    const changed = buildSite({ ...inputs, siteStylesheet: "main { margin: 2px; }\r\n" });
    expect(changed.has(path)).toBe(false);
    expect([...changed].find(([name]) => /^site-assets\//.test(name))![1].toString()).not.toContain("\r");
  });

  it("builds the same ordered file list and bytes twice and round-trips through disk", () => {
    const first = buildSite(inputs);
    expect([...buildSite(inputs)]).toEqual([...first]);
    const dir = mkdtempSync(join(tmpdir(), "todayweather-site-"));
    try {
      writeFileSync(join(dir, "stale.txt"), "old");
      writeTree(first, dir);
      expect([...readTree(dir)].sort()).toEqual([...first].sort());
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("what the build refuses", () => {
  const styles = { tokenStylesheet, siteStylesheet };
  const listed = (...entries: string[]) =>
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${entries.map((entry) => `<url>${entry}</url>`).join("")}</urlset>`;
  const home = "<loc>https://todayweather.ai/</loc>";
  const builds = (text: string) => () => buildSite({ ...styles, marketingSitemap: text, providers: [() => [help]] });

  it("takes the marketing pages from the given list and from nowhere else", () => {
    const tree = buildSite({ ...styles, marketingSitemap: listed(home, "<loc>https://todayweather.ai/ko/new/</loc>"), providers: [() => [help]] });
    expect([...tree.get("sitemap.xml")!.toString().matchAll(/<loc>(.*?)<\/loc>/g)].map(([, address]) => address))
      .toEqual(["https://todayweather.ai/", "https://todayweather.ai/ko/new/", "https://todayweather.ai/ko/help/"]);
  });

  it.each([
    ["no list", "", /root element/],
    ["an empty list", listed(), /empty/],
    ["a dated page", listed(`${home}<lastmod>${lastmod}</lastmod>`), /address only: \//],
    ["a translated page", listed(`${home}<xhtml:link rel="alternate" hreflang="en" href="https://todayweather.ai/en/"/>`)
      .replace("<urlset ", '<urlset xmlns:xhtml="http://www.w3.org/1999/xhtml" '), /address only: \//],
    ["a repeated page", listed(home, home), /Repeated \//],
    ["a page of another host", listed("<loc>https://example.invalid/</loc>"), /Not an address of the site/],
    ["a host that only starts like the site", listed("<loc>https://todayweather.ai.example.invalid/</loc>"), /Not an address of the site/],
    ["an address with a query", listed("<loc>https://todayweather.ai/?a=1&amp;b=2</loc>"), /Not an address of the site/],
    ["an address that is not normal", listed("<loc>https://todayweather.ai/ko/../</loc>"), /Not an address of the site/],
    ["a generated page", listed(home, "<loc>https://todayweather.ai/ko/help/</loc>"), /also a generated page: \/ko\/help\//],
    ["two addresses in one entry", listed(home + home), /one loc/],
    ["markup that a sitemap doesn't need", listed(home).replace("<urlset", "<!DOCTYPE urlset><urlset"), /Unsupported markup/],
    ["an unknown character reference", listed("<loc>https://todayweather.ai/&eacute;/</loc>"), /character reference/],
    ["a wrong nesting", listed("<loc>https://todayweather.ai/</url></loc>"), /Unexpected <\/url>/],
  ])("stops with %s of marketing pages", (_name, text, message) => {
    expect(builds(text)).toThrow(message);
  });

  it.each([["no main heading", "<h2>x</h2>"], ["an empty main heading", "<h1> <em></em></h1>"], ["two main headings", "<h1>x</h1><h1>y</h1>"]])(
    "stops with %s on a page that has a breadcrumb", (_name, body) => {
      const build = (page: PageEntry) => () => buildSite({ ...inputs, providers: [() => [{ ...page, body: () => body }]] });
      expect(build(help)).toThrow("Expected one main heading on /ko/help/");
      expect(build(cityIndexPage("ko", []))).not.toThrow();
    });
});
