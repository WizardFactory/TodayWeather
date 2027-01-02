import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { POLLUTANTS, selectForecast, type Place, type SelectionScope, type Units, type Weather } from "@todayweather/core";
import { fetchCoordinateAirForecast, fetchCoordinatePollenForecast, fetchCoordinateWarnings } from "./api";
import { forecastProducts } from "./forecast-products";
import { forecastMessages, presentationChange } from "./forecast-presentation";
import { language } from "./i18n";
import { requestLocale } from "./locale";
import { warningUnitQuery } from "./warning-preferences";
import {
  bulletinWarnings, cityTime, regionalForecast, regionalWarnings, selectionRequestForWeather, selectionTargets, warningEnd,
} from "./regional-weather";
import { regionalAirDeadline, stationAvailability } from "./air";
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
  weatherFailed: boolean,
  pendingWeather: boolean,
  languageReady: boolean,
  explicitAir: boolean,
  linkedAirAt: string | undefined,
) {
  const online = useSyncExternalStore(subscribeOnline, isOnline, () => true);
  const client = useQueryClient();
  const owner = forecastProducts(client);
  const [visit] = useState(() => Symbol());
  const [, tick] = useState(0);
  const requestLanguage = requestLocale();
  const uiLanguage = language();
  const unitsKey = warningUnitQuery(units);
  const target = place?.warningLocation ?? place;
  const queryCountry = weather?.location.country || place?.country || null;
  const key = JSON.stringify([place?.id, place?.lat, place?.lon, units, requestLanguage, uiLanguage]);
  const request = weather && selectionRequestForWeather(weather);
  const last = useRef<{ key: string; weather: Weather }>(undefined);
  const acceptedWeather = !languageReady ? undefined
    : request && !isSnapshot && !pendingWeather ? weather : last.current?.key === key ? last.current.weather : undefined;
  const country = acceptedWeather?.location.country || place?.country || null;
  const acceptedRequest = acceptedWeather && selectionRequestForWeather(acceptedWeather);
  const scope: SelectionScope = {
    placeId: place?.id ?? "",
    country,
    generation: acceptedRequest?.generation ?? "",
    language: requestLanguage,
    airUnit: acceptedRequest?.airUnit ?? units.airUnit,
    version: acceptedRequest?.version ?? "v000903",
    status: !online ? "offline" : !liveMode ? "cache" :
      weatherFailed ? "failed" : pendingWeather ? "live" : isSnapshot ? "cache" : "live",
  };
  const live = liveMode && online && !isSnapshot;
  const proof = scope.status === "live" || scope.status === "failed";
  const zone = useMemo(() => {
    if (!acceptedWeather || !acceptedWeather.timeZoneId && acceptedWeather.source !== "KMA") return undefined;
    const clock = cityTime(acceptedWeather);
    return clock.zone !== "UTC" || acceptedWeather.timeZoneId === "UTC" ? clock.zone : undefined;
  }, [acceptedWeather]);
  const point = weather?.location;
  const scopeKey = JSON.stringify([key, proof, forecastView, scope.status === "offline"]);
  useLayoutEffect(() => {
    if (!online || last.current?.key !== key) last.current = undefined;
    if (online && weather && request && !isSnapshot && !pendingWeather && languageReady) last.current = { key, weather };
    owner.synchronize(visit, scopeKey, scope,
      place ? selectionTargets(place, acceptedWeather, proof, forecastView, requestLanguage, unitsKey, uiLanguage) : [],
      Date.now(), zone);
    tick(n => n + 1);
  }, [owner, visit, scopeKey, scope.generation, scope.country, scope.status, scope.airUnit,
    point?.lat, point?.lon, weather?.fetchedAt, request?.generation, isSnapshot, pendingWeather, languageReady]);
  useLayoutEffect(() => () => owner.leave(visit), [owner, visit]);

  const warningKey = ["coordinate-warnings", target?.lat, target?.lon, requestLanguage, unitsKey];
  const airKey = ["coordinate-air", point?.lat, point?.lon, uiLanguage, weather?.fetchedAt];
  const pollenKey = ["coordinate-pollen", point?.lat, point?.lon, uiLanguage, weather?.fetchedAt];
  const complete = <T extends object>(product: "warnings" | "air" | "pollen", queryKey: unknown[],
    load: () => Promise<T | undefined>) => {
    const ticket = owner.dispatch(visit, product);
    return load().then(decoded => {
      if (ticket) owner.complete(visit, ticket, decoded, JSON.stringify(queryKey.map(value => value ?? null)), Date.now(), zone);
      return decoded ?? null;
    });
  };
  const warnings = useQuery({
    queryKey: warningKey,
    queryFn: ({ signal }) => complete("warnings", warningKey, () => fetchCoordinateWarnings(place!, signal, units)),
    enabled: live && forecastView && !!place && !!queryCountry && queryCountry !== "KR",
    staleTime: 60_000,
    retry: false,
  });
  const airEnabled = live && !!weather?.coordinateAirForecastAvailable;
  const air = useQuery({
    queryKey: airKey,
    queryFn: ({ signal }) => complete("air", airKey, () => fetchCoordinateAirForecast(weather!, signal)),
    enabled: airEnabled,
    staleTime: 3_600_000,
    retry: false,
  });
  const pollen = useQuery({
    queryKey: pollenKey,
    queryFn: ({ signal }) => complete("pollen", pollenKey, () => fetchCoordinatePollenForecast(weather!, signal)),
    enabled: live && forecastView && !!weather?.coordinatePollenForecastAvailable,
    staleTime: 86_400_000,
    retry: false,
  });

  const now = Date.now();
  const receipt = proof && forecastView ? owner.warning(visit, scope, now) : undefined;
  const cachedBulletin = forecastView && warnings.data?.location.country === country ? warnings.data : undefined;
  const domestic = acceptedWeather?.source === "KMA" && country === "KR";
  const acceptedWarnings = receipt
    ? bulletinWarnings(receipt, now, country!)
    : domestic && scope.status === "live" && forecastView
      ? regionalWarnings(acceptedWeather!, true, undefined, now) : [];
  const active = cachedBulletin && !receipt && country
    ? bulletinWarnings(cachedBulletin, now, country)
    : acceptedWarnings;
  const input = owner.input(visit, scope, now, acceptedWeather);
  // Normalization verifies the requested display units before exposing server-ranked text.
  const selection = selectForecast(scope, { ...input, ranked: acceptedWeather?.rankedSummary ? input.ranked : undefined }, now);
  const messages = forecastMessages(selection, acceptedWeather, acceptedWarnings, zone, now);
  const response = receipt ?? cachedBulletin;
  const deadlines = [
    ...(response?.sources ?? []).map(source => Date.parse(source.freshUntil ?? "")),
    ...(response?.warnings ?? []).flatMap(warning => [Date.parse(warning.effectiveAt), Date.parse(warning.onsetAt ?? (warning as { periodStartsAt?: string }).periodStartsAt ?? ""), warningEnd(warning)]),
    Date.parse(air.data?.retrievedAt ?? "") + 3_600_000,
    Date.parse(pollen.data?.retrievedAt ?? "") + 86_400_000,
    ...(air.data?.rows ?? []).map(row => Date.parse(row.at)),
  ];
  if (weather) {
    if (explicitAir && linkedAirAt) deadlines.push(regionalAirDeadline(linkedAirAt));
    if (explicitAir) {
      for (const station of weather.air)
        for (const code of POLLUTANTS)
          deadlines.push(stationAvailability(weather, station, code, now).deadline);
    }
    const clock = cityTime(weather);
    const date = clock.wallStamp(now).slice(0, 10);
    const tomorrow = new Date(Date.parse(date) + 86_400_000).toISOString().slice(0, 10);
    deadlines.push(clock.wallToInstant(tomorrow + " 00:00:00"));
    deadlines.push(now - now % 86_400_000 + 86_400_000);
    const localMinute = Number(clock.wallStamp(now).slice(14, 16));
    // Check the next real hour, including an offset jump or repeat.
    deadlines.push(now - now % 60_000 + (60 - localMinute) * 60_000);
  }
  const next = presentationChange(selection, now, ...deadlines);
  useEffect(() => {
    if (!place) return;
    const update = () => tick(n => n + 1);
    const timer = Number.isFinite(next) ? window.setTimeout(update, Math.max(0, next - Date.now())) : undefined;
    document.addEventListener("visibilitychange", update);
    window.addEventListener("focus", update);
    window.addEventListener("pageshow", update);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", update);
      window.removeEventListener("focus", update);
      window.removeEventListener("pageshow", update);
    };
  }, [place?.id, next]);
  return {
    active, selection, messages, warningZone: zone, cacheCompatibility: !online || scope.status === "cache",
    warningCached: !!cachedBulletin && !receipt,
    airLoading: airEnabled && air.fetchStatus === "fetching",
    forecast: weather
      ? regionalForecast(weather, now, active.length > 0, live && weather.coordinateAirForecastAvailable ? air.data ?? undefined : undefined,
        live && weather.coordinatePollenForecastAvailable ? pollen.data ?? undefined : undefined)
      : undefined,
  };
}
