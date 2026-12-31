import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { selectForecast, type Weather } from "@todayweather/core";
import { directApi } from "../src/direct-api";
import { bindSelectionSupplement, regionalSelectionInput, selectionRequestForWeather } from "../src/regional-weather";

type SavedCase = {
  id: string; file: string; digest: string; now: number; weather: number; air: number; airUnit: string; language: string;
};

function readCases(): SavedCase[] {
  const manifest = process.env.TW_SELECTION_SAVED_MANIFEST;
  if (manifest) {
    const cases: SavedCase[] = JSON.parse(readFileSync(manifest, "utf8"));
    expect(cases.map(c => c.id).sort()).toEqual(["06", "10", "34", "40", "47"]);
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
        expect(result.supportingFacts.find(f => f.topic === "aqi")?.scale).toBe("unknown");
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
    const decoded = await directApi("/weather/air-forecast?lat=48.85&lon=2.35",
      { transport: "direct", mode: "live", apiOrigin: "https://fixture.invalid" }, new AbortController().signal) as { rows: unknown[] };
    expect(decoded.rows).toHaveLength(2);
    const scope = { placeId: "paris", country: "FR", language: "fr", airUnit: "airnow", version: "v000903", generation: "B", status: "live" as const };
    expect(bindSelectionSupplement(decoded, scope)).toEqual({
      payload, lat: 48.85, lon: 2.35, placeId: "paris", generation: "B",
    });
    expect(fetch).toHaveBeenCalledTimes(1);
  } finally {
    date.mockRestore();
    vi.unstubAllGlobals();
  }
});
