import type { Updates } from "../types.ts";

export default {
  title: "TodayWeather app updates",
  description: "Final versions of the TodayWeather apps for iPhone and Android, newest first.",
  introduction: [
    "The list comes from the version records in our source code. Test versions are left out. It is not a complete history, because older versions were not recorded this way.",
    "Dates are in Korean time and show when we recorded the final version. The App Store or Google Play may have offered it a little earlier or later.",
  ],
  listHeading: "Final versions",
  empty: "There are no final versions to list yet.",
  sections: [
    {
      heading: "Get the latest version",
      blocks: [
        "Open the TodayWeather page in the App Store or Google Play. If there is an update for your device, the page shows an Update button.",
      ],
    },
  ],
} satisfies Updates;
