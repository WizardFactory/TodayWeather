import { createRequire } from "node:module";
import { expect, it } from "vitest";

// Test only. The precipitation guides describe what this converter passes on.
const { toDarkSkyDay } = createRequire(import.meta.url)("../../server/lib/VC/vcConverter.js") as {
  toDarkSkyDay(day: object, time: number): { precipProbability: number; precipIntensity: number };
};

it("keeps the provider's daily chance and amount overseas, whatever its hours say", () => {
  const hours = [10, 20, 60, 30].map((precipprob, hour) => ({ datetimeEpoch: hour * 3600, precipprob, precip: 0.1 }));
  const day = toDarkSkyDay({ precipprob: 80, precip: 0.6, hours }, 0);
  expect(day.precipProbability).toBe(0.8);
  expect(day.precipIntensity * 24).toBeCloseTo(0.6);
});
