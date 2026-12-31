import web from "../../../web/src/i18n/ko.ts";

const ko = {
  brandName: web["app.name"],
  languageName: "한국어",
  skipToContent: "본문으로 건너뛰기",
  sectionNavigation: "사이트 메뉴",
  sectionWeather: "도시별 날씨",
  sectionGuides: "날씨 가이드",
  sectionHelp: web["nav.help"],
  sectionAbout: "서비스 소개",
  sectionUpdates: "업데이트 소식",
  sourcesHeading: "정보 출처",
  languageNavigation: "다른 언어",
  policyNavigation: "정책 및 문의",
  operatorName: "주식회사 플라잉",
  productTeam: "오늘날씨 제품팀",
  privacyPolicy: web["privacy.policy"],
  termsOfUse: "이용약관",
  customerSupport: "고객지원",
  cityIndexDescription: "도시를 선택해 오늘 날씨와 예보를 확인하세요.",
  emptyCityIndex: "지금은 확인할 수 있는 도시별 날씨 페이지가 없어요.",
  notFoundTitle: "페이지를 찾을 수 없어요",
  notFoundDescription: "요청하신 페이지가 이동했거나 주소가 잘못되었을 수 있어요.",
  homeLink: "홈으로 가기",
};

export type Catalog = Record<keyof typeof ko, string>;
export default ko;
