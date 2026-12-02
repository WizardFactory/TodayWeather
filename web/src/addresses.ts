import { PLACES, POLLUTANTS, type Place, type Pollutant } from "@todayweather/core";

/**
 * Coordinate-free addresses (#3277 spec, "Coordinate-free addresses"). The app does not try to recognize coordinates
 * in an address: it lists the addresses known to be free of them (`cleanAddress`) and treats every other address as
 * unsafe for the ad script.
 */

/**
 * Local keys of saved coordinate places (AD-1): place ID to key, and the current-location entry's key, which stays
 * with the entry when a new fix replaces it (AD-6).
 */
export type PlaceKeys = { places: Record<string, string>; current?: string };
export const NO_KEYS: PlaceKeys = Object.freeze({ places: Object.freeze({}) }) as PlaceKeys;

/** Random, at least 8 characters of `a-z0-9` (AD-1). */
export const KEY_PATTERN = /^[a-z0-9]{8,}$/;
const KEY_SEGMENT = /^s_[a-z0-9]{8,}$/;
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
  if (!address.startsWith("/") || address.includes("#")) return false;
  const queryAt = address.indexOf("?");
  const rawPath = queryAt < 0 ? address : address.slice(0, queryAt);
  const rawQuery = queryAt < 0 ? undefined : address.slice(queryAt + 1);
  // "/" is the root; any other path may end with one slash. No segment may be empty.
  const body = rawPath === "/" ? "" : rawPath.slice(1).replace(/\/$/, "");
  const raw = body === "" ? [] : body.split("/");
  if (rawPath !== "/" && raw.length === 0) return false;
  let segments: string[];
  try {
    segments = raw.map(decodeOnce);
  } catch {
    return false;
  }
  // Decoded once, a segment stays one segment: an encoded "/" (or another separator) does not count as one.
  if (segments.some((s) => s === "" || /[/?#]/.test(s))) return false;
  const allowed = allowedQuery(segments);
  if (!allowed) return false;
  if (rawQuery === undefined) return true;
  const seen = new Set<string>();
  for (const part of rawQuery.split("&")) {
    // Exactly `name=value`, both non-empty after decoding; no extra separator is consumed.
    const pair = /^([^=?&]+)=([^=?&]+)$/.exec(part);
    if (!pair) return false;
    let name: string, value: string;
    try {
      name = decodeOnce(pair[1].replace(/\+/g, " "));
      value = decodeOnce(pair[2].replace(/\+/g, " "));
    } catch {
      return false;
    }
    if (seen.has(name) || !Object.hasOwn(allowed, name) || !allowed[name].includes(value))
      return false;
    seen.add(name);
  }
  return true;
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

/** The key a saved coordinate place has, or undefined (not a coordinate place, or no key issued). */
export function keyOf(place: Place, keys: PlaceKeys): string | undefined {
  if (!isCoordinateId(place.id)) return;
  return place.current ? keys.current : keys.places[place.id];
}

/**
 * The address segment of a place ID (AD-2): `s_<key>` for a saved coordinate place that has a key, the ID otherwise
 * (catalog places, unsaved coordinate places, a place saved without a key).
 */
export function placeSegment(places: Place[], keys: PlaceKeys, id: string): string {
  const place = places.find((p) => p.id === id);
  const key = place && keyOf(place, keys);
  return key ? `s_${key}` : id;
}

/** The saved place an `s_<key>` segment names in this browser, or undefined (AD-8). */
export function savedPlaceForSegment(
  places: Place[],
  keys: PlaceKeys,
  segment: string,
): Place | undefined {
  if (!isKeySegment(segment)) return;
  const key = segment.slice(2);
  return places.find((p) => keyOf(p, keys) === key);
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
