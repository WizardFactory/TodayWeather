import type { Guide } from "../../types.ts";

export default {
  title: "Probabilidade e quantidade de chuva",
  summary: "70% diz se é provável chover, não se a chuva será forte. Leia juntos a probabilidade, a quantidade e o período.",
  sections: [
    {
      heading: "Probabilidade: vai chover?",
      blocks: [
        "A porcentagem é a probabilidade de cair uma quantidade mensurável de chuva ou neve no período mostrado. Com 30%, é mais provável não chover, mas a chuva não seria surpresa. Com 80%, leve o guarda-chuva.",
        "A porcentagem não diz nada sobre a força nem a duração. 80% podem ser dez minutos de garoa, e 30% podem ser um temporal que talvez passe por cima de você, ou não.",
      ],
    },
    {
      heading: "Quantidade: quanto vai chover?",
      blocks: [
        "A quantidade é dada em milímetros ou polegadas. Um milímetro equivale a um litro de água por metro quadrado de chão. Um milímetro ao longo de três horas mal molha a rua. Vinte milímetros em uma hora são um aguaceiro.",
        "A agência meteorológica coreana (KMA) informa algumas quantidades por hora como uma faixa, por exemplo “menos de 1 mm”. Em “Previsão de chuva e neve”, o app web também pode mostrar uma faixa para uma hora assim, por exemplo “1 mm ou menos” ou “30~50 mm”. A indicação “aprox.” antes de uma quantidade significa que ela é aproximada. Sem “aprox.”, a quantidade não é necessariamente exata. Quando uma célula de gráfico do app web ou dos aplicativos para celular mostra uma quantidade, é um único número, sem essas indicações.",
      ],
    },
    {
      heading: "Confira sempre o período",
      blocks: [
        {
          list: [
            "O título informa se o número vale para uma hora ou para três.",
            "Uma coluna de três horas geralmente soma as quantidades de cada hora. Não a compare diretamente com um valor de uma hora.",
          ],
        },
      ],
    },
    {
      heading: "O que significa o valor do dia inteiro",
      blocks: [
        "O jeito de chegar ao valor do dia depende do lugar e de quantos dias faltam.",
        {
          list: [
            "Coreia do Sul, probabilidade: a maior entre todos os períodos de três horas do dia, até onde vai a previsão de curto prazo. A de hoje também conta os períodos que já passaram.",
            "Coreia do Sul, quantidade de hoje, amanhã e depois de amanhã: o total dos períodos que têm dados. Se faltar algum período, pode chover mais do que o número indica.",
            "Coreia do Sul, hoje, se já choveu: os aplicativos para celular mostram a quantidade medida até agora. O app web mostra o total previsto para o dia inteiro.",
            "Coreia do Sul, dias seguintes: os aplicativos não mostram a quantidade do dia, mesmo quando mostram a probabilidade. Mais adiante, não mostram nenhuma das duas. Isso não quer dizer que não vai chover.",
            "Fora da Coreia do Sul: a probabilidade e a quantidade são os valores que a própria Visual Crossing informa para o dia inteiro. A probabilidade pode ser maior do que a de qualquer período, e a quantidade pode ser diferente da soma dos períodos.",
          ],
        },
        "Às vezes, a previsão coreana traz quantidades para períodos de seis horas. Esses períodos se sobrepõem, e somá-los contaria a mesma chuva duas vezes. Nesse caso, os aplicativos não mostram a quantidade prevista para aquele dia. A probabilidade continua aparecendo.",
        "Exemplo de um dia na Coreia do Sul: se os períodos têm probabilidades de 10%, 20%, 60% e 30%, o dia mostra 60%. Essa não é a probabilidade de chover o dia todo. Se você só precisa sair por pouco tempo, os períodos com 10% e 20% são a melhor escolha.",
      ],
    },
    {
      heading: "O passado é medido, o futuro é previsto",
      blocks: [
        "Nas horas que já passaram, a quantidade é a que foi medida. Nas próximas, é uma previsão que pode mudar a cada atualização. Uma pancada de chuva é pequena: pode encharcar um bairro e não atingir a estação meteorológica ao lado. Por isso, a quantidade medida pode não bater com o que você viu pela janela.",
      ],
    },
    {
      heading: "Antes de sair",
      blocks: [
        "Veja primeiro as horas em que você vai estar mesmo na rua, depois a probabilidade e depois a quantidade. Confira de novo pouco antes de sair, porque a previsão das próximas horas é a que é atualizada com mais frequência.",
      ],
    },
  ],
  sources: [
    { id: "kmaForecastData", name: "KMA: previsão de curto prazo (em coreano)", use: "Quantidades medidas e previstas e probabilidades para lugares na Coreia do Sul." },
    { id: "visualCrossingTimeline", name: "Visual Crossing Timeline Weather API (em inglês)", use: "A definição da probabilidade e os valores fora da Coreia do Sul." },
  ],
} satisfies Guide;
