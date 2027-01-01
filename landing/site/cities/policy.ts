import { createHash } from "node:crypto";
import { AIR_PROVIDERS, regionalUnits, type AirProvider } from "@todayweather/core/weather-request";
import type { Units } from "@todayweather/core";
import cityList from "../cities.json" with { type: "json" };
import { isInstant, type Language } from "../manifest.ts";

export interface City {
  slug: string;
  /** In the city's language. */
  name: string;
  country: string;
  language: Language;
  timeZone: string;
  lat: number;
  lon: number;
}

export const cities = cityList as readonly City[];

/** A recorded permission to show the current air of one source. Its credit, link and notices are the ones to print. */
export interface AirGrant {
  source: Exclude<AirProvider, "none">;
  credit: string;
  sourceUrl: string;
  notices: readonly string[];
  /** The permission ends at this instant. */
  until: string;
}

/** A recorded permission to keep the weather of one source, and the limit the operator enforces on every copy. */
export interface StorageGrant {
  until: string;
  /** A finite number above zero. Any other value permits no copy. */
  maxHours: number;
}

export interface SitePolicy {
  /** Raise it with every change of the policy: it is part of what identifies a request. */
  version: number;
  /** By country code. A country without an entry asks for `none`. */
  air: Readonly<Record<string, AirGrant>>;
  /** By weather source. A source without an entry is not stored. */
  storage: Readonly<Partial<Record<"KMA" | "VC", StorageGrant>>>;
}

/** No permission is on record: every city asks for `none` and nothing is stored. */
export const releasePolicy: SitePolicy = { version: 1, air: {}, storage: {} };

/** What identifies the request of a city. An answer or a page of another identity says nothing about this one. */
export interface SiteRequest {
  city: City;
  units: Units;
  airProvider: AirProvider;
  policyVersion: number;
}

export function siteRequest(city: City, policy: SitePolicy): SiteRequest {
  return {
    city,
    units: regionalUnits(city.country),
    airProvider: policy.air[city.country]?.source ?? "none",
    policyVersion: policy.version,
  };
}

export function requestIdentity({ city, units, airProvider, policyVersion }: SiteRequest) {
  const { slug, lat, lon, language, timeZone } = city;
  return { city: slug, lat, lon, language, units, timeZone, airProvider, policyVersion };
}

/**
 * The digest a city page carries as `data-request`. It covers the identity without the format of a stored answer, so a
 * change of that format alone is no new request. The order of the properties is part of it.
 */
export function requestDigest(request: SiteRequest): string {
  return createHash("sha256").update(JSON.stringify(requestIdentity(request)), "utf8").digest("hex");
}

/** Whether a permission is still valid. An unreadable end counts as ended. */
export function lasts(until: string, now: number): boolean {
  return isInstant(until) && Date.parse(until) > now;
}

/** Why a permission to show air cannot be used now. The same rule holds for a new page and for a published one. */
export function airGrantProblem(value: unknown, now: number): string | undefined {
  const { source, until, credit, sourceUrl, notices } = (value ?? {}) as Partial<Record<keyof AirGrant, unknown>>;
  if (source === "none" || !AIR_PROVIDERS.some((name) => name === source) || typeof until !== "string" || !lasts(until, now)) {
    return "no valid permission";
  }
  const filled = (text: unknown) => typeof text === "string" && text.trim() !== "";
  const linked = typeof sourceUrl === "string" && URL.canParse(sourceUrl) && new URL(sourceUrl).protocol === "https:";
  return filled(credit) && linked && Array.isArray(notices) && notices.length && notices.every(filled) ? undefined : "incomplete attribution";
}

export type FailureReason =
  | "network" | "timeout" | "aborted" | "rate-limited" | "unavailable" | "redirect" | "status"
  | "content-type" | "too-large" | "unreadable"
  | "answer" | "location" | "air-selection" | "temperature" | "data-time" | "published-page" | "unexpected";

/** A failure of one city. Its message names no value of the answer. */
export class CityError extends Error {
  constructor(readonly reason: FailureReason, message: string) {
    super(message);
  }
}
