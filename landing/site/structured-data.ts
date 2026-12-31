import type { Catalog } from "./catalogs/ko.ts";
import { findSection, siteOrigin, type ManifestPage, type Question, type SiteManifest } from "./manifest.ts";
import { homeAddress } from "./templates/shell.ts";

/** Kinds whose place in the site is described. An index and the not-found page have no structured data. */
const parentSections = { city: "city-index", guide: "guide-index", help: null, about: null, updates: null } as const;

interface Step {
  name: string;
  address: string;
}

const entities: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'" };

/** The text of the page's one main heading, as `escapeHtml` and the templates wrote it. */
function mainHeading(address: string, body: string): string {
  const headings = [...body.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/g)];
  const text = (headings[0]?.[1] ?? "").replace(/<[^>]+>/g, "")
    .replace(/&(amp|lt|gt|quot|#39);/g, (_all, name: string) => entities[name]).replace(/[\t\n\f\r ]+/g, " ").trim();
  if (headings.length !== 1 || !text) throw new Error(`Expected one main heading on ${address}`);
  return text;
}

/** The names and links that a reader sees in the header, then the page itself. Only pages of the manifest are named. */
function trailOf(page: ManifestPage, manifest: SiteManifest, catalog: Catalog, body: string): Step[] | undefined {
  const { kind, language, address } = page;
  if (!Object.hasOwn(parentSections, kind)) return undefined;
  const parent = parentSections[kind as keyof typeof parentSections];
  const section = parent && findSection(manifest, language, parent);
  const steps: Step[] = [{ name: catalog.brandName, address: homeAddress(language, manifest) }];
  if (section) steps.push({ name: parent === "city-index" ? catalog.sectionWeather : catalog.sectionGuides, address: section.address });
  steps.push({ name: mainHeading(address, body), address });
  // Outside Korean the home link is the city index. The later, more exact name stays.
  return steps.filter((step, index) => !steps.slice(index + 1).some((later) => later.address === step.address));
}

/** An inert block. No `<` is left, so its text can neither end the script nor open a comment. */
function jsonLd(type: string, properties: object): string {
  const text = JSON.stringify({ "@context": "https://schema.org", "@type": type, ...properties });
  const inert = text.replace(/[<>&\u2028\u2029]/g, (character) => `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`);
  return `<script type="application/ld+json">${inert}</script>`;
}

/** The structured data of a page: its place in the site and, on a page of questions, the questions with their answers. */
export function structuredData(
  page: ManifestPage, manifest: SiteManifest, catalog: Catalog, body: string, faq: readonly Question[] = [],
): string[] {
  const trail = trailOf(page, manifest, catalog, body);
  return [
    ...(trail ? [jsonLd("BreadcrumbList", {
      itemListElement: trail.map(({ name, address }, index) => ({ "@type": "ListItem", position: index + 1, name, item: siteOrigin + address })),
    })] : []),
    ...(faq.length ? [jsonLd("FAQPage", {
      mainEntity: faq.map(({ name, paragraphs }) => ({
        "@type": "Question", name, acceptedAnswer: { "@type": "Answer", text: paragraphs.join("\n\n") },
      })),
    })] : []),
  ];
}
