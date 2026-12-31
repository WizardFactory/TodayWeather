import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { normalizeWeather, PLACES } from "@todayweather/core";
import webKo from "../../../../web/src/i18n/ko.ts";
import { decideCity, storedWeather, type CityOutcome, type CityRun, type StoredAnswer } from "../answer.ts";
import { cities, CityError, releasePolicy, siteRequest, type SitePolicy } from "../policy.ts";
import {
  alignedAnswer, answerFor, dataTime, fixtureFile, runAt, syntheticPolicy, wrongSourceAnswer, type Answer,
} from "./fixtures.ts";
import provenance from "./fixtures/provenance.json" with { type: "json" };

const [seoul, busan, daegu] = cities;
const run = (answer: Answer, change: Partial<CityRun> = {}, policy = releasePolicy, city = seoul): CityOutcome =>
  decideCity({ request: siteRequest(city, policy), policy, now: runAt, fetched: { answer }, ...change });
const damaged = (change: (answer: Answer) => void, city = seoul) => {
  const answer = answerFor(city);
  change(answer);
  return answer;
};
const failure = (outcome: CityOutcome) => "failure" in outcome ? outcome.failure?.reason : undefined;
const view = (outcome: CityOutcome) => {
  if (!("view" in outcome)) throw new Error(`No view: ${outcome.status} ${failure(outcome)}`);
  return outcome.view;
};
const times = (rows: readonly { at: string }[]) => rows.map(({ at }) => at.slice(0, 16));

describe("inputs", () => {
  it("keeps the samples equal to the server fixtures they were copied from", () => {
    for (const { file, sha256 } of provenance.files)
      expect(createHash("sha256").update(readFileSync(fixtureFile(file))).digest("hex"), file).toBe(sha256);
  });

  it("lists cities at the points and under the names of the WebApp catalog", () => {
    expect(cities.map(({ slug }) => slug)).toEqual(["seoul", "busan", "daegu"]);
    for (const { slug, name, country, lat, lon } of cities) {
      expect(PLACES.find(({ id }) => id === slug)).toMatchObject({ country, lat, lon });
      expect(webKo[`city.${slug}` as keyof typeof webKo]).toBe(name);
    }
  });

  it("asks for no air and stores nothing under the release policy", () => {
    expect(releasePolicy).toEqual({ version: 1, air: {}, storage: {} });
    for (const city of cities) expect(siteRequest(city, releasePolicy).airProvider).toBe("none");
  });
});

describe("an accepted answer", () => {
  it("keeps the weather, its units and its data time", () => {
    const outcome = run(answerFor(seoul));
    expect(outcome.status).toBe("accepted");
    const { weather, air } = view(outcome);
    expect(air).toBeUndefined();
    expect(weather).toMatchObject({
      source: "KMA", observedAt: dataTime, yesterday: 20.1, units: siteRequest(seoul, releasePolicy).units,
      current: { temperature: 23.4, feelsLike: 20, humidity: 55, wind: 3, windDirection: "NW", label: "맑음", sky: "sun", rain: { value: 0, hours: 1, basis: "exact" } },
    });
  });

  it("prints rows from the data time through exactly 24 hours, at the steps of the answer", () => {
    const aligned = view(run(alignedAnswer(seoul))).weather;
    expect(aligned.observedAt).toBe("2026-09-24T09:00:00+09:00");
    expect(times(aligned.hourly)).toEqual([
      "2026-09-24T09:00", "2026-09-24T10:00", "2026-09-24T11:00", "2026-09-24T12:00", "2026-09-24T15:00", "2026-09-24T18:00",
      "2026-09-24T21:00", "2026-09-25T00:00", "2026-09-25T03:00", "2026-09-25T06:00", "2026-09-25T09:00",
    ]);
    expect(Date.parse(aligned.hourly.at(-1)!.at) - Date.parse(aligned.hourly[0].at)).toBe(86_400_000);
    // 09:00 the next day is ten minutes outside the window of an 08:50 observation.
    expect(times(view(run(answerFor(seoul))).weather.hourly)).toEqual(times(aligned.hourly).slice(0, -1));
  });

  it("prints the rows that a short answer has", () => {
    const answer = damaged((raw) => {
      raw.short = raw.short.filter((row: Answer) => row.date === "20260924");
      raw.midData.dailyData = raw.midData.dailyData.filter((row: Answer) => row.date <= "20260926");
    });
    const { hourly, daily } = view(run(answer)).weather;
    expect(times(hourly).at(-1)).toBe("2026-09-25T00:00");
    expect(times(daily)).toEqual(["2026-09-24", "2026-09-25", "2026-09-26"]);
  });

  it("lists every forecast day from the local date of the observation", () => {
    const { daily } = view(run(answerFor(seoul))).weather;
    expect(times(daily)).toEqual([
      "2026-09-24", "2026-09-25", "2026-09-26", "2026-09-27", "2026-09-28", "2026-09-29", "2026-09-30",
      "2026-10-01", "2026-10-02", "2026-10-03", "2026-10-04",
    ]);
    expect(daily[0]).toMatchObject({ low: 18, high: 27, rainProbability: 20, rain: { value: 0 } });
    // The mid-term days carry no amount. That is unknown, not dry.
    expect(daily.at(-1)).toEqual({ at: "2026-10-04", sky: "sun", low: 18, high: 27 });
  });

  it("leaves out sentinels, rows without a value and a sky that the answer does not name", () => {
    const answer = damaged((raw) => {
      Object.assign(raw.current, { sensorytem: -50, reh: -1, wsd: -1, vec: -1, rn1: -1, weather: "LOC_CLEAR" });
      delete raw.current.skyIcon;
      raw.current.yesterday.t1h = -50;
      const row = raw.short.find(({ date, time }: Answer) => date === "20260924" && time === 15);
      for (const key of Object.keys(row)) if (key !== "date" && key !== "time") delete row[key];
      const late = raw.short.find(({ date, time }: Answer) => date === "20260924" && time === 18);
      delete late.skyIcon;
    });
    const { current, yesterday, hourly } = view(run(answer)).weather;
    expect(current).toEqual({ temperature: 23.4 });
    expect(yesterday).toBeUndefined();
    expect(times(hourly)).not.toContain("2026-09-24T15:00");
    expect(hourly.find(({ at }) => at.startsWith("2026-09-24T18"))).not.toHaveProperty("sky");
  });

  it("never passes on server text that is not a plain label", () => {
    for (const text of ["LOC_CLEAR", "미세먼지 31", "<b>맑음</b>", "{sky}", "가".repeat(41)])
      expect(view(run(damaged((raw) => { raw.current.weather = text; }))).weather.current, text).not.toHaveProperty("label");
    const narrative = damaged((raw) => { raw.current.summaryWeather = "PRIVATE_TEXT"; raw.forecastNarrative = "PRIVATE_TEXT"; });
    expect(JSON.stringify(run(narrative))).not.toContain("PRIVATE_TEXT");
  });
});

describe("a failed answer", () => {
  it.each([
    ["a sentinel temperature", "temperature", (raw: Answer) => { raw.current.t1h = -50; }],
    ["no current weather", "answer", (raw: Answer) => { delete raw.current; }],
    ["an unknown weather source", "answer", (raw: Answer) => { raw.source = "DSF"; }],
    ["a missing selection", "air-selection", (raw: Answer) => { delete raw.airSelection; }],
    ["a selection of another provider", "air-selection", (raw: Answer) => { raw.airSelection.requested = "airkorea"; }],
    ["an unreadable data time", "data-time", (raw: Answer) => { raw.current.stnDateTime = "soon"; }],
    ["no time at all", "answer", (raw: Answer) => { for (const key of ["stnDateTime", "dateObj", "date", "time"]) delete raw.current[key]; }],
    ["an impossible data time", "data-time", (raw: Answer) => { raw.current.stnDateTime = "2026-02-30 08:50"; }],
    ["a data time 11 minutes ahead", "data-time", (raw: Answer) => { raw.current.stnDateTime = "2026-09-24 09:16"; }],
  ])("%s fails that city by name and leaves the others alone", (_name, reason, change) => {
    const outcomes = [run(damaged(change)), run(answerFor(busan), {}, releasePolicy, busan), run(answerFor(daegu), {}, releasePolicy, daegu)];
    expect(outcomes.map(({ status }) => status)).toEqual(["failed", "accepted", "accepted"]);
    expect(failure(outcomes[0])).toBe(reason);
  });

  it("takes the hour of the current row when the station gave no time, as the WebApp does", () => {
    expect(view(run(damaged((raw) => { delete raw.current.stnDateTime; }))).weather.observedAt).toBe("2026-09-24T09:00:00+09:00");
  });

  it("accepts a data time ten minutes ahead", () => {
    expect(run(damaged((raw) => { raw.current.stnDateTime = "2026-09-24 09:15"; })).status).toBe("accepted");
  });

  it.each([null, [], "text", 0])("fails on the answer %j", (answer) => {
    expect(failure(run(answer))).toBe("answer");
  });

  it("does as normalizeWeather does when that throws, without its text", () => {
    const answer = damaged((raw) => { raw.units.airUnit = "airnow"; });
    expect(() => normalizeWeather(answer, { units: siteRequest(seoul, releasePolicy).units })).toThrow();
    const outcome = run(answer);
    expect(failure(outcome)).toBe("answer");
    expect(outcome.status === "failed" && outcome.failure.message).toBe("Unsupported weather answer");
  });

  it("passes the failure of the request on", () => {
    const outcome = run(undefined, { fetched: { failure: new CityError("timeout", "No answer") } });
    expect([outcome.status, failure(outcome)]).toEqual(["failed", "timeout"]);
  });
});

describe("current air", () => {
  const withAir = (change: (air: Answer, raw: Answer) => void = () => undefined, policy: SitePolicy = syntheticPolicy) => {
    const raw = answerFor(seoul, "airkorea");
    change(raw.currentAir, raw);
    return run(raw, {}, policy);
  };

  it("takes the values of the answer and the credit, link and notices of the permission", () => {
    const outcome = withAir();
    expect(outcome).not.toHaveProperty("fault");
    const { credit, sourceUrl, notices } = syntheticPolicy.air.KR;
    expect(view(outcome).air).toEqual({
      source: "airkorea", observedAt: "2026-09-24T09:00:00+09:00", pm10: 31, pm25: 14, credit, sourceUrl, notices,
    });
  });

  it("keeps a single value and zero, and never a grade", () => {
    const { air } = view(withAir((current) => { delete current.pm10; Object.assign(current.pm25, { value: 0, grade: "GRADE" }); }));
    expect(air).toMatchObject({ pm25: 0 });
    expect(air).not.toHaveProperty("pm10");
    expect(JSON.stringify(air)).not.toContain("GRADE");
  });

  it("is absent without a fault when the source has no observation", () => {
    const outcome = run({ ...answerFor(seoul), airSelection: { requested: "airkorea", source: null } }, {}, syntheticPolicy);
    expect(outcome).toMatchObject({ status: "accepted" });
    expect(outcome).not.toHaveProperty("fault");
    expect(view(outcome).air).toBeUndefined();
  });

  const grant = syntheticPolicy.air.KR;
  const policy = (change: object): SitePolicy => ({ ...syntheticPolicy, air: { KR: { ...grant, ...change } } });
  it.each<[string, () => CityOutcome]>([
    ["another source's observation", () => run(wrongSourceAnswer(seoul), {}, syntheticPolicy)],
    ["one value of another source", () => withAir((air) => { air.pm10.source = "openweather"; })],
    ["a value without a source", () => withAir((air) => { delete air.pm25.source; })],
    ["a source that differs from the selection", () => withAir((_air, raw) => { raw.airSelection.source = "openweather"; })],
    ["an observation although none was found", () => withAir((_air, raw) => { raw.airSelection.source = null; })],
    ["a found source without an observation", () => withAir((_air, raw) => { delete raw.currentAir; })],
    ["a negative value", () => withAir((air) => { air.pm10.value = -1; })],
    ["a value as text", () => withAir((air) => { air.pm10.value = "31"; })],
    ["another unit", () => withAir((air) => { air.pm10.unit = "ppm"; })],
    ["no value", () => withAir((air) => { delete air.pm10; delete air.pm25; })],
    ["a local observation time", () => withAir((air) => { air.observedAt = "2026-09-24T09:00:00"; })],
    ["an impossible observation time", () => withAir((air) => { air.observedAt = "2026-02-30T00:00:00Z"; })],
    ["an observation time 11 minutes ahead", () => withAir((air) => { air.observedAt = "2026-09-24T00:16:00Z"; })],
    ["an ended permission", () => withAir(undefined, policy({ until: "2026-09-24T00:00:00Z" }))],
    ["a permission without a readable end", () => withAir(undefined, policy({ until: "later" }))],
    ["a permission without a credit", () => withAir(undefined, policy({ credit: " " }))],
    ["a permission without a secure link", () => withAir(undefined, policy({ sourceUrl: "http://www.airkorea.or.kr/" }))],
    ["a permission without a notice", () => withAir(undefined, policy({ notices: [] }))],
  ])("drops air, keeps the weather and records a fault for %s", (_name, decide) => {
    const outcome = decide();
    expect(outcome).toMatchObject({ status: "accepted", fault: expect.stringContaining("Air left out") });
    expect(view(outcome).air).toBeUndefined();
    expect(view(outcome).weather.current.temperature).toBe(23.4);
  });

  it("is left out when the request asked for none", () => {
    const raw = answerFor(seoul, "airkorea");
    raw.airSelection = { requested: "none", source: null };
    const outcome = run(raw);
    expect(outcome).toMatchObject({ status: "accepted", fault: expect.any(String) });
    expect(JSON.stringify(outcome)).not.toContain("pm10");
  });
});

describe("stored answers", () => {
  const request = siteRequest(seoul, syntheticPolicy);
  const store = (at = "2026-09-24 08:50"): StoredAnswer => {
    const raw = answerFor(seoul, "airkorea");
    raw.current.stnDateTime = at;
    return JSON.parse(JSON.stringify(storedWeather(view(run(raw, {}, syntheticPolicy)), request, syntheticPolicy, runAt)));
  };
  const failed: Partial<CityRun> = { fetched: { failure: new CityError("network", "No answer") } };
  const stored = (value: unknown, change: Partial<CityRun> = failed, policy = syntheticPolicy) =>
    run(answerFor(seoul), { stored: value, ...change }, policy);

  it("holds listed weather fields and what identifies the request, never air", () => {
    const value = store();
    expect(Object.keys(value)).toEqual(["format", "request", "fetchedAt", "weather"]);
    expect(value.request).toEqual({
      city: "seoul", lat: 37.567, lon: 126.978, language: "ko", units: request.units, timeZone: "Asia/Seoul",
      airProvider: "airkorea", policyVersion: 1,
    });
    const allowed = [
      "source", "units", "observedAt", "current", "yesterday", "hourly", "daily", "at", "sky", "label", "temperature", "low", "high",
      "feelsLike", "humidity", "wind", "windDirection", "rainProbability", "rain", "snow", "value", "hours", "basis",
      ...Object.keys(request.units),
    ];
    const keys = new Set<string>();
    JSON.stringify(value.weather, (key, entry) => { if (key && !/^\d+$/.test(key)) keys.add(key); return entry; });
    expect([...keys].filter((key) => !allowed.includes(key))).toEqual([]);
    expect(JSON.stringify(value)).not.toMatch(/pm10|pm25|한국환경공단|µg/);
  });

  it("does not take over a field that nobody allowed", () => {
    const current = view(run(answerFor(seoul), {}));
    const extended = structuredClone(current) as Answer;
    extended.weather.current.pm10 = 31;
    extended.weather.hourly[0].rain.airNote = "note";
    const value = JSON.stringify(storedWeather(extended, request, syntheticPolicy, runAt));
    expect(value).not.toMatch(/pm10|airNote/);
    expect(value).toContain("23.4");
  });

  it("is not made without a permission that lasts and a limit", () => {
    const current = view(run(answerFor(seoul)));
    expect(storedWeather(current, request, releasePolicy, runAt)).toBeUndefined();
    for (const change of [{ until: "2026-09-24T00:00:00Z" }, { until: "later" }, { maxHours: 0 }, { maxHours: NaN }]) {
      const policy = { ...syntheticPolicy, storage: { KMA: { ...syntheticPolicy.storage.KMA!, ...change } } };
      expect(storedWeather(current, request, policy, runAt)).toBeUndefined();
    }
  });

  it("gives a failed city its page with its own data time and without air", () => {
    const outcome = stored(store());
    expect(outcome.status).toBe("stored");
    expect(failure(outcome)).toBe("network");
    expect(view(outcome).weather.observedAt).toBe(dataTime);
    expect(view(outcome)).not.toHaveProperty("air");
  });

  it.each<[string, (value: Answer) => void]>([
    ["another city", (value) => { value.request.city = "busan"; }],
    ["other coordinates", (value) => { value.request.lat = 37.5; }],
    ["another language", (value) => { value.request.language = "en"; }],
    ["another air unit", (value) => { value.request.units.airUnit = "airnow"; }],
    ["another time zone", (value) => { value.request.timeZone = "Asia/Tokyo"; }],
    ["another provider", (value) => { value.request.airProvider = "none"; }],
    ["another policy version", (value) => { value.request.policyVersion = 2; }],
    ["another format", (value) => { value.format = 2; }],
    ["an extra field", (value) => { value.note = "text"; }],
    ["an air field", (value) => { value.weather.air = { pm10: 31 }; }],
    ["an air field inside a row", (value) => { value.weather.hourly[0].pm10 = 31; }],
    ["an air field inside an amount", (value) => { value.weather.current.rain.pm25 = 14; }],
    ["a value as text", (value) => { value.weather.current.temperature = "23.4"; }],
    ["a missing temperature", (value) => { delete value.weather.current.temperature; }],
    ["markup in its label", (value) => { value.weather.current.label = "<b>"; }],
    ["other units in its weather", (value) => { value.weather.units.temperatureUnit = "F"; }],
    ["an unreadable data time", (value) => { value.weather.observedAt = "2026-09-24 08:50"; }],
    ["a data time ahead of the run", (value) => { value.weather.observedAt = "2026-09-24T10:00:00+09:00"; }],
    ["an unreadable fetch time", (value) => { value.fetchedAt = "today"; }],
    ["an age over its limit", (value) => { value.fetchedAt = "2026-09-23T18:04:00.000Z"; }],
  ])("is ignored with %s", (_name, change) => {
    const value = store();
    change(value);
    expect(stored(value).status).toBe("failed");
    // Neither does it hold back a new answer.
    expect(run({ ...answerFor(seoul), airSelection: { requested: "airkorea", source: null } }, { stored: value }, syntheticPolicy).status).toBe("accepted");
  });

  it("is ignored once its permission ended or was withdrawn", () => {
    expect(stored(store(), { ...failed, now: Date.parse("2027-01-01T00:00:00Z") }).status).toBe("failed");
    const withdrawn = { ...syntheticPolicy, storage: {} };
    expect(stored(store(), failed, withdrawn).status).toBe("failed");
    expect(stored("{", failed).status).toBe("failed");
  });

  describe("and the floor", () => {
    const fresh = (at: string) => {
      const raw = answerFor(seoul, "airkorea");
      raw.current.stnDateTime = at;
      return { fetched: { answer: raw } };
    };
    it("does not go back in time", () => {
      const earlier = stored(store(), fresh("2026-09-24 08:40"));
      expect(earlier.status).toBe("stored");
      expect(view(earlier).weather.observedAt).toBe(dataTime);
      expect(failure(earlier)).toBeUndefined();
      expect(stored(store(), fresh("2026-09-24 08:50")).status).toBe("accepted");
      expect(stored(store(), fresh("2026-09-24 09:00")).status).toBe("accepted");
    });
    it("counts the published page without any stored answer", () => {
      const at = "2026-09-24T09:00:00+09:00";
      expect(stored(undefined, { ...fresh("2026-09-24 08:50"), publishedAt: at })).toEqual({ status: "absent" });
      expect(stored(undefined, { ...fresh("2026-09-24 09:00"), publishedAt: at }).status).toBe("accepted");
      // A stored answer earlier than the page is no fallback either.
      expect(stored(store(), { ...fresh("2026-09-24 08:50"), publishedAt: at })).toEqual({ status: "absent" });
      expect(stored(store(), { ...failed, publishedAt: at }).status).toBe("failed");
      expect(stored(store(), { ...failed, publishedAt: "2026-09-24T08:40:00+09:00" }).status).toBe("stored");
      expect(failure(stored(store(), { ...fresh("2026-09-24 09:00"), publishedAt: "yesterday" }))).toBe("data-time");
    });
  });
});
