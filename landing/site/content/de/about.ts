import type { About } from "../types.ts";

export default {
  title: "Über TodayWeather",
  description: "Wer TodayWeather betreibt, wie Sie uns erreichen und woher unsere Wetterdaten stammen.",
  introduction: [
    "TodayWeather zeigt das aktuelle Wetter und die Vorhersage zusammen mit den Temperaturen von gestern. So sehen Sie auf einen Blick, ob es heute wärmer oder kälter ist. Sie können TodayWeather auf dem iPhone, auf Android-Geräten und im Browser nutzen.",
  ],
  operatorHeading: "Betreiber und Kontakt",
  operatorLabel: "Betreiber",
  emailLabel: "E-Mail",
  operatorText: [
    "Wenn Ihnen ein Wert, ein Ortsname oder eine Übersetzung falsch vorkommt, schreiben Sie uns eine E-Mail. Ort, Uhrzeit und ein Screenshot helfen uns, die Ursache zu finden.",
  ],
  sections: [
    {
      heading: "Kein amtlicher Dienst",
      blocks: [
        "TodayWeather ist kein staatlicher Dienst. Ein Unternehmen betreibt die App und nutzt dafür Daten von Behörden, öffentlichen Einrichtungen und kommerziellen Anbietern.",
        "Wenn es um Ihre Sicherheit geht, richten Sie sich nach den amtlichen Meldungen an Ihrem Aufenthaltsort.",
      ],
    },
    {
      heading: "Wetterwarnungen",
      blocks: [
        "Für Orte in Südkorea zeigt TodayWeather die Warnungen des koreanischen Wetterdienstes KMA. Die Seiten zu Städten außerhalb Südkoreas enthalten keine amtlichen Wetterwarnungen. Informieren Sie sich beim Wetterdienst des jeweiligen Landes.",
      ],
    },
    {
      heading: "Luftqualität",
      blocks: [
        "Auf dieser Website werden keine Luftqualitätswerte angezeigt. Luftqualitätswerte erscheinen hier nur, wenn die Quelle sie geliefert hat und sie auf dieser Website gezeigt werden dürfen.",
        "In den mobilen Apps und in der Web-App finden Sie solche Werte. Die Quelle steht dort auf der Karte zur Luftqualität.",
      ],
    },
  ],
  creditsHeading: "Datenquellen",
  creditsText: [
    "Die mobilen Apps und die Web-App nutzen Daten dieser Einrichtungen und Anbieter.",
  ],
  credits: [
    { id: "kma", name: "Koreanischer Wetterdienst KMA (Koreanisch)", use: "Wetter, Vorhersagen und Warnungen für Orte in Südkorea." },
    { id: "airKorea", name: "AirKorea (Koreanisch)", use: "Messwerte zur Luftqualität in Südkorea." },
    { id: "kasiSunData", name: "Korea Astronomy and Space Science Institute (Koreanisch)", use: "Sonnenauf- und -untergang für Orte in Südkorea." },
    { id: "visualCrossing", name: "Visual Crossing (Englisch)", use: "Wetter für Orte außerhalb Südkoreas." },
    { id: "googleAirQuality", name: "Google Air Quality API (Englisch)", use: "Luftqualität außerhalb Südkoreas oder wenn AirKorea keinen Wert liefert. Der verwendete Anbieter steht auf der Karte." },
    { id: "openWeatherAir", name: "OpenWeather Air Pollution API (Englisch)", use: "Luftqualität außerhalb Südkoreas oder wenn AirKorea keinen Wert liefert. Der verwendete Anbieter steht auf der Karte." },
  ],
  creditsNote: "Wir nennen diese Namen als Quellenangabe. Das bedeutet nicht, dass die Einrichtungen und Anbieter TodayWeather empfehlen oder unsere Partner sind. Die Rechte an den Daten liegen beim jeweiligen Anbieter.",
} satisfies About;
