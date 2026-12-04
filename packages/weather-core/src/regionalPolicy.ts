import { normalizeCoordinatePollenForecast, type PollenEntry } from "./pollen";

export type Tier1Key = "warning" | "aqi" | "wbgt_heat" | "heat_feels" | "uv" | "wind_gust" | "pollen" | "night_heat";
export type HourlyPill = "weather" | "wind" | "feels" | "airPollen";
export type StartupTab = "locations" | "hourly" | "daily" | "air";
export type WindKind = "gust" | "sustained";

export const MANAGED_REGIONS: readonly string[] = Object.freeze(["KR", "JP", "US", "DE", "GB", "CA", "AU", "FR", "BR", "ES", "MX", "CH", "AT", "BE", "IE", "NZ", "PT", "AR", "CL", "CO", "UY"]);
const portals: ReadonlyMap<string, string> = new Map([
  ["KR", "https://www.weather.go.kr/w/weather/warning.do"],
  ["JP", "https://www.jma.go.jp/bosai/warning/"],
  ["US", "https://www.weather.gov/alerts"],
  ["DE", "https://www.wettergefahren.de/"],
  ["GB", "https://weather.metoffice.gov.uk/warnings-and-advice/uk-warnings"],
  ["CA", "https://weather.gc.ca/?layers=alert"],
  ["AU", "https://www.bom.gov.au/weather-and-climate/warnings-and-alerts"],
  ["FR", "https://vigilance.meteofrance.fr/fr"],
  ["BR", "https://avisos.inmet.gov.br/"],
  ["ES", "https://www.aemet.es/en/eltiempo/prediccion/avisos"],
  ["MX", "https://smn.conagua.gob.mx/es/"],
  ["CH", "https://www.meteoswiss.admin.ch/services-and-publications/applications/hazards.html"],
  ["AT", "https://warnungen.zamg.at/"],
  ["BE", "https://www.meteo.be/en/belgium"],
  ["IE", "https://www.met.ie/warnings/today"],
  ["NZ", "https://www.metservice.com/warnings/home"],
  ["PT", "https://www.ipma.pt/en/otempo/prev-sam/"],
  ["AR", "https://www.smn.gob.ar/alertas"],
  ["CL", "https://www.meteochile.gob.cl/PortalDMC-web/index.xhtml"],
  ["CO", "https://www.ideam.gov.co/web/pronosticos-y-alertas"],
  ["UY", "https://www.inumet.gub.uy/alerta"],
]);

const profiles = new Map<string, readonly Tier1Key[]>([
  ["KR", Object.freeze(["warning", "aqi", "wind_gust", "uv", "heat_feels", "pollen"] as const)],
  ["JP", Object.freeze(["warning", "pollen", "wbgt_heat", "uv", "wind_gust", "aqi", "heat_feels"] as const)],
  ["US", Object.freeze(["warning", "heat_feels", "uv", "aqi", "wind_gust", "pollen", "night_heat"] as const)],
  ["DE", Object.freeze(["warning", "pollen", "wind_gust", "aqi", "uv", "heat_feels", "night_heat"] as const)],
  ["GB", Object.freeze(["warning", "wind_gust", "pollen", "uv", "aqi", "heat_feels"] as const)],
  ["CA", Object.freeze(["warning", "heat_feels", "aqi", "wind_gust", "uv", "pollen"] as const)],
  ["AU", Object.freeze(["warning", "uv", "wind_gust", "heat_feels", "pollen", "aqi"] as const)],
  ["FR", Object.freeze(["warning", "night_heat", "heat_feels", "aqi", "wind_gust", "pollen", "uv"] as const)],
  ["BR", Object.freeze(["warning", "heat_feels", "uv", "aqi", "wind_gust", "pollen"] as const)],
  ["ES", Object.freeze(["warning", "night_heat", "heat_feels", "uv", "aqi", "wind_gust", "pollen"] as const)],
  ["MX", Object.freeze(["warning", "aqi", "uv", "heat_feels", "wind_gust", "pollen"] as const)],
  ["CH", Object.freeze(["warning", "pollen", "wind_gust", "uv", "heat_feels", "aqi"] as const)],
  ["AT", Object.freeze(["warning", "wind_gust", "pollen", "heat_feels", "uv", "aqi"] as const)],
  ["BE", Object.freeze(["warning", "pollen", "wind_gust", "aqi", "uv", "heat_feels"] as const)],
  ["IE", Object.freeze(["warning", "wind_gust", "pollen", "uv", "aqi", "heat_feels"] as const)],
  ["NZ", Object.freeze(["warning", "uv", "wind_gust", "heat_feels", "pollen", "aqi"] as const)],
  ["PT", Object.freeze(["warning", "wind_gust", "uv", "heat_feels", "aqi", "pollen"] as const)],
  ["AR", Object.freeze(["warning", "wind_gust", "heat_feels", "uv", "aqi", "pollen"] as const)],
  ["CL", Object.freeze(["warning", "aqi", "uv", "wind_gust", "heat_feels", "pollen"] as const)],
  ["CO", Object.freeze(["warning", "heat_feels", "uv", "wind_gust", "aqi"] as const)],
  ["UY", Object.freeze(["warning", "wind_gust", "heat_feels", "uv", "aqi"] as const)],
  ["DEFAULT", Object.freeze(["warning", "heat_feels", "wind_gust", "uv", "aqi", "pollen", "night_heat"] as const)],
]);

/** The first ASCII region subtag of a tag matching the primary language decides the result. */
export function detectRegion(tags: readonly string[]): string | null {
  const asciiLanguage = /^[A-Za-z]{2,8}$/;
  const rawPrimary = tags[0]?.split(/[-_]/, 1)[0];
  if (!rawPrimary || !asciiLanguage.test(rawPrimary)) return null;
  const primary = rawPrimary.toLowerCase();
  for (const tag of tags) {
    const [language, ...subtags] = tag.split(/[-_]/);
    if (!asciiLanguage.test(language) || language.toLowerCase() !== primary) continue;
    // After any extlangs and script, the next subtag is the only possible region.
    let index = 0;
    while (primary.length <= 3 && index < 3 && /^[A-Za-z]{3}$/.test(subtags[index] ?? "")) index++;
    if (/^[A-Za-z]{4}$/.test(subtags[index] ?? "")) index++;
    const candidate = subtags[index];
    if (candidate && /^[A-Za-z]{2}$/.test(candidate)) {
      const region = candidate.toUpperCase();
      return MANAGED_REGIONS.includes(region) ? region : null;
    }
  }
  return null;
}

export function officialWarningPortal(country: string | null): string | null {
  return country === null ? null : portals.get(country) ?? null;
}

export function officialWarningLinks(region: string | null, country: string | null, activeWarning: boolean) {
  const portal = country === "KR" ? null : officialWarningPortal(country);
  return { side: region === "KR" ? null : portal, footer: activeWarning ? null : portal };
}

export function nullschoolUrl(lat: number | null, lon: number | null): string {
  const root = "https://earth.nullschool.net/";
  if (!inRange(lat, -90, 90) || !inRange(lon, -180, 180)) return root;
  return `${root}#current/wind/surface/level/orthographic=${lon.toFixed(2)},${lat.toFixed(2)},3000`;
}

export function shellCapabilities(region: string | null) {
  const hasAirTab = region === "KR";
  const visibleTabs: StartupTab[] = ["locations", "hourly", "daily"];
  const startupOptions: StartupTab[] = ["hourly", "daily", "locations"];
  if (hasAirTab) {
    visibleTabs.push("air");
    startupOptions.push("air");
  }
  return {
    hasAirTab, visibleTabs, startupOptions,
    // Settings represents the platform's existing settings entries.
    visibleMenuRows: (country: string | null) => [
      ...(hasAirTab ? ["specialWeather", "nationalWeather", "nationalAir"] : []),
      "nullschoolWind",
      ...(officialWarningLinks(region, country, false).side ? ["officialWarningsLink"] : []),
      "settings", "about", "privacyPolicy",
    ],
  };
}

export function resolveStartupTab(stored: string | null, region: string | null): StartupTab {
  if (stored === "locations" || stored === "daily" || stored === "air" && region === "KR") return stored;
  return "hourly";
}

export type TimeWindow = { startMs: number; endMs: number };
export type UVWindow = TimeWindow & { peak: number };

type AirReading = {
  airKoreaGrade?: number;
  /** A verified EPA-scale value from AirNow or AQICN. */
  epaAqi?: number;
  owm?: number;
};

export type RegionalWeather = AirReading & {
  tempC?: number;
  feelsLikeC?: number;
  uvIndex?: number;
  wbgtC?: number;
  windMps?: number;
  windGustMps?: number;
  windDegrees?: number;
  humidity?: number;
};

export type HourlyRegionalWeather = RegionalWeather & { atMs: number };

/** A row from a valid normalized air forecast; pollutants may be present even without an index. */
export type RegionalAirForecast = AirReading & { atMs: number; uaqi?: number; localCode?: string; localAqi?: number };

export type PollenContext = {
  available?: boolean | null;
  payload: unknown;
  todayLocal: string;
  todayUtc: string;
};

type PollenDay = { date: string; attribution: string; plants: PollenEntry[]; types: PollenEntry[] };
export type RegionalPollen =
  | (PollenDay & { source: "google"; dateBasis: "utc" })
  | (PollenDay & {
      source: "cams_europe"; dateBasis: "local"; unit: "grains/m3"; aggregation: "daily-max";
      timeZone: string; referenceTime: string; hours: number;
    });

/** Provider timestamps use UTC with optional millisecond precision. */
function isProviderTimestamp(value: string): boolean {
  const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(\.\d{3})?Z$/.exec(value);
  const ms = Date.parse(value);
  return match !== null && Number.isFinite(ms) &&
    new Date(ms).toISOString() === `${match[1]}${match[2] ?? ".000"}Z`;
}

/** Applies coverage, freshness, and source-specific day matching to coordinate pollen. */
export function validateCoordinatePollen(country: string | null, nowMs: number, context?: PollenContext): RegionalPollen | null {
  if (!context?.available || country === null || !MANAGED_REGIONS.includes(country) || country === "CO" || country === "UY") return null;
  const { payload } = context;
  if (typeof payload === "object" && payload !== null && "available" in payload && payload.available === false) return null;
  const forecast = normalizeCoordinatePollenForecast(payload, nowMs);
  if (!forecast || forecast.region !== country || !isProviderTimestamp(forecast.retrievedAt)) return null;
  const { attribution } = forecast;
  if (forecast.source === "google") {
    const hasReading = (entry: PollenEntry) => entry.index !== undefined || entry.inSeason !== undefined;
    for (const day of forecast.days) {
      if (day.dateUtc !== context.todayUtc) continue;
      const plants = day.plants.filter(hasReading), types = day.types.filter(hasReading);
      if (plants.length || types.length) {
        return { source: forecast.source, dateBasis: "utc", date: day.dateUtc, attribution, plants, types };
      }
    }
  } else {
    const { source, unit, aggregation, referenceTime, timeZone } = forecast;
    if (!isProviderTimestamp(referenceTime)) return null;
    const hasReading = (entry: PollenEntry) => entry.concentration !== undefined;
    for (const day of forecast.days) {
      if (day.dateLocal !== context.todayLocal) continue;
      const plants = day.plants.filter(hasReading), types = day.types.filter(hasReading);
      if (plants.length || types.length) {
        return { source, dateBasis: "local", date: day.dateLocal, attribution, plants, types, unit, aggregation, referenceTime, timeZone, hours: day.hours };
      }
    }
  }
  return null;
}

/** Measurements are canonical SI, before display conversion. Daily values are for the viewed city's today/tonight. */
export type RegionalForecastInput = {
  nowMs: number;
  today?: TimeWindow;
  daylight?: TimeWindow;
  current?: RegionalWeather;
  hourly?: readonly HourlyRegionalWeather[];
  airForecast?: readonly RegionalAirForecast[];
  observedAir?: boolean;
  activeWarning?: boolean;
  dailyUvIndex?: number;
  dailyLowC?: number;
  pollen?: PollenContext;
  kmaGrades?: readonly number[];
};

export type RegionalForecastPolicy = {
  tier1Keys: Tier1Key[];
  pills: HourlyPill[];
  windKind: WindKind | null;
  uvWindow: UVWindow | null;
  coordinatePollen: RegionalPollen | null;
  kmaGrades: number[];
};

const HOUR_MS = 3_600_000;
const lowUV = new Set(["AU", "NZ", "CL"]);
function inRange(value: number | null | undefined, min: number, max = Infinity): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;
}
function temperature(value: number | undefined): value is number {
  return inRange(value, -273.15);
}
function aqiElevated(air: AirReading): boolean {
  return (Number.isInteger(air.airKoreaGrade) && inRange(air.airKoreaGrade, 3, 4)) ||
    inRange(air.epaAqi, 101) || (Number.isInteger(air.owm) && inRange(air.owm, 4, 5));
}
function thermalDelta({ tempC, feelsLikeC }: RegionalWeather): boolean {
  return temperature(tempC) && temperature(feelsLikeC) && Math.abs(feelsLikeC - tempC) >= 3;
}
function windTrigger(hourly: readonly HourlyRegionalWeather[]): WindKind | null {
  if (hourly.some(({ windGustMps }) => inRange(windGustMps, 10.8))) return "gust";
  return hourly.some(({ windGustMps, windMps }) => !inRange(windGustMps, 0) && inRange(windMps, 10.8))
    ? "sustained" : null;
}

/** Hourly UV values cover [atMs, atMs + 1h). Return the first remaining contiguous ≥3 daylight window. */
function uvProtectionWindow(hourly: readonly HourlyRegionalWeather[], nowMs: number, daylight?: TimeWindow): UVWindow | null {
  if (!daylight) return null;
  let window: UVWindow | null = null;
  for (const { atMs, uvIndex } of [...hourly].sort((a, b) => a.atMs - b.atMs)) {
    if (!Number.isFinite(atMs) || !inRange(uvIndex, 3)) continue;
    const startMs = Math.max(atMs, daylight.startMs, nowMs);
    const endMs = Math.min(atMs + HOUR_MS, daylight.endMs);
    if (!(startMs < endMs)) continue;
    if (window === null) {
      window = { startMs, endMs, peak: uvIndex };
    } else {
      if (startMs > window.endMs) break;
      window = { startMs: window.startMs, endMs, peak: Math.max(window.peak, uvIndex) };
    }
  }
  return window;
}

export function viewedCityProfile(country: string | null) {
  const priority = profiles.get(country ?? "DEFAULT") ?? profiles.get("DEFAULT")!;
  return {
    priority,
    evaluate(input: RegionalForecastInput): RegionalForecastPolicy {
      const { nowMs, today, daylight, hourly = [], current, airForecast = [] } = input;
      const inHours = (atMs: number, hours: number) => inRange(atMs, nowMs, nowMs + hours * HOUR_MS);
      const next24 = hourly.filter(({ atMs }) => inHours(atMs, 24));
      const coordinatePollen = validateCoordinatePollen(country, nowMs, input.pollen);
      const pollenEntries = coordinatePollen ? [...coordinatePollen.plants, ...coordinatePollen.types] : [];
      const kmaGrades = country === "KR" ? (input.kmaGrades ?? []).filter((grade) => Number.isInteger(grade) && inRange(grade, 0, 3)) : [];
      const uvWindow = lowUV.has(country ?? "") ? uvProtectionWindow(hourly, nowMs, daylight) : null;
      const windKind = windTrigger(next24);
      const triggers: Record<Tier1Key, boolean> = {
        warning: input.activeWarning === true,
        aqi: (current !== undefined && aqiElevated(current)) || airForecast.some((row) =>
          (inHours(row.atMs, 24) && (aqiElevated(row) || (row.localCode === "usa_epa" || row.localCode === "usa_epa_nowcast") && inRange(row.localAqi, 101))) ||
          (inHours(row.atMs, 12) && inRange(row.uaqi, 0, 39))),
        wbgt_heat: next24.some((row) => inRange(row.wbgtC, 25)),
        heat_feels: (current !== undefined && thermalDelta(current)) || next24.some((row) => inHours(row.atMs, 12) && thermalDelta(row)),
        uv: lowUV.has(country ?? "") ? uvWindow !== null :
          inRange(current?.uvIndex, 6) || inRange(input.dailyUvIndex, 6) ||
          (today !== undefined && hourly.some((row) => row.atMs >= today.startMs && row.atMs < today.endMs && inRange(row.uvIndex, 6))),
        wind_gust: windKind !== null,
        pollen: kmaGrades.some((grade) => grade >= 2) || pollenEntries.some((entry) =>
          coordinatePollen?.source === "cams_europe" ? inRange(entry.concentration, 10) : inRange(entry.index, 3, 5)),
        night_heat: inRange(input.dailyLowC, 20),
      };
      const tier1Keys = priority.filter((key) => triggers[key]).slice(0, 2);
      const pills: HourlyPill[] = ["weather"];
      if (hourly.some((row) => inRange(row.windMps, 0) || inRange(row.windGustMps, 0) ||
          inRange(row.windDegrees, 0, 360))) pills.push("wind");
      if (hourly.some((row) => temperature(row.feelsLikeC) || temperature(row.wbgtC) ||
          inRange(row.humidity, 0, 100) || inRange(row.uvIndex, 0))) pills.push("feels");
      if (input.observedAir || airForecast.length || coordinatePollen || kmaGrades.length) pills.push("airPollen");
      return {
        tier1Keys, pills, coordinatePollen, kmaGrades,
        windKind: tier1Keys.includes("wind_gust") ? windKind : null,
        uvWindow: tier1Keys.includes("uv") ? uvWindow : null,
      };
    },
  };
}
