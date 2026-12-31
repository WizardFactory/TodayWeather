import { uvLevelTable } from "../../tables.ts";
import type { Guide } from "../../types.ts";

export default {
  title: "Índice UV",
  summary: "O índice UV mostra a força da radiação ultravioleta do sol. Mesmo um dia fresco ou com névoa pode ter um valor alto.",
  sections: [
    {
      heading: "O que o número significa",
      blocks: [
        "O índice UV descreve a força da radiação ultravioleta que chega ao solo e pode queimar a pele. Ele começa em 0 e não tem um máximo fixo. Quanto maior o número, mais rápido a pele sem proteção pode se queimar.",
        "Você não sente o UV como calor. A temperatura não é um bom guia: um dia de primavera claro e fresco pode ter um índice maior do que um dia quente e nublado.",
      ],
    },
    {
      heading: "Os níveis usados na Coreia do Sul",
      blocks: [
        "A agência meteorológica coreana (KMA) divide o índice em cinco níveis. O TodayWeather usa os mesmos limites para lugares na Coreia do Sul.",
        uvLevelTable(
          "pt",
          { low: "Baixo", moderate: "Moderado", high: "Alto", veryHigh: "Muito alto", hazard: "Perigoso" },
          "Níveis do índice UV",
          ["Nível", "Índice UV"],
        ),
        "A agência de proteção ambiental dos EUA (EPA) organiza suas orientações em três grupos: em 1–2, quase não é preciso se proteger; em 3–7, proteja-se; a partir de 8, é preciso proteção extra.",
      ],
    },
    {
      heading: "Qual valor aparece",
      blocks: [
        "Para lugares na Coreia do Sul, é o valor mais alto que a KMA prevê para o dia naquela área. A KMA publica essa previsão a cada três horas. Para outros lugares, é o valor mais alto do dia segundo a Visual Crossing.",
        "Os dois são o pico do dia, não o nível deste minuto. Um 7 na hora do café da manhã mostra o que esperar perto do meio-dia, quando o sol está alto.",
      ],
    },
    {
      heading: "Planeje o seu dia",
      blocks: [
        {
          list: [
            "Em 1 ou 2, você pode ficar ao ar livre quase sem proteção.",
            "A partir de 3, procure a sombra do fim da manhã até o meio da tarde. Use chapéu, óculos de sol, roupas que cubram a pele e protetor solar.",
            "A partir de 8, a KMA recomenda evitar sair entre 10h e 15h. Deixe uma corrida longa ou um piquenique para o começo da manhã ou o fim da tarde.",
          ],
        },
        "São níveis gerais. Se a sua pele se queima com facilidade, proteja-a também com valores mais baixos e siga as orientações do seu médico, se houver.",
      ],
    },
  ],
  sources: [
    { id: "kmaUvIndex", name: "KMA: índice UV (em coreano)", use: "Os cinco níveis e seus limites." },
    { id: "kmaLifeIndexData", name: "KMA: serviço de índices do tempo para o dia a dia (em coreano)", use: "O valor do dia para lugares na Coreia do Sul." },
    { id: "epaUvIndex", name: "EPA: escala do índice UV (em inglês)", use: "Os três grupos de orientações." },
    { id: "visualCrossingTimeline", name: "Visual Crossing Timeline Weather API (em inglês)", use: "O valor do dia para lugares fora da Coreia do Sul." },
  ],
} satisfies Guide;
