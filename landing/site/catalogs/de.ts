import web from "../../../web/src/i18n/de.ts";
import type { Catalog } from "./ko.ts";

export default {
  brandName: web["app.name"],
  languageName: "Deutsch",
  skipToContent: "Zum Hauptinhalt",
  sectionNavigation: "Seitennavigation",
  sectionWeather: "Wetter nach Stadt",
  sectionGuides: "Wetterratgeber",
  sectionHelp: web["nav.help"],
  sectionAbout: "Über uns",
  sectionUpdates: "Neues",
  sourcesHeading: "Quellen",
  languageNavigation: "Weitere Sprachen",
  policyNavigation: "Rechtliches und Support",
  operatorName: "주식회사 플라잉",
  productTeam: "TodayWeather-Produktteam",
  privacyPolicy: web["privacy.policy"],
  termsOfUse: "Nutzungsbedingungen",
  customerSupport: "Support",
  cityIndexDescription: "Wähle eine Stadt aus, um das aktuelle Wetter und die Vorhersage zu sehen.",
  emptyCityIndex: "Zurzeit sind keine Stadtseiten verfügbar.",
  notFoundTitle: "Seite nicht gefunden",
  notFoundDescription: "Die Seite wurde möglicherweise verschoben oder die Adresse stimmt nicht.",
  homeLink: "Zur Startseite",
} satisfies Catalog;
