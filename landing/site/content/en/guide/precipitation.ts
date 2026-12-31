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
        "KMA, the Korean weather service, gives some hourly amounts as a range, such as “less than 1 mm”. Under “Rain and snow forecast”, the web app can show such an hour as a range too, for example “1 mm or less” or “30~50 mm”. “About” in front of an amount means that it is approximate. An amount without “about” is not necessarily exact. When a chart cell in the web app or the mobile apps shows an amount, it is a single number without these words.",
      ],
    },
    {
      heading: "Always check the period",
      blocks: [
        {
          list: [
            "The label tells you whether a number covers one hour or three.",
            "A three-hour column usually adds up the amounts of its hours. Don't compare it directly with a one-hour value.",
          ],
        },
      ],
    },
    {
      heading: "What a whole day's number means",
      blocks: [
        "How the number for a day is made depends on the place and on how far ahead you look.",
        {
          list: [
            "Korea, chance: the highest chance of any three-hour period in that day, as far ahead as the short-term forecast goes. Today's chance also counts periods that have already passed.",
            "Korea, amount for today, tomorrow and the day after: the total of the periods that have data. If a period is missing, more may fall than the number says.",
            "Korea, today, once it has rained: the mobile apps show the amount observed so far. The web app shows the forecast total for the whole day.",
            "Korea, later days: the apps show no daily amount, even when they show a chance. Further ahead they show neither. This does not mean that it will stay dry.",
            "Outside Korea: the chance and the amount are Visual Crossing's own values for the whole day. The chance can be higher than in any single period, and the amount can differ from the periods added together.",
          ],
        },
        "Sometimes the Korean forecast gives amounts for six hours at a time. These periods overlap, so adding them would count the same rain twice. The apps then show no forecast amount for that day.",
        "Example for a day in Korea: the periods have chances of 10%, 20%, 60% and 30%, so the day shows 60%. That is not the chance that it will rain all day. If you only need to be out for a short time, the periods with 10% and 20% are the better choice.",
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
