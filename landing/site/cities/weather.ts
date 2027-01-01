import { compassPoint, COMPASS_POINTS, rowTime, UNIT_OPTIONS, type Point, type Units, type Weather } from "@todayweather/core";
import { isInstant } from "../manifest.ts";
import type { AirGrant } from "./policy.ts";
import { localInstant } from "./time.ts";

/** The WebApp has a word for each (`condition.*`), except for `mostly-cloudy`: that one is the site's own. */
export const skies = [
  "lightning", "rainsnow", "rain", "snow", "cloud-moon", "cloud-sun", "mostly-cloudy", "moon", "sun", "wind", "cloud", "fog", "dust",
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
}

export interface Row extends Values {
  /** An instant for an hour, a date for a day. */
  at: string;
}

/** Everything a page prints about the weather. It has no field for air or for text of the answer. */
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

// The names that the server's icon functions put together, domestic and overseas.
const iconName = /^(?:(sun|moon)(_(?:small|big)cloud)?|cloud)(?:_(rain|rainsnow|snow))?(_lightning)?$/;

/**
 * The sky of an icon, as `iconKind` in web/src/format.ts groups them. Only `sun_bigcloud` differs: the server means a
 * mostly cloudy sky by it (KMA sky 3, overseas cover above 50 up to 80%), not a partly cloudy one.
 * An unknown name gives none.
 */
function skyOf(icon: unknown): Sky | undefined {
  const match = typeof icon === "string" ? iconName.exec(icon) : null;
  if (!match) return undefined;
  const [, light, clouds, wet, lightning] = match;
  if (icon === "sun_bigcloud") return "mostly-cloudy";
  return (lightning ? "lightning" : wet || (clouds ? `cloud-${light}` : light || "cloud")) as Sky;
}

// Codes of the current weather (`weatherType`) for what an icon does not say. Haze (5) is not here: the WebApp has no
// word for it, and it is neither fog nor dust. 12 is yellow dust as a weather phenomenon, not a measured value or a grade.
const codeSkies = new Map<unknown, Sky>([
  ...[4, 6, 7, 8, 10, 11].map((code) => [code, "fog"] as const),
  [12, "dust"],
  ...[50, 51, 52, 55, 56].map((code) => [code, "lightning"] as const),
  [61, "wind"],
]);

const wetSkies = new Set<Sky | undefined>(["lightning", "rainsnow", "rain", "snow"]);

/** Whether a KMA row knows its sky: 1 clear, 2 partly cloudy, 3 mostly cloudy, 4 overcast. */
const hasKmaSky = (row: Json) => [1, 2, 3, 4].includes(row.sky as number);

/**
 * The sky of a row's icon. For a KMA sky that it does not know, the server draws a sun, a moon or a cloud all the same,
 * so such a dry icon says nothing. The rain, snow or lightning of an icon comes from other values and stays.
 */
function rowSky(row: Json, kma: boolean): Sky | undefined {
  const named = skyOf(row.skyIcon ?? row.skyAm);
  return !kma || hasKmaSky(row) || wetSkies.has(named) ? named : undefined;
}

/**
 * Lightning comes first. Fog, dust and wind take the place of a dry sky only.
 * Without a KMA sky, the codes 1 and 2 of a dry observation still tell a partly and a mostly cloudy one. The codes 0 and
 * 3 do not: the server also gives them when it knows no sky.
 */
function currentSky(row: Json, kma: boolean): Sky | undefined {
  const named = rowSky(row, kma);
  const coded = codeSkies.get(row.weatherType);
  if (coded === "lightning" || (coded && !wetSkies.has(named))) return coded;
  if (named || !kma || hasKmaSky(row) || row.pty !== 0 || (row.weatherType !== 1 && row.weatherType !== 2)) return named;
  if (row.night === true) return "cloud-moon";
  return row.weatherType === 1 ? "cloud-sun" : "mostly-cloudy";
}

function amount(value: number | null, hours: number | null, basis: Amount["basis"]): Amount | undefined {
  return value === null ? undefined : { value, ...(hours ? { hours } : {}), basis };
}

function valuesOf(point: Point, sky: Sky | undefined): Values {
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
    sky,
  };
  return Object.fromEntries(Object.entries(values).filter(([, value]) => value != null));
}

const rows = (value: unknown) => Array.isArray(value) ? value.map(record) : [];

/** Gives the sky of a normalized point. Called once for each point, in the order of normalizeWeather. */
type SkyReader = (point: Point) => Sky | undefined;

/**
 * The known skies of Korean rows by time. They come from the raw rows, because normalizeWeather calls an unreadable icon
 * "cloud" and lets any icon of a later list replace an earlier one. Here only a known sky of a later list does.
 */
function koreanSkies(...lists: unknown[]): SkyReader {
  const skies = new Map(lists.flatMap(rows).flatMap((row) => {
    const sky = rowSky(row, true);
    return sky ? [[rowTime(row), sky] as const] : [];
  }));
  return ({ at }) => skies.get(at);
}

/**
 * The sky of each overseas row, known or not. normalizeWeather makes one point of every row that has a time and sorts
 * them without changing the order of equal times. A local time repeats when daylight saving ends, so the first point of
 * a time belongs to its first row, and so on.
 */
function overseasSkies(list: unknown): SkyReader {
  const skies = new Map<string, (Sky | undefined)[]>();
  for (const row of rows(list)) {
    const at = rowTime(row);
    if (at === null) continue;
    const sky = rowSky(row, false);
    const same = skies.get(at);
    if (same) same.push(sky);
    else skies.set(at, [sky]);
  }
  return ({ at }) => skies.get(at)?.shift();
}

/** Projects a normalized answer on the values a page may print. `raw` tells what it says about the sky. */
export function publicWeather(raw: Json, weather: Weather, temperature: number, timeZone: string): PublicWeather {
  const { ms: start, text: observedAt } = localInstant(weather.observedAt, timeZone);
  const kma = weather.source === "KMA";
  const current = kma ? record(raw.current) : rows(raw.thisTime)[1] ?? {};
  const hourSky = kma ? koreanSkies(raw.short, raw.shortest) : overseasSkies(raw.hourly);
  const daySky = kma ? koreanSkies(record(raw.midData).dailyData) : overseasSkies(raw.daily);
  const hourly = weather.hourly.flatMap((point): Row[] => {
    const sky = hourSky(point);
    let time;
    try {
      time = localInstant(point.at, timeZone);
    } catch {
      return []; // An hour that daylight saving skips.
    }
    if (time.ms < start || time.ms > start + windowMs) return [];
    return [{ at: time.text, ...valuesOf(point, sky) }];
  });
  const today = observedAt.slice(0, 10);
  const daily = weather.daily.map((point): Row => ({ at: point.at.slice(0, 10), ...valuesOf(point, daySky(point)) }))
    .filter(({ at }) => at >= today);
  const hasValue = (row: Row) => Object.keys(row).length > 1;
  return {
    source: weather.source,
    units: weather.units,
    observedAt,
    current: { ...valuesOf(weather.current, currentSky(current, kma)), temperature },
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
  current: object<Current>({ ...valueFields, temperature: number }, ["temperature"]),
  yesterday: number,
  hourly: list(object<Row>({ at: instant, ...valueFields }, ["at"])),
  daily: list(object<Row>({ at: day, ...valueFields }, ["at"])),
}, ["source", "units", "observedAt", "current", "hourly", "daily"]);
