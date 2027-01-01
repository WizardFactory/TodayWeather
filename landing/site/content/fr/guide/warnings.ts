import type { Guide } from "../../types.ts";

export default {
  title: "Les alertes météo en Corée du Sud",
  summary: "Les deux niveaux d'alerte coréens, ce que montre l'écran « Alertes météo » et pourquoi une liste vide ne veut pas dire que vous êtes en sécurité.",
  sections: [
    {
      heading: "Avis ou alerte ?",
      blocks: [
        "L'agence météorologique coréenne (KMA) annonce les phénomènes dangereux par niveaux. L'avis (주의보, juuibo) signifie que des dégâts sont possibles. L'alerte (경보, gyeongbo) est le niveau le plus grave. Chaque phénomène a ses propres critères, comme la quantité de pluie en quelques heures ou la vitesse du vent.",
        "Sont concernés notamment les fortes pluies, les fortes chutes de neige, les typhons, le vent fort, les hautes vagues, les submersions marines, la chaleur, le froid et l'air sec. Chaque annonce vise des districts ou des zones maritimes précis. Une partie d'une ville peut donc être en alerte et l'autre non.",
      ],
    },
    {
      heading: "Lire l'écran « Alertes météo »",
      blocks: [
        {
          list: [
            "Commencez par l'heure de publication. Un bulletin décrit la situation à ce moment-là.",
            "Touchez une zone pour voir les bulletins qui la concernent.",
            "La liste contient aussi des préavis et des bulletins d'information. Ils annoncent ce qui peut arriver et ne sont pas encore des alertes.",
            "Les bulletins de plus de 24 heures sont signalés, car la situation a pu changer depuis.",
          ],
        },
      ],
    },
    {
      heading: "Une liste vide n'est pas une fin d'alerte",
      blocks: [
        "Notre service recherche de nouveaux bulletins environ toutes les trois minutes. Une nouvelle alerte peut donc mettre un peu de temps à apparaître, et davantage en cas de problème de réseau. Quand nous ne pouvons pas confirmer la situation, l'application affiche « État actuel non vérifié ».",
        "Le danger peut aussi commencer avant l'alerte. Si l'eau monte ou si vous entendez le tonnerre, agissez d'après ce que vous voyez et entendez. Par temps dangereux, suivez la KMA, les autorités locales et les messages d'urgence reçus sur votre téléphone.",
      ],
    },
    {
      heading: "Notifications",
      blocks: [
        "Les applications mobiles peuvent vous prévenir en cas de temps dangereux dans vos lieux enregistrés. L'application web ne peut pas encore envoyer de notifications. Celles-ci dépendent des réglages et de la connexion de votre téléphone : n'en faites pas votre seule source.",
      ],
    },
    {
      heading: "Hors de Corée du Sud",
      blocks: [
        "L'écran « Alertes météo » ne couvre que la Corée du Sud. Dans un autre pays, consultez le service météorologique national, par exemple la vigilance de Météo-France en France. Une prévision calme dans TodayWeather ne signifie pas qu'il n'y a pas d'alerte sur place.",
      ],
    },
  ],
  sources: [
    { id: "kmaWarnings", name: "KMA : alertes en vigueur (en coréen)", use: "La situation officielle actuelle." },
    { id: "kmaWarningCriteria", name: "KMA : critères des avis et des alertes (en coréen)", use: "Les seuils pour chaque phénomène." },
    { id: "kmaWarningData", name: "KMA : service de données des alertes météo (en coréen)", use: "Les bulletins affichés dans TodayWeather." },
  ],
} satisfies Guide;
