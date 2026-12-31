import type { Guide } from "../../types.ts";

export default {
  title: "Where the data comes from",
  summary: "Which organizations supply the weather in TodayWeather, how often we check for new data and why two apps can disagree.",
  sections: [
    {
      heading: "Places in Korea",
      blocks: [
        "Weather for Korea comes from the Korea Meteorological Administration (KMA). It publishes short-term forecasts for a grid of squares about 5 km wide, so two places in the same square share a forecast.",
        {
          table: {
            caption: "How often our service checks for new Korean data",
            head: ["Data", "Checked"],
            rows: [
              ["Current conditions", "Every 10 minutes"],
              ["Next 6 hours", "4 times an hour"],
              ["Next few days", "Every hour"],
              ["Up to 11 days ahead", "Every hour"],
              ["Weather warnings", "About every 3 minutes"],
              ["Air quality at monitoring stations", "Every 10 minutes"],
              ["UV index", "Every hour"],
              ["Sunrise and sunset", "Every hour"],
            ],
          },
        },
        "This is how often we look, not how often the numbers change. KMA issues the UV index every three hours, for example, so most hourly checks find nothing new.",
      ],
    },
    {
      heading: "Places outside Korea",
      blocks: [
        "Weather for other countries comes from Visual Crossing. We request it when someone opens a place and reuse the answer for up to 15 minutes. If Visual Crossing can't be reached, we may show an earlier answer that is up to 6 hours old. The time on the screen tells you how old the data is.",
      ],
    },
    {
      heading: "Air quality in the apps",
      blocks: [
        "For Korea, the apps show readings from AirKorea, which is run by the Korea Environment Corporation. For other places, and when AirKorea has no reading, another provider is used and named with the air quality card. These are unverified real-time readings and can contain errors.",
        "This website shows no air quality readings.",
      ],
    },
    {
      heading: "Three times that are easy to mix up",
      blocks: [
        {
          list: [
            "Observation time: when the weather was measured.",
            "Issue time: when a forecast or warning was published.",
            "Refresh time: when your screen last asked for data. A fresh screen can still show an observation from half an hour ago.",
          ],
        },
      ],
    },
    {
      heading: "Why another app shows something else",
      blocks: [
        "The other app may use a different weather model or station, a different hour or a different rounding. Forecasts further ahead differ more. If a decision depends on it, compare the times first and then check the official service of the country you are in.",
        "A missing value appears as “—”. We don't replace it with zero, because zero is a real measurement.",
      ],
    },
  ],
  sources: [
    { id: "kmaForecastData", name: "KMA short-term forecast service (in Korean)", use: "Current conditions and forecasts for the next days." },
    { id: "kmaMidTermData", name: "KMA mid-term forecast service (in Korean)", use: "Forecasts up to 11 days ahead." },
    { id: "kmaWarningData", name: "KMA weather warning service (in Korean)", use: "Advisories, warnings and notices." },
    { id: "kmaLifeIndexData", name: "KMA living weather index service (in Korean)", use: "UV index." },
    { id: "airKoreaData", name: "AirKorea air quality service (in Korean)", use: "Station readings shown in the apps." },
    { id: "kasiSunData", name: "Korea Astronomy and Space Science Institute sunrise and sunset service (in Korean)", use: "Sunrise and sunset for places in Korea." },
    { id: "visualCrossingTimeline", name: "Visual Crossing Timeline Weather API", use: "Weather for places outside Korea." },
  ],
} satisfies Guide;
