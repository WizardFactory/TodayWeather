import type { Guide } from "../../types.ts";

export default {
  title: "De onde vêm os dados",
  summary: "Quem fornece os dados do tempo do TodayWeather, com que frequência buscamos novidades e por que dois aplicativos podem discordar.",
  sections: [
    {
      heading: "Lugares na Coreia do Sul",
      blocks: [
        "O tempo na Coreia do Sul vem da agência meteorológica coreana (KMA). Ela publica a previsão de curto prazo em uma grade de quadrados de cerca de 5 km de lado. Por isso, dois lugares no mesmo quadrado têm a mesma previsão.",
        {
          table: {
            caption: "Com que frequência nosso serviço busca novos dados coreanos",
            head: ["Dados", "Consulta"],
            rows: [
              ["Tempo atual", "A cada 10 minutos"],
              ["Próximas 6 horas", "4 vezes por hora"],
              ["Próximos dias", "A cada hora"],
              ["Até 11 dias à frente", "A cada hora"],
              ["Alertas meteorológicos", "A cada 3 minutos, mais ou menos"],
              ["Qualidade do ar nas estações", "A cada 10 minutos"],
              ["Índice UV", "A cada hora"],
              ["Nascer e pôr do sol", "A cada hora"],
            ],
          },
        },
        "Essa é a frequência com que consultamos, não a frequência com que os números mudam. A KMA publica o índice UV a cada três horas, por exemplo, então a maioria das consultas de hora em hora não traz nada de novo.",
      ],
    },
    {
      heading: "Lugares fora da Coreia do Sul",
      blocks: [
        "O tempo em outros países vem da Visual Crossing. Fazemos a consulta quando alguém abre um lugar e reaproveitamos a resposta por até 15 minutos. Se não for possível acessar a Visual Crossing, podemos mostrar uma resposta anterior, de até 6 horas atrás. O horário na tela mostra de quando são os dados.",
      ],
    },
    {
      heading: "Qualidade do ar nos aplicativos",
      blocks: [
        "Para a Coreia do Sul, os aplicativos mostram as medições da AirKorea, administrada pela Korea Environment Corporation. Para outros lugares, e quando a AirKorea não tem medição, usamos outro fornecedor, identificado junto com o cartão de qualidade do ar. São medições em tempo real não verificadas, que podem conter erros.",
        "Este site não mostra medições da qualidade do ar.",
      ],
    },
    {
      heading: "Três horários fáceis de confundir",
      blocks: [
        {
          list: [
            "Horário da medição: quando o tempo foi medido.",
            "Horário de emissão: quando uma previsão ou um alerta foi publicado.",
            "Horário da atualização: quando a sua tela pediu dados pela última vez. Uma tela recém-atualizada ainda pode mostrar uma medição de meia hora atrás.",
          ],
        },
      ],
    },
    {
      heading: "Por que outro aplicativo mostra algo diferente",
      blocks: [
        "O outro aplicativo pode usar outro modelo meteorológico, outra estação, outro horário ou outro arredondamento. Quanto mais distante o dia, maior a diferença entre as previsões. Se uma decisão depende disso, compare primeiro os horários e depois consulte o serviço oficial do país em que você está.",
        "Um valor que falta aparece como “—”. Não o trocamos por zero, porque zero é uma medição de verdade.",
      ],
    },
  ],
  sources: [
    { id: "kmaForecastData", name: "KMA: previsão de curto prazo (em coreano)", use: "Tempo atual e previsão dos próximos dias." },
    { id: "kmaMidTermData", name: "KMA: previsão de médio prazo (em coreano)", use: "Previsão de até 11 dias à frente." },
    { id: "kmaWarningData", name: "KMA: serviço de dados de alertas meteorológicos (em coreano)", use: "Avisos, alertas e boletins informativos." },
    { id: "kmaLifeIndexData", name: "KMA: serviço de índices do tempo para o dia a dia (em coreano)", use: "Índice UV." },
    { id: "airKoreaData", name: "AirKorea: serviço de dados de qualidade do ar (em coreano)", use: "Medições das estações mostradas nos aplicativos." },
    { id: "kasiSunData", name: "Korea Astronomy and Space Science Institute: nascer e pôr do sol (em coreano)", use: "Nascer e pôr do sol para lugares na Coreia do Sul." },
    { id: "visualCrossingTimeline", name: "Visual Crossing Timeline Weather API (em inglês)", use: "Tempo fora da Coreia do Sul." },
  ],
} satisfies Guide;
