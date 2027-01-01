import type { Guide } from "../../types.ts";

export default {
  title: "La comparaison avec hier",
  summary: "TodayWeather vous dit de combien il fait plus chaud ou plus froid qu'hier à la même heure. Voici comment lire cette indication.",
  sections: [
    {
      heading: "Pourquoi comparer avec hier ?",
      blocks: [
        "Une prévision de 14° ne dit pas grand-chose à elle seule. Mais vous vous souvenez du temps qu'il faisait hier et de ce que vous portiez. S'il fait 4° de moins qu'hier à la même heure, la veste d'hier ne suffira peut-être pas.",
        "C'est pourquoi la comparaison se trouve tout près de la température actuelle, et non sur un autre écran.",
      ],
    },
    {
      heading: "Ce qui est comparé",
      blocks: [
        "Nous prenons la température actuelle de l'air et nous en retirons celle d'il y a 24 heures. À 15 h, la comparaison se fait donc avec hier à 15 h, et non avec la température maximale ou moyenne de la veille.",
        "Exemple : il fait 14,2 °C et il faisait 17,5 °C hier à la même heure. L'écart est de 3,3 °C : il fait 3,3 °C de moins qu'hier.",
        {
          list: [
            "En degrés Celsius, l'écart est donné avec une décimale. En Fahrenheit, c'est un nombre entier.",
            "Si l'écart arrondi est nul, vous voyez « Même température qu'hier ».",
            "Les deux valeurs sont des températures de l'air. La température ressentie n'entre pas dans la comparaison : un jour de vent, il peut sembler faire plus froid que l'écart ne le laisse penser.",
          ],
        },
      ],
    },
    {
      heading: "Hier sur le graphique horaire",
      blocks: [
        "Le graphique horaire commence hier à minuit et comporte une colonne toutes les trois heures. La température d'hier figure sous celle d'aujourd'hui, à la même heure. Vous pouvez aussi regarder plus loin : la colonne de ce soir vous dit s'il fera plus froid qu'hier sur le chemin du retour.",
        "S'il manque une valeur pour une heure d'hier, l'emplacement reste vide. Nous ne le remplissons pas avec une estimation.",
      ],
    },
    {
      heading: "Quand il n'y a pas de comparaison",
      blocks: [
        "« Pas de comparaison avec hier » signifie qu'il manque une valeur utilisable pour la même heure. Il faut aussi que les deux valeurs soient comparables. Si elles viennent de stations ou de sources qui ne correspondent pas, l'écart pourrait être dû au changement de source et non au temps. Dans ce cas, nous n'affichons pas de comparaison.",
        "La comparaison fonctionne pour les lieux de Corée du Sud et des autres pays.",
      ],
    },
    {
      heading: "Ce qu'elle ne dit pas",
      blocks: [
        "Elle compare deux moments. Un matin plus doux de 5° qu'hier peut être suivi d'un après-midi plus froid si la pluie ou un front froid arrive. Regardez la suite de la journée avant de laisser votre parapluie ou votre manteau à la maison.",
      ],
    },
  ],
  sources: [
    { id: "kmaForecastData", name: "Prévisions à court terme de l'agence météorologique coréenne, KMA (en coréen)", use: "Temps actuel et prévisions horaires pour les lieux de Corée du Sud." },
    { id: "visualCrossingTimeline", name: "Visual Crossing Timeline Weather API (en anglais)", use: "Temps passé, actuel et prévu pour les lieux situés hors de Corée du Sud." },
  ],
} satisfies Guide;
