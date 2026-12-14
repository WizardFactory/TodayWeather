import { useEffect, useState, useSyncExternalStore } from "react";
import { useQuery } from "@tanstack/react-query";
import type { Place, Units, Weather } from "@todayweather/core";
import {
  fetchCoordinateAirForecast,
  fetchCoordinatePollenForecast,
  fetchCoordinateWarnings,
} from "./api";
import { language } from "./i18n";
import { requestLocale } from "./locale";
import { warningUnitQuery } from "./warning-preferences";
import {
  regionalForecast,
  regionalWarnings,
  warningEnd,
} from "./regional-weather";
import { readTransportSettings } from "./transport-config";

const liveMode = readTransportSettings(import.meta.env).mode === "live";
const isOnline = () => navigator.onLine;
function subscribeOnline(update: () => void) {
  window.addEventListener("online", update);
  window.addEventListener("offline", update);
  return () => {
    window.removeEventListener("online", update);
    window.removeEventListener("offline", update);
  };
}

export function useRegionalWeather(
  place: Place | undefined,
  weather: Weather | undefined,
  isSnapshot: boolean,
  forecastView: boolean,
  units: Units,
) {
  const online = useSyncExternalStore(subscribeOnline, isOnline, () => true);
  const live = liveMode && online && !isSnapshot;
  const target = place?.warningLocation ?? place;
  const country = weather?.location.country || place?.country;
  const warnings = useQuery({
    queryKey: ["coordinate-warnings", target?.lat, target?.lon, requestLocale(), warningUnitQuery(units)],
    queryFn: async ({ signal }) =>
      (await fetchCoordinateWarnings(place!, signal, units)) ?? null,
    enabled: live && forecastView && !!place && !!country && country !== "KR",
    staleTime: 60_000,
    retry: false,
  });
  const point = weather?.location;
  const air = useQuery({
    queryKey: [
      "coordinate-air",
      point?.lat,
      point?.lon,
      language(),
      weather?.fetchedAt,
    ],
    queryFn: async ({ signal }) =>
      (await fetchCoordinateAirForecast(weather!, signal)) ?? null,
    enabled: live && !!weather?.coordinateAirForecastAvailable,
    staleTime: 3_600_000,
    retry: false,
  });
  const pollen = useQuery({
    queryKey: [
      "coordinate-pollen",
      point?.lat,
      point?.lon,
      language(),
      weather?.fetchedAt,
    ],
    queryFn: async ({ signal }) =>
      (await fetchCoordinatePollenForecast(weather!, signal)) ?? null,
    enabled:
      live && forecastView && !!weather?.coordinatePollenForecastAvailable,
    staleTime: 24 * 3_600_000,
    retry: false,
  });
  const [, tick] = useState(0);
  const now = Date.now();
  const response = live ? (warnings.data ?? undefined) : undefined;
  const airData =
    live && weather?.coordinateAirForecastAvailable
      ? (air.data ?? undefined)
      : undefined;
  const pollenData =
    live && weather?.coordinatePollenForecastAvailable
      ? (pollen.data ?? undefined)
      : undefined;
  const deadlines = [
    ...(response?.sources ?? []).map((source) =>
      Date.parse(source.freshUntil ?? ""),
    ),
    ...(response?.warnings ?? []).flatMap((warning) => [
      Date.parse(warning.effectiveAt),
      warningEnd(warning),
    ]),
    Date.parse(airData?.retrievedAt ?? "") + 3_600_000,
    Date.parse(pollenData?.retrievedAt ?? "") + 24 * 3_600_000,
    ...(airData?.rows ?? []).map((row) => Date.parse(row.at)),
  ].filter((deadline) => deadline > now);
  const next = Math.min(now - (now % 60_000) + 60_000, ...deadlines);
  useEffect(() => {
    if (!weather) return;
    const update = () => tick((n) => n + 1);
    const timer = window.setTimeout(update, Math.max(0, next - Date.now()));
    document.addEventListener("visibilitychange", update);
    window.addEventListener("focus", update);
    window.addEventListener("pageshow", update);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", update);
      window.removeEventListener("focus", update);
      window.removeEventListener("pageshow", update);
    };
  }, [!!weather, next]);

  const active =
    weather && forecastView
      ? regionalWarnings(weather, live, response, now)
      : [];
  return {
    active,
    forecast: weather
      ? regionalForecast(weather, now, active.length > 0, airData, pollenData)
      : undefined,
    pendingAirPollen: live && (air.isLoading || pollen.isLoading),
  };
}
