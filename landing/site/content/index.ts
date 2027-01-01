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
import indexJa from "./ja/guide-index.ts";
import yesterdayJa from "./ja/guide/yesterday.ts";
import feelsLikeJa from "./ja/guide/feels-like.ts";
import fineDustJa from "./ja/guide/fine-dust.ts";
import uvIndexJa from "./ja/guide/uv-index.ts";
import warningsJa from "./ja/guide/warnings.ts";
import precipitationJa from "./ja/guide/precipitation.ts";
import dataSourcesJa from "./ja/guide/data-sources.ts";
import widgetsJa from "./ja/guide/widgets.ts";
import indexDe from "./de/guide-index.ts";
import yesterdayDe from "./de/guide/yesterday.ts";
import feelsLikeDe from "./de/guide/feels-like.ts";
import fineDustDe from "./de/guide/fine-dust.ts";
import uvIndexDe from "./de/guide/uv-index.ts";
import warningsDe from "./de/guide/warnings.ts";
import precipitationDe from "./de/guide/precipitation.ts";
import dataSourcesDe from "./de/guide/data-sources.ts";
import widgetsDe from "./de/guide/widgets.ts";
import indexFr from "./fr/guide-index.ts";
import yesterdayFr from "./fr/guide/yesterday.ts";
import feelsLikeFr from "./fr/guide/feels-like.ts";
import fineDustFr from "./fr/guide/fine-dust.ts";
import uvIndexFr from "./fr/guide/uv-index.ts";
import warningsFr from "./fr/guide/warnings.ts";
import precipitationFr from "./fr/guide/precipitation.ts";
import dataSourcesFr from "./fr/guide/data-sources.ts";
import widgetsFr from "./fr/guide/widgets.ts";
import indexPt from "./pt/guide-index.ts";
import yesterdayPt from "./pt/guide/yesterday.ts";
import feelsLikePt from "./pt/guide/feels-like.ts";
import fineDustPt from "./pt/guide/fine-dust.ts";
import uvIndexPt from "./pt/guide/uv-index.ts";
import warningsPt from "./pt/guide/warnings.ts";
import precipitationPt from "./pt/guide/precipitation.ts";
import dataSourcesPt from "./pt/guide/data-sources.ts";
import widgetsPt from "./pt/guide/widgets.ts";
import indexEs from "./es/guide-index.ts";
import yesterdayEs from "./es/guide/yesterday.ts";
import feelsLikeEs from "./es/guide/feels-like.ts";
import fineDustEs from "./es/guide/fine-dust.ts";
import uvIndexEs from "./es/guide/uv-index.ts";
import warningsEs from "./es/guide/warnings.ts";
import precipitationEs from "./es/guide/precipitation.ts";
import dataSourcesEs from "./es/guide/data-sources.ts";
import widgetsEs from "./es/guide/widgets.ts";
import { languages, type Language } from "../manifest.ts";
import type { About, Guide, GuideIndex, Help, Updates, WebCatalog } from "./types.ts";

/** The order of the guide index. */
export const topics = [
  "yesterday", "feels-like", "fine-dust", "uv-index", "warnings",
  "precipitation", "data-sources", "widgets",
] as const;
export type Topic = (typeof topics)[number];
/** Every language has its guides. The page builder uses this name. */
export type ReadyLanguage = Language;

export const sitePages: Readonly<Record<Language, { help: Help; about: About; updates: Updates; web: WebCatalog }>> = {
  ko: { help: helpKo, about: aboutKo, updates: updatesKo, web: webKo },
  en: { help: helpEn, about: aboutEn, updates: updatesEn, web: webEn },
  ja: { help: helpJa, about: aboutJa, updates: updatesJa, web: webJa },
  de: { help: helpDe, about: aboutDe, updates: updatesDe, web: webDe },
  fr: { help: helpFr, about: aboutFr, updates: updatesFr, web: webFr },
  pt: { help: helpPt, about: aboutPt, updates: updatesPt, web: webPt },
  es: { help: helpEs, about: aboutEs, updates: updatesEs, web: webEs },
};

/** A language or topic without its text fails the type check. */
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
  ja: {
    index: indexJa,
    topics: {
      yesterday: yesterdayJa,
      "feels-like": feelsLikeJa,
      "fine-dust": fineDustJa,
      "uv-index": uvIndexJa,
      warnings: warningsJa,
      precipitation: precipitationJa,
      "data-sources": dataSourcesJa,
      widgets: widgetsJa,
    },
  },
  de: {
    index: indexDe,
    topics: {
      yesterday: yesterdayDe,
      "feels-like": feelsLikeDe,
      "fine-dust": fineDustDe,
      "uv-index": uvIndexDe,
      warnings: warningsDe,
      precipitation: precipitationDe,
      "data-sources": dataSourcesDe,
      widgets: widgetsDe,
    },
  },
  fr: {
    index: indexFr,
    topics: {
      yesterday: yesterdayFr,
      "feels-like": feelsLikeFr,
      "fine-dust": fineDustFr,
      "uv-index": uvIndexFr,
      warnings: warningsFr,
      precipitation: precipitationFr,
      "data-sources": dataSourcesFr,
      widgets: widgetsFr,
    },
  },
  pt: {
    index: indexPt,
    topics: {
      yesterday: yesterdayPt,
      "feels-like": feelsLikePt,
      "fine-dust": fineDustPt,
      "uv-index": uvIndexPt,
      warnings: warningsPt,
      precipitation: precipitationPt,
      "data-sources": dataSourcesPt,
      widgets: widgetsPt,
    },
  },
  es: {
    index: indexEs,
    topics: {
      yesterday: yesterdayEs,
      "feels-like": feelsLikeEs,
      "fine-dust": fineDustEs,
      "uv-index": uvIndexEs,
      warnings: warningsEs,
      precipitation: precipitationEs,
      "data-sources": dataSourcesEs,
      widgets: widgetsEs,
    },
  },
};

/** Languages without guides. The site neither publishes nor links those pages. The tests keep this list empty. */
export const pendingGuideLanguages = languages.filter((language) => !Object.hasOwn(guides, language));
