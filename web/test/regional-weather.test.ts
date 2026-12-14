import { expect, it } from "vitest";
import { normalizeWeather } from "@todayweather/core";
import demo from "../src/demo/weather.json";
import {
  cityTime,
  regionalForecast,
  regionalWarnings,
  rememberRegionalSource,
} from "../src/regional-weather";

it("FC-9 evaluates sustained wind on canonical values before rendering Beaufort", () => {
  const now = Date.parse("2026-04-15T00:00:00Z");
  const raw = {
    ...demo,
    country: "GB",
    timezone: { timezoneId: "Europe/London" },
    hourly: [{ date: "20260415", time: 2, t1h: 12, wsd: 10.8 }],
  };
  const display = normalizeWeather(raw, {
    units: { ...raw.units, windSpeedUnit: "bft" },
  });
  expect(display.hourly[0].wind).toBe(6);
  expect(
    regionalForecast(display, now, false, undefined, undefined).tier1Keys,
  ).not.toContain("wind_gust");
  rememberRegionalSource(display, normalizeWeather(raw, {}), raw);
  const policy = regionalForecast(display, now, false, undefined, undefined);
  expect(policy.tier1Keys).toContain("wind_gust");
  expect(policy.windKind).toBe("sustained");
  expect(policy.pills).toContain("wind");
});

it("FC-4 uses the viewed timezone on both sides of a daylight-saving transition", () => {
  const weather = normalizeWeather({
    ...demo,
    timezone: { timezoneId: "Europe/Paris" },
  });
  const time = cityTime(weather);
  expect(time.wallToInstant("2026-03-29 00:00:00")).toBe(
    Date.parse("2026-03-28T23:00:00Z"),
  );
  expect(time.wallToInstant("2026-03-30 00:00:00")).toBe(
    Date.parse("2026-03-29T22:00:00Z"),
  );
});

it("MN-5 MN-6 restricts citations to the agency and clears the warning before expiresAt when endsAt is earlier", () => {
  const ms = Date.parse("2026-04-15T00:00:00Z");
  const stamp = (offset: number) => new Date(ms + offset).toISOString();
  const weather = normalizeWeather({ ...demo, country: "ES" });
  const response = {
    location: { lat: 40.417, lon: -3.704 },
    checkedAt: stamp(0),
    sources: [
      {
        issuer: "AEMET",
        state: "current" as const,
        freshUntil: stamp(1000),
        asOf: stamp(0),
        sourceUrl: "https://www.aemet.es/es/eltiempo/prediccion/avisos",
      },
    ],
    warnings: [
      {
        id: "wind",
        issuer: "AEMET",
        event: "Wind",
        sourceUrl: "https://www.aemet.es.example.com/",
        effectiveAt: stamp(-100),
        expiresAt: stamp(900),
        endsAt: stamp(450),
      },
    ],
  };
  expect(regionalWarnings(weather, true, response, ms)[0]).toMatchObject({
    sourceUrl: response.sources[0].sourceUrl,
    end: ms + 450,
  });
  expect(regionalWarnings(weather, true, response, ms + 450)).toEqual([]);
  expect(regionalWarnings(weather, false, response, ms)).toEqual([]);
});
