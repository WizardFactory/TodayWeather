import type { Guide } from "../../types.ts";

export default {
  title: "Probabilidad y cantidad de lluvia",
  summary: "Un 70 % dice si es probable que llueva, no si lloverá con fuerza. Lee juntos la probabilidad, la cantidad y el periodo.",
  sections: [
    {
      heading: "Probabilidad: ¿va a llover?",
      blocks: [
        "El porcentaje es la probabilidad de que caiga una cantidad medible de lluvia o nieve en el periodo que se muestra. Con un 30 %, lo más probable es que no llueva, pero tampoco sería una sorpresa. Con un 80 %, llévate el paraguas.",
        "El porcentaje no dice nada de la intensidad ni de la duración. Un 80 % pueden ser diez minutos de llovizna, y un 30 %, una tormenta que quizá pase por encima de ti o quizá no.",
      ],
    },
    {
      heading: "Cantidad: ¿cuánto lloverá?",
      blocks: [
        "La cantidad se da en milímetros o pulgadas. Un milímetro equivale a un litro de agua por metro cuadrado de suelo. Un milímetro repartido en tres horas apenas moja la calle. Veinte milímetros en una hora son un aguacero.",
        "La agencia meteorológica coreana (KMA) da algunas cantidades por hora como un rango, por ejemplo “menos de 1 mm”. En “Pronóstico de lluvia y nieve”, la aplicación web también puede mostrar un rango para una hora así, por ejemplo “1 mm o menos” o “30~50 mm”. La indicación “aprox.” delante de una cantidad significa que es aproximada. Sin “aprox.”, la cantidad no es necesariamente exacta. Cuando una casilla de un gráfico de la aplicación web o de las aplicaciones móviles muestra una cantidad, es un solo número, sin esas indicaciones.",
      ],
    },
    {
      heading: "Comprueba siempre el periodo",
      blocks: [
        {
          list: [
            "El título indica si un número corresponde a una hora o a tres.",
            "Una columna de tres horas suele sumar las cantidades de cada hora. No la compares directamente con un valor de una hora.",
          ],
        },
      ],
    },
    {
      heading: "Qué significa el valor de un día entero",
      blocks: [
        "La forma de obtener el valor de un día depende del lugar y de cuántos días falten.",
        {
          list: [
            "Corea del Sur, probabilidad: la más alta de todos los tramos de tres horas del día, hasta donde llega la previsión a corto plazo. La de hoy también cuenta los tramos que ya han pasado.",
            "Corea del Sur, cantidad de hoy, mañana y pasado mañana: el total de los tramos que tienen datos. Si falta algún tramo, puede caer más de lo que indica el número.",
            "Corea del Sur, hoy, si ya ha llovido: las aplicaciones móviles muestran la cantidad medida hasta el momento. La aplicación web muestra el total previsto para todo el día.",
            "Corea del Sur, días posteriores: las aplicaciones no muestran la cantidad del día, aunque muestren la probabilidad. Más adelante no muestran ninguna de las dos. Eso no significa que no vaya a llover.",
            "Fuera de Corea del Sur: la probabilidad y la cantidad son los valores que la propia Visual Crossing da para todo el día. La probabilidad puede ser mayor que la de cualquier tramo, y la cantidad puede no coincidir con la suma de los tramos.",
          ],
        },
        "A veces, la previsión coreana da cantidades para tramos de seis horas. Esos tramos se solapan, así que al sumarlos se contaría dos veces la misma lluvia. En ese caso, las aplicaciones no muestran la cantidad prevista para ese día. La probabilidad sí aparece.",
        "Ejemplo de un día en Corea del Sur: si los tramos tienen probabilidades del 10 %, 20 %, 60 % y 30 %, el día muestra un 60 %. No es la probabilidad de que llueva todo el día. Si solo tienes que salir un rato, los tramos con un 10 % y un 20 % son la mejor opción.",
      ],
    },
    {
      heading: "Lo pasado se mide, lo que viene se prevé",
      blocks: [
        "En las horas que ya han pasado, la cantidad es la que se midió. En las próximas es una previsión que puede cambiar con cada actualización. Un chubasco es pequeño: puede empapar un barrio y no tocar la estación meteorológica de al lado. Por eso la cantidad medida puede no coincidir con lo que viste por la ventana.",
      ],
    },
    {
      heading: "Antes de salir",
      blocks: [
        "Mira primero las horas en las que de verdad estarás en la calle, luego la probabilidad y después la cantidad. Vuelve a mirarlo poco antes de salir, porque la previsión de las próximas horas es la que más a menudo se actualiza.",
      ],
    },
  ],
  sources: [
    { id: "kmaForecastData", name: "KMA: previsión a corto plazo (en coreano)", use: "Cantidades medidas y previstas y probabilidades para lugares de Corea del Sur." },
    { id: "visualCrossingTimeline", name: "Visual Crossing Timeline Weather API (en inglés)", use: "La definición de la probabilidad y los valores de fuera de Corea del Sur." },
  ],
} satisfies Guide;
