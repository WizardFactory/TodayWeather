import type { Guide } from "../../types.ts";

export default {
  title: "La température ressentie",
  summary: "Le vent rend l'air froid plus froid, l'humidité rend l'air chaud plus chaud. Ce que la température ressentie apporte et pourquoi elle varie d'un service à l'autre.",
  sections: [
    {
      heading: "Une température pour les gens, pas pour les thermomètres",
      blocks: [
        "Un thermomètre placé à l'ombre indique la température de l'air. Votre corps réagit à d'autres choses encore. Le vent emporte la fine couche d'air chaud qui entoure la peau. Par temps humide, la transpiration s'évapore lentement et vous rafraîchit moins.",
        "La température ressentie résume ces effets en un seul nombre. C'est une estimation obtenue par une formule. Aucun instrument ne la mesure directement.",
      ],
    },
    {
      heading: "Le calcul de TodayWeather pour la Corée du Sud",
      blocks: [
        "Pour les lieux de Corée du Sud, nous partons de la température de l'air et nous appliquons deux corrections. Le résultat est arrondi au degré.",
        {
          list: [
            "Le vent : la formule de refroidissement éolien que l'agence météorologique coréenne (KMA) utilise en hiver. Elle s'applique quand le vent dépasse 4,8 km/h et n'augmente jamais la température.",
            "L'humidité : l'indice de chaleur du service météorologique des États-Unis (National Weather Service). Il commence à compter vers 27 °C.",
          ],
        },
        {
          table: {
            caption: "Exemples calculés avec ces formules",
            head: ["Température de l'air", "Condition", "Ressenti"],
            rows: [
              ["−5 °C", "Vent de 1 m/s", "−5 °C"],
              ["−5 °C", "Vent de 5 m/s", "−11 °C"],
              ["0 °C", "Vent de 5 m/s", "−5 °C"],
              ["31 °C", "Humidité de 40 %, presque sans vent", "31 °C"],
              ["31 °C", "Humidité de 70 %, presque sans vent", "38 °C"],
            ],
          },
        },
      ],
    },
    {
      heading: "Pourquoi la KMA peut afficher une autre valeur",
      blocks: [
        "Notre valeur n'est pas la température ressentie officielle de la KMA. En hiver, la KMA ne la calcule que s'il fait 10 °C ou moins et que le vent atteint au moins 1,3 m/s. De mai à septembre, elle utilise une autre formule, fondée sur la température du thermomètre mouillé. Un écart de quelques degrés entre deux services est donc normal, surtout en été.",
        "Si vous suivez des consignes officielles en cas de canicule ou de grand froid, fiez-vous à la valeur publiée par les autorités.",
      ],
    },
    {
      heading: "Les lieux hors de Corée du Sud",
      blocks: [
        "Hors de Corée du Sud, nous affichons la température ressentie fournie par Visual Crossing. Elle repose sur l'indice de chaleur quand il fait chaud et sur le refroidissement éolien quand il fait froid. Par temps doux, elle est souvent égale à la température de l'air.",
      ],
    },
    {
      heading: "Comment s'en servir",
      blocks: [
        {
          list: [
            "Habillez-vous selon la température ressentie si vous restez dehors un moment.",
            "Pensez à l'endroit où vous allez. Un pont dégagé ou une plage est plus exposé au vent qu'une rue abritée.",
            "Le soleil direct n'est pas pris en compte. En plein soleil, il peut sembler faire bien plus chaud que le nombre affiché.",
            "Ce nombre concerne les personnes. Il ne dit pas si une route ou une conduite d'eau va geler.",
          ],
        },
      ],
    },
  ],
  sources: [
    { id: "kmaWindChill", name: "KMA : température ressentie (en coréen)", use: "Les formules officielles coréennes et leurs conditions d'emploi." },
    { id: "nwsHeatIndex", name: "National Weather Service des États-Unis : équation de l'indice de chaleur (en anglais)", use: "La correction d'humidité pour les lieux de Corée du Sud." },
    { id: "visualCrossingTimeline", name: "Visual Crossing Timeline Weather API (en anglais)", use: "La température ressentie hors de Corée du Sud." },
  ],
} satisfies Guide;
