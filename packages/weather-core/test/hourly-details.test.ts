import { expect, it } from "vitest";
import fixtures from "../../../server/test/offline/fixtures/overseas-hourly-evidence.json";
import { dailyChart, hourlyChart } from "../src/charts";
import { DEFAULT_UNITS, normalizeWeather } from "../src/index";

const at = (hour: string) => `2026-11-01T${hour}:00.000Z`;

it("keeps the original instants and fixed units alongside the legacy charts", () => {
  const legacy = normalizeWeather(fixtures.legacy);
  expect(legacy.hourlyDetails).toBeUndefined();
  expect(legacy.hourly).toHaveLength(2);
  expect(legacy.daily).toHaveLength(3);
  for (const raw of Object.values(fixtures)) {
    const weather = normalizeWeather(raw);
    expect(weather.hourly).toEqual(legacy.hourly);
    expect(weather.chartHourly).toEqual(legacy.chartHourly);
    expect(hourlyChart(weather)).toEqual(hourlyChart(normalizeWeather({
      ...raw, hourlyDetails: undefined,
    })));
    expect(dailyChart(weather)).toEqual(dailyChart(normalizeWeather({
      ...raw, hourlyDetails: undefined,
    })));
  }
  const qualified = normalizeWeather(fixtures.qualified, {
    units: { ...DEFAULT_UNITS, temperatureUnit: "F", precipitationUnit: "in" },
  }).hourlyDetails;
  expect(qualified).toEqual([
    { at: at("05:00"), temperatureC: 0, feelsLikeC: -10, precipAmountMm: 3.175,
      precipProbabilityPct: 35, precipFrom: at("04:00"), precipUntil: at("05:00") },
    { at: at("06:00"), temperatureC: -17.77777777777778 },
    { at: at("07:00"), precipAmountMm: 0, precipProbabilityPct: 0,
      precipFrom: at("06:00"), precipUntil: at("07:00") },
    { at: at("08:00"), temperatureC: 10 },
    { at: at("10:00"), uvIndex: 0, temperatureC: 0 },
    { at: at("11:00"), feelsLikeC: -40 },
  ]);
  const actual = normalizeWeather(fixtures.default).hourlyDetails;
  expect(actual).toHaveLength(6);
  expect(actual?.every((detail) => !("precipProbabilityPct" in detail))).toBe(true);
  expect(normalizeWeather(fixtures.fractionalOffset).hourlyDetails?.[0]).toEqual({
    at: at("04:15"), temperatureC: 15.555555555555557, feelsLikeC: 15.555555555555557,
    precipAmountMm: 0, precipFrom: at("03:15"), precipUntil: at("04:15"),
  });
});

it("rejects malformed measurements and bounds independently", () => {
  expect(normalizeWeather(fixtures.mixedInvalid).hourlyDetails).toEqual([
    { at: at("05:00"), temperatureC: 0, feelsLikeC: -10 },
    { at: at("06:00"), temperatureC: -17.77777777777778 },
    { at: at("07:00"), precipAmountMm: 0, precipFrom: at("06:00"), precipUntil: at("07:00") },
    { at: at("08:00"), temperatureC: 10 },
    { at: at("10:00"), uvIndex: 0 },
  ]);
  const from = at("04:00"), until = at("05:00");
  const wholeSecond = { at: "2026-11-01T08:00:00Z", precipAmountMm: 1,
    precipFrom: "2026-11-01T07:00:00Z", precipUntil: at("08:00") };
  const milliseconds = { at: "2026-11-01T09:00:00.999Z", precipAmountMm: 2,
    precipFrom: "2026-11-01T08:00:00.999Z", precipUntil: "2026-11-01T09:00:00.999Z" };
  const weather = normalizeWeather({
    ...fixtures.legacy,
    hourlyDetails: [
      { at: until, temperatureC: false, feelsLikeC: true, precipAmountMm: true,
        precipProbabilityPct: false, precipFrom: from, precipUntil: until,
        uvIndex: 0, windGustMps: 8, wbgtC: -3, solarRadiationWm2: 5,
        solarEnergyMjm2: 0, severeRisk: 100, futureMetric: 42 },
      { at: until, precipAmountMm: -1, precipProbabilityPct: 100, precipFrom: from, precipUntil: until },
      { at: until, temperatureC: 0, precipAmountMm: 2,
        precipFrom: until, precipUntil: at("06:00") },
      { at: until, precipFrom: from, precipUntil: until },
      { at: "2026-02-30T05:00:00.000Z", temperatureC: 5 },
      wholeSecond,
      milliseconds,
    ],
  });
  expect(weather.hourlyDetails).toEqual([
    { at: until, uvIndex: 0, windGustMps: 8, wbgtC: -3,
      solarRadiationWm2: 5, solarEnergyMjm2: 0, severeRisk: 100 },
    { at: until, precipProbabilityPct: 100, precipFrom: from, precipUntil: until },
    { at: until, temperatureC: 0 },
    wholeSecond,
    milliseconds,
  ]);
});
