import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import nation from "../src/demo/nation.json";
import {
  koreanTomorrow,
  regionAnchor,
  regionNames,
  savedRegion,
} from "../src/regional-navigation";

test("all national weather and air marks resolve to the catalog or their declared representative point", () => {
  expect(new Set(regionNames(false))).toEqual(
    new Set(nation.weather.map((row) => row.cityName)),
  );
  expect(
    regionNames(false).every((name) => regionAnchor(name, false)?.catalog),
  ).toBe(true);
  const source = readFileSync(
    new URL("../../server/lib/air/nationAir.js", import.meta.url),
    "utf8",
  );
  const anchors = Array.from(
    source.matchAll(/\['([^']+)','([A-Za-z]+)',([\d.]+),([\d.]+)\]/g),
    ([, name, englishName, lat, lon]) => [name, englishName, Number(lat), Number(lon)],
  );
  expect(anchors).toHaveLength(17);
  expect(regionNames(true)).toEqual(anchors.map(([name]) => name));
  for (const [name, englishName, latitude, longitude] of anchors) {
    expect(regionAnchor(String(name), true)).toMatchObject({
      latitude,
      longitude,
      englishName,
    });
  }
  expect(
    regionNames(true).filter((name) => !regionAnchor(name, true)?.catalog),
  ).toEqual(["충남", "경남", "세종"]);
});

test("catalog identity wins over a nearby entry and KST tomorrow rolls at midnight", () => {
  const anchor = regionAnchor("대구", true)!;
  const catalog = anchor.catalog!;
  const nearby = { ...catalog, id: "coordinate", lat: catalog.lat + 0.001 };
  expect(savedRegion([nearby, catalog], anchor)).toBe(catalog);
  expect(savedRegion([nearby], anchor)).toBe(nearby);
  expect(
    savedRegion([{ ...nearby, lon: anchor.longitude + 0.011 }], anchor),
  ).toBeUndefined();
  expect(koreanTomorrow(Date.parse("2026-12-16T14:59:59Z"))).toBe("2026-12-17");
  expect(koreanTomorrow(Date.parse("2026-12-16T15:00:00Z"))).toBe("2026-12-18");
});
