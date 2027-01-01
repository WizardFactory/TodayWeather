import type { Guide } from "../../types.ts";

export default {
  title: "Comparação com ontem",
  summary: "O TodayWeather mostra quanto está mais quente ou mais frio do que ontem no mesmo horário. Veja como ler essa informação.",
  sections: [
    {
      heading: "Por que comparar com ontem?",
      blocks: [
        "Uma previsão de 14° sozinha não diz muita coisa. Mas você se lembra de como estava ontem e da roupa que usou. Se está 4° mais frio do que ontem a esta hora, o casaco de ontem pode não ser suficiente.",
        "Por isso a comparação fica perto da temperatura atual, e não em outra tela.",
      ],
    },
    {
      heading: "O que é comparado",
      blocks: [
        "Pegamos a temperatura atual do ar e subtraímos a de 24 horas atrás. Às 15h de hoje, a comparação é com as 15h de ontem, e não com a máxima ou a média do dia anterior.",
        "Exemplo: agora faz 14,2 °C e ontem, no mesmo horário, fazia 17,5 °C. A diferença é de 3,3 °C, ou seja, está 3,3 °C mais frio do que ontem.",
        {
          list: [
            "Em Celsius, a diferença tem uma casa decimal. Em Fahrenheit, é um número inteiro.",
            "Se a diferença arredondada for zero, aparece “Mesma temperatura de ontem”.",
            "Os dois valores são temperaturas do ar. A sensação térmica não entra na comparação, então um dia de vento pode parecer mais frio do que a diferença sugere.",
          ],
        },
      ],
    },
    {
      heading: "Ontem no gráfico por hora",
      blocks: [
        "O gráfico por hora começa à meia-noite de ontem e tem uma coluna a cada três horas. A temperatura de ontem aparece abaixo da de hoje, no mesmo horário. Assim você também pode olhar para a frente: veja na coluna da noite se a volta para casa vai ser mais fria do que ontem.",
        "Se faltar o valor de algum horário de ontem, o espaço fica vazio. Não preenchemos com um palpite.",
      ],
    },
    {
      heading: "Quando não há comparação",
      blocks: [
        "“Sem dados de ontem” quer dizer que falta um valor utilizável para o mesmo horário. Os dois valores também precisam ser comparáveis. Se vierem de estações ou fontes que não combinam, a diferença pode ser causada pela troca de fonte, e não pelo tempo. Nesse caso, não mostramos a comparação.",
        "A comparação funciona para lugares na Coreia do Sul e em outros países.",
      ],
    },
    {
      heading: "O que ela não mostra",
      blocks: [
        "Ela compara dois momentos. Uma manhã 5° mais quente do que ontem ainda pode virar uma tarde mais fria se chegar chuva ou uma frente fria. Veja o resto do dia antes de deixar o guarda-chuva ou o casaco em casa.",
      ],
    },
  ],
  sources: [
    { id: "kmaForecastData", name: "Previsão de curto prazo da agência meteorológica coreana, KMA (em coreano)", use: "Tempo atual e previsão por hora para lugares na Coreia do Sul." },
    { id: "visualCrossingTimeline", name: "Visual Crossing Timeline Weather API (em inglês)", use: "Tempo passado, atual e previsto para lugares fora da Coreia do Sul." },
  ],
} satisfies Guide;
