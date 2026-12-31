import web from "../../../../../web/src/i18n/en.ts";
import { airGradeTable } from "../../tables.ts";
import type { Guide } from "../../types.ts";

export default {
  title: "Fine dust: PM10 and PM2.5",
  summary: "What PM10 and PM2.5 measure, which ranges the apps use for their grades and why the same air can get two different grades.",
  sections: [
    {
      heading: "Two sizes of particles",
      blocks: [
        "PM10 stands for particles up to 10 micrometers across, and PM2.5 for particles up to 2.5 micrometers. PM2.5 is the smaller part of PM10. Both are measured in micrograms per cubic meter of air (µg/m³).",
        "Each has its own scale, and the one for the smaller particles is stricter. Always check which one a number belongs to: 40 µg/m³ is a low PM10 value but a raised PM2.5 value.",
      ],
    },
    {
      heading: "The ranges behind the US EPA setting",
      blocks: [
        "When your device's region is not Korea, the apps start with the US EPA setting. These are the ranges they use, in µg/m³.",
        airGradeTable("en", "airnow", "pm10", web, "PM10 with the US EPA setting", ["Grade", "µg/m³"]),
        airGradeTable("en", "airnow", "pm25", web, "PM2.5 with the US EPA setting (older US scale)", ["Grade", "µg/m³"]),
        "The PM2.5 ranges are an older US scale and not the current US AQI. The US Environmental Protection Agency (EPA) changed several PM2.5 limits in 2024. “Good”, for example, now ends at 9.0 µg/m³. A US site that follows the new limits can therefore show a worse grade than the apps for the same reading.",
      ],
    },
    {
      heading: "Korea uses four grades",
      blocks: [
        "On a device set to Korea, the apps start with the Korean ranges. They have four grades and different limits, so changing the setting can change the grade while the measured amount stays the same. You can choose the standard yourself in Settings. The Korean version of this guide lists the Korean ranges.",
      ],
    },
    {
      heading: "A reading is not a daily average",
      blocks: [
        "EPA sets its ranges for a 24-hour average. The apps apply them to the latest reading, which can jump within an hour. Take the grade as a quick guide to the air right now, not as an official daily grade.",
        "Real-time readings can also be corrected later. Look at the time of the reading, and compare a few hours before you decide that the air has really changed.",
      ],
    },
    {
      heading: "Air quality on this website",
      blocks: [
        "This website shows no air quality readings. The tables above only explain the grades used in the apps. In the apps, the source of a reading is named with the air quality card.",
      ],
    },
  ],
  sources: [
    { id: "airKoreaForecast", name: "AirKorea fine dust forecast (in Korean)", use: "The Korean ranges, which are set for the daily average." },
    { id: "epaAirChange", name: "EPA fact sheet on the 2024 air quality index changes (PDF)", use: "The earlier and current PM2.5 limits side by side." },
    { id: "epaAirBreakpoints", name: "EPA air quality index breakpoints", use: "The 24-hour PM10 ranges." },
  ],
} satisfies Guide;
