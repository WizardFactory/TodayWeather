import type { Guide } from "../../types.ts";

export default {
  title: "Widgets na tela inicial",
  summary: "Coloque o TodayWeather na tela inicial do iPhone ou do Android, escolha um estilo e entenda por que o widget às vezes demora para atualizar.",
  sections: [
    {
      heading: "Adicionar um widget no iPhone",
      blocks: [
        "É preciso ter o iOS 17 ou mais recente.",
        {
          steps: [
            "Toque e segure uma área vazia da Tela de Início.",
            "Toque em “Editar” e depois em “Adicionar Widget”.",
            "Busque “TodayWeather”.",
            "Escolha o estilo e o tamanho e toque em “Adicionar Widget”.",
          ],
        },
        "São três estilos, cada um nos tamanhos pequeno e médio: “Classic Color” (cores clássicas), “Morning Sky” (céu da manhã) e “Temperature Curve” (curva de temperatura). Em um iPhone configurado em português, os nomes desses widgets aparecem em inglês. Para trocar o lugar, toque e segure o widget, toque em “Editar Widget” e escolha um local em “City”. No widget médio “Temperature Curve” com a previsão por hora (“Hourly forecast”) ativada, a linha âmbar contínua é a previsão e a linha lilás tracejada é o dia anterior.",
      ],
    },
    {
      heading: "Adicionar um widget no Android",
      blocks: [
        {
          steps: [
            "Toque e segure uma área vazia da tela inicial.",
            "Toque em “Widgets” e procure o TodayWeather.",
            "Toque e segure um widget e arraste-o até o lugar desejado.",
            "Escolha o local e o estilo.",
          ],
        },
        "Os aplicativos para celular não têm versão em português, então os nomes aparecem em inglês. Você pode escolher entre “Current weather” (tempo atual), “Forecast” (previsão), “Clock and weather” (relógio e tempo) e “Air quality” (qualidade do ar). Os estilos são “Classic Black” (preto clássico), “Morning Paper” (jornal da manhã) e “Blue Hour” (hora azul). Os nomes dos menus do celular podem mudar um pouco conforme o fabricante.",
        "Ative “Compare with yesterday” (comparar com ontem) para ver a diferença em relação ao mesmo horário de ontem. No widget de previsão, “Include yesterday” (incluir ontem) coloca o dia anterior na lista.",
      ],
    },
    {
      heading: "Quando ele atualiza?",
      blocks: [
        "O widget busca o tempo no máximo uma vez por hora para cada lugar. No Android, você pode escolher “Automatic · hourly” (automático, de hora em hora) ou “Manual · tap to refresh” (manual, com um toque). Quem decide o momento exato é o celular, que pode esperar, por exemplo, para economizar bateria.",
        "Se você passar cinco dias sem abrir o app, os widgets param e pedem que você o abra. Abra o TodayWeather uma vez e eles voltam a funcionar.",
      ],
    },
    {
      heading: "Se o widget parecer desatualizado",
      blocks: [
        {
          list: [
            "Veja o horário no widget, se ele mostrar um.",
            "Toque no widget. Ele abre aquele lugar no app com o tempo mais recente.",
            "Confira se o celular está conectado e se a economia de bateria não está limitando o app.",
            "Se nada resolver, remova o widget e adicione-o de novo.",
          ],
        },
        "Não dependa de um widget em tempo severo. Ele pode estar uma hora ou mais atrasado. Consulte os alertas oficiais.",
      ],
    },
  ],
  sources: [
    { id: "appleWidgets", name: "Suporte da Apple: adicionar widgets no iPhone (em inglês)", use: "Os passos no iPhone." },
    { id: "androidWidgets", name: "Ajuda do Google: adicionar widgets no Android", use: "Os passos no Android." },
  ],
} satisfies Guide;
