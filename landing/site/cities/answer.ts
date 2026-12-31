import { isDeepStrictEqual } from "node:util";
import { normalizeWeather, type Weather } from "@todayweather/core";
import type { Fetched } from "./fetch.ts";
import { CityError, lasts, requestIdentity, type SitePolicy, type SiteRequest } from "./policy.ts";
import { assertNotAhead, inTimeZone, isoInstant } from "./time.ts";
import { copyWeather, publicWeather, record, type CityView, type CurrentAir, type Json, type PublicWeather } from "./weather.ts";

/** The private copy of an accepted answer. `weather.observedAt` is its data time. */
export interface StoredAnswer {
  format: 1;
  request: ReturnType<typeof requestIdentity>;
  fetchedAt: string;
  weather: PublicWeather;
}

export interface CityRun {
  request: SiteRequest;
  policy: SitePolicy;
  /** The clock of the run, in milliseconds. */
  now: number;
  fetched: Fetched;
  /** What the private store holds for the city, unchecked. */
  stored?: unknown;
  /** Data time of the city's published page, if that page is verified and answers the same request. */
  publishedAt?: string;
}

export type CityOutcome =
  /** `stored`: rendered from the stored answer. `failure` then says why the request failed, if it did. */
  | { status: "accepted" | "stored"; view: CityView; fault?: string; failure?: CityError }
  | { status: "failed"; failure: CityError }
  /** The answer was valid but earlier than the floor, and no stored answer reaches the floor. */
  | { status: "absent" };

/** Why a page shows no air although the answer has some. */
class AirFault extends Error {}

/** Reads the current air under a permission. Throws an AirFault for every reason to leave it out. */
function readAir(offered: Json, found: unknown, { city, airProvider }: SiteRequest, policy: SitePolicy, now: number): CurrentAir {
  if (airProvider === "none") throw new AirFault("the request asked for none");
  const grant = policy.air[city.country];
  if (grant?.source !== airProvider || !lasts(grant.until, now)) throw new AirFault("no valid permission");
  const { source, credit, sourceUrl, notices } = grant;
  if (!credit.trim() || !URL.canParse(sourceUrl) || new URL(sourceUrl).protocol !== "https:"
    || !notices.length || !notices.every((notice) => notice.trim())) throw new AirFault("incomplete attribution");
  if (found !== source || offered.source !== source) throw new AirFault("another source");
  const observed = isoInstant(offered.observedAt);
  if (observed === undefined) throw new AirFault("invalid observation time");
  try {
    assertNotAhead(observed, now);
  } catch {
    throw new AirFault("observation time ahead of the run");
  }
  const particle = (code: "pm10" | "pm25") => {
    if (offered[code] === undefined) return {};
    const { value, unit, source: measuredBy } = record(offered[code]);
    if (measuredBy !== source) throw new AirFault("a value of another source");
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || unit !== "µg/m³") throw new AirFault("an invalid value");
    return { [code]: value };
  };
  const values = { ...particle("pm10"), ...particle("pm25") };
  if (!Object.keys(values).length) throw new AirFault("no value");
  return { source, observedAt: inTimeZone(observed, city.timeZone), ...values, credit, sourceUrl, notices };
}

// The gateway rounds the point of a request to three decimals and repeats it in the answer.
const gatewayPoint = (value: number) => Number(value.toFixed(3));

/** Whether an answer names the requested point. Only an answer without any location is taken as it comes. */
function namesPlace(raw: Json, { lat, lon }: SiteRequest["city"]): boolean {
  if (raw.location === undefined) return true;
  const place = record(raw.location);
  const longitudes = [place.long, place.lon].filter((value) => value !== undefined);
  const same = (value: unknown, requested: number) =>
    typeof value === "number" && Number.isFinite(value) && gatewayPoint(value) === gatewayPoint(requested);
  return same(place.lat, lat) && longitudes.length > 0 && longitudes.every((value) => same(value, lon));
}

/** Holds an answer against its request and the permissions. Every reason to refuse it is a CityError. */
export function projectCity(input: unknown, request: SiteRequest, policy: SitePolicy, now: number): { view: CityView; fault?: string } {
  const { city, units, airProvider } = request;
  const raw = record(input);
  if (!Object.keys(raw).length) throw new CityError("answer", "Answer is not an object");
  const selection = record(raw.airSelection);
  if (selection.requested !== airProvider) throw new CityError("air-selection", "Answer does not repeat the requested air source");
  // Before normalizeWeather, which fills a missing coordinate from the request.
  if (!namesPlace(raw, city)) throw new CityError("location", "Answer is not for the requested point");
  let normalized: Weather;
  try {
    normalized = normalizeWeather(raw, {
      units,
      language: city.language,
      fetchedAt: new Date(now).toISOString(),
      location: { id: city.slug, name: city.name, address: "", country: city.country, lat: city.lat, lon: city.lon },
    });
  } catch {
    throw new CityError("answer", "Unsupported weather answer");
  }
  const { temperature } = normalized.current;
  if (temperature === null) throw new CityError("temperature", "No current temperature");
  const weather = publicWeather(raw, normalized, temperature, city.timeZone);
  assertNotAhead(Date.parse(weather.observedAt), now);
  if (selection.source === null && raw.currentAir === undefined) return { view: { weather } };
  try {
    return { view: { weather, air: readAir(record(raw.currentAir), selection.source, request, policy, now) } };
  } catch (error) {
    return { view: { weather }, fault: `Air left out: ${error instanceof AirFault ? error.message : "unreadable"}` };
  }
}

function mayStore(source: PublicWeather["source"], fetchedAt: number, policy: SitePolicy, now: number): boolean {
  const grant = policy.storage[source];
  return grant !== undefined && lasts(grant.until, now) && Number.isFinite(grant.maxHours) && grant.maxHours > 0
    && now < fetchedAt + grant.maxHours * 3_600_000;
}

/** The copy to keep of an accepted answer, or nothing when its weather may not be stored. */
export function storedWeather(view: CityView, request: SiteRequest, policy: SitePolicy, now: number): StoredAnswer | undefined {
  if (!mayStore(view.weather.source, now, policy, now)) return undefined;
  return {
    format: 1,
    request: requestIdentity(request),
    fetchedAt: new Date(now).toISOString(),
    weather: copyWeather(view.weather),
  };
}

/** A stored answer that may still be used for this request. Any other one counts as none. */
function readStored(value: unknown, request: SiteRequest, policy: SitePolicy, now: number): PublicWeather | undefined {
  const { format, request: identity, fetchedAt, weather: stored } = record(value);
  if (format !== 1 || !isDeepStrictEqual(identity, requestIdentity(request))) return undefined;
  const fetched = isoInstant(fetchedAt);
  if (fetched === undefined || fetched > now) return undefined;
  try {
    const weather = copyWeather(stored);
    assertNotAhead(Date.parse(weather.observedAt), now);
    // The copy has the listed fields only, so an extra field anywhere makes the two differ.
    return isDeepStrictEqual(value, { format, request: identity, fetchedAt, weather })
      && isDeepStrictEqual(weather.units, request.units) && mayStore(weather.source, fetched, policy, now) ? weather : undefined;
  } catch {
    return undefined;
  }
}

/** Decides what a city's page is rendered from. It never throws: a failure is the failure of this city alone. */
export function decideCity({ request, policy, now, fetched, stored, publishedAt }: CityRun): CityOutcome {
  try {
    const published = publishedAt === undefined ? -Infinity : isoInstant(publishedAt);
    if (published === undefined) throw new CityError("data-time", "Invalid data time of the published page");
    const kept = readStored(stored, request, policy, now);
    const keptAt = kept ? Date.parse(kept.observedAt) : -Infinity;
    const fallback = kept && keptAt >= published ? { status: "stored" as const, view: { weather: kept } } : undefined;
    try {
      if ("failure" in fetched) throw fetched.failure;
      const projected = projectCity(fetched.answer, request, policy, now);
      const reached = Date.parse(projected.view.weather.observedAt) >= Math.max(published, keptAt);
      return reached ? { status: "accepted", ...projected } : fallback ?? { status: "absent" };
    } catch (error) {
      if (fallback) return { ...fallback, failure: cityError(error) };
      throw error;
    }
  } catch (error) {
    return { status: "failed", failure: cityError(error) };
  }
}

function cityError(error: unknown): CityError {
  return error instanceof CityError ? error : new CityError("unexpected", "City could not be processed");
}
