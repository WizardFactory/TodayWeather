import { describe, expect, it } from "vitest";
import { buildSite, type BuildInputs, type SiteTree } from "./build.ts";
import { catalogKeys, webCatalogKeys } from "./catalogs/index.ts";
import { checkTree } from "./check-tree.ts";
import { contentSourcePaths } from "./content-pages.ts";
import { pendingGuideLanguages } from "./content/index.ts";
import { sourceUrls } from "./content/sources.ts";
import type { WebCatalog } from "./content/types.ts";
import type { GitFacts } from "./git-facts.ts";
import { gradeBands } from "./grades.ts";
import { languages, pageFile, type Language, type SiteManifest } from "./manifest.ts";
import { contentProviders, pageProviders } from "./pages.ts";
import de from "../../web/src/i18n/de.ts";
import en from "../../web/src/i18n/en.ts";
import es from "../../web/src/i18n/es.ts";
import fr from "../../web/src/i18n/fr.ts";
import ja from "../../web/src/i18n/ja.ts";
import ko from "../../web/src/i18n/ko.ts";
import pt from "../../web/src/i18n/pt.ts";

const web: Record<Language, WebCatalog> = { ko, en, ja, de, fr, pt, es };
const topics = ["yesterday", "feels-like", "fine-dust", "uv-index", "warnings", "precipitation", "data-sources", "widgets"];
const ready = ["ko", "en"] as const;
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
    providers: [...pageProviders, ...contentProviders], tokenStylesheet: "", siteStylesheet: "main { margin: 0; }", gitFacts,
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
  it("publishes 39 content pages and the not-found page", () => {
    const expected = [
      ...languages.flatMap((language) => ["help", "about", "updates"].map((kind) => `/${language}/${kind}/`)),
      ...ready.flatMap((language) => [`/${language}/guide/`, ...topics.map((topic) => `/${language}/guide/${topic}/`)]),
      "/404.html",
    ];
    expect(expected).toHaveLength(40);
    expect(manifest.pages.map(({ address }) => address)).toEqual(expected.sort());
  });

  it("lists the pending guide languages and neither publishes nor links their pages", () => {
    expect(pendingGuideLanguages).toEqual(["ja", "de", "fr", "pt", "es"]);
    const pending = pendingGuideLanguages.flatMap((language) =>
      [`/${language}/guide/`, ...topics.map((topic) => `/${language}/guide/${topic}/`)]);
    expect(pending).toHaveLength(45);
    for (const address of pending) {
      expect(tree.has(pageFile(address))).toBe(false);
      for (const bytes of tree.values()) expect(bytes.toString("utf8")).not.toContain(address);
    }
  });

  it("links every version of a page to the others", () => {
    for (const page of manifest.pages.filter(({ kind }) => kind !== "not-found")) {
      const versions = page.kind.startsWith("guide") ? ready : languages;
      expect(page.alternates.map(({ language }) => language), page.address)
        .toEqual(versions.filter((language) => language !== page.language));
      expect(html(page.address)).toContain(`hreflang="x-default" href="https://todayweather.ai/en/${page.address.slice(4)}"`);
    }
  });

  it("passes the site checks with both catalogs' keys", () => {
    expect(checkTree(tree, { catalogKeys: [...catalogKeys, ...webCatalogKeys] })).toEqual([]);
  });

  it("has one main heading, a description and ordered headings on each page", () => {
    for (const { address, title, description } of manifest.pages) {
      const levels = [...main(address).matchAll(/<h([1-6])\b/g)].map((match) => Number(match[1]));
      expect(levels.filter((level) => level === 1), address).toHaveLength(1);
      levels.forEach((level, index) => expect(level - (levels[index - 1] ?? 0), address).toBeLessThanOrEqual(1));
      expect(title).not.toBe(description);
    }
    const guides = manifest.pages.filter(({ language, kind }) => language === "en" && kind === "guide");
    expect(new Set(guides.map(({ description }) => description)).size).toBe(8);
  });

  it("needs complete Git facts, while pages without content sources need none", () => {
    expect(() => build()).toThrow(/git facts/i);
    const path = contentSourcePaths[0];
    const { [path]: _removed, ...sourceInstants } = facts().sourceInstants;
    expect(() => build({ ...facts(), sourceInstants })).toThrow(path);
    expect(() => build(facts({ [path]: "2026-12-01" }))).toThrow(path);
    expect(() => build(facts({}, [{ name: "ios/v2.2.0-rc.1", instant: base }]))).toThrow(/ios\/v2\.2\.0-rc\.1/);
    expect(() => buildSite({ providers: pageProviders, tokenStylesheet: "", siteStylesheet: "" })).not.toThrow();
  });

  it("builds the same bytes from the same facts", () => {
    expect([...build(facts())]).toEqual([...tree]);
  });
});

describe("guides", () => {
  it.each(ready)("links the eight %s guides from their index and back", (language) => {
    const index = main(`/${language}/guide/`);
    expect(links(index)).toEqual(topics.map((topic) => `/${language}/guide/${topic}/`));
    for (const topic of topics) {
      const address = `/${language}/guide/${topic}/`;
      const { title } = manifest.pages.find((page) => page.address === address)!;
      expect(text(index)).toContain(title);
      expect(links(main(address))).toContain(`/${language}/guide/`);
    }
  });

  it.each(ready)("gives each %s guide several sections of its own text", (language) => {
    for (const topic of topics) {
      const source = main(`/${language}/guide/${topic}/`);
      expect((source.match(/<h2\b/g) ?? []).length, topic).toBeGreaterThanOrEqual(4);
      expect(text(source).length, topic).toBeGreaterThan(language === "ko" ? 900 : 1800);
    }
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
  it.each(ready)("names the same official sources in each %s guide", (language) => {
    for (const topic of topics) {
      expect(external(main(`/${language}/guide/${topic}/`)), topic).toEqual(officialSources[topic]);
    }
  });

  it.each([["ko", "airkorea"], ["en", "airnow"]] as const)("renders the %s grade tables from the %s data", (language, standard) => {
    const tables = [...main(`/${language}/guide/fine-dust/`).matchAll(/<table\b[\s\S]*?<\/table>/g)].map((match) => match[0]);
    expect(tables).toHaveLength(2);
    (["pm10", "pm25"] as const).forEach((pollutant, index) => {
      const rows = [...tables[index].matchAll(/<tr>\s*<th scope="row">([^<]+)<\/th>\s*<td>([^<]+)<\/td>\s*<\/tr>/g)]
        .map((match) => [match[1], match[2].match(/\d+(?:\.\d+)?/g)]);
      expect(rows).toEqual(gradeBands(standard, pollutant).map(({ grade, from, to }) =>
        [web[language][`air.grade.${grade}`], to === null ? [from] : [from, to]]));
    });
  });

  it("calls the AirNow ranges the older scale and says that EPA has changed it", () => {
    const page = text(main("/en/guide/fine-dust/"));
    expect(page).toContain("older US scale");
    expect(page).toContain("not the current US AQI");
    expect(page).toContain("2024");
    expect(text(main("/ko/guide/fine-dust/"))).toContain("하루 평균");
  });

  it.each(ready)("says that this %s site shows no air readings", (language) => {
    expect(text(main(`/${language}/guide/fine-dust/`))).toContain(noAir[language]);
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
  const facts: Record<(typeof ready)[number], string[]> = {
    en: [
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
      "3시간 칸은 보통 각 시간의 강수량을 더한 값입니다.",
      "국내 지역의 강수확률: 단기예보가 나오는 날까지는 그날 3시간 단위 확률 중 가장 높은 값입니다. 오늘 확률에는 이미 지난 시간대도 들어갑니다.",
      "국내 지역의 오늘·내일·모레 강수량: 자료가 있는 시간대의 강수량을 더한 값입니다.",
      "국내 지역에 오늘 이미 비가 왔을 때: 모바일 앱에는 지금까지 관측된 강수량이, 웹 앱에는 하루 전체의 예보 합계가 나옵니다.",
      "국내 지역의 그 이후 날짜: 강수확률이 나오더라도 하루 강수량은 나오지 않습니다. 더 먼 날짜에는 둘 다 나오지 않습니다. 비가 오지 않는다는 뜻은 아닙니다.",
      "해외 지역: 하루 강수확률과 강수량은 Visual Crossing이 하루 단위로 제공하는 값입니다.",
      "국내 예보의 강수량이 6시간 단위로 나올 때도 있습니다. 이 시간대는 서로 겹치므로 더하면 같은 비를 두 번 세게 됩니다. 그래서 이때는 그날의 예상 강수량을 표시하지 않습니다.",
      "국내 지역을 예로 들어 하루의 시간대별 확률이 10%, 20%, 60%, 30%라면 그날은 60%로 나옵니다.",
    ],
  };
  // Each of these promised a daily total, or no chance, where the apps show something else.
  const tooBroad: Record<(typeof ready)[number], string[]> = {
    en: ["the amounts of the hours are added together", "days covered by the short-term forecast", "no daily chance or amount"],
    ko: ["3시간 칸은 각 시간의", "국내 지역의 단기예보 기간", "하루 강수확률과 강수량이 나오지 않습니다"],
  };
  it.each(ready)("limits each daily rule to the days and apps that follow it in %s", (language) => {
    const page = text(main(`/${language}/guide/precipitation/`));
    for (const fact of facts[language]) expect.soft(page).toContain(fact);
    for (const claim of tooBroad[language]) expect.soft(page).not.toContain(claim);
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
    ["web/src/i18n/es.ts", ["/es/about/", "/es/help/"]],
    ["web/src/i18n/ko.ts", ["/ko/about/", "/ko/guide/fine-dust/", "/ko/help/"]],
    ["landing/site/catalogs/ko.ts", ["/ko/about/", ...topics.map((topic) => `/ko/guide/${topic}/`)].sort()],
    ["landing/site/catalogs/en.ts", ["/en/about/", ...topics.map((topic) => `/en/guide/${topic}/`)].sort()],
    ["landing/site/catalogs/es.ts", ["/es/about/"]],
    ["landing/site/data/airkorea.json", ["/ko/guide/fine-dust/"]],
    ["landing/site/data/airnow.json", ["/en/guide/fine-dust/"]],
    ["landing/site/data/uv-index.json", ["/en/guide/uv-index/", "/ko/guide/uv-index/"]],
    ["landing/site/templates/help.ts", all("help")],
    ["landing/site/templates/about.ts", all("about")],
    ["landing/site/templates/updates.ts", all("updates")],
    ["landing/site/templates/guide-index.ts", ["/en/guide/", "/ko/guide/"]],
    ["landing/site/templates/guide.ts", ready.flatMap((language) => topics.map((topic) => `/${language}/guide/${topic}/`)).sort()],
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
