import { catalogs } from "../catalogs/index.ts";
import { inLanguageOrder, type PageEntry } from "../manifest.ts";
import { homeAddress } from "./shell.ts";

export function notFoundPage(): PageEntry {
  return {
    address: "/404.html",
    kind: "not-found",
    language: "en",
    title: catalogs.en.notFoundTitle,
    description: catalogs.en.notFoundDescription,
    lastmod: null,
    body: ({ catalog, language, manifest, escape }) => {
      const indexes = inLanguageOrder(manifest.pages.filter((page) => page.kind === "city-index"));
      const links = indexes.map((index) =>
        `      <li><a lang="${escape(index.language)}" href="${escape(index.address)}">${escape(catalogs[index.language].languageName)}</a></li>`,
      );
      const cityLinks = links.length ? `
    <ul class="not-found-indexes" aria-label="${escape(catalog.sectionWeather)}">
${links.join("\n")}
    </ul>` : "";
      return `    <h1>${escape(catalog.notFoundTitle)}</h1>
    <p>${escape(catalog.notFoundDescription)}</p>
    <p><a href="${escape(homeAddress(language, manifest))}">${escape(catalog.homeLink)}</a></p>${cityLinks}`;
    },
  };
}
