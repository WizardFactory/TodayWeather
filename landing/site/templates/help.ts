import { sourceUrls } from "../content/sources.ts";
import type { Help, WebCatalog } from "../content/types.ts";
import type { Language, PageEntry } from "../manifest.ts";

/** Prints the WebApp's help screen, so both places give the same instructions. */
export function helpPage(language: Language, help: Help, web: WebCatalog, lastmod: string): PageEntry {
  return {
    address: `/${language}/help/`,
    kind: "help",
    language,
    title: web["help.title"],
    description: help.description,
    lastmod,
    body: ({ escape }) => {
      const paragraph = (text: string) => `    <p>${escape(text)}</p>`;
      const heading = (text: string) => `    <h2>${escape(text)}</h2>`;
      const link = (address: string, text: string) => `    <p><a href="${escape(address)}">${escape(text)}</a></p>`;
      const sources = web["help.sources.body"]
        .replace("{source}", () => web["air.source"])
        .replace("{disclaimer}", () => web["air.disclaimer"]);
      return [
        `    <p class="page-eyebrow">${escape(web["help.eyebrow"])}</p>`,
        `    <h1>${escape(web["help.title"])}</h1>`,
        `    <p class="page-lead">${escape(web["help.description"])}</p>`,
        paragraph(help.introduction),
        link(sourceUrls.webApp, help.openWebApp),
        heading(web["help.install.title"]),
        paragraph(web["help.install.body"]),
        heading(web["help.privacy.title"]),
        paragraph(web["help.privacy.body"]),
        heading(web["help.offline.title"]),
        paragraph(web["help.offline.body"]),
        heading(web["help.notifications.title"]),
        paragraph(web["help.notifications.body"]),
        paragraph(web["help.notifications.app"]),
        heading(web["help.skyTheme.title"]),
        paragraph(web["help.skyTheme.body"]),
        heading(web["help.units.title"]),
        paragraph(web["help.units.body"]),
        heading(web["help.sources.title"]),
        paragraph(sources),
        paragraph(web["help.sources.air"]),
        paragraph(web["help.sources.precipitation"]),
        `    <p class="page-note">${escape(help.siteNote)} <a href="/${language}/about/">${escape(help.aboutLink)}</a></p>`,
        heading(web["help.accessibility.title"]),
        paragraph(web["help.accessibility.body"]),
        link(sourceUrls.windMap, web["help.windMap"]),
      ].join("\n");
    },
  };
}
