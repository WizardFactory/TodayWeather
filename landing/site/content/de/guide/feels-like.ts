import type { Guide } from "../../types.ts";

export default {
  title: "Gefühlte Temperatur",
  summary: "Wind lässt kalte Luft kälter wirken, Feuchtigkeit lässt heiße Luft heißer wirken. Was die gefühlte Temperatur aussagt und warum sie sich je nach Dienst unterscheidet.",
  sections: [
    {
      heading: "Eine Temperatur für Menschen, nicht für Thermometer",
      blocks: [
        "Ein Thermometer im Schatten zeigt, wie warm die Luft ist. Ihr Körper reagiert auf mehr als das. Wind trägt die dünne Schicht warmer Luft an der Haut fort. An schwülen Tagen verdunstet Schweiß langsam und kühlt Sie weniger.",
        "Die gefühlte Temperatur fasst diese Einflüsse in einer Zahl zusammen. Sie wird mit einer Formel geschätzt. Kein Gerät misst sie direkt.",
      ],
    },
    {
      heading: "So rechnet TodayWeather für Südkorea",
      blocks: [
        "Für Orte in Südkorea gehen wir von der Lufttemperatur aus und berücksichtigen zwei Einflüsse. Das Ergebnis runden wir auf ganze Grad.",
        {
          list: [
            "Wind: die Windchill-Formel, die der koreanische Wetterdienst (KMA) im Winter verwendet. Sie gilt, wenn der Wind stärker als 4,8 km/h ist, und erhöht die Temperatur nie.",
            "Feuchtigkeit: der Hitzeindex des US-Wetterdienstes (National Weather Service). Er macht sich ab etwa 27 °C bemerkbar.",
          ],
        },
        {
          table: {
            caption: "Mit diesen Formeln berechnete Beispiele",
            head: ["Lufttemperatur", "Bedingung", "Gefühlt"],
            rows: [
              ["−5 °C", "Wind 1 m/s", "−5 °C"],
              ["−5 °C", "Wind 5 m/s", "−11 °C"],
              ["0 °C", "Wind 5 m/s", "−5 °C"],
              ["31 °C", "Luftfeuchte 40 %, fast windstill", "31 °C"],
              ["31 °C", "Luftfeuchte 70 %, fast windstill", "38 °C"],
            ],
          },
        },
      ],
    },
    {
      heading: "Warum die KMA einen anderen Wert zeigen kann",
      blocks: [
        "Unser Wert ist nicht die amtliche gefühlte Temperatur der KMA. Im Winter berechnet die KMA sie nur, wenn es höchstens 10 °C hat und der Wind mindestens 1,3 m/s erreicht. Von Mai bis September verwendet sie eine andere Formel, die auf der Feuchtkugeltemperatur beruht. Ein paar Grad Unterschied zwischen zwei Diensten sind deshalb normal, vor allem im Sommer.",
        "Wenn Sie sich nach amtlichen Hitze- oder Kältehinweisen richten, nehmen Sie den Wert, den die Behörde veröffentlicht.",
      ],
    },
    {
      heading: "Orte außerhalb Südkoreas",
      blocks: [
        "Außerhalb Südkoreas zeigen wir die gefühlte Temperatur von Visual Crossing. Bei Hitze beruht sie auf dem Hitzeindex, bei Kälte auf dem Windchill. Bei mildem Wetter entspricht sie oft der Lufttemperatur.",
      ],
    },
    {
      heading: "So nutzen Sie den Wert",
      blocks: [
        {
          list: [
            "Kleiden Sie sich nach der gefühlten Temperatur, wenn Sie länger draußen sind.",
            "Denken Sie an Ihr Ziel. Auf einer offenen Brücke oder am Strand ist es windiger als in einer geschützten Straße.",
            "Direkte Sonne ist nicht berücksichtigt. In der Sonne kann es sich viel heißer anfühlen, als die Zahl angibt.",
            "Der Wert gilt für Menschen. Er sagt nicht, ob eine Straße oder eine Wasserleitung gefriert.",
          ],
        },
      ],
    },
  ],
  sources: [
    { id: "kmaWindChill", name: "KMA: gefühlte Temperatur (Koreanisch)", use: "Die amtlichen koreanischen Formeln und ihre Bedingungen." },
    { id: "nwsHeatIndex", name: "US National Weather Service: Formel für den Hitzeindex (Englisch)", use: "Der Einfluss der Feuchtigkeit für Orte in Südkorea." },
    { id: "visualCrossingTimeline", name: "Visual Crossing Timeline Weather API (Englisch)", use: "Die gefühlte Temperatur für Orte außerhalb Südkoreas." },
  ],
} satisfies Guide;
