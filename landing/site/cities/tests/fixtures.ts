import { readFileSync } from "node:fs";
import type { AirProvider } from "@todayweather/core/weather-request";
import { decideCity } from "../answer.ts";
import { releasePolicy, siteRequest, type City, type SitePolicy } from "../policy.ts";
import type { CityView } from "../weather.ts";

// Test inputs only. Nothing outside this folder imports them.

export const fixtureFile = (name: string) => new URL(`./fixtures/${name}`, import.meta.url);
const body = (name: string) => JSON.parse(readFileSync(fixtureFile(name), "utf8")).body;

/** Fifteen minutes after the observation of the samples (08:50 in Korea). */
export const runAt = Date.parse("2026-09-24T00:05:00Z");
export const dataTime = "2026-09-24T08:50:00+09:00";

/** Current and yesterday temperatures: warmer, colder, and equal once rounded as the WebApp rounds. */
const variants: Record<string, readonly [number, number]> = {
  seoul: [23.4, 20.1],
  busan: [18, 20.5],
  daegu: [20.04, 20],
};

// The answers are untyped JSON that the tests damage on purpose.
export type Answer = any;

export function answerFor(city: City, airProvider: AirProvider = "none"): Answer {
  const answer = body("kma-airkorea-hit.json");
  const [now, yesterday] = variants[city.slug];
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
