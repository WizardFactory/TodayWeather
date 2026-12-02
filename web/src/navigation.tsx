import { useCallback, useEffect, type ComponentProps } from "react";
import { Link, NavLink, useNavigate } from "react-router-dom";
import { cleanAddress } from "./addresses";

/*
 * The one navigation helper (#3277 spec AD-9, AD-13). Every link and programmatic navigation of the app goes
 * through it; `web/test/navigation-source.test.ts` fails when another module uses the router's navigation functions.
 *
 * A document is clean when the address it was loaded with is clean. In-document navigation happens only between
 * addresses of the document's own kind; every other move loads a document (`location.assign`, or `location.replace`
 * for a redirect), so a clean document's history holds clean addresses only.
 */

let clean: boolean | undefined;

/** The address of a location as `cleanAddress` reads it. */
export const addressOf = (location: Pick<Location, "pathname" | "search" | "hash">) =>
  location.pathname + location.search + location.hash;

/** Decided once, at startup, before the first render; later calls do not change it. */
export function startDocument(address: string): boolean {
  clean ??= cleanAddress(address);
  return clean;
}

export const documentClean = () => clean === true;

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

export type GoOptions = { replace?: boolean; state?: unknown };

/** Programmatic navigation: in-document within one kind of address, a document load otherwise. */
export function useGo() {
  const navigate = useNavigate();
  return useCallback(
    (to: string, { replace = false, state }: GoOptions = {}) => {
      if (staysInDocument(to)) navigate(to, { replace, state });
      else if (replace) window.location.replace(to);
      else window.location.assign(to);
    },
    [navigate],
  );
}

/** A redirect (the router's `<Navigate replace>`), through the same rule. */
export function Redirect({ to, state }: { to: string; state?: unknown }) {
  const go = useGo();
  useEffect(() => {
    go(to, { replace: true, state });
  }, [to]);
  return null;
}

type To = { to: string };

/** An in-app link; the browser loads a document when the target is of the other kind. */
export function AppLink({
  to,
  ...props
}: Omit<ComponentProps<typeof Link>, "to" | "reloadDocument"> & To) {
  return <Link to={to} reloadDocument={!staysInDocument(to)} {...props} />;
}

/** A navigation item with the router's active state, through the same rule. */
export function NavItem({
  to,
  ...props
}: Omit<ComponentProps<typeof NavLink>, "to" | "reloadDocument"> & To) {
  return <NavLink to={to} reloadDocument={!staysInDocument(to)} {...props} />;
}
