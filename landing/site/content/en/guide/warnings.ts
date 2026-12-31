import type { Guide } from "../../types.ts";

export default {
  title: "Weather warnings in Korea",
  summary: "How Korean advisories and warnings differ, what the Weather alerts screen shows and why an empty list does not mean that you are safe.",
  sections: [
    {
      heading: "Advisory or warning?",
      blocks: [
        "The Korea Meteorological Administration (KMA) announces dangerous weather in steps. An advisory (주의보, juuibo) means that harm is possible. A warning (경보, gyeongbo) is the more serious step. Each kind of weather has its own criteria, such as the amount of rain in a few hours or the wind speed.",
        "They cover heavy rain, heavy snow, typhoons, strong wind, high waves, storm surges, heat, cold and dry air, among others. Each one applies to named districts or sea areas, so one side of a city can be under a warning while the other is not.",
      ],
    },
    {
      heading: "Reading the Weather alerts screen",
      blocks: [
        {
          list: [
            "Start with the time of issue. A bulletin describes the situation at that time.",
            "Tap an area to see the bulletins that apply there.",
            "The list also has preliminary notices and information bulletins. These tell you what may come and are not warnings yet.",
            "Bulletins more than 24 hours old are marked, because the situation may have changed since then.",
          ],
        },
      ],
    },
    {
      heading: "An empty list is not an all-clear",
      blocks: [
        "Our service checks for new bulletins about every three minutes. A new warning can therefore take a little while to appear, and a network problem can delay it further. When we can't confirm the latest state, the app says that the current status is unverified.",
        "Danger can also start before a warning is issued. If water is rising, or you hear thunder, act on what you see and hear. During severe weather, follow KMA, your local government and the emergency messages on your phone.",
      ],
    },
    {
      heading: "Notifications",
      blocks: [
        "The mobile apps can notify you of severe weather for your saved places. The web app can't send notifications yet. Notifications depend on your phone's settings and connection, so don't make them your only source.",
      ],
    },
    {
      heading: "Outside Korea",
      blocks: [
        "The Weather alerts screen covers Korea only. For any other country, check its national weather service. A calm-looking forecast in TodayWeather does not mean that there are no warnings there.",
      ],
    },
  ],
  sources: [
    { id: "kmaWarnings", name: "KMA warnings in force (in Korean)", use: "The official current status." },
    { id: "kmaWarningCriteria", name: "KMA criteria for advisories and warnings (in Korean)", use: "The limits for each kind of weather." },
    { id: "kmaWarningData", name: "KMA weather warning service (in Korean)", use: "The bulletins shown in TodayWeather." },
  ],
} satisfies Guide;
