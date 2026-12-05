import { PLACES, POLLUTANTS, type Place, type Pollutant } from "@todayweather/core";
import { addressKey } from "./address-key";

/**
 * Coordinate-free addresses (#3277 spec, "Coordinate-free addresses"). The app does not try to recognize coordinates
 * in an address: it lists the addresses known to be free of them (`cleanAddress`) and treats every other address as
 * unsafe for the ad script.
 */

/**
 * This browser's address salt (AD-1), or null when the session makes no `s_<key>` addresses (no Web Locks, the salt
 * cannot be read or created, or the controlling service worker's shell does not know them).
 */
export type Salt = string | null;

/** 65 bits of HMAC-SHA-256 in base32 (AD-1, `address-key.ts`). */
export const KEY_PATTERN = /^[a-z2-7]{13}$/;
const KEY_SEGMENT = /^s_[a-z2-7]{13}$/;
const CATALOG = new Set(PLACES.map((p) => p.id));
const VIEWS = new Set(["hourly", "daily", "overview"]);
const LINK_VIEWS = ["hourly", "daily", "air"];

/** A coordinate place ID (`p_<lat>_<lon>`, weather-core `placeId`). */
export const isCoordinateId = (id: string) => id.startsWith("p_");
/** An address segment that names a saved coordinate place by its key. */
export const isKeySegment = (segment: string | undefined) =>
  !!segment && KEY_SEGMENT.test(segment);

const placeSegmentAllowed = (segment: string) =>
  CATALOG.has(segment) || KEY_SEGMENT.test(segment);

type Query = Record<string, readonly string[]>;
const FROM = { from: ["link"] } as const;
const POLLUTANT = { pollutant: POLLUTANTS } as const;

/** The query a path allows, or undefined when the path is not a listed form. */
function allowedQuery(segments: string[]): Query | undefined {
  const [first, second, third, ...rest] = segments;
  if (rest.length) return;
  if (segments.length === 0) return {};
  if (
    segments.length === 1 &&
    ["start", "locations", "warnings", "help", "membership", "settings"].includes(first)
  )
    return {};
  if (segments.length === 2 && first === "nation" && ["weather", "air"].includes(second))
    return {};
  if (first === "weather" && second && third && VIEWS.has(third))
    return placeSegmentAllowed(second) ? FROM : undefined;
  if (third !== undefined) return;
  if (first === "air" && second)
    return placeSegmentAllowed(second) ? { ...POLLUTANT, ...FROM } : undefined;
  if (first === "notifications" && second)
    return placeSegmentAllowed(second) ? {} : undefined;
  if (first === "place" && second && CATALOG.has(second))
    return { view: LINK_VIEWS, ...POLLUTANT, ...FROM };
}

/**
 * Whether an address (path, query and fragment, as `location.pathname + search + hash`) is clean: decoded once, it is
 * exactly one of the listed forms, with an optional trailing slash, each listed parameter at most once with a value from
 * its route's own list, and no fragment. Pure; the table is pinned by `web/test/addresses.test.ts`.
 */
export function cleanAddress(address: string): boolean {
  return readCleanAddress(address) !== null;
}

/** A clean address as `cleanAddress` read it: path segments and parameters, each decoded once. */
export type CleanAddress = { segments: string[]; query: Record<string, string> };

/**
 * The decoded form of a clean address, or null when it is not clean. The ad slot table and the ad visit key read this
 * same form, so every encoding of a listed address is one page to them (CODEX-3296-1).
 */
export function readCleanAddress(address: string): CleanAddress | null {
  if (!address.startsWith("/") || address.includes("#")) return null;
  const queryAt = address.indexOf("?");
  const rawPath = queryAt < 0 ? address : address.slice(0, queryAt);
  const rawQuery = queryAt < 0 ? undefined : address.slice(queryAt + 1);
  // "/" is the root; any other path may end with one slash. No segment may be empty.
  if (rawPath !== "/" && (rawPath.slice(1).replace(/\/$/, "") === "")) return null;
  const segments = pathSegments(rawPath);
  if (!segments) return null;
  // Decoded once, a segment stays one segment: an encoded "/" (or another separator) does not count as one.
  if (segments.some((s) => s === "" || /[/?#]/.test(s))) return null;
  const allowed = allowedQuery(segments);
  if (!allowed) return null;
  const query: Record<string, string> = {};
  if (rawQuery === undefined) return { segments, query };
  for (const part of rawQuery.split("&")) {
    // Exactly `name=value`, both non-empty after decoding; no extra separator is consumed.
    const pair = /^([^=?&]+)=([^=?&]+)$/.exec(part);
    if (!pair) return null;
    let name: string, value: string;
    try {
      name = decodeOnce(pair[1].replace(/\+/g, " "));
      value = decodeOnce(pair[2].replace(/\+/g, " "));
    } catch {
      return null;
    }
    if (Object.hasOwn(query, name) || !Object.hasOwn(allowed, name) || !allowed[name].includes(value))
      return null;
    query[name] = value;
  }
  return { segments, query };
}

/**
 * The segments of a path (`location.pathname`), each decoded once, without the trailing slash; `[]` for "/", null when
 * an escape is malformed.
 */
export function pathSegments(path: string): string[] | null {
  const body = path === "/" ? "" : path.slice(1).replace(/\/$/, "");
  try {
    return body === "" ? [] : body.split("/").map(decodeOnce);
  } catch {
    return null;
  }
}
const decodeOnce = (text: string) => decodeURIComponent(text);

/**
 * The address as the browser shows it, from `location.href`: unlike `pathname + search + hash`, it keeps an empty
 * query (`?`) or fragment (`#`), which are not clean (CODEX-3285-3).
 */
export const addressOf = (location: Pick<Location, "href" | "origin">) =>
  location.href.startsWith(location.origin)
    ? location.href.slice(location.origin.length) || "/"
    : location.href;

/**
 * The key of a saved coordinate place, derived from the salt, or undefined (not a coordinate place, or no salt). Only
 * the first current-location entry of the list has the role key HMAC(salt, "current"); any other entry marked current
 * (possible in old or imported preferences) uses HMAC(salt, place ID), so no two places share an address
 * (CODEX-3285-23).
 */
export function keyOf(places: Place[], place: Place, salt: Salt): string | undefined {
  if (!salt || !isCoordinateId(place.id)) return;
  const role = !!place.current && places.find((p) => p.current)?.id === place.id;
  return addressKey(salt, { id: place.id, current: role });
}

/**
 * The address segment of a place ID (AD-2): `s_<key>` for a saved coordinate place while the session has a salt, the
 * ID otherwise (catalog places, unsaved coordinate places, no salt).
 */
export function placeSegment(places: Place[], salt: Salt, id: string): string {
  const place = places.find((p) => p.id === id);
  const key = place && keyOf(places, place, salt);
  return key ? `s_${key}` : id;
}

/** The saved place whose derived key an `s_<key>` segment carries, or undefined (AD-8). */
export function savedPlaceForSegment(
  places: Place[],
  salt: Salt,
  segment: string,
): Place | undefined {
  if (!salt || !isKeySegment(segment)) return;
  const key = segment.slice(2);
  return places.find((p) => keyOf(places, p, salt) === key);
}

export type PlaceView = "hourly" | "daily" | "overview" | "air";

/** The weather or air address of a place segment, keeping `pollutant` (air only) and `from=link` (AD-2, AD-3). */
export function placePath(
  segment: string,
  view: PlaceView,
  pollutant?: Pollutant | null,
  fromLink = false,
): string {
  const query = new URLSearchParams();
  if (view === "air" && pollutant && pollutant !== "aqi")
    query.set("pollutant", pollutant);
  if (fromLink) query.set("from", "link");
  const encoded = encodeURIComponent(segment);
  const path = view === "air" ? `/air/${encoded}` : `/weather/${encoded}/${view}`;
  return query.size ? path + "?" + query : path;
}
