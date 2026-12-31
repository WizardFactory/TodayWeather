import type { Guide } from "../../types.ts";

export default {
  title: "Les widgets de l'écran d'accueil",
  summary: "Ajoutez TodayWeather à l'écran d'accueil de votre iPhone ou de votre appareil Android, choisissez un style et comprenez pourquoi un widget tarde parfois à s'actualiser.",
  sections: [
    {
      heading: "Ajouter un widget sur iPhone",
      blocks: [
        "Il vous faut iOS 17 ou une version ultérieure.",
        {
          steps: [
            "Touchez longuement une zone vide de l'écran d'accueil.",
            "Touchez « Modifier », puis « Ajouter un widget ».",
            "Recherchez « TodayWeather ».",
            "Choisissez un style et une taille, puis touchez « Ajouter le widget ».",
          ],
        },
        "Il existe trois styles, chacun en petite et en moyenne taille : « Classic Color » (couleurs classiques), « Morning Sky » (ciel du matin) et « Temperature Curve » (courbe de température). Sur un iPhone réglé en français, les noms de ces widgets apparaissent en anglais. Pour changer de lieu, touchez longuement le widget, puis « Modifier le widget », et choisissez un lieu sous « City ». Dans le widget moyen « Temperature Curve », si vous activez les prévisions horaires (« Hourly forecast »), la ligne ambre continue est la prévision et la ligne lavande en pointillés correspond à la veille.",
      ],
    },
    {
      heading: "Ajouter un widget sur Android",
      blocks: [
        {
          steps: [
            "Touchez longuement une zone vide de l'écran d'accueil.",
            "Touchez « Widgets » et cherchez TodayWeather.",
            "Touchez longuement un widget, puis faites-le glisser à l'endroit voulu.",
            "Choisissez le lieu et le style.",
          ],
        },
        "Les applications mobiles n'existent pas en français : les noms y apparaissent en anglais. Vous avez le choix entre « Current weather » (temps actuel), « Forecast » (prévisions), « Clock and weather » (horloge et météo) et « Air quality » (qualité de l'air). Les styles sont « Classic Black » (noir classique), « Morning Paper » (journal du matin) et « Blue Hour » (heure bleue). Les noms des menus du téléphone varient un peu selon les fabricants.",
        "Activez « Compare with yesterday » (comparer avec hier) pour voir l'écart avec hier à la même heure. Dans le widget de prévisions, « Include yesterday » (inclure hier) ajoute la veille à la liste.",
      ],
    },
    {
      heading: "Quand s'actualise-t-il ?",
      blocks: [
        "Un widget demande la météo au plus une fois par heure pour chaque lieu. Sur Android, vous pouvez choisir « Automatic · hourly » (automatique, toutes les heures) ou « Manual · tap to refresh » (manuel, en touchant le bouton). C'est le téléphone qui décide du moment exact, et il peut attendre, par exemple pour économiser la batterie.",
        "Si vous n'ouvrez pas l'application pendant cinq jours, ses widgets se mettent en pause et vous demandent de l'ouvrir. Ouvrez TodayWeather une fois et ils repartent.",
      ],
    },
    {
      heading: "Si un widget ne semble pas à jour",
      blocks: [
        {
          list: [
            "Regardez l'heure sur le widget, s'il en affiche une.",
            "Touchez le widget. Il ouvre ce lieu dans l'application avec la météo la plus récente.",
            "Vérifiez que le téléphone est connecté et que l'économiseur de batterie ne freine pas l'application.",
            "Si rien n'y fait, supprimez le widget et ajoutez-le de nouveau.",
          ],
        },
        "Ne vous fiez pas à un widget par temps dangereux. Il peut avoir une heure de retard ou plus. Consultez les alertes officielles.",
      ],
    },
  ],
  sources: [
    { id: "appleWidgets", name: "Assistance Apple : ajouter des widgets sur l'iPhone (en anglais)", use: "Les étapes sur iPhone." },
    { id: "androidWidgets", name: "Aide Google : ajouter des widgets sur Android", use: "Les étapes sur Android." },
  ],
} satisfies Guide;
