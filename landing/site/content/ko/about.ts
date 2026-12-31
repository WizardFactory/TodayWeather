import type { About } from "../types.ts";

export default {
  title: "오늘날씨 소개",
  description: "오늘날씨를 운영하는 곳과 문의 방법, 날씨 정보의 출처를 안내합니다.",
  introduction: [
    "오늘날씨는 현재 날씨와 예보를 어제 기온과 함께 보여 줍니다. 오늘이 어제보다 더운지 추운지 한눈에 알 수 있습니다. iPhone과 Android 앱, 웹 브라우저에서 이용할 수 있습니다.",
  ],
  operatorHeading: "운영자와 문의",
  operatorLabel: "운영자",
  emailLabel: "이메일",
  operatorText: [
    "숫자나 지역 이름, 문구가 잘못된 것 같으면 이메일로 알려 주세요. 지역과 시각, 화면 사진을 함께 보내 주시면 원인을 찾는 데 도움이 됩니다.",
  ],
  sections: [
    {
      heading: "공식 기관이 아닙니다",
      blocks: [
        "오늘날씨는 정부기관이 아닙니다. 기업이 운영하며, 공공기관과 민간 업체가 제공하는 자료를 이용합니다.",
        "안전과 관련된 결정을 할 때는 지금 있는 지역의 공식 발표를 따르세요.",
      ],
    },
    {
      heading: "기상특보",
      blocks: [
        "국내 지역에는 기상청이 발표한 특보를 보여 드립니다. 해외 도시 페이지에는 공식 기상특보가 실리지 않습니다. 해당 국가 기상 당국의 발표를 확인하세요.",
      ],
    },
    {
      heading: "대기질",
      blocks: [
        "이 웹사이트에는 대기질 수치를 표시하지 않습니다. 대기질은 출처가 실제로 제공했고 이 웹사이트에 표시해도 되는 경우에만 보여 드립니다.",
        "모바일 앱과 웹 앱에서는 대기질을 볼 수 있으며, 대기질 카드에 출처를 밝힙니다.",
      ],
    },
  ],
  creditsHeading: "정보 출처",
  creditsText: [
    "모바일 앱과 웹 앱은 다음 기관과 업체의 자료를 이용합니다.",
  ],
  credits: [
    { id: "kma", name: "기상청", use: "국내 지역의 날씨, 예보와 특보" },
    { id: "airKorea", name: "에어코리아", use: "국내 지역의 대기질 측정값" },
    { id: "kasiSunData", name: "한국천문연구원", use: "국내 지역의 일출·일몰 시각" },
    { id: "visualCrossing", name: "Visual Crossing(영문)", use: "해외 지역의 날씨" },
    { id: "googleAirQuality", name: "Google Air Quality API(영문)", use: "해외 지역이거나 에어코리아 자료가 없을 때의 대기질. 실제로 쓴 제공사는 카드에 나옵니다." },
    { id: "openWeatherAir", name: "OpenWeather Air Pollution API(영문)", use: "해외 지역이거나 에어코리아 자료가 없을 때의 대기질. 실제로 쓴 제공사는 카드에 나옵니다." },
  ],
  creditsNote: "출처를 밝히기 위해 적은 이름입니다. 이들이 오늘날씨를 보증하거나 오늘날씨와 제휴했다는 뜻이 아닙니다. 자료의 권리는 각 제공처에 있습니다.",
} satisfies About;
