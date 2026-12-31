import type { About } from "../types.ts";

export default {
  title: "À propos de TodayWeather",
  description: "Qui gère TodayWeather, comment nous écrire et d'où viennent nos données météo.",
  introduction: [
    "TodayWeather affiche le temps actuel et les prévisions à côté des températures d'hier. Vous voyez d'un coup d'œil s'il fait plus chaud ou plus froid que la veille. Le service est disponible sur iPhone, sur Android et dans un navigateur web.",
  ],
  operatorHeading: "Éditeur et contact",
  operatorLabel: "Éditeur",
  emailLabel: "E-mail",
  operatorText: [
    "Si une valeur, un nom de lieu ou une traduction vous semble incorrect, écrivez-nous. Indiquez le lieu et l'heure et joignez une capture d'écran : cela nous aide à trouver la cause.",
  ],
  sections: [
    {
      heading: "Un service non officiel",
      blocks: [
        "TodayWeather n'est pas un service public. Il est géré par une entreprise et utilise des données d'organismes publics et de fournisseurs commerciaux.",
        "Pour toute décision qui touche à votre sécurité, suivez les consignes officielles du lieu où vous vous trouvez.",
      ],
    },
    {
      heading: "Vigilance météo",
      blocks: [
        "Pour la Corée du Sud, TodayWeather affiche les alertes de l'agence météorologique coréenne (KMA). Les pages des villes situées hors de Corée du Sud ne contiennent aucune vigilance météo officielle. Consultez le service météorologique du pays concerné.",
      ],
    },
    {
      heading: "Qualité de l'air",
      blocks: [
        "Ce site web n'affiche aucune mesure de la qualité de l'air. La qualité de l'air n'apparaît ici que si la source a fourni la mesure et si celle-ci peut être affichée sur ce site.",
        "Vous trouverez des mesures dans les applications mobiles et dans l'application web, où la source est indiquée sur la carte de la qualité de l'air.",
      ],
    },
  ],
  creditsHeading: "Sources des données",
  creditsText: [
    "Les applications mobiles et l'application web utilisent les données des organismes et fournisseurs suivants.",
  ],
  credits: [
    { id: "kma", name: "Agence météorologique coréenne, KMA (en coréen)", use: "Temps actuel, prévisions et alertes en Corée du Sud." },
    { id: "airKorea", name: "AirKorea (en coréen)", use: "Mesures de la qualité de l'air en Corée du Sud." },
    { id: "kasiSunData", name: "Korea Astronomy and Space Science Institute (en coréen)", use: "Heures de lever et de coucher du soleil en Corée du Sud." },
    { id: "visualCrossing", name: "Visual Crossing (en anglais)", use: "Météo hors de Corée du Sud." },
    { id: "googleAirQuality", name: "Google Air Quality API (en anglais)", use: "Qualité de l'air hors de Corée du Sud ou lorsque AirKorea n'a pas de mesure. Le fournisseur utilisé est indiqué sur la carte." },
    { id: "openWeatherAir", name: "OpenWeather Air Pollution API (en anglais)", use: "Qualité de l'air hors de Corée du Sud ou lorsque AirKorea n'a pas de mesure. Le fournisseur utilisé est indiqué sur la carte." },
  ],
  creditsNote: "Nous citons ces noms pour indiquer l'origine des données. Cela ne signifie pas que ces organismes recommandent TodayWeather ni qu'ils sont nos partenaires. Les droits sur les données appartiennent à chaque fournisseur.",
} satisfies About;
