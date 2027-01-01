import { uvLevelTable } from "../../tables.ts";
import type { Guide } from "../../types.ts";

export default {
  title: "UV index",
  summary: "The UV index tells you how strong the sun's ultraviolet radiation is. A cool or hazy day can still have a high value.",
  sections: [
    {
      heading: "What the number means",
      blocks: [
        "The UV index describes the strength of the ultraviolet radiation that reaches the ground and can burn skin. It starts at 0 and has no fixed top. The higher the number, the sooner unprotected skin can burn.",
        "You can't feel UV as heat. Temperature is a poor guide: a clear, cool spring day can have a higher UV index than a hot, overcast one.",
      ],
    },
    {
      heading: "Levels used in Korea",
      blocks: [
        "The Korea Meteorological Administration (KMA) divides the index into five levels. TodayWeather uses the same limits for places in Korea.",
        uvLevelTable(
          "en",
          { low: "Low", moderate: "Moderate", high: "High", veryHigh: "Very high", hazard: "Hazard" },
          "UV index levels",
          ["Level", "UV index"],
        ),
        "The US Environmental Protection Agency (EPA) sorts its advice into three groups: 1–2 needs little protection, 3–7 calls for protection, and at 8 or above you need extra protection.",
      ],
    },
    {
      heading: "Which value you see",
      blocks: [
        "For places in Korea, the value is KMA's highest forecast for the day in that area. KMA issues it every three hours. For other places it is the highest value of the day from Visual Crossing.",
        "Both are the peak of the day, not the level at this minute. A 7 at breakfast time tells you what to expect around midday, when the sun is high.",
      ],
    },
    {
      heading: "Planning your day",
      blocks: [
        {
          list: [
            "At 1 or 2 you can stay outside with little protection.",
            "From 3 up, look for shade from late morning to mid-afternoon. Wear a hat, sunglasses and clothes that cover your skin, and use sunscreen.",
            "At 8 or above, KMA advises you to avoid going out between 10 a.m. and 3 p.m. Move a long run or picnic to the early morning or late afternoon.",
          ],
        },
        "These are general levels. If your skin burns easily, protect it at lower values too, and follow the advice of your doctor if you have been given any.",
      ],
    },
  ],
  sources: [
    { id: "kmaUvIndex", name: "KMA UV index (in Korean)", use: "The five levels and their limits." },
    { id: "kmaLifeIndexData", name: "KMA living weather index service (in Korean)", use: "The daily value for places in Korea." },
    { id: "epaUvIndex", name: "EPA UV index scale", use: "The three groups of advice." },
    { id: "visualCrossingTimeline", name: "Visual Crossing Timeline Weather API", use: "The daily value for places outside Korea." },
  ],
} satisfies Guide;
