import web from "../../../web/src/i18n/pt.ts";
import type { Catalog } from "./ko.ts";

export default {
  brandName: web["app.name"],
  languageName: "Português",
  skipToContent: "Ir para o conteúdo principal",
  sectionNavigation: "Navegação do site",
  sectionWeather: "Previsão do tempo por cidade",
  sectionGuides: "Guias de meteorologia",
  sectionHelp: web["nav.help"],
  sectionAbout: "Sobre nós",
  sectionUpdates: "Novidades",
  sourcesHeading: "Fontes",
  languageNavigation: "Outros idiomas",
  policyNavigation: "Políticas e suporte",
  operatorName: "주식회사 플라잉",
  productTeam: "Equipe de produto do TodayWeather",
  privacyPolicy: web["privacy.policy"],
  termsOfUse: "Termos de uso",
  customerSupport: "Suporte",
  cityIndexDescription: "Escolha uma cidade para ver as condições atuais e a previsão do tempo.",
  emptyCityIndex: "No momento, não há páginas de cidades disponíveis.",
  notFoundTitle: "Página não encontrada",
  notFoundDescription: "A página pode ter mudado de lugar ou o endereço pode estar incorreto.",
  homeLink: "Voltar à página inicial",
} satisfies Catalog;
