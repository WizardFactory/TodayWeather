import { ReadingDialog, ThreeDayComparison, type Reading } from "./ForecastReading";
import { forecastHourLabels, forecastSlotLabel, kmaWarningName, type ForecastMessage } from "./forecast-presentation";
import { useState, useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { dateText, deviceRegion, hourText, requestLocale } from "./locale";
import {
  useParams,
  useSearchParams,
  useLocation,
  useNavigationType,
} from "react-router-dom";
import { AppLink, arrived, endAirEntry, ExternalLink, Redirect, takeRegionalArrival, useAirEntry, useGo } from "./navigation";
import {
  isCoordinateId,
  isKeySegment,
  placePath,
  placeSegment,
  type PlaceView,
} from "./addresses";
import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import {
  Bell,
  Share2,
  RefreshCw,
  MapPin,
  ArrowUpRight,
  Droplets,
  Wind,
  Gauge,
  Eye,
  Sun,
  Thermometer,
} from "lucide-react";
import {
  formatValue,
  officialWarningLinks,
  shellCapabilities,
  selectRankedSummary,
  PLACES,
  POLLUTANTS,
  type AirStation,
  type Pollutant,
  type Weather,
  type Point,
  type Place,
} from "@todayweather/core";
import { useApp } from "./context";
import { fetchWeather, readStoredWeather, withoutLocalizedSummaries } from "./api";
import { weatherKey, resolvePlace, sameWeatherExceptLanguage } from "./state";
import {
  catalogOnlyRoute,
  linkArrivalPlace,
  linkPollutant,
  shareLink,
} from "./deeplink";
import {
  WeatherIcon,
  Stamp,
  Loading,
  ErrorState,
  Empty,
  DataNotice,
  dayLabel,
  SectionHead,
  isOld,
  percent,
} from "./components";
import {
  airCredit,
  airWindow,
  forecastDescription,
  explicitAqiGrade,
  regionalAirDeadline,
  gradeClass,
  gradeLabel,
  observedAir,
  pollutantUnit,
  standardName,
  stationAvailability,
  usableAirValue,
} from "./air";
import {
  amount,
  precipitationAmount,
  forecastAmount,
  upcomingPrecipitation,
  weatherStaleTime,
  windText,
} from "./format";
import { coreText, detectLanguage, t, useLanguage } from "./i18n";
import { placeArea, placeName } from "./places";
import { HourlyChart, DailyChart } from "./Charts";
import { type RegionalReading, type RegionalVisit } from "./regional-navigation";
import { iconKind } from "./format";
import { AdSlot } from "./ads/AdSlot";
import {
  AirForecastTable, DetailDialog, ForecastTimedEvidence, PollenDetails, StationTrend, WarningDetails, warningTone,
} from "./RegionalForecast";
import { useRegionalWeather } from "./use-regional-weather";
import { kmaGrades, type RegionalForecast } from "./regional-weather";
const pollutantLabel = (code: Pollutant) => t(`pollutant.${code}`);
/** Rain text that labels observed, approximate and server-forecast amounts. */
function rainText(p: Point, unit: string): string {
  if (p.precipitation === null)
    return p.rainProbability === null
      ? t("rain.none")
      : t("rain.probability", { value: percent(p.rainProbability) });
  const value = precipitationAmount(p, unit);
  return t("rain.amount", { value, suffix: rainSuffix(p) });
}
function rainSuffix(p: Point): string {
  if (p.precipitation === null) return "";
  const hours = p.precipitationHours;
  if (p.precipitationBasis === "approx") return " · " + t("rain.suffix.approx");
  if (p.precipitationBasis === "partial")
    return " · " + t("rain.suffix.partial");
  if (p.precipitationBasis === "forecast")
    return (
      " · " +
      (hours === null
        ? t("rain.suffix.forecast")
        : t("rain.suffix.forecastHours", { hours }))
    );
  if (p.precipitationBasis === "observed")
    return (
      " · " +
      (hours === null
        ? t("rain.suffix.observed")
        : t("rain.suffix.observedHours", { hours }))
    );
  return hours === null ? "" : " · " + t("rain.suffix.hours", { hours });
}
/** KMA short/daily snow (s06) is the server's forecast; current sn1 is 1 hour. */
function snowSuffix(p: Point, source: Weather["source"]): string {
  if (p.snowfall === null) return "";
  const hours = p.snowfallHours;
  if (source === "KMA" && (p.snowfallBasis === "forecast" || hours !== 1))
    return (
      " · " +
      (hours === null
        ? t("rain.suffix.forecast")
        : t("rain.suffix.forecastHours", { hours }))
    );
  return hours === null ? "" : " · " + t("rain.suffix.hours", { hours });
}
function airValue(value: number | null, code: string) {
  const unit = pollutantUnit(code);
  const text = formatValue(
    value,
    code === "aqi" || code === "pm25" || code === "pm10" ? 0 : 3,
  );
  return value === null || !unit ? text : `${text} ${unit}`;
}
type ForecastReturn = {
  place: string;
  origin: string;
  tab: string;
  y: number;
  anchorY: number;
  width: number;
  trigger: string | null;
  charts: { offset: number; at?: string; anchorOffset?: number }[];
  reading?: Reading;
};
const airReturns = new WeakMap<QueryClient, ForecastReturn>();

export default function WeatherPage({
  view: fixedView,
  preview,
  savePreview,
}: {
  view?: string;
  preview?: Place;
  savePreview?: (activeMetric?: Pollutant) => void;
}) {
  const uiLanguage = useLanguage();
  // The full request locale: it is both the cache key and the Accept-Language of this render's request.
  const requestLanguage = requestLocale();
  const [search] = useSearchParams();
  const linkedPollutant = linkPollutant(search.get("pollutant"));
  const { locationId, view: paramView } = useParams(),
    view = fixedView ?? paramView ?? "hourly";
  const { state, setState, select, setViewedPlace, notify, contentInert, salt, addressSalt } =
    useApp();
  const go = useGo();
  const client = useQueryClient();
  const route = useLocation();
  const region = deviceRegion();
  const { hasAirTab } = shellCapabilities(region);
  const hiddenAir = view === "air" && !hasAirTab;
  const [detail, setDetail] = useState<{
    kind: "warning" | "air" | "pollen" | "reading"; trigger?: HTMLElement; routeKey: string;
  }>();
  const [reading, setReading] = useState<Reading>();
  const openReading = (next: Reading, trigger: HTMLElement) => {
    dismissAutomaticAir();
    setReading(next);
    setDetail({ kind: "reading", trigger, routeKey: route.key });
  };
  const [dismissedAir, setDismissedAir] = useState<string>();
  const navigationType = useNavigationType();
  const directAir = view === "air" && (hiddenAir || search.get("from") === "link" ||
    (preview && navigationType === "POP") || route.state?.regionalVisit?.kind === "air");
  const requestedAir = useAirEntry(directAir ? linkedPollutant : undefined);
  const [openedAir, setOpenedAir] = useState<{ route: string; weather: string }>();
  const [detailPollutant, setDetailPollutant] = useState<{ routeKey: string; code: Pollutant }>();
  const openDetail = (kind: "warning" | "air" | "pollen", trigger: HTMLElement) => {
    dismissAutomaticAir();
    setDetail({ kind, trigger, routeKey: route.key });
  };
  const [arrival] = useState(() => ({ key: route.key, visit: arrived().regionalVisit }));
  useEffect(() => { if (arrival.visit) takeRegionalArrival(); }, [arrival]);
  const regionalVisit: RegionalVisit | undefined = route.key === arrival.key && arrival.visit
    ? arrival.visit : navigationType === "POP" ? undefined : route.state?.regionalVisit;
  // An s_<key> address names a saved place; after a document load the router state is derived from it (AD-3).
  const linkPlaceKind =
    route.state?.linkPlaceKind ??
    (isKeySegment(locationId) ? ("saved" as const) : undefined);
  // A catalog deep link must never open an unrelated favorite with the same ID.
  const catalogOnly = catalogOnlyRoute(search, linkPlaceKind);
  const place =
    preview ??
    (catalogOnly
      ? linkArrivalPlace(state.places, locationId)
      : resolvePlace(state, locationId, salt));
  const savedPlace = !preview && place && state.places.some((saved) =>
    saved.id === place.id && saved.lat === place.lat && saved.lon === place.lon);
  const unsaved = !!preview || !savedPlace;
  // AD-3: the old p_… address of a saved coordinate place goes to its s_<key> address, keeping the view, pollutant
  // and from=link (a p_… ID names its own coordinates, so a link arrival there is the same place). The place is
  // in the stored preferences, so its derived key resolves after the load (AD-1).
  const segment =
    preview || !locationId || !isCoordinateId(locationId)
      ? locationId
      : placeSegment(state.places, addressSalt, locationId);
  const redirectTo =
    (hiddenAir || segment !== locationId) && segment &&
    ["hourly", "daily", "overview", "air"].includes(view)
      ? placePath(
          segment!,
          hiddenAir ? "hourly" : view as PlaceView,
          linkedPollutant,
          search.get("from") === "link",
        )
      : undefined;
  useEffect(() => {
    if (
      !preview &&
      !catalogOnly &&
      place &&
      savedPlace &&
      state.selectedId !== place.id
    )
      setState((s) => ({ ...s, selectedId: place.id }));
  }, [place?.id, catalogOnly, savedPlace]);
  const units = state.settings.units;
  const key = place ? weatherKey(place, units, requestLanguage) : "none";
  const languageReady = (state.settings.language ?? detectLanguage(navigator.languages ?? [])) === uiLanguage;
  const allowRanked = uiLanguage === "ko" && languageReady &&
    (!place?.country || place.country === "KR");
  // Render a valid stored snapshot immediately while the network request runs.
  const stored = useQuery({
    queryKey: ["stored-weather", key],
    queryFn: () => readStoredWeather(key),
    // A language change also keeps a shown snapshot while the new key is read (issue 3277, RQ-4, CODEX-3296-3).
    placeholderData: (previous, previousQuery) =>
      previous && previousQuery && sameWeatherExceptLanguage(previousQuery.queryKey[1], key)
        ? withoutLocalizedSummaries(previous)
        : undefined,
    enabled: !!place && !preview && !redirectTo,
    staleTime: Infinity,
  });
  const query = useQuery({
    queryKey: preview
      ? ["weather-preview", key, preview.name]
      : ["weather", key],
    queryFn: async ({ signal }) => {
      const onlineAtStart = navigator.onLine;
      const result = await fetchWeather(place!, units, signal, !preview, requestLanguage);
      return { ...result, failedOnline: result.snapshot && onlineAtStart };
    },
    // A language change (the key's language part) keeps the shown weather, and with it the page's ad, until the
    // answer in the new language arrives (issue 3277, RQ-4), without the old language's summaries, as for stored
    // weather of another language (CODEX-3296-4). Any other change of place or units shows the loading state.
    placeholderData: (previous, previousQuery) =>
      previous && previousQuery && sameWeatherExceptLanguage(previousQuery.queryKey[1], key)
        ? { ...previous, weather: withoutLocalizedSummaries(previous.weather) }
        : undefined,
    enabled: !!place && !redirectTo,
    // Preserve the observation's canonical SI companion across refreshes.
    structuralSharing: false,
    staleTime: (q) => weatherStaleTime(q.state.data, q.state.dataUpdatedAt),
    refetchOnWindowFocus: true,
    refetchInterval: state.settings.refreshMinutes
      ? state.settings.refreshMinutes * 60000
      : false,
    refetchIntervalInBackground: false,
  });
  const live = query.data;
  const showStored = !preview && !live && query.isPending && !!stored.data;
  const data = live?.weather ?? (showStored ? stored.data! : undefined);
  const viewedLat = place?.lat, viewedLon = place?.lon;
  const viewedCountry = data?.location.country || place?.country || "";
  useLayoutEffect(() => {
    const viewed = viewedLat === undefined || viewedLon === undefined ? undefined
      : { lat: viewedLat, lon: viewedLon, country: viewedCountry };
    setViewedPlace({ routeKey: route.key, place: viewed });
  }, [setViewedPlace, route.key, viewedLat, viewedLon, viewedCountry]);

  const failed = query.isError || (query.errorUpdatedAt > 0 && !query.isSuccess) ||
    (!query.isPlaceholderData && live?.failedOnline === true);
  const linkedReading = regionalVisit?.kind === "air" ? regionalVisit.reading : undefined;
  const { active, forecast, selection, messages, warningCached, warningZone, cacheCompatibility, airLoading } = useRegionalWeather(
    redirectTo ? undefined : place, data, showStored || live?.snapshot === true,
    view === "hourly" || view === "daily" || view === "overview", units,
    failed, query.isPending || query.isPlaceholderData, languageReady, requestedAir !== undefined,
    linkedReading?.at ?? undefined,
  );
  const displayedWarnings = active;
  const agency = officialWarningLinks(region, viewedCountry || null, displayedWarnings.length > 0).footer;
  const hasAirDetails = Boolean(data && (data.air.length || data.airSummary || forecast?.freshAir));
  const explicitAir = requestedAir !== undefined && dismissedAir !== route.key;
  const weatherLoading = query.fetchStatus === "fetching";
  const airPending = weatherLoading || airLoading;
  const hasSavedAnswer = data && requestedAir !== undefined &&
    stationAvailability(data, data.air[0], requestedAir, forecast?.now ?? Date.now()).available;
  const awaitingLiveWeather = weatherLoading && (showStored || live?.snapshot || query.isPlaceholderData);
  const automaticAir = !hasAirTab && data && explicitAir &&
    (!awaitingLiveWeather || hasSavedAnswer || (openedAir?.route === route.key && openedAir.weather === key));
  const open = detail?.routeKey === route.key ? detail : undefined;
  const modal = open?.kind ?? (automaticAir ? "air" : undefined);
  useLayoutEffect(() => {
    if (automaticAir && modal === "air") setOpenedAir({ route: route.key, weather: key });
  }, [automaticAir, modal, route.key, key]);
  function dismissAutomaticAir() {
    if (!explicitAir) return;
    endAirEntry(route.key);
    setDismissedAir(route.key);
  }
  const closeDetail = () => {
    setDetail(undefined);
    dismissAutomaticAir();
  };
  const placeIdentity = place ? JSON.stringify([place.id, place.lat, place.lon]) : "";
  const returnOrigin = useRef<string>(undefined);
  useLayoutEffect(() => {
    const token = airReturns.get(client);
    if (!token) return;
    if (token.place !== placeIdentity) {
      airReturns.delete(client);
      return;
    }
    if (view === "air") return;
    if (token.origin !== route.pathname + route.search || token.tab !== view) {
      airReturns.delete(client);
      return;
    }
    if (!data || contentInert) return;
    returnOrigin.current = route.key;
    setReading(token.reading);
    const frame = requestAnimationFrame(() => {
      const charts = document.querySelectorAll<HTMLElement>(".chart-scroll");
      token.charts.forEach(({ offset, at, anchorOffset }, index) => {
        const chart = charts[index];
        if (!chart) return;
        const anchor = [...chart.querySelectorAll<HTMLElement>("[data-forecast-at]")]
          .find(column => column.dataset.forecastAt === at);
        chart.scrollLeft = anchor && anchorOffset !== undefined ? anchor.offsetLeft - anchorOffset : offset;
      });
      const control = [...document.querySelectorAll<HTMLElement>("[data-air-return]")]
        .find(element => element.dataset.airReturn === token.trigger);
      const y = control && window.innerWidth !== token.width
        ? window.scrollY + control.getBoundingClientRect().top - token.anchorY : token.y;
      window.scrollTo({ top: y, behavior: "instant" });
      (control ?? document.querySelector<HTMLElement>(`[data-weather-section="${view}"] .chart-scroll`))
        ?.focus({ preventScroll: true });
      airReturns.delete(client);
    });
    return () => cancelAnimationFrame(frame);
  }, [client, placeIdentity, route.key, view, !!data, contentInert]);

  useEffect(() => {
    if (open?.kind === "warning" && viewedCountry !== "KR" && !displayedWarnings.length) setDetail(undefined);
  }, [open, displayedWarnings.length, viewedCountry]);
  // Stored and live data can differ between an empty section and a chart.
  const hasChartRows = Boolean(
    view === "daily" ? data?.daily.length : data?.hourly.length,
  );
  const pendingContentFocus = useRef(false);
  const pendingErrorFocus = useRef(false);
  const recoverMainFocus = useRef(false);
  const pendingPreviewPopFocus = useRef(false);
  const prevPreviewView = useRef(view);
  useEffect(() => {
    pendingContentFocus.current = view === "daily";
  }, [
    route.key,
    view,
    !!data,
    data?.location.id,
    hasChartRows,
    query.isPending,
  ]);
  useEffect(() => {
    if (contentInert || !pendingContentFocus.current || returnOrigin.current === route.key) return;
    // The shell's non-inert commit, not frame timing, owns menu-close readiness.
    const frame = requestAnimationFrame(() => {
      pendingContentFocus.current = false;
      const section = document.querySelector<HTMLElement>(
        `[data-weather-section="${view}"]`,
      );
      // Loading and terminal failures have no chart section. Keep the route's
      // content focus there until data supplies the selected chart or empty state.
      if (!section) {
        const main = document.getElementById("main-content");
        main?.focus({ preventScroll: true });
        main?.scrollIntoView({ block: "start", behavior: "instant" });
        return;
      }
      const target =
        section.querySelector<HTMLElement>('.chart-scroll[role="group"]') ??
        section;
      target.focus({ preventScroll: true });
      if (regionalVisit?.kind === "forecast" || !preview || navigationType === "PUSH")
        section.scrollIntoView({ block: "start", behavior: "instant" });
    });
    return () => cancelAnimationFrame(frame);
  }, [
    route.key,
    contentInert,
    view,
    !!data,
    data?.location.id,
    hasChartRows,
    query.isPending,
  ]);
  useEffect(() => {
    if (view === "daily") {
      pendingErrorFocus.current = false;
      recoverMainFocus.current = false;
      return;
    }
    if (query.isError && !data) {
      pendingErrorFocus.current = true;
      recoverMainFocus.current = true;
    }
  }, [route.key, view, query.isError, !!data, place?.id]);
  useEffect(() => {
    if (contentInert || view === "daily") return;
    if (query.isError && !data && pendingErrorFocus.current) {
      pendingErrorFocus.current = false;
      const main = document.getElementById("main-content");
      if (main && !main.contains(document.activeElement))
        main.focus({ preventScroll: true });
      return;
    }
    if (data && recoverMainFocus.current) {
      recoverMainFocus.current = false;
      pendingErrorFocus.current = false;
      // Error -> Retry on non-daily views (hourly/overview/air) unmounts
      // ErrorState; restore focus to #main-content without scrolling away from top.
      document.getElementById("main-content")?.focus({ preventScroll: true });
    }
  }, [view, query.isError, !!data, contentInert]);
  useEffect(() => {
    const previous = prevPreviewView.current;
    prevPreviewView.current = view;
    if (!preview || previous === view || view === "daily") return;
    // Coordinate preview changes ?view= on the same /loc pathname, so App's
    // pathname effect does not run when returning from daily to hourly/air.
    window.scrollTo(0, 0);
    if (navigationType === "POP") pendingPreviewPopFocus.current = true;
  }, [preview, view, route.key, navigationType]);
  useEffect(() => {
    if (!contentInert && pendingPreviewPopFocus.current) {
      pendingPreviewPopFocus.current = false;
      document.getElementById("main-content")?.focus({ preventScroll: true });
    }
  }, [contentInert, view, route.key]);
  if (redirectTo) return <Redirect to={redirectTo}
    state={{ linkPlaceKind, airDetail: requestedAir, regionalVisit }} />;
  if (!place)
    return (
      <Empty title={t(catalogOnly ? "public.notFound" : "weather.selectFirst")}>
        <AppLink to="/locations">{t("weather.manageLocations")}</AppLink>
      </Empty>
    );
  const placeAddress = catalogOnly && !isCoordinateId(place.id)
    ? place.id
    : placeSegment(state.places, addressSalt, place.id);
  const headerPlace = preview && data ? data.location : place;
  const locationLabel = [
    headerPlace.country === "KR" ? t("country.KR") : headerPlace.country,
    placeArea(headerPlace),
  ]
    .filter(Boolean)
    .join(" · ");
  function viewPath(tab: string) {
    const params = preview
      ? new URLSearchParams(search)
      : new URLSearchParams();
    if (search.get("from") === "link") params.set("from", "link");
    if (tab === "air" && view === "air" && linkedPollutant !== "aqi")
      params.set("pollutant", linkedPollutant);
    else params.delete("pollutant");
    if (preview) {
      params.set("view", tab);
      return "/loc?" + params;
    }
    const segment = encodeURIComponent(placeAddress);
    const path =
      tab === "air" ? `/air/${segment}` : `/weather/${segment}/${tab}`;
    return params.size ? path + "?" + params : path;
  }
  async function share() {
    try {
      const url = shareLink(place!, view, linkedPollutant);
      if (navigator.share)
        await navigator.share({
          title: t("weather.share.title", { name: placeName(place!) }),
          url,
        });
      else {
        await navigator.clipboard.writeText(url);
        notify(t("weather.share.copied"));
      }
    } catch (error) {
      if (error instanceof Error && error.name !== "AbortError")
        notify(t("weather.share.copyManually"));
    }
  }
  const captureAir = (trigger: HTMLElement) => {
    if (view !== "hourly" && view !== "daily") return;
    airReturns.set(client, {
      place: placeIdentity, tab: view, origin: route.pathname + route.search,
      y: window.scrollY, anchorY: trigger.getBoundingClientRect().top, width: window.innerWidth,
      trigger: trigger.dataset.airReturn ?? null, reading,
      charts: [...document.querySelectorAll<HTMLElement>(".chart-scroll")].map(chart => {
        const anchor = [...chart.querySelectorAll<HTMLElement>("[data-forecast-at]")]
          .find(column => column.offsetLeft + column.offsetWidth > chart.scrollLeft);
        return { offset: chart.scrollLeft, at: anchor?.dataset.forecastAt,
          anchorOffset: anchor ? anchor.offsetLeft - chart.scrollLeft : undefined };
      }),
    });
  };
  const openAir = hasAirTab
    ? (trigger: HTMLElement) => { captureAir(trigger); go(viewPath("air"), { state: { linkPlaceKind } }); }
    : hasAirDetails ? (trigger: HTMLElement) => openDetail("air", trigger) : undefined;
  const renderMessages = (entries: ForecastMessage[]) => (
    <div className="hero-ranked-rows">
      {entries.map(({ id, text, action, ranked, severity }) => (
        <p key={id} data-forecast-message={id}>
          {action === "warnings" ? ranked ? (
            <AppLink to="/warnings" state={{ warningArea: PLACES.find(candidate => candidate.id === place.id)?.name ?? place.name }}>{text}</AppLink>
          ) : <button className="regional-warning" data-severity-tone={warningTone(severity)} type="button" onClick={event => openDetail("warning", event.currentTarget)}>{text}</button>
            : action === "air" && hasAirTab ? (
              <AppLink to={viewPath("air")} state={{ linkPlaceKind }} data-air-return={id}
                onClick={event => captureAir(event.currentTarget)}>{text}</AppLink>
            ) : action === "air" ? (
              <button type="button" onClick={event => openDetail("air", event.currentTarget)}>{text}</button>
            ) : text}
        </p>
      ))}
    </div>
  );
  const warningAction = view !== "air" && (displayedWarnings.length > 0 || viewedCountry === "KR")
    ? <button className="button" type="button" onClick={event => openDetail("warning", event.currentTarget)}>
      {displayedWarnings[0]?.issuerId === "kma" && !messages.some(message => message.action === "warnings")
        ? kmaWarningName(displayedWarnings[0]) : t("forecast.warnings")}
    </button>
    : undefined;
  // The reading of the region that was opened from the nation page: on the air page, or in the forecast's air detail.
  const regionalReading = linkedReading && (
      <p className="notice" role="note">
        {linkedReading.region} · {pollutantLabel(linkedReading.metric)} · {
          linkedReading.scope === "province-average" ? t("nation.provinceAverage") :
            linkedReading.scope === "representative-point" ?
              t("nation.representative", { name: linkedReading.city ?? placeName(place) }) :
              t("nation.currentReading")
        } · {airValue(linkedReading.value, linkedReading.metric)}
        {linkedReading.at && <> · <Stamp at={linkedReading.at} zone="KST"
          timeZone={/(?:Z|[+-]\d{2}:?\d{2})$/i.test(linkedReading.at) ? "Asia/Seoul" : undefined} /></>}
      </p>
  );
  return (
    <>
      <div className={`weather-page-head${unsaved ? " weather-page-head-preview" : ""}`}>
        <div>
          <div className="eyebrow">
            <MapPin size={13} /> {locationLabel}
          </div>
          <h1>
            {(() => {
              const title = placeName({
                ...place,
                name: data?.location.name || place.name,
              });
              // Server place names can be long: ellipsis, full name on hover.
              return (
                <span className="place-title" title={title}>
                  {title}
                </span>
              );
            })()}
          </h1>
        </div>
        <div className="button-row">
          <button
            className="icon-button"
            aria-label={t("weather.refresh")}
            disabled={query.isFetching}
            onClick={() => void query.refetch()}
          >
            <RefreshCw size={18} className={query.isFetching ? "spin" : ""} />
          </button>
          <button
            className="icon-button"
            aria-label={t("weather.share")}
            onClick={share}
          >
            <Share2 size={18} />
          </button>
          {unsaved ? (
            <button
              className="button primary"
              type="button"
              onClick={() => {
                const activeMetric = explicitAir ? detailPollutant?.routeKey === route.key
                  ? detailPollutant.code : requestedAir : undefined;
                if (savePreview) savePreview(activeMetric);
                else select(place, (segment) =>
                  placePath(segment, view as PlaceView, linkedPollutant, search.get("from") === "link"), activeMetric);
              }}
            >
              {t("link.addFavorite")}
            </button>
          ) : (
            <AppLink
              className="icon-button"
              aria-label={t("weather.notifications")}
              to={"/notifications/" + encodeURIComponent(placeAddress)}
            >
              <Bell size={18} />
            </AppLink>
          )}
        </div>
      </div>
      <nav className="view-tabs" aria-label={t("weather.tabs")}>
        {(["hourly", "daily", "air", "overview"] as const)
          .filter((id) => (hasAirTab || id !== "air") && (!preview || id !== "overview"))
          .map((id) => (
            <button
              key={id}
              className={view === id ? "active" : ""}
              aria-pressed={view === id}
              onClick={() =>
                go(view === "air" && airReturns.get(client)?.tab === id
                  ? airReturns.get(client)!.origin : viewPath(id), {
                  state: { linkPlaceKind, keepFocus: true },
                })
              }
            >
              {t(`weather.tab.${id}`)}
            </button>
          ))}
      </nav>
      {!data && query.isPending ? (
        <>{messages.length > 0 ? renderMessages(messages) : warningAction}<Loading /></>
      ) : query.isError && !data ? (
        <>{messages.length > 0 ? renderMessages(messages) : warningAction}<ErrorState error={query.error} retry={() => void query.refetch()} /></>
      ) : data ? (
        <>
          <DataNotice
            weather={data}
            snapshot={live?.snapshot ?? false}
            notice={live?.notice}
            refreshing={showStored}
            refreshFailed={query.isError && !!live}
          />
          {view === "air" ? (
            <>
            {regionalReading}
            <AirDetails
              key={data.location.id}
              weather={data}
              code={explicitAir ? requestedAir : linkedPollutant}
              explicit={explicitAir}
              pending={airPending}
              linkedReading={linkedReading}
              now={forecast?.now}
              coordinate={forecast?.freshAir}
              forecastZone={forecast?.time.zone}
              trend={forecast?.stationTrend}
              setCode={(code) => {
                const params = new URLSearchParams(search);
                if (code === "aqi") params.delete("pollutant");
                else params.set("pollutant", code);
                go(route.pathname + (params.size ? "?" + params : ""), {
                  replace: true,
                  state: { linkPlaceKind, keepFocus: true, regionalVisit, airDetail: explicitAir ? code : undefined },
                });
              }}
            />
            </>
          ) : forecast && (
            <>
              <WeatherDetails
                weather={data}
                view={view}
                onAir={openAir}
                forecast={forecast} warnings={active}
                renderMessages={renderMessages}
                messages={messages}
                compatibility={selection.owner === "compatibility" && !failed && !showStored}
                warningZone={warningZone}
                openReading={openReading}
                warningAction={warningAction}
                onPollen={(trigger) => openDetail("pollen", trigger)}
                allowRanked={allowRanked && cacheCompatibility}
                selectedReading={reading}
                focusDate={regionalVisit?.kind === "forecast" ? regionalVisit.date : undefined}
                visitKey={route.key}
              />
              {modal === "reading" && reading && (
                <ReadingDialog reading={reading} weather={data} forecast={forecast} trigger={open?.trigger}
                  warnings={active} warningZone={warningZone} continuationIds={selection.vigilance?.continuationIds}
                  select={setReading} close={closeDetail} />
              )}
              {modal === "air" && (
                <DetailDialog title={t("regional.airDetails")} trigger={open?.trigger} fallbackFocus={automaticAir} onDismiss={closeDetail}>
                  {regionalReading}
                  <AirDetails
                    key={data.location.id} weather={data}
                    code={detailPollutant?.routeKey === route.key ? detailPollutant.code : linkPollutant(requestedAir)}
                    setCode={(code) => setDetailPollutant({ routeKey: route.key, code })}
                    explicit={explicitAir}
                    pending={airPending}
                    linkedReading={linkedReading}
                    now={forecast.now}
                    coordinate={forecast.freshAir} forecastZone={forecast.time.zone} trend={forecast.stationTrend} inline
                  />
                </DetailDialog>
              )}
              {modal === "pollen" && (forecast.coordinatePollen || forecast.kmaGrades.length > 0) && (
                <DetailDialog title={t("regional.pollen")} trigger={open?.trigger} onDismiss={closeDetail}>
                  <PollenDetails pollen={forecast.coordinatePollen ? [forecast.coordinatePollen] : []}
                    kma={forecast.kmaPollen} />
                </DetailDialog>
              )}
            </>
          )}
          <footer className="data-footer">
            {view !== "air" && agency && (
              <ExternalLink className="text-link official-warning-link" url={agency}>
                {t("regional.officialWarnings")} <ArrowUpRight size={14} />
              </ExternalLink>
            )}
            <span>
              {t("weather.footer", {
                source: t(
                  data.source === "KMA"
                    ? "weather.source.kma"
                    : "weather.source.vc",
                ),
                unit: data.units.temperatureUnit,
              })}
            </span>
            {data.source === "VC" && (
              <a
                className="text-link powered-by"
                href="https://www.visualcrossing.com/"
                target="_blank"
                rel="noreferrer"
              >
                Weather Data Provided by Visual Crossing
              </a>
            )}
            <Stamp
              at={data.observedAt}
              zone={data.source === "KMA" ? "KST" : "local"}
            />
          </footer>
        </>
      ) : null}
      {modal === "warning" && (
        <DetailDialog title={t("regional.warning")} trigger={open?.trigger} onDismiss={closeDetail}>
          {warningCached && <p className="muted-text">{t("forecast.cachedWarning")}</p>}
          {displayedWarnings.length > 0
            ? <WarningDetails warnings={displayedWarnings} zone={warningZone} continuationIds={selection.vigilance?.continuationIds} />
            : <p role="status">{t("common.noInfo")}</p>}
          {viewedCountry === "KR" && <AppLink to="/warnings" state={{ warningArea: place.name }}>{t("forecast.warnings")}</AppLink>}
        </DetailDialog>
      )}
    </>
  );
}
const DAY_MS = 86_400_000;

function useForecastSummary(w: Weather, allowRanked: boolean) {
  const domestic = w.source === "KMA" && w.location.country === "KR";
  const ranked = domestic && allowRanked && w.mode === "live" ? w.rankedSummary : undefined;
  const dated = domestic ? w.daySummary : undefined;
  const start = dated ? Date.parse(dated.date + "T00:00:00+09:00") : NaN;
  const end = start + DAY_MS;
  const [, refresh] = useState(0);
  useEffect(() => {
    if (!ranked && !Number.isFinite(start)) return;
    let timer: number | undefined;
    const update = () => {
      window.clearTimeout(timer);
      const now = Date.now();
      const { changesAt } = selectRankedSummary(ranked, now);
      const datedChange = now < start ? start : now < end ? end : Infinity;
      const remaining = Math.min(changesAt ?? Infinity, datedChange) - now;
      if (remaining > 0 && remaining <= DAY_MS)
        timer = window.setTimeout(update, remaining);
      refresh((value) => value + 1);
    };
    update();
    document.addEventListener("visibilitychange", update);
    window.addEventListener("pageshow", update);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", update);
      window.removeEventListener("pageshow", update);
    };
  }, [ranked, start, end]);
  const now = Date.now();
  return {
    rows: selectRankedSummary(ranked, now).rows,
    legacyText: now >= start && now < end ? dated?.text : undefined,
  };
}

function WeatherDetails({
  weather: w,
  view,
  onAir, forecast, warnings, onPollen, renderMessages, messages, compatibility, warningZone, openReading, warningAction,
  allowRanked,
  selectedReading,
  focusDate,
  visitKey,
}: {
  weather: Weather;
  view: string;
  onAir?: (trigger: HTMLElement) => void;
  forecast: RegionalForecast;
  warnings: Parameters<typeof WarningDetails>[0]["warnings"];
  onPollen: (trigger: HTMLElement) => void;
  renderMessages: (messages: ForecastMessage[]) => ReactNode;
  messages: ForecastMessage[];
  compatibility: boolean;
  warningZone?: string;
  openReading: (reading: Reading, trigger: HTMLElement) => void;
  warningAction?: ReactNode;
  allowRanked: boolean;
  selectedReading?: Reading;
  focusDate?: string;
  visitKey: string;
}) {
  const zone = w.source === "KMA" ? ("KST" as const) : ("local" as const);
  const summary = useForecastSummary(w, allowRanked);
  const now = w.current,
    unit = w.units.precipitationUnit,
    standard = w.units.airUnit;
  const today = w.daily.find(point => point.at.slice(0, 10) === now.at.slice(0, 10));
  const precipRows = upcomingPrecipitation(w, view);
  const snowLabel = t(
    w.source === "KMA" ? "metric.snowDepth" : "metric.snowfall",
  );
  const air = w.air[0];
  const aqiForecast = air
    ? air.pollutants.aqi.hourly
        .filter(
          (h) =>
            h.forecast &&
            (!air.observedAt ||
              h.at.replace("T", " ") > air.observedAt.replace("T", " ")),
        )
        .slice(0, 4)
    : [];
  const airMeasure = air && (air.pollutants.aqi.value === null
    ? air.pollutants.aqi.label || gradeLabel(standard, air.pollutants.aqi.grade)
    : `${t("pollutant.aqi")} ${formatValue(air.pollutants.aqi.value)}`);
  const airContext = air && [standardName(standard), coreText(air.name),
    air.observedAt && forecastSlotLabel(air.observedAt)].filter(Boolean).join(" · ");
  const airCredits = airCredit(w.source, air);
  const compactAir = air ? [airMeasure, airContext, ...airCredits].filter(Boolean).join(" · ")
    : forecast.freshAir ? `${t("air.legend.forecast")} · ${forecast.freshAir.attribution}`
      : `${t("air.provider.title")} · ${w.airSummary} · ${t("air.provider.note")}`;
  const wind = [
    windText(now.windDirection),
    `${formatValue(now.wind, 1)} ${w.units.windSpeedUnit}`,
  ]
    .filter(Boolean)
    .join(" ");
  const details: [typeof Gauge, string, string][] = [
    [
      Gauge,
      t("detail.pressure"),
      `${formatValue(now.pressure, 1)} ${w.units.pressureUnit}`,
    ],
    [
      Eye,
      t("detail.visibility"),
      `${formatValue(now.visibility, 1)} ${w.units.distanceUnit}`,
    ],
    [
      Sun,
      t("detail.sunrise"),
      today?.sunrise || now.sunrise || t("common.noInfo"),
    ],
    [
      MoonIcon,
      t("detail.sunset"),
      today?.sunset || now.sunset || t("common.noInfo"),
    ],
  ];
  const uv = today?.uv || now.uv;
  if (uv) details.push([Sun, t("detail.uv"), uv]);
  const pollen = forecast.kmaPollen ?? today ?? now;
  const pollenText = (grade: number) =>
    [
      t("pollen.low"),
      t("pollen.moderate"),
      t("pollen.high"),
      t("pollen.veryHigh"),
    ][grade];
  if (pollen.pollenOak !== undefined)
    details.push([Sun, t("detail.pollenOak"), pollenText(pollen.pollenOak)]);
  if (pollen.pollenPine !== undefined)
    details.push([Sun, t("detail.pollenPine"), pollenText(pollen.pollenPine)]);
  if (pollen.pollenWeeds !== undefined)
    details.push([
      Sun,
      t("detail.pollenWeeds"),
      pollenText(pollen.pollenWeeds),
    ]);
  if (now.discomfort)
    details.push([Thermometer, t("detail.discomfort"), now.discomfort]);
  const hours = [...new Set([...forecast.pointsByInstant.keys(), ...forecast.hourly.map(hour => hour.atMs)])].sort((a, b) => a - b);
  const hourLabels = forecastHourLabels(hours, forecast.time);
  return (
    <>
      <div className="overview-grid">
        <section
          className="hero-card"
          data-weather-section="hero"
          data-sky={skyKind(now.icon, now.at)}
        >
          <div className="hero-top">
            <span className="pill">{t("weather.now")}</span>
            <span>
              {dayLabel(now.at, now.at)} · {hourText(now.at)}
            </span>
          </div>
          <div className="hero-weather">
            <div>
              <div className="temperature">
                {formatValue(now.temperature)}
                <span>°{w.units.temperatureUnit}</span>
              </div>
              <h2>{(w.source !== "KMA" && now.icon ? t(`condition.${iconKind(now.icon)}`) : now.description)
                || t("weather.nowFallback")}</h2>
            </div>
            <WeatherIcon icon={now.icon} size={110} />
          </div>
          {messages.length > 0 ? renderMessages(messages)
            : compatibility && summary.rows.length > 0
              ? renderMessages(summary.rows.map(({ text, meta }) => ({
                id: meta.id, text, ranked: true, action: meta.kind === "air" ? "air" : meta.kind === "warning" ? "warnings" : null,
              })))
              : compatibility && summary.legacyText
                ? <p className="hero-ranked-summary">{summary.legacyText}</p> : null}
        </section>
      </div>
      <section
        className="panel chart-panel"
        data-weather-section="hourly"
        tabIndex={-1}
      >
        <SectionHead
          title={t("weather.hourly.title")}
          aside={
            <div className="chart-legend">
              <span>
                <i />
                {t("weather.legend.forecast")}
              </span>
              {(w.yesterday ||
                w.hourly.some(
                  (p) => p.at.slice(0, 10) < w.current.at.slice(0, 10),
                )) && (
                <span>
                  <i className="muted" />
                  {t("weather.legend.yesterday")}
                </span>
              )}
            </div>
          }
        />
        {view === "hourly" ? (
          <>
            <HourlyChart weather={w} focusDate={focusDate} visitKey={visitKey}
              gusts={forecast.hourly.flatMap(point => point.windGustMps === undefined ? [] : [{ at: forecast.time.wallStamp(point.atMs).slice(0, 16), instant: point.atMs, speed: point.windGustMps }])}
              onPick={(at, trigger, instant) => {
                const atMs = instant ?? forecast.time.forecastInstant(at);
                if (Number.isFinite(atMs)) openReading({ kind: "hour", at: atMs }, trigger);
              }} />
            <details className="forecast-slot-list">
              <summary>{t("forecast.chooseTime")}</summary>
              <ul>{hours.map(atMs => <li key={atMs}>
                <button className="forecast-choice" type="button" onClick={event => openReading({ kind: "hour", at: atMs }, event.currentTarget)}>
                  {hourLabels.get(atMs)}
                </button>
              </li>)}</ul>
            </details>
          </>
        ) : (
          <HourlyChart weather={w} focusDate={view === "daily" ? undefined : focusDate} visitKey={visitKey} />
        )}
        {w.forecastPublishedAt && (
          <p className="muted-text">
            <Stamp
              at={w.forecastPublishedAt}
              label={t("weather.forecastPublished")}
              zone="KST"
            />
            {isOld(w.forecastPublishedAt, 24) && (
              <span className="warning-text">
                {" "}
                · {t("weather.forecastStale")}
              </span>
            )}
          </p>
        )}
      </section>
      {(air || forecast.freshAir || w.airSummary) && (
        <section className="panel forecast-air-compact" aria-label={t("weather.air.title")} data-weather-air="hourly">
          <SectionHead title={t("weather.air.title")} aside={
            onAir && <button className="button" type="button" data-air-return="hourly-air"
              onClick={event => onAir(event.currentTarget)}>{t("regional.airDetails")}</button>
          } />
          <p>{compactAir}</p>
        </section>
      )}
      <DailyChart weather={w} regional={{ forecast, warnings, warningZone }} selectedDate={selectedReading?.kind === "day" ? selectedReading.date : undefined}
        focusDate={view === "daily" ? focusDate : undefined} visitKey={visitKey}
        onPick={(at, trigger) => openReading({ kind: "day", date: at.slice(0, 10) }, trigger)} />
      <ThreeDayComparison weather={w} forecast={forecast} selectedDate={selectedReading?.kind === "day" ? selectedReading.date : undefined} open={openReading} />
      {(air || forecast.freshAir || w.airSummary) && (
        <section className="panel air-summary forecast-air-compact" aria-label={t("weather.air.title")}
          data-weather-section="air" data-weather-air="daily">
          <SectionHead title={t("weather.air.title")} aside={!air && onAir && (
            <button type="button" className="button" data-air-return="daily-air" onClick={event => onAir(event.currentTarget)}>
              {t("regional.airDetails")}
            </button>
          )} />
          {air ? <AirOrb className={`air-orb ${gradeClass(standard, air.pollutants.aqi.grade)}`} onAir={onAir}>
            <strong>{airMeasure}</strong>
            {air.pollutants.aqi.value !== null && <span>{air.pollutants.aqi.label || gradeLabel(standard, air.pollutants.aqi.grade)}</span>}
          </AirOrb> : null}
          {air ? <p>{airContext}</p> : !forecast.freshAir && w.airSummary ? <ProviderAirSummary weather={w} /> : <p>{compactAir}</p>}
          {airCredits.length > 0 && (air || w.airSummary) && (
            <div className="source-credit">{airCredits.map(credit => <p key={credit}>{credit}</p>)}</div>
          )}
          {aqiForecast.length > 0 && (
            <div className="air-forecast" aria-label={t("weather.air.aqiForecast")}>
              {aqiForecast.map(h => <span key={h.at}>
                <small>{hourText(h.at)}</small>
                <b className={"grade " + gradeClass(standard, h.grade)}>{gradeLabel(standard, h.grade)}</b>
              </span>)}
            </div>
          )}
        </section>
      )}
      <AdSlot placement="weather" ready />
      <div className="metrics-grid">
        {[
          [Droplets, t("metric.humidity"), `${formatValue(now.humidity)}%`, ""],
          [Wind, t("metric.wind"), wind, ""],
          [
            Thermometer,
            t("metric.feelsLike"),
            `${formatValue(now.feelsLike)}°`,
            "",
          ],
          [
            CloudRainIcon,
            t("metric.precipitation"),
            precipitationAmount(now, unit),
            rainSuffix(now),
          ],
          ...(now.snowfall !== null && now.snowfall > 0
            ? [
                [
                  CloudRainIcon,
                  snowLabel,
                  forecastAmount(now.snowfall, unit, now.snowfallApprox),
                  snowSuffix(now, w.source),
                ],
              ]
            : []),
        ].map(([Icon, label, value, suffix]) => {
          const I = Icon as typeof Droplets;
          return (
            <div className="metric panel" key={String(label)}>
              <I size={20} />
              <div>
                <span>
                  {String(label)}
                  {String(suffix)}
                </span>
                <strong>{String(value)}</strong>
              </div>
            </div>
          );
        })}
      </div>
      {warningAction && <div className="forecast-warning-actions">{warningAction}</div>}
      {forecast.coordinatePollen && (
        <section className="panel coordinate-pollen">
          <SectionHead title={t("regional.pollen")} aside={
            <button className="button" type="button" onClick={event => onPollen(event.currentTarget)}>{t("forecast.detail")}</button>
          } />
          <PollenDetails pollen={[forecast.coordinatePollen]} />
        </section>
      )}
      <section className="panel">
        <SectionHead title={t("weather.precipitation.title")} />
        <div className="detail-grid precip-grid">
          {precipRows.map((p) => (
            <div key={p.at}>
              <span>
                {dayLabel(p.at, now.at)} {view !== "daily" && hourText(p.at)}
              </span>
              <span>{rainText(p, unit)}</span>
              {p.snowfall !== null && p.snowfall > 0 && (
                <span>
                  {snowLabel}{" "}
                  {forecastAmount(p.snowfall, unit, p.snowfallApprox)}
                  {snowSuffix(p, w.source)}
                </span>
              )}
            </div>
          ))}
        </div>
      </section>
      <section className="panel details-panel" data-weather-section="details">
        <SectionHead title={t("weather.details.title")} aside={
          w.source === "KMA" && kmaGrades(pollen).length > 0 && (
            <button type="button" className="button" onClick={(event) => onPollen(event.currentTarget)}>
              {t("regional.pollen")}
            </button>
          )
        } />
        <ForecastTimedEvidence forecast={forecast} weather={w} />
        <div className="detail-grid">
          {details.map(([I, label, value]) => (
            <div key={label}>
              <I size={18} />
              <span>{label}</span>
              <b>{value}</b>
            </div>
          ))}
        </div>
      </section>
      {w.notices.length > 0 && (
        <div className="source-notes">
          {w.notices.map((n) => (
            <p key={n}>{coreText(n)}</p>
          ))}
        </div>
      )}
    </>
  );
}
import { CloudRain as CloudRainIcon, Moon as MoonIcon } from "lucide-react";
function AirOrb({ className, onAir, children }: {
  className: string; onAir?: (trigger: HTMLElement) => void; children: ReactNode;
}) {
  return onAir
    ? <button className={className} type="button" aria-label={t("weather.air.more")}
        data-air-return="daily-air" onClick={(event) => onAir(event.currentTarget)}>{children}</button>
    : <div className={className}>{children}</div>;
}

function ProviderAirSummary({ weather: w }: { weather: Weather }) {
  if (!w.airSummary) return null;
  return (
    <div role="note" className="provider-air-summary">
      <h3>{t("air.provider.title")}</h3>
      <p>{w.airSummary}</p>
      <p className="warning-text">{t("air.provider.note")}</p>
    </div>
  );
}
function AirAttribution({
  weather: w,
  station,
}: {
  weather: Weather;
  station?: AirStation;
}) {
  const credit = airCredit(w.source, station);
  const source = station?.forecastSource ?? "";
  if (!credit.length && !source) return null;
  return (
    <div className="air-attribution">
      {credit.map((line) => (
        <p key={line}>{line}</p>
      ))}
      {source && (
        <p>
          {t("air.forecastSource", { source: source.toUpperCase() })}
          {forecastDescription(source) &&
            ` · ${forecastDescription(source)}`}{" "}
          {station?.forecastPublishedAt && (
            <Stamp
              at={station.forecastPublishedAt}
              label={t("weather.forecastPublished")}
              zone="KST"
            />
          )}
        </p>
      )}
    </div>
  );
}
function AirDetails({
  weather: w,
  code,
  setCode,
  coordinate,
  forecastZone = "UTC",
  trend,
  inline = false,
  explicit = false,
  pending = false,
  linkedReading,
  now = Date.now(),
}: {
  weather: Weather;
  code: Pollutant;
  setCode: (code: Pollutant) => void;
  coordinate?: RegionalForecast["freshAir"];
  forecastZone?: string;
  trend?: RegionalForecast["stationTrend"];
  inline?: boolean;
  explicit?: boolean;
  pending?: boolean;
  linkedReading?: RegionalReading;
  now?: number;
}) {
  const [stationIndex, setStationIndex] = useState(0);
  const barChartRef = useRef<HTMLDivElement>(null);
  const standard = w.units.airUnit;
  const zone = w.source === "KMA" ? ("KST" as const) : ("local" as const);
  const station = w.air[stationIndex] ?? w.air[0];
  const p = station && observedAir(code, station.pollutants[code]);
  const slots = p ? airWindow(p.hourly, station.observedAt) : [];
  const observedBarIndex = slots[12] ? 12 : slots.findIndex(Boolean);
  useLayoutEffect(() => {
    const el = barChartRef.current;
    if (!el || observedBarIndex < 0) return;
    if (el.scrollWidth <= el.clientWidth + 1) {
      el.scrollLeft = 0;
      return;
    }
    const bar = el.children[observedBarIndex] as HTMLElement | undefined;
    if (!bar) return;
    const offset =
      bar.getBoundingClientRect().left -
      el.getBoundingClientRect().left -
      el.clientLeft +
      el.scrollLeft;
    el.scrollLeft = Math.max(
      0,
      offset - (el.clientWidth - bar.offsetWidth) / 2,
    );
  }, [w.location.id, stationIndex, code, observedBarIndex]);
  const stationOld = !!station && isOld(station.observedAt, 3, now, zone);
  const explicitAqi = explicit && code === "aqi";
  const aqGrade = explicitAqi && p && station?.observedAt && !stationOld ? explicitAqiGrade(standard, p) : undefined;
  const hasStationReading = stationAvailability(w, station, code, now).available;
  const hasForecast = coordinate?.rows.some((row) =>
    code === "aqi" ? Object.values(row.indexes).some(usableAirValue)
      : usableAirValue(row.pollutants[code]));
  const linkedDeadline = regionalAirDeadline(linkedReading?.at ?? undefined);
  const hasRegionalReading = linkedReading?.metric === code && usableAirValue(linkedReading.value) &&
    Number.isFinite(linkedDeadline) && now < linkedDeadline;
  const message = explicit && !hasStationReading && !hasForecast && !hasRegionalReading
    ? <p role="status" data-air-entry-status={pending ? "loading" : "unavailable"}>
        {t(pending ? "air.link.loading" : "air.link.unavailable", { pollutant: pollutantLabel(code) })}
      </p>
    : null;
  if (!station || !p)
    return (
      <>
        {message}
        {((!coordinate && !explicit) || w.airSummary) && (
          <section className="panel">
            {!coordinate && !explicit && <Empty title={t("air.none.title")}>{t("air.none.body")}</Empty>}
            <ProviderAirSummary weather={w} />
            {w.airSummary && <AirAttribution weather={w} />}
          </section>
        )}
        {trend && <StationTrend data={trend} />}
        {coordinate && <AirForecastTable data={coordinate} zone={forecastZone} />}
      </>
    );
  const currentGrade = explicitAqi ? aqGrade?.grade ?? null : p.grade;
  const currentLabel = explicitAqi ? aqGrade?.label ?? t("common.noInfo") : p.label || gradeLabel(standard, p.grade);
  const max = Math.max(1, ...slots.map((v) => v?.value ?? 0));
  const otherStation = (c: Pollutant) =>
    station.pollutants[c].station &&
    station.pollutants[c].station !== station.name
      ? station.pollutants[c].station
      : "";
  return (
    <>
      {message}
      <section className="panel air-detail">
        <div className="section-head">
          <h2>{t("air.title")}{inline && ` · ${t("air.legend.observed")}`}</h2>
          {/* Modeled providers (#2628) have no station: no picker then. */}
          {(w.air.length > 1 || station.name !== "관측소 정보 없음") && (
            <label className="station-select">
              {t("air.stationLabel")}{" "}
              <select
                value={stationIndex}
                onChange={(e) => setStationIndex(Number(e.target.value))}
              >
                {w.air.map((s, i) => (
                  <option key={i} value={i}>
                    {coreText(s.name)}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        <div className={`air-detail-main${explicitAqi ? " explicit-aqi" : ""}`}>
          <div className={`air-orb large ${gradeClass(standard, currentGrade)}`}>
            <span>{pollutantLabel(code)}</span>
            <strong>{airValue(p.value, code)}</strong>
            <span>{currentLabel}</span>
          </div>
          <div>
            <span className="eyebrow">{standardName(standard)}</span>
            <h2>{currentLabel}</h2>
            <p>{(!explicitAqi || aqGrade ? p.guide : "") || t("air.guideFallback")}</p>
            {otherStation(code) && (
              <p className="muted-text">
                {t("air.otherStation", { name: otherStation(code) })}
              </p>
            )}
            <Stamp at={station.observedAt} zone={zone} />
            {stationOld && (
              <p className="warning-text">{t("air.stale")}</p>
            )}
          </div>
        </div>
        <div
          className="pollutant-grid"
          role="radiogroup"
          aria-label={t("air.title")}
          onKeyDown={(event) => {
            const index = POLLUTANTS.indexOf(code),
              step = ["ArrowRight", "ArrowDown"].includes(event.key)
                ? 1
                : ["ArrowLeft", "ArrowUp"].includes(event.key)
                  ? -1
                  : 0;
            if (!step) return;
            event.preventDefault();
            const next = (index + step + POLLUTANTS.length) % POLLUTANTS.length;
            setCode(POLLUTANTS[next]);
            (
              event.currentTarget.querySelectorAll("button")[
                next
              ] as HTMLButtonElement
            ).focus();
          }}
        >
          {POLLUTANTS.map((c) => {
            const measure = observedAir(c, station.pollutants[c]);
            const currentAqi = explicitAqi && c === "aqi";
            return (
              <button
                key={c}
                className={code === c ? "selected" : ""}
                role="radio"
                aria-checked={code === c}
                tabIndex={code === c ? 0 : -1}
                onClick={() => setCode(c)}
              >
                <span>{pollutantLabel(c)}</span>
                <strong>{airValue(measure.value, c)}</strong>
                <small
                  className={
                    "grade " + gradeClass(standard, currentAqi ? currentGrade : measure.grade)
                  }
                >
                  {currentAqi ? currentLabel : measure.label || gradeLabel(standard, measure.grade)}
                </small>
                {otherStation(c) && (
                  <span className="pollutant-station">{otherStation(c)}</span>
                )}
              </button>
            );
          })}
        </div>
      </section>
      <section className="panel">
        <SectionHead
          title={t("air.hourlyTitle", { pollutant: pollutantLabel(code) })}
          aside={
            <div className="air-legend">
              <span>
                <i />
                {t("air.legend.observed")}
              </span>
              <span>
                <i className="forecast" />
                {t("air.legend.forecast")}
              </span>
            </div>
          }
        />
        {slots.some(Boolean) ? (
          <div
            ref={barChartRef}
            className="bar-chart"
            role="group"
            tabIndex={0}
            aria-label={t("air.hourlyTitle", {
              pollutant: pollutantLabel(code),
            })}
          >
            {slots.map((v, i) => {
              const prev = slots[i - 1];
              const showDate =
                !!v &&
                (!prev ||
                  prev.at.slice(0, 10) !== v.at.slice(0, 10) ||
                  i === 0);
              return v ? (
                <div
                  key={i}
                  title={`${v.at} ${formatValue(v.value, 2)} ${t(v.forecast ? "air.legend.forecast" : "air.legend.observed")}`}
                >
                  <span>{formatValue(v.value, 1)}</span>
                  <i
                    className={`${gradeClass(standard, v.grade)}${v.forecast ? " forecast" : ""}`}
                    style={{
                      height: Math.max(3, ((v.value ?? 0) / max) * 120),
                    }}
                  />
                  <small className={showDate ? "date" : ""}>
                    {showDate ? dateText(v.at) : hourText(v.at)}
                  </small>
                </div>
              ) : (
                <div key={i} className="empty" title="">
                  <span />
                  <i style={{ height: 3 }} />
                  <small />
                </div>
              );
            })}
          </div>
        ) : (
          <Empty title={t("air.hourlyEmpty")} />
        )}
        {slots.some(Boolean) && (
          <details className="data-table">
            <summary>{t("display.table")}</summary>
            <div className="table-scroll">
              <table>
                <caption>
                  {t("air.hourlyTitle", { pollutant: pollutantLabel(code) })}
                </caption>
                <thead>
                  <tr>
                    <th scope="col">{t("chart.col.time")}</th>
                    <th scope="col">
                      {pollutantLabel(code)} {pollutantUnit(code)}
                    </th>
                    <th scope="col">
                      {t("air.legend.observed")} / {t("air.legend.forecast")}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {slots
                    .filter((v) => v !== null)
                    .map(
                      (v) =>
                        v && (
                          <tr key={v.at}>
                            <th scope="row">
                              {dayLabel(v.at, w.current.at)} {hourText(v.at)}
                            </th>
                            <td>{formatValue(v.value, 1)}</td>
                            <td>
                              {t(
                                v.forecast
                                  ? "air.legend.forecast"
                                  : "air.legend.observed",
                              )}
                            </td>
                          </tr>
                        ),
                    )}
                </tbody>
              </table>
            </div>
          </details>
        )}
        {p.daily.length > 0 && (
          <div className="daily-air">
            {p.daily.map((v, i) => (
              <div key={i}>
                <span>{dayLabel(v.at, w.current.at)}</span>
                <strong>{v.label || gradeLabel(standard, v.grade)}</strong>
              </div>
            ))}
          </div>
        )}
        <AirAttribution weather={w} station={station} />
        {trend && <StationTrend data={trend} />}
        {coordinate && <AirForecastTable data={coordinate} zone={forecastZone} />}
      </section>
      {!inline && <AdSlot placement="air" ready />}
    </>
  );
}

function skyKind(icon: string, at: string) {
  const kind = iconKind(icon);
  if (kind === "lightning") return "thunder";
  if (kind === "rainsnow" || kind === "rain") return "rain";
  if (kind === "snow") return "snow";
  if (kind === "fog" || kind === "dust") return "fog";
  if (kind === "cloud" || kind === "cloud-moon" || kind === "cloud-sun")
    return "cloudy";
  const hour = Number(at.slice(11, 13));
  return kind === "moon" || hour < 6 || hour >= 19
    ? "clear-night"
    : "clear-day";
}
