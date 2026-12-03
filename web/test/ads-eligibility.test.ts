import { describe, expect, it } from "vitest";
import { adPlacement, slotAddress, type PageState } from "../src/ads/eligibility";
import type { AdSettings } from "../src/ads/config";

// #3277 spec "Placements and eligibility": the allowed-address table and EL-1 to EL-9.
const unit = { slot: "1", layoutKey: "k" };
const pair = { light: unit, dark: unit };
const ALL: AdSettings = { client: "ca-pub-0000000000000000", units: { weather: pair, air: pair, places: pair } };
const KEY = "s_abcdefghijklm";
const page = (content: PageState["content"], extra: Partial<PageState> = {}): PageState => ({
  content,
  searching: false,
  online: true,
  ...extra,
});

describe("allowed slot addresses", () => {
  it("allowed-address table: weather views, air with an optional known pollutant, saved places", () => {
    const allowed: [string, string][] = [
      ["/weather/seoul/hourly", "weather"],
      ["/weather/seoul/daily", "weather"],
      ["/weather/seoul/overview/", "weather"],
      [`/weather/${KEY}/daily`, "weather"],
      ["/air/seoul", "air"],
      ["/air/seoul/", "air"],
      ["/air/seoul?pollutant=pm10", "air"],
      [`/air/${KEY}?pollutant=o3`, "air"],
      ["/locations", "places"],
      ["/locations/", "places"],
    ];
    for (const [address, placement] of allowed) expect(slotAddress(address), address).toBe(placement);
  });

  it("CODEX-3296-1 the table reads the address decoded once, as cleanAddress and the router do", () => {
    for (const [address, placement] of [
      ["/%77eather/seoul/daily", "weather"],
      ["/weather/s%65oul/hourly", "weather"],
      ["/weather/seoul/%68ourly", "weather"],
      ["/%61ir/seoul?pollutant=pm10", "air"],
      ["/air/s%65oul?%70ollutant=pm10", "air"],
      ["/%6Cocations", "places"],
    ] as [string, string][])
      expect(slotAddress(address), address).toBe(placement);
    for (const address of ["/weather/p%5F37.5_127.1/hourly", "/%2577eather/seoul/daily", "/weather/seoul%2Fx/hourly"])
      expect(slotAddress(address), address).toBeNull();
  });

  it("EL-4 coordinates in the path or query, plain or percent-encoded, an unexpected parameter or fragment, a link arrival", () => {
    for (const address of [
      "/weather/p_37.5_127.1/hourly",
      "/weather/p%5F37.5_127.1/hourly",
      "/weather/p%255F37.5_127.1/hourly",
      "/air/p_37.5_127.1",
      "/weather/seoul/hourly?from=link",
      "/air/seoul?from=link",
      "/air/seoul?pollutant=pm10&from=link",
      "/weather/seoul/hourly?lat=37.5&lon=127.1",
      "/weather/seoul/hourly?center=37.55%2C126.98",
      "/weather/seoul/hourly?utm_source=x",
      "/weather/seoul/hourly?pollutant=pm10",
      "/air/seoul?pollutant=37.5",
      "/air/seoul?pollutant=pm10&pollutant=pm25",
      "/air/seoul?station=111121",
      "/locations?q=seoul",
      "/weather/seoul/hourly#lat=37.5",
      "/weather/seoul/hourly#",
      "/weather/seoul/hourly?",
      "/air/seoul?pollutant=pm10#x",
      "/weather/seoul",
      "/weather/seoul/hourly/x",
      "/weather/atlantis/hourly",
      "/Weather/seoul/hourly",
      "/weather/s_abc/hourly",
      "weather/seoul/hourly",
    ])
      expect(slotAddress(address), address).toBeNull();
  });

  it("EL-5 and EL-6 shared-link previews and every other page have no slot", () => {
    for (const address of [
      "/place/seoul",
      "/place/seoul?view=air",
      "/loc?lat=37.5&lon=127.1",
      "/",
      "/start",
      "/nation/weather",
      "/nation/air",
      "/warnings",
      "/settings",
      "/settings/",
      "/settings/display",
      "/notifications/seoul",
      "/help",
      "/membership",
      "/unknown",
    ])
      expect(slotAddress(address), address).toBeNull();
  });
});

describe("adPlacement (EL-1, EL-7 to EL-9)", () => {
  it("EL-1 an allowed weather address with weather rendered has the weather slot", () => {
    expect(adPlacement("/weather/seoul/hourly", page("weather"), ALL)).toBe("weather");
    expect(adPlacement(`/weather/${KEY}/overview`, page("weather"), ALL)).toBe("weather");
  });

  it("EL-4 the address decides first: rendered weather at a link arrival has no slot", () => {
    expect(adPlacement("/weather/seoul/hourly?from=link", page("weather"), ALL)).toBeNull();
    expect(adPlacement("/weather/p_37.5_127.1/hourly", page("weather"), ALL)).toBeNull();
  });

  it("EL-7 loading, error and empty states, and a search on saved places, have no slot", () => {
    expect(adPlacement("/weather/seoul/hourly", page(null), ALL)).toBeNull();
    expect(adPlacement("/air/seoul", page(null), ALL)).toBeNull();
    expect(adPlacement("/locations", page("places", { searching: true }), ALL)).toBeNull();
    expect(adPlacement("/locations", page("places"), ALL)).toBe("places");
    // The content must be the address's own: a weather page cannot host the air slot.
    expect(adPlacement("/weather/seoul/hourly", page("air"), ALL)).toBeNull();
    expect(adPlacement("/air/seoul", page("weather"), ALL)).toBeNull();
  });

  it("EL-8 offline: no new slot", () => {
    expect(adPlacement("/weather/seoul/hourly", page("weather", { online: false }), ALL)).toBeNull();
  });

  it("EL-9 ad-free builds, and a placement without units, have no slot", () => {
    expect(adPlacement("/weather/seoul/hourly", page("weather"), null)).toBeNull();
    expect(
      adPlacement("/weather/seoul/hourly", page("weather"), { ...ALL, units: { air: pair } }),
    ).toBeNull();
    expect(adPlacement("/air/seoul", page("air"), { ...ALL, units: { air: pair } })).toBe("air");
  });
});
