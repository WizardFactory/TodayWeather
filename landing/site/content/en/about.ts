import type { About } from "../types.ts";

export default {
  title: "About TodayWeather",
  description: "Who runs TodayWeather, how to reach us and where our weather data comes from.",
  introduction: [
    "TodayWeather shows the current weather and the forecast together with yesterday's temperatures, so you can see at a glance how today compares. You can use it on iPhone and Android and in a web browser.",
  ],
  operatorHeading: "Operator and contact",
  operatorLabel: "Operator",
  emailLabel: "Email",
  operatorText: [
    "If a number, a place name or a translation looks wrong, send us an email. The place, the time and a screenshot help us find the cause.",
  ],
  sections: [
    {
      heading: "Not an official service",
      blocks: [
        "TodayWeather is not a government service. It is run by a company and uses data published by public institutions and commercial providers.",
        "For decisions that affect your safety, follow the official announcements where you are.",
      ],
    },
    {
      heading: "Weather warnings",
      blocks: [
        "TodayWeather shows warnings issued by the Korea Meteorological Administration for places in Korea. City pages for places outside Korea carry no official weather warnings. Check the national weather service of that country.",
      ],
    },
    {
      heading: "Air quality",
      blocks: [
        "This website shows no air quality readings. Air quality is shown here only when its source supplied it and it may be shown on this website.",
        "The mobile apps and the web app do show readings, and the air quality card names the source.",
      ],
    },
  ],
  creditsHeading: "Data sources",
  creditsText: [
    "The mobile apps and the web app use data from these organizations.",
  ],
  credits: [
    { id: "kma", name: "Korea Meteorological Administration (in Korean)", use: "Weather, forecasts and warnings for places in Korea." },
    { id: "airKorea", name: "AirKorea (in Korean)", use: "Air quality readings for places in Korea." },
    { id: "kasiSunData", name: "Korea Astronomy and Space Science Institute (in Korean)", use: "Sunrise and sunset for places in Korea." },
    { id: "visualCrossing", name: "Visual Crossing", use: "Weather for places outside Korea." },
    { id: "googleAirQuality", name: "Google Air Quality API", use: "Air quality outside Korea, or when AirKorea has no reading. The card names the provider in use." },
    { id: "openWeatherAir", name: "OpenWeather Air Pollution API", use: "Air quality outside Korea, or when AirKorea has no reading. The card names the provider in use." },
  ],
  creditsNote: "We name these sources to give credit. This does not mean that they endorse TodayWeather or work with us as partners. The rights to the data belong to each provider.",
} satisfies About;
