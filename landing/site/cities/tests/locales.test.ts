/// <reference types="vite/client" />
import { afterAll, describe, expect, it } from "vitest";
import { PLACES } from "@todayweather/core";
import { linkArrivalPlace, nearbyCatalog, parseCoordinateLink, shareLink } from "../../../../web/src/deeplink.ts";
import { setLanguage } from "../../../../web/src/i18n/index.ts";
import { configureFormats, dateText, hourText } from "../../../../web/src/locale.ts";
import { buildSite } from "../../build.ts";
import { catalogs } from "../../catalogs/index.ts";
import { languages, type Language, type SiteManifest } from "../../manifest.ts";
import { decideCity, storedWeather } from "../answer.ts";
import { formatsFor } from "../format.ts";
import { appLink } from "../page.ts";
import { cities, releasePolicy, siteRequest, type City } from "../policy.ts";
import { cityProvider } from "../provider.ts";
import { answerFor, cityOf, dataTimeOf, marketingSitemap, overseasAnswer, runAt, viewsOf, type Answer } from "./fixtures.ts";

// The pages of all 62 cities, from synthetic answers.

const build = (answers: readonly (readonly [City, Answer])[]) =>
  buildSite({ providers: [cityProvider(answers.map(([city]) => city), viewsOf(answers))], tokenStylesheet: "", siteStylesheet: "main { margin: 0; }", marketingSitemap });
const file = ({ language, slug }: City) => `${language}/weather/${slug}/index.html`;
const render = (city: City, answer: Answer = answerFor(city)) => build([[city, answer]]).get(file(city))!.toString();
const changed = (city: City, change: (answer: Answer) => void) => {
  const answer = answerFor(city);
  change(answer);
  return render(city, answer);
};
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&lt;/g, "<").replace(/&amp;/g, "&").replace(/&#39;/g, "'").replace(/\s+/g, " ").trim();
const section = (html: string, name: string) => new RegExp(`<section class="city-${name}"[\\s\\S]*?</section>`).exec(html)?.[0] ?? "";
const headings = (html: string) => [...html.matchAll(/<th scope="col">([^<]*)</g)].map(([, name]) => name);
const rows = (html: string) => [...html.matchAll(/<tr>\s*<th scope="row">[\s\S]*?<\/tr>/g)].map(([row]) => text(row));
const rowTimes = (html: string) => [...html.matchAll(/<th scope="row"><time datetime="([^"]+)"/g)].map(([, at]) => at);

const tree = build(cities.map((city) => [city, answerFor(city)]));
const page = (city: City) => tree.get(file(city))!.toString();
const manifest = JSON.parse(tree.get("manifest.json")!.toString()) as SiteManifest;

const visualCrossing = '<a lang="en" href="https://www.visualcrossing.com/">Weather Data Provided by Visual Crossing</a>';
const noWarnings: Record<Language, string> = {
  ko: "이 페이지에는 공식 기상특보가 표시되지 않습니다.",
  en: "This page does not show official weather warnings.",
  ja: "このページには公式の気象警報は掲載していません。",
  de: "Diese Seite zeigt keine amtlichen Wetterwarnungen.",
  fr: "Cette page n’affiche pas les alertes météo officielles.",
  es: "Esta página no muestra los avisos meteorológicos oficiales.",
  pt: "Esta página não mostra os avisos meteorológicos oficiais.",
};

describe("every city page", () => {
  it("is in the language of its city, at the time of its observation", () => {
    for (const city of cities) {
      const html = page(city);
      const [, zone] = /([+-]\d\d:\d\d)$/.exec(dataTimeOf(city))!;
      expect(html, city.slug).toContain(`<html lang="${city.language}">`);
      expect(html, city.slug).toContain(`<link rel="canonical" href="https://todayweather.ai/${city.language}/weather/${city.slug}/">`);
      expect(html, city.slug).toContain(`<time data-weather datetime="${dataTimeOf(city)}">`);
      const entry = manifest.pages.find(({ address }) => address === `/${city.language}/weather/${city.slug}/`)!;
      expect(entry, city.slug).toMatchObject({ language: city.language, lastmod: dataTimeOf(city), alternates: [] });
      expect(Date.parse(entry.lastmod!)).toBe(runAt - 900_000);
      expect(rowTimes(section(html, "hourly")).every((at) => /[+-]\d\d:\d\d$/.test(at)), zone).toBe(true);
    }
  });

  it("shows no air, no server text and no script that runs, and may not be stored", () => {
    for (const city of cities) {
      const html = page(city);
      expect(html, city.slug).toContain('data-air-source="none"');
      expect(html, city.slug).not.toMatch(/data-air-(?:section|value|credit)|PM10|PM2\.5|µg|airkorea|openweather|LOC_|Synthetic|<script(?! type="application\/ld\+json">)|undefined|NaN|null/i);
      const request = siteRequest(city, releasePolicy);
      const outcome = decideCity({ request, policy: releasePolicy, now: runAt, fetched: { answer: answerFor(city) } });
      expect(outcome.status === "accepted" && outcome.view.air, city.slug).toBeUndefined();
      expect(outcome.status === "accepted" && storedWeather(outcome.view, request, releasePolicy, runAt), city.slug).toBeUndefined();
    }
  });

  it("ignores air that comes with an overseas answer although none was asked for", () => {
    const paris = cityOf("paris");
    const withAir = changed(paris, (answer) => {
      answer.airSelection.source = "openweather";
      answer.currentAir = { source: "openweather", observedAt: "2026-09-24T00:00:00Z", pm10: { value: 31, unit: "µg/m³", source: "openweather" } };
      answer.thisTime[1].arpltn = { pm10Value: 31, pm10Str: "Good" };
    });
    expect(withAir).toBe(page(paris));
  });

  it("has Korean only on Korean pages, apart from the name of the operator", () => {
    for (const city of cities.filter(({ language }) => language !== "ko")) {
      expect(page(city).replaceAll(/<span lang="ko">[^<]*<\/span>/g, ""), city.slug).not.toMatch(/[가-힣]/);
    }
  });

  it("has a full day of hours and all days of the answer from the local date", () => {
    for (const city of cities.filter(({ country }) => country !== "KR")) {
      const html = page(city);
      const hours = rowTimes(section(html, "hourly"));
      expect(hours, city.slug).toHaveLength(8);
      const [start, first, last] = [dataTimeOf(city), hours[0], hours.at(-1)!].map((at) => Date.parse(at));
      expect(first).toBeGreaterThanOrEqual(start);
      expect(last).toBeLessThanOrEqual(start + 86_400_000);
      expect(last).toBeGreaterThan(start + 75_600_000 - 1);
      const days = rowTimes(section(html, "daily"));
      expect(days, city.slug).toHaveLength(8);
      expect(days[0]).toBe(dataTimeOf(city).slice(0, 10));
    }
  });
});

describe("the texts of a language", () => {
  // Column: title, current weather, hourly forecast, daily forecast.
  it.each<[string, string, string, string[], string, string[]]>([
    ["seoul", "서울 날씨", "현재 날씨", ["시각", "날씨", "기온 (°C)", "강수"], "어제보다 3.3° 높아요", ["날짜", "날씨", "최저 (°C)", "최고 (°C)", "강수"]],
    ["london", "London weather", "Current weather", ["Time", "Weather", "Temp. (°C)", "Precip."], "2.5° warmer than yesterday",
      ["Date", "Weather", "Low (°C)", "High (°C)", "Precip."]],
    ["tokyo", "東京の天気", "現在の天気", ["時刻", "天気", "気温 (°C)", "降水"], "昨日より2.5°高いです", ["日付", "天気", "最低 (°C)", "最高 (°C)", "降水"]],
    ["berlin", "Wetter in Berlin", "Aktuelles Wetter", ["Uhrzeit", "Wetter", "Temp. (°C)", "Niederschlag"], "2,3° kälter als gestern",
      ["Datum", "Wetter", "Min. (°C)", "Max. (°C)", "Niederschlag"]],
    ["lyon", "Météo à Lyon", "Météo actuelle", ["Heure", "Météo", "Temp. (°C)", "Précip."], "Même température qu'hier",
      ["Date", "Météo", "Min. (°C)", "Max. (°C)", "Précip."]],
    ["bogota", "El tiempo en Bogotá", "Tiempo actual", ["Hora", "Tiempo", "Temp. (°C)", "Precip."], "2,3° menos que ayer",
      ["Fecha", "Tiempo", "Mín. (°C)", "Máx. (°C)", "Precip."]],
    ["rio-de-janeiro", "Rio de Janeiro · Previsão do tempo", "Tempo agora", ["Hora", "Tempo", "Temp. (°C)", "Precip."], "2,5° a mais que ontem",
      ["Data", "Tempo", "Mín. (°C)", "Máx. (°C)", "Precip."]],
  ])("are used on the page of %s", (slug, title, now, hourly, comparison, daily) => {
    const html = page(cityOf(slug));
    expect(html).toContain(`<h1>${title}</h1>`);
    expect(html).toContain(`<title>${title}</title>`);
    expect(section(html, "now")).toContain(`<h2>${now}</h2>`);
    expect(text(section(html, "now"))).toContain(comparison);
    expect(headings(section(html, "hourly"))).toEqual(hourly);
    expect(headings(section(html, "daily"))).toEqual(daily);
  });

  it("put a Portuguese city first, so that no name needs its article", () => {
    for (const city of cities.filter(({ language }) => language === "pt")) {
      const html = page(city);
      const { title, description } = manifest.pages.find(({ address }) => address === `/pt/weather/${city.slug}/`)!;
      expect(title).toBe(`${city.name} · Previsão do tempo`);
      expect(description).toBe(`${city.name}: temperatura atual, comparação com ontem e previsões por hora e por dia.`);
      expect(html).toContain(`>${city.name}: ver mais sobre o tempo no TodayWeather</a>`);
      expect(html).not.toMatch(new RegExp(`\\b(?:em|de|no|na) ${city.name}`));
    }
  });
});

describe("the credit and the notices", () => {
  const sources = (html: string) => section(html, "sources");

  it("name Visual Crossing with its exact linked credit on overseas pages and KMA on Korean ones", () => {
    for (const city of cities) {
      const html = page(city);
      const credit = sources(html);
      if (city.country === "KR") {
        expect(credit, city.slug).toContain('<a href="https://www.weather.go.kr/">기상청 (KMA)</a>');
        expect(html, city.slug).not.toMatch(/visual ?crossing/i);
      } else {
        expect(credit.split(visualCrossing), city.slug).toHaveLength(2);
        expect(html, city.slug).not.toMatch(/weather\.go\.kr|\(KMA\)/);
      }
      expect(credit, city.slug).toContain(`<p>${catalogs[city.language].cityNotice}</p>`);
    }
  });

  it("say on overseas pages, in their language, that official warnings are not shown", () => {
    for (const city of cities) {
      const present = page(city).split(`<p>${noWarnings[city.language]}</p>`).length - 1;
      expect(present, city.slug).toBe(city.country === "KR" ? 0 : 1);
    }
    expect(new Set(cities.filter(({ country }) => country !== "KR").map(({ language }) => language)).size).toBe(6);
    for (const language of languages) expect(catalogs[language].cityNoWarnings).toBe(noWarnings[language]);
  });

  it("follow the source of the answer, not the country of the city", () => {
    const seoul = cityOf("seoul");
    const crossed = render(seoul, overseasAnswer(seoul));
    expect(sources(crossed)).toContain(visualCrossing);
    expect(sources(crossed)).toContain(`<p>${noWarnings.ko}</p>`);
    expect(sources(crossed)).not.toContain("weather.go.kr");
    const london = cityOf("london");
    const korean = answerFor(seoul);
    Object.assign(korean, { location: { lat: london.lat, long: london.lon } });
    korean.units.airUnit = "airnow";
    korean.current.stnDateTime = "2026-09-24 00:50";
    const other = render(london, korean);
    expect(sources(other)).toContain('<a href="https://www.weather.go.kr/">');
    expect(sources(other)).not.toMatch(/visual ?crossing/i);
    expect(sources(other)).toContain(`<p>${noWarnings.en}</p>`);
  });

  it("call the source overseas on no page of the country itself", () => {
    // The WebApp's label of the source ("海外の天気", "Auslandswetter") is written for a reader in Korea.
    for (const [slug, label] of [["tokyo", "天気 · Visual Crossing"], ["berlin", "Wetter · Visual Crossing"], ["new-york", "Weather · Visual Crossing"]]) {
      expect(sources(page(cityOf(slug)))).toContain(`<p>${label}</p>`);
      expect(page(cityOf(slug))).not.toMatch(/海外|Ausland|Global weather/);
    }
  });
});

describe("units and local formats", () => {
  // 18.9 °C and 21.2 °C yesterday, 2.24 m/s from the east; rows of 10 to 20 °C with up to 24.6 mm.
  it("are °F, mph and inches in the United States", () => {
    const html = page(cityOf("new-york"));
    expect(text(section(html, "now"))).toMatch(/66°F .*4° colder than yesterday Feels like 66°F Humidity 60% Wind E 5 mph Precipitation 0 in/);
    expect(text(html)).toContain("Observed Wed, 9/23 7:50 PM (local time)");
    expect(headings(section(html, "hourly"))).toContain("Temp. (°F)");
    expect(headings(section(html, "daily"))).toEqual(expect.arrayContaining(["Low (°F)", "High (°F)"]));
    expect(rows(section(html, "daily"))[0]).toContain("50° 73°");
    expect(text(section(html, "daily"))).toContain("0.97 in");
    expect(text(html)).not.toMatch(/\bmm\b|km\/h|m\/s|°C/);
  });

  it.each([
    ["berlin", "18,9°C", "O 8,1 km/h", "Do., 24.9. 1:50 (Ortszeit)", "24,6 mm"],
    ["london", "18.9°C", "E 5 mph", "Thu 24/09 0:50 (local time)", "24.6 mm"],
    ["tokyo", "18.9°C", "東 2.2 m/s", "9/24(木) 8:50 （現地時間）", "24.6 mm"],
    ["zurich", "18.9°C", "O 8.1 km/h", "Do., 24.9. 1:50 (Ortszeit)", "24.6 mm"],
    ["sao-paulo", "18,9°C", "L 8,1 km/h", "qua., 23/09 20:50 (horário local)", "24,6 mm"],
    ["lisbon", "18,9°C", "L 8,1 km/h", "qui., 24/09 0:50 (horário local)", "24,6 mm"],
    ["auckland", "18.9°C", "E 8.1 km/h", "Thu, 24/09 11:50 AM (local time)", "24.6 mm"],
  ])("are those of the country in %s", (slug, temperature, wind, time, rain) => {
    const html = page(cityOf(slug));
    expect(text(section(html, "now"))).toContain(temperature);
    expect(text(section(html, "now"))).toContain(wind);
    expect(text(html)).toContain(time);
    expect(text(section(html, "daily"))).toContain(rain);
    expect(text(html)).not.toMatch(/°F/);
  });

  it("compare with yesterday as printed, in either unit", () => {
    const sentence = (slug: string, now: number, before: number) =>
      /class="city-comparison">([^<]+)</.exec(changed(cityOf(slug), (answer) => { answer.thisTime[1].t1h = now; answer.thisTime[0].t1h = before; }))?.[1];
    // 0.2 °C is a difference in Berlin and rounds to none in °F.
    expect(sentence("new-york", 20.2, 20)).toBe("Same temperature as yesterday");
    expect(sentence("new-york", 20.5, 20)).toBe("1° warmer than yesterday");
    expect(sentence("berlin", 20.2, 20)).toBe("0,2° wärmer als gestern");
    expect(sentence("berlin", 20.04, 20)).toBe("Gleich warm wie gestern");
    const without = changed(cityOf("berlin"), (answer) => { delete answer.thisTime[0].t1h; });
    expect(without).not.toMatch(/gestern<|city-comparison/);
  });

  describe("agree with the WebApp", () => {
    afterAll(async () => {
      await setLanguage("ko");
      configureFormats(["ko-KR"]);
    });

    it("for every language and country of the list", async () => {
      const pairs = [...new Map(cities.map(({ language, country }) => [`${language}-${country}`, [language, country] as const]))];
      expect(pairs).toHaveLength(22); // Canada has a city in English and one in French.
      for (const [tag, [language, country]] of pairs) {
        await setLanguage(language);
        configureFormats([tag]);
        const { date, hour } = formatsFor(language, country);
        for (const at of ["2026-09-24T00:00", "2026-09-24T08:50", "2026-12-31T13:00"]) {
          expect.soft(hour(`${at}:00+09:00`), `${tag} ${at}`).toBe(hourText(at));
          expect.soft(date(at), `${tag} ${at}`).toBe(dateText(at, true));
        }
      }
    });
  });
});

describe("values of an overseas answer", () => {
  const berlin = cityOf("berlin");

  it("leave out what is missing and print a zero that is there", () => {
    const now = (change: (row: Answer) => void) => text(section(changed(berlin, (answer) => { change(answer.thisTime[1]); }), "now"));
    expect(now(() => undefined)).toContain("Luftfeuchte 60% Wind O 8,1 km/h Niederschlag 0 mm");
    expect(now((row) => { for (const key of ["reh", "wsd", "rn1", "sensorytem", "skyIcon"]) delete row[key]; })).toBe("Aktuelles Wetter 18,9°C 2,3° kälter als gestern");
    expect(now((row) => { Object.assign(row, { t1h: 0, sensorytem: 0, wsd: 0, reh: 0, skyIcon: "sun" }); }))
      .toBe("Aktuelles Wetter 0°C Sonnig 21,2° kälter als gestern Gefühlt 0°C Luftfeuchte 0% Wind O 0 km/h Niederschlag 0 mm");
  });

  it("print an amount only on rows that have one", () => {
    const daily = rows(section(page(berlin), "daily"));
    // A dry forecast row has a chance and no amount: the server sends none, so the page does not say zero.
    expect(daily.some((row) => / 20%$/.test(row))).toBe(true);
    expect(daily.some((row) => /100% 24,6 mm \(24 Std\.\)$/.test(row))).toBe(true);
    const bare = changed(berlin, (answer) => { for (const row of answer.daily) for (const key of ["pop", "rn1", "r06"]) delete row[key]; });
    expect(headings(section(bare, "daily"))).toEqual(["Datum", "Wetter", "Min. (°C)", "Max. (°C)"]);
  });

  it("keep a clear sky, a sky without an icon and rain apart", () => {
    const first = (skyIcon: unknown) => rows(section(changed(berlin, (answer) => {
      for (const row of answer.hourly) row.skyIcon = skyIcon;
    }), "hourly"))[0];
    expect(first("sun")).toMatch(/Sonnig/);
    expect(first("cloud_rain")).toMatch(/Regen/);
    for (const icon of [undefined, null, "", "unknown", 3]) expect(first(icon)).toMatch(/^\d?\d:\d\d [\d,]+°/);
  });

  it("are refused with the air standard of another country", () => {
    const answer = answerFor(berlin);
    answer.units.airUnit = "airkorea"; // As in the sample itself.
    const outcomes = [answer, answerFor(berlin)].map((candidate) =>
      decideCity({ request: siteRequest(berlin, releasePolicy), policy: releasePolicy, now: runAt, fetched: { answer: candidate } }));
    expect(outcomes[0]).toMatchObject({ status: "failed", failure: { reason: "answer" } });
    expect(outcomes[1].status).toBe("accepted");
  });

  it("are refused from the point of another city", () => {
    for (const [slug, other] of [["paris", "lyon"], ["sydney", "melbourne"], ["tokyo", "nagoya"]]) {
      const outcome = decideCity({
        request: siteRequest(cityOf(slug), releasePolicy), policy: releasePolicy, now: runAt, fetched: { answer: answerFor(cityOf(other)) },
      });
      expect(outcome).toMatchObject({ status: "failed", failure: { reason: "location" } });
    }
  });
});

describe("the clock of a city", () => {
  it.each([
    ["los-angeles", "2026-09-23T16:50:00-07:00", "2026-09-23T18:00:00-07:00", "2026-09-24T15:00:00-07:00"],
    ["phoenix", "2026-09-23T16:50:00-07:00", "2026-09-23T18:00:00-07:00", "2026-09-24T15:00:00-07:00"],
    ["santiago", "2026-09-23T20:50:00-03:00", "2026-09-23T21:00:00-03:00", "2026-09-24T18:00:00-03:00"],
    ["lisbon", "2026-09-24T00:50:00+01:00", "2026-09-24T03:00:00+01:00", "2026-09-25T00:00:00+01:00"],
    ["auckland", "2026-09-24T11:50:00+12:00", "2026-09-24T12:00:00+12:00", "2026-09-25T09:00:00+12:00"],
  ])("gives the time, the hours and the first day of %s", (slug, observed, first, last) => {
    const html = page(cityOf(slug));
    expect(html).toContain(`<time data-weather datetime="${observed}">`);
    const hours = rowTimes(section(html, "hourly"));
    expect([hours[0], hours.at(-1)]).toEqual([first, last]);
    expect(rowTimes(section(html, "daily"))[0]).toBe(observed.slice(0, 10));
  });

  it("includes a row exactly 24 hours after the observation", () => {
    const html = changed(cityOf("berlin"), (answer) => { answer.thisTime[1].stnDateTime = "2026.09.24 00:00"; });
    const hours = rowTimes(section(html, "hourly"));
    expect([hours[0], hours.at(-1), hours.length]).toEqual(["2026-09-24T00:00:00+02:00", "2026-09-25T00:00:00+02:00", 9]);
  });
});

it("says when the weather was observed, before a date", () => {
  // The WebApp's French word goes before an hour: "Mesuré à 19 h 50".
  expect(text(page(cityOf("montreal")))).toContain("Relevé le mer. 09-23 19 h 50 (heure locale)");
  expect(text(page(cityOf("paris")))).toContain("Relevé le jeu. 24/09 1:50 (heure locale)");
});

describe("text that stays on one line in a narrow table", () => {
  it("has an amount or a number of hours together with its unit", () => {
    const precipitation = (slug: string, day: string) =>
      section(page(cityOf(slug)), "daily").split("<tr>").find((row) => row.includes(`datetime="${day}"`))!.split("<td>").at(-1)!.split("</td>")[0];
    expect(precipitation("berlin", "2026-09-28")).toBe("<span>60%</span> <span>1,2\u00a0mm (24\u00a0Std.)</span>");
    expect(precipitation("berlin", "2026-09-29")).toBe("<span>100%</span> <span>24,6\u00a0mm (24\u00a0Std.)</span>");
    expect(precipitation("new-york", "2026-09-25")).toBe("<span>100%</span> <span>0.97\u00a0in (24-hour total)</span>");
    for (const city of cities) {
      const cells = [...page(city).matchAll(/<td>(.*?)<\/td>/g)].map(([, cell]) => cell).join("\n");
      expect(cells, city.slug).not.toMatch(/\d \p{L}/u);
    }
  });

  it("has an hour", () => {
    const hours = (city: City) => [...section(page(city), "hourly").matchAll(/<th scope="row"><time datetime="([^"]+)">(.*?)<\/time>/g)].map(([, at, shown]) => [at, shown]);
    expect(hours(cityOf("montreal"))[0]).toEqual(["2026-09-23T21:00:00-04:00", "21\u00a0h\u00a000"]);
    // Node's own data decides between "오전" and "AM". The comparison with the WebApp covers the word.
    const [at, shown] = hours(cityOf("seoul"))[0];
    expect(at).toBe("2026-09-24T09:00:00+09:00");
    expect(shown).toMatch(/^[^\s\d]+[\u00a0\u202f]9:00$/);
    for (const city of cities) {
      const { hour } = formatsFor(city.language, city.country);
      const rows = hours(city);
      expect(rows.length, city.slug).toBeGreaterThan(7);
      expect(rows, city.slug).toEqual(rows.map(([at]) => [at, hour(at).replaceAll(" ", "\u00a0")]));
      expect(rows.map(([, shown]) => shown).join(""), city.slug).not.toContain(" ");
    }
  });

  it("has a date with a hyphen", () => {
    const date = (slug: string) => /<th scope="row"><time datetime="2026-09-24">(.*?)<\/time>/.exec(page(cityOf(slug)))![1];
    expect(date("montreal")).toBe("jeu. <span>09-24</span>");
    expect(date("santiago")).toBe("jue, <span>24-09</span>");
    expect(date("berlin")).toBe("Do., 24.9.");
  });
});

describe("the link to the WebApp", () => {
  const href = (city: City) => /class="city-app-link"><a href="([^"]+)"/.exec(page(city))![1].replaceAll("&amp;", "&");

  it("is the one that the WebApp shares for the city, and opens it there", () => {
    let catalog = 0;
    for (const city of cities) {
      const { slug, name, lat, lon } = city;
      const link = href(city);
      expect(link).toBe(appLink(city));
      expect(link, slug).toBe(shareLink({ id: slug, name, lat, lon }));
      const url = new URL(link);
      expect(url.origin).toBe("https://link.todayweather.ai");
      if (url.pathname.startsWith("/place/")) {
        catalog++;
        expect(url.pathname).toBe(`/place/${slug}`);
        expect(url.search).toBe("");
        expect(linkArrivalPlace([], slug), slug).toMatchObject({ id: slug, country: city.country, lat, lon });
      } else {
        expect(url.pathname).toBe("/loc");
        expect(parseCoordinateLink(url.searchParams), slug).toEqual({ lat, lon, name, view: "hourly", pollutant: null });
        // The WebApp opens a catalog city for a point near one. No other city of the list is near enough.
        expect(nearbyCatalog(lat, lon), slug).toBeUndefined();
      }
    }
    expect([catalog, cities.length - catalog]).toEqual([21, 41]);
    expect(PLACES).toHaveLength(22);
  });

  it("carries names with accents, a dash and a middle dot", () => {
    expect(href(cityOf("sao-paulo"))).toBe("https://link.todayweather.ai/loc?lat=-23.55&lon=-46.63&name=S%C3%A3o%20Paulo");
    expect(href(cityOf("minneapolis-saint-paul"))).toBe("https://link.todayweather.ai/loc?lat=44.98&lon=-93.27&name=Minneapolis%E2%80%93Saint%20Paul");
    expect(href(cityOf("osaka-kyoto"))).toBe("https://link.todayweather.ai/loc?lat=34.69&lon=135.5&name=%E5%A4%A7%E9%98%AA%E3%83%BB%E4%BA%AC%E9%83%BD");
  });
});
