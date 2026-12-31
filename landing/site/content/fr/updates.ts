import type { Updates } from "../types.ts";

export default {
  title: "Mises à jour de l'application TodayWeather",
  description: "Les versions finales des applications TodayWeather pour iPhone et Android, de la plus récente à la plus ancienne.",
  introduction: [
    "Cette liste provient des versions enregistrées dans notre code source. Les versions de test n'y figurent pas. Elle n'est pas complète, car les versions plus anciennes n'ont pas été enregistrées de cette façon.",
    "Les dates sont à l'heure de Corée et correspondent au jour où nous avons enregistré la version finale. Elle a pu arriver un peu plus tôt ou un peu plus tard sur l'App Store ou Google Play.",
  ],
  listHeading: "Versions finales",
  empty: "Il n'y a pas encore de version finale à afficher.",
  sections: [
    {
      heading: "Installer la dernière version",
      blocks: [
        "Ouvrez la page de TodayWeather sur l'App Store ou Google Play. Si une mise à jour existe pour votre appareil, un bouton permet de l'installer.",
      ],
    },
  ],
} satisfies Updates;
