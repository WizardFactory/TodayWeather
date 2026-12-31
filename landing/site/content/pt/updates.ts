import type { Updates } from "../types.ts";

export default {
  title: "Atualizações do app TodayWeather",
  description: "As versões finais dos aplicativos TodayWeather para iPhone e Android, da mais nova para a mais antiga.",
  introduction: [
    "A lista vem dos registros de versão do nosso código-fonte. As versões de teste ficam de fora. Ela não está completa, porque as versões mais antigas não foram registradas dessa forma.",
    "As datas seguem o horário da Coreia e indicam o dia em que registramos a versão final. Ela pode ter chegado à App Store ou ao Google Play um pouco antes ou depois.",
  ],
  listHeading: "Versões finais",
  empty: "Ainda não há versões finais para mostrar.",
  sections: [
    {
      heading: "Atualize para a versão mais recente",
      blocks: [
        "Abra a página do TodayWeather na App Store ou no Google Play. Se houver uma atualização para o seu aparelho, o botão para atualizar aparece ali.",
      ],
    },
  ],
} satisfies Updates;
