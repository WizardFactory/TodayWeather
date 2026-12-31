import { createHash } from "node:crypto";
import { readCityMarks, type CityMarks } from "./check-tree.ts";
import { airGrantProblem, type City, type SitePolicy } from "./cities/policy.ts";
import { assertNotAhead, isoInstant } from "./cities/time.ts";

/**
 * What a run takes from a city page that is already public: its air source, its request and its time. The weather on
 * it is never read. The rule for air comes first and stops the whole run. The proof of the time concerns one city.
 */

export type PublishedPage = CityMarks;

export function readPublishedPage(bytes: Buffer): PublishedPage {
  return readCityMarks(bytes.toString("utf8"));
}

/** Why a source that the policy selects cannot be used, or nothing. One such source stops the run. */
export function selectionRefusal(policy: SitePolicy, now: number): string | undefined {
  const grants: unknown = policy.air;
  if (typeof grants !== "object" || grants === null) return "the permissions for air cannot be read";
  for (const [country, grant] of Object.entries(grants)) {
    const problem = airGrantProblem(grant, now);
    if (problem) return `the air source selected for ${country} has ${problem}`;
  }
  return undefined;
}

/**
 * Why a published page may not stay public because of its air, or nothing. A page with air has to print what the
 * permission asks for now, so a changed credit, link or notice needs a withdrawal like a changed source.
 * `city` is the city of the list that has its page at this address. A page
 * without one may stay only if it has no air, because nothing selects a source for it.
 */
export function airRefusal(page: PublishedPage, city: City | undefined, policy: SitePolicy, now: number): string | undefined {
  const { airSource } = page;
  if (!airSource) return "it names no readable air source";
  if (airSource === "none") return page.airProblems().length ? "its content differs from its air source" : undefined;
  const grant = city && policy.air[city.country];
  if (!grant || grant.source !== airSource) return "its air source is not selected";
  const problem = airGrantProblem(grant, now);
  if (problem) return `its air source has ${problem}`;
  const differences = page.airProblems(grant);
  return differences.length ? `its content differs from its permission: ${differences.join(", ")}` : undefined;
}

/** `floor`: the time that a new page of the city has to reach. A verified page of another request sets none. */
export type PageProof = { verified: true; floor?: string } | { verified: false; reason: string };

/** `sha256` is the recorded digest of the object, `request` that of the city's request now. */
export function pageProof(bytes: Buffer, sha256: string | undefined, page: PublishedPage, request: string, now: number): PageProof {
  if (sha256 !== createHash("sha256").update(bytes).digest("hex")) {
    return { verified: false, reason: "its bytes do not match content-sha256" };
  }
  const [time, ...others] = page.weatherTimes;
  const instant = isoInstant(time);
  if (time === undefined || instant === undefined || others.length) return { verified: false, reason: "it has no single valid weather time" };
  try {
    assertNotAhead(instant, now);
  } catch {
    return { verified: false, reason: "its weather time is ahead of the run" };
  }
  // An unreadable request says nothing about the page, so the time still counts.
  const differs = page.request !== undefined && /^[0-9a-f]{64}$/.test(page.request) && page.request !== request;
  return differs ? { verified: true } : { verified: true, floor: time };
}
