import type { Guide } from "../../types.ts";

export default {
  title: "Widgets für den Startbildschirm",
  summary: "So legen Sie TodayWeather auf den Startbildschirm Ihres iPhone oder Android-Geräts, wählen ein Design und verstehen, warum ein Widget manchmal erst später aktualisiert wird.",
  sections: [
    {
      heading: "Widget auf dem iPhone hinzufügen",
      blocks: [
        "Sie benötigen iOS 17 oder neuer.",
        {
          steps: [
            "Halten Sie eine leere Stelle des Home-Bildschirms gedrückt.",
            "Tippen Sie auf „Bearbeiten“ und dann auf „Widget hinzufügen“.",
            "Suchen Sie nach „TodayWeather“.",
            "Wählen Sie Design und Größe und tippen Sie auf „Widget hinzufügen“.",
          ],
        },
        "Es gibt drei Designs, jeweils klein und mittelgroß: „Classic Color“ (klassisch), „Morning Sky“ (Morgenhimmel) und „Temperature Curve“ (Temperaturkurve). Auf einem deutsch eingestellten iPhone erscheinen die Namen dieser Widgets auf Englisch. Um den Ort zu ändern, halten Sie das Widget gedrückt, tippen auf „Widget bearbeiten“ und wählen unter „City“ einen Ort. Schalten Sie im mittelgroßen Widget „Temperature Curve“ die stündliche Vorhersage („Hourly forecast“) ein, zeigt die durchgezogene bernsteinfarbene Linie die Vorhersage und die gestrichelte fliederfarbene Linie den Vortag.",
      ],
    },
    {
      heading: "Widget unter Android hinzufügen",
      blocks: [
        {
          steps: [
            "Halten Sie eine leere Stelle des Startbildschirms gedrückt.",
            "Tippen Sie auf „Widgets“ und suchen Sie TodayWeather.",
            "Halten Sie ein Widget gedrückt und ziehen Sie es an die gewünschte Stelle.",
            "Wählen Sie Ort und Design.",
          ],
        },
        "Zur Auswahl stehen „Aktuelles Wetter“, „Vorhersage“, „Uhr und Wetter“ und „Luftqualität“. Die Designs heißen „Klassisch Schwarz“, „Morgenpapier“ und „Blaue Stunde“. Die Menüs können je nach Hersteller etwas anders heißen.",
        "Schalten Sie „Mit gestern vergleichen“ ein, um den Unterschied zu gestern um dieselbe Uhrzeit zu sehen. Im Vorhersage-Widget nimmt „Gestern einbeziehen“ den gestrigen Tag in die Liste auf.",
      ],
    },
    {
      heading: "Wann wird das Widget aktualisiert?",
      blocks: [
        "Ein Widget ruft für jeden Ort höchstens einmal pro Stunde neues Wetter ab. Unter Android können Sie „Automatisch · stündlich“ oder „Manuell · per Tastendruck“ wählen. Den genauen Zeitpunkt bestimmt das Telefon. Es kann die Abfrage verschieben, zum Beispiel um Akku zu sparen.",
        "Wenn Sie die App fünf Tage lang nicht öffnen, pausieren ihre Widgets und bitten Sie, sie zu öffnen. Öffnen Sie TodayWeather einmal, dann geht es weiter.",
      ],
    },
    {
      heading: "Wenn ein Widget veraltet wirkt",
      blocks: [
        {
          list: [
            "Sehen Sie auf die Uhrzeit im Widget, falls dort eine steht.",
            "Tippen Sie auf das Widget. Die App öffnet den Ort mit dem neuesten Wetter.",
            "Prüfen Sie, ob das Telefon online ist und ob der Energiesparmodus die App bremst.",
            "Hilft das nicht, entfernen Sie das Widget und fügen Sie es neu hinzu.",
          ],
        },
        "Verlassen Sie sich bei Unwetter nicht auf ein Widget. Es kann eine Stunde oder mehr zurückliegen. Sehen Sie bei den amtlichen Warnungen nach.",
      ],
    },
  ],
  sources: [
    { id: "appleWidgets", name: "Apple Support: Widgets auf dem iPhone hinzufügen (Englisch)", use: "Die Schritte auf dem iPhone." },
    { id: "androidWidgets", name: "Google-Hilfe: Widgets unter Android hinzufügen", use: "Die Schritte unter Android." },
  ],
} satisfies Guide;
