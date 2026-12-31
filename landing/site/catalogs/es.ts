import web from "../../../web/src/i18n/es.ts";
import type { Catalog } from "./ko.ts";

export default {
  brandName: web["app.name"],
  languageName: "Español",
  skipToContent: "Ir al contenido principal",
  sectionNavigation: "Navegación del sitio",
  sectionWeather: "Tiempo por ciudad",
  sectionGuides: "Guías meteorológicas",
  sectionHelp: web["nav.help"],
  sectionAbout: "Acerca de nosotros",
  sectionUpdates: "Novedades",
  sourcesHeading: "Fuentes",
  languageNavigation: "Otros idiomas",
  policyNavigation: "Avisos legales y soporte",
  operatorName: "주식회사 플라잉",
  productTeam: "Equipo de producto de TodayWeather",
  privacyPolicy: web["privacy.policy"],
  termsOfUse: "Condiciones de uso",
  customerSupport: "Soporte",
  cityIndexDescription: "Elige una ciudad para ver el tiempo actual y la previsión.",
  emptyCityIndex: "Por ahora no hay páginas de ciudades disponibles.",
  notFoundTitle: "Página no encontrada",
  notFoundDescription: "Es posible que la página se haya movido o que la dirección sea incorrecta.",
  homeLink: "Volver al inicio",
} satisfies Catalog;
