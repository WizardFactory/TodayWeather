import { useState, useEffect, useRef, type FormEvent } from "react";
import {
  Routes,
  Route,
  useParams,
  useLocation,
  useSearchParams,
  useNavigationType,
} from "react-router-dom";
import {
  AppLink,
  ExternalLink,
  NavItem,
  Redirect,
  arrived,
  confirmWorker,
  useGo,
  watchController,
  knowsKeysAtRender,
  trackAirEntryRoute,
  useAirEntry,
  type ControllerAtStart,
} from "./navigation";
import { placePath, placeSegment, type Salt } from "./addresses";
import { AdSlot } from "./ads/AdSlot";
import { useReportVisit } from "./ads/visit";
import { AdPrivacyChoices } from "./ads/AdPrivacyChoices";
import { SETTINGS as AD_SETTINGS } from "./ads/settings";
import { GOOGLE_ADS_SETTINGS, policyUrl } from "./privacy-policy";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Sun,
  Search,
  MapPin,
  Plus,
  LocateFixed,
  ArrowRight,
  CloudSun,
  Wind,
  Map,
  Bell,
  Settings as SettingsIcon,
  HelpCircle,
  Download,
  ChevronRight,
  Trash2,
  Upload,
  ArrowUpRight,
  Check,
  Menu,
  X,
  Monitor,
  ShieldCheck,
} from "lucide-react";
import {
  PLACES,
  placeId,
  UNIT_OPTIONS,
  POLLUTANTS,
  formatValue,
  nullschoolUrl,
  officialWarningLinks,
  resolveStartupTab,
  resolveWarning,
  shellCapabilities,
  tappedWarning,
  type Place,
  type Nation,
  type WarningBulletin,
  type WarningSelection,
  type Pollutant,
  type Units,
} from "@todayweather/core";
import { AppContext, useApp, type AppContextValue, type ViewedPlace } from "./context";
import { api, readStoredWeather, unitQuery, type Capabilities } from "./api";
import {
  defaultState,
  restoreState,
  addPlace,
  removePlace,
  clearLocalData,
  deleteSnapshotsFor,
  pruneSnapshots,
  saveState,
  startSalt,
  usableSalt,
  weatherKey,
  writePreferences,
  SALT_KEY,
  STATE_KEY,
  type SavedState,
} from "./state";
import {
  PageTitle,
  SectionHead,
  WeatherIcon,
  Empty,
  Loading,
  ErrorState,
  Stamp,
  ExternalWeather,
  Lines,
  isOld,
  kstTime,
} from "./components";
import WeatherPage from "./Weather";
import {
  koreanTomorrow, regionAnchor, regionNames, regionalMetrics, savedRegion, warningAreaWeight,
  type RegionalVisit,
} from "./regional-navigation";
import { AppQrCode } from "./AppQrCode";
import {
  appOpenHref,
  appPromptFor,
  canonicalLinkForRoute,
  detectMobilePlatform,
  linkedWeatherPath,
  linkPollutant,
  linkView,
  nearbyCatalog,
  nearbySaved,
  parseCoordinateLink,
} from "./deeplink";
import {
  airDisclaimer,
  airSource,
  forecastDescription,
  gradeClass,
  gradeLabel,
  observedAir,
  pollutantUnit,
  standardName,
} from "./air";
import { amount, matchPlace, windText } from "./format";
import Notifications from "./Notifications";
import {
  detectLanguage,
  isLanguage,
  language,
  LANGUAGE_NAMES,
  LANGUAGES,
  setLanguage,
  coreText,
  t,
  useLanguage,
  type MessageKey,
} from "./i18n";
import { placeArea, placeName } from "./places";
import {
  DISPLAY_KEY,
  defaultDisplay,
  restoreDisplay,
  saveDisplay,
  validateDisplay,
  legacyTheme,
  applyDisplay,
  type DisplayPreferences,
} from "./display";
import { deviceRegion, requestLocale } from "./locale";
import { warningUnitQuery } from "./warning-preferences";
import { useConfirm } from "./ConfirmDialog";
type InstallEvent = Event & { prompt: () => Promise<void> };
const UPDATE_REQUESTED = "tw.web.v1.update-requested";
/** Start-screen route for `/`; `locations` applies only there. */
function routeFor(state: SavedState, salt: Salt, id: string) {
  return state.settings.startup === "locations"
    ? "/locations"
    : weatherRoute(state, salt, id);
}
/** Selecting a place always opens its weather in the preferred view, at its address (AD-2). */
function weatherRoute(state: SavedState, salt: Salt, id: string) {
  const stored = state.settings.startup;
  const view = stored === "overview" ? stored : resolveStartupTab(stored, deviceRegion());
  return placePath(
    placeSegment(state.places, salt, id),
    view === "locations" ? "hourly" : view,
  );
}
export default function App({
  initialSalt = null,
  initialShell,
}: {
  /** This browser's address salt as the start read or created it (`startSalt`, AD-1). */
  initialSalt?: Salt;
  /** The controlling worker as the start confirmed it (`startController`). */
  initialShell?: ControllerAtStart;
}) {
  // Decided once, at the first render, against the worker in control now (CODEX-3285-35).
  const [atRender] = useState(() => knowsKeysAtRender(initialShell));
  const [state, setState] = useState(() => {
      try {
        return restoreState(localStorage);
      } catch {
        return defaultState();
      }
    }),
    [display, setDisplay] = useState(() => {
      try {
        return restoreDisplay(localStorage);
      } catch {
        return defaultDisplay();
      }
    }),
    [osDark, setOsDark] = useState(
      () => matchMedia("(prefers-color-scheme: dark)").matches,
    ),
    [storageOk, setStorageOk] = useState(true),
    // A notice handed over by the document that loaded this one (CODEX-3285-7).
    [toast, setToast] = useState(() =>
      arrived().notice === "listFull" ? t("toast.listFull") : "",
    ),
    [menuOpen, setMenuOpen] = useState(false),
    [installPrompt, setInstallPrompt] = useState<InstallEvent>(),
    [updateReady, setUpdateReady] = useState(false),
    [updateApplied, setUpdateApplied] = useState(false),
    [offline, setOffline] = useState(!navigator.onLine),
    [salt, setSalt] = useState(initialSalt),
    [storageNotice, setStorageNotice] = useState(
      () => arrived().notice === "storage",
    ),
    // Whether the controlling service worker's shell resolves s_<key> addresses (CODEX-3285-9, -17).
    [shellKnowsKeys, setShellKnowsKeys] = useState(
      () => atRender.knowsKeys,
    );
  const latestState = useRef(state);
  latestState.current = state;
  /** The salt used to make addresses: none while the controlling worker could answer with a shell that cannot resolve them. */
  const addressSalt = shellKnowsKeys ? salt : null;
  const latestAddressSalt = useRef(addressSalt);
  latestAddressSalt.current = addressSalt;
  const saltRun = useRef(0);
  /**
   * The stored salt was removed or replaced: stop using the old one at once (no `s_` address is made or resolved with
   * it), then read or create it again, and apply only the newest run's result, only while it is still the stored
   * value (CODEX-3285-26). Storage that cannot even be reached leaves the session without a salt (CODEX-3285-25).
   */
  const restartSalt = () => {
    const run = ++saltRun.current;
    setSalt(null);
    let storage: Storage;
    try {
      storage = localStorage;
    } catch {
      return;
    }
    void startSalt(storage).then(
      (next) => {
        if (run !== saltRun.current || next === null) return;
        try {
          if (usableSalt(storage.getItem(SALT_KEY)) === next) setSalt(next);
        } catch {
          /* Unreadable: stay without a salt. */
        }
      },
      () => undefined,
    );
  };
  const latestDisplay = useRef({ display, osDark });
  latestDisplay.current = { display, osDark };
  const registration = useRef<ServiceWorkerRegistration | undefined>(undefined);
  // Narrow layouts show the sidebar as an off-canvas menu.
  const [compact, setCompact] = useState(
    () => window.matchMedia?.("(max-width: 767px)").matches ?? false,
  );
  const sidebarRef = useRef<HTMLElement>(null),
    menuButton = useRef<HTMLButtonElement>(null),
    mainRef = useRef<HTMLElement>(null),
    firstRoute = useRef(true),
    initialRootRedirect = useRef(false),
    returnFocus = useRef(false),
    focusMain = useRef(false);
  const queryClient = useQueryClient();
  useEffect(() => {
    const query = window.matchMedia?.("(max-width: 767px)");
    if (!query) return;
    const update = () => {
      setCompact(query.matches);
      // Leaving the narrow layout closes the off-canvas menu.
      if (!query.matches) setMenuOpen(false);
    };
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  useEffect(() => {
    if (!menuOpen) return;
    sidebarRef.current?.querySelector<HTMLElement>("a, button")?.focus();
    const close = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      returnFocus.current = true;
      setMenuOpen(false);
    };
    document.addEventListener("keydown", close);
    return () => document.removeEventListener("keydown", close);
  }, [menuOpen]);
  useEffect(() => {
    // Return focus only after the render that removed `inert` from the page.
    if (!menuOpen && returnFocus.current) {
      returnFocus.current = false;
      menuButton.current?.focus();
    }
  }, [menuOpen]);
  const go = useGo(),
    location = useLocation(),
    navigationType = useNavigationType();
  useEffect(() => { trackAirEntryRoute(location.key); }, [location.key]);
  /* The route shell reports every route change: the ad visits (#3277 RQ-5). */
  useReportVisit(location.pathname);
  const caps = useQuery({
    queryKey: ["capabilities"],
    queryFn: ({ signal }) => api<Capabilities>("/capabilities", signal),
    staleTime: 60000,
  });
  useEffect(() => {
    const query = matchMedia("(prefers-color-scheme: dark)");
    const changed = () => setOsDark(query.matches);
    query.addEventListener("change", changed);
    return () => query.removeEventListener("change", changed);
  }, []);
  /** The preferences as stored, with the legacy theme an older build reads. */
  const compatible = (
    s: SavedState,
    d: DisplayPreferences = latestDisplay.current.display,
  ): SavedState => ({
    ...s,
    settings: {
      ...s.settings,
      theme: legacyTheme(d, latestDisplay.current.osDark),
    },
  });
  /**
   * Write a new place list (a save or an import) and confirm it reads back before it is adopted (AD-14,
   * CODEX-3285-6). The stored weather of places it drops is deleted only then. False: nothing changed.
   */
  const storePlaces = (next: SavedState, d?: DisplayPreferences) => {
    let stored = false;
    try {
      stored = writePreferences(localStorage, JSON.stringify(compatible(next, d)));
    } catch {
      /* Storage unavailable. */
    }
    if (!stored) return false;
    const before = latestState.current;
    latestState.current = next;
    setState(next);
    for (const old of before.places)
      if (!next.places.some((p) => p.id === old.id)) void deleteSnapshotsFor(old.id);
    return true;
  };
  useEffect(() => {
    applyDisplay(display, osDark);
    try {
      const a = saveState(compatible(state, display), localStorage),
        b = saveDisplay(display, localStorage);
      setStorageOk(a && b);
    } catch {
      setStorageOk(false);
    }
  }, [state, display, osDark]);
  // Checked again, and earlier answers dropped, whenever another worker takes control (CODEX-3285-17).
  useEffect(
    () =>
      watchController(
        navigator.serviceWorker,
        setShellKnowsKeys,
        undefined,
        atRender.confirmed,
      ),
    [],
  );
  // The chosen language (or the browser's) drives every text and request.
  useLanguage();
  const wantedLanguage =
    state.settings.language ?? detectLanguage(navigator.languages ?? []);
  useEffect(() => {
    // Always call: choosing the current language again cancels a pending
    // load. A chunk that cannot load (offline before it was cached) keeps
    // the current language.
    setLanguage(wantedLanguage).catch(() => setToast(t("error.connect")));
  }, [wantedLanguage]);
  useEffect(() => {
    // Another tab changed favorites or settings: adopt the stored state.
    const changed = (e: StorageEvent) => {
      try {
        // Another tab removed or replaced the salt (cleared the browser data).
        if (e.key === SALT_KEY || e.key === null) restartSalt();
        if (e.key !== STATE_KEY && e.key !== DISPLAY_KEY && e.key !== null)
          return;
        const next = restoreState(localStorage);
        latestState.current = next;
        setState(next);
        setDisplay(restoreDisplay(localStorage));
      } catch {
        /* Keep the in-memory state. */
      }
    };
    window.addEventListener("storage", changed);
    // With the listener in place, catch a salt change since the start's last read, or a salt still to be created
    // (CODEX-3285-29).
    let stored: string | null | undefined;
    try {
      stored = localStorage.getItem(SALT_KEY);
    } catch {
      stored = undefined;
    }
    if (initialSalt === null || usableSalt(stored) !== initialSalt) restartSalt();
    void pruneSnapshots();
    return () => window.removeEventListener("storage", changed);
  }, []);
  useEffect(() => {
    setMenuOpen(false);
    // Weather owns daily chart scroll/focus once its data has rendered;
    // hourly/overview keep the hero visible at the top of the page.
    if (/^\/weather\/[^/]+\/daily$/.test(location.pathname)) {
      firstRoute.current = false;
      focusMain.current = false;
      return;
    }
    window.scrollTo(0, 0);
    // A section asked for in the router state (the install help), without a fragment in the address (CODEX-3285-4).
    const section =
      (location.state as { section?: string } | null)?.section ??
      (firstRoute.current ? arrived().section : undefined);
    if (section) document.getElementById(section)?.scrollIntoView({ block: "start" });
    // Move focus to the new page so screen readers announce it, except for
    // in-page tab switches that keep focus on the pressed tab. History
    // restores that state on Back/Forward, where the page must be announced.
    const keep =
      navigationType !== "POP" &&
      (location.state as { keepFocus?: boolean } | null)?.keepFocus;
    if (firstRoute.current) {
      firstRoute.current = false;
      initialRootRedirect.current = location.pathname === "/";
      // A document the app loaded for an in-app move gets the in-app focus rule (CODEX-3285-8).
      if (arrived().focus) focusMain.current = true;
    } else if (initialRootRedirect.current && navigationType === "REPLACE") {
      // Initial start_url "/" redirecting (a replacing Redirect) is part of
      // first load and should not hijack focus on launch.
      initialRootRedirect.current = false;
    } else {
      initialRootRedirect.current = false;
      if (!keep) focusMain.current = true;
    }
  }, [location.pathname]);
  useEffect(() => {
    // Wait for the render that removed `inert` after closing the menu.
    if (focusMain.current && !menuOpen) {
      focusMain.current = false;
      mainRef.current?.focus({ preventScroll: true });
    }
  }, [location.pathname, menuOpen]);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(""), 4500);
    return () => clearTimeout(timer);
  }, [toast]);
  useEffect(() => {
    const handler = (e: Event) => {
        e.preventDefault();
        setInstallPrompt(e as InstallEvent);
      },
      online = () => {
        setOffline(!navigator.onLine);
        // A page loaded offline thinks it is online already, so reconnecting
        // does not refetch by itself: refresh anything shown from a snapshot,
        // except responses still waiting out a rate limit.
        if (navigator.onLine)
          void queryClient.refetchQueries({
            type: "active",
            predicate: (q) => {
              const data = q.state.data as
                { snapshot?: boolean; retryAt?: number } | undefined;
              return data?.snapshot === true && !(data.retryAt! > Date.now());
            },
          });
      };
    window.addEventListener("beforeinstallprompt", handler);
    window.addEventListener("online", online);
    window.addEventListener("offline", online);
    return () => {
      window.removeEventListener("beforeinstallprompt", handler);
      window.removeEventListener("online", online);
      window.removeEventListener("offline", online);
    };
  }, []);
  useEffect(() => {
    if (!import.meta.env.PROD || !("serviceWorker" in navigator)) return;
    try {
      // A request from before this page load must not reload it later.
      sessionStorage.removeItem(UPDATE_REQUESTED);
    } catch {
      /* Unavailable storage never holds a request. */
    }
    let disposed = false,
      updateTimer: ReturnType<typeof setInterval> | undefined,
      onVisible: (() => void) | undefined;
    navigator.serviceWorker
      .register("/sw.js", { updateViaCache: "none" })
      .then((reg) => {
        if (disposed) return;
        registration.current = reg;
        void confirmWorker(reg.installing);
        void confirmWorker(reg.waiting);
        void confirmWorker(reg.active);
        if (reg.waiting) setUpdateReady(true);
        // Long-open tabs look for new releases hourly and when shown again.
        const check = () => void reg.update().catch(() => undefined);
        updateTimer = setInterval(check, 3600000);
        onVisible = () => {
          if (document.visibilityState === "visible") check();
        };
        document.addEventListener("visibilitychange", onVisible);
        reg.addEventListener("updatefound", () => {
          if (disposed) return;
          const installing = reg.installing;
          void confirmWorker(installing);
          installing?.addEventListener("statechange", () => {
            if (disposed) return;
            if (reg.waiting && navigator.serviceWorker.controller)
              setUpdateReady(true);
          });
        });
      })
      .catch(() => setToast(t("toast.offlineSetupFailed")));
    let controlled = navigator.serviceWorker.controller !== null;
    const changed = () => {
      // Only the tab that pressed "업데이트" reloads; others are told. The
      // request is consumed even by a page that had no controller yet.
      let requested = false;
      try {
        requested = !!sessionStorage.getItem(UPDATE_REQUESTED);
        sessionStorage.removeItem(UPDATE_REQUESTED);
      } catch {
        /* Unavailable storage: treat as another tab. */
      }
      if (requested) {
        window.location.reload();
        return;
      }
      // The offered worker is now active; only a newer one is still waiting.
      setUpdateReady(!!registration.current?.waiting);
      if (controlled) setUpdateApplied(true);
      controlled = true;
    };
    navigator.serviceWorker.addEventListener("controllerchange", changed);
    return () => {
      disposed = true;
      clearInterval(updateTimer);
      if (onVisible)
        document.removeEventListener("visibilitychange", onVisible);
      navigator.serviceWorker.removeEventListener("controllerchange", changed);
    };
  }, []);
  const applyUpdate = () => {
    const waiting = registration.current?.waiting;
    if (!waiting) {
      // Another tab already applied it; nothing is left to activate here.
      setUpdateReady(false);
      return;
    }
    try {
      sessionStorage.setItem(UPDATE_REQUESTED, "1");
    } catch {
      /* Without sessionStorage this tab simply shows the applied notice. */
    }
    waiting.postMessage({ type: "SKIP_WAITING" });
  };
  /**
   * Select (and save) a place, then open it at its address (AD-2). `destination` builds the address from the place's
   * segment for a link landing or a saved preview, which replaces the current address (AD-3).
   */
  const select: AppContextValue["select"] = (place, destination, airDetail) => {
    const before = latestState.current;
    // Full list (the existing toast) or AD-14 (the place counts as unsaved): a preview stays at its own address;
    // another place opens unsaved at its coordinate address, and the notice goes with it (CODEX-3285-7).
    const unsaved = (notice: "listFull" | "storage") => {
      if (notice === "listFull") setToast(t("toast.listFull"));
      else setStorageNotice(true);
      if (!destination) go(weatherRoute(before, null, place.id), { notice });
    };
    let next: SavedState;
    try {
      next = addPlace(before, place);
    } catch {
      unsaved("listFull");
      return;
    }
    const adds = next.places.some(
      (p) => !before.places.some((b) => b.id === p.id && !!b.current === !!p.current),
    );
    if (storePlaces(next)) setStorageNotice(false);
    else if (adds) {
      unsaved("storage");
      return;
    } else {
      // Only the selection changed; the effect reports the storage as today.
      latestState.current = next;
      setState(next);
    }
    const addressed = latestAddressSalt.current;
    const segment = placeSegment(next.places, addressed, next.selectedId!);
    go(destination?.(segment) ?? weatherRoute(next, addressed, next.selectedId!), {
      replace: !!destination,
      state: destination ? { linkPlaceKind: "saved", airDetail } : undefined,
    });
  };
  /** Replace the places and settings (backup import) once the preferences are confirmed (CODEX-3285-6). */
  const replacePlaces = async (next: SavedState, d: DisplayPreferences) => {
    if (!storePlaces(next, d)) {
      setStorageNotice(true);
      return false;
    }
    setDisplay(d);
    return true;
  };
  const [viewed, setViewedPlace] = useState<ViewedPlace>();
  const selected = state.places.find((p) => p.id === state.selectedId);
  const navWeather = selected
    ? routeFor(
        { ...state, settings: { ...state.settings, startup: "hourly" } },
        addressSalt,
        selected.id,
      )
    : "/start";
  const cleanPath = location.pathname.replace(/\/+$/, "") || "/";
  /** The install help: scrolled to in place on /help, else opened at /help with the section in the router state. */
  const openInstallHelp = () => {
    if (cleanPath === "/help")
      document.getElementById("install")?.scrollIntoView({ block: "start" });
    else go("/help", { state: { section: "install" } });
  };
  const weatherNavActive =
    cleanPath.startsWith("/weather/") ||
    (!selected && (cleanPath === "/" || cleanPath === "/start"));
  const airNavActive = cleanPath.startsWith("/air/");
  const weatherRouteOpen = weatherNavActive && cleanPath.startsWith("/weather/") ||
    airNavActive || cleanPath === "/loc";
  const viewedPlace = weatherRouteOpen
    ? viewed?.routeKey === location.key ? viewed.place : undefined
    : selected;
  const region = deviceRegion();
  const { hasAirTab } = shellCapabilities(region);
  const officialWarnings = officialWarningLinks(region, viewedPlace?.country || null, false).side;
  return (
    <AppContext.Provider
      value={{
        state,
        setState,
        setViewedPlace,
        display,
        setDisplay,
        select,
        notify: setToast,
        capabilities: caps.data,
        storageOk,
        contentInert: compact && menuOpen,
        installPrompt,
        updateReady,
        applyUpdate,
        salt,
        addressSalt,
        restartSalt,
        replacePlaces,
        showStorageNotice: () => setStorageNotice(true),
      }}
    >
      <a
        className="skip-link"
        href="#main-content"
        onClick={(e) => {
          // Move focus without a fragment in the address (AD-13 treats a fragment as not clean).
          e.preventDefault();
          mainRef.current?.focus();
        }}
      >
        {t("shell.skipToContent")}
      </a>
      <div className="app-shell">
        <aside
          ref={sidebarRef}
          className={`sidebar ${menuOpen ? "open" : ""}`}
          inert={compact && !menuOpen ? true : undefined}
          aria-label={t("shell.mainMenu")}
        >
          <AppLink to="/" className="brand">
            <span className="brand-mark">
              <Sun size={27} />
            </span>
            <div>
              {t("app.name")}
              <small>TODAY WEATHER</small>
            </div>
          </AppLink>
          <button
            className="mobile-close icon-button"
            aria-label={t("shell.closeMenu")}
            onClick={() => {
              returnFocus.current = true;
              setMenuOpen(false);
            }}
          >
            <X />
          </button>
          <div className="sidebar-label">{t("shell.myWeather")}</div>
          <nav>
            <AppLink
              to={navWeather}
              className={weatherNavActive ? "nav-item active" : "nav-item"}
              aria-current={weatherNavActive ? "page" : undefined}
            >
              <CloudSun size={19} /> {t("nav.weather")}
            </AppLink>
            {hasAirTab && <AppLink
              to={
                selected
                  ? placePath(placeSegment(state.places, addressSalt, selected.id), "air")
                  : "/start"
              }
              className={airNavActive ? "nav-item active" : "nav-item"}
              aria-current={airNavActive ? "page" : undefined}
            >
              <Wind size={19} /> {t("nav.air")}
            </AppLink>}
            <NavItem to="/locations" className="nav-item">
              <MapPin size={19} /> {t("nav.locations")}
            </NavItem>
            {hasAirTab && <>
            <NavItem to="/nation/weather" className="nav-item">
              <Map size={19} /> {t("nav.nationWeather")}
            </NavItem>
            <NavItem to="/nation/air" className="nav-item">
              <Wind size={19} /> {t("nav.nationAir")}
            </NavItem>
            <NavItem to="/warnings" className="nav-item">
              <Bell size={19} /> {t("nav.warnings")}
            </NavItem>
            </>}
            {officialWarnings && (
              <ExternalLink className="nav-item" url={officialWarnings}>
                <Bell size={19} /> {t("regional.officialWarnings")} <ArrowUpRight size={14} />
              </ExternalLink>
            )}
            <ExternalLink className="nav-item" url={nullschoolUrl(viewedPlace?.lat ?? null, viewedPlace?.lon ?? null)}>
              <Wind size={19} /> {t("regional.windMap")} <ArrowUpRight size={14} />
            </ExternalLink>
          </nav>
          <div className="sidebar-section-title">
            <span className="sidebar-label">{t("sidebar.saved")}</span>
            <AppLink to="/locations" aria-label={t("sidebar.addPlace")}>
              <Plus size={16} />
            </AppLink>
          </div>
          <div className="saved-city-list">
            {state.places.length ? (
              state.places.slice(0, 6).map((p) => (
                <button
                  key={p.id}
                  className={selected?.id === p.id ? "active" : ""}
                  onClick={() => select(p)}
                >
                  <span className="city-dot" />
                  {placeName(p)}
                  <ChevronRight size={14} />
                </button>
              ))
            ) : (
              <p>
                <Lines text={t("sidebar.empty")} />
              </p>
            )}
          </div>
          <div className="sidebar-bottom">
            <NavItem className="nav-item" to="/settings">
              <SettingsIcon size={19} /> {t("nav.settings")}
            </NavItem>
            <NavItem className="nav-item" to="/help">
              <HelpCircle size={19} /> {t("nav.help")}
            </NavItem>
            <DesktopAppQrCard compact={compact} />
            <div className="install-card">
              <Download size={20} />
              <strong>{t("install.title")}</strong>
              <p>
                <Lines text={t("install.body")} />
              </p>
              <button
                onClick={() =>
                  installPrompt
                    ? void installPrompt.prompt()
                    : openInstallHelp()
                }
              >
                {t("install.button")} <ArrowUpRight size={13} />
              </button>
            </div>
            <span className="version">TodayWeather Web · 0.1</span>
          </div>
        </aside>
        {menuOpen && (
          <button
            className="sidebar-backdrop"
            aria-label={t("shell.closeMenu")}
            onClick={() => {
              returnFocus.current = true;
              setMenuOpen(false);
            }}
          />
        )}
        <div
          className="workspace"
          inert={compact && menuOpen ? true : undefined}
        >
          <header className="topbar">
            <div>
              <button
                ref={menuButton}
                className="icon-button mobile-menu"
                aria-label={t("shell.openMenu")}
                aria-expanded={menuOpen}
                onClick={() => setMenuOpen(true)}
              >
                <Menu size={21} />
              </button>
              <span className="topbar-label">{t("topbar.tagline")}</span>
            </div>
            <AppLink to="/locations" className="search-link">
              <Search size={17} />
              <span>{t("topbar.search")}</span>
              <kbd>{t("topbar.searchKey")}</kbd>
            </AppLink>
            <AppLink
              className="icon-button topbar-settings"
              aria-label={t("nav.settings")}
              to="/settings"
            >
              <SettingsIcon size={18} />
            </AppLink>
          </header>
          <main id="main-content" tabIndex={-1} ref={mainRef}>
            {offline && (
              <div className="notice warning" role="status">
                {t("status.offline")}
              </div>
            )}
            {(!storageOk || storageNotice) && (
              <div className="notice warning">
                {t("status.storageUnavailable")}
              </div>
            )}
            {updateReady && (
              <div className="notice update">
                <span>{t("update.ready")}</span>
                <button onClick={applyUpdate}>{t("update.apply")}</button>
              </div>
            )}
            {updateApplied && (
              <div className="notice update">
                <span>{t("update.applied")}</span>
                <button onClick={() => window.location.reload()}>
                  {t("update.reload")}
                </button>
              </div>
            )}
            <LinkArrivalBanner compact={compact} />
            <Routes>
              <Route
                path="/"
                element={
                  selected ? (
                    <Redirect to={routeFor(state, addressSalt, selected.id)} />
                  ) : (
                    <Welcome />
                  )
                }
              />
              <Route path="/start" element={<Welcome />} />
              <Route path="/locations" element={<Locations />} />
              <Route
                path="/weather/:locationId/:view"
                element={<WeatherPage />}
              />
              <Route
                path="/air/:locationId"
                element={<WeatherPage view="air" />}
              />
              <Route path="/place/:publicId" element={<PublicPlace />} />
              <Route
                path="/loc"
                element={<CoordinatePlace savePreview={select} />}
              />
              <Route path="/nation/:kind" element={<NationPage />} />
              <Route path="/warnings" element={<Warnings />} />
              <Route path="/settings/*" element={<SettingsPage />} />
              <Route
                path="/notifications/:locationId"
                element={<Notifications />}
              />
              <Route path="/help" element={<Help />} />
              <Route path="/membership" element={<Membership />} />
              <Route
                path="*"
                element={
                  <Empty title={t("notFound.title")}>
                    <AppLink to="/">{t("notFound.home")}</AppLink>
                  </Empty>
                }
              />
            </Routes>
          </main>
          <footer className="site-footer">
            <span>{t("footer.tagline")}</span>
            <span>
              TodayWeather <span aria-hidden="true">↗</span>
            </span>
          </footer>
        </div>
      </div>
      {/* A persistent live region is announced reliably; its content changes. */}
      <div id="toast-region" role="status" aria-live="polite">
        {toast && (
          <div className="toast">
            <Check size={16} />
            {toast}
          </div>
        )}
      </div>
    </AppContext.Provider>
  );
}
const LINK_BANNER_DISMISSED = "tw.web.v1.link-banner-dismissed";
const IOS_APP_ID = "1041700694";

function runsAsInstalledApp() {
  return (
    window.matchMedia?.("(display-mode: standalone)").matches === true ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

function appPrompt(compact: boolean) {
  return appPromptFor(
    detectMobilePlatform(navigator.userAgent, navigator.maxTouchPoints),
    { compact, standalone: runsAsInstalledApp() },
  );
}

function DesktopAppQrCard({ compact }: { compact: boolean }) {
  if (appPrompt(compact) !== "qr") return null;
  return (
    <div className="app-qr-card" aria-label={t("link.qrTitle")}>
      <div className="app-qr-frame">
        <AppQrCode label={t("link.qrAlt")} />
      </div>
      <strong>{t("link.qrTitle")}</strong>
      <p>{t("link.qrBody")}</p>
    </div>
  );
}

function LinkArrivalBanner({ compact }: { compact: boolean }) {
  const { state, salt } = useApp();
  const location = useLocation();
  const [dismissed, setDismissed] = useState(() => {
    try {
      return sessionStorage.getItem(LINK_BANNER_DISMISSED) === "1";
    } catch {
      return false;
    }
  });
  // The same place the screen shows: a link arrival without a place links to the app only.
  // A saved place's link is built from the stored place, never from its key (AD-7).
  const canonicalUrl = canonicalLinkForRoute(
    location.pathname,
    location.search,
    state.places,
    location.state?.linkPlaceKind,
    salt,
  );
  useEffect(() => {
    const meta = document.querySelector<HTMLMetaElement>(
      'meta[name="apple-itunes-app"]',
    );
    if (meta) {
      meta.setAttribute(
        "content",
        `app-id=${IOS_APP_ID}, app-argument=${canonicalUrl}`,
      );
    }
  }, [canonicalUrl]);
  if (appPrompt(compact) !== "bar" || dismissed) return null;
  const href = appOpenHref(
    canonicalUrl,
    navigator.userAgent,
    navigator.maxTouchPoints,
  );
  return (
    <div className="notice link-arrival" aria-label={t("link.appOption")}>
      <a href={href}>
        {t("link.appOption")} <ArrowUpRight size={14} aria-hidden="true" />
      </a>
      <button
        type="button"
        onClick={() => {
          setDismissed(true);
          try {
            sessionStorage.setItem(LINK_BANNER_DISMISSED, "1");
          } catch {
            /* Dismiss for this page. */
          }
        }}
      >
        {t("link.dismiss")}
      </button>
    </div>
  );
}

function CoordinatePlace({
  savePreview,
}: {
  savePreview: AppContextValue["select"];
}) {
  const { state, addressSalt } = useApp();
  const [search] = useSearchParams();
  const route = useLocation();
  // A regional reading or forecast date chosen on a nationwide page survives the move to the final address.
  const regionalVisit = route.state?.regionalVisit ??
    (route.key === "default" ? arrived().regionalVisit : undefined);
  const value = parseCoordinateLink(search);
  const airDetail = useAirEntry(value?.view === "air" ? value.pollutant ?? "aqi" : undefined);
  if (!value) {
    return (
      <Empty title={t("link.invalidLocation")}>
        <AppLink to="/locations">{t("weather.manageLocations")}</AppLink>
      </Empty>
    );
  }
  const { lat, lon, name, view: requestedView, pollutant } = value;
  const hiddenAir = requestedView === "air" && !shellCapabilities(deviceRegion()).hasAirTab;
  const view = hiddenAir ? "hourly" : requestedView;
  const fromLink = hiddenAir || search.get("from") === "link";
  const routeTo = (segment: string) =>
    linkedWeatherPath(segment, view, pollutant, fromLink);
  const saved = nearbySaved(state.places, lat, lon);
  const match = saved ?? nearbyCatalog(lat, lon);
  if (match) {
    // A saved coordinate place lands on its s_<key> address (AD-3). The router state (saved or catalog place) goes
    // with a document load, so a saved place whose ID is a catalog ID still opens as itself (CODEX-3285-5).
    return (
      <Redirect
        to={routeTo(saved ? placeSegment(state.places, addressSalt, saved.id) : match.id)}
        state={{ linkPlaceKind: saved ? "saved" : "catalog", airDetail, regionalVisit }}
      />
    );
  }
  if (hiddenAir) {
    const target = new URLSearchParams(search);
    target.set("view", "hourly");
    target.set("from", "link");
    target.delete("pollutant");
    return <Redirect to={`/loc?${target}`} state={{ airDetail, regionalVisit }} />;
  }
  const place = {
    id: placeId(lat, lon),
    lat,
    lon,
    name: name ?? "선택한 지역",
    address: "",
    country: "",
    warningLocation: { lat: Number(search.get("lat")), lon: Number(search.get("lon")) },
  };
  return (
    <WeatherPage
      view={view}
      preview={place}
      savePreview={(activeMetric) => savePreview(place, routeTo, activeMetric)}
    />
  );
}

function PublicPlace() {
  const { publicId } = useParams();
  const { select } = useApp();
  const [search] = useSearchParams();
  const p = PLACES.find((p) => p.id === publicId);
  if (p && (search.has("view") || search.has("pollutant"))) {
    const view = linkView(search.get("view"));
    const pollutant = linkPollutant(search.get("pollutant"));
    const hiddenAir = view === "air" && !shellCapabilities(deviceRegion()).hasAirTab;
    return (
      <Redirect
        state={{ linkPlaceKind: "catalog", airDetail: view === "air" ? pollutant : undefined }}
        to={linkedWeatherPath(
          p.id,
          hiddenAir ? "hourly" : view,
          pollutant,
          hiddenAir || search.get("from") === "link",
        )}
      />
    );
  }
  return p ? (
    <>
      <PageTitle
        eyebrow={t("public.eyebrow")}
        title={t("public.title", { name: placeName(p) })}
        description={placeArea(p)}
      />
      <section className="panel">
        <p>{t("public.body")}</p>
        <button className="button primary" onClick={() => select(p)}>
          {t("public.open")} <ArrowRight size={16} />
        </button>
      </section>
    </>
  ) : (
    <Empty title={t("public.notFound")} />
  );
}
function Welcome() {
  return (
    <>
      <div className="welcome-hero">
        <div className="welcome-kicker">
          <Sun size={16} /> {t("welcome.kicker")}
        </div>
        <h1>
          {t("welcome.headline")}
          <br />
          <span>{t("welcome.headlineAccent")}</span>
        </h1>
        <p>
          {t("welcome.intro")}
          <br />
          {t("welcome.introStart")}
        </p>
      </div>
      <Locations embedded />
      <div className="welcome-features">
        {(
          [
            [CloudSun, "compare"],
            [Wind, "air"],
            [Monitor, "anywhere"],
          ] as const
        ).map(([Icon, id]) => (
          <div key={id}>
            <Icon size={26} />
            <h3>{t(`welcome.feature.${id}.title`)}</h3>
            <p>{t(`welcome.feature.${id}.body`)}</p>
          </div>
        ))}
      </div>
    </>
  );
}
function Locations({ embedded = false }: { embedded?: boolean }) {
  const { state, setState, addressSalt, select, notify, capabilities } =
    useApp();
  const [search, setSearch] = useState(""),
    [query, setQuery] = useState(""),
    [locating, setLocating] = useState(false),
    [resolving, setResolving] = useState(false),
    [permissionDenied, setPermissionDenied] = useState(false);
  // Only the newest location request may navigate; unmount cancels it.
  const lookup = useRef<AbortController | null>(null);
  useEffect(() => () => lookup.current?.abort(), []);
  const begin = () => {
    lookup.current?.abort();
    const controller = new AbortController();
    lookup.current = controller;
    return controller;
  };
  const current = (c: AbortController) =>
    lookup.current === c && !c.signal.aborted;
  useEffect(() => {
    const timer = setTimeout(() => setQuery(search.trim()), 300);
    return () => clearTimeout(timer);
  }, [search]);
  const results = useQuery({
    queryKey: ["places", query, language()],
    queryFn: ({ signal }) =>
      api<{ items: Place[]; canResolve: boolean }>(
        "/locations/search?q=" + encodeURIComponent(query),
        signal,
      ),
    staleTime: 60000,
  });
  async function locate() {
    if (!navigator.geolocation) {
      notify(t("locations.locateUnsupported"));
      return;
    }
    const controller = begin();
    setLocating(true);
    setPermissionDenied(false);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          const p = await api<Place>(
            `/locations/reverse?lat=${pos.coords.latitude}&lon=${pos.coords.longitude}`,
            controller.signal,
          );
          if (current(controller)) select({ ...p, current: true });
        } catch (e) {
          if (current(controller)) notify((e as Error).message);
        } finally {
          if (current(controller)) setLocating(false);
        }
      },
      (e) => {
        if (!current(controller)) return;
        setLocating(false);
        if (e.code === 1) setPermissionDenied(true);
        else notify(t("locations.locateFailed"));
      },
      { timeout: 15000, maximumAge: 0, enableHighAccuracy: false },
    );
  }
  function deletePlace(p: Place) {
    setState((s) => removePlace(s, p.id));
    void deleteSnapshotsFor(p.id);
    notify(t("locations.deleted", { name: placeName(p) }));
  }
  async function resolve() {
    const controller = begin();
    setResolving(true);
    try {
      const place = await api<Place>(
        "/locations/resolve?q=" + encodeURIComponent(search.trim()),
        controller.signal,
      );
      if (current(controller)) select(place);
    } catch (e) {
      if (current(controller)) notify((e as Error).message);
    } finally {
      if (current(controller)) setResolving(false);
    }
  }
  const choose = (p: Place) => {
    lookup.current?.abort();
    setLocating(false);
    setResolving(false);
    select(p);
  };
  return (
    <>
      {!embedded && (
        <PageTitle
          eyebrow={t("shell.myWeather")}
          title={t("nav.locations")}
          description={t("locations.description")}
        />
      )}
      <section className="panel location-search">
        <SectionHead title={t("locations.search.title")} />
        <form
          className="search-form"
          onSubmit={(e) => {
            e.preventDefault();
            const term = search.trim().toLocaleLowerCase();
            if (!term) return;
            const match = matchPlace(term, PLACES);
            if (match) choose(match);
            else if (capabilities?.search.geocode && term.length >= 2)
              void resolve();
            else notify(t("locations.search.noMatch"));
          }}
        >
          <div className="search-field">
            <Search size={20} />
            <input
              aria-label={t("locations.search.label")}
              placeholder={t("locations.search.placeholder")}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              autoComplete="off"
            />
            {search && (
              <button
                type="button"
                className="icon-button"
                aria-label={t("locations.search.clear")}
                onClick={() => setSearch("")}
              >
                <X size={16} />
              </button>
            )}
          </div>
          <button
            className="button location-button"
            type="button"
            disabled={locating}
            onClick={() => void locate()}
          >
            <LocateFixed size={17} />
            {locating ? t("locations.locating") : t("locations.locate")}
          </button>
        </form>
        <div className="city-chips">
          {(results.data?.items ?? PLACES)
            .slice(0, embedded ? 8 : 20)
            .map((p) => (
              <button key={p.id} onClick={() => choose(p)}>
                <MapPin size={14} />
                {placeName(p)}
                <Plus size={14} />
              </button>
            ))}
        </div>
        {results.isError && (
          <p role="alert" className="warning-text">
            {t("locations.search.failed")}
          </p>
        )}
        {query && results.data?.items.length === 0 && (
          <div className="resolve-search">
            <p>{t("locations.search.notListed")}</p>
            {results.data.canResolve ? (
              <button
                className="button"
                disabled={resolving}
                onClick={() => void resolve()}
              >
                {resolving
                  ? t("locations.search.resolving")
                  : t("locations.search.resolve", { query: search })}
              </button>
            ) : (
              <p>{t("locations.search.demo")}</p>
            )}
          </div>
        )}
        <p className="hint">{t("locations.locateHint")}</p>
        {permissionDenied && (
          <div className="permission-help" role="alert">
            <p>{t("locations.permissionDenied")}</p>
            <button className="button" onClick={() => void locate()}>
              <LocateFixed size={16} /> {t("common.retry")}
            </button>
          </div>
        )}
      </section>
      {!embedded && (
        <>
          <SectionHead
            title={t("locations.savedCount", { count: state.places.length })}
          />
          <div className="location-grid">
            {state.places.map((p) => (
              <article className="panel location-card" key={p.id}>
                <button
                  className="location-card-main"
                  onClick={() => choose(p)}
                >
                  <MapPin size={23} />
                  <h3>{placeName(p)}</h3>
                  <p>
                    {p.current ? t("locations.currentPlace") : placeArea(p)}
                  </p>
                  <PlacePreview place={p} />
                  <span>
                    {t("common.viewWeather")} <ArrowRight size={15} />
                  </span>
                </button>
                <div className="location-card-actions">
                  <AppLink
                    aria-label={t("locations.notificationsFor", {
                      name: placeName(p),
                    })}
                    to={
                      "/notifications/" +
                      encodeURIComponent(
                        placeSegment(state.places, addressSalt, p.id),
                      )
                    }
                  >
                    <Bell size={17} />
                  </AppLink>
                  <button
                    className="icon-button"
                    aria-label={t("locations.delete", { name: placeName(p) })}
                    onClick={() => void deletePlace(p)}
                  >
                    <Trash2 size={17} />
                  </button>
                </div>
              </article>
            ))}
          </div>
          <AdSlot placement="places" ready={state.places.length > 0 && search === ""} />
          {!state.places.length && (
            <Empty title={t("locations.empty.title")}>
              {t("locations.empty.body")}
            </Empty>
          )}
        </>
      )}
    </>
  );
}
/** Preview from the stored snapshot only; never triggers a network request. */
function PlacePreview({ place }: { place: Place }) {
  const { state } = useApp();
  const key = weatherKey(place, state.settings.units);
  const stored = useQuery({
    queryKey: ["stored-weather", key],
    queryFn: () => readStoredWeather(key),
    staleTime: 60000,
  });
  const w = stored.data;
  if (!w) return null;
  const aqi = w.air[0]?.pollutants.aqi;
  return (
    <span className="location-preview">
      <WeatherIcon icon={w.current.icon} size={24} />
      <strong>
        {formatValue(w.current.temperature)}°{w.units.temperatureUnit}
      </strong>
      {aqi && (
        <b className={"grade " + gradeClass(w.units.airUnit, aqi.grade)}>
          {aqi.label || gradeLabel(w.units.airUnit, aqi.grade)}
        </b>
      )}
      <small>
        {t("locations.previewSaved", { time: kstTime(w.fetchedAt) })}
      </small>
    </span>
  );
}
// Marker centres in the 500x670 map. Markers are 68x44 (weather adds an icon
// above-right); the cities of one view and the provinces of the other must
// not overlap.
// Region label keys for the map markers (server names are Korean).
const regionKeys: Record<string, MessageKey> = {
  서울: "city.seoul",
  인천: "city.incheon",
  수원: "city.suwon",
  춘천: "city.chuncheon",
  강릉: "city.gangneung",
  대전: "city.daejeon",
  청주: "city.cheongju",
  전주: "city.jeonju",
  광주: "city.gwangju",
  대구: "city.daegu",
  포항: "city.pohang",
  울산: "city.ulsan",
  부산: "city.busan",
  목포: "city.mokpo",
  여수: "city.yeosu",
  안동: "city.andong",
  제주: "city.jeju",
  강원: "region.gangwon",
  경기: "region.gyeonggi",
  충북: "region.chungbuk",
  충남: "region.chungnam",
  경북: "region.gyeongbuk",
  경남: "region.gyeongnam",
  전북: "region.jeonbuk",
  전남: "region.jeonnam",
  세종: "region.sejong",
};
const mapPositions: Record<string, [number, number]> = {
  서울: [150, 138],
  인천: [70, 182],
  수원: [178, 194],
  춘천: [242, 116],
  강릉: [336, 174],
  대전: [210, 318],
  청주: [245, 236],
  전주: [160, 384],
  광주: [150, 446],
  대구: [321, 341],
  포항: [400, 296],
  울산: [398, 400],
  부산: [350, 470],
  목포: [72, 506],
  여수: [222, 494],
  안동: [322, 262],
  제주: [88, 604],
  강원: [278, 146],
  경기: [176, 196],
  충북: [262, 236],
  충남: [100, 290],
  경북: [344, 287],
  경남: [270, 452],
  전북: [143, 371],
  전남: [112, 506],
  세종: [178, 262],
};
function NationPage() {
  const { kind } = useParams(),
    air = kind === "air";
  const { state, addressSalt } = useApp();
  const go = useGo();
  const [mode, setMode] = useState("temperature");
  const [pollutant, setPollutant] = useState<Pollutant>("pm25");
  const [tomorrow, setTomorrow] = useState(false);
  const q = useQuery({
    queryKey: ["nation", unitQuery(state.settings.units), language()],
    queryFn: ({ signal }) =>
      api<Nation>("/nation/KR?" + unitQuery(state.settings.units), signal),
    staleTime: 600000,
  });
  const data = q.data;
  const regions = regionNames(air);
  // Keep the response's order for reported observations and retain actions for unreported regions.
  const observations = air ? data?.air : data?.weather;
  const listed = new Set((observations ?? []).map((row) =>
    regions.find((region) => row.name.startsWith(region)),
  ).filter((region): region is string => region !== undefined));
  const ordered = [...listed, ...regions.filter((region) => !listed.has(region))];
  const rows = data ? ordered.map((name) => {
    const localName = t(regionKeys[name]);
    if (air) {
      const reading = data.air.find((row) => row.name.startsWith(name));
      const metric = reading && observedAir(pollutant, reading.station.pollutants[pollutant]);
      const at = reading?.station.observedAt;
      const scope = reading?.coverage;
      const anchor = regionAnchor(name, true);
      let city = reading?.representativeCity;
      if (scope === "representative-point" && anchor && city === anchor.englishName) {
        city = anchor.catalog ? placeName(anchor.catalog) : language() === "ko" ? anchor.name : city;
      }
      return {
        name, localName, at, icon: "", grade: metric?.grade,
        value: metric?.value == null ? "—" :
          formatValue(metric.value, ["pm25", "pm10"].includes(pollutant) ? 0 : 3) + " " + pollutantUnit(pollutant),
        label: metric?.label || gradeLabel(data.units.airUnit, metric?.grade ?? null),
        regionalVisit: {
          kind: "air",
          reading: {
            region: localName, metric: pollutant, value: metric?.value ?? null, at: at ?? undefined,
            scope, city,
          },
        } satisfies RegionalVisit,
      };
    }
    const current = data.weather.find((row) => row.name.startsWith(name))?.current;
    const value = !current ? "—" : mode === "temperature"
      ? current.temperature === null ? "—" : `${formatValue(current.temperature)}°`
      : mode === "rain"
        ? current.precipitation === null ? "—" : `${amount(current.precipitation, data.units.precipitationUnit)} ${data.units.precipitationUnit}`
        : current.wind === null ? "—" :
          [windText(current.windDirection), `${formatValue(current.wind, 1)} ${data.units.windSpeedUnit}`].filter(Boolean).join(" ");
    return { name, localName, at: current?.at, icon: current?.icon, grade: null, label: current?.description, value };
  }) : [];
  function openRegion(row: (typeof rows)[number]) {
    const anchor = regionAnchor(row.name, air);
    if (!anchor) return;
    const saved = savedRegion(state.places, anchor);
    const view = air ? "air" : state.settings.startup === "daily" ? "daily" : "hourly";
    const regionalVisit: RegionalVisit | undefined = "regionalVisit" in row
      ? row.regionalVisit : tomorrow ? { kind: "forecast", date: koreanTomorrow() } : undefined;
    const options = {
      state: { regionalVisit, linkPlaceKind: saved ? "saved" : "catalog", airDetail: air ? pollutant : undefined },
    };
    if (saved || anchor.catalog) {
      const segment = saved ? placeSegment(state.places, addressSalt, saved.id) : anchor.catalog!.id;
      go(placePath(segment, view, air ? pollutant : null), options);
    } else {
      const params = new URLSearchParams({
        lat: String(anchor.latitude), lon: String(anchor.longitude), name: anchor.name,
        view, pollutant,
      });
      go("/loc?" + params, options);
    }
  }
  return (
    <>
      <PageTitle
        eyebrow={t("country.KR")}
        title={t(air ? "nav.nationAir" : "nav.nationWeather")}
        description={t("nation.description")}
      />
      <div className="view-tabs">
        {(air
          ? [
              ["pm25", t("pollutant.pm25")],
              ["pm10", t("pollutant.pm10")],
              ["o3", t("pollutant.o3")],
              ["no2", "NO₂"],
              ["so2", "SO₂"],
              ["co", "CO"],
            ]
          : [
              ["temperature", t("nation.tab.temperature")],
              ["rain", t("nation.tab.rain")],
              ["wind", t("nation.tab.wind")],
            ]
        ).map(([id, label]) => (
          <button
            key={id}
            className={(air ? pollutant : mode) === id ? "active" : ""}
            aria-pressed={(air ? pollutant : mode) === id}
            onClick={() => {
              if ((regionalMetrics as readonly string[]).includes(id)) setPollutant(id as Pollutant);
              else setMode(id);
            }}
          >
            {label}
          </button>
        ))}
      </div>
      {!air && (
        <div className="view-tabs" aria-label={t("nation.forecastDate")}>
          <button className={!tomorrow ? "active" : ""} aria-pressed={!tomorrow} onClick={() => setTomorrow(false)}>{t("nation.today")}</button>
          <button className={tomorrow ? "active" : ""} aria-pressed={tomorrow} onClick={() => setTomorrow(true)}>{t("nation.tomorrow")}</button>
        </div>
      )}
      {q.isPending ? (
        <Loading />
      ) : q.isError ? (
        <ErrorState error={q.error} retry={() => void q.refetch()} />
      ) : (
        <>
          {data?.mode === "demo" && (
            <div className="notice demo">{t("nation.demo")}</div>
          )}
          {rows.some((r) => isOld(r.at ?? null)) && (
            <div className="notice warning">{t("nation.stale")}</div>
          )}
          <div className="nation-grid">
            <section className="panel map-panel">
              <div className="map-canvas">
                <svg viewBox="0 0 500 670" aria-label={t("nation.mapLabel")}>
                  <path
                    d="M250 40L281 80 297 123 342 156 365 205 397 243 399 293 420 350 400 417 362 457 309 488 272 504 228 482 188 505 169 477 125 515 91 489 112 447 88 408 118 375 99 338 135 304 132 266 107 225 135 188 124 154 163 128 190 88Z"
                    fill="var(--map-fill)"
                    stroke="var(--line)"
                    strokeWidth="2"
                  />
                  <path
                    d="M56 595Q96 566 138 591Q138 619 66 626Z"
                    fill="var(--map-fill)"
                    stroke="var(--line)"
                  />
                  {rows.map((r) => {
                    const pos = mapPositions[r.name];
                    return pos ? (
                      <g
                        key={r.name}
                        transform={`translate(${pos[0]},${pos[1]})`}
                        className="region-action"
                        role="button"
                        tabIndex={0}
                        aria-label={t("nation.openRegion", { name: r.localName })}
                        onClick={() => openRegion(r)}
                        onKeyDown={(event) => {
                          if (event.key !== "Enter" && event.key !== " ") return;
                          event.preventDefault();
                          openRegion(r);
                        }}
                      >
                        <rect
                          x="-32"
                          y="-21"
                          width="68"
                          height="44"
                          rx="11"
                          fill="var(--panel)"
                          stroke="var(--line)"
                          className={
                            air
                              ? "map-grade " +
                                gradeClass(data!.units.airUnit, r.grade ?? null)
                              : undefined
                          }
                        />
                        {!air && r.icon && (
                          <g transform="translate(22,-34)">
                            <WeatherIcon icon={r.icon} size={20} />
                          </g>
                        )}
                        <text textAnchor="middle" y="-4" className="map-name">
                          {r.localName}
                        </text>
                        <text textAnchor="middle" y="13" className="map-value">
                          {r.value}
                        </text>
                      </g>
                    ) : null;
                  })}
                </svg>
              </div>
              <p className="hint">{t("nation.mapHint")}</p>
            </section>
            <section className="panel region-list">
              <SectionHead title={t("nation.listTitle")} />
              {!air && mode === "rain" && (
                <p className="hint">{t("nation.rainHint")}</p>
              )}
              {!observations?.length && <Empty title={t("nation.empty")} />}
              {!!observations?.length && rows.map((r) => (
                <button type="button" className="region-row region-action" key={r.name} onClick={() => openRegion(r)}
                  aria-label={t("nation.openRegion", { name: r.localName })}>
                  <span>
                    <strong>{r.localName}</strong>
                    {r.at && <Stamp at={r.at} zone="KST" />}
                    {"regionalVisit" in r && r.regionalVisit?.reading.scope && (
                      <small>{t(r.regionalVisit.reading.scope === "province-average" ?
                        "nation.provinceAverage" : "nation.representative", { name: r.regionalVisit.reading.city ?? r.localName })}</small>
                    )}
                  </span>
                  {air ? (
                    <span className={"grade " + gradeClass(data!.units.airUnit, r.grade ?? null)}>{r.label}</span>
                  ) : r.icon ? <WeatherIcon icon={r.icon} size={24} /> : <span />}
                  <b>{r.value}</b>
                  <ChevronRight size={16} aria-hidden="true" />
                </button>
              ))}
            </section>
          </div>
        </>
      )}
    </>
  );
}
function WarningImage({ bulletin: b }: { bulletin: WarningBulletin }) {
  return b.imageUrl ? (
    <a className="text-link" href={b.imageUrl} target="_blank" rel="noreferrer">
      {t("warnings.image")} <ArrowUpRight size={15} />
    </a>
  ) : null;
}

function Warnings() {
  const { state } = useApp();
  const units = warningUnitQuery(state.settings.units);
  const q = useQuery({
    queryKey: ["warnings", requestLocale(), units],
    queryFn: ({ signal }) =>
      api<{ mode: string; items: WarningBulletin[] }>("/warnings/KR?" + units, signal),
    staleTime: 180000,
  });
  const route = useLocation();
  // What the reader tapped (issue 2613, A1): its place in the answer it was tapped in and, when that whole answer
  // proves which notice it is, the raw fields that find the same notice in a later answer. A notice with a twin in
  // its own answer has no such fields and is read only from that answer. The words shown always come from the
  // answer in hand, so a change of language or units never leaves the earlier text on screen.
  const [selection, setSelection] = useState<{
    items: WarningBulletin[]; bulletin: number; section: number; row?: number; key?: WarningSelection;
  } | null>(null);
  const [lost, setLost] = useState(false);
  const [showList, setShowList] = useState(false);
  const items = q.data?.items;
  const picked = !selection || !items ? undefined
    : items === selection.items
      ? { bulletin: items[selection.bulletin], section: items[selection.bulletin].sections[selection.section], row: selection.row }
      : selection.key && resolveWarning(items, selection.key);
  // Another answer that does not hold the selection, or cannot prove it does: the list, never a similar notice.
  // Only a settled, successful answer decides that; a kept answer whose refresh is under way or failed does not.
  const gone = !!selection && !!items && !picked && !q.isFetching && !q.isError;
  useEffect(() => {
    if (!gone) return;
    setSelection(null);
    setLost(true);
  }, [gone]);
  const close = () => { setSelection(null); setLost(false); setShowList(true); };
  const open = (answer: WarningBulletin[], bulletin: number, section: number, row?: number) => {
    setLost(false);
    setShowList(true);
    setSelection({ items: answer, bulletin, section, row, key: tappedWarning(answer, bulletin, section, row) });
  };
  // The area a summary link names is a weaker request than a tap: it applies until the reader chooses or goes back.
  const hint = route.state?.warningArea;
  const matched = !showList && !selection && !lost && typeof hint === "string" ? items?.flatMap((bulletin) =>
    bulletin.sections.flatMap((section) =>
      section.areas.map((area) => ({ bulletin, section, area, weight: warningAreaWeight(hint, area) }))
        .filter(({ weight }) => weight > 0),
    ),
  ) : undefined;
  const detail = picked
    ? { bulletin: picked.bulletin, section: picked.section, area: picked.row === undefined ? undefined : picked.section.areas[picked.row] }
    : matched?.length === 1 && matched[0].weight === 1 ? matched[0] : undefined;
  // A failed request keeps the answer it had. That answer is not shown as the current notice: the page's error
  // state takes its place, with a retry and the way back.
  const failed = q.isError && (!!selection || !!detail);
  // The answer for the new language or units is on its way; the earlier one is not shown as current.
  const waiting = !!selection && !picked && (q.isPending || q.isFetching);
  if (failed || waiting) {
    return (
      <section className="panel bulletin" aria-label={t("nav.warnings")}>
        <div className="button-row">
          <button className="button" onClick={close}>{t("warnings.backToList")}</button>
        </div>
        {failed ? <ErrorState error={q.error} retry={() => void q.refetch()} /> : <Loading />}
      </section>
    );
  }
  if (detail) {
    return (
      <section className="panel bulletin" aria-label={t("nav.warnings")}>
        <div className="button-row">
          <button className="button" onClick={close}>{t("warnings.backToList")}</button>
          <button className="button" onClick={() => void q.refetch()}>{t("weather.refresh")}</button>
        </div>
        <h1>{coreText(detail.bulletin.name)}</h1>
        <Stamp at={detail.bulletin.announcement} label={t("warnings.announced")} timeZone="Asia/Seoul" />
        <p role="status">{t("warnings.unverified")}</p>
        <h2>{detail.section.title}</h2>
        {detail.area && <p><strong>{t("warnings.affectedArea")}</strong> · {detail.area}</p>}
        {detail.section.details.map((line, index) => <p key={index}>{line}</p>)}
        {detail.bulletin.note && <p className="bulletin-note">{t("warnings.note")}</p>}
        <p className="bulletin-text">{detail.bulletin.comment}</p>
        <WarningImage bulletin={detail.bulletin} />
      </section>
    );
  }
  return (
    <>
      <PageTitle
        eyebrow={t("warnings.eyebrow")}
        title={t("nav.warnings")}
        description={t("warnings.description")}
        action={<ExternalWeather />}
      />
      {q.isPending ? (
        <Loading />
      ) : q.isError ? (
        <ErrorState error={q.error} retry={() => void q.refetch()} />
      ) : (
        <>
          {q.data.mode === "demo" && (
            <div className="notice demo">{t("warnings.demo")}</div>
          )}
          {(lost || gone) && (
            <p className="notice" role="status">{t("warnings.selectionUnavailable")}</p>
          )}
          {q.data.items.length ? (
            q.data.items.map((b, at) => (
              <article className="panel bulletin" key={b.id}>
                <h2>{coreText(b.name)}</h2>
                <Stamp
                  at={b.announcement}
                  label={t("warnings.announced")}
                  timeZone="Asia/Seoul"
                />
                {isOld(b.announcement, 24) && (
                  <p className="warning-text">{t("warnings.stale")}</p>
                )}
                {b.sections.map((s, i) => (
                  <section key={i}>
                    <h3><button className="warning-action" onClick={() => open(q.data.items, at, i)}>{s.title}</button></h3>
                    {s.details.map((d, j) => (
                      <p key={j}><button className="warning-action" onClick={() => open(q.data.items, at, i, j)}>{d}</button></p>
                    ))}
                  </section>
                ))}
                {b.note && (
                  <p className="bulletin-note">{t("warnings.note")}</p>
                )}
                <p className="bulletin-text">{b.comment}</p>
                <WarningImage bulletin={b} />
              </article>
            ))
          ) : (
            <Empty title={t("warnings.empty.title")}>
              {t("warnings.empty.body")}
            </Empty>
          )}
        </>
      )}
    </>
  );
}
const unitLabel = (key: keyof Units) => t(`settings.unit.${key}`);
// Option values without a translated name (e.g. "hPa") are shown as is.
const unitNames: Record<string, MessageKey> = {
  bft: "settings.unitName.bft",
  kt: "settings.unitName.kt",
};
const unitName = (value: string) =>
  value in unitNames ? t(unitNames[value]) : standardName(value);
function SettingsPage() {
  const {
    state,
    setState,
    display,
    setDisplay,
    notify,
    capabilities,
    restartSalt,
    replacePlaces,
  } = useApp();
  const { confirm, dialog } = useConfirm();
  const upload = useRef<HTMLInputElement>(null);
  const importTrigger = useRef<HTMLButtonElement>(null);
  const queryClient = useQueryClient();
  async function clearData(invoker: HTMLButtonElement) {
    if (!(await confirm(t("settings.data.confirm"), invoker))) return;
    // Preferences, display, address salt (AD-11) and stored weather; success only when every removal is confirmed
    // (CODEX-3285-18). Either way the screen then shows what storage holds.
    let cleared = false;
    try {
      cleared = await clearLocalData(localStorage);
    } catch {
      /* Storage unavailable. */
    }
    queryClient.removeQueries({ queryKey: ["stored-weather"] });
    // Every path reports the result (CODEX-3285-25).
    notify(t(cleared ? "settings.data.cleared" : "settings.data.clearFailed"));
    try {
      const storage = localStorage;
      storage.getItem(STATE_KEY); // Throws when storage cannot be read: the screen then stays as it is.
      setState(restoreState(storage));
      setDisplay(restoreDisplay(storage));
    } catch {
      /* Unreadable storage: keep the screen. */
    }
    // A cleared salt is created again; one that survived stays.
    restartSalt();
  }
  const settings = state.settings;
  function exportData() {
    const safe = {
      ...state,
      places: state.places.filter((p) => !p.current),
      selectedId: null,
      display,
    };
    const blob = new Blob([JSON.stringify(safe, null, 2)], {
        type: "application/json",
      }),
      url = URL.createObjectURL(blob),
      a = document.createElement("a");
    a.href = url;
    a.download = "todayweather-locations.json";
    a.click();
    URL.revokeObjectURL(url);
  }
  async function importData(file?: File) {
    if (!file) return;
    const invoker = importTrigger.current;
    try {
      if (file.size > 100000) throw Error(t("settings.import.tooLarge"));
      const raw = await file.text(),
        parsed = JSON.parse(raw);
      if (parsed.version !== 1 || !Array.isArray(parsed.places))
        throw Error(t("settings.import.invalid"));
      const imported = restoreState({ getItem: () => raw });
      if (
        !(await confirm(
          t("settings.import.confirm", {
            current: state.places.length,
            imported: imported.places.length,
          }),
          invoker,
        ))
      ) {
        notify(t("settings.import.cancelled"));
      } else {
        // The backup has no key or salt; an imported coordinate place resolves with this browser's salt (AD-7).
        const importedDisplay = parsed.display
          ? validateDisplay(parsed.display)
          : restoreDisplay({
              getItem: (key) => (key === STATE_KEY ? raw : null),
            });
        // Applied, and the stored weather of dropped places deleted, only once the preferences are confirmed;
        // otherwise the list and the snapshots stay and the storage notice shows (CODEX-3285-6).
        if (await replacePlaces(imported, importedDisplay))
          notify(t("settings.import.done"));
      }
    } catch (e) {
      notify((e as Error).message);
    }
    if (upload.current) upload.current.value = "";
  }
  return (
    <>
      {dialog}
      <PageTitle
        eyebrow={t("settings.eyebrow")}
        title={t("settings.title")}
        description={t("settings.description")}
      />
      <div className="settings-grid">
        <section className="panel">
          <SectionHead title={t("settings.units.title")} />
          {Object.keys(UNIT_OPTIONS).map((k) => {
            const key = k as keyof Units;
            return (
              <label className="setting-row" key={key}>
                <span>{unitLabel(key)}</span>
                <select
                  value={settings.units[key]}
                  onChange={(e) =>
                    setState((s) => ({
                      ...s,
                      settings: {
                        ...s.settings,
                        units: { ...s.settings.units, [key]: e.target.value },
                        // An explicit choice is never replaced by a default.
                        userUnits: [
                          ...s.settings.userUnits.filter((k) => k !== key),
                          key,
                        ],
                      },
                    }))
                  }
                >
                  {UNIT_OPTIONS[key].map((v) => (
                    <option
                      key={v}
                      value={v}
                      disabled={
                        key === "airUnit" &&
                        capabilities?.mode === "demo" &&
                        v !== "airkorea"
                      }
                    >
                      {unitName(v)}
                    </option>
                  ))}
                </select>
              </label>
            );
          })}
          {capabilities?.mode === "demo" && (
            <p className="hint">{t("settings.units.demo")}</p>
          )}
        </section>
        <div>
          <section className="panel">
            <SectionHead title={t("settings.display.title")} />
            <label className="setting-row">
              <span>{t("settings.language")}</span>
              <select
                value={settings.language ?? ""}
                onChange={(e) => {
                  const language = isLanguage(e.target.value)
                    ? e.target.value
                    : null;
                  setState((s) => ({
                    ...s,
                    settings: { ...s.settings, language },
                  }));
                }}
              >
                <option value="">
                  {t("settings.languageAuto", {
                    language:
                      LANGUAGE_NAMES[detectLanguage(navigator.languages ?? [])],
                  })}
                </option>
                {LANGUAGES.map((code) => (
                  <option key={code} value={code} lang={code}>
                    {LANGUAGE_NAMES[code]}
                  </option>
                ))}
              </select>
            </label>
            <p className="hint">{t("settings.languageHint")}</p>
            <fieldset className="display-options">
              <legend>{t("display.appearance")}</legend>
              {(["system", "light", "dark"] as const).map((value) => (
                <label key={value}>
                  <input
                    type="radio"
                    name="appearance"
                    value={value}
                    checked={display.appearance === value}
                    onChange={() =>
                      setDisplay((d) => ({ ...d, appearance: value }))
                    }
                  />
                  {t(`display.${value}`)}
                </label>
              ))}
            </fieldset>
            <label className="setting-row">
              <span>{t("display.hero")}</span>
              <select
                value={display.heroStyle}
                onChange={(e) =>
                  setDisplay((d) => ({
                    ...d,
                    heroStyle: e.target.value as typeof d.heroStyle,
                  }))
                }
              >
                {(["sky", "plain", "classic"] as const).map((v) => (
                  <option key={v} value={v}>
                    {t(`display.${v}`)}
                  </option>
                ))}
              </select>
            </label>
            <label className="setting-row">
              <span>{t("display.textScale")}</span>
              <select
                value={display.textScale}
                onChange={(e) =>
                  setDisplay((d) => ({
                    ...d,
                    textScale: Number(e.target.value) as typeof d.textScale,
                  }))
                }
              >
                {[0.9, 1, 1.15, 1.3].map((v) => (
                  <option key={v} value={v}>
                    {Math.round(v * 100)}%
                  </option>
                ))}
              </select>
            </label>
            <label className="setting-row">
              <span>{t("display.motion")}</span>
              <input
                type="checkbox"
                checked={display.motion}
                onChange={(e) =>
                  setDisplay((d) => ({ ...d, motion: e.target.checked }))
                }
              />
            </label>
            <label className="setting-row">
              <span>{t("settings.startup.label")}</span>
              <select
                value={settings.startup === "overview" ? "overview" : resolveStartupTab(settings.startup, deviceRegion())}
                onChange={(e) =>
                  setState((s) => ({
                    ...s,
                    settings: {
                      ...s.settings,
                      startup: e.target.value as typeof settings.startup,
                    },
                  }))
                }
              >
                {(
                  ["hourly", "daily", "air", "overview", "locations"] as const
                ).filter((v) => v === "overview" || shellCapabilities(deviceRegion()).startupOptions.includes(v)).map((v) => (
                  <option key={v} value={v}>
                    {t(`settings.startup.${v}`)}
                  </option>
                ))}
              </select>
            </label>
            <label className="setting-row">
              <span>{t("settings.refresh.label")}</span>
              <select
                value={settings.refreshMinutes}
                onChange={(e) =>
                  setState((s) => ({
                    ...s,
                    settings: {
                      ...s.settings,
                      refreshMinutes: +e.target.value,
                    },
                  }))
                }
              >
                {[0, 30, 60, 180, 360, 720].map((m) => (
                  <option key={m} value={m}>
                    {m === 0
                      ? t("settings.refresh.manual")
                      : m < 60
                        ? t("settings.refresh.minutes", { minutes: m })
                        : t("settings.refresh.hours", { hours: m / 60 })}
                  </option>
                ))}
              </select>
            </label>
            <p className="hint">{t("settings.refresh.hint")}</p>
          </section>
          <section className="panel">
            <SectionHead title={t("settings.backup.title")} />
            <p className="muted-text">{t("settings.backup.hint")}</p>
            <div className="button-row">
              <button className="button" onClick={exportData}>
                <Download size={16} /> {t("settings.backup.export")}
              </button>
              <button
                className="button"
                ref={importTrigger}
                onClick={() => upload.current?.click()}
              >
                <Upload size={16} /> {t("settings.backup.import")}
              </button>
              <input
                ref={upload}
                type="file"
                hidden
                accept="application/json"
                onChange={(e) => void importData(e.target.files?.[0])}
              />
            </div>
          </section>
          <section className="panel">
            <SectionHead title={t("settings.data.title")} />
            <p className="muted-text">{t("settings.data.hint")}</p>
            <button
              className="button"
              onClick={(event) => void clearData(event.currentTarget)}
            >
              <Trash2 size={16} /> {t("settings.data.clear")}
            </button>
          </section>
        </div>
      </div>
      <section className="panel">
        <SectionHead title={t("settings.service.title")} />
        <AdPrivacyChoices />
        <AdvertisingPrivacy />
        <div className="button-row">
          <AppLink className="text-link" to="/help">
            {t("settings.service.privacy")} <ChevronRight size={15} />
          </AppLink>
          <AppLink className="text-link" to="/membership">
            {t("settings.service.pricing")} <ChevronRight size={15} />
          </AppLink>
          <a
            className="text-link"
            href="https://github.com/WizardFactory/TodayWeather/issues"
            target="_blank"
            rel="noreferrer"
          >
            {t("settings.service.report")} <ArrowUpRight size={15} />
          </a>
        </div>
      </section>
    </>
  );
}
function AdvertisingPrivacy() {
  const locale = useLanguage();
  return (
    <>
      <p>{t("privacy.ads.body")}</p>
      {AD_SETTINGS && <p>{t("privacy.ads.row")}</p>}
      <div className="button-row">
        <a className="text-link" href={GOOGLE_ADS_SETTINGS} rel="noreferrer">
          {t("privacy.ads.settings")}
        </a>
        <a className="text-link" href={policyUrl(locale)} rel="noreferrer">
          {t("privacy.policy")}
        </a>
      </div>
    </>
  );
}

function Help() {
  return (
    <>
      <PageTitle
        eyebrow={t("help.eyebrow")}
        title={t("help.title")}
        description={t("help.description")}
      />
      <section className="panel prose" id="install">
        <h2>{t("help.install.title")}</h2>
        <p>{t("help.install.body")}</p>
        <h2>{t("help.privacy.title")}</h2>
        <p>{t("help.privacy.body")}</p>
        <AdvertisingPrivacy />
        <h2>{t("help.offline.title")}</h2>
        <p>{t("help.offline.body")}</p>
        <h2>{t("help.notifications.title")}</h2>
        <p>{t("help.notifications.body")}</p>
        <p>{t("help.notifications.app")}</p>
        <h2>{t("help.skyTheme.title")}</h2>
        <p>{t("help.skyTheme.body")}</p>
        <h2 id="units">{t("help.units.title")}</h2>
        <p>{t("help.units.body")}</p>
        <h2>{t("help.sources.title")}</h2>
        <p>
          {t("help.sources.body", {
            source: airSource(),
            disclaimer: airDisclaimer(),
          })}
        </p>
        <p>{t("help.sources.air")}</p>
        <p>{forecastDescription("kaq")}</p>
        <p>{t("help.sources.precipitation")}</p>
        <ExternalWeather />
        <h2>{t("help.accessibility.title")}</h2>
        <p>{t("help.accessibility.body")}</p>
        <a
          href="https://earth.nullschool.net/"
          target="_blank"
          rel="noreferrer"
          className="text-link"
        >
          {t("help.windMap")} <ArrowUpRight size={15} />
        </a>
      </section>
    </>
  );
}
function Membership() {
  return (
    <>
      <PageTitle
        title={t("membership.title")}
        description={t("membership.description")}
      />
      <section className="panel prose">
        <ShieldCheck size={36} />
        <h2>{t("membership.heading")}</h2>
        <p>{t("membership.body")}</p>
        <p>{t("membership.future")}</p>
      </section>
    </>
  );
}
