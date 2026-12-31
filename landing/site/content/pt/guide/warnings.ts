import type { Guide } from "../../types.ts";

export default {
  title: "Alertas meteorológicos na Coreia do Sul",
  summary: "Os dois níveis de alerta coreanos, o que a tela “Alertas” mostra e por que uma lista vazia não quer dizer que você está seguro.",
  sections: [
    {
      heading: "Aviso ou alerta?",
      blocks: [
        "A agência meteorológica coreana (KMA) anuncia o tempo perigoso em níveis. O aviso (주의보, juuibo) quer dizer que pode haver danos. O alerta (경보, gyeongbo) é o nível mais grave. Cada fenômeno tem critérios próprios, como a quantidade de chuva em poucas horas ou a velocidade do vento.",
        "Eles cobrem, entre outros, chuva forte, neve intensa, tufões, vento forte, ondas altas, ressacas, calor, frio e ar seco. Cada um vale para distritos ou áreas marítimas específicas. Por isso, um lado da cidade pode estar em alerta e o outro não.",
      ],
    },
    {
      heading: "Como ler a tela “Alertas”",
      blocks: [
        {
          list: [
            "Comece pelo horário de emissão. O boletim descreve a situação naquele momento.",
            "Toque em uma área para ver os boletins que valem ali.",
            "A lista também traz avisos prévios e boletins informativos. Eles falam do que pode acontecer e ainda não são alertas.",
            "Os boletins com mais de 24 horas são sinalizados, porque a situação pode ter mudado desde então.",
          ],
        },
      ],
    },
    {
      heading: "Lista vazia não é sinal de que está tudo bem",
      blocks: [
        "Nosso serviço procura novos boletins mais ou menos a cada três minutos. Um alerta novo pode, então, demorar um pouco para aparecer, e ainda mais se houver problema de rede. Quando não conseguimos confirmar a situação, o app mostra “Estado atual não verificado”.",
        "O perigo também pode começar antes do alerta. Se a água está subindo ou você ouve trovões, aja de acordo com o que vê e ouve. Em tempo severo, siga a KMA, as autoridades locais e as mensagens de emergência no celular.",
      ],
    },
    {
      heading: "Notificações",
      blocks: [
        "Os aplicativos para celular podem avisar sobre tempo severo nos seus locais salvos. O app web ainda não envia notificações. Elas dependem das configurações e da conexão do seu celular, então não conte só com elas.",
      ],
    },
    {
      heading: "Fora da Coreia do Sul",
      blocks: [
        "A tela “Alertas” cobre só a Coreia do Sul. Em outro país, consulte o serviço nacional de meteorologia. No Brasil, é o INMET. Uma previsão tranquila no TodayWeather não quer dizer que não haja alertas no local.",
      ],
    },
  ],
  sources: [
    { id: "kmaWarnings", name: "KMA: alertas em vigor (em coreano)", use: "A situação oficial atual." },
    { id: "kmaWarningCriteria", name: "KMA: critérios de avisos e alertas (em coreano)", use: "Os limites para cada fenômeno." },
    { id: "kmaWarningData", name: "KMA: serviço de dados de alertas meteorológicos (em coreano)", use: "Os boletins mostrados no TodayWeather." },
  ],
} satisfies Guide;
