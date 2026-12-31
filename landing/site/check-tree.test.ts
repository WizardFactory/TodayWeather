import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildSite, type SiteTree } from "./build.ts";
import { catalogKeys } from "./catalogs/index.ts";
import { checkTree, knownSiteAddresses } from "./check-tree.ts";
import { languages, pageFile, type PageEntry, type SiteManifest } from "./manifest.ts";
import { cityIndexPage } from "./templates/city-index.ts";
import { escapeHtml } from "./templates/escape.ts";
import { notFoundPage } from "./templates/not-found.ts";

const lastmod = "2026-12-13T00:00:00Z";
const guideAddress = "/en/guide/uv-index/";
const helpAddress = "/en/help/";
const marketingSitemap = readFileSync(new URL("../root/sitemap.xml", import.meta.url), "utf8");
const jsonLd = (value: unknown) => `<script type="application/ld+json">${JSON.stringify(value)}</script>`;
/** The same for text with markup in it, which must neither end the script nor break the JSON. */
const safeJsonLd = (value: unknown) => `<script type="application/ld+json">${JSON.stringify(value).replaceAll("<", "\\u003c")}</script>`;
// The second question has everything that could end a script, a comment or a string too early.
const faq = [
  { name: "What is the UV index?", paragraphs: ["It tracks UV intensity."] },
  { name: `Is "5 < 6" & </script><script> 'safe'?`, paragraphs: ["Yes <!-- & \"always\" \\ \u2028 -->.", "It's text: </SCRIPT >"] },
];
const faqBody = faq.map(({ name, paragraphs }) =>
  `<h2>${escapeHtml(name)}</h2>${paragraphs.map((text) => `<p>${escapeHtml(text)}</p>`).join("")}`).join("");
const pages: PageEntry[] = [
  ...languages.map((language) => cityIndexPage(language, [])),
  {
    address: guideAddress, language: "en", kind: "guide", lastmod, title: "UV index",
    description: "How to read the UV index",
    body: () => "<h1>UV <em>index</em></h1>",
  },
  {
    address: "/ko/guide/uv-index/", language: "ko", kind: "guide", lastmod, title: "자외선 지수",
    description: "자외선 지수 읽는 법", body: () => "<h1>자외선 지수</h1>",
  },
  {
    address: helpAddress, language: "en", kind: "help", lastmod, title: "Help",
    description: "Get help using TodayWeather", faq,
    body: () => `<h1>Help</h1><p><a href="/">Home</a></p>${faqBody}<p><a href="/">Map</a></p>`,
  },
  notFoundPage(),
];
const clean = buildSite({ providers: [() => pages], marketingSitemap, tokenStylesheet: "", siteStylesheet: "main { margin: 0; }" });
const inspect = (tree: SiteTree) => checkTree(tree, { catalogKeys, marketingSitemap });

function replacePage(tree: Map<string, Buffer>, address: string, change: (source: string) => string): void {
  const path = pageFile(address);
  const original = tree.get(path)!.toString("utf8");
  const changed = change(original);
  expect(changed).not.toEqual(original);
  tree.set(path, Buffer.from(changed));
}

/** A block as the build wrote it, and the page with that block changed. */
function blockOf(address: string, type: string): Record<string, any> {
  const blocks = [...clean.get(pageFile(address))!.toString().matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)]
    .map(([, body]) => JSON.parse(body));
  const found = blocks.filter((block) => block["@type"] === type);
  expect(found, `${type} on ${address}`).toHaveLength(1);
  return found[0];
}

function withBlock(address: string, type: string, change: (block: Record<string, any>) => string): SiteTree {
  const markup = [...clean.get(pageFile(address))!.toString().matchAll(/<script type="application\/ld\+json">[\s\S]*?<\/script>/g)]
    .map(([block]) => block).find((block) => block.includes(`"@type":"${type}"`));
  const changed = change(blockOf(address, type));
  const tree = new Map(clean);
  replacePage(tree, address, (html) => html.replace(markup!, () => changed));
  return tree;
}

function withoutReciprocalLink(tree: Map<string, Buffer>) {
  const manifest = JSON.parse(tree.get("manifest.json")!.toString()) as SiteManifest;
  const translated = manifest.pages.find(({ address }) => address === "/ko/guide/uv-index/")!;
  translated.alternates = [];
  tree.set("manifest.json", Buffer.from(JSON.stringify(manifest)));
  replacePage(tree, translated.address, (html) => html.replace(/  <link rel="alternate"[^\n]+\n/g, ""));
}

describe("checkTree", () => {
  it("accepts the seven-language tree with empty city indexes, its sitemap and its structured data", () => {
    expect(inspect(clean)).toEqual([]);
  });

  it("accepts resolved fragments and unrequested HTTPS links", () => {
    const tree = new Map(clean);
    replacePage(tree, helpAddress, (html) => html.replace("</main>",
      `<a href="../guide/uv-index/#main">Guide</a><a href="https://example.invalid/file">Reference</a></main>`));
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
    expect(inspect(tree).filter(({ rule }) => rule !== "sitemap")).toEqual([expect.objectContaining({ address: guideAddress, rule: "hreflang" })]);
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
    expect(inspect(tree).filter((violation) => violation.rule !== "sitemap")).toEqual([expect.objectContaining({ address, rule, detail: "Invalid lastmod" })]);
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

describe("the structured data check", () => {
  it("reads the text of the page back from the data, whatever its characters", () => {
    expect(blockOf(guideAddress, "BreadcrumbList").itemListElement).toEqual([
      { "@type": "ListItem", position: 1, name: "TodayWeather", item: "https://todayweather.ai/en/weather/" },
      { "@type": "ListItem", position: 2, name: "UV index", item: "https://todayweather.ai/en/guide/uv-index/" },
    ]);
    expect(blockOf(helpAddress, "FAQPage").mainEntity).toEqual(faq.map(({ name, paragraphs }) =>
      ({ "@type": "Question", name, acceptedAnswer: { "@type": "Answer", text: paragraphs.join("\n\n") } })));
    expect(clean.get(pageFile(helpAddress))!.toString().match(/<\/script/gi)).toHaveLength(2);
  });

  it("ignores a difference in layout white space only", () => {
    const tree = new Map(clean);
    replacePage(tree, guideAddress, (html) => html.replace("UV <em>index</em>", "\n  UV\n  <em>index</em>\n"));
    replacePage(tree, helpAddress, (html) => html.replace("<p>It tracks UV", "<p>\n      It tracks\n      UV")
      .replace('"text":"It tracks UV', '"text":" It  tracks\\nUV'));
    expect(inspect(tree)).toEqual([]);
  });

  it("ignores layout white space in names and answers, also around the blank line between paragraphs", () => {
    expect(inspect(withBlock(guideAddress, "BreadcrumbList", (list) => {
      list.itemListElement[1].name = " UV \t\n  index\r\n";
      return jsonLd(list);
    }))).toEqual([]);
    for (const boundary of [" \n\n ", "\n\n\n"]) {
      expect(inspect(withBlock(helpAddress, "FAQPage", (page) => {
        page.mainEntity[0].name = "\nWhat  is the\n UV index? ";
        page.mainEntity[1].acceptedAnswer.text = faq[1].paragraphs.join(boundary);
        return safeJsonLd(page);
      })), JSON.stringify(boundary)).toEqual([]);
    }
  });

  it.each<[string, (list: Record<string, any>) => unknown]>([
    ["a space after the context", (list) => { list["@context"] += " "; }],
    ["a space after an entry type", (list) => { list.itemListElement[0]["@type"] += " "; }],
    ["a space after an address", (list) => { list.itemListElement[1].item += " "; }],
    ["a line break before an address", (list) => { list.itemListElement[0].item = `\n${list.itemListElement[0].item}`; }],
    ["a no-break space after a name", (list) => { list.itemListElement[1].name += "\u00a0"; }],
    ["a no-break space in a name", (list) => { list.itemListElement[1].name = "UV\u00a0index"; }],
    ["a wrong name", (list) => { list.itemListElement[0].name = "Home"; }],
    ["the name of the document title", (list) => { list.itemListElement[1].name = "UV index - TodayWeather"; }],
    ["a wrong address", (list) => { list.itemListElement[0].item = "https://todayweather.ai/"; }],
    ["a relative address", (list) => { list.itemListElement[1].item = "/en/guide/uv-index/"; }],
    ["an address of another host", (list) => { list.itemListElement[1].item = "https://example.invalid/en/guide/uv-index/"; }],
    ["a missing address of the last entry", (list) => { delete list.itemListElement[1].item; }],
    ["a wrong position", (list) => { list.itemListElement[1].position = 3; }],
    ["a position in text", (list) => { list.itemListElement[1].position = "2"; }],
    ["another order", (list) => { list.itemListElement.reverse().forEach((item: any, index: number) => { item.position = index + 1; }); }],
    ["a missing entry", (list) => { list.itemListElement.pop(); }],
    ["a repeated entry", (list) => { list.itemListElement.push({ ...list.itemListElement[1], position: 3 }); }],
    ["an entry that the page does not link to", (list) => {
      list.itemListElement.splice(1, 0, { "@type": "ListItem", position: 2, name: "Weather guides", item: "https://todayweather.ai/en/guide/" });
      list.itemListElement[2].position = 3;
    }],
    ["a wrong entry type", (list) => { list.itemListElement[0]["@type"] = "Thing"; }],
    ["another context", (list) => { list["@context"] = "http://schema.org"; }],
    ["no context", (list) => { delete list["@context"]; }],
    ["an extra property", (list) => { list.publisher = "TodayWeather"; }],
    ["another type", (list) => { list["@type"] = "WebSite"; }],
    ["no entries", (list) => { list.itemListElement = []; }],
  ])("reports a breadcrumb with %s", (_defect, change) => {
    const tree = withBlock(guideAddress, "BreadcrumbList", (list) => { change(list); return jsonLd(list); });
    expect(new Set(inspect(tree).map(({ address, rule }) => `${rule} ${address}`))).toEqual(new Set([`structured-data ${guideAddress}`]));
  });

  it.each<[string, (page: Record<string, any>) => unknown]>([
    ["a space before the context", (page) => { page["@context"] = ` ${page["@context"]}`; }],
    ["a space after a question type", (page) => { page.mainEntity[0]["@type"] += " "; }],
    ["a line break after an answer type", (page) => { page.mainEntity[1].acceptedAnswer["@type"] += "\n"; }],
    ["a no-break space before a question", (page) => { page.mainEntity[0].name = `\u00a0${page.mainEntity[0].name}`; }],
    ["a no-break space after an answer", (page) => { page.mainEntity[0].acceptedAnswer.text += "\u00a0"; }],
    ["a no-break space at the end of a paragraph", (page) => { page.mainEntity[1].acceptedAnswer.text = faq[1].paragraphs.join("\u00a0\n\n"); }],
    ["one line break between paragraphs", (page) => { page.mainEntity[1].acceptedAnswer.text = faq[1].paragraphs.join("\n"); }],
    ["an empty paragraph", (page) => { page.mainEntity[1].acceptedAnswer.text = faq[1].paragraphs.join("\n\n\n\n"); }],
    ["a paragraph cut in two", (page) => { page.mainEntity[0].acceptedAnswer.text = "It tracks\n\nUV intensity."; }],
    ["a blank line after an answer", (page) => { page.mainEntity[0].acceptedAnswer.text += "\n\n"; }],
    ["a false answer", (page) => { page.mainEntity[0].acceptedAnswer.text = "It tracks rain."; }],
    ["a shortened answer", (page) => { page.mainEntity[1].acceptedAnswer.text = faq[1].paragraphs[0]; }],
    ["paragraphs run together", (page) => { page.mainEntity[1].acceptedAnswer.text = faq[1].paragraphs.join(" "); }],
    ["a link label in an answer", (page) => { page.mainEntity[1].acceptedAnswer.text += "\n\nMap"; }],
    ["an answer in HTML", (page) => { page.mainEntity[0].acceptedAnswer.text = "<p>It tracks UV intensity.</p>"; }],
    ["a missing question", (page) => { page.mainEntity.pop(); }],
    ["a repeated question", (page) => { page.mainEntity.push(page.mainEntity[0]); }],
    ["another order", (page) => { page.mainEntity.reverse(); }],
    ["an invented question", (page) => { page.mainEntity[0].name = "What is ozone?"; }],
    ["a wrong answer type", (page) => { page.mainEntity[0].acceptedAnswer["@type"] = "Thing"; }],
    ["no questions", (page) => { delete page.mainEntity; }],
  ])("reports questions with %s", (_defect, change) => {
    const tree = withBlock(helpAddress, "FAQPage", (page) => {
      change(page);
      return safeJsonLd(page);
    });
    expect(inspect(tree)).toEqual([{ address: helpAddress, rule: "structured-data", detail: "FAQPage differs from the page" }]);
  });

  it("reports a changed heading or answer whose data stayed behind", () => {
    for (const [address, from, to] of [[guideAddress, "UV <em>", "The UV <em>"], [helpAddress, "UV intensity.</p>", "UV.</p>"]] as const) {
      const tree = new Map(clean);
      replacePage(tree, address, (html) => html.replace(from, to));
      expect(inspect(tree)).toEqual([expect.objectContaining({ address, rule: "structured-data" })]);
    }
  });

  const organization = { "@context": "https://schema.org", "@type": "Organization", name: "TodayWeather", url: "https://todayweather.ai/" };
  it.each<[string, string, string]>([
    ["an Organization on the help page", helpAddress, jsonLd(organization)],
    ["a graph", helpAddress, jsonLd({ "@context": "https://schema.org", "@graph": [organization] })],
    ["a weather type", guideAddress, jsonLd({ "@context": "https://schema.org", "@type": "WeatherForecast" })],
    ["a list instead of an object", guideAddress, jsonLd([organization])],
    ["malformed JSON", guideAddress, '<script type="application/ld+json">{"@context":</script>'],
    ["an empty block", guideAddress, '<script type="application/ld+json"></script>'],
    ["any block on a city index", "/ko/weather/", jsonLd(organization)],
    ["any block on the not-found page", "/404.html", jsonLd(organization)],
  ])("reports %s", (_defect, address, block) => {
    const tree = new Map(clean);
    replacePage(tree, address, (html) => html.replace("</head>", `${block}</head>`));
    expect(new Set(inspect(tree).map((violation) => `${violation.rule} ${violation.address}`))).toEqual(new Set([`structured-data ${address}`]));
  });

  it("reports a breadcrumb that is copied to an index, repeated or missing, and questions outside help", () => {
    const list = jsonLd(blockOf(guideAddress, "BreadcrumbList"));
    const defects: [string, (html: string) => string][] = [
      ["/en/weather/", (html) => html.replace("</head>", `${list}</head>`)],
      [guideAddress, (html) => html.replace("</head>", `${list}</head>`)],
      [guideAddress, (html) => html.replace(/ *<script type="application\/ld\+json">[\s\S]*?<\/script>\n?/, "")],
      [guideAddress, (html) => html.replace("</head>", `${jsonLd({ "@context": "https://schema.org", "@type": "FAQPage", mainEntity: [] })}</head>`)],
      [helpAddress, (html) => html.replace(/ *<script type="application\/ld\+json">\{[^\n]*FAQPage[^\n]*\n/, "")],
    ];
    for (const [address, change] of defects) {
      const tree = new Map(clean);
      replacePage(tree, address, change);
      expect(new Set(inspect(tree).map((violation) => `${violation.rule} ${violation.address}`))).toEqual(new Set([`structured-data ${address}`]));
    }
  });

  it("still reports every script that could run", () => {
    const body = JSON.stringify(organization);
    for (const script of ["<script>start()</script>", '<script type="module">start()</script>', '<script type="application/json">{}</script>',
      `<script type="application/ld+json" src="/x.js">${body}</script>`, `<script type="Application/LD+JSON">${body}</script>`,
      `<script type="application/ld+json" async>${body}</script>`]) {
      const tree = new Map(clean);
      replacePage(tree, guideAddress, (html) => html.replace("</head>", `${script}</head>`));
      expect(inspect(tree).map(({ address, rule }) => [address, rule]), script).toContainEqual([guideAddress, "scripts-and-styles"]);
    }
  });
});

describe("the sitemap check", () => {
  const url = (address: string) => `<loc>https://todayweather.ai${address}</loc>`;
  const edited = (change: (xml: string) => string): SiteTree => {
    const xml = clean.get("sitemap.xml")?.toString() ?? "";
    expect(xml, "the built sitemap").toContain(url(guideAddress));
    const changed = change(xml);
    expect(changed).not.toBe(xml);
    return new Map(clean).set("sitemap.xml", Buffer.from(changed));
  };
  /** The entry of an address, with its element and line break. */
  const entry = (address: string) => new RegExp(`  <url>\\n    ${url(address).replace(/[/.]/g, "\\$&")}[\\s\\S]*?</url>\\n`);

  it("reports a missing sitemap", () => {
    const tree = new Map(clean);
    tree.delete("sitemap.xml");
    expect(inspect(tree)).toEqual([expect.objectContaining({ address: "/sitemap.xml", rule: "sitemap" })]);
  });

  it.each<[string, (xml: string) => string]>([
    ["an entry of the not-found page", (xml) => xml.replace("</urlset>", `  <url>${url("/404.html")}</url>\n</urlset>`)],
    ["a dated city index", (xml) => xml.replace(url("/en/weather/"), `${url("/en/weather/")}<lastmod>${lastmod}</lastmod>`)],
    ["a dated marketing page", (xml) => xml.replace(url("/ko/compare/"), `${url("/ko/compare/")}<lastmod>${lastmod}</lastmod>`)],
    ["a content page without its date", (xml) => xml.replace(`<lastmod>${lastmod}</lastmod>`, "")],
    ["another date", (xml) => xml.replace(lastmod, "2026-12-14T00:00:00Z")],
    ["the same instant in another form", (xml) => xml.replace(lastmod, "2026-12-13T09:00:00+09:00")],
    ["an impossible date", (xml) => xml.replace(lastmod, "2026-02-30T00:00:00Z")],
    ["a missing page", (xml) => xml.replace(entry(guideAddress), "")],
    ["a missing marketing page", (xml) => xml.replace(/ *<url>\s*<loc>https:\/\/todayweather\.ai\/ko\/widget\/<\/loc>\s*<\/url>\n/, "")],
    ["a repeated page", (xml) => xml.replace(entry(helpAddress), "$&$&")],
    ["an unknown page", (xml) => xml.replace(url(helpAddress), url("/en/no-page/"))],
    ["a page of another host", (xml) => xml.replace(url(helpAddress), "<loc>https://example.invalid/en/help/</loc>")],
    ["an address over HTTP", (xml) => xml.replace(url(helpAddress), url(helpAddress).replace("https:", "http:"))],
    ["a missing language version", (xml) => xml.replace(/ *<xhtml:link [^>]*hreflang="ko"[^>]*\/>\n/, "")],
    ["a missing x-default", (xml) => xml.replace(/ *<xhtml:link [^>]*hreflang="x-default"[^>]*\/>\n/, "")],
    ["a wrong language version", (xml) => xml.replace(/hreflang="de"/, 'hreflang="fr"')],
    ["a language version of a marketing page", (xml) => xml.replace(url("/"), `${url("/")}<xhtml:link rel="alternate" hreflang="en" href="https://todayweather.ai/en/weather/"/>`)],
    ["another order of its entries", (xml) => {
      const block = entry(helpAddress).exec(xml)![0];
      return xml.replace(block, "").replace("</urlset>", `${block}</urlset>`);
    }],
    ["a comment", (xml) => xml.replace("</urlset>", "<!-- built today --></urlset>")],
    ["another element", (xml) => xml.replace(`<lastmod>${lastmod}</lastmod>`, `$&<priority>1.0</priority>`)],
    ["an unclosed element", (xml) => xml.replace("</urlset>", "")],
    ["another namespace", (xml) => xml.replace("http://www.sitemaps.org", "https://www.sitemaps.org")],
    ["text after its end", (xml) => `${xml}x`],
    ["no content", () => ""],
  ])("reports a sitemap with %s", (_defect, change) => {
    const violations = inspect(edited(change));
    expect(violations.length).toBeGreaterThan(0);
    expect(new Set(violations.map(({ address, rule }) => `${rule} ${address}`))).toEqual(new Set(["sitemap /sitemap.xml"]));
  });

  it("reports the sitemap of an earlier build", () => {
    const earlier = buildSite({ providers: [() => pages.filter(({ address }) => address !== helpAddress)], marketingSitemap, tokenStylesheet: "", siteStylesheet: "main { margin: 0; }" });
    const tree = new Map(clean).set("sitemap.xml", earlier.get("sitemap.xml") ?? Buffer.from(""));
    expect(inspect(tree)).toEqual([{ address: "/sitemap.xml", rule: "sitemap", detail: "Missing /en/help/" }]);
  });

  it("reports a second sitemap as an extra file", () => {
    const tree = new Map(clean).set("en/sitemap.xml", Buffer.from("<urlset/>"));
    expect(inspect(tree)).toEqual([expect.objectContaining({ address: "/en/sitemap.xml", rule: "file" })]);
  });

  it("reports a marketing list that changed after the build or cannot be used", () => {
    for (const changed of [marketingSitemap.replace("/ko/widget/", "/ko/share/"), marketingSitemap.replace("</urlset>", "")]) {
      expect(changed).not.toBe(marketingSitemap);
      const violations = checkTree(clean, { catalogKeys, marketingSitemap: changed });
      expect(violations.length).toBeGreaterThan(0);
      expect(new Set(violations.map(({ rule }) => rule))).toEqual(new Set(["sitemap"]));
    }
  });
});

describe("the way from the home page", () => {
  const guide = (name: string, links: string[] = []): PageEntry => ({
    address: `/ko/guide/${name}/`, language: "ko", kind: "guide", lastmod, title: name, description: name,
    body: () => `<h1>${name}</h1>${links.map((target) => `<p><a href="${target}">Next</a></p>`).join("")}`,
  });
  /** The guide index is one link from the home page, so `a` is two, `b` three and `c` four links away. */
  const treeOf = (guides: PageEntry[], first = '<a href="/ko/guide/a/">a</a>') => buildSite({
    providers: [() => [
      ...languages.map((language) => cityIndexPage(language, [])),
      { address: "/ko/guide/", language: "ko", kind: "guide-index", lastmod, title: "Guides", description: "Guides", body: () => `<h1>Guides</h1><p>${first}</p>` },
      { address: "/ko/help/", language: "ko", kind: "help", lastmod, title: "Help", description: "Help", faq, body: () => `<h1>Help</h1>${faqBody}` },
      ...guides, notFoundPage(),
    ]],
    marketingSitemap, tokenStylesheet: "", siteStylesheet: "",
  });
  const link = (...targets: string[]) => targets.map((target) => `<a href="${target}">x</a>`).join("");
  const three = ["/ko/weather/", "/ko/guide/", "/ko/help/"];
  const marketing = (home = link(...three, "/ko/widget/")) =>
    new Map([["/", home], ["/ko/compare/", link("/", ...three)], ["/ko/widget/", link("/", "/ko/compare/", ...three)]]);
  const found = (tree: SiteTree, marketingPages: ReadonlyMap<string, string>) =>
    checkTree(tree, { catalogKeys, marketingSitemap, marketingPages })
      .filter(({ rule }) => rule === "reachability").map(({ address }) => address);
  const near = treeOf([guide("a", ["/ko/guide/b/"]), guide("b")]);

  it("reaches every page of the sitemap within three links, and leaves the not-found page out", () => {
    expect(found(near, marketing())).toEqual([]);
  });

  it("is not looked for without the marketing pages", () => {
    expect(checkTree(treeOf([guide("a"), guide("b")]), { catalogKeys, marketingSitemap }).filter(({ rule }) => rule === "reachability")).toEqual([]);
  });

  it("reports a page that is four links away and one without any link", () => {
    expect(found(treeOf([guide("a", ["/ko/guide/b/"]), guide("b", ["/ko/guide/c/"]), guide("c")]), marketing())).toEqual(["/ko/guide/c/"]);
    expect(found(treeOf([guide("a"), guide("b")]), marketing())).toEqual(["/ko/guide/b/"]);
  });

  it("follows links with a full address, a query or a fragment", () => {
    for (const target of ["https://todayweather.ai/ko/guide/a/", "/ko/guide/a/?from=home", "/ko/guide/a/#top", "a/"]) {
      expect(found(treeOf([guide("a")], `<a href="${target}">a</a>`), marketing()), target).toEqual([]);
    }
  });

  it.each([
    ["another host", '<a href="https://example.invalid/ko/guide/a/">a</a>'],
    ["a language version in the head", '<link rel="alternate" hreflang="en" href="/ko/guide/a/">'],
    ["a comment", '<!-- <a href="/ko/guide/a/">a</a> -->'],
    ["structured data", '<script type="application/ld+json">{"url":"<a href=\'/ko/guide/a/\'>"}</script>'],
    ["an attribute that is not a link", '<a data-href="/ko/guide/a/">a</a>'],
    ["plain text", "/ko/guide/a/"],
    ["a template", '<template><a href="/ko/guide/a/">a</a></template>'],
    ["a template in capitals", '<TEMPLATE class="x"><a href="/ko/guide/a/">a</a></TEMPLATE>'],
    ["the rest of a template after an inner one", '<template><template><p>x</p></template><a href="/ko/guide/a/">a</a></template>'],
    ["a template that is not closed", '<template><a href="/ko/guide/a/">a</a>'],
  ])("does not count %s as a link", (_name, first) => {
    expect(found(treeOf([guide("a")], first), marketing())).toEqual(["/ko/guide/a/"]);
  });

  it.each([
    ["before a template", '<a href="/ko/guide/a/">a</a><template><a href="/ko/guide/a/">a</a></template>'],
    ["after a template", '<template><template></template><a href="/ko/help/">x</a></template><a href="/ko/guide/a/">a</a>'],
    ["after an end tag without a template", '</template><a href="/ko/guide/a/">a</a>'],
    ["after a template in a comment and an attribute", '<!-- <template> --><i title="<template>">x</i><a href="/ko/guide/a/">a</a>'],
  ])("counts a link %s", (_name, first) => {
    expect(found(treeOf([guide("a")], first), marketing())).toEqual([]);
  });

  it("does not follow the links of a marketing page that stand in a template, and still checks their addresses", () => {
    const [weather, , help] = three;
    const template = (inner: string) => marketing(`${link(weather, help, "/ko/widget/")}<template>${inner}</template>`);
    const others = (pages: Map<string, string>) => new Map([...pages].map(([address, html]) => [address, address === "/" ? html : link("/", "/ko/compare/")]));
    // The Korean city index leads to the guide index, so the guides are one link further away.
    expect(found(near, others(marketing()))).toEqual([]);
    expect(found(near, others(template(link("/ko/guide/"))))).toEqual(["/ko/guide/b/"]);
    expect(checkTree(near, { catalogKeys, marketingSitemap, marketingPages: template(link("/ko/guide/", "/ko/guide/old/")) })
      .filter(({ rule }) => rule === "links-and-assets")).toEqual([{ address: "/", rule: "links-and-assets", detail: "Unknown site path in href: /ko/guide/old/" }]);
  });

  it("does not go through the not-found page", () => {
    const tree = new Map(treeOf([guide("a")], '<a href="/404.html">x</a>'));
    replacePage(tree, "/404.html", (html) => html.replace("</main>", '<a href="/ko/guide/a/">a</a></main>'));
    expect(found(tree, marketing())).toEqual(["/ko/guide/a/"]);
  });

  it("reports every page when the home page has no links, and a marketing page that is missing or unlinked", () => {
    expect(found(near, marketing("")).sort()).toEqual([...new Set([...near.keys()].filter((file) => file.endsWith("/index.html"))
      .map((file) => `/${file.slice(0, -10)}`)), "/ko/compare/", "/ko/widget/"].sort());
    const missing = marketing();
    missing.delete("/ko/widget/");
    // In these pages, only the widget page leads to the comparison page.
    expect(found(near, missing)).toEqual(["/ko/compare/", "/ko/widget/"]);
    expect(found(near, marketing(link(...three)))).toEqual(["/ko/compare/", "/ko/widget/"]);
  });

  it("reports a link of a marketing page to a page that is not in the tree", () => {
    const tree = treeOf([guide("a")]);
    expect(checkTree(tree, { catalogKeys, marketingSitemap, marketingPages: marketing(link(...three, "/ko/widget/", "/ko/guide/old/")) })
      .filter(({ address }) => address === "/")).toEqual([{ address: "/", rule: "links-and-assets", detail: "Unknown site path in href: /ko/guide/old/" }]);
  });
});
