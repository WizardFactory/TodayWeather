import type { About } from "../types.ts";

export default {
  title: "Sobre o TodayWeather",
  description: "Quem administra o TodayWeather, como falar conosco e de onde vêm os dados meteorológicos.",
  introduction: [
    "O TodayWeather mostra o tempo agora e a previsão junto com as temperaturas de ontem. Assim você vê na hora se hoje está mais quente ou mais frio. Você pode usar no iPhone, no Android e no navegador.",
  ],
  operatorHeading: "Responsável e contato",
  operatorLabel: "Responsável",
  emailLabel: "E-mail",
  operatorText: [
    "Se um número, o nome de um lugar ou uma tradução parecer errado, envie um e-mail. Informe o lugar e o horário e, se puder, mande uma captura de tela. Isso nos ajuda a encontrar a causa.",
  ],
  sections: [
    {
      heading: "Não é um serviço oficial",
      blocks: [
        "O TodayWeather não é um serviço do governo. Ele é administrado por uma empresa e usa dados de órgãos públicos e de fornecedores privados.",
        "Em decisões que envolvem a sua segurança, siga os avisos oficiais do lugar onde você está.",
      ],
    },
    {
      heading: "Alertas meteorológicos",
      blocks: [
        "Para lugares na Coreia do Sul, o TodayWeather mostra os alertas da agência meteorológica coreana (KMA). As páginas de cidades fora da Coreia do Sul não trazem alertas meteorológicos oficiais. Consulte o serviço de meteorologia do país.",
      ],
    },
    {
      heading: "Qualidade do ar",
      blocks: [
        "Este site não mostra medições da qualidade do ar. A qualidade do ar só aparece aqui quando a fonte forneceu a medição e ela pode ser exibida neste site.",
        "As medições aparecem nos aplicativos para celular e no app web, e o cartão de qualidade do ar informa a fonte.",
      ],
    },
  ],
  creditsHeading: "Fontes dos dados",
  creditsText: [
    "Os aplicativos para celular e o app web usam dados destas instituições e empresas.",
  ],
  credits: [
    { id: "kma", name: "Agência meteorológica coreana, KMA (em coreano)", use: "Tempo, previsão e alertas na Coreia do Sul." },
    { id: "airKorea", name: "AirKorea (em coreano)", use: "Medições da qualidade do ar na Coreia do Sul." },
    { id: "kasiSunData", name: "Korea Astronomy and Space Science Institute (em coreano)", use: "Horários do nascer e do pôr do sol na Coreia do Sul." },
    { id: "visualCrossing", name: "Visual Crossing (em inglês)", use: "Tempo fora da Coreia do Sul." },
    { id: "googleAirQuality", name: "Google Air Quality API (em inglês)", use: "Qualidade do ar fora da Coreia do Sul ou quando a AirKorea não tem medição. O cartão informa qual fornecedor foi usado." },
    { id: "openWeatherAir", name: "OpenWeather Air Pollution API (em inglês)", use: "Qualidade do ar fora da Coreia do Sul ou quando a AirKorea não tem medição. O cartão informa qual fornecedor foi usado." },
  ],
  creditsNote: "Citamos esses nomes para dar crédito às fontes. Isso não significa que elas recomendem o TodayWeather ou sejam nossas parceiras. Os direitos sobre os dados são de cada fornecedor.",
} satisfies About;
