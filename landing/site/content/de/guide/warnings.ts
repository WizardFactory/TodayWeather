import type { Guide } from "../../types.ts";

export default {
  title: "Wetterwarnungen in Südkorea",
  summary: "Welche zwei Warnstufen es in Südkorea gibt, was die Seite „Warnungen“ zeigt und warum eine leere Liste nicht heißt, dass Sie sicher sind.",
  sections: [
    {
      heading: "Die zwei Warnstufen",
      blocks: [
        "Der koreanische Wetterdienst (KMA) meldet gefährliches Wetter in Stufen. Die untere Stufe (주의보, juuibo) bedeutet, dass Schäden möglich sind. Die obere Stufe (경보, gyeongbo) ist die ernstere. Für jede Wetterart gibt es eigene Kriterien, etwa die Regenmenge in wenigen Stunden oder die Windgeschwindigkeit.",
        "Gewarnt wird unter anderem vor Starkregen, starkem Schneefall, Taifunen, starkem Wind, hohen Wellen, Sturmfluten, Hitze, Kälte und trockener Luft. Jede Warnung gilt für bestimmte Bezirke oder Seegebiete. Deshalb kann sie für einen Teil einer Stadt gelten und für den anderen nicht.",
      ],
    },
    {
      heading: "So lesen Sie die Seite „Warnungen“",
      blocks: [
        {
          list: [
            "Sehen Sie zuerst auf die Ausgabezeit. Eine Meldung beschreibt die Lage zu diesem Zeitpunkt.",
            "Tippen Sie auf ein Gebiet, um die Meldungen zu sehen, die dort gelten.",
            "Die Liste enthält auch Vorabmeldungen und Wetterinformationen. Sie sagen, was kommen kann, und sind noch keine Warnungen.",
            "Meldungen, die älter als 24 Stunden sind, sind gekennzeichnet, denn die Lage kann sich seitdem geändert haben.",
          ],
        },
      ],
    },
    {
      heading: "Eine leere Liste ist keine Entwarnung",
      blocks: [
        "Unser Dienst sucht etwa alle drei Minuten nach neuen Meldungen. Es kann also etwas dauern, bis eine neue Warnung erscheint, und bei Netzproblemen noch länger. Wenn wir den neuesten Stand nicht bestätigen können, zeigt die App „Aktueller Status nicht bestätigt“.",
        "Gefährlich kann es auch werden, bevor eine Warnung herausgegeben wird. Wenn Wasser steigt oder Sie Donner hören, richten Sie sich nach dem, was Sie sehen und hören. Folgen Sie bei Unwetter der KMA, den örtlichen Behörden und den Notfallmeldungen auf Ihrem Telefon.",
      ],
    },
    {
      heading: "Benachrichtigungen",
      blocks: [
        "Die mobilen Apps können Sie vor Unwetter an Ihren gespeicherten Orten benachrichtigen. Die Web-App kann noch keine Benachrichtigungen senden. Benachrichtigungen hängen von den Einstellungen und der Verbindung Ihres Telefons ab. Verlassen Sie sich nicht allein darauf.",
      ],
    },
    {
      heading: "Außerhalb Südkoreas",
      blocks: [
        "Die Seite „Warnungen“ gilt nur für Südkorea. In jedem anderen Land informieren Sie sich beim dortigen Wetterdienst, in Deutschland zum Beispiel beim Deutschen Wetterdienst (DWD). Sieht die Vorhersage in TodayWeather ruhig aus, heißt das nicht, dass es dort keine Warnungen gibt.",
      ],
    },
  ],
  sources: [
    { id: "kmaWarnings", name: "KMA: geltende Warnungen (Koreanisch)", use: "Der amtliche aktuelle Stand." },
    { id: "kmaWarningCriteria", name: "KMA: Kriterien der Warnstufen (Koreanisch)", use: "Die Grenzwerte für jede Wetterart." },
    { id: "kmaWarningData", name: "KMA: Datendienst für Wetterwarnungen (Koreanisch)", use: "Die Meldungen, die TodayWeather zeigt." },
  ],
} satisfies Guide;
