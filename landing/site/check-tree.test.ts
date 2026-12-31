import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildSite, type SiteTree } from "./build.ts";
import { catalogKeys } from "./catalogs/index.ts";
import { checkTree, knownSiteAddresses } from "./check-tree.ts";
import { languages, pageFile, type PageEntry, type SiteManifest } from "./manifest.ts";
import { cityIndexPage } from "./templates/city-index.ts";
import { notFoundPage } from "./templates/not-found.ts";

const lastmod = "2026-12-13T00:00:00Z";
const guideAddress = "/en/guide/uv-index/";
const helpAddress = "/en/help/";
const schema = "https://schema.org";
const breadcrumbs = {
  "@type": "BreadcrumbList",
  itemListElement: [
    { "@type": "ListItem", position: 1, name: "Home", item: "https://todayweather.ai/" },
    { "@type": "ListItem", position: 2, name: "UV index" },
  ],
};
const faq = {
  "@type": "FAQPage",
  mainEntity: [{ "@type": "Question", name: "What is the UV index?", acceptedAnswer: { "@type": "Answer", text: "It tracks UV intensity." } }],
};
const jsonLd = (value: unknown) => `<script type="application/ld+json">${JSON.stringify(value)}</script>`;
const helpBlock = jsonLd({ "@context": schema, ...faq });
const guideBlock = jsonLd({ "@context": schema, ...breadcrumbs });
const pages: PageEntry[] = [
  ...languages.map((language) => cityIndexPage(language, [])),
  {
    address: guideAddress, language: "en", kind: "guide", lastmod, title: "UV index",
    description: "How to read the UV index",
    body: () => "<h1>UV <em>index</em></h1>" + guideBlock,
  },
  {
    address: "/ko/guide/uv-index/", language: "ko", kind: "guide", lastmod, title: "자외선 지수",
    description: "자외선 지수 읽는 법", body: () => "<h1>자외선 지수</h1>",
  },
  {
    address: helpAddress, language: "en", kind: "help", lastmod, title: "Help",
    description: "Get help using TodayWeather", body: () => "<h1>Help</h1>" + helpBlock,
  },
  notFoundPage(),
];
const clean = buildSite({ providers: [() => pages], tokenStylesheet: "", siteStylesheet: "main { margin: 0; }" });
const inspect = (tree: SiteTree) => checkTree(tree, { catalogKeys });

function replacePage(tree: Map<string, Buffer>, address: string, change: (source: string) => string): void {
  const path = pageFile(address);
  const original = tree.get(path)!.toString("utf8");
  const changed = change(original);
  expect(changed).not.toEqual(original);
  tree.set(path, Buffer.from(changed));
}

function withoutReciprocalLink(tree: Map<string, Buffer>) {
  const manifest = JSON.parse(tree.get("manifest.json")!.toString()) as SiteManifest;
  const translated = manifest.pages.find(({ address }) => address === "/ko/guide/uv-index/")!;
  translated.alternates = [];
  tree.set("manifest.json", Buffer.from(JSON.stringify(manifest)));
  replacePage(tree, translated.address, (html) => html.replace(/  <link rel="alternate"[^\n]+\n/g, ""));
}

describe("checkTree", () => {
  it("accepts the seven-language tree with an empty English index, BreadcrumbList and FAQPage", () => {
    expect(inspect(clean)).toEqual([]);
  });

  it("accepts valid graph data, resolved fragments and unrequested HTTPS links", () => {
    const tree = new Map(clean);
    replacePage(tree, helpAddress, (html) => html.replace(helpBlock, jsonLd({
      "@context": schema,
      "@graph": [
        { "@type": "Organization", name: "주식회사 플라잉", url: "https://todayweather.ai/" },
        { "@type": "WebSite", name: "TodayWeather", url: "https://todayweather.ai/" },
      ],
    }) + `<a href="../guide/uv-index/#main">Guide</a><a href="https://example.invalid/file">Reference</a>`));
    expect(inspect(tree)).toEqual([]);
  });

  it.each([
    ["wrong language", guideAddress, "head", '<html lang="en">', '<html lang="ko">'],
    ["missing canonical", guideAddress, "head", '<link rel="canonical" href="https://todayweather.ai/en/guide/uv-index/">', ""],
    ["missing title", guideAddress, "head", "<title>UV index</title>", ""],
    ["missing description", guideAddress, "head", '<meta name="description" content="How to read the UV index">', ""],
    ["ordinary script", guideAddress, "scripts-and-styles", "</main>", "<script>start()</script></main>"],
    ["style element", guideAddress, "scripts-and-styles", "</main>", "<style>main { margin: 0; }</style></main>"],
    ["style attribute", guideAddress, "scripts-and-styles", "<h1>", '<h1 style="color: red">'],
    ["mixed-case event handler", guideAddress, "scripts-and-styles", "<h1>", '<h1 OnClick="return false">'],
    ["base element", guideAddress, "scripts-and-styles", "</head>", '<BASE href="https://example.invalid/"></head>'],
    ["mixed-case meta refresh", guideAddress, "scripts-and-styles", "</head>", '<meta HTTP-EQUIV="ReFrEsH" content="0; url=/"></head>'],
    ["API origin in text", guideAddress, "scripts-and-styles", "</main>", "<p>https://todayweather.wizardfactory.net</p></main>"],
    ["API scheme-relative URL", guideAddress, "scripts-and-styles", "</main>", '<a href="//todayweather.wizardfactory.net/weather">API</a></main>'],
    ["API hostname via URL decoding", guideAddress, "scripts-and-styles", "</main>", '<a href="https://%74odayweather.wizardfactory.net./">API</a></main>'],
    ["ad script", guideAddress, "scripts-and-styles", "</main>", '<script src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js"></script></main>'],
    ["dead local link", guideAddress, "links-and-assets", "</main>", '<a href="/no-page/">Missing</a></main>'],
    ["dead same-origin absolute link", guideAddress, "links-and-assets", "</main>", '<a href="https://todayweather.ai/no-page/">Missing</a></main>'],
    ["dead asset", guideAddress, "links-and-assets", "</main>", '<img src="/site-assets/dead/image.png" alt="Missing"></main>'],
    ["dead second srcset candidate", guideAddress, "links-and-assets", "</main>", '<img srcset="/favicon.ico 1x, /missing.png 2x" alt="Missing"></main>'],
    ["disallowed scheme in srcset", guideAddress, "links-and-assets", "</main>", '<img srcset="data:image/png;base64,AAAA 1x, /favicon.ico 2x" alt="Image"></main>'],
    ["blocked host in srcset", guideAddress, "scripts-and-styles", "</main>", '<img srcset="/favicon.ico, //%70agead2.googlesyndication.com./image.png 2x" alt="Image"></main>'],
    ["dead form action", guideAddress, "links-and-assets", "</main>", '<form action="/missing/"></form></main>'],
    ["dead button formaction", guideAddress, "links-and-assets", "</main>", '<button formaction="/missing/">Submit</button></main>'],
    ["dead video poster", guideAddress, "links-and-assets", "</main>", '<video poster="/missing.png"></video></main>'],
    ["dead object data", guideAddress, "links-and-assets", "</main>", '<object data="/missing.png"></object></main>'],
    ["misspelled mobile page", guideAddress, "links-and-assets", "</main>", '<a href="/mobile/privasy.en.html">Privacy</a></main>'],
    ["missing fragment id", guideAddress, "links-and-assets", 'href="#main"', 'href="#absent"'],
    ["wrong fragment in another built page", guideAddress, "links-and-assets", "</main>", '<a href="/en/help/#missing">Help</a></main>'],
    ["javascript link", guideAddress, "links-and-assets", "</main>", '<a href="javascript:open()">Bad link</a></main>'],
    ["HTTP link", guideAddress, "links-and-assets", "</main>", '<a href="http://example.invalid/">Bad link</a></main>'],
    ["missing x-default", guideAddress, "hreflang", '<link rel="alternate" hreflang="x-default" href="https://todayweather.ai/en/guide/uv-index/">', ""],
    ["wrong hreflang address", guideAddress, "hreflang", 'hreflang="ko" href="https://todayweather.ai/ko/guide/uv-index/"', 'hreflang="ko" href="https://todayweather.ai/ko/weather/"'],
    ["unexpected hreflang on an untranslated page", helpAddress, "hreflang", "</head>", '<link rel="alternate" hreflang="en" href="https://todayweather.ai/en/help/"></head>'],
    ["catalog key in text", guideAddress, "text", "</main>", "<p>sectionWeather</p></main>"],
    ["catalog key in attribute", guideAddress, "text", "</main>", '<p aria-label="sectionWeather">Weather</p></main>'],
    ["unreplaced placeholder", guideAddress, "text", "</main>", "<p>High: {name}</p></main>"],
    ["unreplaced double-braced placeholder", guideAddress, "text", "</main>", '<img alt="High: {{name}}" src="/favicon.ico"></main>'],
    ["undefined text node", guideAddress, "text", "</main>", "<p>undefined</p></main>"],
    ["NaN text node", guideAddress, "text", "</main>", "<p>NaN</p></main>"],
    ["empty heading", guideAddress, "text", "<h1>UV <em>index</em></h1>", "<h1> <em></em> </h1>"],
    ["malformed JSON", helpAddress, "structured-data", helpBlock, '<script type="application/ld+json">{"@context":</script>'],
    ["missing required property", helpAddress, "structured-data", helpBlock, jsonLd({ "@context": schema, "@type": "FAQPage" })],
    ["unknown top-level type", helpAddress, "structured-data", helpBlock, jsonLd({ "@context": schema, "@type": "WeatherForecast" })],
    ["incorrect breadcrumb position", guideAddress, "structured-data", guideBlock, jsonLd({ "@context": schema, ...breadcrumbs, itemListElement: [{ "@type": "ListItem", position: 3, name: "Home" }] })],
    ["missing breadcrumb item before the last", guideAddress, "structured-data", guideBlock, jsonLd({ "@context": schema, ...breadcrumbs, itemListElement: [{ "@type": "ListItem", position: 1, name: "Home" }, { "@type": "ListItem", position: 2, name: "UV index" }] })],
    ["wrong answer type", helpAddress, "structured-data", helpBlock, jsonLd({ "@context": schema, "@type": "FAQPage", mainEntity: [{ "@type": "Question", name: "Question", acceptedAnswer: { "@type": "Thing", text: "Answer" } }] })],
    ["placeholder in JSON-LD text", helpAddress, "text", helpBlock, helpBlock.replace("It tracks UV intensity.", "UV is {value}.")],
    ["missing noindex", "/404.html", "not-found", '<meta name="robots" content="noindex">', ""],
  ] as const)("reports %s on its page", (_defect, address, rule, siteText, alteredText) => {
    const tree = new Map(clean);
    replacePage(tree, address, (html) => html.replace(siteText, alteredText));
    const violations = inspect(tree);
    expect(violations).toContainEqual(expect.objectContaining({ address, rule }));
    expect([...new Set(violations.map((violation) => violation.address))]).toEqual([address]);
  });

  it("accepts srcset candidates with a comma in a URL and with mixed descriptors", () => {
    const tree = new Map(clean);
    replacePage(tree, guideAddress, (html) => html.replace("</main>",
      '<img srcset="/favicon.ico?name=first,second 1x, /apple-touch-icon.png 2x" alt="Icons">' +
      '<source srcset="/favicon.ico 16w, /apple-touch-icon.png 180w"></main>',
    ));
    expect(inspect(tree)).toEqual([]);
  });

  it("reports a missing manifest page file under its address", () => {
    const tree = new Map(clean);
    tree.delete(pageFile(helpAddress));
    expect(inspect(tree)).toEqual([expect.objectContaining({ address: helpAddress, rule: "file" })]);
  });

  it("reports an unlisted file under its path", () => {
    const tree = new Map(clean);
    tree.set("unlisted.html", Buffer.from("<p>extra</p>"));
    expect(inspect(tree)).toEqual([expect.objectContaining({ address: "/unlisted.html", rule: "file" })]);
  });

  it("reports an alternate missing its reciprocal manifest link", () => {
    const tree = new Map(clean);
    withoutReciprocalLink(tree);
    expect(inspect(tree)).toEqual([expect.objectContaining({ address: guideAddress, rule: "hreflang" })]);
  });

  it.each([
    ["a dated city index", "/ko/weather/", lastmod, "city"],
    ["a dated not-found page", "/404.html", lastmod, "not-found"],
    ["an undated guide", guideAddress, null, "file"],
    ["a guide with an impossible date", guideAddress, "2026-02-30T00:00:00Z", "file"],
    ["an undated help page", helpAddress, null, "file"],
  ])("reports %s", (_name, address, value, rule) => {
    const tree = new Map(clean);
    const manifest = JSON.parse(tree.get("manifest.json")!.toString()) as SiteManifest;
    manifest.pages.find((page) => page.address === address)!.lastmod = value;
    tree.set("manifest.json", Buffer.from(JSON.stringify(manifest)));
    expect(inspect(tree)).toEqual([expect.objectContaining({ address, rule, detail: "Invalid lastmod" })]);
  });

  it("reports absent or malformed manifest data", () => {
    const tree = new Map(clean);
    tree.delete("manifest.json");
    expect(inspect(tree)).toEqual([expect.objectContaining({ address: "/manifest.json", rule: "file" })]);
    tree.set("manifest.json", Buffer.from('{"pages":[{}]}'));
    expect(inspect(tree)).toEqual([expect.objectContaining({ address: "/manifest.json", rule: "file" })]);
  });

  it("allows known marketing addresses and root icons backed by their source files", () => {
    const files = new Map([
      ["/", "landing/ko/index.html"],
      ["/ko/compare/", "landing/ko/compare/index.html"],
      ["/ko/widget/", "landing/ko/widget/index.html"],
      ["/favicon.ico", "landing/root/favicon.ico"],
      ["/apple-touch-icon.png", "landing/root/apple-touch-icon.png"],
    ]);
    expect([...knownSiteAddresses].filter((address) => !address.startsWith("/mobile/")).sort()).toEqual([...files.keys()].sort());
    expect([...knownSiteAddresses].filter((address) => address.startsWith("/mobile/"))).toHaveLength(21);
    const tree = new Map(clean);
    for (const file of files.values()) expect(existsSync(file), file).toBe(true);
    const links = [...knownSiteAddresses].map((address) => `<a href="${address}">Link</a>`).join("");
    replacePage(tree, helpAddress, (html) => html.replace("</main>", links + "</main>"));
    expect(inspect(tree)).toEqual([]);
  });
});
