import type { ReadyLanguage } from "./index.ts";
import { gradeBands, uvBands, type AirGrade, type Band, type Pollutant, type standards, type UvLevel } from "../grades.ts";
import type { Block } from "./types.ts";

const orMore: Readonly<Record<ReadyLanguage, (from: string) => string>> = {
  ko: (from) => `${from} 이상`,
  en: (from) => `${from} or more`,
};

function range({ from, to }: Band<unknown>, language: ReadyLanguage): string {
  return to === null ? orMore[language](from) : `${from}–${to}`;
}

/** The grade names come from the WebApp catalog, so a guide uses the words on screen. */
export function airGradeTable(
  language: ReadyLanguage,
  id: keyof typeof standards,
  code: Pollutant,
  catalog: Readonly<Record<`air.grade.${AirGrade}`, string>>,
  caption: string,
  head: [string, string],
): Block {
  const rows = gradeBands(id, code).map((band) => [catalog[`air.grade.${band.grade}`], range(band, language)]);
  return { table: { caption, head, rows } };
}

export function uvLevelTable(
  language: ReadyLanguage,
  labels: Readonly<Record<UvLevel, string>>,
  caption: string,
  head: [string, string],
): Block {
  return { table: { caption, head, rows: uvBands().map((band) => [labels[band.grade], range(band, language)]) } };
}
