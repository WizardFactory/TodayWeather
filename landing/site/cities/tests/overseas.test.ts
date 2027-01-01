import { describe, expect, it } from "vitest";
import { decideCity } from "../answer.ts";
import { releasePolicy, siteRequest, type City } from "../policy.ts";
import type { PublicWeather, Sky } from "../weather.ts";
import { answerFor, cityOf, runAt, type Answer } from "./fixtures.ts";

// Overseas (Visual Crossing) answers through the real normalizer.

const [london, newYork, seoul] = ["london", "new-york", "seoul"].map(cityOf);

interface Rows {
  /** Local observation time, `YYYY-MM-DD HH:MM`. */
  observed: string;
  hourly?: unknown[];
  daily?: unknown[];
}

function minimal(city: City, { observed, hourly = [], daily = [] }: Rows): Answer {
  const [date, time] = observed.replaceAll("-", "").replace(":", "").split(" ");
  return {
    source: "VC", location: { lat: city.lat, long: city.lon }, airSelection: { requested: "none", source: null },
    units: { temperatureUnit: "C", windSpeedUnit: "m/s", pressureUnit: "hPa", distanceUnit: "km", precipitationUnit: "mm", airUnit: "airnow" },
    thisTime: [{ date, time, t1h: 16 }, { date, time, t1h: 19, stnDateTime: observed.replace(/-/g, "."), skyIcon: "moon" }],
    hourly, daily,
  };
}

const decide = (city: City, answer: Answer, now: number) =>
  decideCity({ request: siteRequest(city, releasePolicy), policy: releasePolicy, now, fetched: { answer } });
function weatherOf(city: City, answer: Answer, now: number): PublicWeather {
  const outcome = decide(city, answer, now);
  if (outcome.status !== "accepted") throw new Error(`${outcome.status} ${"failure" in outcome ? outcome.failure?.reason : ""}`);
  return outcome.view.weather;
}

describe("overseas rows of one local time", () => {
  type Case = readonly [temperature: number, icon: unknown, sky: Sky | undefined];
  const clear: Case = [21, "sun", "sun"];
  const rain: Case = [22, "cloud_rain", "rain"];
  const unknown: Case[] = [[23, undefined, undefined], [24, "unsupported", undefined], [25, 17, undefined], [26, null, undefined], [27, "", undefined]];
  const pairs = [[clear, rain], ...unknown.flatMap((other) => [[clear, other], [rain, other]]), [unknown[0], unknown[1]]]
    .flatMap(([one, two]) => [[one, two], [two, one]]);
  const rows = (date: string, time: string, pair: readonly Case[]) => {
    const [first, second] = pair.map(([t1h, skyIcon]) => ({ date, time, t1h, skyIcon }));
    // Out of order, with a row that the normalizer drops between the two.
    return [{ date, time: "0500", t1h: 30, skyIcon: "cloud" }, first, { date: "-", time, t1h: 15, skyIcon: "moon" }, second];
  };

  it.each([
    ["London", london, "2026-10-25", "00:50", "2026-10-25T01:00:00+01:00"],
    ["New York", newYork, "2026-11-01", "00:50", "2026-11-01T01:00:00-04:00"],
  ])("keep their own temperature and sky in the repeated hour of %s", (_name, city, date, time, at) => {
    const now = Date.parse(`${date}T00:55:00${at.slice(-6)}`);
    for (const pair of pairs) {
      const { hourly, units } = weatherOf(city, minimal(city, { observed: `${date} ${time}`, hourly: rows(date.replaceAll("-", ""), "0100", pair) }), now);
      const celsius = (value: number) => units.temperatureUnit === "F" ? value * 9 / 5 + 32 : value;
      // Both print the earlier instant: the answer has no offset that tells them apart.
      expect(hourly.map(({ at, temperature, sky }) => [at, temperature, sky]), JSON.stringify(pair)).toEqual([
        ...pair.map(([temperature, , sky]) => [at, celsius(temperature), sky]),
        [expect.stringMatching(`^${date}T05:00:00`), celsius(30), "cloud"],
      ]);
    }
  });

  it("keep their own temperature and sky on a repeated date", () => {
    for (const pair of pairs) {
      const { daily } = weatherOf(london, minimal(london, {
        observed: "2026-10-24 23:50", daily: rows("20261025", "0000", pair).slice(1),
      }), Date.parse("2026-10-24T22:55:00Z"));
      expect(daily.map(({ at, temperature, sky }) => [at, temperature, sky]), JSON.stringify(pair))
        .toEqual(pair.map(([temperature, , sky]) => ["2026-10-25", temperature, sky]));
    }
  });

  it("do not lend a sky to a row before the observation or after its last hour", () => {
    const hours = [["0000", 10, "cloud_snow"], ["0100", 11, undefined], ["0100", 12, "sun"]].map(([time, t1h, skyIcon]) => ({ date: "20261025", time, t1h, skyIcon }));
    const late = { date: "20261026", time: "0100", t1h: 13, skyIcon: "cloud_rain" };
    const { hourly } = weatherOf(london, minimal(london, { observed: "2026-10-25 00:50", hourly: [late, ...hours] }), Date.parse("2026-10-24T23:55:00Z"));
    expect(hourly.map(({ temperature, sky }) => [temperature, sky])).toEqual([[11, undefined], [12, "sun"]]);
  });
});

describe("the times of an overseas answer", () => {
  const hour = (date: string, time: string, t1h: number) => ({ date, time, t1h, skyIcon: "sun" });

  it("are sorted when its hours are out of order", () => {
    const hourly = [hour("20260924", "0600", 6), hour("20260924", "0300", 3), hour("20260925", "0000", 9), hour("20260924", "0200", 2)];
    const weather = weatherOf(london, minimal(london, { observed: "2026-09-24 01:00", hourly }), Date.parse("2026-09-24T00:05:00Z"));
    expect(weather.hourly.map(({ at, temperature }) => [at, temperature])).toEqual([
      ["2026-09-24T02:00:00+01:00", 2], ["2026-09-24T03:00:00+01:00", 3], ["2026-09-24T06:00:00+01:00", 6], ["2026-09-25T00:00:00+01:00", 9],
    ]);
  });

  it("fall back to the current row, always the second one, when the station gave none", () => {
    const now = Date.parse("2026-09-24T00:05:00Z");
    const answer = minimal(london, { observed: "2026-09-24 01:00" });
    delete answer.thisTime[1].stnDateTime;
    expect(weatherOf(london, answer, now).observedAt).toBe("2026-09-24T01:00:00+01:00");
    // Swapped rows are not sorted: the row in the second place counts, with its own time.
    answer.thisTime.reverse();
    Object.assign(answer.thisTime[1], { time: "0000" });
    expect(weatherOf(london, answer, now)).toMatchObject({ observedAt: "2026-09-24T00:00:00+01:00", current: { temperature: 16 } });
  });

  it.each<[string, string, (answer: Answer) => void]>([
    ["no current row", "answer", (answer) => { answer.thisTime.pop(); }],
    ["no time at all", "answer", (answer) => { for (const key of ["date", "time", "stnDateTime"]) delete answer.thisTime[1][key]; }],
    ["an unreadable station time", "data-time", (answer) => { answer.thisTime[1].stnDateTime = "soon"; }],
    ["no temperature", "temperature", (answer) => { delete answer.thisTime[1].t1h; }],
  ])("fail the city with %s", (_name, reason, change) => {
    const answer = minimal(london, { observed: "2026-09-24 01:00" });
    change(answer);
    expect(decide(london, answer, Date.parse("2026-09-24T00:05:00Z"))).toMatchObject({ status: "failed", failure: { reason } });
  });

  it("leave out an hour that daylight saving skips, and refuse it as the data time", () => {
    const hourly = ["0100", "0200", "0300"].map((time, index) => hour("20260308", time, index));
    const now = Date.parse("2026-03-08T06:00:00Z");
    const weather = weatherOf(newYork, minimal(newYork, { observed: "2026-03-08 00:50", hourly }), now);
    expect(weather.hourly.map(({ at }) => at)).toEqual(["2026-03-08T01:00:00-05:00", "2026-03-08T03:00:00-04:00"]);
    expect(decide(newYork, minimal(newYork, { observed: "2026-03-08 02:30" }), now + 7_200_000)).toMatchObject({ status: "failed", failure: { reason: "data-time" } });
  });
});

// The pairing of overseas rows must not change these.
describe("Korean rows of one time", () => {
  it("are one hour with the known sky of the nearer forecast, else the three-hour one", () => {
    const noon = (nearer: object) => {
      const answer = answerFor(seoul);
      const at = ({ date, time }: Answer) => date === "20260924" && Number(String(time).slice(0, 2)) === 12;
      Object.assign(answer.short.find(at), { sky: 2, skyIcon: "sun_smallcloud" });
      Object.assign(answer.shortest.find(at), nearer);
      return weatherOf(seoul, answer, runAt).hourly.filter((row) => row.at.startsWith("2026-09-24T12")).map(({ sky }) => sky);
    };
    expect(noon({ sky: 4, skyIcon: "cloud" })).toEqual(["cloud"]);
    expect(noon({ sky: -1, skyIcon: "sun" })).toEqual(["cloud-sun"]);
    expect(noon({ sky: 4, skyIcon: "unsupported" })).toEqual(["cloud-sun"]);
  });

  it("are two days that take the last known sky", () => {
    const answer = answerFor(seoul);
    const [day] = answer.midData.dailyData.filter(({ date }: Answer) => date === "20260925");
    answer.midData.dailyData.push({ ...day, sky: 4, skyIcon: "cloud" });
    expect(weatherOf(seoul, answer, runAt).daily.filter(({ at }) => at === "2026-09-25").map(({ sky }) => sky)).toEqual(["cloud", "cloud"]);
  });
});
