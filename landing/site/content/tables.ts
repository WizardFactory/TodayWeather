import type { ReadyLanguage } from "./index.ts";
import { gradeBands, uvBands, type AirGrade, type Band, type Pollutant, type standards, type UvLevel } from "../grades.ts";
import type { Block } from "./types.ts";

const orMore: Readonly<Record<ReadyLanguage, (from: string) => string>> = {
  ko: (from) => `${from} 이상`,
  en: (from) => `${from} or more`,
  ja: (from) => `${from}以上`,
  de: (from) => `ab ${from}`,
  fr: (from) => `${from} ou plus`,
  pt: (from) => `${from} ou mais`,
  es: (from) => `${from} o más`,
};
const decimalComma: readonly ReadyLanguage[] = ["de", "fr", "pt", "es"];

function range(band: Band<unknown>, language: ReadyLanguage): string {
  const number = (value: string) => decimalComma.includes(language) ? value.replace(".", ",") : value;
  const from = number(band.from);
  return band.to === null ? orMore[language](from) : `${from}–${number(band.to)}`;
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
