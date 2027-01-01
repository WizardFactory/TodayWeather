import type { Guide } from "../../types.ts";

export default {
  title: "Regenwahrscheinlichkeit und Regenmenge",
  summary: "70 % sagen, wie wahrscheinlich Regen ist, nicht wie stark er wird. Lesen Sie Wahrscheinlichkeit, Menge und Zeitraum zusammen.",
  sections: [
    {
      heading: "Wahrscheinlichkeit: Regnet es überhaupt?",
      blocks: [
        "Die Prozentzahl gibt an, wie wahrscheinlich im angezeigten Zeitraum messbarer Regen oder Schnee fällt. Bei 30 % bleibt es eher trocken, überraschend wäre Regen aber nicht. Bei 80 % nehmen Sie den Schirm mit.",
        "Über Stärke und Dauer sagt die Zahl nichts. 80 % können zehn Minuten Nieselregen bedeuten, 30 % ein Gewitter, das Sie trifft oder an Ihnen vorbeizieht.",
      ],
    },
    {
      heading: "Menge: Wie viel fällt?",
      blocks: [
        "Die Menge steht in Millimetern oder Zoll. Ein Millimeter entspricht einem Liter Wasser pro Quadratmeter. Verteilt er sich auf drei Stunden, wird die Straße kaum nass. Zwanzig Millimeter in einer Stunde sind ein Wolkenbruch.",
        "Der koreanische Wetterdienst (KMA) gibt manche Stundenmengen als Bereich an, etwa „unter 1 mm“. Unter „Regen- und Schneevorhersage“ kann auch die Web-App für eine solche Stunde einen Bereich zeigen, zum Beispiel „bis 1 mm“ oder „30~50 mm“. Steht „ca.“ vor einer Menge, ist sie ein ungefährer Wert. Fehlt „ca.“, ist die Menge nicht unbedingt exakt. Steht in einem Diagrammfeld der Web-App oder der mobilen Apps eine Menge, ist es nur eine einzelne Zahl ohne diese Zusätze.",
      ],
    },
    {
      heading: "Immer auf den Zeitraum achten",
      blocks: [
        {
          list: [
            "An der Beschriftung sehen Sie, ob eine Zahl für eine oder für drei Stunden gilt.",
            "Eine Drei-Stunden-Spalte summiert in der Regel die Mengen der einzelnen Stunden. Vergleichen Sie sie nicht direkt mit einem Stundenwert.",
          ],
        },
      ],
    },
    {
      heading: "Was der Wert für einen ganzen Tag bedeutet",
      blocks: [
        "Wie der Tageswert entsteht, hängt vom Ort ab und davon, wie weit Sie vorausschauen.",
        {
          list: [
            "Südkorea, Wahrscheinlichkeit: der höchste Wert aller Drei-Stunden-Abschnitte des Tages, soweit die Kurzfristvorhersage reicht. Für heute zählen auch Abschnitte mit, die schon vorbei sind.",
            "Südkorea, Menge für heute, morgen und übermorgen: die Summe der Abschnitte, für die Daten vorliegen. Fehlt ein Abschnitt, kann mehr fallen, als die Zahl angibt.",
            "Südkorea, heute, wenn es schon geregnet hat: Die mobilen Apps zeigen die bisher gemessene Menge. Die Web-App zeigt die vorhergesagte Summe für den ganzen Tag.",
            "Südkorea, spätere Tage: Die Apps zeigen keine Tagesmenge, auch wenn eine Wahrscheinlichkeit angegeben ist. Noch weiter im Voraus fehlt beides. Das heißt nicht, dass es trocken bleibt.",
            "Außerhalb Südkoreas: Wahrscheinlichkeit und Menge sind die Werte, die Visual Crossing selbst für den ganzen Tag angibt. Die Wahrscheinlichkeit kann höher sein als in jedem einzelnen Abschnitt, und die Menge kann von der Summe der Abschnitte abweichen.",
          ],
        },
        "Manchmal gibt die koreanische Vorhersage Mengen für jeweils sechs Stunden an. Diese Zeiträume überschneiden sich, beim Addieren würde derselbe Regen also doppelt gezählt. Die Apps zeigen dann für diesen Tag keine vorhergesagte Menge. Die Wahrscheinlichkeit bleibt sichtbar.",
        "Beispiel für einen Tag in Südkorea: Die Abschnitte haben Wahrscheinlichkeiten von 10 %, 20 %, 60 % und 30 %. Für den Tag werden dann 60 % angezeigt. Das ist nicht die Wahrscheinlichkeit, dass es den ganzen Tag regnet. Wenn Sie nur kurz hinausmüssen, sind die Abschnitte mit 10 % und 20 % die bessere Wahl.",
      ],
    },
    {
      heading: "Vergangenes ist gemessen, Künftiges vorhergesagt",
      blocks: [
        "Für vergangene Stunden sehen Sie die gemessene Menge. Für die kommenden Stunden ist es eine Vorhersage, die sich mit jeder Aktualisierung ändern kann. Ein Schauer ist klein: Er kann ein Viertel durchnässen und die nächste Messstation verfehlen. Deshalb passt die gemessene Menge manchmal nicht zu dem, was Sie vor dem Fenster gesehen haben.",
      ],
    },
    {
      heading: "Bevor Sie losgehen",
      blocks: [
        "Sehen Sie sich zuerst die Stunden an, in denen Sie wirklich draußen sind, dann die Wahrscheinlichkeit und dann die Menge. Prüfen Sie die Vorhersage kurz vor dem Losgehen noch einmal, denn für die nächsten Stunden wird sie am häufigsten aktualisiert.",
      ],
    },
  ],
  sources: [
    { id: "kmaForecastData", name: "KMA: Kurzfristvorhersage (Koreanisch)", use: "Gemessene und vorhergesagte Mengen sowie Wahrscheinlichkeiten für Orte in Südkorea." },
    { id: "visualCrossingTimeline", name: "Visual Crossing Timeline Weather API (Englisch)", use: "Die Definition der Wahrscheinlichkeit und die Werte für Orte außerhalb Südkoreas." },
  ],
} satisfies Guide;
