import { cleanAddress } from "../addresses";
import type { AdSettings, Placement } from "./config";

/** What the page shows now (#3277 spec "Placements and eligibility"). */
export type PageState = {
  /** The placement whose own content is rendered (weather, the air detail panel, saved places), else null. */
  content: Placement | null;
  /** A search on saved places has text (EL-7). */
  searching?: boolean;
  /** The browser reports a connection (EL-8). */
  online: boolean;
};

/**
 * The placement an address allows, or null (the allowed-address table). The address (`pathname + search + hash`, as
 * `addressOf` gives it) must first be clean, decoded once (`cleanAddress`), which pins the place segment to a
 * catalog ID or `s_<key>` and every parameter value to its route's list; of the clean forms only these carry a slot:
 * a weather view without a query, the air page with no query or only `pollutant`, and `/locations` without a query.
 * A link arrival (`from=link`), a fragment, a `p_…` segment or anything else has none (EL-4 to EL-6).
 */
export function slotAddress(address: string): Placement | null {
  if (!cleanAddress(address)) return null;
  const queryAt = address.indexOf("?");
  const path = queryAt < 0 ? address : address.slice(0, queryAt);
  const names =
    queryAt < 0
      ? []
      : address
          .slice(queryAt + 1)
          .split("&")
          .map((part) => decodeURIComponent(part.slice(0, part.indexOf("=")).replace(/\+/g, " ")));
  const segments = path.replace(/\/$/, "").split("/").slice(1);
  const [first] = segments;
  if (first === "weather" && segments.length === 3 && names.length === 0) return "weather";
  if (first === "air" && segments.length === 2 && names.every((n) => n === "pollutant")) return "air";
  if (first === "locations" && segments.length === 1 && names.length === 0) return "places";
  return null;
}

/**
 * The slot a page may show now, or null: the address allows the placement, the page renders that placement's own
 * content (EL-1 to EL-3, not a loading, error or empty state, EL-7), no search on saved places is active (EL-7), the
 * browser is online (EL-8, for a new slot) and the build has units for the placement (EL-9). Pure.
 */
export function adPlacement(
  address: string,
  page: PageState,
  settings: AdSettings | null,
): Placement | null {
  const placement = slotAddress(address);
  if (!placement || page.content !== placement || !page.online) return null;
  if (placement === "places" && page.searching) return null;
  return settings?.units[placement] ? placement : null;
}
