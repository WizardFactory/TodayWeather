import type { Guide } from "../../types.ts";

export default {
  title: "Chance and amount of rain",
  summary: "A 70% chance says how likely rain is, not how heavy it will be. Read the chance, the amount and the period together.",
  sections: [
    {
      heading: "Chance: will it rain at all?",
      blocks: [
        "The percentage is the chance of measurable rain or snow in the period shown. At 30%, rain is less likely than not, but it would be no surprise. At 80%, take the umbrella.",
        "The percentage says nothing about strength or length. An 80% chance can mean ten minutes of drizzle, and a 30% chance can be a storm that may or may not pass over you.",
      ],
    },
    {
      heading: "Amount: how much?",
      blocks: [
        "The amount is given in millimeters or inches. One millimeter is one liter of water on every square meter of ground. A millimeter spread over three hours hardly wets the street. Twenty millimeters in one hour is a downpour.",
        "KMA, the Korean weather service, gives some hourly amounts as a range, such as “less than 1 mm”. We then show one representative value and put “about” in front of it.",
      ],
    },
    {
      heading: "Always check the period",
      blocks: [
        {
          list: [
            "The label tells you whether a number covers one hour or three.",
            "In a three-hour column, the amounts of the hours are added together. Don't compare it directly with a one-hour value.",
            "The amount for a day is the total of the hours that have data. If hours are missing, more may have fallen than the number says.",
            "The chance for a day is the highest chance of any period in that day. It is not the chance that it will rain all day.",
          ],
        },
        "Example: the periods of a day have chances of 10%, 20%, 60% and 30%. The day shows 60%. If you only need two dry hours, the periods with 10% and 20% are the better choice.",
      ],
    },
    {
      heading: "Past and future are different kinds of numbers",
      blocks: [
        "For hours that have passed, the amount is what was observed. For the hours ahead, it is a forecast that can change with every update. A shower is small, so it can soak one neighborhood and miss the weather station next door. That is why the observed amount may not match what you saw from your window.",
      ],
    },
    {
      heading: "Before you go out",
      blocks: [
        "Look at the hours you will actually be outside, then at the chance, then at the amount. Check again shortly before you leave, because the forecast for the next few hours is updated most often.",
      ],
    },
  ],
  sources: [
    { id: "kmaForecastData", name: "KMA short-term forecast service (in Korean)", use: "Observed and forecast amounts and chances for places in Korea." },
    { id: "visualCrossingTimeline", name: "Visual Crossing Timeline Weather API", use: "The definition of the chance, and the values for places outside Korea." },
  ],
} satisfies Guide;
