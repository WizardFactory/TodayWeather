import { type CoordinateAirForecast, type CoordinatePollenForecast, type CoordinateWarnings, type Place, type Units, type Weather } from "@todayweather/core";
import { readSnapshot, weatherKey, writeSnapshot } from "./state";
import { directApi } from "./direct-api";
import { readTransportSettings } from "./transport-config";
import { language, LANGUAGES, t } from "./i18n";
const settings = readTransportSettings(import.meta.env);
export async function api<T>(
  path: string,
  signal?: AbortSignal,
  init?: RequestInit,
  requestLanguage = language(),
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
    return (await directApi(path, settings, controller.signal, init, requestLanguage)) as T;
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
export async function fetchCoordinateWarnings(place: Place, signal: AbortSignal): Promise<CoordinateWarnings | undefined> {
  const {lat, lon} = place.warningLocation ?? place;
  try {
    return await api<CoordinateWarnings | undefined>(`/weather/warnings?lat=${lat}&lon=${lon}`, signal);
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
  requestLanguage = language(),
): Promise<{
  weather: Weather;
  snapshot: boolean;
  /** Rate limited: do not ask again before this time (Retry-After). */
  retryAt?: number;
  notice?: string;
}> {
  const key = weatherKey(place, units, requestLanguage);
  try {
    if (typeof navigator !== "undefined" && navigator.onLine === false)
      throw new Error(t("error.offline"));
    const weather = await api<Weather>(
      `/weather?lat=${place.lat}&lon=${place.lon}&${unitQuery(units)}`,
      signal,
      undefined,
      requestLanguage,
    );
    if (place.country && place.country !== "KR") delete weather.rankedSummary;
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
      if (place.country && place.country !== "KR") delete cached.rankedSummary;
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
 * The snapshot for this language, else the newest of the same place and units
 * saved in another UI language (only server text differs), so switching
 * language offline keeps the stored weather.
 */
export async function readAnySnapshot(
  key: string,
  read: (key: string) => Promise<Weather | undefined> = readSnapshot,
): Promise<Weather | undefined> {
  const own = await read(key);
  if (own) return own;
  let parts: unknown[];
  try {
    parts = JSON.parse(key);
  } catch {
    return;
  }
  const at = parts.length - 2; // [..., language, normalization revision]
  // The newest snapshot of the same place and units in another language.
  let newest: Weather | undefined,
    newestAt = -Infinity;
  for (const other of LANGUAGES) {
    if (other === parts[at]) continue;
    const found = await read(
      JSON.stringify([...parts.slice(0, at), other, ...parts.slice(at + 1)]),
    );
    const time = found ? Date.parse(found.fetchedAt) : NaN;
    if (found && (!newest || time > newestAt)) {
      newest = found;
      newestAt = Number.isNaN(time) ? -Infinity : time;
    }
  }
  return newest && withoutLocalizedSummaries(newest);
}
/**
 * Weather of one language shown under another: localized summaries are dropped, the rest is server data in any
 * language (stored snapshots above, and the weather page while an answer in a new language loads, CODEX-3296-4).
 */
export function withoutLocalizedSummaries(weather: Weather): Weather {
  if (!weather.daySummary && !weather.rankedSummary) return weather;
  const { daySummary, rankedSummary, ...rest } = weather;
  return rest;
}
