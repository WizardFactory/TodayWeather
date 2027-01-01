import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildSite, type BuildInputs, type SiteTree } from "./build.ts";
import { catalogKeys, catalogs, webCatalogKeys } from "./catalogs/index.ts";
import { checkTree } from "./check-tree.ts";
import { cityProvider } from "./cities/provider.ts";
import { answerFor, cityOf, viewsOf } from "./cities/tests/fixtures.ts";
import { contentSourcePaths } from "./content-pages.ts";
import { guides, pendingGuideLanguages } from "./content/index.ts";
import { sourceUrls } from "./content/sources.ts";
import type { Block, WebCatalog } from "./content/types.ts";
import type { GitFacts } from "./git-facts.ts";
import { languages, pageFile, type Language, type SiteManifest } from "./manifest.ts";
import { contentProviders, pageProviders } from "./pages.ts";
import de from "../../web/src/i18n/de.ts";
import en from "../../web/src/i18n/en.ts";
import es from "../../web/src/i18n/es.ts";
import fr from "../../web/src/i18n/fr.ts";
import ja from "../../web/src/i18n/ja.ts";
import ko from "../../web/src/i18n/ko.ts";
import pt from "../../web/src/i18n/pt.ts";

const marketingSitemap = readFileSync(new URL("../root/sitemap.xml", import.meta.url), "utf8");
const web: Record<Language, WebCatalog> = { ko, en, ja, de, fr, pt, es };
const topics = ["yesterday", "feels-like", "fine-dust", "uv-index", "warnings", "precipitation", "data-sources", "widgets"];
const added = ["ja", "de", "fr", "pt", "es"] as const;
const base = "2026-12-01T00:00:00Z";
const tags = [
  { name: "ios/v2.1.0", instant: "2026-11-20T00:00:00Z" },
  { name: "android/v2.0.0", instant: "2026-11-10T19:45:09Z" },
];
const facts = (changes: Record<string, string> = {}, finalTags = tags): GitFacts => ({
  sourceInstants: { ...Object.fromEntries(contentSourcePaths.map((path) => [path, base])), ...changes }, finalTags,
});
const build = (gitFacts?: GitFacts): SiteTree => {
  const inputs: BuildInputs = {
    providers: [...pageProviders, ...contentProviders], tokenStylesheet: "", siteStylesheet: "main { margin: 0; }", marketingSitemap, gitFacts,
  };
  return buildSite(inputs);
};
const tree = build(facts());
const manifestOf = (site: SiteTree) => JSON.parse(site.get("manifest.json")!.toString()) as SiteManifest;
const manifest = manifestOf(tree);
const html = (address: string, site = tree) => site.get(pageFile(address))!.toString("utf8");
const main = (address: string, site = tree) => /<main\b[\s\S]*<\/main>/.exec(html(address, site))![0];
const text = (source: string) => source.replace(/<[^>]+>/g, " ")
  .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&")
  .replace(/\s+/g, " ");
const links = (source: string) => [...source.matchAll(/href="([^"]+)"/g)].map((match) => match[1].replace(/&amp;/g, "&"));
const external = (source: string) => links(source).filter((link) => link.startsWith("https://"));
const dates = (site: SiteTree) => Object.fromEntries(manifestOf(site).pages.map(({ address, lastmod }) => [address, lastmod]));

describe("content pages", () => {
  it("publishes 84 content pages and the not-found page", () => {
    const expected = [
      ...languages.flatMap((language) => ["help", "about", "updates"].map((kind) => `/${language}/${kind}/`)),
      ...languages.flatMap((language) => [`/${language}/guide/`, ...topics.map((topic) => `/${language}/guide/${topic}/`)]),
      "/404.html",
    ];
    expect(expected).toHaveLength(85);
    expect(manifest.pages.map(({ address }) => address)).toEqual(expected.sort());
  });

  it("has no pending guide languages", () => {
    expect(pendingGuideLanguages).toEqual([]);
    expect(Object.keys(guides).sort()).toEqual([...languages].sort());
  });

  it("links every version of a page to the others", () => {
    for (const page of manifest.pages.filter(({ kind }) => kind !== "not-found")) {
      const path = page.address.slice(4);
      expect(page.alternates, page.address).toEqual(languages.filter((language) => language !== page.language)
        .map((language) => ({ address: `/${language}/${path}`, language })));
      expect(html(page.address)).toContain(`hreflang="x-default" href="https://todayweather.ai/en/${path}"`);
    }
  });

  it("passes the site checks with both catalogs' keys", () => {
    expect(checkTree(tree, { catalogKeys: [...catalogKeys, ...webCatalogKeys], marketingSitemap })).toEqual([]);
  });

  it("has one main heading, a description and ordered headings on each page", () => {
    for (const { address, title, description } of manifest.pages) {
      const levels = [...main(address).matchAll(/<h([1-6])\b/g)].map((match) => Number(match[1]));
      expect(levels.filter((level) => level === 1), address).toHaveLength(1);
      levels.forEach((level, index) => expect(level - (levels[index - 1] ?? 0), address).toBeLessThanOrEqual(1));
      expect(title).not.toBe(description);
    }
    const guidePages = manifest.pages.filter(({ kind }) => kind === "guide");
    expect(new Set(guidePages.map(({ description }) => description)).size).toBe(56);
  });

  it("needs complete Git facts, while pages without content sources need none", () => {
    expect(() => build()).toThrow(/git facts/i);
    const path = contentSourcePaths[0];
    const { [path]: _removed, ...sourceInstants } = facts().sourceInstants;
    expect(() => build({ ...facts(), sourceInstants })).toThrow(path);
    expect(() => build(facts({ [path]: "2026-12-01" }))).toThrow(path);
    expect(() => build(facts({}, [{ name: "ios/v2.2.0-rc.1", instant: base }]))).toThrow(/ios\/v2\.2\.0-rc\.1/);
    expect(() => buildSite({ providers: pageProviders, tokenStylesheet: "", siteStylesheet: "", marketingSitemap })).not.toThrow();
  });

  it("builds the same bytes from the same facts", () => {
    const again = build(facts());
    expect([...again.keys()]).toEqual([...tree.keys()]);
    for (const [file, bytes] of again) expect(bytes.equals(tree.get(file)!), file).toBe(true);
  });
});

describe("guides", () => {
  it.each(languages)("links the eight %s guides from their index and back", (language) => {
    const index = main(`/${language}/guide/`);
    expect(links(index)).toEqual(topics.map((topic) => `/${language}/guide/${topic}/`));
    for (const topic of topics) {
      const address = `/${language}/guide/${topic}/`;
      const { title } = manifest.pages.find((page) => page.address === address)!;
      expect(text(index)).toContain(title.replace(/\s+/g, " "));
      expect(links(main(address))).toContain(`/${language}/guide/`);
    }
  });

  it.each(languages)("gives the %s index the name that its links use", (language) => {
    expect(guides[language].index.title).toBe(catalogs[language].sectionGuides);
  });

  it.each(languages)("gives each %s guide several sections of its own text", (language) => {
    for (const topic of topics) {
      const source = main(`/${language}/guide/${topic}/`);
      expect((source.match(/<h2\b/g) ?? []).length, topic).toBeGreaterThanOrEqual(4);
      expect(text(source).length, topic).toBeGreaterThan(language === "ko" || language === "ja" ? 900 : 1800);
    }
  });

  // A missing paragraph, list item or table row is easy to overlook in a translation.
  const shape = (block: Block): string => {
    if (typeof block === "string") return "text";
    if ("list" in block) return `list ${block.list.length}`;
    if ("steps" in block) return `steps ${block.steps.length}`;
    return `table ${block.table.head.length}x${block.table.rows.length}`;
  };
  it.each(added)("covers in %s what the English guides cover", (language) => {
    for (const topic of Object.keys(guides.en.topics) as (keyof typeof guides.en.topics)[]) {
      const [actual, expected] = [language, "en" as const].map((name) =>
        guides[name].topics[topic].sections.map(({ blocks }) => blocks.map(shape)));
      expect(actual, topic).toEqual(expected);
    }
  });

  it("gives each language its own text", () => {
    const owners = new Map<string, string>();
    for (const language of languages) {
      const strings = [guides[language].index, ...Object.values(guides[language].topics).flatMap(({ title, summary, sections }) =>
        [title, summary, ...sections.flatMap(({ heading, blocks }) => [heading, ...blocks])])]
        .flatMap((value) => JSON.stringify(value).match(/"(?:[^"\\]|\\.)*"/g)!).filter((value) => value.length > 30);
      for (const value of new Set(strings)) {
        expect(owners.get(value), value).toBeUndefined();
        owners.set(value, language);
      }
      if (language !== "ko" && language !== "en") {
        // The Korean step names in the warnings guide are explained terms.
        const page = topics.map((topic) => main(`/${language}/guide/${topic}/`)).join("").replace(/주의보|경보/g, "");
        expect(page, language).not.toMatch(/\p{Script=Hangul}/u);
      }
    }
  });

  it("keeps French punctuation and quotation marks on the line of their word", () => {
    for (const address of ["/fr/guide/", ...topics.map((topic) => `/fr/guide/${topic}/`)]) {
      expect(main(address).replace(/&#39;/g, "'"), address).not.toMatch(/ [:;?!»%]|« /);
    }
  });

  it("joins the two Spanish warning signs with the correct word", () => {
    expect(text(main("/es/guide/warnings/"))).toContain("Si sube el agua u oyes truenos");
  });

  const officialSources: Record<string, string[]> = {
    yesterday: ["https://www.data.go.kr/data/15084084/openapi.do", "https://www.visualcrossing.com/resources/documentation/weather-api/timeline-weather-api/"],
    "feels-like": ["https://data.kma.go.kr/climate/windChill/selectWindChillChart.do", "https://www.wpc.ncep.noaa.gov/html/heatindex_equation.shtml", "https://www.visualcrossing.com/resources/documentation/weather-api/timeline-weather-api/"],
    "fine-dust": ["https://www.airkorea.or.kr/web/dustForecast", "https://www.epa.gov/system/files/documents/2024-02/pm-naaqs-air-quality-index-fact-sheet.pdf", "https://aqs.epa.gov/aqsweb/documents/codetables/aqi_breakpoints.html"],
    "uv-index": ["https://data.kma.go.kr/data/lwi/lwiRltmList.do?pgmNo=635", "https://www.data.go.kr/data/15085288/openapi.do", "https://www.epa.gov/sunsafety/uv-index-scale-0", "https://www.visualcrossing.com/resources/documentation/weather-api/timeline-weather-api/"],
    warnings: ["https://www.weather.go.kr/w/special-report/overall.do", "https://www.weather.go.kr/w/forecast/guide/standard.do", "https://www.data.go.kr/data/15000415/openapi.do"],
    precipitation: ["https://www.data.go.kr/data/15084084/openapi.do", "https://www.visualcrossing.com/resources/documentation/weather-api/timeline-weather-api/"],
    "data-sources": ["https://www.data.go.kr/data/15084084/openapi.do", "https://www.data.go.kr/data/15059468/openapi.do", "https://www.data.go.kr/data/15000415/openapi.do", "https://www.data.go.kr/data/15085288/openapi.do", "https://www.data.go.kr/data/15073861/openapi.do", "https://www.data.go.kr/data/15012688/openapi.do", "https://www.visualcrossing.com/resources/documentation/weather-api/timeline-weather-api/"],
    widgets: ["https://support.apple.com/en-us/118610", "https://support.google.com/android/answer/9450271"],
  };
  it.each(languages)("names the same official sources in each %s guide", (language) => {
    for (const topic of topics) {
      expect(external(main(`/${language}/guide/${topic}/`)), topic).toEqual(officialSources[topic]);
    }
  });

  const rowsOf = (address: string) => [...main(address).matchAll(/<table\b[\s\S]*?<\/table>/g)].map(([table]) =>
    [...table.matchAll(/<tr>\s*<th scope="row">([^<]+)<\/th>\s*<td>([^<]+)<\/td>\s*<\/tr>/g)].map((match) => [match[1], match[2]]));
  const orMore: Record<Language, (value: string) => string> = {
    ko: (value) => `${value} 이상`, en: (value) => `${value} or more`, ja: (value) => `${value}以上`, de: (value) => `ab ${value}`,
    fr: (value) => `${value} ou plus`, pt: (value) => `${value} ou mais`, es: (value) => `${value} o más`,
  };
  const grades = {
    airkorea: ["good", "moderate", "unhealthy", "veryUnhealthy"],
    airnow: ["good", "moderate", "sensitive", "unhealthy", "veryUnhealthy", "hazardous"],
  } as const;
  const dots = { pm10: ["0–54", "55–154", "155–254", "255–354", "355–424"], pm25: ["0.0–12.0", "12.1–35.4", "35.5–55.4", "55.5–150.4", "150.5–250.4"] };
  const commas = { pm10: dots.pm10, pm25: ["0,0–12,0", "12,1–35,4", "35,5–55,4", "55,5–150,4", "150,5–250,4"] };
  const airRows: Record<Language, [keyof typeof grades, Record<"pm10" | "pm25", string[]>, string, string]> = {
    ko: ["airkorea", { pm10: ["0–30", "31–80", "81–150"], pm25: ["0–15", "16–35", "36–75"] }, "151", "76"],
    en: ["airnow", dots, "425", "250.5"], ja: ["airnow", dots, "425", "250.5"],
    de: ["airnow", commas, "425", "250,5"], fr: ["airnow", commas, "425", "250,5"],
    pt: ["airnow", commas, "425", "250,5"], es: ["airnow", commas, "425", "250,5"],
  };
  it.each(languages)("prints the %s grade ranges as a reader of that language writes them", (language) => {
    const [standard, ranges, pm10, pm25] = airRows[language];
    const names = grades[standard].map((grade) => web[language][`air.grade.${grade}`]);
    const table = (values: string[]) => names.map((name, index) => [name, values[index]]);
    expect(rowsOf(`/${language}/guide/fine-dust/`)).toEqual([
      table([...ranges.pm10, orMore[language](pm10)]), table([...ranges.pm25, orMore[language](pm25)]),
    ]);
  });

  const uvNames: Record<Language, string[]> = {
    ko: ["낮음", "보통", "높음", "매우 높음", "위험"], en: ["Low", "Moderate", "High", "Very high", "Hazard"],
    ja: ["低い", "普通", "高い", "非常に高い", "危険"], de: ["Niedrig", "Mäßig", "Hoch", "Sehr hoch", "Gefährlich"],
    fr: ["Faible", "Modéré", "Élevé", "Très élevé", "Dangereux"], pt: ["Baixo", "Moderado", "Alto", "Muito alto", "Perigoso"],
    es: ["Bajo", "Moderado", "Alto", "Muy alto", "Peligroso"],
  };
  it.each(languages)("prints the five UV levels in %s", (language) => {
    const values = ["0–2", "3–5", "6–7", "8–10", orMore[language]("11")];
    expect(rowsOf(`/${language}/guide/uv-index/`)).toEqual([uvNames[language].map((name, index) => [name, values[index]])]);
  });

  const olderScale: Record<Exclude<Language, "ko">, [string, string, string]> = {
    en: ["older US scale", "not the current US AQI", "9.0 µg/m³"],
    ja: ["米国の以前の基準", "現在の米国AQIとは異なります", "9.0µg/m³"],
    de: ["ältere US-Skala", "nicht dem aktuellen US-Luftqualitätsindex", "9,0 µg/m³"],
    fr: ["ancienne échelle américaine", "pas à l'indice américain actuel", "9,0 µg/m³"],
    pt: ["escala antiga dos EUA", "não ao índice atual dos EUA", "9,0 µg/m³"],
    es: ["escala antigua de EE. UU.", "no al índice actual de EE. UU.", "9,0 µg/m³"],
  };
  it.each(Object.entries(olderScale))("calls the AirNow ranges the older scale in %s and says that EPA has changed it", (language, statements) => {
    const page = text(main(`/${language}/guide/fine-dust/`));
    for (const statement of [...statements, "2024"]) expect.soft(page).toContain(statement);
  });

  it("says in Korean that the ranges are for the daily average", () => {
    expect(text(main("/ko/guide/fine-dust/"))).toContain("하루 평균");
  });

  it.each(languages)("says that this %s site shows no air readings", (language) => {
    expect(text(main(`/${language}/guide/fine-dust/`))).toContain(noAir[language]);
  });
});

describe("screen names in the guides", () => {
  // Reviewed names of the shipped widgets. Android: values{,-ja,-de}/widget_{configuration,display}.xml. iPhone:
  // WeatherWidget/{en,ja}.lproj/Localizable.strings. The apps have no French, Portuguese or Spanish text and the
  // iPhone widget has no German text, so those readers see the English names.
  const iphone = ["Classic Color", "Morning Sky", "Temperature Curve"];
  const android = [
    "Current weather", "Forecast", "Clock and weather", "Air quality", "Classic Black", "Morning Paper", "Blue Hour",
    "Compare with yesterday", "Include yesterday", "Automatic · hourly", "Manual · tap to refresh",
  ];
  const widgetNames: Record<Exclude<Language, "ko">, string[]> = {
    en: [...iphone, ...android],
    ja: [
      "クラシックカラー", "朝の空", "気温グラフ", "時間別予報", "現在の天気", "天気予報", "時計と天気", "大気質", "クラシックブラック", "モーニングペーパー", "ブルーアワー",
      "昨日の気温と比較", "昨日を含める", "自動 · 1時間ごと", "手動 · タップで更新",
    ],
    de: [
      ...iphone, "Hourly forecast", "Aktuelles Wetter", "Vorhersage", "Uhr und Wetter", "Luftqualität", "Klassisch Schwarz", "Morgenpapier", "Blaue Stunde",
      "Mit gestern vergleichen", "Gestern einbeziehen", "Automatisch · stündlich", "Manuell · per Tastendruck",
    ],
    fr: [...iphone, "Hourly forecast", ...android], pt: [...iphone, "Hourly forecast", ...android], es: [...iphone, "Hourly forecast", ...android],
  };
  it.each(Object.entries(widgetNames))("names the widgets, styles and settings in %s as the apps do", (language, names) => {
    const page = text(main(`/${language}/guide/widgets/`));
    for (const name of names) expect.soft(page).toContain(name);
  });

  const englishNames: Record<"fr" | "pt" | "es", string> = {
    fr: "Les applications mobiles n'existent pas en français",
    pt: "Os aplicativos para celular não têm versão em português",
    es: "Las aplicaciones móviles no están en español",
  };
  it.each(Object.entries(englishNames))("explains the English names in %s", (language, statement) => {
    expect(text(main(`/${language}/guide/widgets/`))).toContain(statement);
  });

  const iphoneNames = {
    de: "Auf einem deutsch eingestellten iPhone erscheinen die Namen dieser Widgets auf Englisch.",
    fr: "Sur un iPhone réglé en français, les noms de ces widgets apparaissent en anglais.",
    pt: "Em um iPhone configurado em português, os nomes desses widgets aparecem em inglês.",
    es: "En un iPhone configurado en español, los nombres de estos widgets aparecen en inglés.",
  };
  it.each(Object.entries(iphoneNames))("explains the English iPhone names in %s before the Android steps", (language, statement) => {
    const [iphoneSteps] = guides[language as keyof typeof iphoneNames].topics.widgets.sections;
    expect(iphoneSteps.blocks.join(" ")).toContain(statement);
  });

  it.each(added)("quotes the WebApp in %s", (language) => {
    const catalog = web[language];
    const yesterday = text(main(`/${language}/guide/yesterday/`));
    for (const key of ["weather.yesterday.same", "weather.yesterday.none"] as const) expect.soft(yesterday).toContain(catalog[key]);
    const warnings = text(main(`/${language}/guide/warnings/`));
    for (const key of ["nav.warnings", "warnings.unverified"] as const) expect.soft(warnings).toContain(catalog[key]);
    expect.soft(text(main(`/${language}/guide/fine-dust/`))).toContain(catalog["air.standard.airnow"]);
  });
});

const noAir: Record<Language, string> = {
  ko: "이 웹사이트에는 대기질 수치를 표시하지 않습니다",
  en: "This website shows no air quality readings",
  ja: "このウェブサイトでは大気質の数値を表示していません",
  de: "Auf dieser Website werden keine Luftqualitätswerte angezeigt",
  fr: "Ce site web n'affiche aucune mesure de la qualité de l'air",
  pt: "Este site não mostra medições da qualidade do ar",
  es: "Este sitio web no muestra mediciones de la calidad del aire",
};

describe("precipitation guides", () => {
  const facts: Record<Language, string[]> = {
    en: [
      "“About” in front of an amount means that it is approximate. An amount without “about” is not necessarily exact.",
      "When a chart cell in the web app or the mobile apps shows an amount, it is a single number without these words.",
      "A three-hour column usually adds up the amounts of its hours.",
      "Korea, chance: the highest chance of any three-hour period in that day, as far ahead as the short-term forecast goes. Today's chance also counts periods that have already passed.",
      "Korea, amount for today, tomorrow and the day after: the total of the periods that have data.",
      "Korea, today, once it has rained: the mobile apps show the amount observed so far. The web app shows the forecast total for the whole day.",
      "Korea, later days: the apps show no daily amount, even when they show a chance. Further ahead they show neither. This does not mean that it will stay dry.",
      "Outside Korea: the chance and the amount are Visual Crossing's own values for the whole day.",
      "Sometimes the Korean forecast gives amounts for six hours at a time. These periods overlap, so adding them would count the same rain twice. The apps then show no forecast amount for that day.",
      "Example for a day in Korea: the periods have chances of 10%, 20%, 60% and 30%, so the day shows 60%.",
    ],
    ko: [
      "강수량 앞의 ‘약’은 어림한 값이라는 뜻입니다. ‘약’이 없다고 해서 꼭 정확한 값인 것은 아닙니다.",
      "웹 앱과 모바일 앱의 차트 칸에 강수량이 나올 때는 이런 말 없이 숫자 하나만 나옵니다.",
      "3시간 칸은 보통 각 시간의 강수량을 더한 값입니다.",
      "국내 지역의 강수확률: 단기예보가 나오는 날까지는 그날 3시간 단위 확률 중 가장 높은 값입니다. 오늘 확률에는 이미 지난 시간대도 들어갑니다.",
      "국내 지역의 오늘·내일·모레 강수량: 자료가 있는 시간대의 강수량을 더한 값입니다.",
      "국내 지역에 오늘 이미 비가 왔을 때: 모바일 앱에는 지금까지 관측된 강수량이, 웹 앱에는 하루 전체의 예보 합계가 나옵니다.",
      "국내 지역의 그 이후 날짜: 강수확률이 나오더라도 하루 강수량은 나오지 않습니다. 더 먼 날짜에는 둘 다 나오지 않습니다. 비가 오지 않는다는 뜻은 아닙니다.",
      "해외 지역: 하루 강수확률과 강수량은 Visual Crossing이 하루 단위로 제공하는 값입니다.",
      "국내 예보의 강수량이 6시간 단위로 나올 때도 있습니다. 이 시간대는 서로 겹치므로 더하면 같은 비를 두 번 세게 됩니다. 그래서 이때는 그날의 예상 강수량을 표시하지 않습니다.",
      "국내 지역을 예로 들어 하루의 시간대별 확률이 10%, 20%, 60%, 30%라면 그날은 60%로 나옵니다.",
    ],
    ja: [
      "降水量の前の「約」は、おおよその値という意味です。「約」がなくても、正確な値とは限りません。",
      "ウェブアプリとモバイルアプリのグラフの欄に降水量が出るときは、こうした表記はなく、数値が1つだけ表示されます。",
      "3時間の欄は通常、各1時間の降水量を合計した値です。",
      "韓国の降水確率：短期予報が出ている日までは、その日の3時間ごとの確率のうち最も高い値です。今日の確率には、すでに過ぎた時間帯も含まれます。",
      "韓国の今日・明日・明後日の降水量：データがある時間帯の降水量を合計した値です。",
      "韓国で今日すでに雨が降ったとき：モバイルアプリにはこれまでに観測された降水量が、ウェブアプリには1日全体の予報の合計が表示されます。",
      "韓国のそれより先の日：降水確率が表示されていても、1日の降水量は表示されません。さらに先の日には、どちらも表示されません。雨が降らないという意味ではありません。",
      "韓国以外の地域：1日の降水確率と降水量は、Visual Crossingが1日単位で提供する値です。",
      "韓国の予報では、降水量が6時間単位になることがあります。その時間帯は互いに重なっているため、足し合わせると同じ雨を二重に数えてしまいます。この場合、その日の予想降水量は表示しません。降水確率は表示されます。",
      "韓国のある日の例：時間帯ごとの確率が10%、20%、60%、30%なら、その日は60%と表示されます。",
    ],
    de: [
      "Steht „ca.“ vor einer Menge, ist sie ein ungefährer Wert. Fehlt „ca.“, ist die Menge nicht unbedingt exakt.",
      "Steht in einem Diagrammfeld der Web-App oder der mobilen Apps eine Menge, ist es nur eine einzelne Zahl ohne diese Zusätze.",
      "Eine Drei-Stunden-Spalte summiert in der Regel die Mengen der einzelnen Stunden.",
      "Südkorea, Wahrscheinlichkeit: der höchste Wert aller Drei-Stunden-Abschnitte des Tages, soweit die Kurzfristvorhersage reicht. Für heute zählen auch Abschnitte mit, die schon vorbei sind.",
      "Südkorea, Menge für heute, morgen und übermorgen: die Summe der Abschnitte, für die Daten vorliegen.",
      "Südkorea, heute, wenn es schon geregnet hat: Die mobilen Apps zeigen die bisher gemessene Menge. Die Web-App zeigt die vorhergesagte Summe für den ganzen Tag.",
      "Südkorea, spätere Tage: Die Apps zeigen keine Tagesmenge, auch wenn eine Wahrscheinlichkeit angegeben ist. Noch weiter im Voraus fehlt beides. Das heißt nicht, dass es trocken bleibt.",
      "Außerhalb Südkoreas: Wahrscheinlichkeit und Menge sind die Werte, die Visual Crossing selbst für den ganzen Tag angibt.",
      "Manchmal gibt die koreanische Vorhersage Mengen für jeweils sechs Stunden an. Diese Zeiträume überschneiden sich, beim Addieren würde derselbe Regen also doppelt gezählt. Die Apps zeigen dann für diesen Tag keine vorhergesagte Menge. Die Wahrscheinlichkeit bleibt sichtbar.",
      "Beispiel für einen Tag in Südkorea: Die Abschnitte haben Wahrscheinlichkeiten von 10 %, 20 %, 60 % und 30 %. Für den Tag werden dann 60 % angezeigt.",
    ],
    fr: [
      "La mention « env. » devant une quantité signifie qu'elle est approximative. Sans cette mention, une quantité n'est pas forcément exacte.",
      "Lorsqu'une case de graphique de l'application web ou des applications mobiles affiche une quantité, c'est un seul nombre, sans ces mentions.",
      "Une colonne de trois heures additionne en général les quantités de chaque heure.",
      "Corée du Sud, probabilité : la plus élevée de toutes les tranches de trois heures de la journée, aussi loin que vont les prévisions à court terme. Pour aujourd'hui, les tranches déjà passées comptent aussi.",
      "Corée du Sud, quantité pour aujourd'hui, demain et après-demain : le total des tranches pour lesquelles il existe des données.",
      "Corée du Sud, aujourd'hui, s'il a déjà plu : les applications mobiles affichent la quantité mesurée jusqu'ici. L'application web affiche le total prévu pour toute la journée.",
      "Corée du Sud, jours suivants : les applications n'affichent pas de quantité pour la journée, même quand une probabilité est indiquée. Plus loin encore, elles n'affichent ni l'une ni l'autre. Cela ne veut pas dire qu'il fera sec.",
      "Hors de Corée du Sud : la probabilité et la quantité sont les valeurs que Visual Crossing donne pour la journée entière.",
      "Il arrive que les prévisions coréennes donnent des quantités par tranches de six heures. Ces tranches se chevauchent : les additionner compterait deux fois la même pluie. Les applications n'affichent alors aucune quantité prévue pour ce jour-là. La probabilité reste affichée.",
      "Exemple pour une journée en Corée du Sud : si les tranches ont des probabilités de 10 %, 20 %, 60 % et 30 %, la journée affiche 60 %.",
    ],
    pt: [
      "A indicação “aprox.” antes de uma quantidade significa que ela é aproximada. Sem “aprox.”, a quantidade não é necessariamente exata.",
      "Quando uma célula de gráfico do app web ou dos aplicativos para celular mostra uma quantidade, é um único número, sem essas indicações.",
      "Uma coluna de três horas geralmente soma as quantidades de cada hora.",
      "Coreia do Sul, probabilidade: a maior entre todos os períodos de três horas do dia, até onde vai a previsão de curto prazo. A de hoje também conta os períodos que já passaram.",
      "Coreia do Sul, quantidade de hoje, amanhã e depois de amanhã: o total dos períodos que têm dados.",
      "Coreia do Sul, hoje, se já choveu: os aplicativos para celular mostram a quantidade medida até agora. O app web mostra o total previsto para o dia inteiro.",
      "Coreia do Sul, dias seguintes: os aplicativos não mostram a quantidade do dia, mesmo quando mostram a probabilidade. Mais adiante, não mostram nenhuma das duas. Isso não quer dizer que não vai chover.",
      "Fora da Coreia do Sul: a probabilidade e a quantidade são os valores que a própria Visual Crossing informa para o dia inteiro.",
      "Às vezes, a previsão coreana traz quantidades para períodos de seis horas. Esses períodos se sobrepõem, e somá-los contaria a mesma chuva duas vezes. Nesse caso, os aplicativos não mostram a quantidade prevista para aquele dia. A probabilidade continua aparecendo.",
      "Exemplo de um dia na Coreia do Sul: se os períodos têm probabilidades de 10%, 20%, 60% e 30%, o dia mostra 60%.",
    ],
    es: [
      "La indicación “aprox.” delante de una cantidad significa que es aproximada. Sin “aprox.”, la cantidad no es necesariamente exacta.",
      "Cuando una casilla de un gráfico de la aplicación web o de las aplicaciones móviles muestra una cantidad, es un solo número, sin esas indicaciones.",
      "Una columna de tres horas suele sumar las cantidades de cada hora.",
      "Corea del Sur, probabilidad: la más alta de todos los tramos de tres horas del día, hasta donde llega la previsión a corto plazo. La de hoy también cuenta los tramos que ya han pasado.",
      "Corea del Sur, cantidad de hoy, mañana y pasado mañana: el total de los tramos que tienen datos.",
      "Corea del Sur, hoy, si ya ha llovido: las aplicaciones móviles muestran la cantidad medida hasta el momento. La aplicación web muestra el total previsto para todo el día.",
      "Corea del Sur, días posteriores: las aplicaciones no muestran la cantidad del día, aunque muestren la probabilidad. Más adelante no muestran ninguna de las dos. Eso no significa que no vaya a llover.",
      "Fuera de Corea del Sur: la probabilidad y la cantidad son los valores que la propia Visual Crossing da para todo el día.",
      "A veces, la previsión coreana da cantidades para tramos de seis horas. Esos tramos se solapan, así que al sumarlos se contaría dos veces la misma lluvia. En ese caso, las aplicaciones no muestran la cantidad prevista para ese día. La probabilidad sí aparece.",
      "Ejemplo de un día en Corea del Sur: si los tramos tienen probabilidades del 10 %, 20 %, 60 % y 30 %, el día muestra un 60 %.",
    ],
  };
  // Each of these promised a daily total, no chance, or a label where the apps show something else.
  const tooBroad: Record<Language, string[]> = {
    en: ["the amounts of the hours are added together", "days covered by the short-term forecast", "no daily chance or amount", "one representative value and put", "when it includes such an hour"],
    ko: ["3시간 칸은 각 시간의", "국내 지역의 단기예보 기간", "하루 강수확률과 강수량이 나오지 않습니다", "대표하는 값 하나를 고르고", "이런 시간이 들어 있는 예보 합계"],
    ja: ["3時間の欄は、各", "短期予報の期間", "1日の降水確率と降水量は表示されません", "代表する値を1つ表示し", "このような時間を含む予報の合計"],
    de: ["Spalte summiert die Mengen", "Tage der Kurzfristvorhersage", "weder eine Wahrscheinlichkeit noch eine Tagesmenge", "repräsentativen Wert und setzen", "Enthält eine vorhergesagte Summe"],
    fr: ["additionne les quantités", "jours couverts par les prévisions à court terme", "ni probabilité ni quantité pour la journée", "une seule valeur représentative, précédée", "lorsqu'il comprend une telle heure"],
    pt: ["coluna de três horas soma", "dias da previsão de curto prazo", "não mostram a probabilidade nem a quantidade", "um valor representativo com", "quando inclui uma hora assim"],
    es: ["columna de tres horas suma ", "días de la previsión a corto plazo", "no muestran la probabilidad ni la cantidad", "un valor representativo con", "cuando incluye una hora así"],
  };
  it.each(languages)("limits each daily rule to the days and apps that follow it in %s", (language) => {
    const page = text(main(`/${language}/guide/precipitation/`));
    for (const fact of facts[language]) expect.soft(page).toContain(fact);
    for (const claim of tooBroad[language]) expect.soft(page).not.toContain(claim);
  });

  it.each(languages)("quotes the amounts of the WebApp's precipitation list in %s", (language) => {
    const page = text(main(`/${language}/guide/precipitation/`));
    const catalog = web[language];
    const upperLimit = catalog["amount.atMost"].replace("{value}", "1").replace("{unit}", "mm");
    for (const label of [catalog["weather.precipitation.title"], upperLimit, "30~50 mm"]) expect.soft(page).toContain(label);
    const about = catalog["amount.about"].split("{value}")[0].trim().replace(".", "\\.");
    expect.soft(page).toMatch(new RegExp(`[‘“„「«] ?${about} ?[’”“」»]`));
  });
});

// These checks read the rules of the built stylesheet as text and compare them with the tables they are written for.
// They don't apply the rules: widths and line breaks are measured in a browser.
describe("table styles", () => {
  const seoul = cityOf("seoul");
  const dry = answerFor(seoul);
  for (const row of [...dry.short, ...dry.shortest, ...dry.midData.dailyData]) {
    for (const key of ["pop", "rn1", "r06", "s06"]) delete row[key];
  }
  const site = buildSite({
    providers: [...pageProviders, cityProvider([seoul], viewsOf([[seoul, dry]])), ...contentProviders],
    tokenStylesheet: "", siteStylesheet: readFileSync(new URL("./styles/site.css", import.meta.url), "utf8"),
    marketingSitemap, gitFacts: facts(),
  });
  const stylesheets = [...site.keys()].filter((path) => path.endsWith(".css"));
  const css = site.get(stylesheets[0])!.toString();
  const declarations = (selector: string) => [...css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter(([, selectors]) => selectors.split(",\n").some((part) => part.trim() === selector))
    .flatMap(([, , body]) => body.split(";").map((line) => line.trim()).filter(Boolean));
  const tablesOf = (address: string) => main(address, site).match(/<table\b[\s\S]*?<\/table>/g) ?? [];
  const cellsOf = (table: string) => [...new Set((table.match(/<tr>[\s\S]*?<\/tr>/g) ?? [])
    .map((row) => (row.match(/<t[hd]\b/g) ?? []).join(" ")))];
  const readings = "table:not(.city-table) th:first-child:nth-last-child(3)";
  const temperatures = "table:not(.city-table) tbody th:first-child:nth-last-child(3)";

  it.each(languages)("writes the %s feels-like examples as rows that the three-column rules select", (language) => {
    const tables = tablesOf(`/${language}/guide/feels-like/`);
    expect(tables).toEqual([expect.stringMatching(/^<table>/)]);
    expect(tables.map(cellsOf)).toEqual([["<th <th <th", "<th <td <td"]]);
    const rows = /<th scope="row">[−\d]+[\s\u00a0]?(°C|℃)<\/th><td>[^<]+<\/td><td>[−\d]+[\s\u00a0]?(°C|℃)<\/td>/g;
    expect(tables.join("").match(rows)).toHaveLength(5);
  });

  it("lets three guide columns share a phone's width and breaks their text between words", () => {
    for (const selector of [readings, `${readings} ~ *`]) {
      expect.soft(declarations(selector), selector).toEqual(expect.arrayContaining([
        "min-width: 0", "padding-inline: clamp(var(--tw-space-1), 5vw - .75rem, var(--tw-space-4))", "overflow-wrap: break-word",
      ]));
    }
  });

  it("keeps each temperature with its sign and unit on one line", () => {
    for (const selector of [temperatures, `${temperatures} ~ :last-child`]) {
      expect.soft(declarations(selector), selector).toContain("white-space: nowrap");
    }
  });

  it("keeps the minimum width of grade ranges for the two-column guide tables", () => {
    expect(declarations(".site-main td")).toContain("min-width: 8.75rem");
    for (const language of languages) {
      const tables = topics.filter((topic) => topic !== "feels-like").flatMap((topic) => tablesOf(`/${language}/guide/${topic}/`));
      expect(tables.map(cellsOf), language).toEqual(Array(4).fill(["<th <th", "<th <td"]));
    }
  });

  it("keeps city tables out of the guide rules, also a dry forecast of three columns", () => {
    const tables = tablesOf("/ko/weather/seoul/");
    expect(tables.map((table) => cellsOf(table)[0])).toEqual(["<th <th <th", "<th <th <th <th"]);
    for (const table of tables) expect(table).toMatch(/^<table class="city-table">/);
    expect(declarations(".site-main .city-table td")).toContain("min-width: 0");
    const threeColumns = css.match(/[^,{}]*nth-last-child\(3\)/g) ?? [];
    for (const selector of threeColumns) expect(selector).toContain("table:not(.city-table) ");
  });

  it("names one stylesheet by its bytes on every page", () => {
    const path = `site-assets/${createHash("sha256").update(css).digest("hex").slice(0, 12)}/site.css`;
    expect(stylesheets).toEqual([path]);
    for (const [name, bytes] of site) {
      if (name.endsWith(".html")) expect(bytes.toString().match(/[^"]*site\.css/g), name).toEqual([`/${path}`]);
    }
  });
});

describe("help", () => {
  it.each(languages)("renders all WebApp help text in %s once and links to about", (language) => {
    const source = main(`/${language}/help/`);
    const page = text(source);
    const catalog = web[language];
    const keys = (Object.keys(catalog) as (keyof typeof ko)[]).filter((key) => key.startsWith("help."));
    expect(keys).toHaveLength(23);
    for (const key of keys) {
      const expected = catalog[key].replace("{source}", catalog["air.source"]).replace("{disclaimer}", catalog["air.disclaimer"]);
      expect(page.split(expected.replace(/\s+/g, " ")).length - 1, key).toBeGreaterThanOrEqual(1);
    }
    expect((source.match(/<h2\b/g) ?? [])).toHaveLength(8);
    expect(source).not.toMatch(/&amp;(?:amp|#39|quot|lt|gt);/);
    expect(external(source)).toEqual(["https://app.todayweather.ai/", "https://earth.nullschool.net/"]);
    expect(links(source)).toContain(`/${language}/about/`);
    expect(page).toContain(noAir[language]);
    for (const key of Object.keys(catalog).filter((name) => name.startsWith("privacy.ads."))) {
      expect(page).not.toContain(catalog[key as keyof typeof ko]);
    }
  });
});

describe("about", () => {
  const notGovernment: Record<Language, string> = {
    ko: "정부기관이 아닙니다", en: "is not a government service", ja: "政府機関のサービスではありません",
    de: "ist kein staatlicher Dienst", fr: "n'est pas un service public", pt: "não é um serviço do governo", es: "no es un servicio gubernamental",
  };
  const noWarnings: Record<Language, string> = {
    ko: "공식 기상특보가 실리지 않습니다", en: "carry no official weather warnings", ja: "公式の警報・注意報は掲載していません",
    de: "enthalten keine amtlichen Wetterwarnungen", fr: "ne contiennent aucune vigilance météo officielle",
    pt: "não trazem alertas meteorológicos oficiais", es: "no incluyen avisos meteorológicos oficiales",
  };

  const airCondition: Record<Language, string> = {
    ko: "대기질은 출처가 실제로 제공했고 이 웹사이트에 표시해도 되는 경우에만 보여 드립니다.",
    en: "Air quality is shown here only when its source supplied it and it may be shown on this website.",
    ja: "大気質を掲載するのは、出典元がデータを提供し、かつこのウェブサイトでの表示が認められている場合に限ります。",
    de: "Luftqualitätswerte erscheinen hier nur, wenn die Quelle sie geliefert hat und sie auf dieser Website gezeigt werden dürfen.",
    fr: "La qualité de l'air n'apparaît ici que si la source a fourni la mesure et si celle-ci peut être affichée sur ce site.",
    pt: "A qualidade do ar só aparece aqui quando a fonte forneceu a medição e ela pode ser exibida neste site.",
    es: "La calidad del aire solo aparece aquí cuando la fuente ha proporcionado la medición y esta se puede mostrar en este sitio web.",
  };

  it.each(languages)("says in %s when air quality may appear, next to the current state", (language) => {
    expect(text(main(`/${language}/about/`))).toMatch(new RegExp(`${noAir[language]}[.。] ?${airCondition[language].replaceAll(".", "\\.")}`));
  });

  it.each(languages)("states the operator, contact, status, credits and limits in %s", (language) => {
    const source = main(`/${language}/about/`);
    const page = text(source);
    expect(page).toContain("주식회사 플라잉");
    if (language !== "ko") expect(source).toContain('<span lang="ko">주식회사 플라잉</span>');
    expect(links(source)).toContain("mailto:todayweather@wizardfactory.net");
    for (const statement of [notGovernment, noWarnings, noAir]) expect(page).toContain(statement[language]);
    expect(page).toContain(web[language]["air.source"]);
    expect(page).toContain(web[language]["air.disclaimer"]);
    expect(external(source)).toEqual([
      "https://www.weather.go.kr/", "https://www.airkorea.or.kr/", "https://www.data.go.kr/data/15012688/openapi.do",
      "https://www.visualcrossing.com/", "https://developers.google.com/maps/documentation/air-quality/overview",
      "https://openweathermap.org/api/air-pollution",
    ]);
  });
});

describe("source links", () => {
  it("uses only public HTTPS pages", () => {
    for (const [id, value] of Object.entries(sourceUrls)) {
      const url = new URL(value);
      expect(url.protocol, id).toBe("https:");
      expect(url.username + url.password + url.hash, id).toBe("");
      expect(url.hostname, id).not.toMatch(/^apis?\.|^apihub\.|(?:^|\.)example\.|\.invalid$/);
      expect([...url.searchParams.keys()].filter((name) => /key|token|secret/i.test(name)), id).toEqual([]);
    }
    const published = new Set(manifest.pages.flatMap(({ address }) => external(main(address))));
    expect([...published].sort()).toEqual(Object.values(sourceUrls).sort());
  });
});

describe("updates", () => {
  const entries = (site: SiteTree, language: Language) =>
    [...main(`/${language}/updates/`, site).matchAll(/<li>\s*<strong>([^<]+)<\/strong>\s*<time datetime="([^"]+)">([^<]+)<\/time>/g)]
      .map((match) => match.slice(1));

  it.each([
    ["ko", "2026년 11월 11일"], ["en", "November 11, 2026"], ["ja", "2026年11月11日"], ["de", "11. November 2026"],
    ["fr", "11 novembre 2026"], ["pt", "11 de novembro de 2026"], ["es", "11 de noviembre de 2026"],
  ] as const)("lists the releases in %s, newest first, with their Korean dates", (language, date) => {
    expect(entries(tree, language)).toEqual([
      ["iOS 2.1.0", "2026-11-20", expect.any(String)],
      ["Android 2.0.0", "2026-11-11", date],
    ]);
  });

  it("orders unsorted facts itself", () => {
    expect(entries(build(facts({}, [...tags].reverse())), "en").map(([name]) => name)).toEqual(["iOS 2.1.0", "Android 2.0.0"]);
  });

  it("says that there are no final releases instead of showing samples", () => {
    const site = build(facts({}, []));
    for (const language of languages) {
      expect(entries(site, language)).toEqual([]);
      expect(main(`/${language}/updates/`, site)).toContain('class="empty-releases"');
      expect(dates(site)[`/${language}/updates/`]).toBe(base);
    }
  });

  it("moves lastmod to a tag later than the page", () => {
    const site = build(facts({}, [{ name: "ios/v2.2.0", instant: "2026-12-05T09:00:00+09:00" }, ...tags]));
    expect(entries(site, "en")).toHaveLength(3);
    expect(dates(site)["/en/updates/"]).toBe("2026-12-05T00:00:00Z");
    expect({ ...dates(site), ...updatesDates(tree) }).toEqual(dates(tree));
  });

  it("keeps lastmod for an added tag older than the sources", () => {
    const site = build(facts({}, [...tags, { name: "android/v2.0.1", instant: "2026-11-15T00:00:00Z" }]));
    expect(entries(site, "en")).toHaveLength(3);
    expect(dates(site)["/en/updates/"]).toBe(base);
  });

  it("keeps lastmod for an added tag between the sources and the newest tag", () => {
    const newest = { name: "ios/v2.2.0", instant: "2026-12-10T00:00:00Z" };
    const between = { name: "android/v2.2.0", instant: "2026-12-05T00:00:00Z" };
    const before = build(facts({}, [newest, ...tags]));
    const after = build(facts({}, [newest, between, ...tags]));
    expect(entries(after, "en")).toHaveLength(entries(before, "en").length + 1);
    expect(dates(before)["/en/updates/"]).toBe(newest.instant);
    expect(dates(after)["/en/updates/"]).toBe(newest.instant);
  });
});

const updatesDates = (site: SiteTree) =>
  Object.fromEntries(Object.entries(dates(site)).filter(([address]) => address.endsWith("/updates/")));

describe("lastmod sources", () => {
  const later = "2026-12-20T00:00:00Z";
  const moved = (path: string) => Object.entries(dates(build(facts({ [path]: later }))))
    .filter(([, lastmod]) => lastmod === later).map(([address]) => address).sort();
  const all = (kind: string) => languages.map((language) => `/${language}/${kind}/`).sort();

  it.each([
    ["landing/site/content/ko/guide/uv-index.ts", ["/ko/guide/", "/ko/guide/uv-index/"]],
    ["landing/site/content/en/guide-index.ts", ["/en/guide/"]],
    ["landing/site/content/ja/about.ts", ["/ja/about/"]],
    ["landing/site/content/de/help.ts", ["/de/help/"]],
    ["landing/site/content/fr/updates.ts", ["/fr/updates/"]],
    ["landing/site/content/fr/guide/precipitation.ts", ["/fr/guide/", "/fr/guide/precipitation/"]],
    ["landing/site/content/ja/guide-index.ts", ["/ja/guide/"]],
    ["web/src/i18n/es.ts", ["/es/about/", "/es/guide/fine-dust/", "/es/help/"]],
    ["web/src/i18n/ko.ts", ["/ko/about/", "/ko/guide/fine-dust/", "/ko/help/"]],
    ["landing/site/catalogs/ko.ts", ["/ko/about/", ...topics.map((topic) => `/ko/guide/${topic}/`)].sort()],
    ["landing/site/catalogs/en.ts", ["/en/about/", ...topics.map((topic) => `/en/guide/${topic}/`)].sort()],
    ["landing/site/catalogs/es.ts", ["/es/about/", ...topics.map((topic) => `/es/guide/${topic}/`)].sort()],
    ["landing/site/data/airkorea.json", ["/ko/guide/fine-dust/"]],
    ["landing/site/data/airnow.json", all("guide/fine-dust").filter((address) => !address.startsWith("/ko/"))],
    ["landing/site/data/uv-index.json", all("guide/uv-index")],
    ["landing/site/templates/help.ts", all("help")],
    ["landing/site/templates/about.ts", all("about")],
    ["landing/site/templates/updates.ts", all("updates")],
    ["landing/site/templates/guide-index.ts", all("guide")],
    ["landing/site/templates/guide.ts", languages.flatMap((language) => topics.map((topic) => `/${language}/guide/${topic}/`)).sort()],
  ])("a change to %s moves only its pages", (path, addresses) => {
    expect(contentSourcePaths).toContain(path);
    expect(moved(path)).toEqual(addresses);
  });

  it("does not follow styles, the shell or the not-found page", () => {
    for (const path of ["landing/site/styles/site.css", "landing/site/templates/shell.ts", "landing/site/templates/not-found.ts"]) {
      expect(contentSourcePaths).not.toContain(path);
    }
  });
});
