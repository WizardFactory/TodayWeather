import { expect, it } from "vitest";
import { DEFAULT_UNITS, normalizeWeather, PLACES, selectRankedSummary } from "../src/index";
import kma from "../../../docs/rewrite/examples/client-kma-response.json";
import world from "../../../docs/rewrite/examples/client-world-response.json";

const fetchedAt = "2026-09-23T03:00:00Z";
const validFrom = Date.parse(fetchedAt) / 1000;
const air = { kind: "air", id: "air", validFrom, expiresAt: validFrom + 60 };
const warning = { ...air, kind: "warning", id: "warning" };
const current = {
  ...kma.response.current,
  summary1st: "초미세먼지 나쁨, 주의",
  summary1stMeta: air,
  summary2nd: "서울 강풍주의보",
  summary2ndMeta: warning,
};
const raw = { ...kma.response, current };
const options = { fetchedAt, language: "ko" };

it("keeps undated ranked text and metadata in server order", () => {
  const weather = normalizeWeather(raw, options);
  expect(weather.daySummary).toBeUndefined();
  expect(weather.rankedSummary).toEqual({
    first: { text: current.summary1st, meta: air },
    second: { text: current.summary2nd, meta: warning },
  });
});

it("requires a valid first row and drops only an unusable second row", () => {
  for (const meta of [
    undefined,
    { ...air, kind: "unknown" },
    { ...air, id: "\t" },
    { ...air, validFrom: String(validFrom) },
    { ...air, validFrom: -1 },
    { ...air, validFrom: validFrom + 0.5 },
    { ...air, expiresAt: Number.MAX_SAFE_INTEGER + 1 },
    { ...air, expiresAt: validFrom },
    { ...air, expiresAt: validFrom + 601 },
  ]) {
    expect(normalizeWeather({ ...raw, current: { ...current, summary1stMeta: meta } }, options).rankedSummary).toBeUndefined();
  }
  expect(normalizeWeather({ ...raw, current: { ...current, summary1st: "   " } }, options).rankedSummary).toBeUndefined();

  for (const second of [
    { summary2ndMeta: undefined },
    { summary2ndMeta: { ...warning, id: air.id } },
    { summary2ndMeta: { ...warning, expiresAt: air.expiresAt + 1 } },
    { summary2nd: current.summary1st },
  ]) {
    expect(normalizeWeather({ ...raw, current: { ...current, ...second } }, options).rankedSummary).toEqual({
      first: { text: current.summary1st, meta: air },
    });
  }
});

it("preserves only request-matched Korean KMA ranked text", () => {
  const seoul = PLACES.find(({ id }) => id === "seoul")!;
  const busan = PLACES.find(({ id }) => id === "busan")!;
  const units = { ...DEFAULT_UNITS, airUnit: "airkorea_who" };
  const dated = { ...raw, current: { ...current, summary: "Autumn equinox", summaryForDate: "2026-09-23" } };
  expect(normalizeWeather(dated, { ...options, language: "en" })).toMatchObject({
    daySummary: { text: "Autumn equinox", date: "2026-09-23" },
  });
  expect(normalizeWeather(dated, { ...options, language: "en" }).rankedSummary).toBeUndefined();
  expect(normalizeWeather(raw, { ...options, mode: "demo" }).rankedSummary).toBeUndefined();
  expect(normalizeWeather(raw, { ...options, location: busan }).rankedSummary).toBeUndefined();
  expect(normalizeWeather(raw, { ...options, location: { ...seoul, country: "JP" } }).rankedSummary).toBeUndefined();
  expect(normalizeWeather(raw, { ...options, location: { ...seoul, country: "" } }).rankedSummary).toBeDefined();
  expect(normalizeWeather({ ...raw, country: "JP" }, options).rankedSummary).toBeUndefined();
  expect(normalizeWeather({ ...raw, country: "" }, { ...options, location: seoul }).rankedSummary).toBeUndefined();
  expect(normalizeWeather({ ...world.response, country: "KR", current }, options).rankedSummary).toBeUndefined();
  expect(normalizeWeather(raw, { ...options, units: { ...DEFAULT_UNITS, temperatureUnit: "F" } }).rankedSummary).toBeUndefined();
  expect(normalizeWeather({ ...raw, units }, { ...options, units }).rankedSummary).toBeDefined();
});

it("schedules a near start, then caps validity at KST midnight", () => {
  const midnight = Date.parse("2026-09-23T15:00:00Z");
  const start = midnight - 2000;
  const meta = { ...air, validFrom: start / 1000, expiresAt: midnight / 1000 + 60 };
  const response = { ...raw, current: { ...current, summary1stMeta: meta } };
  const receivedAt = (now: number) => normalizeWeather(response, { ...options, fetchedAt: new Date(now).toISOString() }).rankedSummary;
  expect(receivedAt(start - 600001)).toBeUndefined();
  const summary = receivedAt(start - 600000);
  expect(selectRankedSummary(summary, start - 1)).toEqual({ rows: [], changesAt: start });
  expect(selectRankedSummary(summary, start)).toMatchObject({ rows: [{ meta }], changesAt: midnight });
  expect(selectRankedSummary(summary, midnight - 1).rows).toHaveLength(1);
  expect(selectRankedSummary(summary, midnight)).toEqual({ rows: [] });
  expect(receivedAt(midnight)).toBeUndefined();
  expect(normalizeWeather(raw, { ...options, fetchedAt: new Date(air.expiresAt * 1000).toISOString() }).rankedSummary).toBeUndefined();
});
