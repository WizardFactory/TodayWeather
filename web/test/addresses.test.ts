import { describe, expect, it } from "vitest";
import { PLACES, type Place } from "@todayweather/core";
import {
  addressOf,
  cleanAddress,
  placePath,
  placeSegment,
  savedPlaceForSegment,
  type PlaceKeys,
} from "../src/addresses";

// Spec #3277 "Coordinate-free addresses": the cleanAddress table, pinned case by case.
describe("cleanAddress (AD-9 table)", () => {
  const clean = [
    "/",
    "/start",
    "/locations",
    "/locations/",
    "/warnings",
    "/help",
    "/membership",
    "/settings",
    "/settings/",
    "/nation/weather",
    "/nation/air",
    "/nation/air/",
    "/weather/seoul/hourly",
    "/weather/seoul/daily",
    "/weather/new-york/overview",
    "/weather/seoul/hourly/",
    "/weather/seoul/daily?from=link",
    "/weather/s_abcd1234/hourly",
    "/weather/s_0a1b2c3d4e5f/overview?from=link",
    "/air/seoul",
    "/air/seoul/",
    "/air/seoul?pollutant=pm25",
    "/air/seoul?from=link",
    "/air/s_abcd1234?pollutant=co&from=link",
    "/air/seoul?from=link&pollutant=aqi",
    "/notifications/seoul",
    "/notifications/s_abcd1234",
    "/place/seoul",
    "/place/seoul?view=daily",
    "/place/busan?view=air&pollutant=pm25&from=link",
    "/place/tokyo?view=hourly",
    // Decoded once, these are exactly listed forms.
    "/weather/se%6Ful/hourly",
    "/air/seoul?pollutant=pm%32%35",
  ];
  it.each(clean)("AD-9 clean: %s", (address) => {
    expect(cleanAddress(address)).toBe(true);
  });

  const notClean = [
    // Previews and coordinate places
    "/loc",
    "/loc?lat=37.55&lon=126.98",
    "/loc/?lat=0&lon=0&from=link",
    "/weather/p_37.5_127/hourly",
    "/weather/p_0_0/daily?from=link",
    "/air/p_37.383_127.119",
    "/notifications/p_0_0",
    "/settings/p_0_0",
    "/settings?center=37.55%2C126.98",
    // An unknown parameter on each route
    "/?x=1",
    "/start?x=1",
    "/locations?q=seoul",
    "/warnings?from=link",
    "/help?x=1",
    "/membership?x=1",
    "/settings?x=1",
    "/nation/weather?from=link",
    "/nation/air?utm_source=x",
    "/weather/seoul/hourly?utm_source=x",
    "/weather/seoul/hourly?pollutant=pm25",
    "/air/seoul?view=daily",
    "/notifications/seoul?from=link",
    "/place/seoul?name=x",
    // A listed parameter with a value that is not listed (coordinates as its value)
    "/weather/seoul/hourly?from=37.55,126.98",
    "/air/seoul?pollutant=37.55%2C126.98",
    "/place/seoul?view=37.55",
    "/place/seoul?pollutant=126.98",
    // Repeated and empty parameters, a bare query
    "/air/seoul?pollutant=pm25&pollutant=pm10",
    "/weather/seoul/hourly?from=link&from=link",
    "/weather/seoul/hourly?from=",
    "/start?",
    // Percent-encoded and doubly encoded forms
    "/weather/p%5F37.5%5F127/hourly",
    "/weather/p%255F37.5%255F127/hourly",
    "/weather/%2537.5/hourly",
    "/weather/seoul%2Fhourly",
    "/air/s%255Fabcd1234",
    "/weather/%E0%A4%A/hourly",
    // Fragments
    "/weather/seoul/hourly#lat=37.55",
    "/#",
    "/help#install",
    "/settings#37.55,126.98",
    // Place segments that are neither a catalog ID nor a key
    "/weather/future-city/hourly",
    "/weather/s_abc/hourly",
    "/weather/s_ABCD1234/hourly",
    "/weather/s_abcd1234_x/hourly",
    "/place/s_abcd1234",
    "/place/p_0_0",
    // Unknown routes and sub-paths
    "/weather/seoul",
    "/weather/seoul/air",
    "/weather/seoul/hourly/extra",
    "/nation/rain",
    "/unknown",
    "//weather/seoul/hourly",
    "/settings//",
    "",
    "weather/seoul/hourly",
    "https://app.todayweather.ai/",
  ];
  it.each(notClean)("AD-9 not clean: %s", (address) => {
    expect(cleanAddress(address)).toBe(false);
  });

  // CODEX-3285-3: segment boundaries survive decoding, the query consumes no extra separator, and empty `?`/`#` count.
  it.each([
    "//",
    "///",
    "/nation%2Fweather",
    "/nation%2fair",
    "/weather/seoul%2Fdaily/hourly",
    "/weather/seoul/hourly??from=link",
    "/air/seoul?pollutant=pm25&?from=link",
    "/air/seoul?pollutant=pm25&&from=link",
    "/air/seoul?pollutant=pm25&",
    "/air/seoul?&pollutant=pm25",
    "/air/seoul?pollutant==pm25",
    "/air/seoul?pollutant",
    "/settings?",
    "/settings#",
    "/settings/?",
  ])("CODEX-3285-3 not clean: %s", (address) => {
    expect(cleanAddress(address)).toBe(false);
  });

  it("CODEX-3285-3 the start address keeps an empty query or fragment", () => {
    const at = (href: string) => addressOf({ href, origin: "https://app.todayweather.ai" });
    expect(at("https://app.todayweather.ai/settings?")).toBe("/settings?");
    expect(at("https://app.todayweather.ai/settings#")).toBe("/settings#");
    expect(at("https://app.todayweather.ai/weather/seoul/hourly")).toBe("/weather/seoul/hourly");
    // What the browser's own URL parser keeps for those addresses.
    for (const href of ["https://app.todayweather.ai/settings?", "https://app.todayweather.ai/settings#"])
      expect(cleanAddress(at(new URL(href).href))).toBe(false);
  });
});

const saved = (id: string, extra: Partial<Place> = {}): Place => ({
  id,
  name: id,
  address: "",
  country: "KR",
  lat: 0,
  lon: 0,
  ...extra,
});

describe("saved coordinate place segments (AD-2, AD-8)", () => {
  const home = saved("p_1_2", { lat: 1, lon: 2 });
  const here = saved("p_3_4", { lat: 3, lon: 4, current: true });
  const places = [PLACES[0], home, here, saved("future-city")];
  const keys: PlaceKeys = { places: { p_1_2: "aaaabbbb1111" }, current: "ccccdddd2222" };

  it("AD-2 a saved coordinate place uses s_<key>; others keep their ID", () => {
    expect(placeSegment(places, keys, "p_1_2")).toBe("s_aaaabbbb1111");
    expect(placeSegment(places, keys, "p_3_4")).toBe("s_ccccdddd2222");
    expect(placeSegment(places, keys, "seoul")).toBe("seoul");
    expect(placeSegment(places, keys, "future-city")).toBe("future-city");
    // Not saved, or saved without a key (AD-12, AD-14): the coordinate ID stays.
    expect(placeSegment(places, keys, "p_9_9")).toBe("p_9_9");
    expect(placeSegment(places, { places: {} }, "p_1_2")).toBe("p_1_2");
  });

  it("AD-6 the current-location entry's key belongs to the entry, not its ID", () => {
    // A stale place key for the entry's ID is not its address.
    const stale: PlaceKeys = { places: { p_3_4: "eeeeffff3333" } };
    expect(placeSegment(places, stale, "p_3_4")).toBe("p_3_4");
    expect(savedPlaceForSegment(places, stale, "s_eeeeffff3333")).toBeUndefined();
  });

  it("AD-8 a key resolves only to a place saved in this browser", () => {
    expect(savedPlaceForSegment(places, keys, "s_aaaabbbb1111")).toBe(home);
    expect(savedPlaceForSegment(places, keys, "s_ccccdddd2222")).toBe(here);
    expect(savedPlaceForSegment(places, keys, "s_unknown123")).toBeUndefined();
    expect(savedPlaceForSegment(places, keys, "seoul")).toBeUndefined();
    // A key whose place was deleted (here or in another tab)
    expect(
      savedPlaceForSegment([PLACES[0]], keys, "s_aaaabbbb1111"),
    ).toBeUndefined();
  });

  it("AD-2 placePath keeps the view, pollutant and from=link", () => {
    expect(placePath("s_k1234567", "overview")).toBe("/weather/s_k1234567/overview");
    expect(placePath("s_k1234567", "daily", null, true)).toBe(
      "/weather/s_k1234567/daily?from=link",
    );
    expect(placePath("s_k1234567", "air", "pm25", true)).toBe(
      "/air/s_k1234567?pollutant=pm25&from=link",
    );
    expect(placePath("s_k1234567", "air", "aqi")).toBe("/air/s_k1234567");
    expect(placePath("s_k1234567", "hourly", "pm25")).toBe("/weather/s_k1234567/hourly");
    for (const path of [
      placePath("s_k1234567", "air", "pm25", true),
      placePath("seoul", "daily", null, true),
    ])
      expect(cleanAddress(path)).toBe(true);
  });
});
