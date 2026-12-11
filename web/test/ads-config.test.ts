import { describe, expect, it } from "vitest";
import { FIXTURE_CLIENT, readAdSettings } from "../src/ads/config";

// #3277 spec "Build configuration": BC-1 to BC-4.
const CLIENT = "ca-pub-1234567890123456";
const unit = (slot: string, layoutKey = "-fb+5w+4e-db+86") => ({ slot, layoutKey });
const UNITS = {
  weather: { light: unit("1111111111"), dark: unit("2222222222") },
  air: { light: unit("3333333333"), dark: unit("4444444444") },
  places: { light: unit("5555555555"), dark: unit("6666666666") },
};
const env = (client?: string, units?: unknown, extra: Record<string, string> = {}) => ({
  VITE_ADSENSE_CLIENT: client,
  VITE_ADSENSE_UNITS: units === undefined ? undefined : typeof units === "string" ? units : JSON.stringify(units),
  ...extra,
});

describe("readAdSettings (BC-1 to BC-4)", () => {
  it("BC-1 both values absent or empty: an ad-free build", () => {
    expect(readAdSettings({})).toBeNull();
    expect(readAdSettings(env("", ""))).toBeNull();
    expect(readAdSettings(env(" ", "  "))).toBeNull();
    expect(readAdSettings(env(undefined, ""))).toBeNull();
  });

  it("BC-2 both values valid: the publisher and every listed placement with its two units", () => {
    expect(readAdSettings(env(CLIENT, UNITS))).toEqual({ client: CLIENT, units: UNITS });
    // A placement missing from the object has no slot.
    expect(readAdSettings(env(CLIENT, { weather: UNITS.weather }))).toEqual({
      client: CLIENT,
      units: { weather: UNITS.weather },
    });
    // The fixture publisher ID is a valid value for the build; the uploader refuses it (BC-5).
    expect(readAdSettings(env(FIXTURE_CLIENT, UNITS))?.client).toBe("ca-pub-0000000000000000");
  });

  it("BC-3 only one value: the build fails naming the missing value", () => {
    expect(() => readAdSettings(env(CLIENT))).toThrow(/VITE_ADSENSE_UNITS/);
    expect(() => readAdSettings(env("", UNITS))).toThrow(/VITE_ADSENSE_CLIENT/);
  });

  it("BC-3 a malformed publisher ID fails naming VITE_ADSENSE_CLIENT", () => {
    for (const client of [
      "pub-1234567890123456",
      "ca-pub-123456789012345",
      "ca-pub-12345678901234567",
      "ca-pub-12345678901234ab",
      " ca-pub-1234567890123456",
      "ca-pub-1234567890123456\n",
    ])
      expect(() => readAdSettings(env(client, UNITS)), client).toThrow(/VITE_ADSENSE_CLIENT/);
  });

  it("BC-3 invalid JSON, an unknown placement, a placement without both themes, an empty slot fail naming VITE_ADSENSE_UNITS", () => {
    for (const units of [
      "{",
      "[]",
      "null",
      '"weather"',
      {},
      { banner: UNITS.weather },
      { weather: { light: UNITS.weather.light } },
      { weather: { dark: UNITS.weather.dark } },
      { weather: { ...UNITS.weather, sepia: unit("7") } },
      { weather: { light: unit(""), dark: unit("2") } },
      { weather: { light: unit("12a"), dark: unit("2") } },
      { weather: { light: { slot: 1 }, dark: unit("2") } },
      { weather: { light: unit("1", ""), dark: unit("2") } },
      { weather: { light: unit("1", "a b"), dark: unit("2") } },
      { weather: { light: { ...unit("1"), format: "fluid" }, dark: unit("2") } },
      { weather: "1111" },
    ])
      expect(() => readAdSettings(env(CLIENT, units)), JSON.stringify(units)).toThrow(
        /VITE_ADSENSE_UNITS/,
      );
  });

  it("BC-4 valid values with VITE_WEB_MODE=demo fail: demo builds never carry ads", () => {
    expect(() => readAdSettings(env(CLIENT, UNITS, { VITE_WEB_MODE: "demo" }))).toThrow(/demo/);
    // A demo build without ad values is fine.
    expect(readAdSettings(env("", "", { VITE_WEB_MODE: "demo" }))).toBeNull();
    expect(readAdSettings(env(CLIENT, UNITS, { VITE_WEB_MODE: "live" }))?.client).toBe(CLIENT);
  });
});
