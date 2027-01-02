import { expect, it } from "vitest";
import { setNumberLocale, type ForecastSelection, type Weather } from "@todayweather/core";
import { forecastHourLabels, forecastMessages, presentationChange } from "../src/forecast-presentation";
import { cityTime } from "../src/regional-weather";
import { setLanguage } from "../src/i18n";

const start = Date.parse("2026-12-13T23:00:00Z");
const weather = { units: { temperatureUnit: "C" } } as Weather;
const fact = { id: "opaque", topic: "comparison" as const, kind: "range" as const, atMs: start, canonicalValue: 4, lowC: 6.4, highC: 10.4 };
const range = {
  owner: "structured", supportingIds: ["opaque"], groupedIds: [], nextChangeMs: null,
  pairing: "unknown", weatherAtMs: null, airAtMs: null, weatherEligibleUntilMs: null,
  airEligibleUntilMs: null, weatherPrecision: null, rankedPhrases: [], additionalWarningCount: 0,
  weatherClock: null, airClock: null, supportingFacts: [fact], rows: [{ ...fact, topic: "range", action: null, untilMs: null, eligibleUntilMs: null }],
} as ForecastSelection;

it("labels French daily endpoints in descending order and supplies a date without a clock reading", async () => {
  await setLanguage("fr");
  setNumberLocale("fr-FR");
  try {
    const [message] = forecastMessages(range, weather, [], "Europe/Paris", start);
    expect(message.text).toContain("Maximale 10,4°C, minimale 6,4°C");
    expect(message.text).toContain("12-14");
    expect(message.text).not.toMatch(/0?0:00/);
    const spread = { ...range, rows: [{ ...range.rows[0], topic: "comparison" as const }] };
    expect(forecastMessages(spread, weather, [], "Europe/Paris", start)[0].text).toBe(message.text);
  } finally {
    await setLanguage("ko");
    setNumberLocale("ko-KR");
  }
});

it("uses supported fine wind expiry even when a later row owns the B deadline", () => {
  const edge = start + 60_000;
  const selection = { ...range, nextChangeMs: edge + 5_400_000,
    supportingFacts: [{ ...range.supportingFacts[0], canonicalValue: 4, eligibleUntilMs: edge }] };
  expect(presentationChange(selection, edge - 1)).toBe(edge);
  expect(presentationChange(selection, edge)).toBe(edge + 5_400_000);
  expect(presentationChange(selection, edge + 1)).toBe(edge + 5_400_000);
});

it("distinguishes both exact readings in a repeated hour and leaves ambiguous wall time unresolved", () => {
  const time = cityTime({ ...weather, timeZoneId: "Europe/Paris" });
  const first = Date.parse("2026-10-25T02:00:00+02:00");
  const second = Date.parse("2026-10-25T02:00:00+01:00");
  const labels = forecastHourLabels([first, second], time);
  expect(labels.get(first)).toContain("GMT+2");
  expect(labels.get(second)).toContain("GMT+1");
  expect(time.forecastInstant("2026-10-25 02:00")).toBeNaN();
  expect(time.forecastInstant("2026-03-29 02:00")).toBeNaN();
  expect(time.forecastInstant("2026-03-29 04:00")).toBe(Date.parse("2026-03-29T04:00:00+02:00"));
});

it("uses the air clock when reference weather and AQI readings share an instant", async () => {
  await setLanguage("en");
  try {
    const aqi = { id: "epa", topic: "aqi" as const, kind: "observation" as const, atMs: start,
      canonicalValue: 122, scale: "epa" as const };
    for (const basis of ["observation", "modeled", undefined] as const) {
      const selection: ForecastSelection = {
        ...range,
        supportingFacts: [aqi],
        rows: [{ ...aqi, action: null, untilMs: null, eligibleUntilMs: null }],
        weatherClock: { atMs: start, basis: "reference" },
        airClock: { atMs: start, basis },
      };
      const [air] = forecastMessages(selection, weather, [], "Europe/Paris", start);
      expect(air.text).toContain("US EPA AQI · 122");
      expect(air.text).not.toContain("Reference time");
      expect(air.text.match(/00:00/g)).toHaveLength(1);
      if (basis) expect(air.text).toMatch(basis === "observation" ? /observ/i : /model/i);
    }
  } finally {
    await setLanguage("ko");
  }
});
