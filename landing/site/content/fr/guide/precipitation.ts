import type { Guide } from "../../types.ts";

export default {
  title: "Probabilité et quantité de pluie",
  summary: "70 % indique si la pluie est probable, pas si elle sera forte. Lisez ensemble la probabilité, la quantité et la période.",
  sections: [
    {
      heading: "La probabilité : va-t-il pleuvoir ?",
      blocks: [
        "Le pourcentage est la probabilité qu'il tombe une quantité mesurable de pluie ou de neige pendant la période affichée. À 30 %, il est plus probable qu'il ne pleuve pas, mais une averse n'aurait rien d'étonnant. À 80 %, prenez votre parapluie.",
        "Le pourcentage ne dit rien de la force ni de la durée. 80 % peut correspondre à dix minutes de bruine, et 30 % à un orage qui passera peut-être au-dessus de vous, ou à côté.",
      ],
    },
    {
      heading: "La quantité : combien ?",
      blocks: [
        "La quantité est donnée en millimètres ou en pouces. Un millimètre correspond à un litre d'eau par mètre carré de sol. Un millimètre réparti sur trois heures mouille à peine la rue. Vingt millimètres en une heure, c'est une pluie torrentielle.",
        "L'agence météorologique coréenne (KMA) donne certaines quantités horaires sous forme de fourchette, comme « moins de 1 mm ». Sous « Prévisions de pluie et de neige », l'application web peut elle aussi afficher une fourchette pour une telle heure, par exemple « jusqu'à 1 mm » ou « 30~50 mm ». La mention « env. » devant une quantité signifie qu'elle est approximative. Sans cette mention, une quantité n'est pas forcément exacte. Lorsqu'une case de graphique de l'application web ou des applications mobiles affiche une quantité, c'est un seul nombre, sans ces mentions.",
      ],
    },
    {
      heading: "Vérifiez toujours la période",
      blocks: [
        {
          list: [
            "L'intitulé précise si un nombre porte sur une heure ou sur trois.",
            "Une colonne de trois heures additionne en général les quantités de chaque heure. Ne la comparez pas directement à une valeur sur une heure.",
          ],
        },
      ],
    },
    {
      heading: "Ce que signifie la valeur d'une journée",
      blocks: [
        "La façon d'obtenir la valeur d'une journée dépend du lieu et de l'échéance.",
        {
          list: [
            "Corée du Sud, probabilité : la plus élevée de toutes les tranches de trois heures de la journée, aussi loin que vont les prévisions à court terme. Pour aujourd'hui, les tranches déjà passées comptent aussi.",
            "Corée du Sud, quantité pour aujourd'hui, demain et après-demain : le total des tranches pour lesquelles il existe des données. S'il manque une tranche, il peut tomber plus que ce qui est affiché.",
            "Corée du Sud, aujourd'hui, s'il a déjà plu : les applications mobiles affichent la quantité mesurée jusqu'ici. L'application web affiche le total prévu pour toute la journée.",
            "Corée du Sud, jours suivants : les applications n'affichent pas de quantité pour la journée, même quand une probabilité est indiquée. Plus loin encore, elles n'affichent ni l'une ni l'autre. Cela ne veut pas dire qu'il fera sec.",
            "Hors de Corée du Sud : la probabilité et la quantité sont les valeurs que Visual Crossing donne pour la journée entière. La probabilité peut dépasser celle de chaque tranche, et la quantité peut différer de la somme des tranches.",
          ],
        },
        "Il arrive que les prévisions coréennes donnent des quantités par tranches de six heures. Ces tranches se chevauchent : les additionner compterait deux fois la même pluie. Les applications n'affichent alors aucune quantité prévue pour ce jour-là. La probabilité reste affichée.",
        "Exemple pour une journée en Corée du Sud : si les tranches ont des probabilités de 10 %, 20 %, 60 % et 30 %, la journée affiche 60 %. Ce n'est pas la probabilité qu'il pleuve toute la journée. Si vous ne sortez qu'un moment, choisissez plutôt les tranches à 10 % et 20 %.",
      ],
    },
    {
      heading: "Le passé est mesuré, l'avenir est prévu",
      blocks: [
        "Pour les heures passées, la quantité est celle qui a été mesurée. Pour les heures à venir, c'est une prévision qui peut changer à chaque mise à jour. Une averse est très localisée : elle peut tremper un quartier et épargner la station météo voisine. C'est pourquoi la quantité mesurée ne correspond pas toujours à ce que vous avez vu par la fenêtre.",
      ],
    },
    {
      heading: "Avant de sortir",
      blocks: [
        "Regardez d'abord les heures où vous serez vraiment dehors, puis la probabilité, puis la quantité. Vérifiez encore une fois juste avant de partir, car les prévisions des prochaines heures sont mises à jour le plus souvent.",
      ],
    },
  ],
  sources: [
    { id: "kmaForecastData", name: "KMA : prévisions à court terme (en coréen)", use: "Quantités mesurées et prévues, et probabilités, pour les lieux de Corée du Sud." },
    { id: "visualCrossingTimeline", name: "Visual Crossing Timeline Weather API (en anglais)", use: "La définition de la probabilité et les valeurs hors de Corée du Sud." },
  ],
} satisfies Guide;
