import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { selectForecast, placeId, type Weather } from "@todayweather/core";
import { directApi } from "../src/direct-api";
import { QueryClient } from "@tanstack/react-query";
import { SelectionProducts, selectionTargets, bindSelectionSupplement, regionalSelectionInput, selectionRequestForWeather } from "../src/regional-weather";

type SavedCase = {
  id: string; file: string; digest: string; now: number; weather: number; air: number; airUnit: string; language: string;
};

function readCases(): SavedCase[] {
  const manifest = process.env.TW_SELECTION_SAVED_MANIFEST;
  if (manifest) {
    const cases: SavedCase[] = JSON.parse(readFileSync(manifest, "utf8"));
    expect(cases.map(c => c.id).sort()).toEqual(["06", "10", "32", "34", "40", "47"]);
    return cases;
  }
  const file = new URL("../../specs/issue-3464-selection-fixtures/kathmandu-airnow-elevated.json", import.meta.url).pathname;
  return [{ id: "W1", file, digest: "", now: 1790521200000, weather: 1790518800000, air: 1790517600000,
    airUnit: "airnow", language: "en" }];
}

it("replays offline through the actual loader, rejects late scope, and expires independently", async () => {
  for (const item of readCases()) {
    const body = readFileSync(item.file);
    if (item.digest) expect(createHash("sha256").update(body).digest("hex")).toBe(item.digest);
    const raw = JSON.parse(body.toString());
    const { lat, long } = raw.location;
    const upstream = vi.fn(async (request: string) => {
      const url = new URL(request);
      expect(url.origin).toBe("https://fixture.invalid");
      expect(url.pathname).toBe(`/weather/v000903/coord/${lat},${long}`);
      expect(url.searchParams.get("airUnit")).toBe(item.airUnit);
      return new Response(body.toString(), { headers: { "content-type": "application/json" } });
    });
    vi.stubGlobal("fetch", upstream);
    try {
      const path = `/weather?lat=${lat}&lon=${long}&airUnit=${item.airUnit}`;
      const weather = await directApi(path, { transport: "direct", mode: "live", apiOrigin: "https://fixture.invalid" },
        new AbortController().signal, undefined, item.language) as Weather;
      const request = selectionRequestForWeather(weather)!;
      expect(request.version).toBe("v000903");
      const scope = { ...request, placeId: weather.location.id, country: raw.country, version: "v000903", status: "live" as const };
      const input = regionalSelectionInput(weather, scope, item.now);
      const result = selectForecast(scope, input, item.now);
      expect(result.weatherAtMs, item.id).toBe(item.weather);
      expect(result.airAtMs, item.id).toBe(item.air);
      expect(result.rows.length).toBeLessThanOrEqual(2);
      if (item.id === "34" || item.id === "W1") {
        expect(result.rows[0]).toMatchObject({ topic: "aqi", action: "air", canonicalValue: item.id === "34" ? 122 : 112 });
      }
      if (item.id === "06") {
        expect(result.owner).toBe("compatibility");
        expect(result.supportingFacts.find(f => f.topic === "aqi")?.scale).toBe("airkorea");
      }
      if (item.id === "32") {
        expect(result.rows[0]).toMatchObject({id: "kma:local:1:1", action: "warnings", untilMs: null,
          eligibleUntilMs: item.weather + 3 * 3_600_000});
        expect(result.supportingFacts.find(f => f.id === result.rows[0].id)).toMatchObject({kmaWeather: 1, kmaLevel: 1});
        expect(result.additionalWarningCount).toBe(0);
      }
      if (item.id === "40") expect(result.rows[0]).toMatchObject({ topic: "uv", kind: "window", canonicalValue: 7 });
      if (item.id === "10") {
        expect(result.rows[1]).toMatchObject({ topic: "heat_feels", kind: "observation" });
        expect(result.supportingFacts.find(f => f.id === "gust:1797217200000")).toMatchObject({ canonicalValue: 10.82 });
        expect(result.supportingFacts.filter(f => f.topic === "wind_gust" && f.atMs === 1797217200000)).toHaveLength(1);
        expect(result.supportingFacts.find(f => f.id === "yesterday:" + item.weather)).toMatchObject({ lowC: 19.6, highC: 6.7 });
      }
      if (item.id === "47") expect(result.rows[1]).toMatchObject({ kind: "range", canonicalValue: 10 });
      if (item.id === "10" || item.id === "47") expect(result.rows[0]).toMatchObject({ topic: "rain" });
      const late = { ...scope, generation: "different" };
      expect(regionalSelectionInput(weather, late, item.now).facts).toEqual([]);
      const expiry = item.air + 8 * 3_600_000;
      const later = selectForecast(scope, regionalSelectionInput(weather, scope, expiry), expiry);
      expect(later.airAtMs).toBeNull();
      expect(later.rows.some(row => row.kind === "observation" && row.topic === "aqi")).toBe(false);
      expect(upstream).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  }
});


it("retains a normalized supplementary response's original predecessor without refetching", async () => {
  const now = Date.parse("2026-09-27T15:00:00Z");
  const payload = {
    source: "google", attribution: "Google Air Quality", retrievedAt: "2026-09-27T14:50:00Z",
    rows: [100, 105, 106].map((aqi, index) => ({
      at: new Date(now + index * 3_600_000).toISOString(), pollutants: { pm25: 40 },
      indexes: { local: { code: "usa_epa", aqi } },
    })),
  };
  const date = vi.spyOn(Date, "now").mockReturnValue(now);
  const fetch = vi.fn(async (url: string) => {
    expect(url).toBe("https://fixture.invalid/weather/v000903/coord/48.85,2.35/air-forecast");
    return new Response(JSON.stringify(payload), { headers: { "content-type": "application/json" } });
  });
  vi.stubGlobal("fetch", fetch);
  try {
    const scope = { placeId: "paris", country: "FR", language: "fr", airUnit: "airnow", version: "v000903", generation: "B", status: "live" as const };
    const products = new SelectionProducts();
    products.enter(scope, [{product: "air", lat: 48.85, lon: 2.35, language: "fr", units: "", key: "forecast"}]);
    const ticket = products.dispatch("air")!;
    const decoded = await directApi("/weather/air-forecast?lat=48.85&lon=2.35",
      { transport: "direct", mode: "live", apiOrigin: "https://fixture.invalid" }, new AbortController().signal, undefined, "fr") as { rows: unknown[] };
    expect(decoded.rows).toHaveLength(2);

    expect(bindSelectionSupplement(decoded, ticket)).toEqual({
      payload, lat: 48.85, lon: 2.35, placeId: "paris", generation: "B",
    });
    expect(products.accept(ticket, decoded, now)).toBe(true);
    expect(products.input(scope, now).facts).toEqual([]);
    expect(fetch).toHaveBeenCalledTimes(1);
  } finally {
    date.mockRestore();
    vi.unstubAllGlobals();
  }
});

it("keeps accepted products independent of weather and only reuses a previously accepted matching query", async () => {
  const now = Date.parse("2026-09-27T15:00:00Z");
  const date = vi.spyOn(Date, "now").mockReturnValue(now);
  const client = new QueryClient();
  const place = {lat: 48.85, lon: 2.35, warningLocation: {lat: 48.851, lon: 2.351}, country: "FR"};
  const raw = JSON.parse(readFileSync(new URL("../../specs/issue-3464-selection-fixtures/paris-gust.json", import.meta.url), "utf8"));
  const responses = {
    warnings: {
      location: {...place.warningLocation, country: "FR"}, checkedAt: "2026-09-27T15:00:00Z",
      sources: [{issuer: "meteo-france", state: "current", asOf: "2026-09-27T15:00:00Z", freshUntil: "2026-09-27T15:05:00Z"}],
      warnings: [{id: "bulletin", issuer: "meteo-france", event: "Wind", effectiveAt: "2026-09-27T15:00:00Z", expiresAt: "2026-09-27T17:00:00Z"}],
    },
    "air-forecast": {
      source: "google", attribution: "Google Air Quality", retrievedAt: "2026-09-27T15:00:00Z",
      rows: [100, 105, 106].map((aqi, i) => ({at: new Date(now + i * 3_600_000).toISOString(),
        pollutants: {pm25: 40}, indexes: {local: {code: "usa_epa", aqi}}})),
    },
    "pollen-forecast": {
      source: "google", attribution: "Google Maps", region: "FR", retrievedAt: "2026-09-27T15:00:00Z",
      days: [{dateUtc: "2026-09-27", plants: [{code: "BIRCH", index: 4}], types: []}],
    },
  };
  const fetch = vi.fn(async (url: string) => {
    const path = new URL(url).pathname;
    const product = path.split("/").at(-1) as keyof typeof responses;
    const body = responses[product] ?? {...raw, airForecastAvailable: true, pollenForecastAvailable: true};
    return new Response(JSON.stringify(body), {headers: {"content-type": "application/json"}});
  });
  vi.stubGlobal("fetch", fetch);
  try {
    const load = (path: string) => directApi(path,
      {transport: "direct", mode: "live", apiOrigin: "https://fixture.invalid"}, new AbortController().signal, undefined, "fr");
    const loadWeather = () => load("/weather?lat=48.85&lon=2.35&airUnit=airnow") as Promise<Weather>;
    const targets = (weather?: Weather) => selectionTargets(place, weather, true, true, "fr", "", "fr");
    expect(selectionTargets({...place, country: ""}, undefined, true, true, "fr", "", "fr")).toEqual([]);
    const scope = {placeId: placeId(place.lat, place.lon), country: "FR", language: "fr",
      airUnit: "airnow", generation: "pending", status: "live" as const, version: "v000903"};
    const products = new SelectionProducts();
    products.enter(scope, targets());
    const ticket = products.dispatch("warnings")!;
    const options = {
      queryKey: ["coordinate-warnings", 48.851, 2.351, "fr", ""],
      queryFn: () => load("/weather/warnings?lat=48.851&lon=2.351") as Promise<object>,
      staleTime: 60_000, retry: false,
    };
    const warning = await client.fetchQuery(options);
    expect(products.accept(ticket, warning, now)).toBe(true);
    expect(selectForecast(scope, products.input(scope, now), now).rows.map(r => r.id)).toEqual(["bulletin"]);
    const weather = await loadWeather();
    expect(weather.location.id).toBe(scope.placeId);
    const live = {...scope, generation: selectionRequestForWeather(weather)!.generation};
    products.resolve(live, targets(weather));
    const air = products.dispatch("air")!, pollen = products.dispatch("pollen")!;
    const first = await load("/weather/air-forecast?lat=48.85&lon=2.35") as object;
    const second = await load("/weather/pollen-forecast?lat=48.85&lon=2.35") as object;
    expect(products.accept(pollen, first, now)).toBe(false);
    expect(products.accept(pollen, second, now)).toBe(true);
    expect(products.accept(air, first, now)).toBe(true);
    const next = await loadWeather();
    const updated = {...live, generation: selectionRequestForWeather(next)!.generation};
    expect(updated.generation).not.toBe(live.generation);
    const topics = (at: number) => products.input(updated, at, next).facts.map(f => f.topic);
    expect(topics(now)).toEqual(expect.arrayContaining(["warning", "aqi", "pollen", "wind_gust"]));
    expect(products.input({...updated, status: "failed"}, now, next).facts.filter(f => f.kind === "onset")).toHaveLength(1);
    expect(products.input({...updated, status: "offline"}, now, next).facts).toEqual([]);
    const late = products.dispatch("warnings")!;
    products.enter({...live, country: "GB", placeId: "london"}, []);
    products.enter(updated, targets(weather));
    expect(products.accept(late, warning, now)).toBe(false);
    expect(products.reuse(late, now)).toBe(false);
    date.mockReturnValue(now + 59_999);
    expect(await client.fetchQuery(options)).toBe(warning);
    for (const accepted of [ticket, air, pollen]) expect(products.reuse(accepted, now + 59_999)).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(5);
    date.mockReturnValue(now + 60_000);
    await client.fetchQuery(options);
    expect(fetch).toHaveBeenCalledTimes(6);
    expect(topics(now + 299_999)).toContain("warning");
    expect(topics(now + 300_000)).not.toContain("warning");
    expect(topics(now + 3_599_999)).toContain("aqi");
    expect(topics(now + 3_600_000)).not.toContain("aqi");
    const older = products.dispatch("pollen")!, newer = products.dispatch("pollen")!;
    expect(products.accept(older, second, now)).toBe(false);
    expect(products.accept(newer, null, now)).toBe(true);
    expect(products.accept(older, second, now)).toBe(false);
    products.enter(updated, targets(weather));
    expect(products.reuse(pollen, now)).toBe(false);
    products.enter(updated, targets(weather).map(t => ({...t, lon: t.lon + 0.01})));
    expect(products.reuse(ticket, now)).toBe(false);
    products.enter(updated, targets(weather).map(t => ({...t, units: "mph"})));
    expect(products.reuse(ticket, now)).toBe(false);
  } finally {
    client.clear();
    date.mockRestore();
    vi.unstubAllGlobals();
  }
});
