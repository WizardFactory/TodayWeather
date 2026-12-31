import type { Updates } from "../types.ts";

export default {
  title: "TodayWeatherアプリの更新情報",
  description: "iPhone版とAndroid版のTodayWeatherの正式バージョンを、新しい順に掲載しています。",
  introduction: [
    "ソースコードに残したバージョンの記録から作った一覧です。テスト版は含みません。以前のバージョンはこの方法で記録していなかったため、すべてのバージョンが載っているわけではありません。",
    "日付は韓国時間で、正式バージョンを記録した日です。App StoreやGoogle Playで公開された日とは少し異なることがあります。",
  ],
  listHeading: "正式バージョン",
  empty: "掲載できる正式バージョンはまだありません。",
  sections: [
    {
      heading: "最新バージョンに更新する",
      blocks: [
        "App StoreまたはGoogle PlayでTodayWeatherのページを開いてください。お使いの端末向けの新しいバージョンがあれば、更新ボタンが表示されます。",
      ],
    },
  ],
} satisfies Updates;
