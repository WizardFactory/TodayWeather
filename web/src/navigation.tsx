import {
  useCallback,
  useEffect,
  type ComponentProps,
  type MouseEvent,
} from "react";
import { Link, NavLink, useLocation, useNavigate, useNavigationType } from "react-router-dom";
import { addressOf, cleanAddress } from "./addresses";
import { POLLUTANTS, type Pollutant } from "@todayweather/core";
import type { RegionalVisit } from "./regional-navigation";

/*
 * The one navigation helper (#3277 spec AD-9, AD-13). Every link and programmatic navigation of the app goes
 * through it; `web/test/navigation-source.test.ts` fails when another module navigates by other means.
 *
 * A document is clean when the address it was loaded with is clean. In-document navigation happens only between
 * addresses of the document's own kind; every other move loads a document (`location.assign`, or `location.replace`
 * for a redirect), so a clean document's history holds clean addresses only.
 *
 * A move the app makes by loading a document hands presentation state to the next document once, through
 * sessionStorage: that it was an in-app navigation (focus moves to the page, CODEX-3285-8), a notice to show
 * (CODEX-3285-7) a help section to scroll to (CODEX-3285-4), or a pollutant to show after an Air redirect (#3310). It never decides which place opens: that follows
 * from the address alone, so a cancelled navigation can at worst move focus or show a notice once (CODEX-3285-16, -21).
 */

let clean: boolean | undefined;
let directDocumentArrival = false;
const HANDOVER = "tw.web.v1.navigation";
export type Notice = "listFull" | "storage";
export type Arrival = {
  focus?: boolean; notice?: Notice; section?: string; airDetail?: Pollutant; regionalVisit?: RegionalVisit;
};
const airDetailOf = (value: unknown) => POLLUTANTS.find((code) => code === value);
let activeRoute: string | undefined;
const endedAirEntries = new Set<string>();

export function endAirEntry(key: string) {
  endedAirEntries.add(key);
}

export function trackAirEntryRoute(key: string) {
  if (activeRoute !== undefined && activeRoute !== key) endAirEntry(activeRoute);
  activeRoute = key;
}

export function useAirEntry(direct?: Pollutant): Pollutant | undefined {
  const route = useLocation();
  const navigation = useNavigationType();
  if (endedAirEntries.has(route.key)) return;
  if (navigation !== "POP") return airDetailOf(route.state?.airDetail);
  // A completed handover belongs to this document once. Router state restored
  // by Back, Forward or a reload is ordinary navigation.
  if (route.key !== "default" || (activeRoute !== undefined && activeRoute !== route.key)) return;
  const entry = arrived().airDetail;
  return entry ?? (directDocumentArrival ? direct : undefined);
}
type Handover = Arrival & { to: string; at: number };
let arrival: Arrival = {};
/** A hand-over older than this belongs to a navigation that never arrived (cancelled or failed). */
export const HANDOVER_MAX_AGE = 10_000;

/**
 * The hand-over this document may use: written for exactly this address, less than ten seconds ago. Anything else
 * (a reload, a typed address, Back, or a later direct visit after a cancelled or failed navigation) gets none
 * (CODEX-3285-16).
 */
export function acceptHandover(raw: string | null, href: string, now: number): Handover | undefined {
  try {
    const value = JSON.parse(raw ?? "null");
    if (
      value &&
      typeof value === "object" &&
      value.to === href &&
      typeof value.at === "number" &&
      now - value.at >= 0 &&
      now - value.at < HANDOVER_MAX_AGE
    )
      return value as Handover;
  } catch {
    /* Not a hand-over. */
  }
}

/**
 * Decided once, at startup, before the router exists: whether the document is clean, and what the app handed over
 * from the document that loaded this one. Every start reads and deletes the hand-over. Later calls change nothing.
 */
export function startDocument(win: Window = window): boolean {
  if (clean !== undefined) return clean;
  clean = cleanAddress(addressOf(win.location));
  const navigation = win.performance?.getEntriesByType?.("navigation")[0] as PerformanceNavigationTiming | undefined;
  // Before the router assigns its state, a new document entry has no history state.
  // This fallback also works when a browser does not expose navigation timing.
  directDocumentArrival = navigation ? navigation.type === "navigate" : win.history?.state == null;
  let raw: string | null = null;
  try {
    raw = win.sessionStorage.getItem(HANDOVER);
    win.sessionStorage.removeItem(HANDOVER);
  } catch {
    /* Nothing was handed over. */
  }
  const handover = acceptHandover(raw, win.location.href, Date.now());
  if (handover) {
    directDocumentArrival = false;
    arrival = {
      focus: handover.focus === true,
      notice: handover.notice === "listFull" || handover.notice === "storage" ? handover.notice : undefined,
      section: typeof handover.section === "string" ? handover.section : undefined,
      airDetail: airDetailOf(handover.airDetail),
      regionalVisit: handover.regionalVisit,
    };
  }
  return clean;
}

export const documentClean = () => clean === true;
/** What the app handed over to this document when it loaded it (empty for any other load). */
export const arrived = (): Arrival => arrival;
export function takeRegionalArrival() {
  const visit = arrival.regionalVisit;
  delete arrival.regionalVisit;
  return visit;
}

/** Whether a move to `to` (an absolute in-app address) stays in this document. */
export const staysInDocument = (to: string) => cleanAddress(to) === documentClean();

/**
 * AD-13: the reader typed into the address bar of a clean document so that only the fragment changed. The new
 * address is loaded as a new document at once; the router never sees the change. Register before the router.
 */
export function watchAddress(win: Window = window) {
  const check = (event: Event) => {
    if (!documentClean() || cleanAddress(addressOf(win.location))) return;
    event.stopImmediatePropagation();
    win.location.reload();
  };
  win.addEventListener("hashchange", check);
  win.addEventListener("popstate", check);
}

export type GoOptions = {
  replace?: boolean;
  /** Reload even if the target belongs to the same document kind. */
  reload?: boolean;
  state?: unknown;
  /** An in-app move: the next document moves focus to the page as in-document navigation does. */
  focus?: boolean;
  notice?: Notice;
};

function loadDocument(to: string, { replace = false, state, focus = true, notice }: GoOptions) {
  const href = new URL(to, window.location.href).href;
  // Only presentation goes along; the router state stays behind.
  const presentation = state as { section?: unknown; airDetail?: unknown; regionalVisit?: RegionalVisit } | null | undefined;
  const section = typeof presentation?.section === "string" ? presentation.section : undefined;
  const airDetail = airDetailOf(presentation?.airDetail);
  const regionalVisit = presentation?.regionalVisit;
  try {
    window.sessionStorage.setItem(
      HANDOVER,
      JSON.stringify({ to: href, at: Date.now(), focus, notice, section, airDetail, regionalVisit } satisfies Handover),
    );
  } catch {
    /* The next document starts like a direct load. */
  }
  if (replace) window.location.replace(href);
  else window.location.assign(href);
}

/** Programmatic navigation: in-document within one kind of address, a document load otherwise. */
export function useGo() {
  const navigate = useNavigate();
  return useCallback(
    (to: string, options: GoOptions = {}) => {
      if (!options.reload && staysInDocument(to))
        navigate(to, { replace: options.replace, state: options.state });
      else loadDocument(to, options);
    },
    [navigate],
  );
}

/** A redirect made while rendering (the router's `<Navigate replace>`): not a move the reader made. */
export function Redirect({ to, state }: { to: string; state?: unknown }) {
  const go = useGo();
  useEffect(() => {
    go(to, { replace: true, state, focus: false });
  }, [to]);
  return null;
}

/** External agency/map links cannot bypass the in-app document boundary. */
export function ExternalLink({ url, ...props }: Omit<ComponentProps<"a">, "href" | "target" | "rel"> & { url: string }) {
  const target = new URL(url);
  if (!["https:", "http:"].includes(target.protocol) || target.origin === window.location.origin)
    return null;
  return <a {...props} href={target.href} target="_blank" rel="noreferrer" />;
}

type To = { to: string };
const plainClick = (e: MouseEvent<HTMLAnchorElement>) =>
  e.button === 0 && !e.metaKey && !e.altKey && !e.ctrlKey && !e.shiftKey;

/** Load the other kind of address through `loadDocument`, so the next document gets the hand-over. */
function crossing(to: string, state: unknown, onClick?: (e: MouseEvent<HTMLAnchorElement>) => void) {
  return (e: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(e);
    if (e.defaultPrevented || staysInDocument(to) || !plainClick(e)) return;
    e.preventDefault();
    loadDocument(to, { state });
  };
}

/** An in-app link; a target of the other kind loads a document (a new tab is the browser's own load). */
export function AppLink({
  to,
  onClick,
  ...props
}: Omit<ComponentProps<typeof Link>, "to" | "reloadDocument"> & To) {
  return (
    <Link
      to={to}
      reloadDocument={!staysInDocument(to)}
      onClick={crossing(to, props.state, onClick)}
      {...props}
    />
  );
}

/** A navigation item with the router's active state, through the same rule. */
export function NavItem({
  to,
  onClick,
  ...props
}: Omit<ComponentProps<typeof NavLink>, "to" | "reloadDocument"> & To) {
  return (
    <NavLink
      to={to}
      reloadDocument={!staysInDocument(to)}
      onClick={crossing(to, props.state, onClick)}
      {...props}
    />
  );
}

/** Workers confirmed in this window to answer `PLACE_KEYS` (#3426). */
const confirmedWorkers = new WeakSet<ServiceWorker>();
/** In-flight pre-confirmation probes so one worker is not queried redundantly. */
const pendingProbes = new WeakMap<ServiceWorker, Promise<boolean>>();
/** Containers already listening for proactive `PLACE_KEYS` announcements from activating workers. */
const listenedContainers = new WeakSet<ServiceWorkerContainer>();

function sourceWorker(event: Event): ServiceWorker | null {
  const { data, source } = event as MessageEvent;
  if (
    data?.type === "PLACE_KEYS" &&
    source &&
    typeof (source as ServiceWorker).postMessage === "function"
  )
    return source as ServiceWorker;
  return null;
}

function recordWorkerAnnouncement(event: Event) {
  const worker = sourceWorker(event);
  if (worker) confirmedWorkers.add(worker);
}

/**
 * Listen for proactive `PLACE_KEYS` announcements from activating workers before they call `clients.claim()`,
 * so a newly claiming worker of this build is already confirmed when `controllerchange` fires (#3426).
 */
function listenForWorkerAnnouncements(container: ServiceWorkerContainer | undefined) {
  if (!container || listenedContainers.has(container) || typeof container.addEventListener !== "function")
    return;
  listenedContainers.add(container);
  container.addEventListener("message", recordWorkerAnnouncement);
  container.startMessages?.();
}

/**
 * Ask a specific service worker whether its shell resolves `s_<key>` addresses.
 * Records a confirmed worker so a subsequent `controllerchange` to it does not transiently withdraw `s_<key>` (#3426).
 */
export function workerKnowsKeys(
  worker: ServiceWorker | null | undefined,
  timeout = 1500,
): Promise<boolean> {
  if (!worker) return Promise.resolve(true);
  if (confirmedWorkers.has(worker)) return Promise.resolve(true);
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    const finish = (ok: boolean) => {
      clearTimeout(timer);
      channel.port1.onmessage = null;
      channel.port1.close();
      if (ok) confirmedWorkers.add(worker);
      resolve(ok);
    };
    const timer = setTimeout(() => finish(false), timeout);
    channel.port1.onmessage = (event) => finish(event.data === true);
    try {
      worker.postMessage({ type: "PLACE_KEYS" }, [channel.port2]);
    } catch {
      channel.port2.close();
      finish(false);
    }
  });
}

/**
 * Pre-confirm an installing, waiting or active worker before it claims control (#3426).
 * Deduplicates concurrent probes for the same worker and ignores redundant workers.
 */
export function confirmWorker(
  worker: ServiceWorker | null | undefined,
  timeout = 1500,
): Promise<boolean> {
  if (!worker || worker.state === "redundant") return Promise.resolve(false);
  if (confirmedWorkers.has(worker)) return Promise.resolve(true);
  const existing = pendingProbes.get(worker);
  if (existing) return existing;
  const probe = workerKnowsKeys(worker, timeout)
    .catch(() => false)
    .finally(() => {
      if (pendingProbes.get(worker) === probe) pendingProbes.delete(worker);
    });
  pendingProbes.set(worker, probe);
  return probe;
}

/**
 * Whether the service worker that controls this page answers navigations with a shell that resolves `s_<key>`
 * addresses (CODEX-3285-9). Offline, a document load is answered from the controlling worker's cached shell; a worker
 * from before this change neither knows the message nor such a shell. No controller: no older shell can answer.
 */
export function controllerKnowsKeys(
  container: ServiceWorkerContainer | undefined = globalThis.navigator?.serviceWorker,
  timeout = 1500,
): Promise<boolean> {
  return workerKnowsKeys(container?.controller, timeout);
}

/**
 * Report whether the current controlling worker knows `s_<key>` addresses, now and whenever another worker takes
 * control (CODEX-3285-17). A change to an unconfirmed controller reports `false` at once (or `true` when no worker
 * controls the page) and starts a new check; a worker already confirmed via `PLACE_KEYS` keeps `true` without
 * flickering `false` (#3426). An answer is applied only while it is the latest check and its worker still controls
 * the page. Returns a function that stops watching.
 */
export function watchController(
  container: ServiceWorkerContainer | undefined,
  report: (knowsKeys: boolean) => void,
  timeout?: number,
  /** The controller the start already confirmed (`startController`); it is not asked again. */
  confirmed?: ServiceWorker | null,
): () => void {
  if (!container) {
    report(true);
    return () => undefined;
  }
  listenForWorkerAnnouncements(container);
  let generation = 0;
  let live = true;
  let first = true;
  const check = () => {
    const current = ++generation;
    const controller = container.controller;
    const known = !!controller && (confirmedWorkers.has(controller) || (first && controller === confirmed));
    first = false;
    if (known) {
      confirmedWorkers.add(controller);
      report(true);
      return;
    }
    report(!controller);
    if (!controller) return;
    void workerKnowsKeys(controller, timeout).then((ok) => {
      if (live && current === generation && container.controller === controller) report(ok);
    });
  };
  const onMessage = (event: Event) => {
    const worker = sourceWorker(event);
    if (!worker) return;
    confirmedWorkers.add(worker);
    if (live && container.controller === worker) {
      ++generation;
      report(true);
    }
  };
  check();
  container.addEventListener("controllerchange", check);
  container.addEventListener("message", onMessage);
  return () => {
    live = false;
    container.removeEventListener("controllerchange", check);
    container.removeEventListener("message", onMessage);
  };
}

/** How long the start waits for the controlling worker's answer before the first render. */
export const START_CHECK_TIMEOUT = 300;
export type ControllerAtStart = { controller: ServiceWorker | null; knowsKeys: boolean };
/**
 * Decided before the first render, like the salt: whether the worker controlling this page knows `s_<key>` addresses,
 * so a fresh document names a saved coordinate place by its `s_` address at once instead of going through its `p_`
 * address first. No controller: yes. No answer within the bound, or an error: not confirmed, so `p_` addresses stay and
 * `watchController` asks again after the first render.
 */
export async function startController(
  container: ServiceWorkerContainer | undefined = globalThis.navigator?.serviceWorker,
  timeout = START_CHECK_TIMEOUT,
): Promise<ControllerAtStart> {
  listenForWorkerAnnouncements(container);
  const controller = container?.controller ?? null;
  if (!controller) return { controller, knowsKeys: true };
  const knowsKeys = await workerKnowsKeys(controller, timeout).catch(() => false);
  return { controller, knowsKeys: knowsKeys && container?.controller === controller };
}

/**
 * At the first render: `s_<key>` addresses only when no worker controls the page now, or when the worker in control is
 * the one the start confirmed or already confirmed via `PLACE_KEYS`. A worker that took control after that answer
 * without confirming is not confirmed (CODEX-3285-35); the returned `confirmed` worker is the one `watchController`
 * does not ask again.
 */
export function knowsKeysAtRender(
  start: ControllerAtStart | undefined,
  container: ServiceWorkerContainer | undefined = globalThis.navigator?.serviceWorker,
): { knowsKeys: boolean; confirmed: ServiceWorker | null } {
  const current = container?.controller ?? null;
  if (!current) return { knowsKeys: true, confirmed: null };
  return (start?.knowsKeys && start.controller === current) || confirmedWorkers.has(current)
    ? { knowsKeys: true, confirmed: current }
    : { knowsKeys: false, confirmed: null };
}
