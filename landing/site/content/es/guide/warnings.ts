import type { Guide } from "../../types.ts";

export default {
  title: "Avisos meteorológicos en Corea del Sur",
  summary: "Los dos niveles de aviso coreanos, qué muestra la pantalla “Avisos” y por qué una lista vacía no significa que estés a salvo.",
  sections: [
    {
      heading: "¿Aviso o alerta?",
      blocks: [
        "La agencia meteorológica coreana (KMA) anuncia el tiempo peligroso por niveles. El primer nivel (주의보, juuibo) es un aviso: puede haber daños. El segundo (경보, gyeongbo) es una alerta, el nivel más grave. Cada fenómeno tiene sus propios criterios, como la cantidad de lluvia en unas horas o la velocidad del viento.",
        "Incluyen, entre otros, lluvias intensas, nevadas intensas, tifones, viento fuerte, oleaje alto, marejadas ciclónicas, calor, frío y aire seco. Cada uno se aplica a distritos o zonas marítimas concretos, así que una parte de la ciudad puede estar en alerta y la otra no.",
      ],
    },
    {
      heading: "Cómo leer la pantalla “Avisos”",
      blocks: [
        {
          list: [
            "Empieza por la hora de emisión. Un boletín describe la situación en ese momento.",
            "Toca una zona para ver los boletines que se aplican allí.",
            "La lista también incluye preavisos y boletines informativos. Cuentan lo que puede venir y todavía no son avisos.",
            "Los boletines de más de 24 horas están marcados, porque la situación puede haber cambiado desde entonces.",
          ],
        },
      ],
    },
    {
      heading: "Una lista vacía no significa que no haya peligro",
      blocks: [
        "Nuestro servicio busca boletines nuevos cada tres minutos, aproximadamente. Por eso, un aviso nuevo puede tardar un poco en aparecer, y más si hay problemas de red. Cuando no podemos confirmar la situación, la aplicación muestra “Estado actual sin verificar”.",
        "El peligro también puede empezar antes de que se emita un aviso. Si sube el agua u oyes truenos, actúa según lo que ves y oyes. Con tiempo peligroso, sigue a la KMA, a las autoridades locales y los mensajes de emergencia de tu teléfono.",
      ],
    },
    {
      heading: "Notificaciones",
      blocks: [
        "Las aplicaciones móviles pueden avisarte de tiempo peligroso en tus ubicaciones guardadas. La aplicación web todavía no puede enviar notificaciones. Las notificaciones dependen de los ajustes y de la conexión de tu teléfono, así que no te fíes solo de ellas.",
      ],
    },
    {
      heading: "Fuera de Corea del Sur",
      blocks: [
        "La pantalla “Avisos” solo cubre Corea del Sur. En cualquier otro país, consulta su servicio meteorológico nacional, como la AEMET en España o el SMN en México. Que la previsión de TodayWeather parezca tranquila no significa que allí no haya avisos.",
      ],
    },
  ],
  sources: [
    { id: "kmaWarnings", name: "KMA: avisos en vigor (en coreano)", use: "La situación oficial actual." },
    { id: "kmaWarningCriteria", name: "KMA: criterios de los avisos y las alertas (en coreano)", use: "Los límites para cada fenómeno." },
    { id: "kmaWarningData", name: "KMA: servicio de datos de avisos meteorológicos (en coreano)", use: "Los boletines que muestra TodayWeather." },
  ],
} satisfies Guide;
