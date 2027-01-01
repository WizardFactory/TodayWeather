import type { Guide } from "../../types.ts";

export default {
  title: "Feels-like temperature",
  summary: "Wind makes cold air feel colder, and humidity makes hot air feel hotter. See what the feels-like temperature adds and why it differs between services.",
  sections: [
    {
      heading: "A temperature for people, not for thermometers",
      blocks: [
        "A thermometer in the shade shows the temperature of the air. Your body reacts to more than that. Wind carries away the thin layer of warm air around your skin. On a humid day sweat evaporates slowly and cools you less.",
        "The feels-like temperature puts these effects into one number. It is an estimate from a formula. No instrument measures it directly.",
      ],
    },
    {
      heading: "How TodayWeather works it out for Korea",
      blocks: [
        "For places in Korea, we start with the air temperature and add two adjustments. The result is rounded to a whole degree.",
        {
          list: [
            "Wind: the wind-chill formula the Korea Meteorological Administration (KMA) uses in winter. It applies when the wind is stronger than 4.8 km/h, and it never raises the temperature.",
            "Humidity: the heat index of the US National Weather Service. It starts to matter at about 27 °C.",
          ],
        },
        {
          table: {
            caption: "Examples calculated with these formulas",
            head: ["Air temperature", "Condition", "Feels like"],
            rows: [
              ["−5 °C", "Wind 1 m/s", "−5 °C"],
              ["−5 °C", "Wind 5 m/s", "−11 °C"],
              ["0 °C", "Wind 5 m/s", "−5 °C"],
              ["31 °C", "Humidity 40%, almost no wind", "31 °C"],
              ["31 °C", "Humidity 70%, almost no wind", "38 °C"],
            ],
          },
        },
      ],
    },
    {
      heading: "Why KMA may show a different number",
      blocks: [
        "Our value is not KMA's official feels-like temperature. In winter KMA calculates it only when the air is at 10 °C or below and the wind is at least 1.3 m/s. From May to September it uses a different formula, based on the wet-bulb temperature. A gap of a few degrees between two services is therefore normal, above all in summer.",
        "When you follow official heat or cold advice, use the value that the authority publishes.",
      ],
    },
    {
      heading: "Places outside Korea",
      blocks: [
        "Outside Korea we show the feels-like value from Visual Crossing. It uses the heat index in hot weather and wind chill in cold weather. In mild weather it is often the same as the air temperature.",
      ],
    },
    {
      heading: "How to use it",
      blocks: [
        {
          list: [
            "Dress for the feels-like temperature when you will be outside for a while.",
            "Think about where you are going. An open bridge or a beach is windier than a sheltered street.",
            "Direct sun is not included. Standing in the sun can feel much hotter than the number.",
            "The number is about people. It doesn't tell you whether a road or a water pipe will freeze.",
          ],
        },
      ],
    },
  ],
  sources: [
    { id: "kmaWindChill", name: "KMA feels-like temperature (in Korean)", use: "The official Korean formulas and the conditions for using them." },
    { id: "nwsHeatIndex", name: "US National Weather Service: heat index equation", use: "The humidity adjustment for places in Korea." },
    { id: "visualCrossingTimeline", name: "Visual Crossing Timeline Weather API", use: "The feels-like value for places outside Korea." },
  ],
} satisfies Guide;
