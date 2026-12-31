import type { About } from "../types.ts";

export default {
  title: "TodayWeatherについて",
  description: "TodayWeatherの運営者とお問い合わせ先、天気データの出典をご案内します。",
  introduction: [
    "TodayWeatherは、今の天気と予報を昨日の気温と並べて表示します。今日が昨日より暑いか寒いかがひと目でわかります。iPhone、Android、ウェブブラウザでご利用いただけます。",
  ],
  operatorHeading: "運営者とお問い合わせ",
  operatorLabel: "運営者",
  emailLabel: "メール",
  operatorText: [
    "数値や地名、訳文に誤りがあると思われるときは、メールでお知らせください。場所と時刻、スクリーンショットを添えていただくと、原因を調べやすくなります。",
  ],
  sections: [
    {
      heading: "公的なサービスではありません",
      blocks: [
        "TodayWeatherは政府機関のサービスではありません。企業が運営し、公的機関や民間の事業者が提供するデータを利用しています。",
        "安全にかかわる判断をするときは、今いる地域の公式発表に従ってください。",
      ],
    },
    {
      heading: "警報・注意報",
      blocks: [
        "韓国国内の地域については、韓国気象庁が発表した特報（警報・注意報）を表示します。韓国以外の都市のページには、公式の警報・注意報は掲載していません。その国の気象機関の発表をご確認ください。",
      ],
    },
    {
      heading: "大気質",
      blocks: [
        "このウェブサイトでは大気質の数値を表示していません。大気質を掲載するのは、出典元がデータを提供し、かつこのウェブサイトでの表示が認められている場合に限ります。",
        "モバイルアプリとウェブアプリでは大気質を確認でき、大気質カードに出典を示しています。",
      ],
    },
  ],
  creditsHeading: "情報の出典",
  creditsText: [
    "モバイルアプリとウェブアプリは、次の機関や事業者のデータを利用しています。",
  ],
  credits: [
    { id: "kma", name: "韓国気象庁（韓国語）", use: "韓国国内の天気、予報、特報" },
    { id: "airKorea", name: "AirKorea（韓国語）", use: "韓国国内の大気質の測定値" },
    { id: "kasiSunData", name: "韓国天文研究院（韓国語）", use: "韓国国内の日の出・日の入り時刻" },
    { id: "visualCrossing", name: "Visual Crossing（英語）", use: "韓国以外の地域の天気" },
    { id: "googleAirQuality", name: "Google Air Quality API（英語）", use: "韓国以外の地域や、AirKoreaのデータがないときの大気質。実際に使った提供元はカードに表示します。" },
    { id: "openWeatherAir", name: "OpenWeather Air Pollution API（英語）", use: "韓国以外の地域や、AirKoreaのデータがないときの大気質。実際に使った提供元はカードに表示します。" },
  ],
  creditsNote: "ここに挙げた名前は出典を示すためのものです。各機関や事業者がTodayWeatherを推奨していることや、提携していることを意味するものではありません。データの権利は各提供元にあります。",
} satisfies About;
