import { expect, it } from "vitest";
import { selectForecast } from "../src/forecastSelection";
import { saveSelectionResults, selectionProjection, selectionVectors } from "./forecast-selection-fixtures";

it("matches the semantic selection oracle for every domain vector", () => {
  const cases = selectionVectors.filter(v => v.layer === "domain");
  const results: Record<string, object> = {};
  for (const vector of cases) {
    expect(results).not.toHaveProperty(vector.id);
    const actual = selectForecast(vector.scope, vector.inputs, vector.asOfMs);
    const result = selectionProjection(actual);
    expect(result, vector.id).toEqual(vector.expected);
    if (actual.owner === "ranked") {
      expect(actual.rankedPhrases, vector.id).toEqual(vector.inputs.ranked?.slice(0, actual.rows.length).map(row => row.text));
    }
    results[vector.id] = result;
  }
  expect(cases.length).toBeGreaterThan(22);
  saveSelectionResults("domain", results);
});
