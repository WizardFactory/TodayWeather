import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type ForecastSelection, type SelectionInput, type SelectionScope } from "../src/forecastSelection";

export type SelectionVector = {
  id: string;
  layer: string;
  asOfMs: number;
  scope: SelectionScope;
  evidence?: Record<string, unknown>;
  inputs: SelectionInput & { requestAirUnit: string; requestLanguage: string; requestVersion: string | null; fixture: string; warnings?: unknown; air?: unknown; pollen?: unknown };
  expected: { weatherAtMs: number | null; [field: string]: unknown };
};

const bytes = readFileSync(new URL("../../../specs/issue-3464-selection.golden.json", import.meta.url));
export const selectionVectors: SelectionVector[] = JSON.parse(bytes.toString()).vectors;

export function selectionProjection(result: ForecastSelection) {
  const { supportingFacts, rankedPhrases, additionalWarningCount, weatherClock, airClock, ...projection } = result;
  return {...projection, rankedPhrases, additionalWarningCount, weatherBasis: weatherClock?.basis ?? null, airBasis: airClock?.basis ?? null};
}

export function saveSelectionResults(layer: string, vectors: Record<string, object>) {
  const ids = selectionVectors.filter(v => v.layer === layer).map(v => v.id).sort();
  const digestIds = createHash("sha256").update(ids.join("\n")).digest("hex");
  const expected = layer === "raw" ? "ba4fbcdf84369512b9d2e9d240cd82f282b63d59bf2bab267a93159d0e6bf47f" : "12dc8629583a52a0bb3bf4d56549d3b7f17c088f9a1bd35701d3d6e32bd79fe0";
  if (digestIds !== expected || JSON.stringify(Object.keys(vectors).sort()) !== JSON.stringify(ids)) {
    throw new Error("Incomplete selection coverage for " + layer);
  }
  const dir = process.env.TW_SELECTION_RESULTS;
  if (!dir) return;
  const digest = createHash("sha256").update(bytes).digest("hex");
  writeFileSync(join(dir, "web-" + layer + ".json"), JSON.stringify({ digest, vectors }));
}
