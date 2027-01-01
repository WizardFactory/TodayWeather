import type { Guide } from "../../types.ts";

export default {
  title: "Sensación térmica",
  summary: "El viento hace que el aire frío parezca más frío y la humedad, que el calor parezca mayor. Qué aporta la sensación térmica y por qué cambia de un servicio a otro.",
  sections: [
    {
      heading: "Una temperatura para personas, no para termómetros",
      blocks: [
        "Un termómetro a la sombra muestra la temperatura del aire. Tu cuerpo reacciona a algo más. El viento se lleva la fina capa de aire caliente que rodea la piel. En los días húmedos, el sudor se evapora despacio y refresca menos.",
        "La sensación térmica resume esos efectos en un solo número. Es una estimación hecha con una fórmula. Ningún instrumento la mide directamente.",
      ],
    },
    {
      heading: "Cómo la calcula TodayWeather en Corea del Sur",
      blocks: [
        "Para los lugares de Corea del Sur partimos de la temperatura del aire y aplicamos dos ajustes. El resultado se redondea a grados enteros.",
        {
          list: [
            "Viento: la fórmula de enfriamiento por el viento que la agencia meteorológica coreana (KMA) usa en invierno. Se aplica cuando el viento supera los 4,8 km/h y nunca sube la temperatura.",
            "Humedad: el índice de calor del servicio meteorológico de EE. UU. (National Weather Service). Empieza a notarse hacia los 27 °C.",
          ],
        },
        {
          table: {
            caption: "Ejemplos calculados con estas fórmulas",
            head: ["Temperatura del aire", "Condición", "Sensación"],
            rows: [
              ["−5 °C", "Viento de 1 m/s", "−5 °C"],
              ["−5 °C", "Viento de 5 m/s", "−11 °C"],
              ["0 °C", "Viento de 5 m/s", "−5 °C"],
              ["31 °C", "Humedad del 40 %, casi sin viento", "31 °C"],
              ["31 °C", "Humedad del 70 %, casi sin viento", "38 °C"],
            ],
          },
        },
      ],
    },
    {
      heading: "Por qué la KMA puede mostrar otro número",
      blocks: [
        "Nuestro valor no es la sensación térmica oficial de la KMA. En invierno, la KMA solo la calcula cuando hay 10 °C o menos y el viento alcanza al menos 1,3 m/s. De mayo a septiembre usa otra fórmula, basada en la temperatura de bulbo húmedo. Por eso es normal que haya unos grados de diferencia entre dos servicios, sobre todo en verano.",
        "Si sigues las recomendaciones oficiales por calor o frío, usa el valor que publica el organismo competente.",
      ],
    },
    {
      heading: "Lugares fuera de Corea del Sur",
      blocks: [
        "Fuera de Corea del Sur mostramos la sensación térmica de Visual Crossing. Usa el índice de calor cuando hace calor y el enfriamiento por el viento cuando hace frío. Con tiempo suave suele coincidir con la temperatura del aire.",
      ],
    },
    {
      heading: "Cómo usarla",
      blocks: [
        {
          list: [
            "Vístete según la sensación térmica si vas a estar un buen rato fuera.",
            "Piensa en el lugar al que vas. En un puente abierto o en la playa hay más viento que en una calle resguardada.",
            "No tiene en cuenta el sol directo. Al sol puedes sentir mucho más calor del que indica el número.",
            "El número es para personas. No te dice si se va a helar una carretera o una tubería.",
          ],
        },
      ],
    },
  ],
  sources: [
    { id: "kmaWindChill", name: "KMA: sensación térmica (en coreano)", use: "Las fórmulas oficiales coreanas y sus condiciones de uso." },
    { id: "nwsHeatIndex", name: "National Weather Service de EE. UU.: ecuación del índice de calor (en inglés)", use: "El ajuste por humedad para lugares de Corea del Sur." },
    { id: "visualCrossingTimeline", name: "Visual Crossing Timeline Weather API (en inglés)", use: "La sensación térmica fuera de Corea del Sur." },
  ],
} satisfies Guide;
