import type { Guide } from "../content/types.ts";
import type { Language, PageEntry } from "../manifest.ts";
import { renderHeader, renderSections, renderSources } from "./blocks.ts";

export function guidePage(language: Language, topic: string, guide: Guide, lastmod: string): PageEntry {
  return {
    address: `/${language}/guide/${topic}/`,
    kind: "guide",
    language,
    title: guide.title,
    description: guide.summary,
    lastmod,
    body: ({ catalog, escape }) => `${renderHeader(guide.title, guide.summary)}
${renderSections(guide.sections)}
    <h2>${escape(catalog.sourcesHeading)}</h2>
${renderSources(guide.sources)}
    <p class="guide-back"><a href="/${language}/guide/">${escape(catalog.sectionGuides)}</a></p>`,
  };
}
