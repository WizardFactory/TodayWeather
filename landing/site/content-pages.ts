import type { PageProvider } from "./build.ts";
import { guides, sitePages, topics, type ReadyLanguage } from "./content/index.ts";
import { latestInstant } from "./git-facts.ts";
import { languages, type Language } from "./manifest.ts";
import { aboutPage } from "./templates/about.ts";
import { guideIndexPage } from "./templates/guide-index.ts";
import { guidePage } from "./templates/guide.ts";
import { helpPage } from "./templates/help.ts";
import { updatesPage } from "./templates/updates.ts";

const content = "landing/site/content";
const template = (name: string) => `landing/site/templates/${name}.ts`;
const webCatalog = (language: Language) => `web/src/i18n/${language}.ts`;
const siteCatalog = (language: Language) => `landing/site/catalogs/${language}.ts`;
const readyLanguages = Object.keys(guides) as ReadyLanguage[];

// The files whose last commit dates a page: its text, its template, its data and
// the catalogs its body prints. The shell, the styles, the block markup and the
// link addresses are left out: a change there would give every page a new date
// without new text.
const pageCatalogs = (language: Language) => ({
  help: [webCatalog(language)],
  about: [webCatalog(language), siteCatalog(language)],
  updates: [],
});
const pageSources = (language: Language, page: "help" | "about" | "updates") =>
  [`${content}/${language}/${page}.ts`, template(page), ...pageCatalogs(language)[page]];
const topicFile = (language: ReadyLanguage, topic: string) => `${content}/${language}/guide/${topic}.ts`;
const topicData = (language: ReadyLanguage, topic: string): string[] => {
  if (topic === "uv-index") return ["landing/site/data/uv-index.json"];
  if (topic !== "fine-dust") return [];
  return [`landing/site/data/${language === "ko" ? "airkorea" : "airnow"}.json`, webCatalog(language)];
};
const guideSources = (language: ReadyLanguage, topic: string) =>
  [topicFile(language, topic), template("guide"), siteCatalog(language), ...topicData(language, topic)];
const indexSources = (language: ReadyLanguage) =>
  [`${content}/${language}/guide-index.ts`, template("guide-index"), ...topics.map((topic) => topicFile(language, topic))];

export const contentSourcePaths: readonly string[] = [...new Set([
  ...languages.flatMap((language) => (["help", "about", "updates"] as const).flatMap((page) => pageSources(language, page))),
  ...readyLanguages.flatMap((language) => [
    ...indexSources(language), ...topics.flatMap((topic) => guideSources(language, topic)),
  ]),
])].sort();

export const contentPages: PageProvider = ({ gitFacts }) => {
  const dateOf = (sources: readonly string[]) => latestInstant(gitFacts, sources);
  return [
    ...languages.flatMap((language) => {
      const { help, about, updates, web } = sitePages[language];
      return [
        helpPage(language, help, web, dateOf(pageSources(language, "help"))),
        aboutPage(language, about, web, dateOf(pageSources(language, "about"))),
        updatesPage(language, updates, gitFacts?.finalTags ?? [], dateOf(pageSources(language, "updates"))),
      ];
    }),
    ...readyLanguages.flatMap((language) => {
      const { index, topics: texts } = guides[language];
      return [
        guideIndexPage(language, index, texts, dateOf(indexSources(language))),
        ...topics.map((topic) => guidePage(language, topic, texts[topic], dateOf(guideSources(language, topic)))),
      ];
    }),
  ];
};
