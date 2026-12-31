import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import uvIndex from "./data/uv-index.json" with { type: "json" };
import { gradeBands, pollutants, standards, uvBands, type Standard } from "./grades.ts";

interface Converter {
  value2grade(unit: string, code: string, value: number): number;
  grade2minMaxValue(unit: string, code: string, grade: number): { min: number; max: number };
}
// Test only. The site build never imports server code.
const converter = createRequire(import.meta.url)("../../server/lib/aqi.converter.js") as Converter;
const pairs = (["airkorea", "airnow"] as const).flatMap((id) => pollutants.map((code) => [id, code] as const));

function differences(standard: Standard, id: string, code: (typeof pollutants)[number]): string[] {
  const { precision, upperBounds } = standard.pollutants[code];
  const last = upperBounds.length + 1;
  const probes: [number, number][] = [[-1, -1], [0, 1]];
  upperBounds.forEach((bound, index) => {
    const step = (sign: number) => Number((bound + sign * precision).toFixed(1));
    probes.push([step(-1), index + 1], [bound, index + 1], [step(1), index + 2]);
  });
  probes.push([1e6, last]);
  return probes.flatMap(([value, expected]) => {
    const actual = converter.value2grade(id, code, value);
    return actual === expected ? [] : [`${id} ${code} ${value}: data ${expected}, service ${actual}`];
  });
}

// The controller's own file runs with empty dependencies: no database, provider or server starts.
const uvModule = { exports: {} as { _ultrvGrade(value: number): number } };
runInNewContext(readFileSync(new URL("../../server/controllers/lifeIndexKmaController.js", import.meta.url), "utf8"), {
  module: uvModule, exports: uvModule.exports, require: () => ({}),
});

function uvDifferences(upperBounds: readonly number[]): string[] {
  return [...Array(21).keys(), 1000].flatMap((value) => {
    const reached = upperBounds.findIndex((bound) => value <= bound);
    const expected = reached < 0 ? upperBounds.length : reached;
    const actual = uvModule.exports._ultrvGrade(value);
    return actual === expected ? [] : [`${value}: data ${expected}, service ${actual}`];
  });
}

describe("product grade data", () => {
  it.each(pairs)("%s %s equals the service at zero, below zero and around every transition", (id, code) => {
    expect(standards[id].grades).toHaveLength(standards[id].pollutants[code].upperBounds.length + 1);
    expect(differences(standards[id], id, code)).toEqual([]);
  });

  it.each([
    ["airkorea", "pm10", 4, 600], ["airkorea", "pm25", 4, 500],
    ["airnow", "pm10", 6, 604], ["airnow", "pm25", 6, 500.4],
  ] as const)("%s %s keeps grade %i open above the finite range limit %d", (id, code, grade, limit) => {
    expect(standards[id].grades).toHaveLength(grade);
    expect(converter.grade2minMaxValue(id, code, grade).max).toBe(limit);
    for (const value of [limit, limit + 0.1, limit * 10]) expect(converter.value2grade(id, code, value)).toBe(grade);
    expect(gradeBands(id, code).at(-1)!.to).toBeNull();
  });

  it("reports a changed threshold", () => {
    const changed = structuredClone(standards.airnow) as Standard;
    changed.pollutants.pm25.upperBounds[0] = 9;
    expect(differences(changed, "airnow", "pm25")).toEqual(["airnow pm25 9.1: data 2, service 1"]);
  });

  it("turns the bounds into the published ranges", () => {
    expect(gradeBands("airkorea", "pm25")).toEqual([
      { grade: "good", from: "0", to: "15" }, { grade: "moderate", from: "16", to: "35" },
      { grade: "unhealthy", from: "36", to: "75" }, { grade: "veryUnhealthy", from: "76", to: null },
    ]);
    expect(gradeBands("airnow", "pm25").map(({ from, to }) => [from, to])).toEqual([
      ["0.0", "12.0"], ["12.1", "35.4"], ["35.5", "55.4"], ["55.5", "150.4"], ["150.5", "250.4"], ["250.5", null],
    ]);
  });

  it("equals the service's UV grades for every index value", () => {
    expect(uvIndex.levels).toHaveLength(uvIndex.upperBounds.length + 1);
    expect(uvDifferences(uvIndex.upperBounds)).toEqual([]);
  });

  it("reports a changed UV bound", () => {
    expect(uvDifferences([2, 6, 7, 10])).toEqual(["6: data 1, service 2"]);
  });

  it("keeps the UV levels in their own sourced data", () => {
    expect(uvBands().map(({ from, to }) => [from, to])).toEqual([
      ["0", "2"], ["3", "5"], ["6", "7"], ["8", "10"], ["11", null],
    ]);
  });
});
