import {
  adaptForecastSelection,
  selectionProductFacts,
  convertValue,
  normalizeCoordinateAirForecast,
  officialWarningPortal,
  rowTime,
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

type KmaWarning = { event: string; scope: string; weatherCode?: number; levelCode?: number; ends?: number };
type SelectionRequest = Pick<SelectionScope, "generation" | "language" | "airUnit"> & {version: string | null};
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
                  weatherCode: typeof row.weather === "number" ? row.weather : undefined,
                  levelCode: typeof row.level === "number" ? row.level : undefined,
                  ends: typeof row.endsAt === "string" && Number.isFinite(Date.parse(row.endsAt)) ? Date.parse(row.endsAt) : undefined,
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

type Product = keyof SelectionSupplements;
type DispatchPoint = Readonly<{ product: Product; lat: number; lon: number; language: string; units: string }>;
export type SelectionTarget = DispatchPoint & Readonly<{ key: string }>;
type Dispatch = Readonly<{ target: SelectionTarget; scope: SelectionScope; identity: string; visit: symbol }>;
type Receipt = { ticket: Dispatch; reply: SelectionSupplement };
const boundTickets = new WeakMap<object, Dispatch>();
const selectionPayloads = new WeakMap<object, DispatchPoint & {payload: unknown}>();

export function rememberSelectionPayload<T extends object>(decoded: T | undefined, payload: unknown, point: DispatchPoint) {
  if (decoded) selectionPayloads.set(decoded, { payload, ...point });
  return decoded;
}

/** Capture the actual product request before awaiting the existing loader. */
export function bindSelectionSupplement(decoded: object | undefined, ticket: Dispatch): SelectionSupplement | undefined {
  const source = decoded && selectionPayloads.get(decoded);
  const { product, lat, lon, language, units } = ticket.target;
  if (decoded && source && (!boundTickets.has(decoded) || boundTickets.get(decoded) === ticket) &&
      source.product === product && source.lat === lat && source.lon === lon &&
      source.language === language && source.units === units) {
    boundTickets.set(decoded, ticket);
    return { payload: source.payload, lat, lon, placeId: ticket.scope.placeId, generation: ticket.scope.generation };
  }
}

export function selectionTargets(
  place: { lat: number; lon: number; country?: string; warningLocation?: { lat: number; lon: number } },
  weather: Weather | undefined, live: boolean, forecastView: boolean, language: string, units: string, productLanguage: string,
): SelectionTarget[] {
  if (!live) return [];
  const targets: SelectionTarget[] = [];
  const country = weather?.location.country || place.country;
  if (forecastView && country && country !== "KR") {
    const {lat, lon} = place.warningLocation ?? place;
    targets.push({ product: "warnings", lat, lon, language, units, key: "coordinate-warnings" });
  }
  if (weather?.mode === "live") {
    const {lat, lon} = weather.location;
    for (const product of ["air", "pollen"] as const) {
      if (product === "air" ? weather.coordinateAirForecastAvailable : forecastView && weather.coordinatePollenForecastAvailable) {
        targets.push({product, lat, lon, language, units: "", key: JSON.stringify([productLanguage, weather.fetchedAt])});
      }
    }
  }
  return targets;
}

function identity(scope: SelectionScope, target: SelectionTarget) {
  return JSON.stringify([scope.placeId, scope.country, scope.language, scope.airUnit, scope.version, target.product,
    target.lat, target.lon, target.language, target.units, target.key]);
}

/** One screen-owned instance. Object identity is the per-request token. Memory is never persisted. */
export class SelectionProducts {
  private visit = Symbol();
  private targets = new Map<Product, SelectionTarget>();
  private pending = new Map<Product, Dispatch>();
  private accepted = new Map<Product, Receipt>();
  private memory = new Map<string, Receipt>();
  private scope?: SelectionScope;

  enter(scope: SelectionScope, targets: SelectionTarget[]) {
    this.visit = Symbol();
    this.pending.clear();
    this.accepted.clear();
    this.scope = Object.freeze({...scope});
    this.targets = new Map(targets.map(t => [t.product, Object.freeze({...t})]));
    if (scope.status !== "live" && scope.status !== "failed") this.memory.clear();
  }

  /** Resolve newly available products without discarding a compatible pending warning. */
  resolve(scope: SelectionScope, targets: SelectionTarget[]) {
    if (!this.scope || this.scope.country !== scope.country || this.scope.placeId !== scope.placeId ||
        this.scope.language !== scope.language || this.scope.airUnit !== scope.airUnit || this.scope.version !== scope.version ||
        !["live", "failed"].includes(this.scope.status) || !["live", "failed"].includes(scope.status)) {
      this.enter(scope, targets);
      return;
    }
    this.scope = Object.freeze({...scope});
    for (const [product, previous] of this.targets) {
      const target = targets.find(t => t.product === product);
      if (!target || identity(scope, target) !== identity(scope, previous)) {
        this.pending.delete(product);
        this.accepted.delete(product);
      }
    }
    this.targets = new Map(targets.map(t => [t.product, Object.freeze({...t})]));
  }

  dispatch(product: Product): Dispatch | undefined {
    const scope = this.scope, target = this.targets.get(product);
    if (!target || !scope || !["failed", "live"].includes(scope.status) || scope.version !== "v000903" ||
        product === "warnings" && (!scope.country || scope.country === "KR")) return;
    const ticket = Object.freeze({target, scope, identity: identity(scope, target), visit: this.visit});
    this.pending.set(product, ticket);
    return ticket;
  }

  invalidate(product: Product) {
    this.pending.delete(product);
    this.accepted.delete(product);
    const target = this.targets.get(product);
    if (this.scope && target) this.memory.delete(identity(this.scope, target));
  }

  accept(ticket: Dispatch, decoded: object | null, now: number, zone?: string) {
    const product = ticket.target.product;
    if (this.pending.get(product) !== ticket) return false;
    const reply = decoded && bindSelectionSupplement(decoded, ticket);
    if (decoded && !reply) return false;
    this.invalidate(product);
    if (!reply) return true;
    const receipt = {ticket, reply};
    if (!this.read(receipt, now, zone).length) return false;
    this.memory.set(ticket.identity, receipt);
    this.accepted.set(product, receipt);
    return true;
  }

  reuse(ticket: Dispatch, now: number, zone?: string) {
    const product = ticket.target.product, target = this.targets.get(product);
    const receipt = this.memory.get(ticket.identity);
    if (!this.scope || !target || ticket.visit === this.visit || receipt?.ticket !== ticket ||
        this.pending.has(product) || identity(this.scope, target) !== ticket.identity || !this.read(receipt, now, zone).length) return false;
    this.accepted.set(product, receipt);
    return true;
  }

  private read({ticket, reply}: Receipt, now: number, zone?: string) {
    const facts = selectionProductFacts(ticket.target.product, reply, ticket.scope, now, zone);
    // Keep the predecessor in supporting evidence while a forecast is still usable.
    return facts.some(f => now < (f.eligibleUntilMs ?? Infinity) && (f.kind !== "forecast" || now <= f.atMs)) ? facts : [];
  }

  /** Omit weather until first success. Only an independently proven warning can appear then. */
  input(scope: SelectionScope, now: number, weather?: Weather): SelectionInput {
    if (!["live", "failed"].includes(scope.status)) return {facts: []};
    const base = weather ? regionalSelectionInput(weather, scope, now) : {facts: []};
    const facts = [...base.facts];
    for (const [product, receipt] of this.accepted) {
      if (identity(scope, receipt.ticket.target) !== receipt.ticket.identity || !weather && product !== "warnings") continue;
      const current = this.read(receipt, now, weather?.timeZoneId);
      if (!current.length) {
        this.accepted.delete(product);
        this.memory.delete(receipt.ticket.identity);
      }
      facts.push(...current);
    }
    return {...base, facts};
  }
}

/** B's additive input alongside the existing display mapping. Restored weather has no live evidence. */
export function regionalSelectionInput(
  weather: Weather, scope: SelectionScope, asOfMs: number, supplements?: SelectionSupplements,
): SelectionInput {
  const source = regionalSource.get(weather.current);
  const request = source?.selectionRequest;
  if (!source || !request || request.generation !== scope.generation || request.airUnit !== scope.airUnit ||
      request.version !== "v000903" || request.version !== scope.version ||
      weather.location.id !== scope.placeId || (weather.location.country || null) !== (scope.country || null) ||
      (scope.country === "KR" && /^ko(?:[-_,;]|$)/i.test(request.language) !== /^ko(?:[-_,;]|$)/i.test(scope.language))) {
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
  function forecastInstant(text: string) {
    const wall = text.slice(0, 16).replace("T", " ") + ":00";
    const local = Date.parse(wall.replace(" ", "T") + "Z");
    if (!Number.isFinite(local)) return NaN;
    const candidates = new Set([-86400000, 0, 86400000].map(delta => {
      const probe = local + delta;
      return local - (Date.parse(wallStamp(probe).replace(" ", "T") + "Z") - probe);
    }).filter(instant => wallStamp(instant) === wall));
    return candidates.size === 1 ? [...candidates][0] : NaN;
  }
  return { zone, wallStamp, wallToInstant, forecastInstant };
}

export type ActiveWarning = {
  key: string;
  id?: string;
  issuerId?: string;
  department?: string;
  eventCode?: string;
  weatherCode?: number;
  levelCode?: number;
  starts?: number;
  hazardEnd?: number;
  periodMaximum?: boolean;
  french?: boolean;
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
    return (regionalSource.get(weather.current)?.kmaWarnings ?? []).filter(row => row.ends === undefined || now < row.ends).map(
      (row, i) => ({
        ...row,
        key: `kma-${i}`,
        issuer: "KMA",
        issuerId: "kma",
        hazardEnd: row.ends,
        sourceUrl: portal ?? undefined,
      }),
    );
  if (!response || response.location.country && response.location.country !== weather.location.country) return [];
  return bulletinWarnings(response, now, weather.location.country);
}

export function bulletinWarnings(response: CoordinateWarnings, now: number, country: string) {
  const portal = officialWarningPortal(country);
  const active = warningsAt(response, now);
  return active.warnings.map((row) => {
    const source = active.sources.find(
      (source) => source.issuer === row.issuer,
    );
    const period = row as typeof row & { area?: { type?: string; code?: string }; eventCode?: string; periodStartsAt?: string };
    const french = country === "FR" && row.issuer === "meteo-france";
    const start = Date.parse(row.onsetAt ?? period.periodStartsAt ?? "");
    const end = warningEnd(row);
    return {
      key: `${row.issuer}:${row.id}`,
      id: row.id,
      issuerId: row.issuer,
      department: period.area?.type === "department" ? period.area.code : undefined,
      eventCode: period.eventCode == null ? undefined : String(period.eventCode),
      french,
      starts: Number.isFinite(start) && start < end ? start : undefined,
      periodMaximum: !row.onsetAt && !!period.periodStartsAt,
      hazardEnd: row.endsAt ? Date.parse(row.endsAt) : undefined,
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
  for (const point of weather.hourly) {
    const at = time.forecastInstant(point.at);
    if (Number.isFinite(at)) pointsByInstant.set(at, point);
  }
  for (const point of normalized.hourly) {
    const atMs = time.forecastInstant(point.at);
    if (Number.isFinite(atMs))
      hourlyByInstant.set(atMs, { atMs, ...metrics(point, normalized.units) });
  }
  // The accepted world response can carry canonical Celsius alongside rounded display units.
  const original = regionalSource.get(weather.current)?.raw as { hourly?: unknown[] } | undefined;
  if (weather.source === "VC" && Array.isArray(original?.hourly)) {
    const byInstant = new Map<number, Array<{ temp_c?: unknown; ftemp_c?: unknown }>>();
    for (const item of original.hourly) {
      if (!item || typeof item !== "object") continue;
      const wall = rowTime(item);
      if (!wall) continue;
      const at = time.forecastInstant(wall);
      if (!Number.isFinite(at)) continue;
      const candidates = byInstant.get(at) ?? [];
      candidates.push(item);
      byInstant.set(at, candidates);
    }
    const celsius = (value: unknown) => typeof value === "number" && Number.isFinite(value) && value >= -100 && value <= 100
      ? value : undefined;
    for (const [at, candidates] of byInstant) {
      const display = hourlyByInstant.get(at);
      if (!display || candidates.length !== 1) continue;
      const { temp_c, ftemp_c } = candidates[0];
      hourlyByInstant.set(at, { ...display, tempC: celsius(temp_c) ?? display.tempC, feelsLikeC: celsius(ftemp_c) ?? display.feelsLikeC });
    }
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
    if (row.uvIndex != null) dailyUv.set(date, Math.max(dailyUv.get(date) ?? 0, row.uvIndex));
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
