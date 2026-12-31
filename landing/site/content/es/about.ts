import type { About } from "../types.ts";

export default {
  title: "Acerca de TodayWeather",
  description: "Quién gestiona TodayWeather, cómo escribirnos y de dónde salen los datos del tiempo.",
  introduction: [
    "TodayWeather muestra el tiempo actual y la previsión junto a las temperaturas de ayer. Así ves de un vistazo si hoy hace más calor o más frío. Puedes usarlo en iPhone, en Android y en el navegador.",
  ],
  operatorHeading: "Responsable y contacto",
  operatorLabel: "Responsable",
  emailLabel: "Correo electrónico",
  operatorText: [
    "Si un dato, el nombre de un lugar o una traducción te parece incorrecto, escríbenos. Indica el lugar y la hora y, si puedes, adjunta una captura de pantalla. Nos ayuda a encontrar la causa.",
  ],
  sections: [
    {
      heading: "No es un servicio oficial",
      blocks: [
        "TodayWeather no es un servicio gubernamental. Lo gestiona una empresa y utiliza datos de organismos públicos y de proveedores comerciales.",
        "Para decisiones que afecten a tu seguridad, sigue los avisos oficiales del lugar en el que estés.",
      ],
    },
    {
      heading: "Avisos meteorológicos",
      blocks: [
        "En los lugares de Corea del Sur, TodayWeather muestra los avisos de la agencia meteorológica coreana (KMA). Las páginas de ciudades de fuera de Corea del Sur no incluyen avisos meteorológicos oficiales. Consulta el servicio meteorológico de ese país.",
      ],
    },
    {
      heading: "Calidad del aire",
      blocks: [
        "Este sitio web no muestra mediciones de la calidad del aire. La calidad del aire solo aparece aquí cuando la fuente ha proporcionado la medición y esta se puede mostrar en este sitio web.",
        "Encontrarás las mediciones en las aplicaciones móviles y en la aplicación web, donde la tarjeta de calidad del aire indica la fuente.",
      ],
    },
  ],
  creditsHeading: "Fuentes de los datos",
  creditsText: [
    "Las aplicaciones móviles y la aplicación web utilizan datos de estos organismos y proveedores.",
  ],
  credits: [
    { id: "kma", name: "Agencia meteorológica coreana, KMA (en coreano)", use: "Tiempo, previsión y avisos en Corea del Sur." },
    { id: "airKorea", name: "AirKorea (en coreano)", use: "Mediciones de la calidad del aire en Corea del Sur." },
    { id: "kasiSunData", name: "Korea Astronomy and Space Science Institute (en coreano)", use: "Horas de salida y puesta del sol en Corea del Sur." },
    { id: "visualCrossing", name: "Visual Crossing (en inglés)", use: "Tiempo fuera de Corea del Sur." },
    { id: "googleAirQuality", name: "Google Air Quality API (en inglés)", use: "Calidad del aire fuera de Corea del Sur o cuando AirKorea no tiene datos. La tarjeta indica qué proveedor se ha usado." },
    { id: "openWeatherAir", name: "OpenWeather Air Pollution API (en inglés)", use: "Calidad del aire fuera de Corea del Sur o cuando AirKorea no tiene datos. La tarjeta indica qué proveedor se ha usado." },
  ],
  creditsNote: "Citamos estos nombres para reconocer el origen de los datos. Eso no significa que recomienden TodayWeather ni que sean nuestros socios. Los derechos sobre los datos pertenecen a cada proveedor.",
} satisfies About;
