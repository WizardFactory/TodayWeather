import type { Updates } from "../types.ts";

export default {
  title: "Actualizaciones de la aplicación TodayWeather",
  description: "Las versiones finales de las aplicaciones de TodayWeather para iPhone y Android, de la más reciente a la más antigua.",
  introduction: [
    "La lista procede de los registros de versiones de nuestro código fuente. No incluye versiones de prueba. Tampoco es un historial completo, porque las versiones más antiguas no se registraron de esta forma.",
    "Las fechas siguen la hora de Corea e indican el día en que registramos la versión final. Pudo llegar al App Store o a Google Play un poco antes o después.",
  ],
  listHeading: "Versiones finales",
  empty: "Todavía no hay versiones finales que mostrar.",
  sections: [
    {
      heading: "Consigue la última versión",
      blocks: [
        "Abre la página de TodayWeather en el App Store o en Google Play. Si hay una actualización para tu dispositivo, verás un botón para instalarla.",
      ],
    },
  ],
} satisfies Updates;
