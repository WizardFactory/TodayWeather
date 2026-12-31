import { readFileSync } from "node:fs";
import type { AirProvider } from "@todayweather/core/weather-request";
import { decideCity } from "../answer.ts";
import { cities, releasePolicy, siteRequest, type City, type SitePolicy } from "../policy.ts";
import { inTimeZone } from "../time.ts";
import type { CityView } from "../weather.ts";

// Test inputs only. Nothing outside this folder imports them.

export const fixtureFile = (name: string) => new URL(`./fixtures/${name}`, import.meta.url);
const body = (name: string) => JSON.parse(readFileSync(fixtureFile(name), "utf8")).body;

export const marketingSitemap = readFileSync(new URL("../../../root/sitemap.xml", import.meta.url), "utf8");

export function cityOf(slug: string): City {
  const city = cities.find((candidate) => candidate.slug === slug);
  if (!city) throw new Error(`No city ${slug}`);
  return city;
}

/** Fifteen minutes after the observation of the samples (08:50 in Korea). */
export const runAt = Date.parse("2026-09-24T00:05:00Z");
export const dataTime = "2026-09-24T08:50:00+09:00";
/** The observation time of every synthetic answer, on the clock of its city. */
export const dataTimeOf = ({ timeZone }: City): string => inTimeZone(runAt - 15 * 60_000, timeZone);

/** Current and yesterday temperatures: warmer, colder, and equal once rounded as the WebApp rounds. */
const variants: Record<string, readonly [number, number]> = {
  seoul: [23.4, 20.1],
  busan: [18, 20.5],
  daegu: [20.04, 20],
};
const otherVariant = [21.3, 19.8] as const;

// The answers are untyped JSON that the tests damage on purpose.
export type Answer = any;

/** A Korean city gets a KMA answer, any other one an overseas answer. */
export function answerFor(city: City, airProvider: AirProvider = "none"): Answer {
  return city.country === "KR" ? koreanAnswer(city, airProvider) : overseasAnswer(city, airProvider);
}

function koreanAnswer(city: City, airProvider: AirProvider): Answer {
  const answer = body("kma-airkorea-hit.json");
  const [now, yesterday] = variants[city.slug] ?? otherVariant;
  answer.location = { lat: city.lat, long: city.lon };
  answer.name = city.name;
  answer.address = `Synthetic ${city.slug}`;
  answer.current.weather = "맑음";
  answer.current.t1h = now;
  answer.current.yesterday.t1h = yesterday;
  if (airProvider !== "airkorea") {
    delete answer.currentAir;
    answer.airSelection = { requested: airProvider, source: null };
  }
  return answer;
}

/** Icon without its sun or moon, precipitation type, chance and amount in millimetres, as the server puts them together. */
const conditions = [
  ["", 0, 0, 0], ["_smallcloud", 0, 5, 0], ["_bigcloud", 0, 20, 0], ["cloud", 0, 30, 0], ["cloud_rain", 1, 60, 1.2], ["cloud_rain", 1, 100, 24.6],
] as const;
const sampleDay = Date.UTC(2026, 8, 26);

/**
 * An overseas answer for a city: the sample moved to the city's point, its local date and clock at `runAt`. The rows
 * keep the shape, order and units of the sample. Only the skies, amounts and the temperatures of now and yesterday
 * differ from row to row or from city to city.
 */
export function overseasAnswer(city: City, airProvider: AirProvider = "none"): Answer {
  const answer = body("dsf-none.json");
  const observed = dataTimeOf(city);
  const [today, clock] = [observed.slice(0, 10), observed.slice(11, 16)];
  const shift = Date.parse(`${today}T00:00:00Z`) - sampleDay;
  const moved = (text: string) => text.replace(/^(\d{4})(\.?)(\d{2})\2(\d{2})/, (_date, year, dot, month, day) =>
    new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)) + shift).toISOString().slice(0, 10).replaceAll("-", dot));
  const move = (row: Answer) => {
    for (const key of ["date", "dateObj", "sunrise", "sunset", "stnDateTime"]) if (key in row) row[key] = moved(row[key]);
    if ("dayOfWeek" in row) row.dayOfWeek = new Date(`${row.date.slice(0, 4)}-${row.date.slice(4, 6)}-${row.date.slice(6)}T00:00:00Z`).getUTCDay();
  };
  const seed = cities.findIndex(({ slug }) => slug === city.slug) + 1;
  const now = `${today.replaceAll("-", ".")} ${clock}`;
  for (const list of [answer.daily, answer.hourly]) {
    list.forEach((row: Answer, index: number) => {
      move(row);
      const [cover, precType, chance, millimetres] = conditions[(seed + index) % conditions.length];
      const light = row.skyIcon.startsWith("moon") ? "moon" : "sun";
      const icon = cover.startsWith("cloud") ? cover : light + cover;
      Object.assign(row, { skyIcon: icon, precType, pty: precType, precProb: chance, pop: chance, precip: millimetres });
      if ("skyAm" in row) Object.assign(row, { skyAm: icon, skyPm: icon });
      // Like the server: `rn1` up to now, `r06` of a wet row after it.
      delete row.rn1;
      if (row.dateObj <= now) row.rn1 = millimetres;
      else if (precType) row.r06 = millimetres;
    });
  }
  answer.shortest.forEach(move);
  const [before, current] = answer.thisTime;
  const [t1h, yesterday] = [[18.9, 16.4], [18.9, 21.2], [18.9, 18.9]][seed % 3];
  const day = (offset: number) => new Date(Date.parse(`${today}T00:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10);
  for (const [row, date, minute, temperature] of [[before, day(-1), "00", yesterday], [current, today, clock.slice(3), t1h]] as const) {
    const stamp = `${date.replaceAll("-", ".")} ${clock.slice(0, 2)}:${minute}`;
    Object.assign(row, {
      date: date.replaceAll("-", ""), time: Number(clock.slice(0, 2)), stnDateTime: stamp, dateObj: stamp,
      t1h: temperature, temp_c: temperature, sensorytem: temperature, ftemp_c: temperature,
    });
  }
  const offset = (Date.parse(`${observed.slice(0, 19)}Z`) - Date.parse(observed)) / 60_000;
  Object.assign(answer, {
    location: { lat: city.lat, long: city.lon }, name: city.name, country: city.country, address: `Synthetic ${city.slug}`,
    timezone: { timezoneId: city.timeZone, min: offset, ms: offset * 60_000 },
    pubDate: { VC: new Date(runAt - 30_000).toISOString() },
    airSelection: { requested: airProvider, source: null },
  });
  // The sample was asked for with the Korean air standard. The physical units stay the ones of the sample.
  answer.units.airUnit = siteRequest(city, releasePolicy).units.airUnit;
  return answer;
}

/** The same answer observed at 09:00, so the row of 09:00 the next day is its last one. */
export function alignedAnswer(city: City): Answer {
  const answer = answerFor(city);
  answer.current.stnDateTime = "2026-09-24 09:00";
  return answer;
}

export function wrongSourceAnswer(city: City): Answer {
  const { airSelection, currentAir } = body("kma-wrong-source.json");
  return { ...answerFor(city, "airkorea"), airSelection, currentAir };
}

/** Permissions that exist in the tests only. */
export const syntheticPolicy: SitePolicy = {
  ...releasePolicy,
  air: {
    KR: {
      source: "airkorea",
      credit: "환경부/한국환경공단 (시험용)",
      sourceUrl: "https://www.airkorea.or.kr/",
      notices: ["인증을 받지 않은 실시간 자료입니다."],
      until: "2026-12-31T00:00:00Z",
    },
  },
  storage: { KMA: { until: "2026-12-31T00:00:00Z", maxHours: 6 } },
};

/** What the pages of a run are rendered from: the accepted answers of the given cities. */
export function viewsOf(
  answers: readonly (readonly [City, Answer])[], policy: SitePolicy = releasePolicy,
): Map<string, CityView> {
  return new Map(answers.map(([city, answer]) => {
    const outcome = decideCity({ request: siteRequest(city, policy), policy, now: runAt, fetched: { answer } });
    if (outcome.status !== "accepted") throw new Error(`${city.slug}: ${outcome.status}`);
    return [city.slug, outcome.view];
  }));
}
