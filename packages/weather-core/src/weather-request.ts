import { DEFAULT_UNITS, UNIT_OPTIONS, coordinates, type Units } from "./index";
import { MANAGED_REGIONS } from "./regionalPolicy";

/** Names that `airProvider` accepts. `none` asks for weather without air. */
export const AIR_PROVIDERS = ["none", "airkorea", "openweather", "visualcrossing"] as const;
export type AirProvider = (typeof AIR_PROVIDERS)[number];

export interface WeatherQuery {
  airUnit: string;
  /** Only the city pages name a provider. The WebApp leaves it out and gets the automatic chain. */
  airProvider?: AirProvider;
}

export interface WeatherRequest extends WeatherQuery {
  lat: number;
  lon: number;
}

/**
 * Ordered query of the weather requests. Values are always asked for in the
 * default physical units and converted for display afterwards.
 */
export function weatherQuery({ airUnit, airProvider }: WeatherQuery): string {
  if (!UNIT_OPTIONS.airUnit.includes(airUnit)) throw new Error("Invalid airUnit");
  if (airProvider !== undefined && !AIR_PROVIDERS.includes(airProvider)) throw new Error("Invalid airProvider");
  return new URLSearchParams({
    ...DEFAULT_UNITS,
    airUnit,
    airForecastSource: "kaq",
    ...(airProvider === undefined ? {} : { airProvider }),
  }).toString();
}

/** Path and query of the weather at a point. The order and encoding are part of the CDN cache key. */
export function weatherRequest({ lat, lon, ...query }: WeatherRequest): string {
  const point = coordinates(lat, lon);
  return `/weather/v000903/coord/${point.lat},${point.lon}?${weatherQuery(query)}`;
}

const INTERNATIONAL: Units = { ...DEFAULT_UNITS, airUnit: "airnow" };
const KMH: Units = { ...INTERNATIONAL, windSpeedUnit: "km/h" };
const UNITS = new Map<string, Units>([
  ...MANAGED_REGIONS.map((country) => [country, KMH] as const),
  ["KR", { ...INTERNATIONAL, airUnit: "airkorea" }],
  ["JP", INTERNATIONAL],
  ["US", {
    temperatureUnit: "F",
    windSpeedUnit: "mph",
    pressureUnit: "inHg",
    distanceUnit: "mi",
    precipitationUnit: "in",
    airUnit: "airnow",
  }],
  ["GB", { ...INTERNATIONAL, windSpeedUnit: "mph", distanceUnit: "mi" }],
]);

/** Display units a country starts with; an unknown or unmanaged country gets the international standard. */
export function regionalUnits(country: string | null): Units {
  return { ...(UNITS.get(country ?? "") ?? INTERNATIONAL) };
}
