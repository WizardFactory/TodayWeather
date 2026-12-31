import { hreflangVersions, pageFile, siteOrigin, type SiteManifest } from "./manifest.ts";
import { escapeHtml } from "./templates/escape.ts";

/**
 * The sitemap and the set of its addresses. The build and the checks share this
 * module. It needs no packages and reads no file: the caller passes the text of
 * `landing/root/sitemap.xml`, the checked list of the marketing pages.
 */

export interface SitemapEntry {
  /** The path of a page of `siteOrigin`. */
  address: string;
  lastmod: string | null;
  alternates: { language: string; address: string }[];
}

const sitemapNamespace = "http://www.sitemaps.org/schemas/sitemap/0.9";
const linkNamespace = "http://www.w3.org/1999/xhtml";
const declaration = '<?xml version="1.0" encoding="UTF-8"?>';
const references: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

function decodeXml(text: string): string {
  return text.replace(/&([a-z]+;)?/g, (_all, name?: string) => {
    const character = name && references[name.slice(0, -1)];
    if (!character) throw new Error("Unknown character reference in the sitemap");
    return character;
  });
}

interface Element {
  name: string;
  attributes: Record<string, string>;
  children: Element[];
  text: string;
}

/** Reads the small part of XML that a sitemap of ours uses, and refuses the rest. */
function readXml(source: string): Element {
  const top: Element = { name: "", attributes: {}, children: [], text: "" };
  const open = [top];
  const markup = /<(\/?)([a-z]+(?::[a-z]+)?)((?:\s+[a-z]+(?::[a-z]+)?="[^"<]*")*)\s*(\/?)>|[^<]+/y;
  markup.lastIndex = source.startsWith(declaration) ? declaration.length : 0;
  while (markup.lastIndex < source.length) {
    const position = markup.lastIndex;
    const match = markup.exec(source);
    if (!match) throw new Error(`Unsupported markup in the sitemap at ${position}`);
    const [text, closing, name, attributes, empty] = match;
    const parent = open[open.length - 1];
    if (!name) {
      parent.text += decodeXml(text);
    } else if (closing) {
      if (open.length === 1 || parent.name !== name || attributes || empty) throw new Error(`Unexpected </${name}> in the sitemap`);
      open.pop();
    } else {
      const element: Element = { name, attributes: {}, children: [], text: "" };
      for (const [, key, value] of attributes.matchAll(/([a-z:]+)="([^"]*)"/g)) {
        if (Object.hasOwn(element.attributes, key)) throw new Error(`Repeated ${key} in the sitemap`);
        element.attributes[key] = decodeXml(value);
      }
      parent.children.push(element);
      if (!empty) open.push(element);
    }
  }
  if (open.length !== 1) throw new Error(`Unclosed <${open[open.length - 1].name}> in the sitemap`);
  if (top.children.length !== 1 || top.text.trim()) throw new Error("The sitemap needs one root element");
  return top.children[0];
}

function pathOf(address: string): string {
  const path = address.startsWith(`${siteOrigin}/`) ? address.slice(siteOrigin.length) : "";
  if (!/^\/[A-Za-z0-9._~/-]*$/.test(path) || new URL(address).pathname !== path) throw new Error(`Not an address of the site: ${address}`);
  return path;
}

/** The entries of a sitemap in their order. Throws when anything in it has no place in a sitemap of ours. */
export function parseSitemap(source: string): SitemapEntry[] {
  const root = readXml(source);
  const { xmlns, "xmlns:xhtml": links = linkNamespace, ...others } = root.attributes;
  if (root.name !== "urlset" || root.text.trim() || xmlns !== sitemapNamespace || links !== linkNamespace || Object.keys(others).length) {
    throw new Error("The root of the sitemap is not a urlset of the sitemap namespace");
  }
  const seen = new Set<string>();
  return root.children.map((element) => {
    if (element.name !== "url" || element.text.trim() || Object.keys(element.attributes).length) throw new Error(`Unexpected <${element.name}> in the sitemap`);
    const values = (name: string) => element.children.filter((child) => child.name === name);
    const [locations, dates, versions] = [values("loc"), values("lastmod"), values("xhtml:link")];
    if (locations.length !== 1 || dates.length > 1 || locations.length + dates.length + versions.length !== element.children.length
      || [...locations, ...dates].some((child) => child.children.length || Object.keys(child.attributes).length)) {
      throw new Error("A sitemap entry has one loc, at most one lastmod and links only");
    }
    const address = pathOf(locations[0].text.trim());
    if (seen.has(address)) throw new Error(`Repeated ${address}`);
    seen.add(address);
    const alternates = versions.map(({ attributes: { rel, hreflang, href, ...rest }, children, text }) => {
      if (rel !== "alternate" || !hreflang || !href || Object.keys(rest).length || children.length || text) {
        throw new Error(`Unexpected link of ${address}`);
      }
      return { language: hreflang, address: pathOf(href) };
    });
    return { address, lastmod: dates.length ? dates[0].text.trim() : null, alternates };
  });
}

/**
 * The one list of sitemap entries: the marketing pages, with their address only,
 * and the pages of the manifest other than the not-found page.
 */
export function sitemapEntries(manifest: SiteManifest, marketingSitemap: string): SitemapEntry[] {
  const marketing = parseSitemap(marketingSitemap);
  if (!marketing.length) throw new Error("The list of marketing pages is empty");
  for (const { address, lastmod, alternates } of marketing) {
    // Their public version is released by hand, so the build knows neither its date nor its translations.
    if (lastmod !== null || alternates.length) throw new Error(`A marketing page is listed by its address only: ${address}`);
    if (manifest.pages.some((page) => page.address === address || `/${pageFile(page.address)}` === address)) {
      throw new Error(`A marketing page is also a generated page: ${address}`);
    }
  }
  const generated = manifest.pages.filter(({ kind }) => kind !== "not-found").map((page) => ({
    address: page.address,
    lastmod: page.kind === "city-index" ? null : page.lastmod,
    alternates: hreflangVersions(page),
  }));
  return [...marketing, ...generated];
}

export function renderSitemap(manifest: SiteManifest, marketingSitemap: string): string {
  const urls = sitemapEntries(manifest, marketingSitemap).map(({ address, lastmod, alternates }) => [
    "  <url>",
    `    <loc>${escapeHtml(siteOrigin + address)}</loc>`,
    ...(lastmod === null ? [] : [`    <lastmod>${escapeHtml(lastmod)}</lastmod>`]),
    ...alternates.map((version) =>
      `    <xhtml:link rel="alternate" hreflang="${escapeHtml(version.language)}" href="${escapeHtml(siteOrigin + version.address)}"/>`),
    "  </url>",
  ].join("\n"));
  return `${declaration}\n<urlset xmlns="${sitemapNamespace}" xmlns:xhtml="${linkNamespace}">\n${urls.join("\n")}\n</urlset>\n`;
}
