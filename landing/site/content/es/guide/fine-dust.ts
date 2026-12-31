import web from "../../../../../web/src/i18n/es.ts";
import { airGradeTable } from "../../tables.ts";
import type { Guide } from "../../types.ts";

export default {
  title: "Partículas finas: PM10 y PM2.5",
  summary: "Qué son las PM10 y las PM2.5, qué rangos usan las aplicaciones y por qué el mismo aire puede recibir dos niveles distintos.",
  sections: [
    {
      heading: "Dos tamaños de partículas",
      blocks: [
        "Las PM10 son partículas de hasta 10 micrómetros de diámetro y las PM2.5, de hasta 2,5 micrómetros. Las PM2.5 son la parte más fina de las PM10. Ambas se miden en microgramos por metro cúbico de aire (µg/m³).",
        "Cada una tiene sus propios rangos, más estrictos para las partículas más pequeñas. Comprueba siempre a cuál se refiere un número: 40 µg/m³ es un valor bajo de PM10, pero alto de PM2.5.",
      ],
    },
    {
      heading: "Los rangos del “Estándar EPA (EE. UU.)”",
      blocks: [
        "Si la región de tu dispositivo no es Corea del Sur, las aplicaciones empiezan con el “Estándar EPA (EE. UU.)”. Estos son los rangos que usan, en µg/m³.",
        airGradeTable("es", "airnow", "pm10", web, "PM10 con el estándar EPA (EE. UU.)", ["Nivel", "µg/m³"]),
        airGradeTable("es", "airnow", "pm25", web, "PM2.5 con el estándar EPA (EE. UU., escala antigua)", ["Nivel", "µg/m³"]),
        "Los rangos de PM2.5 pertenecen a una escala antigua de EE. UU. y no al índice actual de EE. UU. La Agencia de Protección Ambiental de EE. UU. (EPA) cambió varios límites de PM2.5 en 2024. El nivel “Buena”, por ejemplo, ahora termina en 9,0 µg/m³. Por eso, un sitio estadounidense que siga los límites nuevos puede mostrar un nivel peor que las aplicaciones con la misma medición.",
      ],
    },
    {
      heading: "Corea del Sur usa cuatro niveles",
      blocks: [
        "En un dispositivo configurado para Corea del Sur, las aplicaciones empiezan con los rangos coreanos. Tienen cuatro niveles y otros límites, así que al cambiar de estándar puede cambiar el nivel aunque la medición sea la misma. Puedes elegir el estándar en Ajustes. Los rangos coreanos están en la versión en coreano de esta guía.",
      ],
    },
    {
      heading: "Una medición no es la media del día",
      blocks: [
        "La EPA define sus rangos para una media de 24 horas. Las aplicaciones los aplican a la última medición, que puede cambiar mucho en una hora. Toma el nivel como una orientación rápida sobre el aire de este momento, no como el nivel oficial del día.",
        "Las mediciones en tiempo real también pueden corregirse más tarde. Mira la hora de la medición y compara varias horas antes de dar por hecho que el aire ha cambiado de verdad.",
      ],
    },
    {
      heading: "La calidad del aire en este sitio web",
      blocks: [
        "Este sitio web no muestra mediciones de la calidad del aire. Las tablas de arriba solo explican los niveles que se usan en las aplicaciones. En ellas, la fuente de la medición se indica junto a la tarjeta de calidad del aire.",
      ],
    },
  ],
  sources: [
    { id: "airKoreaForecast", name: "Previsión de partículas finas de AirKorea (en coreano)", use: "Los rangos coreanos, definidos para la media diaria." },
    { id: "epaAirChange", name: "Hoja informativa de la EPA sobre los cambios de 2024 en el índice de calidad del aire (en inglés, PDF)", use: "Los límites anteriores y actuales de PM2.5, uno junto a otro." },
    { id: "epaAirBreakpoints", name: "EPA: límites del índice de calidad del aire (en inglés)", use: "Los rangos de PM10 para 24 horas." },
  ],
} satisfies Guide;
