import {
  useCallback,
  useEffect,
  type ComponentProps,
  type MouseEvent,
} from "react";
import { Link, NavLink, useNavigate } from "react-router-dom";
import { addressOf, cleanAddress } from "./addresses";

/*
 * The one navigation helper (#3277 spec AD-9, AD-13). Every link and programmatic navigation of the app goes
 * through it; `web/test/navigation-source.test.ts` fails when another module navigates by other means.
 *
 * A document is clean when the address it was loaded with is clean. In-document navigation happens only between
 * addresses of the document's own kind; every other move loads a document (`location.assign`, or `location.replace`
 * for a redirect), so a clean document's history holds clean addresses only.
 *
 * A move the app makes by loading a document hands its in-app context to the next document once, through
 * sessionStorage: that it was an in-app navigation (focus moves to the page, CODEX-3285-8), a notice to show
 * (CODEX-3285-7) and the router state (the landing's saved or catalog place, a help section; CODEX-3285-4, -5).
 */

let clean: boolean | undefined;
const HANDOVER = "tw.web.v1.navigation";
export type Notice = "listFull" | "storage";
export type Arrival = { focus?: boolean; notice?: Notice };
type Handover = Arrival & { to: string; state?: unknown };
let arrival: Arrival = {};

/**
 * Decided once, at startup, before the router exists: whether the document is clean, and what the app handed over
 * from the document that loaded this one. Later calls change nothing.
 */
export function startDocument(win: Window = window): boolean {
  if (clean !== undefined) return clean;
  clean = cleanAddress(addressOf(win.location));
  let handover: Handover | undefined;
  try {
    handover = JSON.parse(win.sessionStorage.getItem(HANDOVER) ?? "null") ?? undefined;
    win.sessionStorage.removeItem(HANDOVER);
  } catch {
    /* Nothing was handed over. */
  }
  // Only for the address it was written for: a reload, a typed address or Back is not an in-app move.
  if (handover && handover.to === win.location.href) {
    arrival = { focus: handover.focus, notice: handover.notice };
    if (handover.state !== undefined && !win.history.state?.usr)
      win.history.replaceState(
        { usr: handover.state, key: Math.random().toString(36).slice(2, 10), idx: 0 },
        "",
      );
  }
  return clean;
}

export const documentClean = () => clean === true;
/** What the app handed over to this document when it loaded it (empty for any other load). */
export const arrived = (): Arrival => arrival;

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
  state?: unknown;
  /** An in-app move: the next document moves focus to the page as in-document navigation does. */
  focus?: boolean;
  notice?: Notice;
};

function loadDocument(to: string, { replace = false, state, focus = true, notice }: GoOptions) {
  const href = new URL(to, window.location.href).href;
  try {
    window.sessionStorage.setItem(
      HANDOVER,
      JSON.stringify({ to: href, focus, notice, state } satisfies Handover),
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
      if (staysInDocument(to))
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

/**
 * Whether the service worker that controls this page answers navigations with a shell that resolves `s_<key>`
 * addresses (CODEX-3285-9). Offline, a document load is answered from the controlling worker's cached shell; a worker
 * from before this change neither knows the message nor such a shell. No controller: no older shell can answer.
 */
export function controllerKnowsKeys(
  container: ServiceWorkerContainer | undefined = globalThis.navigator?.serviceWorker,
  timeout = 1500,
): Promise<boolean> {
  const controller = container?.controller;
  if (!controller) return Promise.resolve(true);
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    const timer = setTimeout(() => resolve(false), timeout);
    channel.port1.onmessage = (event) => {
      clearTimeout(timer);
      channel.port1.close();
      resolve(event.data === true);
    };
    try {
      controller.postMessage({ type: "PLACE_KEYS" }, [channel.port2]);
    } catch {
      clearTimeout(timer);
      resolve(false);
    }
  });
}
