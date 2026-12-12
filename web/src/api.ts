import { type CoordinateAirForecast, type CoordinatePollenForecast, type CoordinateWarnings, type Place, type Units, type Weather } from "@todayweather/core";
import { readLatestSnapshotVariant, readSnapshot, weatherKey, writeSnapshot } from "./state";
import { warningUnitQuery } from "./warning-preferences";
import { directApi } from "./direct-api";
import { readTransportSettings } from "./transport-config";
import { t } from "./i18n";
const settings = readTransportSettings(import.meta.env);
export async function api<T>(
  path: string,
  signal?: AbortSignal,
  init?: RequestInit,
): Promise<T> {
  const controller = new AbortController();
  const abort = () => controller.abort(signal?.reason);
  if (signal?.aborted) abort();
  signal?.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(
    () =>
      controller.abort(new DOMException(t("error.timeout"), "TimeoutError")),
    15000,
  );
  try {
    if (controller.signal.aborted) throw controller.signal.reason;
    return (await directApi(path, settings, controller.signal, init)) as T;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}
export const unitQuery = (units: Units) =>
  new URLSearchParams(units).toString();

/** Load only for live weather that advertised coordinate forecast availability. */
async function fetchCoordinateForecast<Forecast>(
  weather: Weather,
  signal: AbortSignal,
  product: "air-forecast" | "pollen-forecast",
  available?: true,
): Promise<Forecast | undefined> {
  if (weather.mode !== "live" || !available) return;
  const { lat, lon } = weather.location;
  try {
    return await api<Forecast | undefined>(`/weather/${product}?lat=${lat}&lon=${lon}`, signal);
  } catch (error) {
    if (signal.aborted) throw error;
    return undefined;
  }
}

export function fetchCoordinateAirForecast(weather: Weather, signal: AbortSignal) {
  return fetchCoordinateForecast<CoordinateAirForecast>(weather, signal, "air-forecast", weather.coordinateAirForecastAvailable);
}

export function fetchCoordinatePollenForecast(weather: Weather, signal: AbortSignal) {
  return fetchCoordinateForecast<CoordinatePollenForecast>(weather, signal, "pollen-forecast", weather.coordinatePollenForecastAvailable);
}
export async function fetchCoordinateWarnings(place: Place, signal: AbortSignal, units?: Units): Promise<CoordinateWarnings | undefined> {
  const {lat, lon} = place.warningLocation ?? place;
  try {
    const query = units ? "&" + warningUnitQuery(units) : "";
    return await api<CoordinateWarnings | undefined>(`/weather/warnings?lat=${lat}&lon=${lon}${query}`, signal);
  } catch (error) {
    if (signal.aborted) throw error;
    return undefined;
  }
}
export async function fetchWeather(
  place: Place,
  units: Units,
  signal: AbortSignal,
  persistSnapshot = true,
): Promise<{
  weather: Weather;
  snapshot: boolean;
  /** Rate limited: do not ask again before this time (Retry-After). */
  retryAt?: number;
  notice?: string;
}> {
  const key = weatherKey(place, units);
  try {
    if (typeof navigator !== "undefined" && navigator.onLine === false)
      throw new Error(t("error.offline"));
    const weather = await api<Weather>(
      `/weather?lat=${place.lat}&lon=${place.lon}&${unitQuery(units)}`,
      signal,
    );
    weather.location = {
      ...weather.location,
      ...place,
      name: place.name === "선택한 지역" ? weather.location.name : place.name,
      address: place.address || weather.location.address,
      country: place.country || weather.location.country,
    };
    if (persistSnapshot) await writeSnapshot(key, weather);
    return { weather, snapshot: false };
  } catch (error) {
    if (signal.aborted || !persistSnapshot) throw error;
    const cached = await readAnySnapshot(key);
    if (cached) {
      const wait = (error as { retryAfterMs?: number }).retryAfterMs;
      return wait
        ? {
            weather: cached,
            snapshot: true,
            retryAt: Date.now() + wait,
            notice: (error as Error).message,
          }
        : { weather: cached, snapshot: true };
    }
    throw error;
  }
}
export type Capabilities = {
  mode: "live" | "demo";
  notifications: { enabled: false; reason: string };
  billing: { enabled: boolean };
  search: { catalog: boolean; geocode: boolean };
};
/** Stored snapshot for immediate rendering; null when absent, expired or invalid. */
export async function readStoredWeather(key: string): Promise<Weather | null> {
  return (await readAnySnapshot(key)) ?? null;
}
/**
 * Prefer the current request locale. Other locale variants can still display
 * the forecast while offline or waiting for the server in the new locale.
 */
export async function readAnySnapshot(key: string): Promise<Weather | undefined> {
  const own = await readSnapshot(key);
  if (own) return own;
  const other = await readLatestSnapshotVariant(key);
  return other && withoutDaySummary(other);
}
/**
 * Weather of one language shown under another: the localized day summary is dropped, the rest is server data in any
 * language (stored snapshots above, and the weather page while an answer in a new language loads, CODEX-3296-4).
 */
export function withoutDaySummary(weather: Weather): Weather {
  if (!weather.daySummary) return weather;
  const { daySummary: ignored, ...rest } = weather;
  return rest;
}
