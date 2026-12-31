import { compassPoint, COMPASS_POINTS, rowTime, UNIT_OPTIONS, type Point, type Units, type Weather } from "@todayweather/core";
import { isInstant } from "../manifest.ts";
import type { AirGrant } from "./policy.ts";
import { localInstant } from "./time.ts";

/** Sky words the WebApp has a name for (`condition.*`). */
export const skies = [
  "lightning", "rainsnow", "rain", "snow", "cloud-moon", "cloud-sun", "moon", "sun", "wind", "cloud", "fog", "dust",
] as const;
export type Sky = (typeof skies)[number];

const amountBases = ["exact", "about", "category"] as const;
export interface Amount {
  value: number;
  /** Hours the amount covers, when the answer says so. */
  hours?: number;
  /** `about`: a sum with a category in it. `category`: one KMA category, printed as its range. */
  basis: (typeof amountBases)[number];
}

/** Values in the city's units. A value that the answer does not have is absent. */
export interface Values {
  temperature?: number;
  low?: number;
  high?: number;
  feelsLike?: number;
  humidity?: number;
  wind?: number;
  windDirection?: (typeof COMPASS_POINTS)[number];
  rainProbability?: number;
  rain?: Amount;
  snow?: Amount;
  sky?: Sky;
}

export interface Current extends Values {
  temperature: number;
  /** The sky in the server's words. */
  label?: string;
}

export interface Row extends Values {
  /** An instant for an hour, a date for a day. */
  at: string;
}

/** Everything a page prints about the weather. It has no field for air or free text. */
export interface PublicWeather {
  source: Weather["source"];
  units: Units;
  /** The data time of the page. */
  observedAt: string;
  current: Current;
  /** Temperature at the same time yesterday. */
  yesterday?: number;
  hourly: Row[];
  daily: Row[];
}

export interface CurrentAir extends Pick<AirGrant, "source" | "credit" | "sourceUrl" | "notices"> {
  observedAt: string;
  pm10?: number;
  pm25?: number;
}

export interface CityView {
  weather: PublicWeather;
  air?: CurrentAir;
}

export type Json = Record<string, unknown>;
export const record = (value: unknown): Json =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? value as Json : {};

const windowMs = 24 * 60 * 60_000;
// Words only. An internal key has an underscore, and a measured value has a digit.
const plainLabel = /^[\p{L}\p{M}][\p{L}\p{M} ·,/()-]{0,39}$/u;

/** Same rules as `iconKind` in web/src/format.ts. */
function skyOf(icon: string): Sky {
  if (/fog|mist|haze/.test(icon)) return "fog";
  if (/dust|sand|smoke/.test(icon)) return "dust";
  if (/lightning|thunder/.test(icon)) return "lightning";
  if (/rainsnow|sleet/.test(icon)) return "rainsnow";
  if (/rain|shower/.test(icon)) return "rain";
  if (/snow/.test(icon)) return "snow";
  if (/moon.*cloud/.test(icon)) return "cloud-moon";
  if (/sun.*cloud|cloud.*sun/.test(icon)) return "cloud-sun";
  if (/moon/.test(icon)) return "moon";
  if (/sun|clear/.test(icon)) return "sun";
  return /wind/.test(icon) ? "wind" : "cloud";
}

function amount(value: number | null, hours: number | null, basis: Amount["basis"]): Amount | undefined {
  return value === null ? undefined : { value, ...(hours ? { hours } : {}), basis };
}

function valuesOf(point: Point, hasIcon: boolean): Values {
  const values: Record<keyof Values, unknown> = {
    temperature: point.temperature,
    low: point.low,
    high: point.high,
    feelsLike: point.feelsLike,
    humidity: point.humidity,
    wind: point.wind,
    windDirection: point.windDegrees == null ? null : compassPoint(point.windDegrees),
    rainProbability: point.rainProbability,
    rain: amount(point.precipitation, point.precipitationHours,
      point.precipitationBasis === "approx" ? "category" : point.precipitationApprox ? "about" : "exact"),
    snow: amount(point.snowfall, point.snowfallHours, point.snowfallApprox ? "about" : "exact"),
    // normalizeWeather calls a missing icon "cloud".
    sky: hasIcon ? skyOf(point.icon) : null,
  };
  return Object.fromEntries(Object.entries(values).filter(([, value]) => value != null));
}

const rows = (value: unknown) => Array.isArray(value) ? value.map(record) : [];
const icon = (row: Json) => row.skyIcon ?? row.skyAm;
const namedSkies = (...lists: unknown[]) => new Set(lists.flatMap(rows).filter(icon).map(rowTime));

/** Projects a normalized answer on the values a page may print. `raw` only tells whether it named a sky. */
export function publicWeather(raw: Json, weather: Weather, temperature: number, timeZone: string): PublicWeather {
  const { ms: start, text: observedAt } = localInstant(weather.observedAt, timeZone);
  const kma = weather.source === "KMA";
  const current = kma ? record(raw.current) : rows(raw.thisTime)[1] ?? {};
  const hourSkies = kma ? namedSkies(raw.short, raw.shortest) : namedSkies(raw.hourly);
  const daySkies = namedSkies(kma ? record(raw.midData).dailyData : raw.daily);
  const label = weather.current.description.trim();
  const hourly = weather.hourly.flatMap((point): Row[] => {
    let time;
    try {
      time = localInstant(point.at, timeZone);
    } catch {
      return []; // An hour that daylight saving skips.
    }
    if (time.ms < start || time.ms > start + windowMs) return [];
    return [{ at: time.text, ...valuesOf(point, hourSkies.has(point.at)) }];
  });
  const today = observedAt.slice(0, 10);
  const daily = weather.daily.filter(({ at }) => at.slice(0, 10) >= today)
    .map((point): Row => ({ at: point.at.slice(0, 10), ...valuesOf(point, daySkies.has(point.at)) }));
  const hasValue = (row: Row) => Object.keys(row).length > 1;
  return {
    source: weather.source,
    units: weather.units,
    observedAt,
    current: { ...valuesOf(weather.current, Boolean(icon(current))), temperature, ...(plainLabel.test(label) ? { label } : {}) },
    ...(weather.yesterday?.temperature == null ? {} : { yesterday: weather.yesterday.temperature }),
    hourly: hourly.filter(hasValue),
    daily: daily.filter(hasValue),
  };
}

// Copies weather field by field. A field that is not listed is not copied, and a listed one of another type throws.
type Copy<T> = (value: unknown) => T;
type Fields<T> = { [K in keyof T]-?: Copy<NonNullable<T[K]>> };

function check<T>(accepts: (value: unknown) => boolean): Copy<T> {
  return (value) => {
    if (!accepts(value)) throw new TypeError("Unexpected value");
    return value as T;
  };
}

function object<T extends object>(fields: Fields<T>, required: readonly (keyof T & string)[]): Copy<T> {
  return (value) => {
    const source = record(value);
    if (required.some((key) => source[key] === undefined)) throw new TypeError("Missing value");
    return Object.fromEntries(Object.entries<Copy<unknown>>(fields)
      .filter(([key]) => source[key] !== undefined)
      .map(([key, copy]) => [key, copy(source[key])])) as T;
  };
}

const list = <T>(copy: Copy<T>): Copy<T[]> => (value) => check<unknown[]>(Array.isArray)(value).map(copy);
const number = check<number>(Number.isFinite);
const oneOf = <T extends string>(options: readonly T[]) => check<T>((value) => options.includes(value as T));
const matching = (pattern: RegExp) => check<string>((value) => typeof value === "string" && pattern.test(value));
const instant = check<string>((value) => typeof value === "string" && isInstant(value));
const day = check<string>((value) => typeof value === "string" && isInstant(`${value}T00:00:00Z`));

const amountCopy = object<Amount>({ value: number, hours: number, basis: oneOf(amountBases) }, ["value", "basis"]);
const valueFields: Fields<Values> = {
  temperature: number, low: number, high: number, feelsLike: number, humidity: number, wind: number,
  windDirection: oneOf(COMPASS_POINTS), rainProbability: number, rain: amountCopy, snow: amountCopy, sky: oneOf(skies),
};
const units = object<Units>(
  Object.fromEntries(Object.entries(UNIT_OPTIONS).map(([key, options]) => [key, oneOf(options)])) as unknown as Fields<Units>,
  Object.keys(UNIT_OPTIONS) as (keyof Units)[],
);

export const copyWeather = object<PublicWeather>({
  source: oneOf(["KMA", "VC"]),
  units,
  observedAt: instant,
  current: object<Current>({ ...valueFields, temperature: number, label: matching(plainLabel) }, ["temperature"]),
  yesterday: number,
  hourly: list(object<Row>({ at: instant, ...valueFields }, ["at"])),
  daily: list(object<Row>({ at: day, ...valueFields }, ["at"])),
}, ["source", "units", "observedAt", "current", "hourly", "daily"]);
