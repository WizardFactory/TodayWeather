import type { Guide } from "../../types.ts";

export default {
  title: "Compared with yesterday",
  summary: "TodayWeather tells you how much warmer or colder it is than at the same hour yesterday. Here is how to read that line.",
  sections: [
    {
      heading: "Why compare with yesterday?",
      blocks: [
        "A forecast of 14° doesn't tell you much on its own. You do remember how yesterday felt and what you wore, though. If it is 4° colder than it was at this time yesterday, yesterday's jacket may not be enough.",
        "That is why the comparison sits next to the current temperature, not on a separate screen.",
      ],
    },
    {
      heading: "What is compared",
      blocks: [
        "We take the current air temperature and subtract the temperature from 24 hours earlier. At 3 p.m. today, the other half of the comparison is 3 p.m. yesterday, not yesterday's high or average.",
        "Example: it is 14.2 °C now and was 17.5 °C at the same hour yesterday. The difference is 3.3 °C, so it is 3.3 °C colder than yesterday.",
        {
          list: [
            "In Celsius the difference has one decimal place. In Fahrenheit it is a whole number.",
            "If the difference rounds to zero, you see “Same temperature as yesterday”.",
            "Both values are air temperatures. The feels-like temperature is not part of the comparison, so a windy day can feel colder than the line suggests.",
          ],
        },
      ],
    },
    {
      heading: "Yesterday on the hourly chart",
      blocks: [
        "The hourly chart starts at midnight yesterday and has one column for every three hours. Yesterday's temperature is printed under today's at the same clock time, so you can look ahead as well: check this evening's column to see whether the way home will be colder than it was yesterday.",
        "If there is no value for an hour yesterday, that place stays empty. We don't fill it with a guess.",
      ],
    },
    {
      heading: "When there is no comparison",
      blocks: [
        "“No data for yesterday” means that a usable value for the same hour is missing. The two values also have to be comparable. If they come from different weather stations or sources that don't match, the difference could be caused by the change of source instead of the weather, and we leave the comparison out.",
        "The comparison works for places in and outside Korea.",
      ],
    },
    {
      heading: "What it can't tell you",
      blocks: [
        "It compares two moments. A morning that is 5° warmer than yesterday can still turn into a colder afternoon when rain or a cold front arrives. Look at the rest of the day before you leave the umbrella or coat at home.",
      ],
    },
  ],
  sources: [
    { id: "kmaForecastData", name: "Korea Meteorological Administration short-term forecast service (in Korean)", use: "Current conditions and hourly forecasts for places in Korea." },
    { id: "visualCrossingTimeline", name: "Visual Crossing Timeline Weather API", use: "Past, current and forecast weather for places outside Korea." },
  ],
} satisfies Guide;
