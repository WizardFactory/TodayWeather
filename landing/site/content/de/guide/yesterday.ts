import type { Guide } from "../../types.ts";

export default {
  title: "Vergleich mit gestern",
  summary: "TodayWeather zeigt, wie viel wärmer oder kälter es ist als gestern zur selben Uhrzeit. So lesen Sie diese Angabe.",
  sections: [
    {
      heading: "Warum der Vergleich mit gestern?",
      blocks: [
        "Eine Vorhersage von 14° sagt für sich genommen wenig. Wie sich das Wetter gestern angefühlt hat und was Sie anhatten, wissen Sie dagegen noch. Ist es 4° kälter als gestern um diese Zeit, reicht die Jacke von gestern vielleicht nicht aus.",
        "Deshalb steht der Vergleich direkt bei der aktuellen Temperatur und nicht auf einer eigenen Seite.",
      ],
    },
    {
      heading: "Was verglichen wird",
      blocks: [
        "Wir nehmen die aktuelle Lufttemperatur und ziehen die Temperatur von vor 24 Stunden ab. Um 15 Uhr vergleichen wir also mit gestern um 15 Uhr und nicht mit dem Höchst- oder Durchschnittswert von gestern.",
        "Ein Beispiel: Jetzt sind es 14,2 °C, gestern zur selben Uhrzeit waren es 17,5 °C. Der Unterschied beträgt 3,3 °C, es ist also 3,3 °C kälter als gestern.",
        {
          list: [
            "In Celsius hat der Unterschied eine Nachkommastelle, in Fahrenheit ist er eine ganze Zahl.",
            "Ergibt der Unterschied gerundet null, sehen Sie „Gleich warm wie gestern“.",
            "Beide Werte sind Lufttemperaturen. Die gefühlte Temperatur fließt nicht ein. An einem windigen Tag kann es sich deshalb kälter anfühlen, als die Angabe vermuten lässt.",
          ],
        },
      ],
    },
    {
      heading: "Gestern im Stundendiagramm",
      blocks: [
        "Das Stundendiagramm beginnt gestern um Mitternacht und hat für je drei Stunden eine Spalte. Die Temperatur von gestern steht unter der von heute zur selben Uhrzeit. So können Sie auch vorausschauen: An der Spalte für heute Abend sehen Sie, ob der Heimweg kälter wird als gestern.",
        "Fehlt für eine Uhrzeit von gestern der Wert, bleibt die Stelle leer. Wir füllen sie nicht mit einer Schätzung.",
      ],
    },
    {
      heading: "Wenn der Vergleich fehlt",
      blocks: [
        "„Kein Vergleich mit gestern“ bedeutet, dass für dieselbe Uhrzeit kein brauchbarer Wert vorliegt. Außerdem müssen die beiden Werte vergleichbar sein. Stammen sie von verschiedenen Messstationen oder aus Quellen, die nicht zusammenpassen, könnte der Unterschied am Wechsel der Quelle liegen und nicht am Wetter. Dann lassen wir den Vergleich weg.",
        "Den Vergleich gibt es für Orte in Südkorea und in anderen Ländern.",
      ],
    },
    {
      heading: "Was der Vergleich nicht verrät",
      blocks: [
        "Verglichen werden nur zwei Zeitpunkte. Auch wenn es morgens 5° wärmer ist als gestern, kann der Nachmittag kälter werden, sobald Regen oder eine Kaltfront kommt. Sehen Sie sich den Rest des Tages an, bevor Sie Schirm oder Mantel zu Hause lassen.",
      ],
    },
  ],
  sources: [
    { id: "kmaForecastData", name: "Kurzfristvorhersage des koreanischen Wetterdienstes KMA (Koreanisch)", use: "Aktuelles Wetter und stündliche Vorhersagen für Orte in Südkorea." },
    { id: "visualCrossingTimeline", name: "Visual Crossing Timeline Weather API (Englisch)", use: "Vergangenes, aktuelles und vorhergesagtes Wetter für Orte außerhalb Südkoreas." },
  ],
} satisfies Guide;
