import {
  adaptForecastSelection,
  convertValue,
  normalizeCoordinateAirForecast,
  officialWarningPortal,
  validateCoordinatePollen,
  viewedCityProfile,
  warningsAt,
  wallTime,
  type CoordinateAirForecast,
  type CoordinatePollenForecast,
  type CoordinateWarnings,
  type HourlyRegionalWeather,
  type HourlyPill,
  type Point,
  type SelectionInput,
  type SelectionScope,
  type SelectionSupplements,
  type SelectionSupplement,
  type Weather,
} from "@todayweather/core";

type KmaWarning = { event: string; scope: string };
type SelectionRequest = Pick<SelectionScope, "generation" | "language" | "airUnit">;
type RegionalSource = { canonical: Weather; kmaWarnings: KmaWarning[]; raw: unknown; selectionRequest?: SelectionRequest };
// Transient data tied to the normalized observation, also when a language refresh
// temporarily renders the same observation without its day summary.
const regionalSource = new WeakMap<Point, RegionalSource>();

export function rememberRegionalSource(
  weather: Weather,
  canonical: Weather,
  raw: unknown,
  selectionRequest?: SelectionRequest,
) {
  const special = (
    raw as { current?: { special?: unknown; specialInfo?: unknown } }
  )?.current;
  const rows = special?.specialInfo ?? special?.special;
  const kmaWarnings: KmaWarning[] =
    weather.source === "KMA" && Array.isArray(rows)
      ? rows.flatMap((row) =>
          row &&
          typeof row.weatherStr === "string" &&
          row.weatherStr.trim() &&
          typeof row.levelStr === "string"
            ? [
                {
                  event: row.weatherStr + row.levelStr,
                  scope:
                    typeof row.locationName === "string"
                      ? row.locationName
                      : "",
                },
              ]
            : [],
        )
      : [];
  regionalSource.set(weather.current, { canonical, kmaWarnings, raw, selectionRequest });
}

const hour = 3_600_000;
const day = 24 * hour;

export function selectionRequestForWeather(weather: Weather) {
  return regionalSource.get(weather.current)?.selectionRequest;
}

const selectionPayloads = new WeakMap<object, {payload: unknown; lat: number; lon: number}>();

export function rememberSelectionPayload<T extends object>(decoded: T | undefined, payload: unknown, point: {lat: number; lon: number}) {
  if (decoded) selectionPayloads.set(decoded, { payload, ...point });
  return decoded;
}

/** Use the accepted weather scope captured when the existing supplementary request was made. */
export function bindSelectionSupplement(decoded: object | undefined, scope: SelectionScope): SelectionSupplement | undefined {
  const source = decoded && selectionPayloads.get(decoded);
  if (source) return { ...source, placeId: scope.placeId, generation: scope.generation };
}

/** B's additive input alongside the existing display mapping. Restored weather has no live evidence. */
export function regionalSelectionInput(
  weather: Weather, scope: SelectionScope, asOfMs: number, supplements?: SelectionSupplements,
): SelectionInput {
  const source = regionalSource.get(weather.current);
  const request = source?.selectionRequest;
  if (!source || !request || request.generation !== scope.generation || request.airUnit !== scope.airUnit ||
      scope.version !== "v000903" || weather.location.id !== scope.placeId || weather.location.country !== scope.country ||
      (scope.country === "KR" && /^ko(?:[-_]|$)/i.test(request.language) !== /^ko(?:[-_]|$)/i.test(scope.language))) {
    return { facts: [] };
  }
  return adaptForecastSelection(source.raw, scope, asOfMs, supplements);
}

export function cityTime(weather: Weather) {
  let zone =
    weather.source === "KMA" ? "Asia/Seoul" : weather.timeZoneId || "UTC";
  const formatter = (timeZone: string) =>
    new Intl.DateTimeFormat("en-GB", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    });
  let fmt: Intl.DateTimeFormat;
  try {
    fmt = formatter(zone);
  } catch {
    zone = "UTC";
    fmt = formatter(zone);
  }
  function wallStamp(ms: number) {
    const parts = Object.fromEntries(
      fmt.formatToParts(ms).map(({ type, value }) => [type, value]),
    );
    return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second}`;
  }
  function wallToInstant(text: string) {
    const local = Date.parse(text.replace(" ", "T") + "Z");
    if (!Number.isFinite(local)) return NaN;
    // Refine the offset near the target, since midnight and midday can
    // have different offsets on the date of a DST transition.
    const offset = (at: number) =>
      Date.parse(wallStamp(at).replace(" ", "T") + "Z") - at;
    const guess = local - offset(local);
    return local - offset(guess);
  }
  return { zone, wallStamp, wallToInstant };
}

export type ActiveWarning = {
  key: string;
  event: string;
  issuer: string;
  scope?: string;
  severity?: string;
  effective?: number;
  end?: number;
  headline?: string;
  description?: string;
  instruction?: string;
  sourceUrl?: string;
};

function officialSourceUrl(portal: string | null, value: unknown) {
  if (!portal || typeof value !== "string") return undefined;
  try {
    const url = new URL(value);
    const host = new URL(portal).hostname.replace(/^www\./, "");
    if (
      ["https:", "http:"].includes(url.protocol) &&
      !url.username &&
      !url.password &&
      !url.port &&
      (url.hostname === host || url.hostname === "www." + host)
    )
      return url.href;
  } catch {
    // Invalid source links are omitted.
  }
}

const text = (value: unknown) =>
  typeof value === "string" ? value : undefined;

function warningScope(row: CoordinateWarnings["warnings"][number]) {
  const { area } = row as { area?: { name?: unknown; code?: unknown } };
  return text(area?.name) || text(area?.code);
}

export function warningEnd(row: CoordinateWarnings["warnings"][number]) {
  return Math.min(
    Date.parse(row.expiresAt),
    row.endsAt ? Date.parse(row.endsAt) : Infinity,
  );
}

export function regionalWarnings(
  weather: Weather,
  live: boolean,
  response: CoordinateWarnings | undefined,
  now: number,
): ActiveWarning[] {
  if (!live) return [];
  const portal = officialWarningPortal(weather.location.country);
  if (weather.location.country === "KR" && weather.source === "KMA")
    return (regionalSource.get(weather.current)?.kmaWarnings ?? []).map(
      (row, i) => ({
        ...row,
        key: `kma-${i}`,
        issuer: "KMA",
        sourceUrl: portal ?? undefined,
      }),
    );
  if (!response) return [];
  const active = warningsAt(response, now);
  return active.warnings.map((row) => {
    const source = active.sources.find(
      (source) => source.issuer === row.issuer,
    );
    return {
      key: `${row.issuer}:${row.id}`,
      event: row.event,
      issuer: text(row.issuerLabel) || text(source?.issuerLabel) || row.issuer,
      scope: warningScope(row),
      severity: text(row.severity),
      effective: Date.parse(row.effectiveAt),
      end: warningEnd(row),
      headline: text(row.headline),
      description: text(row.description),
      instruction: text(row.instruction),
      sourceUrl:
        officialSourceUrl(portal, row.sourceUrl) ??
        officialSourceUrl(portal, source?.sourceUrl),
    };
  });
}

// Preserve original SI values for live policy. Unit conversion is reversible for
// legacy snapshots except categorical Beaufort, which has no canonical inverse.
function metrics(point: Point, units: Weather["units"]) {
  const temperature = (value: number | null) =>
    convertValue(value, "temperature", units.temperatureUnit, "C") ?? undefined;
  return {
    tempC: temperature(point.temperature),
    feelsLikeC: temperature(point.feelsLike),
    humidity: point.humidity ?? undefined,
    windDegrees: point.windDegrees ?? undefined,
    windMps:
      units.windSpeedUnit === "bft"
        ? undefined
        : (convertValue(point.wind, "wind", units.windSpeedUnit, "m/s") ??
          undefined),
    uvIndex: point.uvIndex,
  };
}

export type KmaPollen = Pick<Point, "pollenOak" | "pollenPine" | "pollenWeeds">;

export function kmaGrades(point: KmaPollen | undefined) {
  return [point?.pollenOak, point?.pollenPine, point?.pollenWeeds].flatMap(
    (grade) => (grade === undefined ? [] : [grade]),
  );
}

export const stationTrendCodes = ["aqi", "pm25", "o3"] as const;
type StationTrendValues = Partial<
  Record<(typeof stationTrendCodes)[number], number>
>;

function stationAirTrend(stations: Weather["air"]) {
  for (const station of stations) {
    const current: StationTrendValues = {};
    const observed = new Map<string, StationTrendValues>();
    const forecast = new Map<string, StationTrendValues>();
    for (const code of stationTrendCodes) {
      const measure = station.pollutants[code];
      if (measure.value !== null) current[code] = measure.value;
      for (const row of measure.hourly) {
        const at = row.at.replace("T", " ").slice(0, 16);
        if (row.value === null || !Number.isFinite(wallTime(at))) continue;
        const series = row.forecast ? forecast : observed;
        series.set(at, { ...series.get(at), [code]: row.value });
      }
    }
    if (Object.keys(current).length || observed.size || forecast.size)
      return { station, current, observed, forecast };
  }
}

export function regionalForecast(
  weather: Weather,
  now: number,
  activeWarning: boolean,
  air: CoordinateAirForecast | undefined,
  pollen: CoordinatePollenForecast | undefined,
) {
  const time = cityTime(weather);
  const localDate = time.wallStamp(now).slice(0, 10);
  const utcDate = new Date(now).toISOString().slice(0, 10);
  const country = weather.location.country || null;
  const normalized = regionalSource.get(weather.current)?.canonical ?? weather;
  const todayRow = weather.daily.find((row) => row.at.startsWith(localDate));
  const canonicalToday = normalized.daily.find((row) =>
    row.at.startsWith(localDate),
  );
  const observedDate = weather.current.at.slice(0, 10);
  const pollenDayRow =
    todayRow ?? weather.daily.find((row) => row.at.startsWith(observedDate));
  const kmaPollen: KmaPollen | undefined =
    weather.source === "KMA"
      ? {
          pollenOak: pollenDayRow?.pollenOak ?? weather.current.pollenOak,
          pollenPine: pollenDayRow?.pollenPine ?? weather.current.pollenPine,
          pollenWeeds: pollenDayRow?.pollenWeeds ?? weather.current.pollenWeeds,
        }
      : undefined;
  const dayStart = time.wallToInstant(localDate + " 00:00:00");
  const tomorrow = new Date(Date.parse(localDate) + day)
    .toISOString()
    .slice(0, 10);
  const dayEnd = time.wallToInstant(tomorrow + " 00:00:00");
  const today = { startMs: dayStart, endMs: dayEnd };
  const solarTime = (clock: string) =>
    /^\d{2}:\d{2}$/.test(clock)
      ? time.wallToInstant(`${localDate} ${clock}:00`)
      : NaN;
  const daylight = {
    startMs: solarTime(todayRow?.sunrise || normalized.current.sunrise),
    endMs: solarTime(todayRow?.sunset || normalized.current.sunset),
  };
  const hourlyByInstant = new Map<number, HourlyRegionalWeather>();
  const pointsByInstant = new Map<number, Point>();
  for (const point of weather.hourly)
    pointsByInstant.set(time.wallToInstant(point.at + ":00"), point);
  for (const point of normalized.hourly) {
    const atMs = time.wallToInstant(point.at + ":00");
    if (Number.isFinite(atMs))
      hourlyByInstant.set(atMs, { atMs, ...metrics(point, normalized.units) });
  }
  for (const { at, uvIndex, windGustMps, wbgtC } of normalized.hourlyDetails ??
    []) {
    const atMs = Date.parse(at);
    const previous = hourlyByInstant.get(atMs);
    hourlyByInstant.set(atMs, {
      ...previous,
      atMs,
      uvIndex: uvIndex ?? previous?.uvIndex,
      windGustMps,
      wbgtC,
    });
  }
  const hourly = [...hourlyByInstant.values()].sort((a, b) => a.atMs - b.atMs);
  const reading = weather.air[0];
  const aqi = reading?.pollutants.aqi;
  const stationTrend = stationAirTrend(weather.air);
  const freshAir = air && normalizeCoordinateAirForecast(air, now);
  const pollenDay = (date: string, matchUtc = utcDate) =>
    validateCoordinatePollen(country, now, {
      available: weather.coordinatePollenForecastAvailable,
      payload: pollen,
      todayLocal: date,
      todayUtc: matchUtc,
    });
  const current = metrics(normalized.current, normalized.units);
  const thermal = [
    current,
    ...hourly.filter((row) => row.atMs >= now && row.atMs <= now + 12 * hour),
  ];
  let peakDelta = -1;
  let temperatureDelta: number | undefined;
  for (const { tempC, feelsLikeC } of thermal) {
    if (tempC === undefined || feelsLikeC === undefined) continue;
    const delta = Math.abs(feelsLikeC - tempC);
    if (delta > peakDelta) {
      peakDelta = delta;
      temperatureDelta = feelsLikeC;
    }
  }
  const dailyUv = new Map<string, number>();
  for (const row of hourly) {
    if (row.uvIndex === undefined) continue;
    const date = time.wallStamp(row.atMs).slice(0, 10);
    dailyUv.set(date, Math.max(dailyUv.get(date) ?? 0, row.uvIndex));
  }
  for (const row of normalized.daily) {
    const date = row.at.slice(0, 10);
    dailyUv.set(date, Math.max(dailyUv.get(date) ?? 0, row.uvIndex ?? 0));
  }
  const todayUv = Math.max(current.uvIndex ?? 0, dailyUv.get(localDate) ?? 0);
  const dailyLow = new Map(
    normalized.daily.map((row) => [
      row.at.slice(0, 10),
      convertValue(
        row.low,
        "temperature",
        normalized.units.temperatureUnit,
        "C",
      ),
    ]),
  );
  const policy = viewedCityProfile(country).evaluate({
    nowMs: now,
    today,
    daylight,
    hourly,
    activeWarning,
    current: {
      ...current,
      airKoreaGrade: ["airkorea", "airkorea_who"].includes(
        weather.units.airUnit,
      )
        ? (aqi?.grade ?? undefined)
        : undefined,
      epaAqi:
        weather.units.airUnit === "airnow" &&
        ["airnow", "aqicn"].includes(reading?.source ?? "")
          ? (aqi?.value ?? undefined)
          : undefined,
    },
    airForecast: freshAir?.rows.map(({ at, indexes }) => ({
      atMs: Date.parse(at),
      uaqi: indexes.uaqi,
      owm: indexes.owm,
      localAqi: indexes.local?.aqi,
      localCode: indexes.local?.code,
    })),
    observedAir: stationTrend !== undefined,
    dailyUvIndex: canonicalToday?.uvIndex,
    dailyLowC: dailyLow.get(localDate) ?? undefined,
    pollen: {
      available: weather.coordinatePollenForecastAvailable,
      payload: pollen,
      todayLocal: localDate,
      todayUtc: utcDate,
    },
    kmaGrades: kmaGrades(kmaPollen),
  });
  // A categorical speed from an older Bft snapshot remains displayable.
  const pills: HourlyPill[] = policy.pills.filter((pill) => pill !== "wind");
  if (
    policy.pills.includes("wind") ||
    weather.hourly.some((point) => point.wind !== null)
  )
    pills.splice(1, 0, "wind");
  return {
    ...policy,
    pills,
    hourly,
    time,
    stationTrend,
    freshAir,
    todayRow,
    kmaPollen,
    pointsByInstant,
    pollenDay,
    now,
    temperatureDelta,
    todayUv,
    dailyUv,
    dailyLow,
  };
}

export type RegionalForecast = ReturnType<typeof regionalForecast>;
