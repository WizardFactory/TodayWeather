import type { Updates } from "../types.ts";

export default {
  title: "오늘날씨 앱 업데이트",
  description: "iPhone과 Android용 오늘날씨 앱의 정식 버전을 최신순으로 정리했습니다.",
  introduction: [
    "소스 코드에 남긴 버전 기록으로 만든 목록입니다. 시험용 버전은 넣지 않았습니다. 예전 버전은 이 방식으로 기록하지 않아서 모든 버전이 나오지는 않습니다.",
    "날짜는 한국 시간으로 정식 버전을 기록한 날입니다. App Store나 Google Play에 올라온 날과 조금 다를 수 있습니다.",
  ],
  listHeading: "정식 버전",
  empty: "아직 표시할 정식 버전이 없습니다.",
  sections: [
    {
      heading: "최신 버전으로 업데이트하기",
      blocks: [
        "App Store나 Google Play에서 오늘날씨 페이지를 여세요. 사용하는 기기에 맞는 새 버전이 있으면 업데이트 버튼이 나옵니다.",
      ],
    },
  ],
} satisfies Updates;
