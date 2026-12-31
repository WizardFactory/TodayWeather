import web from "../../../../../web/src/i18n/fr.ts";
import { airGradeTable } from "../../tables.ts";
import type { Guide } from "../../types.ts";

export default {
  title: "Particules fines : PM10 et PM2,5",
  summary: "Ce que sont les PM10 et les PM2,5, les seuils que les applications utilisent et pourquoi le même air peut recevoir deux niveaux différents.",
  sections: [
    {
      heading: "Deux tailles de particules",
      blocks: [
        "Les PM10 sont les particules de 10 micromètres de diamètre au plus, les PM2,5 celles de 2,5 micromètres au plus. Les PM2,5 sont la partie la plus fine des PM10. Les deux se mesurent en microgrammes par mètre cube d'air (µg/m³).",
        "Chacune a ses propres seuils, plus stricts pour les particules les plus fines. Vérifiez toujours de laquelle il s'agit : 40 µg/m³ est une valeur basse pour les PM10, mais élevée pour les PM2,5.",
      ],
    },
    {
      heading: "Les seuils du réglage « Norme EPA (États-Unis) »",
      blocks: [
        "Si la région de votre appareil n'est pas la Corée du Sud, les applications commencent avec le réglage « Norme EPA (États-Unis) ». Voici les seuils utilisés, en µg/m³.",
        airGradeTable("fr", "airnow", "pm10", web, "PM10 selon la norme EPA (États-Unis)", ["Niveau", "µg/m³"]),
        airGradeTable("fr", "airnow", "pm25", web, "PM2,5 selon la norme EPA (États-Unis, ancienne échelle)", ["Niveau", "µg/m³"]),
        "Pour les PM2,5, il s'agit d'une ancienne échelle américaine. Elle ne correspond pas à l'indice américain actuel. L'Agence américaine de protection de l'environnement (EPA) a modifié plusieurs seuils des PM2,5 en 2024. Le niveau « Bon », par exemple, s'arrête maintenant à 9,0 µg/m³. Un site américain qui applique les nouveaux seuils peut donc afficher un niveau moins bon que les applications pour la même mesure.",
      ],
    },
    {
      heading: "La Corée du Sud utilise quatre niveaux",
      blocks: [
        "Sur un appareil réglé sur la Corée du Sud, les applications commencent avec les seuils coréens. Ils comptent quatre niveaux et d'autres limites. Changer de norme peut donc changer le niveau alors que la mesure reste la même. Vous pouvez choisir la norme dans les réglages. Les seuils coréens figurent dans la version coréenne de ce guide.",
      ],
    },
    {
      heading: "Une mesure n'est pas une moyenne journalière",
      blocks: [
        "L'EPA définit ses seuils pour une moyenne sur 24 heures. Les applications les appliquent à la dernière mesure, qui peut varier fortement en une heure. Le niveau donne une idée rapide de l'air du moment. Ce n'est pas un niveau officiel pour la journée.",
        "Les mesures en temps réel peuvent aussi être corrigées plus tard. Regardez l'heure de la mesure et comparez plusieurs heures avant de conclure que l'air a vraiment changé.",
      ],
    },
    {
      heading: "La qualité de l'air sur ce site",
      blocks: [
        "Ce site web n'affiche aucune mesure de la qualité de l'air. Les tableaux ci-dessus expliquent seulement les niveaux utilisés dans les applications. Dans celles-ci, la source d'une mesure est indiquée avec la carte de la qualité de l'air.",
      ],
    },
  ],
  sources: [
    { id: "airKoreaForecast", name: "Prévisions de particules fines d'AirKorea (en coréen)", use: "Les seuils coréens, définis pour la moyenne journalière." },
    { id: "epaAirChange", name: "Fiche de l'EPA sur la modification de l'indice de qualité de l'air en 2024 (en anglais, PDF)", use: "Les anciens et les nouveaux seuils des PM2,5 côte à côte." },
    { id: "epaAirBreakpoints", name: "EPA : seuils de l'indice de qualité de l'air (en anglais)", use: "Les seuils des PM10 sur 24 heures." },
  ],
} satisfies Guide;
