import type { AirProvider } from "@todayweather/core/weather-request";
import type { Catalog } from "./catalogs/ko.ts";
import type { escapeHtml } from "./templates/escape.ts";

export const languages = ["ko", "en", "ja", "de", "fr", "pt", "es"] as const;
export type Language = (typeof languages)[number];

const addressParts = {
  city: "weather/[a-z0-9-]{1,64}/",
  "city-index": "weather/",
  "guide-index": "guide/",
  guide: "guide/[a-z0-9-]{1,64}/",
  help: "help/",
  about: "about/",
  updates: "updates/",
} as const;

type SectionKind = "city-index" | "guide-index" | "help" | "about" | "updates";
export type PageKind = keyof typeof addressParts | "not-found";

export interface PageVersion {
  language: Language;
  address: string;
}

export interface PageDetails extends PageVersion {
  kind: PageKind;
  title: string;
  description: string;
  lastmod: string | null;
}

export interface BodyContext {
  language: Language;
  catalog: Catalog;
  manifest: SiteManifest;
  escape: typeof escapeHtml;
}

/** Attributes of a city page's `<main>`. The shell knows and escapes each of them. */
export interface CityMain {
  /** Printed as `data-air-source`: the source of the air on the page, or `none`. */
  airSource: AirProvider;
  /** Printed as `data-request`: the digest of the request that the page answers. */
  request: string;
}

/** A visible question and the visible paragraphs that answer it, as text. */
export interface Question {
  name: string;
  paragraphs: readonly string[];
}

export interface PageEntry extends PageDetails {
  /** Rendering data of a city page. It is not part of the manifest. */
  main?: CityMain;
  /** The questions of a help page, repeated in its structured data. They are not part of the manifest. */
  faq?: readonly Question[];
  body(context: BodyContext): string;
}

export interface ManifestPage extends PageDetails {
  alternates: PageVersion[];
}

export interface SiteManifest {
  pages: ManifestPage[];
}

export const siteOrigin = "https://todayweather.ai";

export function isInstant(value: string | null): boolean {
  if (typeof value !== "string") return false;
  const match = /^(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return Number(match[3]) <= days[month - 1];
}

/** The date rule of every page. The build and the tree check share it. */
export function validLastmod({ kind, lastmod }: Pick<PageDetails, "kind" | "lastmod">): boolean {
  // A city can leave an index and return without a source change, so an index has no date of its own.
  const undated = kind === "not-found" || kind === "city-index";
  return undated ? lastmod === null : isInstant(lastmod);
}

function validatePage(page: PageDetails): void {
  const { address, kind, language, title, description, lastmod } = page;
  if (!languages.includes(language)) throw new Error(`Invalid language for ${address}`);
  if (kind === "not-found") {
    if (address !== "/404.html") throw new Error(`Invalid not-found address: ${address}`);
    if (language !== "en") throw new Error(`Invalid language for ${address}`);
  } else {
    const addressPart = Object.hasOwn(addressParts, kind) && addressParts[kind];
    const pattern = new RegExp(`^/(${languages.join("|")})/${addressPart}$`);
    const match = addressPart && pattern.exec(address);
    if (!match || match[0] !== address) throw new Error(`Invalid ${kind} address: ${address}`);
    if (match[1] !== language) throw new Error(`Address language differs for ${address}`);
  }
  if (!title.trim()) throw new Error(`Missing title for ${address}`);
  if (!description.trim()) throw new Error(`Missing description for ${address}`);
  if (!validLastmod(page)) throw new Error(`Invalid lastmod for ${address}`);
}

export function createManifest(entries: readonly PageEntry[]): SiteManifest {
  const addresses = new Set<string>();
  const citySlugs = new Set<string>();
  const groups = new Map<string, ManifestPage[]>();
  const pages: ManifestPage[] = [];
  for (const { address, kind, language, title, description, lastmod } of entries) {
    const page: ManifestPage = { address, kind, language, title, description, lastmod, alternates: [] };
    validatePage(page);
    if (addresses.has(address)) throw new Error(`Duplicate address: ${address}`);
    addresses.add(address);
    pages.push(page);
    if (kind === "not-found") continue;
    if (kind === "city") {
      const slug = address.split("/")[3];
      if (citySlugs.has(slug)) throw new Error(`Duplicate city slug: ${slug}`);
      citySlugs.add(slug);
      continue;
    }
    const key = `${kind}:${address.slice(language.length + 1)}`;
    const group = groups.get(key) ?? [];
    group.push(page);
    groups.set(key, group);
  }
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    if (!group.some((page) => page.language === "en")) {
      throw new Error(`No English version for ${group[0].address}`);
    }
    const versions = inLanguageOrder(group).map(({ address, language }) => ({ address, language }));
    for (const page of group) page.alternates = versions.filter((version) => version.language !== page.language);
  }
  pages.sort((first, second) => first.address < second.address ? -1 : Number(first.address > second.address));
  return { pages };
}

export function inLanguageOrder<T extends PageVersion>(versions: readonly T[]): T[] {
  return [...versions].sort((first, second) => languages.indexOf(first.language) - languages.indexOf(second.language));
}

export function hreflangVersions(page: ManifestPage): { language: Language | "x-default"; address: string }[] {
  if (!page.alternates.length) return [];
  const versions = inLanguageOrder([{ language: page.language, address: page.address }, ...page.alternates]);
  const english = versions.find((version) => version.language === "en");
  return english ? [...versions, { language: "x-default", address: english.address }] : versions;
}

export function findSection(manifest: SiteManifest, language: Language, kind: SectionKind): ManifestPage | undefined {
  return manifest.pages.find((page) => page.kind === kind && page.language === language);
}

export function pageFile(address: string): string {
  return address === "/404.html" ? "404.html" : `${address.slice(1)}index.html`;
}
