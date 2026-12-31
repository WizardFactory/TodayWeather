import type { Guide } from "../../types.ts";

export default {
  title: "Sensação térmica",
  summary: "O vento faz o ar frio parecer mais frio, e a umidade faz o ar quente parecer mais quente. Veja o que a sensação térmica informa e por que ela muda de um serviço para outro.",
  sections: [
    {
      heading: "Uma temperatura para pessoas, não para termômetros",
      blocks: [
        "Um termômetro na sombra mostra a temperatura do ar. O seu corpo reage a mais do que isso. O vento leva embora a fina camada de ar quente em volta da pele. Em dias úmidos, o suor evapora devagar e refresca menos.",
        "A sensação térmica reúne esses efeitos em um único número. É uma estimativa feita com uma fórmula. Nenhum instrumento a mede diretamente.",
      ],
    },
    {
      heading: "Como o TodayWeather calcula na Coreia do Sul",
      blocks: [
        "Para lugares na Coreia do Sul, partimos da temperatura do ar e aplicamos dois ajustes. O resultado é arredondado para um número inteiro.",
        {
          list: [
            "Vento: a fórmula de resfriamento pelo vento que a agência meteorológica coreana (KMA) usa no inverno. Ela vale quando o vento passa de 4,8 km/h e nunca aumenta a temperatura.",
            "Umidade: o índice de calor do serviço de meteorologia dos EUA (National Weather Service). Ele começa a fazer diferença por volta de 27 °C.",
          ],
        },
        {
          table: {
            caption: "Exemplos calculados com essas fórmulas",
            head: ["Temperatura do ar", "Condição", "Sensação"],
            rows: [
              ["−5 °C", "Vento de 1 m/s", "−5 °C"],
              ["−5 °C", "Vento de 5 m/s", "−11 °C"],
              ["0 °C", "Vento de 5 m/s", "−5 °C"],
              ["31 °C", "Umidade de 40%, quase sem vento", "31 °C"],
              ["31 °C", "Umidade de 70%, quase sem vento", "38 °C"],
            ],
          },
        },
      ],
    },
    {
      heading: "Por que a KMA pode mostrar outro número",
      blocks: [
        "Nosso valor não é a sensação térmica oficial da KMA. No inverno, a KMA só faz o cálculo quando a temperatura é de 10 °C ou menos e o vento chega a pelo menos 1,3 m/s. De maio a setembro, ela usa outra fórmula, baseada na temperatura de bulbo úmido. Por isso, uma diferença de alguns graus entre dois serviços é normal, principalmente no verão.",
        "Se você segue orientações oficiais para calor ou frio intenso, use o valor publicado pelo órgão responsável.",
      ],
    },
    {
      heading: "Lugares fora da Coreia do Sul",
      blocks: [
        "Fora da Coreia do Sul, mostramos a sensação térmica da Visual Crossing. Ela usa o índice de calor quando faz calor e o resfriamento pelo vento quando faz frio. Com tempo ameno, costuma ser igual à temperatura do ar.",
      ],
    },
    {
      heading: "Como usar",
      blocks: [
        {
          list: [
            "Vista-se de acordo com a sensação térmica quando for ficar um tempo ao ar livre.",
            "Pense no lugar para onde você vai. Uma ponte aberta ou uma praia tem mais vento do que uma rua protegida.",
            "O sol direto não entra na conta. Debaixo do sol, pode parecer muito mais quente do que o número.",
            "O número é para pessoas. Ele não diz se uma estrada ou um cano de água vai congelar.",
          ],
        },
      ],
    },
  ],
  sources: [
    { id: "kmaWindChill", name: "KMA: sensação térmica (em coreano)", use: "As fórmulas oficiais coreanas e as condições de uso." },
    { id: "nwsHeatIndex", name: "National Weather Service dos EUA: equação do índice de calor (em inglês)", use: "O ajuste de umidade para lugares na Coreia do Sul." },
    { id: "visualCrossingTimeline", name: "Visual Crossing Timeline Weather API (em inglês)", use: "A sensação térmica fora da Coreia do Sul." },
  ],
} satisfies Guide;
