import type { Guide } from "../../types.ts";

export default {
  title: "Comparación con ayer",
  summary: "TodayWeather te dice cuánto más calor o más frío hace que ayer a la misma hora. Así se lee ese dato.",
  sections: [
    {
      heading: "¿Por qué comparar con ayer?",
      blocks: [
        "Una previsión de 14° dice poco por sí sola. En cambio, sí recuerdas cómo estaba ayer y qué llevabas puesto. Si hay 4° menos que ayer a esta hora, puede que la chaqueta de ayer no baste.",
        "Por eso la comparación está junto a la temperatura actual y no en otra pantalla.",
      ],
    },
    {
      heading: "Qué se compara",
      blocks: [
        "Tomamos la temperatura actual del aire y le restamos la de hace 24 horas. A las 15:00 de hoy, la comparación se hace con las 15:00 de ayer, no con la máxima ni con la media del día anterior.",
        "Ejemplo: ahora hay 14,2 °C y ayer a la misma hora había 17,5 °C. La diferencia es de 3,3 °C, así que hay 3,3 °C menos que ayer.",
        {
          list: [
            "En grados Celsius, la diferencia tiene un decimal. En Fahrenheit es un número entero.",
            "Si la diferencia redondeada es cero, verás “La misma temperatura que ayer”.",
            "Los dos valores son temperaturas del aire. La sensación térmica no entra en la comparación, así que un día de viento puede parecer más frío de lo que indica la diferencia.",
          ],
        },
      ],
    },
    {
      heading: "Ayer en el gráfico por horas",
      blocks: [
        "El gráfico por horas empieza a medianoche de ayer y tiene una columna cada tres horas. La temperatura de ayer aparece debajo de la de hoy, a la misma hora. También puedes mirar hacia delante: la columna de esta noche te dice si a la vuelta a casa hará más frío que ayer.",
        "Si falta el valor de alguna hora de ayer, el hueco queda vacío. No lo rellenamos con una suposición.",
      ],
    },
    {
      heading: "Cuando no hay comparación",
      blocks: [
        "“Sin datos de ayer” significa que falta un valor utilizable para la misma hora. Además, los dos valores tienen que ser comparables. Si proceden de estaciones o fuentes que no encajan, la diferencia podría deberse al cambio de fuente y no al tiempo. En ese caso no mostramos la comparación.",
        "La comparación funciona en lugares de Corea del Sur y de otros países.",
      ],
    },
    {
      heading: "Lo que no te dice",
      blocks: [
        "Solo compara dos momentos. Una mañana con 5° más que ayer puede acabar en una tarde más fría si llega la lluvia o un frente frío. Mira el resto del día antes de dejar el paraguas o el abrigo en casa.",
      ],
    },
  ],
  sources: [
    { id: "kmaForecastData", name: "Previsión a corto plazo de la agencia meteorológica coreana, KMA (en coreano)", use: "Tiempo actual y previsión por horas para lugares de Corea del Sur." },
    { id: "visualCrossingTimeline", name: "Visual Crossing Timeline Weather API (en inglés)", use: "Tiempo pasado, actual y previsto para lugares de fuera de Corea del Sur." },
  ],
} satisfies Guide;
