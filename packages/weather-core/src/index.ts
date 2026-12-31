/** Pure browser/server domain adapters. Never import the legacy application runtime. */
export type Units = {
  temperatureUnit: string;
  windSpeedUnit: string;
  pressureUnit: string;
  distanceUnit: string;
  precipitationUnit: string;
  airUnit: string;
};
export const DEFAULT_UNITS: Units = {
  temperatureUnit: "C",
  windSpeedUnit: "m/s",
  pressureUnit: "hPa",
  distanceUnit: "km",
  precipitationUnit: "mm",
  airUnit: "airkorea",
};
export const UNIT_OPTIONS: Record<keyof Units, readonly string[]> = {
  temperatureUnit: ["C", "F"],
  windSpeedUnit: ["m/s", "km/h", "mph", "kt", "bft"],
  pressureUnit: ["hPa", "mb", "mmHg", "inHg"],
  distanceUnit: ["km", "mi"],
  precipitationUnit: ["mm", "in"],
  airUnit: ["airkorea", "airnow", "aqicn", "airkorea_who"],
};
export const POLLUTANTS = [
  "aqi",
  "pm25",
  "pm10",
  "o3",
  "no2",
  "so2",
  "co",
] as const;
export type Pollutant = (typeof POLLUTANTS)[number];
export type Place = {
  id: string;
  name: string;
  address: string;
  country: string;
  lat: number;
  lon: number;
  current?: boolean;
  /** Unrounded search or GPS point. Ordinary weather and its cache retain the existing coordinates. */
  warningLocation?: {lat: number; lon: number};
};
export type Point = {
  at: string;
  temperature: number | null;
  low: number | null;
  high: number | null;
  humidity: number | null;
  wind: number | null;
  windDirection: string;
  /** Clockwise meteorological degrees, when supplied by the provider. */
  windDegrees?: number | null;
  pressure: number | null;
  visibility: number | null;
  precipitation: number | null;
  precipitationHours: number | null;
  /** Observed, partial observation, approximate shortest representative, or forecast. Before #2597 deployment, shortest categories still contain lower bounds. */
  precipitationBasis: "observed" | "partial" | "approx" | "forecast" | null;
  /** True when a forecast total includes a category approximation. */
  precipitationApprox?: boolean;
  snowfall: number | null;
  snowfallHours: number | null;
  snowfallApprox?: boolean;
  /** Forecast provenance is independent of covered hours (including 1h). */
  snowfallBasis?: "forecast";
  rainProbability: number | null;
  feelsLike: number | null;
  icon: string;
  iconPm: string;
  description: string;
  sunrise: string;
  sunset: string;
  uv: string;
  /** UV index; absent when the provider has no usable value. */
  uvIndex?: number;
  /** KMA pollen risk grades, 0 (low) through 3 (very high). Missing species are omitted. */
  pollenOak?: number;
  pollenPine?: number;
  pollenWeeds?: number;
  discomfort: string;
};
export type AirMeasure = {
  value: number | null;
  grade: number | null;
  label: string;
  guide: string;
  /** Station that supplied this pollutant when it differs from the main station. */
  station: string;
  hourly: {
    at: string;
    value: number | null;
    grade: number | null;
    forecast: boolean;
  }[];
  daily: { at: string; grade: number | null; label: string }[];
};
export type AirStation = {
  name: string;
  observedAt: string | null;
  /** Provider id, e.g. airkorea, google, openweather, visualcrossing, aqicn; "" when absent. */
  source: string;
  /** Provider credit as plain text from the API; "" when absent. */
  attribution: string;
  forecastSource: string;
  forecastPublishedAt: string | null;
  pollutants: Record<Pollutant, AirMeasure>;
};
export type HourlyDetails = {
  at: string;
  uvIndex?: number;
  windGustMps?: number;
  wbgtC?: number;
  solarRadiationWm2?: number;
  solarEnergyMjm2?: number;
  severeRisk?: number;
};
export type Weather = {
  schemaVersion: 1;
  source: "KMA" | "VC";
  mode: "live" | "demo";
  location: Place;
  units: Units;
  observedAt: string | null;
  publishedAt: string | null;
  /** KMA short forecast publication; D43 says it can be stale. */
  forecastPublishedAt: string | null;
  fetchedAt: string;
  current: Point;
  yesterday: Point | null;
  hourly: Point[];
  /**
   * The three-hour forecast series the native apps chart (KMA `short`,
   * overseas `hourly`), without the merged one-hour `shortest` rows. Absent
   * in snapshots saved before it existed; the chart then uses `hourly`.
   */
  chartHourly?: Point[];
  /**
   * KMA `current.liveTime` as a wall time: when the observation was made. The
   * hourly chart puts the current temperature on a column only when this
   * equals the column time (native `sharp` rule).
   */
  liveAt?: string;
  hourlyDetails?: HourlyDetails[];
  daily: Point[];
  air: AirStation[];
  coordinateAirForecastAvailable?: true;
  coordinatePollenForecastAvailable?: true;
  timeZoneId?: string;
  /** Provider wording only; no verified air observation time or inferred numeric grade. */
  airSummary?: string;
  daySummary?: { date: string; text: string };
  rankedSummary?: RankedSummary;
  availability: {
    weather: "available" | "partial";
    air: "available" | "unavailable";
  };
  notices: string[];
};
export type Nation = {
  mode: "demo" | "live";
  fetchedAt: string;
  units: Units;
  weather: { name: string; current: Point }[];
  air: NationalAirReading[];
};
export type NationalAirReading = {
  name: string;
  station: AirStation;
  coverage?: "province-average" | "representative-point";
  representativeCity?: string;
};
/**
 * The fields of one warning section that no language, unit or number format changes (#2613 A1). A detail screen
 * may follow a notice from one response to the next only through these, never through its words or position.
 */
export type WarningSource = {
  type: number;
  /** The announcement exactly as sent. */
  announcement: string;
  weather: number;
  level: number;
};
/** One section, or one area line of it when `location` is set. */
export type WarningSelection = WarningSource & { location?: string };
export type WarningBulletin = {
  id: string;
  name: string;
  announcement: string;
  comment: string;
  sections: {
    title: string;
    details: string[];
    areas: string[];
    /** Absent when the response does not prove which notice this is: an old or malformed row. */
    source?: WarningSource;
    /**
     * With `source`: the raw location of each line as JSON, so a list of names never equals one name that reads
     * the same. Null for an empty location.
     */
    locations?: (string | null)[];
  }[];
  imageUrl?: string;
  type: number | null;
  /** Mobile shows the <참고사항> line only for numeric types 1 and 2. */
  note: boolean;
};
type Row = Record<string, unknown>;
const record = (v: unknown): Row =>
  v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Row) : {};
const array = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown): string =>
  typeof v === "string" ? v : typeof v === "number" ? String(v) : "";

const AIR_FORECAST_POLLUTANTS = ["pm25", "pm10", "o3", "no2", "so2", "co"] as const;

export type CoordinateAirForecast = {
  source: "google" | "openweather";
  attribution: string;
  retrievedAt: string;
  rows: {
    at: string;
    /** PM in µg/m³, gaseous pollutants in ppm. */
    pollutants: Partial<Record<(typeof AIR_FORECAST_POLLUTANTS)[number], number>>;
    indexes: { uaqi?: number; local?: { code: string; aqi: number }; owm?: number };
  }[];
};

export function normalizeCoordinateAirForecast(
  value: unknown,
  now = Date.now(),
): CoordinateAirForecast | undefined {
  const data = record(value);
  const { source, attribution, retrievedAt } = data;
  if (
    (source !== "google" && source !== "openweather") ||
    typeof attribution !== "string" || !attribution.trim() ||
    typeof retrievedAt !== "string"
  ) return;
  const age = now - Date.parse(retrievedAt);
  if (!Number.isFinite(age) || age >= 60 * 60 * 1000 || age < -60_000) return;
  const number = (value: unknown) =>
    typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
  const rows = array(data.rows).flatMap((entry) => {
    const row = record(entry);
    if (typeof row.at !== "string" || !(Date.parse(row.at) > now)) return [];
    const pollutantData = record(row.pollutants);
    const pollutants: CoordinateAirForecast["rows"][number]["pollutants"] = {};
    for (const symbol of AIR_FORECAST_POLLUTANTS) {
      const concentration = number(pollutantData[symbol]);
      if (concentration !== undefined) pollutants[symbol] = concentration;
    }
    if (!Object.keys(pollutants).length) return [];
    const indexData = record(row.indexes), local = record(indexData.local);
    const indexes: CoordinateAirForecast["rows"][number]["indexes"] = {};
    if (source === "google") {
      const uaqi = number(indexData.uaqi), aqi = number(local.aqi);
      if (uaqi !== undefined) indexes.uaqi = uaqi;
      if (aqi !== undefined && typeof local.code === "string" && local.code)
        indexes.local = { aqi, code: local.code };
    } else {
      const owm = number(indexData.owm);
      if (owm !== undefined && owm >= 1 && owm <= 5 && Number.isInteger(owm)) indexes.owm = owm;
    }
    return [{ at: row.at, pollutants, indexes }];
  });
  return rows.length ? { source, attribution, retrievedAt, rows } : undefined;
}
export { normalizeCoordinatePollenForecast, type CoordinatePollenForecast } from "./pollen";
export * from "./regionalPolicy";

export function exactCoordinates(
  lat: unknown,
  lon: unknown,
): { lat: number; lon: number } {
  if (
    (typeof lat !== "number" && typeof lat !== "string") ||
    (typeof lon !== "number" && typeof lon !== "string") ||
    String(lat).trim() === "" ||
    String(lon).trim() === ""
  )
    throw new Error("Invalid coordinates");
  const a = Number(lat),
    b = Number(lon);
  if (
    !Number.isFinite(a) ||
    !Number.isFinite(b) ||
    Math.abs(a) > 90 ||
    Math.abs(b) > 180
  )
    throw new Error("Invalid coordinates");
  return {lat: a, lon: b};
}
export function coordinates(lat: unknown, lon: unknown): {lat: number; lon: number} {
  const point = exactCoordinates(lat, lon);
  return {lat: Math.round(point.lat * 1000) / 1000, lon: Math.round(point.lon * 1000) / 1000};
}
export function placeId(lat: number, lon: number): string {
  const p = coordinates(lat, lon);
  return `p_${p.lat}_${p.lon}`;
}
export function numberValue(v: unknown, negative = false): number | null {
  if (
    (typeof v !== "string" && typeof v !== "number") ||
    String(v).trim() === ""
  )
    return null;
  const n = Number(v);
  return Number.isFinite(n) && n > -100 && (negative || n >= 0) ? n : null;
}
export function parseUnits(value: unknown): Units {
  const r = record(value),
    out = { ...DEFAULT_UNITS };
  for (const key of Object.keys(UNIT_OPTIONS) as (keyof Units)[]) {
    if (r[key] !== undefined) {
      if (!UNIT_OPTIONS[key].includes(String(r[key])))
        throw new Error(`Invalid ${key}`);
      out[key] = String(r[key]);
    }
  }
  return out;
}
const factors: Record<string, Record<string, number>> = {
  wind: { "m/s": 1, "km/h": 1 / 3.6, mph: 0.44704, kt: 0.5144444444 },
  pressure: { hPa: 1, mb: 1, mmHg: 1.33322387415, inHg: 33.8638866667 },
  distance: { km: 1, mi: 1.609344 },
  precipitation: { mm: 1, in: 25.4 },
};
// Server unitConverter band edges (lower-inclusive).
const beaufort = [
  0.3, 1.5, 3.3, 5.5, 8, 10.8, 13.9, 17.2, 20.7, 24.5, 28.4, 32.6,
];
export function convertValue(
  value: number | null,
  kind: string,
  from: string,
  to: string,
): number | null {
  if (value === null) return null;
  if (from === to) return value;
  if (kind === "temperature") {
    if (!["C", "F"].includes(from) || !["C", "F"].includes(to))
      throw new Error("Invalid temperature unit");
    return from === "C" ? (value * 9) / 5 + 32 : ((value - 32) * 5) / 9;
  }
  if (kind === "wind" && from === "bft")
    throw new Error("Beaufort is categorical; request canonical wind units");
  const factor = factors[kind]?.[from];
  if (!factor) throw new Error("Invalid source unit");
  const base = value * factor;
  if (kind === "wind" && to === "bft") {
    const i = beaufort.findIndex((t) => base < t);
    return i < 0 ? 12 : i;
  }
  const target = factors[kind]?.[to];
  if (!target) throw new Error("Invalid target unit");
  return base / target;
}
/** Source wall-time without a fabricated timezone. HHMM strings and legacy hour=24 coexist. */
export function rowTime(value: unknown): string | null {
  const row = record(value),
    date = str(row.date).replaceAll("-", "");
  if (!/^\d{8}$/.test(date)) return null;
  const y = +date.slice(0, 4),
    m = +date.slice(4, 6),
    d = +date.slice(6, 8);
  let hour = Number(row.time ?? 0),
    minute = 0;
  if ((typeof row.time === "string" && row.time.length >= 3) || hour > 24) {
    minute = hour % 100;
    hour = Math.floor(hour / 100);
  }
  if (
    !Number.isInteger(hour) ||
    hour < 0 ||
    hour > 24 ||
    minute < 0 ||
    minute > 59 ||
    (hour === 24 && minute !== 0)
  )
    return null;
  const day = new Date(Date.UTC(y, m - 1, d));
  if (
    day.getUTCFullYear() !== y ||
    day.getUTCMonth() !== m - 1 ||
    day.getUTCDate() !== d
  )
    return null;
  day.setUTCHours(hour, minute);
  return day.toISOString().slice(0, 16);
}
export function sourceTime(value: unknown): string | null {
  const s = str(value);
  if (!s) return null;
  if (/^\d{12}$/.test(s))
    return rowTime({ date: s.slice(0, 8), time: s.slice(8) });
  // KMA stnDateTime is YYYY.MM.DD.HH:MM; other KMA strings use a space.
  return s.replace(
    /^(\d{4})[.-](\d{2})[.-](\d{2})[. ](\d{2}:\d{2})/,
    "$1-$2-$3 $4",
  );
}
const clock = (v: unknown) =>
  str(v).match(/(\d{2}:\d{2})(?::\d{2})?$/)?.[1] ?? "";
type Role = "current" | "shortest" | "short" | "daily" | "hourly";
function point(
  value: unknown,
  source: Units,
  target: Units,
  isKma: boolean,
  period: 1 | 3 | 24,
  role: Role = period === 24 ? "daily" : period === 3 ? "hourly" : "current",
  /** Source date (YYYY-MM-DD) splitting observed past days from forecast days. */
  today = "",
): Point | null {
  const r = record(value),
    at = rowTime(r);
  if (!at) return null;
  const temp = (v: unknown) => {
    const n = numberValue(v, true);
    return isKma && n === -50
      ? null
      : convertValue(
          n,
          "temperature",
          source.temperatureUnit,
          target.temperatureUnit,
        );
  };
  const unit = (v: unknown, kind: string, key: keyof Units) =>
    convertValue(numberValue(v), kind, source[key], target[key]);
  // KMA rn1 is observed (current 1h, short 3h, past-day accumulation), or
  // a shortest 1h representative amount. Before #2597 deployment, shortest
  // categories still contain lower bounds. Forecast r06/s06 carry coverage
  // and approximation metadata; older responses use the legacy periods.
  const pastDay = role === "daily" && !!today && at.slice(0, 10) < today;
  const forecastRole = role === "short" || (role === "daily" && !pastDay);
  const coverage = (v: unknown) =>
    typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null;
  const forecastRainHours = coverage(r.r06Hours);
  const forecastSnowHours = coverage(r.s06Hours);
  const observedRain = numberValue(r.rn1);
  const forecastRain =
    forecastRole && forecastRainHours !== 0 ? numberValue(r.r06) : null;
  const usesObservedRain =
    !(role === "daily" && !pastDay) && observedRain !== null;
  const kmaRain = usesObservedRain ? observedRain : forecastRain;
  const rain = isKma ? kmaRain : (numberValue(r.rn1) ?? numberValue(r.r06));
  const basis: Point["precipitationBasis"] =
    !isKma || rain === null
      ? null
      : role === "shortest"
        ? r.rn1Approx === true || r.rn1Approx === undefined
          ? "approx"
          : "forecast"
        : usesObservedRain
          ? "observed"
          : "forecast";
  const rainHours =
    rain === null
      ? null
      : !isKma
        ? period
        : !usesObservedRain && forecastRole
          ? (forecastRainHours ?? (role === "short" ? 3 : null))
          : role === "daily"
            ? null
            : role === "short"
              ? 3
              : 1;
  const kmaSnow = forecastRole
    ? forecastSnowHours === 0
      ? null
      : numberValue(r.s06)
    : role === "daily"
      ? null
      : numberValue(r.sn1);
  const snow = isKma
    ? kmaSnow
    : (numberValue(r.sn1) ?? numberValue(r.s1d) ?? numberValue(r.s06));
  const dspls = numberValue(r.dspls),
    rawUv = numberValue(r.ultrv ?? r.uvIndex),
    ultrv = rawUv !== null && rawUv >= 0 ? rawUv : null;
  const pollenGrade = (value: unknown) => {
    const grade = numberValue(value);
    return grade !== null && Number.isInteger(grade) && grade >= 0 && grade <= 3
      ? grade
      : null;
  };
  const pollenOak = pollenGrade(r.flowerWoody);
  const pollenPine = pollenGrade(r.flowerPine);
  const pollenWeeds = pollenGrade(r.flowerWeeds);
  return {
    at,
    temperature: temp(r.t1h ?? r.t3h),
    low: temp(r.tmn ?? r.taMin),
    high: temp(r.tmx ?? r.taMax),
    humidity: numberValue(r.reh),
    wind: unit(r.wsd, "wind", "windSpeedUnit"),
    windDegrees: (() => {
      const n = numberValue(r.vec ?? r.windDir);
      return n !== null && n >= 0 && n <= 360 ? n : null;
    })(),
    // KMA sends vec as degrees and wdd as a word; VC sends windDir.
    windDirection:
      str(r.wdd) ||
      (numberValue(r.vec ?? r.windDir) === null
        ? ""
        : compassPoint(numberValue(r.vec ?? r.windDir)!)),
    pressure: unit(r.hPa ?? r.pressure, "pressure", "pressureUnit"),
    visibility: unit(r.visibility, "distance", "distanceUnit"),
    precipitation: convertValue(
      rain,
      "precipitation",
      source.precipitationUnit,
      target.precipitationUnit,
    ),
    precipitationHours: rainHours,
    precipitationBasis: basis,
    ...(isKma && forecastRole && !usesObservedRain && rain !== null
      ? { precipitationApprox: r.r06Approx === true }
      : {}),
    snowfall: convertValue(
      snow,
      "precipitation",
      source.precipitationUnit,
      target.precipitationUnit,
    ),
    snowfallHours:
      snow === null
        ? null
        : isKma
          ? forecastRole
            ? (forecastSnowHours ?? (role === "short" ? 3 : null))
            : role === "daily"
              ? null
              : 1
          : numberValue(r.sn1) !== null
            ? 1
            : numberValue(r.s1d) !== null
              ? 24
              : period,
    ...(isKma && forecastRole && snow !== null
      ? {
          snowfallApprox: r.s06Approx === true,
          snowfallBasis: "forecast" as const,
        }
      : {}),
    rainProbability: numberValue(r.pop),
    feelsLike: temp(r.sensorytem ?? r.sensible),
    icon: str(r.skyIcon ?? r.skyAm) || "cloud",
    iconPm: str(r.skyPm),
    description: str(r.weather),
    sunrise: clock(r.sunrise),
    sunset: clock(r.sunset),
    ...(ultrv !== null ? { uvIndex: ultrv } : {}),
    ...(pollenOak !== null ? { pollenOak } : {}),
    ...(pollenPine !== null ? { pollenPine } : {}),
    ...(pollenWeeds !== null ? { pollenWeeds } : {}),
    uv:
      ultrv === null
        ? ""
        : str(r.ultrvStr)
          ? `${str(r.ultrvStr)} (${ultrv})`
          : String(ultrv),
    discomfort:
      dspls !== null && dspls > 60
        ? str(r.dsplsStr)
          ? `${str(r.dsplsStr)} (${dspls})`
          : String(dspls)
        : "",
  };
}
/** Keep each metric's original accumulation duration when filling hourly gaps. */
function kmaForecast(
  short: unknown,
  shortest: unknown,
  source: Units,
  target: Units,
): Point[] {
  const timeline = new Map<string, Point>();
  for (const row of array(short)) {
    const p = point(row, source, target, true, 3, "short");
    if (p) timeline.set(p.at, p);
  }
  for (const row of array(shortest)) {
    const p = point(row, source, target, true, 1, "shortest");
    if (!p) continue;
    const previous = timeline.get(p.at);
    if (!previous) {
      timeline.set(p.at, p);
      continue;
    }
    // Missing hourly fields must not erase valid three-hour fields. Amounts and
    // durations are normalized together, so a retained 3h total stays labelled 3h.
    const valid = Object.fromEntries(
      Object.entries(p).filter(
        ([key, value]) =>
          value !== null &&
          value !== "" &&
          (key !== "icon" || !!str(record(row).skyIcon ?? record(row).skyAm)),
      ),
    );
    timeline.set(p.at, {
      ...previous,
      ...valid,
      ...(p.precipitation !== null
        ? { precipitationApprox: p.precipitationApprox }
        : {}),
      ...(p.snowfall !== null
        ? { snowfallApprox: p.snowfallApprox, snowfallBasis: p.snowfallBasis }
        : {}),
    });
  }
  return [...timeline.values()].sort((a, b) => a.at.localeCompare(b.at));
}
export function normalizeAir(value: unknown): AirStation {
  const s = record(value),
    last = record(s.last ?? value),
    series = record(s.pollutants);
  const pollutants = {} as Record<Pollutant, AirMeasure>;
  const observed = sourceTime(last.dataTime ?? last.date);
  // Compare wall times as YYYY-MM-DD HH:MM regardless of T/space or seconds.
  const minuteKey = (v: string) => v.replace("T", " ").slice(0, 16);
  for (const code of POLLUTANTS) {
    const p = record(series[code]);
    pollutants[code] = {
      value: numberValue(last[`${code}Value`]),
      grade: numberValue(last[`${code}Grade`]),
      label: str(last[`${code}Str`]),
      guide: str(last[`${code}ActionGuide`]),
      station: str(last[`${code}StationName`]),
      hourly: array(p.hourly).map((v) => {
        const r = record(v);
        return {
          at: str(r.date),
          value: numberValue(r.val),
          grade: numberValue(r.grade),
          // AQI forecast rows carry no pubDate; like the mobile app, rows
          // after the latest observation are forecasts.
          forecast:
            !!str(r.pubDate) ||
            (!!observed && minuteKey(str(r.date)) > minuteKey(observed)),
        };
      }),
      daily: array(p.daily).map((v) => {
        const r = record(v);
        return {
          at: str(r.date),
          grade: numberValue(r.grade),
          label: str(r.str),
        };
      }),
    };
  }
  return {
    name: str(last.stationName) || str(last.sidoName) || "관측소 정보 없음",
    observedAt: observed,
    source: (str(last.source) || str(s.source))
      .trim()
      .toLowerCase()
      .slice(0, 40),
    attribution: (str(last.attribution) || str(s.attribution))
      .trim()
      .slice(0, 300),
    forecastSource: str(s.forecastSource).toLowerCase(),
    forecastPublishedAt: sourceTime(s.forecastPubDate),
    pollutants,
  };
}
/** Validate the optional summary as one unit for both API and persisted inputs. */
export function validDaySummary(
  value: unknown,
): value is { date: string; text: string } {
  const { date, text } = record(value);
  return (
    typeof text === "string" &&
    text.trim().length > 0 &&
    text.length <= 500 &&
    typeof date === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(date) &&
    Number.isFinite(Date.parse(date)) &&
    new Date(date).toISOString().startsWith(date)
  );
}

const RANKED_KINDS = ["air", "warning", "weather", "thermal", "uv", "term", "range", "comparison"] as const;
const RANKED_MAX_SECONDS = 600;
type RankedRow = {
  text: string;
  meta: {
    kind: (typeof RANKED_KINDS)[number];
    id: string;
    validFrom: number;
    expiresAt: number;
  };
};
type RankedSummary = { first: RankedRow; second?: RankedRow };

const epochSeconds = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

function rankedRow(value: unknown): RankedRow | undefined {
  const { text, meta } = record(value);
  const { kind, id, validFrom, expiresAt } = record(meta);
  const rowKind = RANKED_KINDS.find((candidate) => candidate === kind);
  if (
    typeof text !== "string" || !text.trim() || !rowKind ||
    typeof id !== "string" || !id.trim() ||
    !epochSeconds(validFrom) || !epochSeconds(expiresAt) ||
    expiresAt <= validFrom || expiresAt - validFrom > RANKED_MAX_SECONDS
  ) return;
  return { text, meta: { kind: rowKind, id, validFrom, expiresAt } };
}

/** Match native validity and return the next presentation boundary in milliseconds. */
export function selectRankedSummary(summary: RankedSummary | undefined, now: number) {
  if (!summary) return { rows: [] };
  const { first, second } = summary;
  const { validFrom, expiresAt } = first.meta;
  const time = now / 1000;
  if (time < validFrom) {
    return validFrom - time <= RANKED_MAX_SECONDS
      ? { rows: [], changesAt: validFrom * 1000 }
      : { rows: [] };
  }
  const midnight = validFrom + 86400 - ((validFrom + 32400) % 86400);
  const expiry = Math.min(expiresAt, midnight);
  return time < expiry
    ? { rows: second ? [first, second] : [first], changesAt: expiry * 1000 }
    : { rows: [] };
}

/** Both wire and stored data are untrusted. An unusable first row invalidates the pair. */
export function validateRankedSummary(value: unknown, now: number): RankedSummary | undefined {
  const pair = record(value);
  const first = rankedRow(pair.first);
  if (!first || selectRankedSummary({ first }, now).changesAt === undefined) return;
  const second = rankedRow(pair.second);
  const meta = first.meta;
  return second && second.meta.validFrom === meta.validFrom &&
    second.meta.expiresAt === meta.expiresAt && second.meta.id !== meta.id &&
    second.text !== first.text
    ? { first, second }
    : { first };
}

export function normalizeWeather(
  value: unknown,
  options: {
    fetchedAt?: string;
    units?: Units;
    mode?: "live" | "demo";
    location?: Place;
    language?: string;
  } = {},
): Weather {
  const raw = record(value),
    kma = raw.source === "KMA";
  // Overseas weather: Visual Crossing (#2585). Retired Dark Sky ("DSF") responses are rejected.
  const vc =
    raw.source === "VC" ||
    (!raw.source && record(raw.pubDate).VC !== undefined);
  if (
    (!kma && !vc) ||
    raw.error ||
    (raw.code !== undefined && Number(raw.code) >= 400)
  )
    throw new Error("Unsupported weather response");
  const source = parseUnits(raw.units),
    target = parseUnits(options.units ?? source);
  if (source.airUnit !== target.airUnit)
    throw new Error("Air standard mismatch");
  const currentRaw = kma ? record(raw.current) : record(array(raw.thisTime)[1]);
  const current = point(currentRaw, source, target, kma, 1);
  if (!current) throw new Error("Missing current weather");
  const geo = record(raw.location),
    loc = coordinates(
      geo.lat ?? options.location?.lat,
      geo.long ?? geo.lon ?? options.location?.lon,
    );
  const location: Place = {
    id: options.location?.id ?? placeId(loc.lat, loc.lon),
    name: str(raw.name) || options.location?.name || "선택한 지역",
    address: str(raw.address) || options.location?.address || "",
    country: str(raw.country) || options.location?.country || "",
    ...loc,
  };
  const points = (rows: unknown, period: 1 | 3 | 24) =>
    array(rows)
      .map((v) =>
        point(
          v,
          source,
          target,
          kma,
          period,
          undefined,
          period === 24 ? current.at.slice(0, 10) : "",
        ),
      )
      .filter((p): p is Point => p !== null)
      .sort((a, b) => a.at.localeCompare(b.at));
  // Overseas hourly rows sum three provider hours (server _makeHourlyDataFromDSF).
  // The observed three-hour slot that ends after the current observation is
  // still accumulating (D45): label it partial, not a complete 3-hour total.
  const accumulating = (p: Point): Point =>
    p.precipitationBasis === "observed" &&
    p.precipitationHours === 3 &&
    p.at > current.at
      ? {
          ...p,
          precipitationBasis: "partial" as const,
          precipitationHours: null,
        }
      : p;
  const hourly = kma
      ? kmaForecast(raw.short, raw.shortest, source, target).map(accumulating)
      : points(raw.hourly, 3),
    chartHourly = kma
      ? kmaForecast(raw.short, [], source, target).map(accumulating)
      : hourly,
    daily = points(kma ? record(raw.midData).dailyData : raw.daily, 24);
  // Keep station emptiness authoritative; never carry an old station into a new result.
  const airRaw = Array.isArray(raw.airInfoList)
    ? raw.airInfoList
    : raw.airInfo
      ? [raw.airInfo]
      : currentRaw.arpltn
        ? [currentRaw.arpltn]
        : [];
  const air = airRaw.map(normalizeAir),
    yesterday = point(
      kma ? currentRaw.yesterday : array(raw.thisTime)[0],
      source,
      target,
      kma,
      1,
    );
  const notices: string[] = [];
  if (yesterday?.temperature === null)
    notices.push("어제 같은 시각의 기온을 제공하지 않습니다.");
  if (!air.length)
    notices.push("이 지역의 대기질 관측 자료를 제공하지 않습니다.");
  // The provider has already formatted the ranked text in its response units.
  const summaryUnitsMatch = (Object.keys(source) as (keyof Units)[]).every(
    (key) => source[key] === target[key],
  );
  const daySummary = {
    date: currentRaw.summaryForDate,
    text: currentRaw.summary,
  };
  const fetchedAt = options.fetchedAt ?? new Date().toISOString();
  const requestedPlace = options.location;
  const rankedSummary = kma && options.language?.split("-")[0] === "ko" && options.mode !== "demo" &&
    raw.country === "KR" && summaryUnitsMatch &&
    (!requestedPlace || (
      (!requestedPlace.country || requestedPlace.country === "KR") &&
      loc.lat === requestedPlace.lat && loc.lon === requestedPlace.lon
    ))
    ? validateRankedSummary({
        first: { text: currentRaw.summary1st, meta: currentRaw.summary1stMeta },
        second: { text: currentRaw.summary2nd, meta: currentRaw.summary2ndMeta },
      }, Date.parse(fetchedAt))
    : undefined;
  return {
    schemaVersion: 1,
    source: kma ? "KMA" : "VC",
    mode: options.mode ?? "live",
    location,
    units: target,
    observedAt: sourceTime(currentRaw.stnDateTime) ?? current.at,
    publishedAt: sourceTime(kma ? raw.currentPubDate : record(raw.pubDate).VC),
    forecastPublishedAt: kma ? sourceTime(raw.shortPubDate) : null,
    fetchedAt,
    current,
    yesterday,
    hourly,
    chartHourly,
    ...(kma && /^\d{4}$/.test(str(currentRaw.liveTime))
      ? (() => {
          const live = str(currentRaw.liveTime);
          // The server writes 00h as the previous day's 24h; its liveTime
          // minutes then belong to the hour of current.at.
          const liveAt =
            live.slice(0, 2) === current.at.slice(11, 13)
              ? `${current.at.slice(0, 11)}${live.slice(0, 2)}:${live.slice(2)}`
              : rowTime({ date: currentRaw.date, time: live });
          return liveAt && /:[0-5]\d$/.test(liveAt) ? { liveAt } : {};
        })()
      : {}),
    ...(!kma && Array.isArray(raw.hourlyDetails)
      ? { hourlyDetails: raw.hourlyDetails.flatMap(hourlyDetail) }
      : {}),
    daily,
    air,
    ...(kma &&
    location.country === "KR" &&
    summaryUnitsMatch &&
    validDaySummary(daySummary)
      ? { daySummary }
      : {}),
    ...(rankedSummary ? { rankedSummary } : {}),
    ...(!kma && raw.airForecastAvailable === true ? { coordinateAirForecastAvailable: true as const } : {}),
    ...(raw.pollenForecastAvailable === true ? { coordinatePollenForecastAvailable: true as const } : {}),
    ...(typeof record(raw.timezone).timezoneId === "string"
      ? { timeZoneId: record(raw.timezone).timezoneId as string }
      : {}),
    ...(typeof currentRaw.summaryAir === "string" &&
    currentRaw.summaryAir.trim()
      ? { airSummary: str(currentRaw.summaryAir).trim().slice(0, 500) }
      : {}),
    availability: {
      weather: current.temperature === null ? "partial" : "available",
      air: air.length ? "available" : "unavailable",
    },
    notices,
  };
}
function hourlyDetail(value: unknown): HourlyDetails[] {
  const row = record(value);
  if (typeof row.at !== "string" || !Number.isFinite(Date.parse(row.at))) return [];
  const detail: HourlyDetails = { at: row.at };
  const fields = [
    "uvIndex", "windGustMps", "wbgtC", "solarRadiationWm2", "solarEnergyMjm2", "severeRisk",
  ] as const;
  for (const field of fields) {
    const metric = row[field];
    if (
      typeof metric === "number" && Number.isFinite(metric) &&
      (field === "wbgtC" || metric >= 0) &&
      (field !== "severeRisk" || metric <= 100)
    ) {
      detail[field] = metric;
    }
  }
  return Object.keys(detail).length > 1 ? [detail] : [];
}

export function normalizeNation(
  value: unknown,
  options: { units: Units; mode: "demo" | "live" },
): Nation {
  const raw = record(value);
  if (!Array.isArray(raw.weather) || !Array.isArray(raw.air))
    throw new Error("Invalid nationwide response");
  // The browser adapter always requests canonical physical units; the air standard comes from the query.
  const source = { ...DEFAULT_UNITS, airUnit: options.units.airUnit };
  return {
    mode: options.mode,
    units: options.units,
    fetchedAt: new Date().toISOString(),
    weather: raw.weather.flatMap((v) => {
      const r = record(v),
        current = point(r.current, source, options.units, true, 1);
      return current
        ? [{ name: str(r.cityName) || str(r.regionName), current }]
        : [];
    }),
    air: raw.air.map((v) => {
      const r = record(v);
      const coverage = r.coverage === "province-average" || r.coverage === "representative-point"
        ? r.coverage : undefined;
      return {
        name: str(r.sidoName) || str(r.sidocityName),
        station: normalizeAir(r),
        coverage,
        representativeCity: str(r.representativeCity) || undefined,
      };
    }),
  };
}
function warningImage(value: unknown): string | undefined {
  if (typeof value !== "string") return;
  try {
    const url = new URL(value);
    if (
      !["http:", "https:"].includes(url.protocol) ||
      !["weather.go.kr", "www.weather.go.kr"].includes(url.hostname) ||
      url.username ||
      url.password ||
      url.port
    )
      return;
    url.protocol = "https:";
    return url.href;
  } catch {
    return;
  }
}
// The server's codes (server/models/modelKmaSpecialWeatherSituation.js): bulletin types 1 to 4, hazards 1 to 13 and
// levels 1 to 4. Hazard 0 is both "none" and an unrecognized hazard and -1 is an unparsed line, so neither
// identifies a notice.
const warningCode = (v: unknown, last: number) =>
  typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= last ? v : null;
// An instant as the server writes a date: an ISO 8601 date that exists, a time from 00:00 to 23:59:59 and `Z` or an
// offset. The iOS and Android apps apply the same rule, so a notice has a key on all three or on none.
const INSTANT =
  /^(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/;
function instant(v: unknown): v is string {
  const m = typeof v === "string" ? INSTANT.exec(v) : null;
  if (!m) return false;
  const year = Number(m[1]),
    month = Number(m[2]);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  return Number(m[3]) <= (month === 2 ? (leap ? 29 : 28) : [4, 6, 9, 11].includes(month) ? 30 : 31);
}
function rawLocation(v: unknown): string | null {
  const named = (x: unknown) => typeof x === "string" && x.trim() !== "";
  return named(v) || (Array.isArray(v) && v.length > 0 && v.every(named))
    ? JSON.stringify(v)
    : null;
}
export function normalizeWarnings(value: unknown): WarningBulletin[] {
  if (!Array.isArray(value)) throw new Error("Invalid warning response");
  return value.map((v) => {
    const r = record(v);
    const type =
      typeof r.type === "number" && Number.isInteger(r.type) ? r.type : null;
    const announced = instant(r.announcement) ? r.announcement : null;
    const kind = warningCode(type, 4);
    return {
      id: JSON.stringify([str(r.bulletin), str(r.announcement), str(r.name), type]),
      type,
      note: type === 1 || type === 2,
      name: str(r.name) || "기상 특보",
      announcement: str(r.announcement),
      comment: str(r.comment),
      sections: array(r.situationList).map((x) => {
        const s = record(x);
        const weather = warningCode(s.weather, 13),
          level = warningCode(s.level, 4);
        return {
          title: [str(s.weatherStr), str(s.levelStr)]
            .filter(Boolean)
            .join(" · "),
          areas: array(s.info).map((y) => {
            const location = record(y).location;
            return Array.isArray(location) ? location.map(str).join(", ") : str(location);
          }),
          details: array(s.info).map((y) => {
            const d = record(y);
            return [
              str(d.timeStr),
              Array.isArray(d.location)
                ? d.location.map(str).join(", ")
                : str(d.location),
            ]
              .filter(Boolean)
              .join(" ");
          }),
          ...(kind !== null && announced !== null && weather !== null && level !== null
            ? {
                source: { type: kind, announcement: announced, weather, level },
                locations: array(s.info).map((y) => rawLocation(record(y).location)),
              }
            : {}),
        };
      }),
      ...(warningImage(r.imageUrl)
        ? { imageUrl: warningImage(r.imageUrl) }
        : {}),
    };
  });
}
/** What a tap on a section, or on line `row` of it, selects. Undefined for a row whose identity is not proven. */
export function warningSelection(
  bulletin: WarningBulletin,
  section: number,
  row?: number,
): WarningSelection | undefined {
  const picked = bulletin.sections[section];
  if (!picked?.source) return;
  if (row === undefined) return { ...picked.source };
  const location = picked.locations?.[row];
  return location ? { ...picked.source, location } : undefined;
}
/**
 * The selected notice in another response: exactly one section with the same raw fields and, for a line, exactly
 * one line of it with the same raw location. Anything else is undefined; the caller returns to the list.
 */
export function resolveWarning(
  items: readonly WarningBulletin[],
  selection: WarningSelection,
):
  | { bulletin: WarningBulletin; section: WarningBulletin["sections"][number]; row?: number }
  | undefined {
  const matches = items.flatMap((bulletin) =>
    bulletin.sections
      .filter(
        ({ source }) =>
          source !== undefined &&
          source.type === selection.type &&
          source.announcement === selection.announcement &&
          source.weather === selection.weather &&
          source.level === selection.level,
      )
      .map((section) => ({ bulletin, section })),
  );
  if (matches.length !== 1) return;
  if (selection.location === undefined) return matches[0];
  const rows = (matches[0].section.locations ?? []).flatMap((location, row) =>
    location === selection.location ? [row] : [],
  );
  return rows.length === 1 ? { ...matches[0], row: rows[0] } : undefined;
}
/**
 * What a tap in `items` may carry into a later answer: the tapped section's raw fields, with the line's raw
 * location for a line, only when `resolveWarning` finds exactly that section and line in the whole answer the tap
 * was made in. Two notices that share those fields cannot be told apart later, so neither carries a key; the tap
 * still opens by its position in this answer.
 */
export function tappedWarning(
  items: readonly WarningBulletin[],
  bulletin: number,
  section: number,
  row?: number,
): WarningSelection | undefined {
  const tapped = items[bulletin]?.sections[section];
  if (!tapped) return;
  const key = warningSelection(items[bulletin], section, row);
  const found = key && resolveWarning(items, key);
  return found && found.section === tapped && found.row === row ? key : undefined;
}
export const PLACES: Place[] = [
  ["seoul", "서울", "서울특별시 중구", "KR", 37.567, 126.978],
  ["busan", "부산", "부산광역시 중구", "KR", 35.179, 129.076],
  ["incheon", "인천", "인천광역시 남동구", "KR", 37.456, 126.705],
  ["daegu", "대구", "대구광역시 중구", "KR", 35.871, 128.601],
  ["daejeon", "대전", "대전광역시 서구", "KR", 36.35, 127.385],
  ["gwangju", "광주", "광주광역시 서구", "KR", 35.16, 126.852],
  ["ulsan", "울산", "울산광역시 남구", "KR", 35.539, 129.311],
  ["jeju", "제주", "제주특별자치도 제주시", "KR", 33.499, 126.531],
  ["gangneung", "강릉", "강원특별자치도 강릉시", "KR", 37.752, 128.876],
  ["suwon", "수원", "경기도 수원시", "KR", 37.263, 127.029],
  ["chuncheon", "춘천", "강원특별자치도 춘천시", "KR", 37.881, 127.73],
  ["cheongju", "청주", "충청북도 청주시", "KR", 36.642, 127.489],
  ["jeonju", "전주", "전북특별자치도 전주시", "KR", 35.824, 127.148],
  ["pohang", "포항", "경상북도 포항시", "KR", 36.019, 129.343],
  ["mokpo", "목포", "전라남도 목포시", "KR", 34.811, 126.392],
  ["yeosu", "여수", "전라남도 여수시", "KR", 34.761, 127.662],
  ["andong", "안동", "경상북도 안동시", "KR", 36.569, 128.729],
  ["tokyo", "도쿄", "Tokyo, Japan", "JP", 35.69, 139.692],
  ["london", "런던", "London, United Kingdom", "GB", 51.507, -0.128],
  ["new-york", "뉴욕", "New York, United States", "US", 40.713, -74.006],
  ["berlin", "베를린", "Berlin, Germany", "DE", 52.52, 13.405],
  ["singapore", "싱가포르", "Singapore", "SG", 1.352, 103.82],
].map(([id, name, address, country, lat, lon]) => ({
  id: String(id),
  name: String(name),
  address: String(address),
  country: String(country),
  lat: Number(lat),
  lon: Number(lon),
}));
const shortSido = (t: string) =>
  t.replace(/(특별시|광역시|특별자치시)$/, "시").replace(/특별자치도$/, "도");
/** Mobile getShortenAddress token rules; parts joined by a space. */
export function shortenAddress(address: string): string {
  const t = str(address).split(" ");
  const parts =
    t.length === 2
      ? [shortSido(t[1])]
      : t.length === 3
        ? [shortSido(t[1]), t[2]]
        : t.length === 4
          ? [shortSido(t[1].endsWith("도") ? t[2] : t[1]), t[3]]
          : t.length === 5
            ? [shortSido(t[2]), t[4]]
            : [];
  return parts.filter(Boolean).join(" ");
}
/** The 16 compass points, clockwise from north. */
export const COMPASS_POINTS = [
  "N",
  "NNE",
  "NE",
  "ENE",
  "E",
  "ESE",
  "SE",
  "SSE",
  "S",
  "SSW",
  "SW",
  "WSW",
  "W",
  "WNW",
  "NW",
  "NNW",
] as const;
/** Nearest compass point of a bearing in degrees. */
export function compassPoint(degrees: number): string {
  const d = ((degrees % 360) + 360) % 360;
  return COMPASS_POINTS[Math.round(d / 22.5) % 16];
}
let numberLocale = "ko-KR";
/** Device numeric locale used by formatValue; "en" is the international fallback. */
export function setNumberLocale(locale: string) {
  numberLocale = locale;
}
export function formatValue(v: number | null | undefined, digits = 0): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  const safe =
    Object.is(v, -0) || (v < 0 && Math.abs(v) * 10 ** digits < 0.5) ? 0 : v;
  return new Intl.NumberFormat(numberLocale, {
    maximumFractionDigits: digits,
  }).format(safe);
}

export {
  hourlyChart,
  dailyChart,
  wallTime,
  linePath,
  temperatureDomain,
} from "./charts";

export { decodeCoordinateWarnings, warningsAt, type CoordinateWarnings } from "./warnings";
export { selectForecast, type SelectionInput, type SelectionScope, type ForecastSelection } from "./forecastSelection";
export { adaptForecastSelection, selectionProductFacts, type SelectionSupplement, type SelectionSupplements } from "./forecastSelectionWire";
