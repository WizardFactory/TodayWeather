import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import kma from "../../docs/rewrite/examples/client-kma-response.json";
import world from "../../docs/rewrite/examples/client-world-response.json";
import { DEFAULT_UNITS, PLACES, type Weather } from "@todayweather/core";
const json = (body: unknown) =>
  new Response(JSON.stringify(body), {
    headers: { "Content-Type": "application/json" },
  });
let fetcher: ReturnType<typeof vi.fn>;
beforeEach(() => {
  vi.resetModules();
  vi.stubEnv("VITE_WEB_TRANSPORT", "direct");
  vi.stubEnv("VITE_WEB_MODE", "live");
  fetcher = vi.fn();
  vi.stubGlobal("fetch", fetcher);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
describe("static browser API transport", () => {
  it("serves catalog, search and disabled capabilities without a server", async () => {
    fetcher.mockResolvedValue(json({}));
    const { api } = await import("../src/api");
    expect((await api<any>("/capabilities")).notifications.enabled).toBe(false);
    expect((await api<any>("/locations/search?q=부산")).items[0].id).toBe(
      "busan",
    );
    expect((await api<any>("/places/seoul")).id).toBe("seoul");
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("requests canonical units and normalizes domestic display units once", async () => {
    fetcher.mockResolvedValue(json(kma.response));
    const { api } = await import("../src/api");
    const w = await api<Weather>(
      "/weather?lat=37.567&lon=126.978&temperatureUnit=F",
    );
    expect(w.current.temperature).toBeCloseTo(69.8);
    const [url, init] = fetcher.mock.calls[0];
    const u = new URL(url);
    expect(u.origin).toBe("https://todayweather.wizardfactory.net");
    expect(u.pathname).toBe("/weather/v000903/coord/37.567,126.978");
    expect(u.searchParams.get("temperatureUnit")).toBe("C");
    expect(u.searchParams.get("airForecastSource")).toBe("kaq");
    expect(init.credentials).toBe("omit");
    expect(init.headers).not.toHaveProperty("Content-Type");
    expect(w.mode).toBe("live");
  });
  it("uses the captured weather language on retry and keeps the matching air scale", async () => {
    const { fetchWeather } = await import("../src/api");
    const { setLanguage } = await import("../src/i18n");
    const seoul = PLACES.find(({ id }) => id === "seoul")!;
    const units = { ...DEFAULT_UNITS, airUnit: "airkorea_who" };
    const validFrom = Math.floor(Date.now() / 1000);
    const current = {
      ...kma.response.current,
      summary1st: "초미세먼지 나쁨",
      summary1stMeta: { kind: "air", id: "air", validFrom, expiresAt: validFrom + 60 },
    };
    fetcher.mockImplementationOnce(async () => {
      await setLanguage("en");
      return new Response(null, { status: 502 });
    }).mockImplementation(() => json({ ...kma.response, units, current }));

    const signal = new AbortController().signal;
    const { weather } = await fetchWeather(seoul, units, signal, false);
    expect(fetcher.mock.calls.map(([, init]) => init.headers["Accept-Language"])).toEqual(["ko", "ko"]);
    expect(new URL(fetcher.mock.calls[1][0]).searchParams.get("airUnit")).toBe("airkorea_who");
    expect(weather.rankedSummary?.first.text).toBe(current.summary1st);
    expect((await fetchWeather(seoul, units, signal, false)).weather.rankedSummary).toBeUndefined();
    expect(fetcher.mock.calls[2][1].headers["Accept-Language"]).toBe("en");
  });
  it("normalizes world data and maps coordinate/address geocoding", async () => {
    const { api } = await import("../src/api");
    fetcher.mockResolvedValueOnce(json(world.response));
    expect(
      (await api<Weather>("/weather?lat=48.85&lon=2.35&airUnit=airnow")).source,
    ).toBe("VC");
    fetcher.mockImplementation(() =>
      json({
        address: "서울",
        country: "KR",
        location: { lat: 37.567, long: 126.978 },
      }),
    );
    expect((await api<any>("/locations/resolve?q=서울")).lon).toBe(126.978);
    expect(fetcher.mock.calls[1][0]).toContain(
      "/geocode/v000903/addr/%EC%84%9C%EC%9A%B8",
    );
    await api("/locations/reverse?lat=37.567&lon=126.978");
    expect(fetcher.mock.calls[2][0]).toContain(
      "/geocode/v000903/coord/37.567,126.978",
    );
  });
  it("reads advertised coordinate air separately and preserves the original AQI scale", async () => {
    const { api, fetchCoordinateAirForecast } = await import("../src/api");
    const retrievedAt = new Date().toISOString();
    const future = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    fetcher
      .mockResolvedValueOnce(json({
        ...world.response, airForecastAvailable: true,
        location: { lat: -34.901, long: -56.165 },
        timezone: { timezoneId: "America/Montevideo" },
      }))
      .mockResolvedValueOnce(json({
        source: "openweather", attribution: "OpenWeather", retrievedAt,
        rows: [{ at: future, pollutants: { pm25: 0, pm10: 12, o3: 0.03 }, indexes: { owm: 2, uaqi: 23 } }],
      }));
    const weather = await api<Weather>("/weather?lat=-34.901&lon=-56.165&airUnit=airnow");
    const signal = new AbortController().signal;
    expect(weather.timeZoneId).toBe("America/Montevideo");
    expect(await fetchCoordinateAirForecast(weather, signal)).toEqual({
      source: "openweather", attribution: "OpenWeather", retrievedAt,
      rows: [{ at: future, pollutants: { pm25: 0, pm10: 12, o3: 0.03 }, indexes: { owm: 2 } }],
    });
    expect(fetcher.mock.calls[1][0]).toContain("/weather/v000903/coord/-34.901,-56.165/air-forecast");
    expect(fetcher.mock.calls[1][1].cache).toBe("no-store");
    await expect(fetchCoordinateAirForecast({ ...weather, mode: "demo" }, signal)).resolves.toBeUndefined();
    expect(fetcher).toHaveBeenCalledTimes(2);
    fetcher.mockRejectedValueOnce(new TypeError("Offline"));
    await expect(fetchCoordinateAirForecast(weather, signal)).resolves.toBeUndefined();
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(weather.current.temperature).not.toBeNull();
  });
  it("reads a viewed pollen date without fabricating missing species levels", async () => {
    const { api, fetchCoordinatePollenForecast } = await import("../src/api");
    const retrievedAt = new Date().toISOString();
    fetcher
      .mockResolvedValueOnce(json({
        ...world.response, pollenForecastAvailable: true,
        location: { lat: 35.681, long: 139.767 }, country: "JP",
      }))
      .mockResolvedValueOnce(json({
        source: "google", attribution: "Google Maps", region: "JP", retrievedAt,
        days: [{dateUtc: "2026-11-20", plants: [{code: "JAPANESE_CEDAR"}, {code: "JAPANESE_CYPRESS", index: 0}], types: []}],
      }));
    const weather = await api<Weather>("/weather?lat=35.681&lon=139.767&airUnit=airnow");
    const signal = new AbortController().signal;
    expect(await fetchCoordinatePollenForecast(weather, signal)).toEqual({
      source: "google", attribution: "Google Maps", region: "JP", retrievedAt,
      days: [{dateUtc: "2026-11-20", plants: [{code: "JAPANESE_CEDAR"}, {code: "JAPANESE_CYPRESS", index: 0}], types: []}],
    });
    expect(fetcher.mock.calls[1][0]).toContain("/weather/v000903/coord/35.681,139.767/pollen-forecast");
    expect(fetcher.mock.calls[1][1].cache).toBe("no-store");
    await expect(fetchCoordinatePollenForecast({ ...weather, coordinatePollenForecastAvailable: undefined }, signal)).resolves.toBeUndefined();
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it("reads CAMS Europe local-civil-day pollen forecast and rejects invalid hours or negative concentrations", async () => {
    const { api, fetchCoordinatePollenForecast } = await import("../src/api");
    const retrievedAt = new Date().toISOString();
    const referenceTime = new Date(Date.now() - 3_600_000).toISOString();
    fetcher
      .mockResolvedValueOnce(json({
        ...world.response, pollenForecastAvailable: true,
        location: { lat: 48.8566, long: 2.3522 }, country: "FR",
      }))
      .mockResolvedValueOnce(json({
        source: "cams_europe",
        attribution: "Copernicus Atmosphere Monitoring Service (CAMS) via Open-Meteo (CC BY 4.0)",
        region: "FR",
        timeZone: "Europe/Paris",
        unit: "grains/m3",
        aggregation: "daily-max",
        referenceTime,
        retrievedAt,
        days: [{
          dateLocal: "2026-10-25",
          hours: 25,
          plants: [{ code: "GRASS", concentration: 0 }, { code: "BIRCH", concentration: -1 }, { code: "ALDER" }],
          types: [],
        }],
      }))
      .mockResolvedValueOnce(json({
        source: "cams_europe",
        attribution: "Copernicus Atmosphere Monitoring Service (CAMS) via Open-Meteo (CC BY 4.0)",
        region: "FR",
        timeZone: "Europe/Paris",
        unit: "grains/m3",
        aggregation: "daily-max",
        referenceTime,
        retrievedAt,
        days: [{ dateLocal: "2026-10-25", hours: 22, plants: [{ code: "GRASS", concentration: 1 }], types: [] }],
      }));
    const weather = await api<Weather>("/weather?lat=48.8566&lon=2.3522&airUnit=airnow");
    const signal = new AbortController().signal;
    expect(await fetchCoordinatePollenForecast(weather, signal)).toEqual({
      source: "cams_europe",
      attribution: "Copernicus Atmosphere Monitoring Service (CAMS) via Open-Meteo (CC BY 4.0)",
      region: "FR",
      timeZone: "Europe/Paris",
      unit: "grains/m3",
      aggregation: "daily-max",
      referenceTime,
      retrievedAt,
      days: [{
        dateLocal: "2026-10-25",
        hours: 25,
        plants: [{ code: "GRASS", concentration: 0 }, { code: "BIRCH" }, { code: "ALDER" }],
        types: [],
      }],
    });
    await expect(fetchCoordinatePollenForecast(weather, signal)).resolves.toBeUndefined();
  });
  it("rejects invalid input and notification writes locally", async () => {
    fetcher.mockResolvedValue(json({}));
    const { api } = await import("../src/api");
    await expect(api("/weather?lat=999&lon=1")).rejects.toThrow();
    await expect(api("/locations/resolve?q=a")).rejects.toThrow();
    await expect(
      api("/installations", undefined, { method: "POST" }),
    ).rejects.toThrow();
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("rejects malformed geocodes, unknown sources, HTML and oversized responses", async () => {
    const { api } = await import("../src/api");
    fetcher.mockResolvedValueOnce(
      json({ location: { lat: null, long: null } }),
    );
    await expect(api("/locations/reverse?lat=0&lon=0")).rejects.toThrow();
    fetcher.mockResolvedValueOnce(json({ source: "unknown" }));
    await expect(api("/weather?lat=0&lon=0")).rejects.toThrow();
    fetcher.mockResolvedValueOnce(new Response("<html/>"));
    await expect(api("/weather?lat=0&lon=0")).rejects.toThrow();
    fetcher.mockResolvedValueOnce(
      new Response(" ".repeat(2_000_001), {
        headers: { "Content-Type": "application/json" },
      }),
    );
    await expect(api("/weather?lat=0&lon=0")).rejects.toThrow();
  });
  it("does not mask upstream failures with demo data and honors cancellation", async () => {
    fetcher.mockRejectedValue(new TypeError("Failed to fetch"));
    const { api } = await import("../src/api");
    await expect(api("/weather?lat=0&lon=0")).rejects.toThrow();
    const c = new AbortController();
    c.abort();
    await expect(api("/places", c.signal)).rejects.toThrow();
  });
  it("localizes network/CORS errors and preserves cancellation identity", async () => {
    const { api } = await import("../src/api");
    fetcher.mockRejectedValue(
      new TypeError("Failed to fetch internal.example"),
    );
    await expect(api("/weather?lat=35.69&lon=139.692")).rejects.toThrow(
      "연결하지 못했습니다",
    );
    const c = new AbortController();
    const reason = new DOMException("cancelled", "AbortError");
    fetcher.mockImplementation(async () => {
      c.abort(reason);
      throw new TypeError("Failed to fetch");
    });
    await expect(api("/weather?lat=35.69&lon=139.692", c.signal)).rejects.toBe(
      reason,
    );
  });
  it("explicit demo mode works without network and labels data", async () => {
    vi.stubEnv("VITE_WEB_MODE", "demo");
    fetcher.mockRejectedValue(new Error("No network"));
    const { api } = await import("../src/api");
    expect((await api<Weather>("/weather?lat=37.567&lon=126.978")).mode).toBe(
      "demo",
    );
    expect(await api<any>("/nation/KR")).toBeDefined();
    expect(await api<any>("/warnings/KR")).toBeDefined();
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("CODEX-3285-33 a demo current location keeps its ID and address through save, reload and an older build's rewrite", async () => {
    vi.stubEnv("VITE_WEB_MODE", "demo");
    fetcher.mockRejectedValue(new Error("No network"));
    const { api } = await import("../src/api");
    const { addPlace, defaultState, restoreState, STATE_KEY } = await import("../src/state");
    const { placeSegment } = await import("../src/addresses");
    // Near Seoul but not at its catalog point: the answer carries the point's own coordinate ID, as live mode does.
    const here = await api<import("@todayweather/core").Place>("/locations/reverse?lat=37.573&lon=126.978");
    expect(here.id).toBe("p_37.573_126.978");
    const salt = "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8";
    const saved = addPlace(defaultState(), { ...here, current: true });
    const address = placeSegment(saved.places, salt, here.id);
    const reloaded = restoreState({ getItem: () => JSON.stringify(saved) });
    expect(reloaded.places.map((p) => p.id)).toEqual([here.id]);
    expect(placeSegment(reloaded.places, salt, here.id)).toBe(address);
    // An older build rewrites the preferences with the fields it knows; the ID survives.
    const rewritten = JSON.stringify({
      version: 1,
      places: reloaded.places.map(({ id, name, address, country, lat, lon, current }) => ({
        id, name, address, country, lat, lon, ...(current ? { current } : {}),
      })),
      selectedId: reloaded.selectedId,
      settings: reloaded.settings,
    });
    const back = restoreState({ getItem: (key) => (key === STATE_KEY ? rewritten : null) });
    expect(back.places.map((p) => p.id)).toEqual([here.id]);
    expect(back.selectedId).toBe(here.id);
    expect(placeSegment(back.places, salt, here.id)).toBe(address);
  });
  it("rejects removed proxy mode instead of silently changing transport", async () => {
    vi.stubEnv("VITE_WEB_TRANSPORT", "proxy");
    await expect(import("../src/api")).rejects.toThrow("direct");
    expect(fetcher).not.toHaveBeenCalled();
  });
});

it("loads warnings for the viewed coordinates and expires source coverage on read", async () => {
  const { fetchCoordinateWarnings } = await import("../src/api");
  const { warningsAt } = await import("@todayweather/core");
  const now = Date.now();
  const stamp = (offset: number) => new Date(now + offset).toISOString();
  const place = { id: "barcelona", name: "Barcelona", address: "", country: "ES", lat: 41.3874, lon: 2.1686 };
  const snapshot = {
    location: {lat: place.lat, lon: place.lon, country: "ES"},
    checkedAt: stamp(0),
    sources: [{issuer: "AEMET", state: "current", asOf: stamp(-1000), freshUntil: stamp(60000)}],
    warnings: [{issuer: "AEMET", id: "warning", language: "es-ES", headline: "Aviso", event: "Lluvia", effectiveAt: stamp(-1000), expiresAt: stamp(90000)}],
  };
  const additive = {
    ...snapshot,
    warnings: snapshot.warnings.map(warning => ({
      ...warning, translation: {
        sourceLanguage: "es-ES", targetLanguage: "ko",
        fields: {headline: {status: "fallback", renderLanguage: "es-ES"}},
      },
    })),
  };
  fetcher.mockResolvedValueOnce(json(snapshot)).mockResolvedValueOnce(json(additive)).mockResolvedValueOnce(json(snapshot));
  const result = await fetchCoordinateWarnings(place, new AbortController().signal);
  expect(result?.warnings[0]).toMatchObject({id: "warning", language: "es-ES", headline: "Aviso"});
  const localized = await fetchCoordinateWarnings(place, new AbortController().signal);
  expect(localized?.warnings[0]).toMatchObject({id: "warning", language: "es-ES", headline: "Aviso"});
  const [url, init] = fetcher.mock.calls[0];
  expect(new URL(url).pathname).toBe("/weather/v000903/coord/41.3874,2.1686/warnings");
  expect(init.cache).toBe("no-store");
  expect(warningsAt(result!, now + 60000).sources[0].state).toBe("unavailable");
  expect(warningsAt(result!, now + 60000).warnings).toEqual([]);
  expect(await fetchCoordinateWarnings({...place, lat: 40.4168}, new AbortController().signal)).toBeUndefined();
});

it("sends five warning preferences and discards a late response from an earlier same-settings request", async () => {
  const { api, fetchCoordinateWarnings } = await import("../src/api");
  const place = {id: "madrid", name: "Madrid", address: "", country: "ES", lat: 40.4168, lon: -3.7038};
  const metric = {...DEFAULT_UNITS, temperatureUnit: "C" as const};
  const imperial = {...metric, temperatureUnit: "F" as const, windSpeedUnit: "mph" as const};
  const response = {
    location: {lat: place.lat, lon: place.lon, country: "ES"},
    checkedAt: new Date().toISOString(),
    sources: [{issuer: "AEMET", state: "unavailable"}],
    warnings: [],
  };
  let release!: (response: Response) => void;
  fetcher.mockImplementationOnce(() => new Promise<Response>(resolve => { release = resolve; }))
    .mockResolvedValueOnce(json(response)).mockResolvedValueOnce(json(response)).mockResolvedValueOnce(json([]));
  const first = new AbortController();
  const old = fetchCoordinateWarnings(place, first.signal, metric);
  const discarded = old.catch(error => error);
  first.abort();
  const fahrenheit = await fetchCoordinateWarnings(place, new AbortController().signal, imperial);
  const celsius = await fetchCoordinateWarnings(place, new AbortController().signal, metric);
  release(json(response));
  expect(await discarded).toMatchObject({name: "AbortError"});
  expect(fahrenheit?.location).toMatchObject({lat: place.lat, lon: place.lon});
  expect(celsius?.location).toMatchObject({lat: place.lat, lon: place.lon});
  await api("/warnings/KR?temperatureUnit=F&temperatureUnit=C&pressureUnit=inHg&airUnit=airnow");
  const calls = fetcher.mock.calls.map(([url, init]) => ({url: new URL(url), init}));
  expect(calls.slice(0, 3).map(({url}) => url.searchParams.get("temperatureUnit"))).toEqual(["C", "F", "C"]);
  expect(Object.fromEntries(calls[1].url.searchParams)).toEqual({
    temperatureUnit: "F", windSpeedUnit: "mph", pressureUnit: imperial.pressureUnit,
    distanceUnit: imperial.distanceUnit, precipitationUnit: imperial.precipitationUnit,
  });
  expect(calls[3].url.pathname).toBe("/v000903/kma/special");
  expect([...calls[3].url.searchParams]).toEqual([["temperatureUnit", "F"], ["temperatureUnit", "C"], ["pressureUnit", "inHg"]]);
  expect(calls.every(({init}) => init.cache === "no-store" && init.headers["Accept-Language"])).toBe(true);
});

it("keeps exact warning coordinates through search, GPS and saved place restore", async () => {
  const { api, fetchCoordinateWarnings } = await import("../src/api");
  const { addPlace, defaultState, restoreState, weatherKey } = await import("../src/state");
  const point = {lat: 41.2342678, lon: 1.5947185};
  const view = {address: "Catalonia", country: "ES", location: {lat: point.lat, long: point.lon}};
  const snapshot = {
    location: {...point, country: "ES"},
    checkedAt: new Date().toISOString(),
    sources: [{issuer: "AEMET", state: "unavailable"}],
    warnings: [],
  };
  fetcher.mockResolvedValueOnce(json(view)).mockResolvedValueOnce(json({
    ...view, location: {lat: 41.234, long: 1.595},
  })).mockResolvedValueOnce(json(snapshot)).mockResolvedValueOnce(json(snapshot)).mockResolvedValueOnce(json(snapshot));
  const resolved = await api<import("@todayweather/core").Place>("/locations/resolve?q=Catalonia");
  const gps = await api<import("@todayweather/core").Place>(`/locations/reverse?lat=${point.lat}&lon=${point.lon}`);
  expect(resolved.lat).toBe(41.234);
  expect(gps.lon).toBe(1.595);
  for (const place of [resolved, gps]) {
    const state = restoreState({getItem: () => JSON.stringify({...defaultState(), places: [place]})});
    const result = await fetchCoordinateWarnings(state.places[0], new AbortController().signal);
    expect(result?.location).toMatchObject(point);
  }
  const legacyGps = {...gps, current: true};
  delete legacyGps.warningLocation;
  const legacy = restoreState({getItem: () => JSON.stringify({...defaultState(), places: [legacyGps]})});
  const updated = addPlace(legacy, {...gps, current: true});
  expect(updated.selectedId).toBe(legacyGps.id);
  expect(weatherKey(updated.places[0], DEFAULT_UNITS)).toBe(weatherKey(legacyGps, DEFAULT_UNITS));
  const current = await fetchCoordinateWarnings(updated.places[0], new AbortController().signal);
  expect(current?.location).toMatchObject(point);
  for (const [url] of fetcher.mock.calls.slice(2)) {
    expect(new URL(url).pathname).toBe("/weather/v000903/coord/41.2342678,1.5947185/warnings");
  }
});
