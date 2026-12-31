import { isDeepStrictEqual } from "node:util";
import { AIR_PROVIDERS, type AirProvider } from "@todayweather/core/weather-request";
import type { SiteTree } from "./build.ts";
import type { AirGrant } from "./cities/policy.ts";
import {
  hreflangVersions, isInstant, languages, pageFile, siteOrigin, validLastmod,
  type ManifestPage, type PageVersion, type SiteManifest,
} from "./manifest.ts";
import { parseSitemap, renderSitemap, sitemapEntries, type SitemapEntry } from "./sitemap.ts";

export const knownSiteAddresses: ReadonlySet<string> = new Set([
  "/", "/ko/compare/", "/ko/widget/", "/favicon.ico", "/apple-touch-icon.png",
  ...["privacy", "terms", "support"].flatMap((name) =>
    ["", ".en", ".ja", ".de", ".fr", ".pt", ".es"].map((suffix) => `/mobile/${name}${suffix}.html`),
  ),
]);

const blockedHosts = ["todayweather.wizardfactory.net", "pagead2.googlesyndication.com"];
const urlAttributes = new Set(["href", "src", "srcset", "action", "formaction", "poster", "data"]);
const stylesheetPath = /^site-assets\/[0-9a-f]{12}\/site\.css$/;
const placeholder = /\{\{?\s*[\p{ID_Start}_$][\p{ID_Continue}$]*\s*\}\}?/u;

type Rule = "file" | "head" | "scripts-and-styles" | "links-and-assets" | "hreflang" | "text" | "structured-data" | "sitemap" | "reachability" | "not-found" | "city";

export interface TreeViolation {
  address: string;
  rule: Rule;
  detail: string;
}

interface CheckOptions {
  catalogKeys: readonly string[];
  /** The text of `landing/root/sitemap.xml` that the tree was built with. */
  marketingSitemap: string;
  /**
   * The three marketing pages by address, in the form that links to the new pages. With them, every page of the
   * sitemap has to be within three links of the home page. Every complete site is checked with them.
   */
  marketingPages?: ReadonlyMap<string, string>;
  /** Permissions to show the current air of a source. Without one, no page may show air. */
  airGrants?: readonly AirGrant[];
  /** The digest of each city's request by the address of its page. Without it, only the form of `data-request` is checked. */
  cityRequests?: ReadonlyMap<string, string>;
}

interface Tag {
  name: string;
  attributes: { name: string; value: string }[];
  inHead: boolean;
  /** Within a template element, whose content a browser does not show. */
  inTemplate: boolean;
  region: string;
  /** The class of the section element of the main element around the tag. Undefined outside of one. */
  section?: string;
  body?: string;
  /** Text of a link, main or section heading or paragraph. */
  content: string;
  /** The same without the text of links inside it. */
  prose: string;
}

interface HtmlPage {
  source: string;
  tags: Tag[];
  text: string[];
  /** The text of the main element without its h1. An h2 starts a part, and the end of a section element starts one without a heading. */
  parts: { section?: string; heading: string; text: string }[];
  ids: Set<string>;
  emptyHeadings: string[];
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isVersion(value: unknown): value is PageVersion {
  return isObject(value) && typeof value.language === "string"
    && languages.some((language) => language === value.language)
    && typeof value.address === "string" && /^\/(?:404\.html|[a-z0-9-]+(?:\/[a-z0-9-]+)*\/)$/.test(value.address);
}

function isManifestPage(value: unknown): value is ManifestPage {
  return isObject(value) && isVersion(value) && typeof value.kind === "string"
    && typeof value.title === "string" && typeof value.description === "string"
    && (value.lastmod === null || typeof value.lastmod === "string")
    && Array.isArray(value.alternates) && value.alternates.every(isVersion);
}

function readManifest(tree: SiteTree): SiteManifest | undefined {
  const file = tree.get("manifest.json");
  if (!file) return undefined;
  try {
    const manifest: unknown = JSON.parse(file.toString("utf8"));
    if (isObject(manifest) && Array.isArray(manifest.pages) && manifest.pages.every(isManifestPage)) {
      return { pages: manifest.pages };
    }
  } catch {
    return undefined;
  }
}

const entities: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0",
  colon: ":", sol: "/", period: ".", Tab: "\t", NewLine: "\n",
};

function decodeEntities(text: string): string {
  return text.replace(/&#(x[\da-f]+|\d+);?|&([A-Za-z]+);/gi, (raw, numeric, named) => {
    if (!numeric) return Object.hasOwn(entities, named) ? entities[named] : raw;
    const point = numeric[0].toLowerCase() === "x" ? Number.parseInt(numeric.slice(1), 16) : Number(numeric);
    return point > 0 && point <= 0x10ffff && !(point >= 0xd800 && point <= 0xdfff)
      ? String.fromCodePoint(point)
      : "\ufffd";
  });
}

function attribute(tag: Tag | undefined, name: string): string | undefined {
  return tag?.attributes.find((candidate) => candidate.name === name)?.value;
}

// The build emits ordinary HTML tags, escaped text and quoted attributes.
// Scan tags once so comments, quoted '>' and data inside scripts cannot look like markup.
function scanHtml(source: string): HtmlPage {
  const tags: Tag[] = [];
  const text: string[] = [];
  const parts: HtmlPage["parts"] = [{ heading: "", text: "" }];
  const ids = new Set<string>();
  const emptyHeadings: string[] = [];
  const markup = /<!--[\s\S]*?(?:-->|$)|<!doctype\s+[^>]*>|<(\/?)([a-z][a-z0-9:-]*)(?=[\s/>])([^"'<>]*(?:(?:"[^"]*"|'[^']*')[^"'<>]*)*)>/gi;
  const attributes = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>\x60=]+)))?/g;
  let cursor = 0;
  let inHead = false;
  let templates = 0;
  let region = "";
  let section: string | undefined;
  let heading: { name: string; content: string } | undefined;
  const open: Tag[] = [];

  function addText(raw: string) {
    if (!raw) return;
    const value = decodeEntities(raw);
    text.push(value);
    const linked = open.some((tag) => tag.name === "a");
    for (const tag of open) {
      tag.content += value;
      if (!linked) tag.prose += value;
    }
    if (heading) heading.content += value;
    if (region === "main" && heading?.name !== "h1") parts[parts.length - 1][heading?.name === "h2" ? "heading" : "text"] += value;
  }

  function finishHeading() {
    if (heading && !heading.content.trim()) emptyHeadings.push(heading.name);
    heading = undefined;
  }

  for (let match = markup.exec(source); match; match = markup.exec(source)) {
    addText(source.slice(cursor, match.index));
    cursor = markup.lastIndex;
    if (!match[2]) continue;
    const name = match[2].toLowerCase();
    if (match[1]) {
      if (name === "head") inHead = false;
      if (name === "template" && templates > 0) templates--;
      if (name === region) region = "";
      if (name === "section" && region === "main") parts.push({ heading: "", text: "" });
      if (name === "section" || name === "main") section = undefined;
      const start = open.map((tag) => tag.name).lastIndexOf(name);
      if (start !== -1) open.splice(start);
      if (heading?.name === name) finishHeading();
      continue;
    }
    if (name === "head") inHead = true;
    if (name === "header" || name === "main" || name === "footer") region = name;
    if (/^h[1-6]$/.test(name)) {
      finishHeading();
      heading = { name, content: "" };
      if (name === "h2" && region === "main") parts.push({ section, heading: "", text: "" });
    }
    const tag: Tag = {
      name, inHead, inTemplate: templates > 0, region, section, content: "", prose: "",
      attributes: [...match[3].matchAll(attributes)].map((entry) => ({
        name: entry[1].toLowerCase(),
        value: decodeEntities(entry[2] ?? entry[3] ?? entry[4] ?? ""),
      })),
    };
    const id = attribute(tag, "id");
    if (id !== undefined) ids.add(id);
    tags.push(tag);
    if (name === "template") templates++;
    if (name === "section" && region === "main") section = attribute(tag, "class") ?? "";
    if (/^(?:a|h1|h2|p)$/.test(name)) open.push(tag);
    if (name === "script" || name === "style" || name === "title" || name === "textarea") {
      const end = new RegExp(`</${name}\\s*>`, "gi");
      end.lastIndex = cursor;
      const close = end.exec(source);
      tag.body = source.slice(cursor, close?.index ?? source.length);
      if (name === "title" || name === "textarea") addText(tag.body);
      if (name === "script" && attribute(tag, "type") === "application/ld+json") text.push(tag.body);
      cursor = close ? end.lastIndex : source.length;
      markup.lastIndex = cursor;
    }
  }
  addText(source.slice(cursor));
  finishHeading();
  return { source, tags, text, parts, ids, emptyHeadings };
}

function nonempty(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

/** Differences in layout white space don't count. A no-break space is a character of the text. */
const layout = (text: string) => text.replace(/[\t\n\f\r ]+/g, " ").replace(/^ | $/g, "");

/** A block with the layout of its names and answers evened out. Every other value, such as a type or an address, stays exact. */
function normalized(value: unknown, key = ""): unknown {
  // A blank line separates the paragraphs of an answer.
  if (typeof value === "string") return key === "name" || key === "text" ? value.split("\n\n").map(layout).join("\n\n") : value;
  if (Array.isArray(value)) return value.map((entry) => normalized(entry));
  return isObject(value) ? Object.fromEntries(Object.entries(value).map(([name, entry]) => [name, normalized(entry, name)])) : value;
}

/** The place of a page as its header and main heading show it. */
function visibleTrail({ address, language, kind }: ManifestPage, tags: readonly Tag[]): unknown {
  const links = tags.filter((tag) => tag.name === "a" && tag.region === "header");
  const brand = links.filter((tag) => attribute(tag, "class") === "brand");
  const parent = kind === "city" ? `/${language}/weather/` : kind === "guide" ? `/${language}/guide/` : undefined;
  const section = links.filter((tag) => !brand.includes(tag) && attribute(tag, "href") === parent);
  const steps = [
    ...[...brand, ...section].map((tag) => ({ name: layout(tag.content), item: siteOrigin + attribute(tag, "href") })),
    ...tags.filter((tag) => tag.name === "h1").map((tag) => ({ name: layout(tag.content), item: siteOrigin + address })),
  ];
  return {
    "@context": "https://schema.org", "@type": "BreadcrumbList",
    itemListElement: steps.filter((step, index) => !steps.slice(index + 1).some(({ item }) => item === step.item))
      .map((step, index) => ({ "@type": "ListItem", position: index + 1, ...step })),
  };
}

/** The section headings of a page and the paragraphs below each, without the labels of links. */
function visibleQuestions(tags: readonly Tag[]): unknown {
  const questions: { name: string; paragraphs: string[] }[] = [];
  for (const tag of tags) {
    if (tag.region !== "main") continue;
    if (tag.name === "h2") questions.push({ name: layout(tag.content), paragraphs: [] });
    else if (tag.name === "p" && nonempty(tag.prose)) questions.at(-1)?.paragraphs.push(layout(tag.prose));
  }
  return {
    "@context": "https://schema.org", "@type": "FAQPage",
    mainEntity: questions.map(({ name, paragraphs }) => ({
      "@type": "Question", name, acceptedAnswer: { "@type": "Answer", text: paragraphs.join("\n\n") },
    })),
  };
}

/** Holds the JSON-LD blocks of a page against what the page shows. */
function structuredDataProblems(page: ManifestPage, tags: readonly Tag[]): string[] {
  const blocks: unknown[] = [];
  for (const tag of tags) {
    if (tag.name !== "script" || attribute(tag, "type") !== "application/ld+json") continue;
    try {
      blocks.push(JSON.parse(tag.body ?? ""));
    } catch {
      return ["Invalid JSON-LD"];
    }
  }
  const expected: [string, unknown][] = [];
  if (["city", "guide", "help", "about", "updates"].includes(page.kind)) expected.push(["BreadcrumbList", visibleTrail(page, tags)]);
  if (page.kind === "help") expected.push(["FAQPage", visibleQuestions(tags)]);
  const types = blocks.map((block) => (isObject(block) ? block["@type"] : undefined));
  if (!isDeepStrictEqual(types, expected.map(([type]) => type))) {
    return [`Expected ${expected.map(([type]) => type).join(" and ") || "no structured data"}`];
  }
  return expected.flatMap(([type, visible], index) =>
    isDeepStrictEqual(normalized(blocks[index]), visible) ? [] : [`${type} differs from the page`]);
}

function sitemapProblems(tree: SiteTree, manifest: SiteManifest, marketingSitemap: string): string[] {
  const bytes = tree.get("sitemap.xml");
  if (!bytes) return ["Missing sitemap.xml"];
  let expected: SitemapEntry[];
  let actual: SitemapEntry[];
  try {
    expected = sitemapEntries(manifest, marketingSitemap);
    actual = parseSitemap(bytes.toString("utf8"));
  } catch (error) {
    return [(error as Error).message];
  }
  const found = new Map(actual.map((entry) => [entry.address, entry]));
  const wanted = new Set(expected.map(({ address }) => address));
  const problems = [
    ...actual.filter(({ address }) => !wanted.has(address)).map(({ address }) => `Unexpected ${address}`),
    ...expected.flatMap(({ address, lastmod, alternates }) => {
      const entry = found.get(address);
      if (!entry) return [`Missing ${address}`];
      return [
        ...(entry.lastmod === lastmod ? [] : [`Wrong lastmod of ${address}`]),
        ...(isDeepStrictEqual(entry.alternates, alternates) ? [] : [`Wrong language versions of ${address}`]),
      ];
    }),
  ];
  if (!problems.length && !bytes.equals(Buffer.from(renderSitemap(manifest, marketingSitemap)))) {
    problems.push("The file differs from the one that the manifest gives");
  }
  return problems;
}

function resolveUrl(value: string, canonical: string): URL | undefined {
  try {
    return new URL(value, canonical);
  } catch {
    return undefined;
  }
}

const maxLinks = 3;

/** The addresses of this site that the given links of a document lead to. */
function linkedAddresses(tags: readonly Tag[], address: string): string[] {
  return tags.flatMap((tag) => {
    const href = tag.name === "a" ? attribute(tag, "href") : undefined;
    const url = href === undefined ? undefined : resolveUrl(href, siteOrigin + address);
    return url?.origin === siteOrigin ? [url.pathname] : [];
  });
}

/** Follows the links from the home page, as a reader without the sitemap would. The not-found page leads nowhere. */
function reachabilityProblems(
  manifest: SiteManifest, documents: ReadonlyMap<string, HtmlPage>, marketingPages: ReadonlyMap<string, string>, marketingSitemap: string,
): TreeViolation[] {
  let addresses: string[];
  try {
    addresses = sitemapEntries(manifest, marketingSitemap).map(({ address }) => address);
  } catch {
    return []; // Reported with the sitemap.
  }
  const marketing = new Map([...marketingPages].map(([address, source]) => [address, scanHtml(source)]));
  const generated = manifest.pages.filter(({ kind }) => kind !== "not-found").map(({ address }) => address);
  const pages = new Map(marketing);
  for (const address of generated) {
    const document = documents.get(address);
    if (document) pages.set(address, document);
  }
  const problems: TreeViolation[] = [];
  for (const [address, document] of marketing) {
    for (const target of new Set(linkedAddresses(document.tags, address))) {
      if (!pages.has(target) && !knownSiteAddresses.has(target)) {
        problems.push({ address, rule: "links-and-assets", detail: `Unknown site path in href: ${target}` });
      }
    }
  }
  const reached = new Set(["/"]);
  let last = ["/"];
  for (let links = 1; links <= maxLinks; links++) {
    const next = last.flatMap((address) => {
      const document = pages.get(address);
      return document ? linkedAddresses(document.tags.filter((tag) => !tag.inTemplate), address) : [];
    });
    last = [...new Set(next)].filter((address) => !reached.has(address));
    for (const address of last) reached.add(address);
  }
  for (const address of addresses) {
    if (!reached.has(address) || !pages.has(address)) {
      problems.push({ address, rule: "reachability", detail: `Not within ${maxLinks} links of the home page` });
    }
  }
  return problems;
}

function srcsetUrls(value: string): string[] {
  const urls: string[] = [];
  const candidate = /[\t\n\f\r ,]*([^\t\n\f\r ,][^\t\n\f\r ]*)/y;
  const descriptors = /(?:[^,(]|\([^)]*(?:\)|$))*,?/y;
  for (let match = candidate.exec(value); match; match = candidate.exec(value)) {
    // Only trailing commas delimit the URL token. Embedded commas belong to it.
    const url = match[1].replace(/,+$/, "");
    urls.push(url);
    if (url !== match[1]) continue;
    descriptors.lastIndex = candidate.lastIndex;
    descriptors.exec(value);
    candidate.lastIndex = descriptors.lastIndex;
  }
  return urls;
}

function hasFragment(target: HtmlPage, url: URL): boolean {
  try {
    return target.ids.has(decodeURIComponent(url.hash.slice(1))) && url.hash.length > 1;
  } catch {
    return false;
  }
}

function referencesBlockedHost(value: string): boolean {
  const normalized = value.toLowerCase();
  return blockedHosts.some((host) => normalized.includes(host));
}

function matchesAttribute(tag: Tag, key: string, value: string): boolean {
  return attribute(tag, key)?.toLowerCase() === value;
}

const airMarks = ["data-air-section", "data-air-value", "data-air-time", "data-air-credit", "data-air-notice"] as const;
const airHosts = /(?:^|\.)(?:airkorea\.or\.kr|openweathermap\.org)$/;
const airText = /µg\/m³|\bPM(?:10|2\.5)\b/;

const marked = (tags: readonly Tag[], mark: string) => tags.filter((tag) => attribute(tag, mark) !== undefined);

/** The value of a mark that occurs once in the page, on its only main element. */
function mainMark(tags: readonly Tag[], mark: string): string | undefined {
  const mains = tags.filter((tag) => tag.name === "main");
  const values = tags.flatMap((tag) => tag.attributes.filter(({ name }) => name === mark).map(({ value }) => ({ tag, value })));
  return mains.length === 1 && values.length === 1 && values[0].tag === mains[0] ? values[0].value : undefined;
}

/** The times that a page gives as those of its weather. Undefined stands for a mark that is not a readable time. */
const weatherTimes = (tags: readonly Tag[]) => marked(tags, "data-weather").map((tag) => {
  const once = ["data-weather", "datetime"].every((name) => tag.attributes.filter((candidate) => candidate.name === name).length === 1);
  return tag.name === "time" && once ? attribute(tag, "datetime") : undefined;
});

const requestDigest = /^[0-9a-f]{64}$/;

/** Compares what a city page declares about its time, request and air with what it shows. */
function cityProblems(page: ManifestPage, document: HtmlPage, grants: readonly AirGrant[], request: string | undefined): string[] {
  const { tags } = document;
  if (tags.filter((tag) => tag.name === "main").length !== 1) return ["Expected one main element"];
  const problems: string[] = [];
  const times = weatherTimes(tags);
  if (times.length !== 1 || times[0] !== page.lastmod) problems.push("Expected one weather time equal to the manifest");
  const declared = mainMark(tags, "data-request");
  if (declared === undefined || !requestDigest.test(declared) || (request !== undefined && declared !== request)) {
    problems.push("Expected one digest of the city's request");
  }
  return [...problems, ...airProblems(document, grants)];
}

/** The air source that a city page declares, if it is readable. */
function airSourceOf(tags: readonly Tag[]): AirProvider | undefined {
  const declared = mainMark(tags, "data-air-source");
  return AIR_PROVIDERS.find((name) => name === declared);
}

/** Compares the declared air source with the content and with the permission whose exact credit, link and notices it has to print. */
function airProblems({ source, tags, text }: HtmlPage, grants: readonly AirGrant[]): string[] {
  const problems: string[] = [];
  const airSource = airSourceOf(tags);
  if (!airSource) return ["Missing or unknown air source"];
  if (airSource === "none") {
    const links = tags.flatMap((tag) => resolveUrl(attribute(tag, "href") ?? "", siteOrigin)?.hostname ?? []);
    if (airMarks.some((mark) => marked(tags, mark).length) || text.some((value) => airText.test(value))
      || links.some((host) => airHosts.test(host))) problems.push("Air on a page that declares none");
    return problems;
  }
  const grant = grants.find((candidate) => candidate.source === airSource);
  if (!grant) return [`No permission for the air source ${airSource}`];
  const sections = [...source.matchAll(/<section\b[^>]*\sdata-air-section="([^"]*)"[^>]*>[\s\S]*?<\/section>/g)];
  if (sections.length !== 1 || marked(tags, "data-air-section").length !== 1 || sections[0][1] !== airSource) {
    return ["Expected one air section of the declared source"];
  }
  const section = scanHtml(sections[0][0]);
  if (section.tags.some((tag) => ["hidden", "aria-hidden"].some((name) => attribute(tag, name) !== undefined))) {
    problems.push("Hidden air content");
  }
  // Text of each marked element; the generator puts no element inside one.
  const contents = (mark: string) => [...sections[0][0].matchAll(new RegExp(`\\s${mark}(?=[\\s>])[^>]*>([^<]*)<`, "g"))]
    .map((match) => decodeEntities(match[1]).trim());
  if (airMarks.some((mark) => marked(tags, mark).length !== marked(section.tags, mark).length)) problems.push("Air outside its section");
  const values = contents("data-air-value");
  if (!values.length || !values.every((value) => /^\d[\d.,\s]* µg\/m³$/.test(value))) problems.push("Missing air value");
  const observed = marked(section.tags, "data-air-time");
  if (observed.length !== 1 || !isInstant(attribute(observed[0], "datetime") ?? null)) problems.push("Expected one air observation time");
  const credits = marked(section.tags, "data-air-credit");
  if (credits.length !== 1 || attribute(credits[0], "href") !== grant.sourceUrl || contents("data-air-credit")[0] !== grant.credit) {
    problems.push("Air credit differs from the permission");
  }
  const notices = contents("data-air-notice");
  if (notices.length !== grant.notices.length || grant.notices.some((notice, index) => notice !== notices[index])) {
    problems.push("Air notices differ from the permission");
  }
  return problems;
}

/** What a published city page says about itself. Its weather is not among it. */
export interface CityMarks {
  /** Undefined when the page has none, several or an unknown one. */
  airSource?: AirProvider;
  /**
   * How the content differs from the declared source and from the permission of that source, whose exact credit, link
   * and notices it has to print. `none` needs no permission.
   */
  airProblems(grant?: AirGrant): string[];
  /** `data-request` as it stands on the page. Undefined when it is missing or repeated. */
  request?: string;
  /** Every time marked as the one of the weather. Undefined stands for a mark without a time. */
  weatherTimes: (string | undefined)[];
}

export function readCityMarks(html: string): CityMarks {
  const document = scanHtml(html);
  return {
    airSource: airSourceOf(document.tags),
    airProblems: (grant) => airProblems(document, grant ? [grant] : []),
    request: mainMark(document.tags, "data-request"),
    weatherTimes: weatherTimes(document.tags),
  };
}

/** What the live check reads from any public page. Its weather and prose are not among it. */
export interface PageMarks {
  headings: string[];
  noindex: boolean;
  /** Which parts of a generated document are missing, empty or repeated. */
  incomplete: string[];
  language?: string;
  canonical?: string;
  /** The parts of the main element in their order, and whether each has text below its h2. Those without an h2 have an empty heading. */
  parts: { section?: string; heading: string; filled: boolean }[];
  /** The classes of the section elements in the main element. */
  sectionClasses: string[];
  /** The links in the main element, with the class of the section element around them. */
  links: { href: string; text: string; section?: string }[];
  /** The lines of the current temperature in the main element. */
  temperatures: { text: string; section?: string }[];
  /** Whether the main element has one well-formed digest of a request. */
  hasRequest: boolean;
}

export function readPageMarks(html: string): PageMarks {
  const { tags, parts } = scanHtml(html);
  const named = (name: string) => tags.filter((tag) => tag.name === name);
  const titles = named("title").filter((tag) => tag.inHead);
  const canonicals = named("link").filter((tag) => tag.inHead && matchesAttribute(tag, "rel", "canonical"));
  const inMain = (name: string) => named(name).filter(({ region }) => region === "main");
  return {
    incomplete: [
      ...["html", "header", "main", "footer"].filter((name) => named(name).length !== 1),
      ...(titles.length === 1 && nonempty(titles[0].body) ? [] : ["title"]),
      ...(/<\/html>\s*$/i.test(html) ? [] : ["end"]),
    ],
    language: attribute(named("html")[0], "lang"),
    canonical: canonicals.length === 1 ? attribute(canonicals[0], "href") : undefined,
    parts: parts.map(({ section, heading, text }) => ({ section, heading: layout(heading), filled: nonempty(text) })),
    sectionClasses: inMain("section").map((tag) => attribute(tag, "class") ?? ""),
    links: inMain("a").map((tag) => ({ href: attribute(tag, "href") ?? "", text: layout(tag.content), section: tag.section })),
    temperatures: inMain("p").filter((tag) => attribute(tag, "class") === "city-temperature")
      .map((tag) => ({ text: layout(tag.content), section: tag.section })),
    hasRequest: requestDigest.test(mainMark(tags, "data-request") ?? ""),
    headings: tags.filter((tag) => tag.name === "h1").map((tag) => layout(tag.content)),
    noindex: tags.some((tag) => tag.name === "meta" && tag.inHead && matchesAttribute(tag, "name", "robots")
      && (attribute(tag, "content") ?? "").toLowerCase().split(/[\s,]+/).includes("noindex")),
  };
}

export function checkTree(tree: SiteTree, options: CheckOptions): TreeViolation[] {
  const manifest = readManifest(tree);
  if (!manifest) return [{ address: "/manifest.json", rule: "file", detail: "Missing or invalid manifest" }];

  const violations: TreeViolation[] = [];
  const pages = new Map<string, ManifestPage>();
  const listed = new Set(["manifest.json", "sitemap.xml"]);
  const html = new Map<string, HtmlPage>();
  const stylesheets = [...tree.keys()].filter((path) => stylesheetPath.test(path));
  for (const file of stylesheets) {
    listed.add(file);
    if (stylesheets.length > 1) {
      violations.push({ address: "/" + file, rule: "file", detail: "Expected one site stylesheet" });
    }
  }
  for (const page of manifest.pages) {
    if (pages.has(page.address)) {
      violations.push({ address: page.address, rule: "file", detail: "Duplicate manifest address" });
    }
    pages.set(page.address, page);
    const file = pageFile(page.address);
    listed.add(file);
    const bytes = tree.get(file);
    if (!bytes) {
      violations.push({ address: page.address, rule: "file", detail: `Missing ${file}` });
      continue;
    }
    const document = scanHtml(bytes.toString("utf8"));
    html.set(page.address, document);
    html.set("/" + file, document);
  }
  for (const file of tree.keys()) {
    if (!listed.has(file)) violations.push({ address: "/" + file, rule: "file", detail: "Unlisted file" });
  }

  for (const detail of sitemapProblems(tree, manifest, options.marketingSitemap)) {
    violations.push({ address: "/sitemap.xml", rule: "sitemap", detail });
  }
  if (options.marketingPages) {
    violations.push(...reachabilityProblems(manifest, html, options.marketingPages, options.marketingSitemap));
  }

  const keys = options.catalogKeys.map((key) => key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const catalogKey = keys.length ? new RegExp(`(?<![\\p{ID_Continue}$])(?:${keys.join("|")})(?![\\p{ID_Continue}$])`, "u") : null;
  for (const page of manifest.pages) {
    const { address, language } = page;
    const document = html.get(address);
    if (!document) continue;
    const canonical = siteOrigin + address;
    const report = (rule: Rule, detail: string) => violations.push({ address, rule, detail });
    const { source, tags, text, emptyHeadings } = document;
    const head = tags.filter((tag) => tag.inHead);

    if (attribute(tags.find((tag) => tag.name === "html"), "lang") !== language) {
      report("head", `Expected html lang="${language}"`);
    }
    const links = head.filter((tag) => tag.name === "link");
    const declaredCanonical = links.filter((tag) => matchesAttribute(tag, "rel", "canonical"));
    if (declaredCanonical.length !== 1 || attribute(declaredCanonical[0], "href") !== canonical) {
      report("head", `Expected one canonical link to ${canonical}`);
    }
    if (!head.some((tag) => tag.name === "title" && nonempty(decodeEntities(tag.body ?? "")))) {
      report("head", "Missing or empty title");
    }
    const metadata = head.filter((tag) => tag.name === "meta");
    if (!metadata.some((tag) => matchesAttribute(tag, "name", "description") && nonempty(attribute(tag, "content")))) {
      report("head", "Missing or empty description");
    }

    const blockedSource = referencesBlockedHost(source);
    if (blockedSource || text.some(referencesBlockedHost)) report("scripts-and-styles", "Forbidden host");
    for (const tag of tags) {
      if (tag.name === "style") report("scripts-and-styles", "Inline style element");
      if (tag.name === "base") report("scripts-and-styles", "Base element");
      if (tag.name === "meta" && matchesAttribute(tag, "http-equiv", "refresh")) {
        report("scripts-and-styles", "Meta refresh");
      }
      if (tag.name === "script" && (attribute(tag, "type") !== "application/ld+json" || tag.attributes.length !== 1)) {
        report("scripts-and-styles", "Script is not an inline JSON-LD block");
      }
      for (const { name, value } of tag.attributes) {
        if (name === "style") report("scripts-and-styles", "Inline style attribute");
        if (name.startsWith("on")) report("scripts-and-styles", `Event handler attribute: ${name}`);
        if (!blockedSource && referencesBlockedHost(value)) report("scripts-and-styles", "Forbidden host in attribute");
        if (!urlAttributes.has(name)) continue;
        for (const candidate of name === "srcset" ? srcsetUrls(value) : [value]) {
          const url = resolveUrl(candidate, canonical);
          if (url && blockedHosts.includes(url.hostname.replace(/\.$/, ""))) {
            report("scripts-and-styles", `Forbidden host in ${name}: ${candidate}`);
          }
          if (!url || (url.protocol !== "https:" && url.protocol !== "mailto:")) {
            report("links-and-assets", `Invalid URL or scheme in ${name}: ${candidate}`);
            continue;
          }
          if (url.origin !== siteOrigin) continue;
          if (!pages.has(url.pathname) && !tree.has(url.pathname.slice(1)) && !knownSiteAddresses.has(url.pathname)) {
            report("links-and-assets", `Unknown site path in ${name}: ${url.pathname}`);
            continue;
          }
          const target = html.get(url.pathname);
          if (target && url.href.includes("#") && !hasFragment(target, url)) {
            report("links-and-assets", `No target id for ${url.pathname}${url.hash || "#"}`);
          }
        }
      }
    }

    for (const detail of structuredDataProblems(page, tags)) report("structured-data", detail);

    const versions = hreflangVersions(page);
    const alternateLinks = tags.filter((tag) => tag.name === "link" && attribute(tag, "hreflang") !== undefined);
    const expected = versions.map((version) => `${version.language} ${siteOrigin}${version.address}`).sort();
    const actual = alternateLinks.map((tag) => `${attribute(tag, "hreflang")} ${attribute(tag, "href")}`).sort();
    if (expected.length !== actual.length || expected.some((pair, index) => pair !== actual[index])
      || alternateLinks.some((tag) => !tag.inHead || !matchesAttribute(tag, "rel", "alternate"))
      || (page.alternates.length > 0 && !versions.some((version) => version.language === "x-default"))) {
      report("hreflang", "Alternate links differ from the manifest");
    }
    for (const version of page.alternates) {
      const alternate = pages.get(version.address);
      if (alternate?.language !== version.language
        || !alternate.alternates.some((back) => back.address === address && back.language === language)) {
        report("hreflang", `Missing reciprocal alternate for ${version.address}`);
      }
    }

    const values = tags.flatMap((tag) => tag.attributes.map((entry) => entry.value));
    if (text.some((value) => /^(?:undefined|NaN)$/.test(value.trim()))
      || [...text, ...values].some((value) => placeholder.test(value) || catalogKey?.test(value))) {
      report("text", "Unrendered catalog key, placeholder or value");
    }
    for (const heading of emptyHeadings) report("text", `Empty <${heading}> heading`);

    if (!validLastmod(page)) {
      report(page.kind === "not-found" ? "not-found" : page.kind === "city" || page.kind === "city-index" ? "city" : "file", "Invalid lastmod");
    }
    if (page.kind === "city") {
      for (const problem of cityProblems(page, document, options.airGrants ?? [], options.cityRequests?.get(address))) report("city", problem);
      const index = html.get(`/${language}/weather/`);
      if (!index?.tags.some((tag) => tag.name === "a" && attribute(tag, "href") === address)) report("city", "City index does not list the page");
    } else if (["data-air-source", "data-request", "data-weather", ...airMarks].some((mark) => marked(tags, mark).length)) {
      report("city", "City data on another kind of page");
    }

    if (page.kind === "not-found" && !metadata.some((tag) => matchesAttribute(tag, "name", "robots")
      && attribute(tag, "content")?.toLowerCase().split(/[\s,]+/).includes("noindex"))) {
      report("not-found", "Missing noindex directive");
    }
  }
  return violations;
}
