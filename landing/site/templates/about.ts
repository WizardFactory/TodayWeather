import type { About, WebCatalog } from "../content/types.ts";
import type { Language, PageEntry } from "../manifest.ts";
import { renderHeader, renderSections, renderSources } from "./blocks.ts";

export function aboutPage(language: Language, about: About, web: WebCatalog, lastmod: string): PageEntry {
  return {
    address: `/${language}/about/`,
    kind: "about",
    language,
    title: about.title,
    description: about.description,
    lastmod,
    body: ({ catalog, escape }) => {
      const paragraphs = (texts: readonly string[]) => texts.map((text) => `    <p>${escape(text)}</p>`).join("\n");
      const name = escape(catalog.operatorName);
      const operator = language === "ko" ? name : `<span lang="ko">${name}</span>`;
      return `${renderHeader(about.title, about.description)}
${paragraphs(about.introduction)}
    <h2>${escape(about.operatorHeading)}</h2>
    <ul class="contact-list">
      <li>${escape(about.operatorLabel)}: ${operator}</li>
      <li>${escape(about.emailLabel)}: <a href="mailto:todayweather@wizardfactory.net">todayweather@wizardfactory.net</a></li>
    </ul>
${paragraphs(about.operatorText)}
${renderSections(about.sections)}
    <h2>${escape(about.creditsHeading)}</h2>
${paragraphs(about.creditsText)}
${renderSources(about.credits, { airKorea: [web["air.source"], web["air.disclaimer"]] })}
${paragraphs([about.creditsNote])}`;
    },
  };
}
