import { uvLevelTable } from "../../tables.ts";
import type { Guide } from "../../types.ts";

export default {
  title: "Índice UV",
  summary: "El índice UV indica la intensidad de la radiación ultravioleta del sol. Puede ser alto incluso en un día fresco o con bruma.",
  sections: [
    {
      heading: "Qué significa el número",
      blocks: [
        "El índice UV describe la intensidad de la radiación ultravioleta que llega al suelo y puede quemar la piel. Empieza en 0 y no tiene un máximo fijo. Cuanto mayor es el número, antes se puede quemar la piel sin protección.",
        "La radiación UV no se nota como calor. La temperatura no sirve de guía: un día de primavera despejado y fresco puede tener un índice más alto que un día caluroso y nublado.",
      ],
    },
    {
      heading: "Los niveles que se usan en Corea del Sur",
      blocks: [
        "La agencia meteorológica coreana (KMA) divide el índice en cinco niveles. TodayWeather usa los mismos límites para los lugares de Corea del Sur.",
        uvLevelTable(
          "es",
          { low: "Bajo", moderate: "Moderado", high: "Alto", veryHigh: "Muy alto", hazard: "Peligroso" },
          "Niveles del índice UV",
          ["Nivel", "Índice UV"],
        ),
        "La Agencia de Protección Ambiental de EE. UU. (EPA) divide sus consejos en tres grupos: con 1–2 apenas hace falta protección, con 3–7 conviene protegerse y a partir de 8 se necesita protección adicional.",
      ],
    },
    {
      heading: "Qué valor ves",
      blocks: [
        "Para los lugares de Corea del Sur es el valor más alto que la KMA prevé para el día en esa zona. La KMA lo publica cada tres horas. Para los demás lugares es el valor más alto del día según Visual Crossing.",
        "En ambos casos es el pico del día, no el nivel de este minuto. Un 7 a la hora del desayuno te dice qué esperar hacia el mediodía, cuando el sol está alto.",
      ],
    },
    {
      heading: "Planifica el día",
      blocks: [
        {
          list: [
            "Con 1 o 2 puedes estar al aire libre casi sin protección.",
            "A partir de 3, busca la sombra desde el final de la mañana hasta media tarde. Lleva sombrero, gafas de sol y ropa que cubra la piel, y usa protector solar.",
            "A partir de 8, la KMA aconseja evitar salir entre las 10:00 y las 15:00. Deja una carrera larga o un pícnic para primera hora de la mañana o última hora de la tarde.",
          ],
        },
        "Son niveles generales. Si tu piel se quema con facilidad, protégela también con valores más bajos y sigue los consejos de tu médico si te los ha dado.",
      ],
    },
  ],
  sources: [
    { id: "kmaUvIndex", name: "KMA: índice UV (en coreano)", use: "Los cinco niveles y sus límites." },
    { id: "kmaLifeIndexData", name: "KMA: servicio de índices meteorológicos para la vida diaria (en coreano)", use: "El valor del día para lugares de Corea del Sur." },
    { id: "epaUvIndex", name: "EPA: escala del índice UV (en inglés)", use: "Los tres grupos de consejos." },
    { id: "visualCrossingTimeline", name: "Visual Crossing Timeline Weather API (en inglés)", use: "El valor del día para lugares de fuera de Corea del Sur." },
  ],
} satisfies Guide;
