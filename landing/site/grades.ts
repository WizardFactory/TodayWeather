import airkorea from "./data/airkorea.json" with { type: "json" };
import airnow from "./data/airnow.json" with { type: "json" };
import uvIndex from "./data/uv-index.json" with { type: "json" };

export const pollutants = ["pm10", "pm25"] as const;
export type Pollutant = (typeof pollutants)[number];
export type AirGrade = "good" | "moderate" | "sensitive" | "unhealthy" | "veryUnhealthy" | "hazardous";
export type UvLevel = "low" | "moderate" | "high" | "veryHigh" | "hazard";

interface Scale {
  /** The smallest step between two published values. */
  precision: number;
  /** The last value of every grade except the open top one. */
  upperBounds: number[];
}

export interface Standard {
  grades: AirGrade[];
  pollutants: Record<Pollutant, Scale>;
}

export interface Band<Grade> {
  grade: Grade;
  from: string;
  to: string | null;
}

export const standards = { airkorea: airkorea as Standard, airnow: airnow as Standard };

function bands<Grade>(grades: readonly Grade[], { precision, upperBounds }: Scale): Band<Grade>[] {
  const digits = Number.isInteger(precision) ? 0 : 1;
  return grades.map((grade, index) => ({
    grade,
    from: (index ? upperBounds[index - 1] + precision : 0).toFixed(digits),
    to: index < upperBounds.length ? upperBounds[index].toFixed(digits) : null,
  }));
}

export function gradeBands(id: keyof typeof standards, code: Pollutant): Band<AirGrade>[] {
  return bands(standards[id].grades, standards[id].pollutants[code]);
}

export function uvBands(): Band<UvLevel>[] {
  return bands(uvIndex.levels as UvLevel[], uvIndex);
}
