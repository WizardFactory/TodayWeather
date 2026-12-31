import type { Guide } from "../../types.ts";

export default {
  title: "D'où viennent les données",
  summary: "Quels organismes fournissent la météo de TodayWeather, à quel rythme nous cherchons de nouvelles données et pourquoi deux applications peuvent se contredire.",
  sections: [
    {
      heading: "Les lieux de Corée du Sud",
      blocks: [
        "La météo de la Corée du Sud vient de l'agence météorologique coréenne (KMA). Elle publie ses prévisions à court terme sur une grille de carrés d'environ 5 km de côté. Deux lieux situés dans le même carré ont donc les mêmes prévisions.",
        {
          table: {
            caption: "À quel rythme notre service cherche de nouvelles données coréennes",
            head: ["Données", "Vérification"],
            rows: [
              ["Temps actuel", "Toutes les 10 minutes"],
              ["6 prochaines heures", "4 fois par heure"],
              ["Prochains jours", "Toutes les heures"],
              ["Jusqu'à 11 jours à l'avance", "Toutes les heures"],
              ["Alertes météo", "Environ toutes les 3 minutes"],
              ["Qualité de l'air aux stations de mesure", "Toutes les 10 minutes"],
              ["Indice UV", "Toutes les heures"],
              ["Lever et coucher du soleil", "Toutes les heures"],
            ],
          },
        },
        "C'est le rythme de nos vérifications, pas celui auquel les valeurs changent. La KMA publie par exemple l'indice UV toutes les trois heures : la plupart des vérifications horaires n'apportent donc rien de nouveau.",
      ],
    },
    {
      heading: "Les lieux hors de Corée du Sud",
      blocks: [
        "La météo des autres pays vient de Visual Crossing. Nous la demandons quand quelqu'un ouvre un lieu et nous réutilisons la réponse pendant 15 minutes au maximum. Si Visual Crossing est injoignable, nous pouvons afficher une réponse antérieure, vieille de 6 heures au plus. L'heure affichée à l'écran vous indique l'âge des données.",
      ],
    },
    {
      heading: "La qualité de l'air dans les applications",
      blocks: [
        "Pour la Corée du Sud, les applications affichent les mesures d'AirKorea, géré par la Korea Environment Corporation. Pour les autres lieux, et quand AirKorea n'a pas de mesure, un autre fournisseur est utilisé. Son nom figure avec la carte de la qualité de l'air. Ce sont des mesures en temps réel non validées, qui peuvent contenir des erreurs.",
        "Ce site web n'affiche aucune mesure de la qualité de l'air.",
      ],
    },
    {
      heading: "Trois heures faciles à confondre",
      blocks: [
        {
          list: [
            "Heure de mesure : le moment où le temps a été mesuré.",
            "Heure de publication : le moment où une prévision ou une alerte a été diffusée.",
            "Heure d'actualisation : le moment où votre écran a demandé des données pour la dernière fois. Un écran tout juste actualisé peut montrer une mesure vieille d'une demi-heure.",
          ],
        },
      ],
    },
    {
      heading: "Pourquoi une autre application affiche autre chose",
      blocks: [
        "L'autre application utilise peut-être un autre modèle météo, une autre station, une autre heure ou un autre arrondi. Plus l'échéance est lointaine, plus les prévisions diffèrent. Si une décision en dépend, comparez d'abord les heures, puis consultez le service officiel du pays où vous vous trouvez.",
        "Une valeur manquante est affichée sous la forme « — ». Nous ne la remplaçons pas par zéro, car zéro est une vraie mesure.",
      ],
    },
  ],
  sources: [
    { id: "kmaForecastData", name: "KMA : prévisions à court terme (en coréen)", use: "Temps actuel et prévisions des prochains jours." },
    { id: "kmaMidTermData", name: "KMA : prévisions à moyen terme (en coréen)", use: "Prévisions jusqu'à 11 jours à l'avance." },
    { id: "kmaWarningData", name: "KMA : service de données des alertes météo (en coréen)", use: "Avis, alertes et bulletins d'information." },
    { id: "kmaLifeIndexData", name: "KMA : service des indices météo du quotidien (en coréen)", use: "Indice UV." },
    { id: "airKoreaData", name: "AirKorea : service de données sur la qualité de l'air (en coréen)", use: "Mesures des stations affichées dans les applications." },
    { id: "kasiSunData", name: "Korea Astronomy and Space Science Institute : lever et coucher du soleil (en coréen)", use: "Lever et coucher du soleil pour les lieux de Corée du Sud." },
    { id: "visualCrossingTimeline", name: "Visual Crossing Timeline Weather API (en anglais)", use: "Météo hors de Corée du Sud." },
  ],
} satisfies Guide;
