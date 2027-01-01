import { sourceUrls } from "../content/sources.ts";
import type { Help, WebCatalog } from "../content/types.ts";
import type { Language, PageEntry } from "../manifest.ts";

/**
 * Prints the WebApp's help screen, so both places give the same instructions.
 * Its sections are the questions of the page's structured data, too.
 */
export function helpPage(language: Language, help: Help, web: WebCatalog, lastmod: string): PageEntry {
  const sources = web["help.sources.body"]
    .replace("{source}", () => web["air.source"])
    .replace("{disclaimer}", () => web["air.disclaimer"]);
  const sections: { name: string; paragraphs: string[]; note?: string }[] = [
    { name: web["help.install.title"], paragraphs: [web["help.install.body"]] },
    { name: web["help.privacy.title"], paragraphs: [web["help.privacy.body"]] },
    { name: web["help.offline.title"], paragraphs: [web["help.offline.body"]] },
    { name: web["help.notifications.title"], paragraphs: [web["help.notifications.body"], web["help.notifications.app"]] },
    { name: web["help.skyTheme.title"], paragraphs: [web["help.skyTheme.body"]] },
    { name: web["help.units.title"], paragraphs: [web["help.units.body"]] },
    // The note limits what the paragraphs before it say about air to the WebApp, so an answer without it would be wrong.
    { name: web["help.sources.title"], paragraphs: [sources, web["help.sources.air"], web["help.sources.precipitation"]], note: help.siteNote },
    { name: web["help.accessibility.title"], paragraphs: [web["help.accessibility.body"]] },
  ];
  return {
    address: `/${language}/help/`,
    kind: "help",
    language,
    title: web["help.title"],
    description: help.description,
    lastmod,
    faq: sections.map(({ name, paragraphs, note }) => ({ name, paragraphs: note ? [...paragraphs, note] : paragraphs })),
    body: ({ escape }) => {
      const paragraph = (text: string) => `    <p>${escape(text)}</p>`;
      const link = (address: string, text: string) => `    <p><a href="${escape(address)}">${escape(text)}</a></p>`;
      return [
        `    <p class="page-eyebrow">${escape(web["help.eyebrow"])}</p>`,
        `    <h1>${escape(web["help.title"])}</h1>`,
        `    <p class="page-lead">${escape(web["help.description"])}</p>`,
        paragraph(help.introduction),
        link(sourceUrls.webApp, help.openWebApp),
        ...sections.flatMap(({ name, paragraphs, note }) => [
          `    <h2>${escape(name)}</h2>`,
          ...paragraphs.map(paragraph),
          ...(note ? [`    <p class="page-note">${escape(note)} <a href="/${language}/about/">${escape(help.aboutLink)}</a></p>`] : []),
        ]),
        link(sourceUrls.windMap, web["help.windMap"]),
      ].join("\n");
    },
  };
}
