import type { Guide } from "../../types.ts";

export default {
  title: "Widgets en la pantalla de inicio",
  summary: "Añade TodayWeather a la pantalla de inicio de tu iPhone o Android, elige un estilo y descubre por qué un widget tarda a veces en actualizarse.",
  sections: [
    {
      heading: "Añadir un widget en el iPhone",
      blocks: [
        "Necesitas iOS 17 o posterior.",
        {
          steps: [
            "Mantén pulsada una zona vacía de la pantalla de inicio.",
            "Toca “Editar” y luego “Añadir widget”.",
            "Busca “TodayWeather”.",
            "Elige un estilo y un tamaño y toca “Añadir widget”.",
          ],
        },
        "Hay tres estilos, cada uno en tamaño pequeño y mediano: “Classic Color” (colores clásicos), “Morning Sky” (cielo de la mañana) y “Temperature Curve” (curva de temperatura). En un iPhone configurado en español, los nombres de estos widgets aparecen en inglés. Para cambiar el lugar, mantén pulsado el widget, toca “Editar widget” y elige un lugar en “City”. En el widget mediano “Temperature Curve” con la previsión por horas (“Hourly forecast”) activada, la línea ámbar continua es la previsión y la línea lavanda discontinua es el día anterior.",
      ],
    },
    {
      heading: "Añadir un widget en Android",
      blocks: [
        {
          steps: [
            "Mantén pulsada una zona vacía de la pantalla de inicio.",
            "Toca “Widgets” y busca TodayWeather.",
            "Mantén pulsado un widget y arrástralo a su sitio.",
            "Elige el lugar y el estilo.",
          ],
        },
        "Las aplicaciones móviles no están en español, así que los nombres aparecen en inglés. Puedes elegir entre “Current weather” (tiempo actual), “Forecast” (previsión), “Clock and weather” (reloj y tiempo) y “Air quality” (calidad del aire). Los estilos son “Classic Black” (negro clásico), “Morning Paper” (periódico de la mañana) y “Blue Hour” (hora azul). Los nombres de los menús del teléfono pueden variar un poco según el fabricante.",
        "Activa “Compare with yesterday” (comparar con ayer) para ver la diferencia con la misma hora de ayer. En el widget de previsión, “Include yesterday” (incluir ayer) añade el día anterior a la lista.",
      ],
    },
    {
      heading: "¿Cuándo se actualiza?",
      blocks: [
        "Un widget pide el tiempo como mucho una vez por hora para cada lugar. En Android puedes elegir “Automatic · hourly” (automático, cada hora) o “Manual · tap to refresh” (manual, al tocar). El teléfono decide el momento exacto y puede esperar, por ejemplo, para ahorrar batería.",
        "Si no abres la aplicación durante cinco días, sus widgets se detienen y te piden que la abras. Abre TodayWeather una vez y volverán a funcionar.",
      ],
    },
    {
      heading: "Si un widget parece desactualizado",
      blocks: [
        {
          list: [
            "Mira la hora del widget, si la muestra.",
            "Toca el widget. Abre ese lugar en la aplicación con el tiempo más reciente.",
            "Comprueba que el teléfono tiene conexión y que el ahorro de batería no está frenando la aplicación.",
            "Si nada funciona, quita el widget y vuelve a añadirlo.",
          ],
        },
        "No te fíes de un widget cuando haya tiempo peligroso. Puede llevar una hora o más de retraso. Consulta los avisos oficiales.",
      ],
    },
  ],
  sources: [
    { id: "appleWidgets", name: "Soporte técnico de Apple: añadir widgets en el iPhone (en inglés)", use: "Los pasos en el iPhone." },
    { id: "androidWidgets", name: "Ayuda de Google: añadir widgets en Android", use: "Los pasos en Android." },
  ],
} satisfies Guide;
