/// <reference types="vite/client" />
import { afterEach, describe, expect, it } from "vitest";
import golden from "../../../../specs/deeplink.golden.json" with { type: "json" };
import { configureFormats, dateText, hourText } from "../../../../web/src/locale.ts";
import { buildSite } from "../../build.ts";
import { catalogs } from "../../catalogs/index.ts";
import { languages, type SiteManifest } from "../../manifest.ts";
import { formatsFor } from "../format.ts";
import { appLink, cityAddress } from "../page.ts";
import { releasePolicy, type SitePolicy } from "../policy.ts";
import { cityProvider } from "../provider.ts";
import { alignedAnswer, answerFor, cityOf, dataTime, marketingSitemap, syntheticPolicy, viewsOf, type Answer } from "./fixtures.ts";

const [seoul, busan, daegu] = ["seoul", "busan", "daegu"].map(cityOf);
const render = (answer: Answer, policy: SitePolicy = releasePolicy, city = seoul) => {
  const tree = buildSite({
    providers: [cityProvider([city], viewsOf([[city, answer]], policy))], tokenStylesheet: "", siteStylesheet: "main { margin: 0; }", marketingSitemap,
  });
  const { pages } = JSON.parse(tree.get("manifest.json")!.toString()) as SiteManifest;
  const html = tree.get(`${city.language}/weather/${city.slug}/index.html`)!.toString();
  return { html, main: /<main\b[\s\S]*<\/main>/.exec(html)![0], page: pages.find(({ kind }) => kind === "city")! };
};
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&lt;/g, "<").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const section = (main: string, name: string) => new RegExp(`<section class="city-${name}"[\\s\\S]*?</section>`).exec(main)?.[0] ?? "";
const rows = (html: string) => [...html.matchAll(/<tr>\s*<th scope="row">[\s\S]*?<\/tr>/g)].map(([row]) => row);
const rowTimes = (html: string) => rows(html).map((row) => /datetime="([^"]+)"/.exec(row)![1]);
const change = (edit: (answer: Answer) => void, city = seoul) => {
  const answer = answerFor(city);
  edit(answer);
  return answer;
};

describe("a city page", () => {
  const { html, main, page } = render(answerFor(seoul));

  it("prints the current weather in the HTML", () => {
    expect(main).toContain("<h1>서울 날씨</h1>");
    const now = text(section(main, "now"));
    expect(now).toContain("23.4°C 맑음");
    expect(now).toContain("어제보다 3.3° 높아요");
    expect(now).toContain("체감기온 20°C 습도 55% 바람 북서 3 m/s 강수량 0 mm");
  });

  it("gives the same data time to the page and the manifest", () => {
    expect(page.lastmod).toBe(dataTime);
    expect(main.match(/<time data-weather /g)).toHaveLength(1);
    expect(main).toContain(`<time data-weather datetime="${dataTime}">`);
    expect(text(main)).toMatch(/관측 시각 9\. 24\. \(목\) \S+ 8:50 KST/);
  });

  it("prints the hours of an 08:50 answer up to 06:00 and those of a 09:00 answer up to 09:00", () => {
    const early = rowTimes(section(main, "hourly"));
    expect(early).toHaveLength(10);
    expect(early.at(-1)).toBe("2026-09-25T06:00:00+09:00");
    const aligned = rowTimes(section(render(alignedAnswer(seoul)).main, "hourly"));
    expect(aligned[0]).toBe("2026-09-24T09:00:00+09:00");
    expect(aligned.at(-1)).toBe("2026-09-25T09:00:00+09:00");
    expect(aligned).toHaveLength(11);
  });

  it("names the date where the hours change to the next day", () => {
    expect([...section(main, "hourly").matchAll(/scope="rowgroup">([^<]+)</g)].map(([, date]) => date)).toEqual(["9. 24. (목)", "9. 25. (금)"]);
  });

  it("prints all eleven forecast days", () => {
    const daily = section(main, "daily");
    expect(rowTimes(daily)).toHaveLength(11);
    expect(rowTimes(daily).at(-1)).toBe("2026-10-04");
    // The answer's word for the whole day (skyIcon), not the one of its morning.
    expect(text(rows(daily)[0])).toBe("9. 24. (목) 맑음 18° 27° 20% 0 mm");
    // Nothing stands in for the unknown amount of a mid-term day.
    expect(text(rows(daily).at(-1)!)).toBe("10. 4. (일) 맑음 18° 27°");
  });

  it("names its source, says what it is not and opens the city in the WebApp", () => {
    const sources = section(main, "sources");
    expect(sources).toContain('<a href="https://www.weather.go.kr/">기상청 (KMA)</a>');
    expect(text(sources)).toContain("정부기관의 서비스가 아닙니다");
    expect(main).toContain('href="https://link.todayweather.ai/place/seoul">오늘날씨에서 서울 날씨 자세히 보기</a>');
    expect(main).toContain('<a href="/ko/weather/">도시별 날씨</a>');
  });

  it("shows neither air nor an air source, and runs no script", () => {
    expect(html).toContain('data-air-source="none"');
    expect(html).not.toMatch(/PM10|PM2\.5|미세먼지|µg|airkorea|<script(?! type="application\/ld\+json">)|style=/i);
  });

  it("keeps figures out of its title and description", () => {
    expect(page.title).toBe("서울 날씨");
    expect(page.title + page.description).not.toMatch(/\d/);
  });
});

describe("the sky of now", () => {
  const now = (values: object) => text(section(render(change((answer) => { Object.assign(answer.current, values); })).main, "now"));

  it("is the WebApp's word for the icon or the code, never the answer's text", () => {
    const { html } = render(change((answer) => { answer.current.weather = "미세먼지 나쁨"; }));
    expect(html).not.toMatch(/미세먼지|나쁨/);
    expect(html).toContain("</strong> 맑음</p>");
    expect(now({ weatherType: 4, weather: "박무" })).toContain("23.4°C 안개 어제보다");
    expect(now({ weatherType: 12, weather: "황사" })).toContain("23.4°C 먼지 어제보다");
    expect(now({ weatherType: 5, weather: "연무", skyIcon: "cloud" })).toContain("23.4°C 흐림 어제보다");
  });

  it.each([
    ["ko", "구름 많음", "구름 조금"], ["en", "Mostly cloudy", "Partly cloudy"], ["ja", "雲が多い", "晴れ時々曇り"],
    ["de", "Meist bewölkt", "Teils bewölkt"], ["fr", "Plutôt nuageux", "Partiellement nuageux"],
    ["pt", "Muito nublado", "Parcialmente nublado"], ["es", "Muy nuboso", "Parcialmente nublado"],
  ] as const)("tells a mostly cloudy sky from a partly cloudy one in %s", (language, mostly, partly) => {
    const words = (icon: string) => {
      const { main } = render(change((answer) => {
        for (const row of [answer.current, ...answer.short, ...answer.shortest, ...answer.midData.dailyData]) row.skyIcon = icon;
      }), releasePolicy, { ...seoul, language });
      const now = /<\/strong> ([^<]+)<\/p>/.exec(main)![1];
      return new Set([now, ...["hourly", "daily"].flatMap((name) => rows(section(main, name)).map((row) => /<td><span>([^<]*)</.exec(row)![1]))]);
    };
    expect(words("sun_bigcloud")).toEqual(new Set([mostly]));
    expect(words("sun_smallcloud")).toEqual(new Set([partly]));
  });

  it("is left out when neither is known", () => {
    expect(now({ weatherType: -1, weather: "맑음", skyIcon: "unknown" })).toContain("23.4°C 어제보다");
  });

  it("is left out when the answer has only the default icon of an unknown sky", () => {
    expect(now({ sky: 1, skyIcon: "sun" })).toContain("23.4°C 맑음 어제보다");
    for (const values of [{ sky: undefined }, { sky: -1 }, { sky: 0 }, { sky: undefined, skyIcon: "cloud", weatherType: 3, weather: "흐림" }])
      expect(now(values), JSON.stringify(values)).toContain("23.4°C 어제보다");
    expect(now({ sky: undefined, skyIcon: "sun_rain", pty: 1 })).toContain("23.4°C 비 어제보다");
    expect(now({ sky: undefined, weatherType: 1 })).toContain("23.4°C 구름 조금 어제보다");
    expect(now({ sky: undefined, weatherType: 2 })).toContain("23.4°C 구름 많음 어제보다");
    expect(now({ sky: undefined, weatherType: 2, skyIcon: "moon", night: true })).toContain("23.4°C 구름 낀 밤 어제보다");
  });

  it("leaves the cell of an hour or a day empty when its sky is unknown", () => {
    const { main } = render(change((answer) => {
      for (const row of [...answer.short, ...answer.shortest, ...answer.midData.dailyData]) row.sky = -1;
    }));
    for (const name of ["hourly", "daily"]) {
      const cells = rows(section(main, name));
      expect(cells.length).toBeGreaterThan(9);
      for (const row of cells) expect(text(row)).not.toMatch(/맑음|구름|흐림/);
    }
    expect(text(rows(section(main, "daily"))[0])).toBe("9. 24. (목) 18° 27° 20% 0 mm");
  });
});

describe("the comparison with yesterday", () => {
  it.each([
    ["warmer", seoul, "어제보다 3.3° 높아요"],
    ["colder", busan, "어제보다 2.5° 낮아요"],
    ["equal after rounding", daegu, "어제와 기온이 같아요"],
  ])("is %s as in the WebApp", (_name, city, sentence) => {
    expect(text(render(answerFor(city), releasePolicy, city).main)).toContain(sentence);
  });

  it.each([-50, null])("is absent when yesterday is %j", (value) => {
    const { main } = render(change((answer) => { answer.current.yesterday.t1h = value; }));
    expect(main).not.toMatch(/어제/);
  });
});

describe("missing values", () => {
  it("leaves out sections, columns and values without a placeholder", () => {
    const { main } = render(change((answer) => {
      answer.short = [];
      answer.shortest = [];
      answer.midData.dailyData = [];
      Object.assign(answer.current, { sensorytem: -50, reh: -1, wsd: -1, rn1: -1 });
    }));
    for (const name of ["hourly", "daily"]) expect(section(main, name)).toBe("");
    expect(section(main, "now")).not.toContain("<dl");
    expect(text(main)).not.toMatch(/—|-1|-50|null|undefined|NaN/);
  });

  it("prints zero, small, approximate and long amounts as the WebApp does", () => {
    const { main } = render(change((answer) => {
      const at = (hour: number) => answer.short.find(({ date, time }: Answer) => date === "20260924" && time === hour);
      Object.assign(at(15), { r06: 0.04, r06Hours: 3, pop: 60 });
      Object.assign(at(18), { r06: 12, r06Hours: 2, r06Approx: true });
      Object.assign(at(21), { r06: 0, s06: 5, s06Hours: 3 });
      Object.assign(answer.shortest[0], { rn1: 0.5, rn1Approx: true });
      Object.assign(answer.shortest[1], { rn1: 40, rn1Approx: true });
      Object.assign(answer.shortest[2], { rn1: 50, rn1Approx: true });
    }));
    const cells = Object.fromEntries(rows(section(main, "hourly")).map((row) => [/T(\d\d)/.exec(row)![1], text(row)]));
    expect(cells["10"]).toContain("1 mm 이하 (1시간)");
    expect(cells["11"]).toContain("30~50 mm (1시간)");
    expect(cells["12"]).toContain("50 mm 이상 (1시간)");
    expect(cells["15"]).toContain("60% <0.1 mm (3시간)");
    expect(cells["18"]).toContain("약 12 mm (2시간)");
    expect(cells["21"]).toContain("0 mm 적설량 5 mm (3시간)");
  });

  it("escapes text of the city and the permission", () => {
    const policy = { ...syntheticPolicy, air: { KR: { ...syntheticPolicy.air.KR, credit: "<b>credit</b>", notices: ["a & b"] } } };
    const hostile = { ...seoul, name: '<i>"서울' };
    const { html } = render(answerFor(seoul, "airkorea"), policy, hostile);
    expect(html).not.toMatch(/<b>|<i>/);
    expect(html).toContain("&lt;b&gt;credit&lt;/b&gt;");
    expect(html).toContain("a &amp; b");
  });
});

describe("the air section", () => {
  it("shows the values, time, credit, link and notice of a permitted source", () => {
    const { main } = render(answerFor(seoul, "airkorea"), syntheticPolicy);
    const { credit, notices } = syntheticPolicy.air.KR;
    expect(main).toContain('data-air-source="airkorea"');
    const air = section(main, "air");
    expect(air).toContain('data-air-section="airkorea"');
    expect(text(air)).toContain("미세먼지 (PM10) 31 µg/m³ 초미세먼지 (PM2.5) 14 µg/m³");
    expect(air).toContain('<time data-air-time datetime="2026-09-24T09:00:00+09:00">');
    expect(air).toContain(`<a data-air-credit href="https://www.airkorea.or.kr/">${credit}</a>`);
    expect(air).toContain(`<p data-air-notice>${notices[0]}</p>`);
    expect(air).not.toMatch(/좋음|보통|나쁨/);
  });

  it("is absent when the permitted source has no observation", () => {
    const { main } = render(change((answer) => { answer.airSelection.requested = "airkorea"; }), syntheticPolicy);
    expect(main).toContain('data-air-source="none"');
    expect(section(main, "air")).toBe("");
  });
});

describe("shared rules", () => {
  afterEach(() => configureFormats(["ko-KR"]));

  it("writes dates and hours as the WebApp does", () => {
    configureFormats(["ko-KR"]);
    const { date, hour } = formatsFor("ko", "KR");
    for (const at of ["2026-09-24T00:00", "2026-09-24T08:50", "2026-12-31T13:00"]) {
      expect(hour(`${at}:00+09:00`)).toBe(hourText(at));
      expect(date(at)).toBe(dateText(at, true));
    }
  });

  it("opens a catalog city by its id and any other by its point, as the shared links do", () => {
    const cases = golden.shareBuildCases.filter(({ id }) => ["share-catalog-id-default", "share-arbitrary-korean-neighborhood"].includes(id));
    expect(cases).toHaveLength(2);
    for (const { input, url } of cases)
      expect(appLink({ slug: input.placeId ?? "bundang", name: input.name, lat: input.lat!, lon: input.lon! })).toBe(url);
  });

  it("has every text in seven languages with the same places for the name", () => {
    const own = Object.keys(catalogs.ko).filter((key) => key.startsWith("city")) as (keyof typeof catalogs.ko)[];
    expect(own.length).toBeGreaterThan(6);
    for (const language of languages) {
      expect(Object.keys(catalogs[language])).toEqual(Object.keys(catalogs.ko));
      for (const key of own) {
        const value = catalogs[language][key];
        expect(value.trim(), `${language} ${key}`).not.toBe("");
        expect(value.match(/\{\w+\}/g) ?? [], `${language} ${key}`).toEqual(catalogs.ko[key].match(/\{\w+\}/g) ?? []);
        if (language !== "ko") expect(value).not.toMatch(/[가-힣]/);
      }
    }
  });

  it("puts a city under its own language", () => {
    expect(cityAddress(seoul)).toBe("/ko/weather/seoul/");
  });
});
