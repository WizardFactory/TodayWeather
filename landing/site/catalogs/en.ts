import web from "../../../web/src/i18n/en.ts";
import type { Catalog } from "./ko.ts";

export default {
  brandName: web["app.name"],
  languageName: "English",
  skipToContent: "Skip to main content",
  sectionNavigation: "Site navigation",
  sectionWeather: "Weather by city",
  sectionGuides: "Weather guides",
  sectionHelp: web["nav.help"],
  sectionAbout: "About us",
  sectionUpdates: "Updates",
  sourcesHeading: "Sources",
  languageNavigation: "Other languages",
  policyNavigation: "Policies and support",
  operatorName: "주식회사 플라잉",
  productTeam: "TodayWeather Product Team",
  privacyPolicy: web["privacy.policy"],
  termsOfUse: "Terms of use",
  customerSupport: "Support",
  cityIndexDescription: "Choose a city to see its current weather and forecast.",
  emptyCityIndex: "No city pages are available right now.",
  notFoundTitle: "Page not found",
  notFoundDescription: "The page may have moved, or the address may be incorrect.",
  homeLink: "Go to the homepage",
} satisfies Catalog;
