import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_UNITS, parseUnits } from "@todayweather/core";
import golden from "../../packages/weather-core/test/weather-request.golden.json";
import { directApi } from "../src/direct-api";
import { defaultUnits } from "../src/locale";

// The golden file records what the WebApp sent before core built the request (#3454).
const settings = { transport: "direct", mode: "live", apiOrigin: "https://todayweather.wizardfactory.net" } as const;

async function sent(path: string, language: "ko" | "en" = "ko") {
  const fetcher = vi.fn(async () => new Response(null, { status: 503 }));
  vi.stubGlobal("fetch", fetcher);
  await expect(directApi(path, settings, new AbortController().signal, undefined, language)).rejects.toThrow();
  expect(fetcher).toHaveBeenCalledTimes(1);
  const [url, init] = fetcher.mock.calls[0] as unknown as [string, { headers: Record<string, string> }];
  expect(url.startsWith(settings.apiOrigin)).toBe(true);
  return { path: url.slice(settings.apiOrigin.length), headers: init.headers };
}

afterEach(() => vi.unstubAllGlobals());

describe("weather request bytes", () => {
  it.each(golden.weather)("keeps the path and query for $lat,$lon in $airUnit", async ({ lat, lon, airUnit, path }) => {
    const request = await sent(`/weather?lat=${lat}&lon=${lon}&airUnit=${airUnit}&temperatureUnit=F&windSpeedUnit=mph`);
    expect(request.path).toBe(path);
    expect(request.path).not.toContain("airProvider");
    expect(request.headers).toEqual({ Accept: "application/json", "Accept-Language": "ko" });
  });

  it.each(golden.nation)("keeps the nationwide query in $airUnit", async ({ airUnit, path }) => {
    expect((await sent(`/nation/KR?airUnit=${airUnit}`)).path).toBe(path);
  });

  it("does not forward an airProvider given to the app route", async () => {
    const [seoul] = golden.weather;
    expect((await sent("/weather?lat=37.567&lon=126.978&airProvider=none")).path).toBe(seoul.path);
  });

  it("keeps the display units of every managed and unmanaged country", () => {
    for (const [country, units] of Object.entries(golden.units))
      expect(defaultUnits(country === "null" ? null : country), country).toEqual(units);
    expect(parseUnits({})).toEqual(DEFAULT_UNITS);
  });
});
