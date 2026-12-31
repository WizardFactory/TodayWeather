import web from "../../../../../web/src/i18n/de.ts";
import { airGradeTable } from "../../tables.ts";
import type { Guide } from "../../types.ts";

export default {
  title: "Feinstaub: PM10 und PM2,5",
  summary: "Was PM10 und PM2,5 bedeuten, mit welchen Bereichen die Apps die Luft einstufen und warum dieselbe Luft zwei verschiedene Stufen bekommen kann.",
  sections: [
    {
      heading: "Zwei Größen von Partikeln",
      blocks: [
        "PM10 steht für Partikel bis 10 Mikrometer Durchmesser, PM2,5 für Partikel bis 2,5 Mikrometer. PM2,5 ist der feinere Teil von PM10. Beide werden in Mikrogramm pro Kubikmeter Luft (µg/m³) angegeben.",
        "Für beide gelten eigene Bereiche, für die kleineren Partikel sind sie strenger. Achten Sie immer darauf, zu welchem Wert eine Zahl gehört: 40 µg/m³ sind bei PM10 wenig, bei PM2,5 dagegen erhöht.",
      ],
    },
    {
      heading: "Die Bereiche beim „US-EPA-Standard“",
      blocks: [
        "Ist auf Ihrem Gerät eine andere Region als Südkorea eingestellt, beginnen die Apps mit dem „US-EPA-Standard“. Diese Bereiche verwenden sie, angegeben in µg/m³.",
        airGradeTable("de", "airnow", "pm10", web, "PM10 beim US-EPA-Standard", ["Stufe", "µg/m³"]),
        airGradeTable("de", "airnow", "pm25", web, "PM2,5 beim US-EPA-Standard (ältere US-Skala)", ["Stufe", "µg/m³"]),
        "Die Bereiche für PM2,5 sind eine ältere US-Skala und entsprechen nicht dem aktuellen US-Luftqualitätsindex. Die US-Umweltbehörde EPA hat 2024 mehrere Grenzen für PM2,5 geändert. „Gut“ endet dort zum Beispiel jetzt bei 9,0 µg/m³. Eine US-Website mit den neuen Grenzen kann deshalb für denselben Messwert eine schlechtere Stufe zeigen als die Apps.",
      ],
    },
    {
      heading: "Südkorea hat vier Stufen",
      blocks: [
        "Ist auf dem Gerät Südkorea eingestellt, beginnen die Apps mit den koreanischen Bereichen. Es gibt vier Stufen mit anderen Grenzen. Wenn Sie den Standard wechseln, kann sich also die Stufe ändern, obwohl der Messwert gleich bleibt. Sie können den Standard in den Einstellungen selbst wählen. Die koreanischen Bereiche stehen in der koreanischen Fassung dieses Ratgebers.",
      ],
    },
    {
      heading: "Ein Messwert ist kein Tagesmittel",
      blocks: [
        "Die EPA legt ihre Bereiche für den Mittelwert über 24 Stunden fest. Die Apps wenden sie auf den neuesten Messwert an, und der kann sich innerhalb einer Stunde stark ändern. Verstehen Sie die Stufe als schnelle Orientierung für die Luft in diesem Moment, nicht als amtliche Tagesstufe.",
        "Echtzeitwerte können auch nachträglich korrigiert werden. Achten Sie auf die Messzeit und vergleichen Sie mehrere Stunden, bevor Sie davon ausgehen, dass sich die Luft wirklich verändert hat.",
      ],
    },
    {
      heading: "Luftqualität auf dieser Website",
      blocks: [
        "Auf dieser Website werden keine Luftqualitätswerte angezeigt. Die Tabellen oben erklären nur die Stufen in den Apps. Dort steht die Quelle eines Messwerts bei der Karte zur Luftqualität.",
      ],
    },
  ],
  sources: [
    { id: "airKoreaForecast", name: "Feinstaubvorhersage von AirKorea (Koreanisch)", use: "Die koreanischen Bereiche, die für das Tagesmittel gelten." },
    { id: "epaAirChange", name: "EPA-Merkblatt zu den Änderungen am Luftqualitätsindex 2024 (Englisch, PDF)", use: "Die früheren und die aktuellen Grenzen für PM2,5 im Vergleich." },
    { id: "epaAirBreakpoints", name: "EPA: Grenzwerte des Luftqualitätsindex (Englisch)", use: "Die Bereiche für PM10 über 24 Stunden." },
  ],
} satisfies Guide;
