import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { normalizeWeather, selectForecast } from "@todayweather/core";
import { selectionProjection, selectionVectors, saveSelectionResults } from "../../packages/weather-core/test/forecast-selection-fixtures";
import { regionalSelectionInput, rememberRegionalSource } from "../src/regional-weather";

it("selects from the real Web response mapping without inventing scale or clock fields", () => {
  const cases = selectionVectors.filter(vector => vector.layer === "raw");
  const results: Record<string, object> = {};
  for (const vector of cases) {
    const raw = JSON.parse(readFileSync(new URL("../../specs/issue-3464-selection-fixtures/" + vector.inputs.fixture, import.meta.url), "utf8"));
    const weather = normalizeWeather(raw, {
      location: { id: vector.scope.placeId, name: vector.scope.country === "KR" ? "Busan" : "Kathmandu", country: vector.scope.country ?? "", address: "", lat: raw.location.lat, lon: raw.location.long },
      language: vector.inputs.requestLanguage,
    });
    rememberRegionalSource(weather, weather, raw, {
      generation: vector.scope.generation, airUnit: vector.inputs.requestAirUnit,
      language: vector.inputs.requestLanguage, version: vector.inputs.requestVersion,
    });
    const supplement = (payload: unknown) => payload ? {
      payload, generation: vector.scope.generation, placeId: vector.scope.placeId,
      lat: raw.location.lat, lon: raw.location.long,
    } : undefined;
    const input = regionalSelectionInput(weather, vector.scope, vector.asOfMs, {
      warnings: supplement(vector.inputs.warnings), air: supplement(vector.inputs.air), pollen: supplement(vector.inputs.pollen),
    });
    const result = selectForecast(vector.scope, input, vector.asOfMs);
    expect(result.weatherClock?.basis ?? null).toEqual(vector.expected.weatherAtMs === null ? null : vector.scope.country === "KR" ? "observation" : "reference");
    if (vector.evidence) {
      expect(result.supportingFacts.find(f => f.id === vector.evidence?.id), vector.id).toMatchObject(vector.evidence);
    }
    const projection = selectionProjection(result);
    expect(projection, vector.id).toEqual(vector.expected);
    results[vector.id] = projection;
  }
  expect(cases.length).toBeGreaterThanOrEqual(10);
  saveSelectionResults("raw", results);
});
