import web from "../../../../../web/src/i18n/pt.ts";
import { airGradeTable } from "../../tables.ts";
import type { Guide } from "../../types.ts";

export default {
  title: "Partículas finas: PM10 e PM2.5",
  summary: "O que são o PM10 e o PM2.5, quais faixas os aplicativos usam e por que o mesmo ar pode receber duas classificações diferentes.",
  sections: [
    {
      heading: "Dois tamanhos de partículas",
      blocks: [
        "PM10 são partículas de até 10 micrômetros de diâmetro, e PM2.5 são as de até 2,5 micrômetros. O PM2.5 é a parte mais fina do PM10. Os dois são medidos em microgramas por metro cúbico de ar (µg/m³).",
        "Cada um tem suas próprias faixas, e as das partículas menores são mais rígidas. Confira sempre a qual deles o número se refere: 40 µg/m³ é um valor baixo de PM10, mas alto de PM2.5.",
      ],
    },
    {
      heading: "As faixas do “Padrão EPA (EUA)”",
      blocks: [
        "Quando a região do aparelho não é a Coreia do Sul, os aplicativos começam com o “Padrão EPA (EUA)”. Estas são as faixas usadas, em µg/m³.",
        airGradeTable("pt", "airnow", "pm10", web, "PM10 no padrão EPA (EUA)", ["Classificação", "µg/m³"]),
        airGradeTable("pt", "airnow", "pm25", web, "PM2.5 no padrão EPA (EUA, escala antiga)", ["Classificação", "µg/m³"]),
        "As faixas de PM2.5 pertencem a uma escala antiga dos EUA, não ao índice atual dos EUA. A agência de proteção ambiental dos EUA (EPA) mudou vários limites de PM2.5 em 2024. “Boa”, por exemplo, agora vai só até 9,0 µg/m³. Um site americano com os limites novos pode, portanto, mostrar uma classificação pior do que a dos aplicativos para a mesma medição.",
      ],
    },
    {
      heading: "A Coreia do Sul usa quatro classificações",
      blocks: [
        "Em um aparelho configurado para a Coreia do Sul, os aplicativos começam com as faixas coreanas. São quatro classificações com outros limites. Por isso, trocar o padrão pode mudar a classificação mesmo que a medição continue igual. Você pode escolher o padrão nas Configurações. As faixas coreanas estão na versão em coreano deste guia.",
      ],
    },
    {
      heading: "Uma medição não é uma média do dia",
      blocks: [
        "A EPA define as faixas para uma média de 24 horas. Os aplicativos as aplicam à medição mais recente, que pode mudar muito em uma hora. Use a classificação como uma referência rápida do ar neste momento, não como uma classificação oficial do dia.",
        "As medições em tempo real também podem ser corrigidas depois. Veja o horário da medição e compare algumas horas antes de concluir que o ar realmente mudou.",
      ],
    },
    {
      heading: "Qualidade do ar neste site",
      blocks: [
        "Este site não mostra medições da qualidade do ar. As tabelas acima só explicam as classificações usadas nos aplicativos. Neles, a fonte da medição aparece junto com o cartão de qualidade do ar.",
      ],
    },
  ],
  sources: [
    { id: "airKoreaForecast", name: "Previsão de partículas finas da AirKorea (em coreano)", use: "As faixas coreanas, definidas para a média do dia." },
    { id: "epaAirChange", name: "Informativo da EPA sobre as mudanças de 2024 no índice de qualidade do ar (em inglês, PDF)", use: "Os limites antigos e atuais de PM2.5 lado a lado." },
    { id: "epaAirBreakpoints", name: "EPA: limites do índice de qualidade do ar (em inglês)", use: "As faixas de PM10 em 24 horas." },
  ],
} satisfies Guide;
