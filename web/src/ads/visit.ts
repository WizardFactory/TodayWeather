import { useLayoutEffect, useSyncExternalStore } from "react";
import { pathSegments } from "../addresses";

/**
 * Visits (#3277 spec "Requests"). A visit is the time the app stays on one page: the placement and its place
 * (`weather` + place, `air` + place, `places`). The route shell reports every route change; the slot component only
 * reads, so a slot that disappears and returns is still in the same visit.
 *
 * States: `idle` (no request yet), `requested` (the one request of the visit was made, RQ-3) and `closed` (after the
 * request the content condition ended, RQ-9: the slot is gone for the rest of the visit).
 */
export type VisitState = "idle" | "requested" | "closed";
export type Visit = { readonly id: number; readonly page: string; state: VisitState };

/**
 * The page a path belongs to: the weather views of one place are one page (RQ-4), the air page of a place another, and
 * every other path is its own page, so leaving for a page without a slot ends the visit (RQ-5).
 */
export function pageOf(pathname: string): string {
  // Each segment decoded once, as the router and the slot table read it (CODEX-3296-1); a malformed escape is its own
  // page.
  const segments = pathSegments(pathname);
  if (!segments) return "raw:" + pathname;
  if (segments[0] === "weather" && segments.length === 3) return `weather/${segments[1]}`;
  if (segments[0] === "air" && segments.length === 2) return `air/${segments[1]}`;
  if (segments[0] === "locations" && segments.length === 1) return "places";
  return "page:/" + segments.join("/");
}

export function createVisits() {
  let current: Visit | null = null;
  let next = 1;
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((listener) => listener());
  const live = (visit: Visit) => visit === current;
  return {
    current: () => current,
    /** The route shell reports a route; another page starts a new visit (RQ-5). */
    report(pathname: string): Visit {
      const page = pageOf(pathname);
      if (current?.page !== page) {
        current = { id: next++, page, state: "idle" };
        notify();
      }
      return current!;
    },
    /** Claims the visit's one request (RQ-3); false for a visit that ended (RQ-11) or already requested. */
    request(visit: Visit): boolean {
      if (!live(visit) || visit.state !== "idle") return false;
      visit.state = "requested";
      notify();
      return true;
    },
    /** The slot's content condition ended: after the request the slot stays gone for this visit (RQ-9, RQ-10). */
    close(visit: Visit) {
      if (!live(visit) || visit.state !== "requested") return;
      visit.state = "closed";
      notify();
    },
    /** Whether a slot may exist for this visit now. */
    showable: (visit: Visit) => live(visit) && visit.state !== "closed",
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}
export type Visits = ReturnType<typeof createVisits>;

/** The document's visits. */
export const visits = createVisits();

/**
 * The route shell's report, on every route change. A layout effect: it runs before any slot's passive effect of the
 * same commit, so a slot never requests for the page that was left.
 */
export function useReportVisit(pathname: string) {
  useLayoutEffect(() => void visits.report(pathname), [pathname]);
}

/** The current visit, for the slot component. */
export const useVisit = () => useSyncExternalStore(visits.subscribe, visits.current, () => null);
