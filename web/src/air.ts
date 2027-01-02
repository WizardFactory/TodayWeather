import type { AirMeasure, AirStation, Pollutant, Weather } from "@todayweather/core";
import { t, type MessageKey } from "./i18n";
import { isOld } from "./format";
// Mobile WeatherUtil.aqiStandard grade scales (client-data-contracts AQI standard tables).
const FOUR: MessageKey[] = [
  "air.grade.good",
  "air.grade.moderate",
  "air.grade.unhealthy",
  "air.grade.veryUnhealthy",
];
const SIX: MessageKey[] = [
  "air.grade.good",
  "air.grade.moderate",
  "air.grade.sensitive",
  "air.grade.unhealthy",
  "air.grade.veryUnhealthy",
  "air.grade.hazardous",
];
const scale = (standard: string) =>
  standard === "airnow" || standard === "aqicn" ? SIX : FOUR;
const level = (standard: string, grade: number | null) => {
  if (grade === null || !Number.isFinite(grade) || grade < 1) return 0;
  return Math.min(Math.floor(grade), scale(standard).length);
};
export function gradeLabel(standard: string, grade: number | null) {
  const n = level(standard, grade);
  return t(n ? scale(standard)[n - 1] : "common.noInfo");
}
/** Explicit AQI uses only an independently valid grade in the requested scale. */
export function explicitAqiGrade(standard: string, measure: AirMeasure) {
  const grade = measure.grade;
  if (grade === null || !Number.isInteger(grade) || grade < 1 ||
      !Object.hasOwn(names, standard) || grade > scale(standard).length) return undefined;
  const supplied = measure.label.trim();
  return {
    grade,
    label: supplied && !/^[-–—]+$/.test(supplied) ? supplied : gradeLabel(standard, grade),
  };
}

export function regionalAirDeadline(at?: string) {
  const stamp = at?.trim().replace(" ", "T");
  if (!stamp) return Infinity;
  const instant = Date.parse(/(?:Z|[+-]\d{2}:?\d{2})$/i.test(stamp) ? stamp : stamp + "+09:00");
  return Number.isFinite(instant) ? instant + 10_800_001 : Infinity;
}

/** CSS class `grade-<scale>-<level>`; colors live in style.css. */
export function gradeClass(standard: string, grade: number | null) {
  const n = level(standard, grade);
  return n ? `grade-${scale(standard).length}-${n}` : "grade-none";
}
/** A grade-only AQI is valid, but a missing pollutant reading has no current grade. */
export function observedAir(code: Pollutant, measure: AirMeasure) {
  return code !== "aqi" && measure.value === null
    ? { ...measure, grade: null, label: "", guide: "" }
    : measure;
}

export function pollutantUnit(code: Pollutant | string) {
  return code === "pm25" || code === "pm10"
    ? "㎍/㎥"
    : code === "aqi"
      ? ""
      : "ppm";
}
const names: Record<string, MessageKey> = {
  airkorea: "air.standard.airkorea",
  airkorea_who: "air.standard.airkorea_who",
  airnow: "air.standard.airnow",
  aqicn: "air.standard.aqicn",
};
export function standardName(standard: string) {
  return standard in names ? t(names[standard]) : standard;
}
export const airSource = () => t("air.source");
export const airDisclaimer = () => t("air.disclaimer");
/**
 * Credit lines for a station. Korean data keeps the AirKorea credit unless the
 * API names another provider (#2628); other providers show their attribution.
 */
export function airCredit(
  weatherSource: string,
  station?: Pick<AirStation, "source" | "attribution">,
): string[] {
  const source = station?.source ?? "";
  if (weatherSource === "KMA" && (!source || source === "airkorea"))
    return [airSource(), airDisclaimer()];
  const name = station?.attribution || source;
  return name ? [t("air.providerCredit", { name })] : [];
}
const forecastDescriptions: Record<string, MessageKey> = {
  kaq: "air.forecast.kaq",
  airkorea: "air.forecast.airkorea",
};
export function forecastDescription(source: string) {
  return source in forecastDescriptions ? t(forecastDescriptions[source]) : "";
}
/**
 * Mobile AirCtrl window: 24 slots from index-12 to index+11 around the first
 * row at or after the latest observation (fallback: last row).
 */
export function airWindow<T extends { at: string }>(
  hourly: T[],
  observedAt: string | null,
): (T | null)[] {
  if (!hourly.length) return [];
  const key = (at: string) => at.replace("T", " ").slice(0, 16);
  let index = observedAt
    ? hourly.findIndex((h) => key(h.at) >= key(observedAt))
    : -1;
  if (index < 0) index = hourly.length - 1;
  return Array.from({ length: 24 }, (_, i) => hourly[index - 12 + i] ?? null);
}


export const usableAirValue = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0;

function stationInstant(at: string, weather: Weather) {
  const stamp = at.trim().replace(" ", "T");
  const parts = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})(:\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/i.exec(stamp);
  if (!parts) return NaN;
  const wall = parts[1] + (parts[2] ?? ":00");
  if (parts[3] || weather.source === "KMA") return Date.parse(wall + (parts[3] ?? "+09:00"));
  // Overseas wall-clock observations retain the conservative age check in isOld.
  // A model point needs a known offset or the accepted weather's explicit zone.
  if (!weather.timeZoneId) return NaN;
  try {
    const clock = new Intl.DateTimeFormat("sv-SE", {
      timeZone: weather.timeZoneId, year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit",
    });
    const localSecond = wall.slice(0, 19);
    const nominal = Date.parse(localSecond + "Z");
    const wallAt = (instant: number) => clock.format(instant).replace(" ", "T");
    const matches = new Set([-86400000, 0, 86400000].map(delta => {
      const trial = nominal + delta;
      return nominal - (Date.parse(wallAt(trial) + "Z") - trial);
    }).filter(instant => wallAt(instant) === localSecond));
    if (matches.size === 1) return [...matches][0] + (Date.parse(wall + "Z") - nominal);
  } catch {
    // An unrecognized source zone cannot establish a future reading.
  }
  return NaN;
}

/** Match the same selected station and chart window rendered in AirDetails. */
export function stationAvailability(weather: Weather, station: AirStation | undefined, code: Pollutant, now: number) {
  if (!station) return { available: false, deadline: Infinity };
  const measure = observedAir(code, station.pollutants[code]);
  const stamp = station.observedAt;
  const zone = weather.source === "KMA" ? "KST" : "local";
  const observed = !!stamp && !isOld(stamp, 3, now, zone) &&
    (usableAirValue(measure.value) || code === "aqi" && !!explicitAqiGrade(weather.units.airUnit, measure));
  const forecasts = airWindow(measure.hourly, stamp).flatMap(row => {
    if (!row?.forecast || !usableAirValue(row.value)) return [];
    const at = stationInstant(row.at, weather);
    return at >= now ? [at] : [];
  });
  const ageBasis = stamp && zone === "local" && !/(?:Z|[+-]\d{2}:?\d{2})$/i.test(stamp.trim())
    ? Date.parse(stamp.trim().slice(0, 10) + "T23:59:59-12:00")
    : stamp ? stationInstant(stamp, weather) : NaN;
  return {
    available: observed || forecasts.length > 0,
    deadline: Math.min(observed && Number.isFinite(ageBasis) ? ageBasis + 10800001 : Infinity,
      ...forecasts.map(at => at + 1)),
  };
}
