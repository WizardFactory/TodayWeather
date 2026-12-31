import { uvLevelTable } from "../../tables.ts";
import type { Guide } from "../../types.ts";

export default {
  title: "UV-Index",
  summary: "Der UV-Index zeigt, wie stark die ultraviolette Strahlung der Sonne ist. Auch an einem kühlen oder diesigen Tag kann er hoch sein.",
  sections: [
    {
      heading: "Was die Zahl bedeutet",
      blocks: [
        "Der UV-Index beschreibt, wie stark die ultraviolette Strahlung am Boden ist, die Sonnenbrand verursachen kann. Er beginnt bei 0 und ist nach oben offen. Je höher die Zahl, desto schneller bekommt ungeschützte Haut einen Sonnenbrand.",
        "UV-Strahlung spüren Sie nicht als Wärme. Die Temperatur hilft deshalb kaum weiter: An einem klaren, kühlen Frühlingstag kann der UV-Index höher sein als an einem heißen, bewölkten Tag.",
      ],
    },
    {
      heading: "Die Stufen in Südkorea",
      blocks: [
        "Der koreanische Wetterdienst (KMA) teilt den Index in fünf Stufen ein. TodayWeather verwendet für Orte in Südkorea dieselben Grenzen.",
        uvLevelTable(
          "de",
          { low: "Niedrig", moderate: "Mäßig", high: "Hoch", veryHigh: "Sehr hoch", hazard: "Gefährlich" },
          "Stufen des UV-Index",
          ["Stufe", "UV-Index"],
        ),
        "Die US-Umweltbehörde EPA teilt ihre Empfehlungen in drei Gruppen ein: Bei 1–2 ist kaum Schutz nötig, bei 3–7 sollten Sie sich schützen, ab 8 brauchen Sie besonders guten Schutz.",
      ],
    },
    {
      heading: "Welchen Wert Sie sehen",
      blocks: [
        "Für Orte in Südkorea ist es der höchste Tageswert, den die KMA für das Gebiet vorhersagt. Sie gibt ihn alle drei Stunden heraus. Für andere Orte ist es der höchste Wert des Tages von Visual Crossing.",
        "Beide Werte nennen den Höhepunkt des Tages, nicht die Stärke in dieser Minute. Eine 7 zum Frühstück sagt Ihnen, womit Sie um die Mittagszeit rechnen müssen, wenn die Sonne hoch steht.",
      ],
    },
    {
      heading: "Den Tag planen",
      blocks: [
        {
          list: [
            "Bei 1 oder 2 können Sie sich fast ohne Schutz draußen aufhalten.",
            "Ab 3 sollten Sie vom späten Vormittag bis zum mittleren Nachmittag Schatten suchen. Tragen Sie Hut, Sonnenbrille und Kleidung, die die Haut bedeckt, und verwenden Sie Sonnencreme.",
            "Ab 8 empfiehlt die KMA, zwischen 10 und 15 Uhr nicht nach draußen zu gehen. Verlegen Sie einen langen Lauf oder ein Picknick auf den frühen Morgen oder den späten Nachmittag.",
          ],
        },
        "Diese Stufen sind allgemeine Richtwerte. Wenn Sie leicht Sonnenbrand bekommen, schützen Sie sich auch bei niedrigeren Werten. Hat Ihre Ärztin oder Ihr Arzt Ihnen etwas empfohlen, halten Sie sich daran.",
      ],
    },
  ],
  sources: [
    { id: "kmaUvIndex", name: "KMA: UV-Index (Koreanisch)", use: "Die fünf Stufen und ihre Grenzen." },
    { id: "kmaLifeIndexData", name: "KMA: Dienst für Wetterindizes im Alltag (Koreanisch)", use: "Der Tageswert für Orte in Südkorea." },
    { id: "epaUvIndex", name: "EPA: Skala des UV-Index (Englisch)", use: "Die drei Gruppen von Empfehlungen." },
    { id: "visualCrossingTimeline", name: "Visual Crossing Timeline Weather API (Englisch)", use: "Der Tageswert für Orte außerhalb Südkoreas." },
  ],
} satisfies Guide;
