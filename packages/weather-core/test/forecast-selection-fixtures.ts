import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type ForecastSelection, type SelectionInput, type SelectionScope } from "../src/forecastSelection";

export type SelectionVector = {
  id: string;
  layer: string;
  asOfMs: number;
  scope: SelectionScope;
  inputs: SelectionInput & { fixture: string; warnings?: unknown; air?: unknown; pollen?: unknown };
  expected: { weatherAtMs: number | null; [field: string]: unknown };
};

const bytes = readFileSync(new URL("../../../specs/issue-3464-selection.golden.json", import.meta.url));
export const selectionVectors: SelectionVector[] = JSON.parse(bytes.toString()).vectors;

export function selectionProjection(result: ForecastSelection) {
  const { supportingFacts, rankedPhrases, additionalWarningCount, weatherClock, airClock, ...projection } = result;
  return projection;
}

export function saveSelectionResults(layer: string, vectors: Record<string, object>) {
  const dir = process.env.TW_SELECTION_RESULTS;
  if (!dir) return;
  const digest = createHash("sha256").update(bytes).digest("hex");
  writeFileSync(join(dir, "web-" + layer + ".json"), JSON.stringify({ digest, vectors }));
}
