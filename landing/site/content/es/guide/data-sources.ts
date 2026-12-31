import type { Guide } from "../../types.ts";

export default {
  title: "De dónde salen los datos",
  summary: "Quién proporciona los datos del tiempo de TodayWeather, cada cuánto buscamos datos nuevos y por qué dos aplicaciones pueden no coincidir.",
  sections: [
    {
      heading: "Lugares de Corea del Sur",
      blocks: [
        "El tiempo de Corea del Sur procede de la agencia meteorológica coreana (KMA). Publica la previsión a corto plazo en una cuadrícula de unos 5 km de lado, así que dos lugares del mismo cuadro comparten previsión.",
        {
          table: {
            caption: "Cada cuánto busca nuestro servicio datos coreanos nuevos",
            head: ["Datos", "Consulta"],
            rows: [
              ["Tiempo actual", "Cada 10 minutos"],
              ["Próximas 6 horas", "4 veces por hora"],
              ["Próximos días", "Cada hora"],
              ["Hasta 11 días de antelación", "Cada hora"],
              ["Avisos meteorológicos", "Cada 3 minutos, aproximadamente"],
              ["Calidad del aire en las estaciones", "Cada 10 minutos"],
              ["Índice UV", "Cada hora"],
              ["Salida y puesta del sol", "Cada hora"],
            ],
          },
        },
        "Es la frecuencia con la que consultamos, no la frecuencia con la que cambian los números. La KMA publica el índice UV cada tres horas, por ejemplo, así que la mayoría de las consultas de cada hora no traen nada nuevo.",
      ],
    },
    {
      heading: "Lugares fuera de Corea del Sur",
      blocks: [
        "El tiempo de otros países procede de Visual Crossing. Lo pedimos cuando alguien abre un lugar y reutilizamos la respuesta durante 15 minutos como máximo. Si no se puede acceder a Visual Crossing, es posible que mostremos una respuesta anterior, de hasta 6 horas. La hora de la pantalla te dice de cuándo son los datos.",
      ],
    },
    {
      heading: "La calidad del aire en las aplicaciones",
      blocks: [
        "Para Corea del Sur, las aplicaciones muestran las mediciones de AirKorea, gestionada por la Korea Environment Corporation. Para otros lugares, y cuando AirKorea no tiene medición, se usa otro proveedor, cuyo nombre aparece junto a la tarjeta de calidad del aire. Son mediciones en tiempo real sin verificar y pueden contener errores.",
        "Este sitio web no muestra mediciones de la calidad del aire.",
      ],
    },
    {
      heading: "Tres horas que se confunden con facilidad",
      blocks: [
        {
          list: [
            "Hora de medición: cuándo se midió el tiempo.",
            "Hora de emisión: cuándo se publicó una previsión o un aviso.",
            "Hora de actualización: cuándo pidió datos tu pantalla por última vez. Una pantalla recién actualizada puede mostrar una medición de hace media hora.",
          ],
        },
      ],
    },
    {
      heading: "Por qué otra aplicación muestra algo distinto",
      blocks: [
        "La otra aplicación puede usar otro modelo meteorológico, otra estación, otra hora u otro redondeo. Cuanto más lejano es el día, más se diferencian las previsiones. Si de ello depende una decisión, compara primero las horas y consulta después el servicio oficial del país en el que estés.",
        "Un valor que falta aparece como “—”. No lo sustituimos por cero, porque cero es una medición real.",
      ],
    },
  ],
  sources: [
    { id: "kmaForecastData", name: "KMA: previsión a corto plazo (en coreano)", use: "Tiempo actual y previsión de los próximos días." },
    { id: "kmaMidTermData", name: "KMA: previsión a medio plazo (en coreano)", use: "Previsión con hasta 11 días de antelación." },
    { id: "kmaWarningData", name: "KMA: servicio de datos de avisos meteorológicos (en coreano)", use: "Avisos, alertas y boletines informativos." },
    { id: "kmaLifeIndexData", name: "KMA: servicio de índices meteorológicos para la vida diaria (en coreano)", use: "Índice UV." },
    { id: "airKoreaData", name: "AirKorea: servicio de datos de calidad del aire (en coreano)", use: "Mediciones de las estaciones que muestran las aplicaciones." },
    { id: "kasiSunData", name: "Korea Astronomy and Space Science Institute: salida y puesta del sol (en coreano)", use: "Salida y puesta del sol para lugares de Corea del Sur." },
    { id: "visualCrossingTimeline", name: "Visual Crossing Timeline Weather API (en inglés)", use: "Tiempo fuera de Corea del Sur." },
  ],
} satisfies Guide;
