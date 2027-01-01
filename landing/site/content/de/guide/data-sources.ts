import type { Guide } from "../../types.ts";

export default {
  title: "Woher die Daten kommen",
  summary: "Wer die Wetterdaten für TodayWeather liefert, wie oft wir nach neuen Daten suchen und warum zwei Apps Unterschiedliches zeigen können.",
  sections: [
    {
      heading: "Orte in Südkorea",
      blocks: [
        "Das Wetter für Südkorea stammt vom koreanischen Wetterdienst (KMA). Er veröffentlicht die Kurzfristvorhersage für ein Raster aus rund 5 km breiten Feldern. Zwei Orte im selben Feld haben also dieselbe Vorhersage.",
        {
          table: {
            caption: "So oft sucht unser Dienst nach neuen Daten aus Südkorea",
            head: ["Daten", "Abfrage"],
            rows: [
              ["Aktuelles Wetter", "Alle 10 Minuten"],
              ["Nächste 6 Stunden", "4-mal pro Stunde"],
              ["Nächste Tage", "Jede Stunde"],
              ["Bis zu 11 Tage im Voraus", "Jede Stunde"],
              ["Wetterwarnungen", "Etwa alle 3 Minuten"],
              ["Luftqualität an den Messstationen", "Alle 10 Minuten"],
              ["UV-Index", "Jede Stunde"],
              ["Sonnenauf- und -untergang", "Jede Stunde"],
            ],
          },
        },
        "So oft sehen wir nach. Die Werte ändern sich nicht unbedingt so häufig. Den UV-Index gibt die KMA zum Beispiel alle drei Stunden heraus. Die meisten stündlichen Abfragen bringen deshalb nichts Neues.",
      ],
    },
    {
      heading: "Orte außerhalb Südkoreas",
      blocks: [
        "Das Wetter für andere Länder stammt von Visual Crossing. Wir fragen es ab, wenn jemand einen Ort öffnet, und verwenden die Antwort bis zu 15 Minuten lang weiter. Ist Visual Crossing nicht erreichbar, zeigen wir unter Umständen eine frühere Antwort, die bis zu 6 Stunden alt ist. An der Uhrzeit auf dem Bildschirm sehen Sie, wie alt die Daten sind.",
      ],
    },
    {
      heading: "Luftqualität in den Apps",
      blocks: [
        "Für Südkorea zeigen die Apps Messwerte von AirKorea, betrieben von der Korea Environment Corporation. Für andere Orte und wenn AirKorea keinen Messwert hat, nutzen wir einen anderen Anbieter. Sein Name steht bei der Karte zur Luftqualität. Es handelt sich um ungeprüfte Echtzeitwerte, die Fehler enthalten können.",
        "Auf dieser Website werden keine Luftqualitätswerte angezeigt.",
      ],
    },
    {
      heading: "Drei Uhrzeiten, die man leicht verwechselt",
      blocks: [
        {
          list: [
            "Messzeit: wann das Wetter gemessen wurde.",
            "Ausgabezeit: wann eine Vorhersage oder Warnung veröffentlicht wurde.",
            "Aktualisierungszeit: wann Ihr Bildschirm zuletzt Daten abgefragt hat. Auch eine frisch aktualisierte Seite kann einen Messwert von vor einer halben Stunde zeigen.",
          ],
        },
      ],
    },
    {
      heading: "Warum eine andere App etwas anderes zeigt",
      blocks: [
        "Die andere App nutzt vielleicht ein anderes Wettermodell, eine andere Messstation oder eine andere Uhrzeit, oder sie rundet anders. Je weiter die Vorhersage reicht, desto größer sind die Unterschiede. Wenn eine Entscheidung davon abhängt, vergleichen Sie zuerst die Uhrzeiten und sehen Sie dann beim amtlichen Wetterdienst des Landes nach, in dem Sie sind.",
        "Fehlt ein Wert, steht dort „—“. Wir ersetzen ihn nicht durch null, denn null ist ein echter Messwert.",
      ],
    },
  ],
  sources: [
    { id: "kmaForecastData", name: "KMA: Kurzfristvorhersage (Koreanisch)", use: "Aktuelles Wetter und Vorhersagen für die nächsten Tage." },
    { id: "kmaMidTermData", name: "KMA: Mittelfristvorhersage (Koreanisch)", use: "Vorhersagen für bis zu 11 Tage im Voraus." },
    { id: "kmaWarningData", name: "KMA: Datendienst für Wetterwarnungen (Koreanisch)", use: "Beide Warnstufen und weitere Meldungen." },
    { id: "kmaLifeIndexData", name: "KMA: Dienst für Wetterindizes im Alltag (Koreanisch)", use: "UV-Index." },
    { id: "airKoreaData", name: "AirKorea: Datendienst zur Luftqualität (Koreanisch)", use: "Messwerte der Stationen, die in den Apps erscheinen." },
    { id: "kasiSunData", name: "Korea Astronomy and Space Science Institute: Sonnenauf- und -untergang (Koreanisch)", use: "Sonnenauf- und -untergang für Orte in Südkorea." },
    { id: "visualCrossingTimeline", name: "Visual Crossing Timeline Weather API (Englisch)", use: "Wetter für Orte außerhalb Südkoreas." },
  ],
} satisfies Guide;
