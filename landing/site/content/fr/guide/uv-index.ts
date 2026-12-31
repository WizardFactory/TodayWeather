import { uvLevelTable } from "../../tables.ts";
import type { Guide } from "../../types.ts";

export default {
  title: "L'indice UV",
  summary: "L'indice UV indique la force du rayonnement ultraviolet du soleil. Il peut être élevé même un jour frais ou brumeux.",
  sections: [
    {
      heading: "Ce que signifie le nombre",
      blocks: [
        "L'indice UV décrit la force du rayonnement ultraviolet qui atteint le sol et peut brûler la peau. Il commence à 0 et n'a pas de maximum fixé. Plus le nombre est élevé, plus une peau sans protection brûle vite.",
        "Les UV ne se sentent pas comme de la chaleur. La température est un mauvais repère : l'indice peut être plus élevé par une journée de printemps claire et fraîche que par une journée chaude et couverte.",
      ],
    },
    {
      heading: "Les niveaux utilisés en Corée du Sud",
      blocks: [
        "L'agence météorologique coréenne (KMA) divise l'indice en cinq niveaux. TodayWeather utilise les mêmes limites pour les lieux de Corée du Sud.",
        uvLevelTable(
          "fr",
          { low: "Faible", moderate: "Modéré", high: "Élevé", veryHigh: "Très élevé", hazard: "Dangereux" },
          "Niveaux de l'indice UV",
          ["Niveau", "Indice UV"],
        ),
        "L'Agence américaine de protection de l'environnement (EPA) répartit ses conseils en trois groupes : à 1–2, presque aucune protection n'est nécessaire ; à 3–7, protégez-vous ; à partir de 8, il faut une protection renforcée.",
      ],
    },
    {
      heading: "La valeur affichée",
      blocks: [
        "Pour les lieux de Corée du Sud, c'est la valeur la plus élevée prévue par la KMA pour la journée dans la zone. La KMA la publie toutes les trois heures. Pour les autres lieux, c'est la valeur maximale de la journée selon Visual Crossing.",
        "Dans les deux cas, il s'agit du pic de la journée, pas du niveau de cette minute. Un 7 au petit déjeuner vous dit à quoi vous attendre vers midi, quand le soleil est haut.",
      ],
    },
    {
      heading: "Organiser sa journée",
      blocks: [
        {
          list: [
            "À 1 ou 2, vous pouvez rester dehors presque sans protection.",
            "À partir de 3, cherchez l'ombre de la fin de la matinée au milieu de l'après-midi. Portez un chapeau, des lunettes de soleil et des vêtements couvrants, et mettez de la crème solaire.",
            "À partir de 8, la KMA conseille d'éviter de sortir entre 10 h et 15 h. Déplacez une longue course à pied ou un pique-nique tôt le matin ou en fin d'après-midi.",
          ],
        },
        "Ce sont des repères généraux. Si votre peau brûle facilement, protégez-la aussi quand l'indice est plus bas, et suivez les conseils de votre médecin s'il vous en a donné.",
      ],
    },
  ],
  sources: [
    { id: "kmaUvIndex", name: "KMA : indice UV (en coréen)", use: "Les cinq niveaux et leurs limites." },
    { id: "kmaLifeIndexData", name: "KMA : service des indices météo du quotidien (en coréen)", use: "La valeur du jour pour les lieux de Corée du Sud." },
    { id: "epaUvIndex", name: "EPA : échelle de l'indice UV (en anglais)", use: "Les trois groupes de conseils." },
    { id: "visualCrossingTimeline", name: "Visual Crossing Timeline Weather API (en anglais)", use: "La valeur du jour hors de Corée du Sud." },
  ],
} satisfies Guide;
