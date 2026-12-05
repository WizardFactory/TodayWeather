import { describe, expect, it } from "vitest";
import { DEFAULT_UNITS, PLACES } from "@todayweather/core";
import { sameWeatherExceptLanguage, weatherKey } from "../src/state";

// #3277 RQ-4: a language change keeps the weather page's content, and with it the slot and its ad, until the answer in
// the new language arrives. The weather page keeps the previous answer only when the key differs in its language.
describe("weather key language (RQ-4)", () => {
  const seoul = PLACES.find((p) => p.id === "seoul")!;
  const busan = PLACES.find((p) => p.id === "busan")!;
  it("RQ-4 keys that differ only in their language name the same weather", () => {
    expect(sameWeatherExceptLanguage(weatherKey(seoul, DEFAULT_UNITS, "ko"), weatherKey(seoul, DEFAULT_UNITS, "en"))).toBe(
      true,
    );
    expect(sameWeatherExceptLanguage(weatherKey(seoul, DEFAULT_UNITS, "ko"), weatherKey(seoul, DEFAULT_UNITS, "ko"))).toBe(
      true,
    );
  });
  it("RQ-4 another place or other units are other weather", () => {
    expect(sameWeatherExceptLanguage(weatherKey(seoul, DEFAULT_UNITS, "ko"), weatherKey(busan, DEFAULT_UNITS, "en"))).toBe(
      false,
    );
    const fahrenheit = { ...DEFAULT_UNITS, temperatureUnit: "F" as const };
    expect(sameWeatherExceptLanguage(weatherKey(seoul, DEFAULT_UNITS, "ko"), weatherKey(seoul, fahrenheit, "en"))).toBe(
      false,
    );
    expect(sameWeatherExceptLanguage("none", weatherKey(seoul, DEFAULT_UNITS, "ko"))).toBe(false);
    expect(sameWeatherExceptLanguage(undefined, weatherKey(seoul, DEFAULT_UNITS, "ko"))).toBe(false);
  });
});
