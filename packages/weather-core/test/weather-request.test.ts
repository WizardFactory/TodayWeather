import { describe, expect, it } from "vitest";
import { MANAGED_REGIONS, PLACES } from "@todayweather/core";
import {
  AIR_PROVIDERS,
  regionalUnits,
  weatherQuery,
  weatherRequest,
  type WeatherRequest,
} from "@todayweather/core/weather-request";
import golden from "./weather-request.golden.json";

const { lat, lon } = PLACES.find(({ id }) => id === "seoul")!;
const seoul: WeatherRequest = { lat, lon, airUnit: "airkorea" };
const invalid = (change: object) => () => weatherRequest({ ...seoul, ...change } as WeatherRequest);

describe("weatherRequest", () => {
  it("gives the recorded WebApp bytes when no provider is named", () => {
    for (const { path, ...request } of golden.weather) expect(weatherRequest(request)).toBe(path);
    expect(weatherRequest({ ...seoul, airProvider: undefined })).toBe(golden.weather[0].path);
  });

  it("gives the recorded nationwide query", () => {
    for (const { airUnit, path } of golden.nation) expect(`/v000903/nation/KR?${weatherQuery({ airUnit })}`).toBe(path);
  });

  it("adds the provider as the last pair", () => {
    expect(AIR_PROVIDERS).toEqual(["none", "airkorea", "openweather", "visualcrossing"]);
    for (const airProvider of AIR_PROVIDERS)
      expect(weatherRequest({ airProvider, ...seoul })).toBe(`${golden.weather[0].path}&airProvider=${airProvider}`);
  });

  it.each([
    ["NaN latitude", { lat: NaN }],
    ["infinite longitude", { lon: Infinity }],
    ["missing latitude", { lat: undefined }],
    ["latitude above 90", { lat: 90.001 }],
    ["longitude below -180", { lon: -180.001 }],
  ])("rejects a %s", (_name, change) => {
    expect(invalid(change)).toThrow("Invalid coordinates");
  });

  it.each(["", "AIRKOREA", "caqi", undefined])("rejects the air unit %j", (airUnit) => {
    expect(invalid({ airUnit })).toThrow("Invalid airUnit");
  });

  it.each(["", "None", " none", "google", null])("rejects the provider %j", (airProvider) => {
    expect(invalid({ airProvider })).toThrow("Invalid airProvider");
  });
});

describe("regionalUnits", () => {
  it("gives the recorded defaults of all managed countries and of any other", () => {
    expect(Object.keys(golden.units)).toEqual([...MANAGED_REGIONS, "VN", "SG", "null"]);
    for (const [country, units] of Object.entries(golden.units))
      expect(regionalUnits(country === "null" ? null : country), country).toEqual(units);
    expect(regionalUnits("constructor")).toEqual(golden.units.null);
  });

  it("gives every caller its own object", () => {
    regionalUnits("KR").airUnit = "changed";
    expect(regionalUnits("KR").airUnit).toBe("airkorea");
  });
});
