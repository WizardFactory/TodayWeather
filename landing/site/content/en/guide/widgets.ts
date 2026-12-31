import type { Guide } from "../../types.ts";

export default {
  title: "Home screen widgets",
  summary: "Add TodayWeather to your iPhone or Android home screen, choose a style and find out why a widget sometimes waits before it updates.",
  sections: [
    {
      heading: "Add a widget on iPhone",
      blocks: [
        "You need iOS 17 or later.",
        {
          steps: [
            "Touch and hold an empty part of the Home Screen.",
            "Tap Edit, then Add Widget.",
            "Search for TodayWeather.",
            "Choose a style and size, then tap Add Widget.",
          ],
        },
        "There are three styles, each in small and medium: Classic Color, Morning Sky and Temperature Curve. To change the place, touch and hold the widget, tap Edit Widget and choose a city. In the medium Temperature Curve widget with the hourly forecast, the solid amber line is the forecast and the dashed lavender line is the day before.",
      ],
    },
    {
      heading: "Add a widget on Android",
      blocks: [
        {
          steps: [
            "Touch and hold an empty part of the home screen.",
            "Tap Widgets and find TodayWeather.",
            "Touch and hold a widget, then drag it to its place.",
            "Choose the place and style.",
          ],
        },
        "You can choose from Current weather, Forecast, Clock and weather, and Air quality. The styles are Classic Black, Morning Paper and Blue Hour. The menu names can differ a little between phone makers.",
        "Turn on “Compare with yesterday” to see the difference from the same hour yesterday. In the forecast widget, “Include yesterday” adds yesterday to the list.",
      ],
    },
    {
      heading: "When does it update?",
      blocks: [
        "A widget asks for new weather at most once an hour for each place. On Android you can choose “Automatic · hourly” or “Manual · tap to refresh”. The phone decides the exact moment and may wait, for example to save battery.",
        "If you don't open the app for five days, its widgets pause and ask you to open it. Open TodayWeather once and they start again.",
      ],
    },
    {
      heading: "If a widget looks out of date",
      blocks: [
        {
          list: [
            "Check the time on the widget, if it shows one.",
            "Tap the widget. It opens that place in the app with the latest weather.",
            "Check that the phone is online and that battery saver is not holding the app back.",
            "If nothing helps, remove the widget and add it again.",
          ],
        },
        "Don't rely on a widget during severe weather. It can be an hour or more behind. Check the official warnings.",
      ],
    },
  ],
  sources: [
    { id: "appleWidgets", name: "Apple Support: add widgets on iPhone", use: "The steps on iPhone." },
    { id: "androidWidgets", name: "Google Help: add widgets on Android", use: "The steps on Android." },
  ],
} satisfies Guide;
