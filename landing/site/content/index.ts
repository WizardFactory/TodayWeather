import aboutKo from "./ko/about.ts";
import helpKo from "./ko/help.ts";
import updatesKo from "./ko/updates.ts";
import webKo from "../../../web/src/i18n/ko.ts";
import aboutEn from "./en/about.ts";
import helpEn from "./en/help.ts";
import updatesEn from "./en/updates.ts";
import webEn from "../../../web/src/i18n/en.ts";
import aboutJa from "./ja/about.ts";
import helpJa from "./ja/help.ts";
import updatesJa from "./ja/updates.ts";
import webJa from "../../../web/src/i18n/ja.ts";
import aboutDe from "./de/about.ts";
import helpDe from "./de/help.ts";
import updatesDe from "./de/updates.ts";
import webDe from "../../../web/src/i18n/de.ts";
import aboutFr from "./fr/about.ts";
import helpFr from "./fr/help.ts";
import updatesFr from "./fr/updates.ts";
import webFr from "../../../web/src/i18n/fr.ts";
import aboutPt from "./pt/about.ts";
import helpPt from "./pt/help.ts";
import updatesPt from "./pt/updates.ts";
import webPt from "../../../web/src/i18n/pt.ts";
import aboutEs from "./es/about.ts";
import helpEs from "./es/help.ts";
import updatesEs from "./es/updates.ts";
import webEs from "../../../web/src/i18n/es.ts";
import indexKo from "./ko/guide-index.ts";
import yesterdayKo from "./ko/guide/yesterday.ts";
import feelsLikeKo from "./ko/guide/feels-like.ts";
import fineDustKo from "./ko/guide/fine-dust.ts";
import uvIndexKo from "./ko/guide/uv-index.ts";
import warningsKo from "./ko/guide/warnings.ts";
import precipitationKo from "./ko/guide/precipitation.ts";
import dataSourcesKo from "./ko/guide/data-sources.ts";
import widgetsKo from "./ko/guide/widgets.ts";
import indexEn from "./en/guide-index.ts";
import yesterdayEn from "./en/guide/yesterday.ts";
import feelsLikeEn from "./en/guide/feels-like.ts";
import fineDustEn from "./en/guide/fine-dust.ts";
import uvIndexEn from "./en/guide/uv-index.ts";
import warningsEn from "./en/guide/warnings.ts";
import precipitationEn from "./en/guide/precipitation.ts";
import dataSourcesEn from "./en/guide/data-sources.ts";
import widgetsEn from "./en/guide/widgets.ts";
import { languages, type Language } from "../manifest.ts";
import type { About, Guide, GuideIndex, Help, Updates, WebCatalog } from "./types.ts";

/** The order of the guide index. */
export const topics = [
  "yesterday", "feels-like", "fine-dust", "uv-index", "warnings",
  "precipitation", "data-sources", "widgets",
] as const;
export type Topic = (typeof topics)[number];
export type ReadyLanguage = "ko" | "en";

export const sitePages: Readonly<Record<Language, { help: Help; about: About; updates: Updates; web: WebCatalog }>> = {
  ko: { help: helpKo, about: aboutKo, updates: updatesKo, web: webKo },
  en: { help: helpEn, about: aboutEn, updates: updatesEn, web: webEn },
  ja: { help: helpJa, about: aboutJa, updates: updatesJa, web: webJa },
  de: { help: helpDe, about: aboutDe, updates: updatesDe, web: webDe },
  fr: { help: helpFr, about: aboutFr, updates: updatesFr, web: webFr },
  pt: { help: helpPt, about: aboutPt, updates: updatesPt, web: webPt },
  es: { help: helpEs, about: aboutEs, updates: updatesEs, web: webEs },
};

/** The guides are ready in these languages. A language is added here with all of its topics. */
export const guides: Readonly<Record<ReadyLanguage, { index: GuideIndex; topics: Record<Topic, Guide> }>> = {
  ko: {
    index: indexKo,
    topics: {
      yesterday: yesterdayKo,
      "feels-like": feelsLikeKo,
      "fine-dust": fineDustKo,
      "uv-index": uvIndexKo,
      warnings: warningsKo,
      precipitation: precipitationKo,
      "data-sources": dataSourcesKo,
      widgets: widgetsKo,
    },
  },
  en: {
    index: indexEn,
    topics: {
      yesterday: yesterdayEn,
      "feels-like": feelsLikeEn,
      "fine-dust": fineDustEn,
      "uv-index": uvIndexEn,
      warnings: warningsEn,
      precipitation: precipitationEn,
      "data-sources": dataSourcesEn,
      widgets: widgetsEn,
    },
  },
};

/** Guides still to be written. The site neither publishes nor links them. */
export const pendingGuideLanguages = languages.filter((language) => !Object.hasOwn(guides, language));
