import web from "../../../web/src/i18n/ja.ts";
import type { Catalog } from "./ko.ts";

export default {
  brandName: web["app.name"],
  languageName: "日本語",
  skipToContent: "本文へ移動",
  sectionNavigation: "サイトメニュー",
  sectionWeather: "都市別の天気",
  sectionGuides: "天気ガイド",
  sectionHelp: web["nav.help"],
  sectionAbout: "サービスについて",
  sectionUpdates: "更新情報",
  sourcesHeading: "出典",
  languageNavigation: "ほかの言語",
  policyNavigation: "規約とお問い合わせ",
  operatorName: "주식회사 플라잉",
  productTeam: "TodayWeather プロダクトチーム",
  privacyPolicy: web["privacy.policy"],
  termsOfUse: "利用規約",
  customerSupport: "サポート",
  cityIndexDescription: "都市を選んで、現在の天気と予報を確認できます。",
  emptyCityIndex: "現在、表示できる都市別の天気ページはありません。",
  notFoundTitle: "ページが見つかりません",
  notFoundDescription: "ページが移動したか、アドレスが間違っている可能性があります。",
  homeLink: "ホームに戻る",
} satisfies Catalog;
