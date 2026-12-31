import web from "../../../web/src/i18n/fr.ts";
import type { Catalog } from "./ko.ts";

export default {
  brandName: web["app.name"],
  languageName: "Français",
  skipToContent: "Aller au contenu principal",
  sectionNavigation: "Navigation du site",
  sectionWeather: "Météo par ville",
  sectionGuides: "Guides météo",
  sectionHelp: web["nav.help"],
  sectionAbout: "À propos",
  sectionUpdates: "Nouveautés",
  sourcesHeading: "Sources",
  languageNavigation: "Autres langues",
  policyNavigation: "Mentions légales et assistance",
  operatorName: "주식회사 플라잉",
  productTeam: "Équipe produit de TodayWeather",
  privacyPolicy: web["privacy.policy"],
  termsOfUse: "Conditions d’utilisation",
  customerSupport: "Assistance",
  cityIndexDescription: "Choisissez une ville pour consulter la météo actuelle et les prévisions.",
  emptyCityIndex: "Aucune page météo par ville n’est disponible pour le moment.",
  notFoundTitle: "Page introuvable",
  notFoundDescription: "La page a peut-être été déplacée ou l’adresse est incorrecte.",
  homeLink: "Retour à l’accueil",
} satisfies Catalog;
