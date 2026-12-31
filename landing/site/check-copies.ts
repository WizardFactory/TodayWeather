import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { cityAddress } from "./cities/page.ts";
import { cities as cityList, releasePolicy, type City, type SitePolicy } from "./cities/policy.ts";
import { isoInstant } from "./cities/time.ts";
import { pageFile } from "./manifest.ts";
import { airRefusal, pageProof, readPublishedPage } from "./published-page.ts";
import { isPublicKey, weatherPrefixes } from "./publish-keys.ts";

/**
 * Two offline checks for the operator (specs/issue-3452.md, "Storage limit of
 * private weather" and "Withdrawing air"). They read local files that the
 * operator made, reach no service and remove nothing.
 */

const placeNames = ["current", "versions", "backups", "recovery"] as const;
type Place = (typeof placeNames)[number];

/** One private copy of an answer. It holds no weather. */
export interface PrivateCopy {
  key: string;
  versionId?: string;
  source: string;
  fetchedAt: string;
}

/** Everything that was found in each place at one time. An empty list says that the place was read and has none. */
export interface CopyListing {
  listedAt: string;
  /** False when a page of the listing is missing. */
  complete: boolean;
  places: Record<Place, PrivateCopy[]>;
}

export interface StorageEvidence {
  inventory: CopyListing;
  removals: (PrivateCopy & { place: Place; removedAt: string })[];
  /** The fresh listing after the removals. */
  confirmation: CopyListing;
}

export interface StorageResult {
  ok: boolean;
  problems: string[];
  /** Copies that are still permitted, with their deadline. */
  pending: string[];
}

type Placed = PrivateCopy & { place: Place };

const iso = (ms: number) => new Date(ms).toISOString();
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isCopy = (value: unknown): value is PrivateCopy => isRecord(value)
  && typeof value.key === "string" && value.key !== "" && typeof value.source === "string" && typeof value.fetchedAt === "string"
  && (value.versionId === undefined || typeof value.versionId === "string");
const identity = ({ place, key, versionId, fetchedAt }: Placed) => JSON.stringify([place, key, versionId, isoInstant(fetchedAt) ?? fetchedAt]);
const nameOf = ({ place, key, versionId }: Placed) => `${place} ${key}${versionId === undefined ? "" : ` version ${versionId}`}`;

function readListing(value: unknown, name: string, now: number): { at: number; copies: Placed[] } {
  if (!isRecord(value)) throw new Error(`The ${name} is missing`);
  const at = isoInstant(value.listedAt);
  if (at === undefined || at > now) throw new Error(`The ${name} has no valid time`);
  if (value.complete !== true) throw new Error(`The ${name} is not complete`);
  const places = isRecord(value.places) ? value.places : {};
  const copies = placeNames.flatMap((place) => {
    const entries = places[place];
    if (!Array.isArray(entries) || !entries.every(isCopy)) throw new Error(`The ${name} has no readable list of ${place}`);
    return entries.map((entry) => ({ ...entry, place }));
  });
  const seen = new Set<string>();
  for (const copy of copies) {
    if (Date.parse(copy.fetchedAt) > at) throw new Error(`The ${name} has ${nameOf(copy)} before it was fetched`);
    // One key holds one current object. Elsewhere, versions and copies of several times stand side by side.
    const id = copy.place === "current" ? copy.key : identity(copy);
    if (seen.has(id)) throw new Error(`The ${name} has ${nameOf(copy)} twice`);
    seen.add(id);
  }
  return { at, copies };
}

/** The instant at which a copy has to be gone, or nothing when it may not exist at all. */
function deadlineOf({ source, fetchedAt }: PrivateCopy, policy: SitePolicy): number | undefined {
  const grant = Object.hasOwn(policy.storage, source) ? policy.storage[source as keyof SitePolicy["storage"]] : undefined;
  const [fetched, until] = [isoInstant(fetchedAt), isoInstant(grant?.until)];
  if (!grant || fetched === undefined || until === undefined || !Number.isFinite(grant.maxHours) || grant.maxHours <= 0) return undefined;
  return Math.min(until, fetched + grant.maxHours * 3_600_000);
}

/** Records of removals by copy. Throws for a time that contradicts the copy, another record or the two listings. */
function readRemovals(value: unknown, inventory: readonly Placed[], inventoryAt: number, now: number): { copies: Placed[]; removedAt: Map<string, number> } {
  if (!Array.isArray(value) || !value.every((entry) => isCopy(entry) && placeNames.some((place) => place === (entry as Placed).place))) {
    throw new Error("The removals are not readable");
  }
  const listed = new Set(inventory.map(identity));
  const removedAt = new Map<string, number>();
  for (const entry of value as StorageEvidence["removals"]) {
    const [id, removed] = [identity(entry), isoInstant(entry.removedAt)];
    if (removed === undefined) throw new Error(`The removal of ${nameOf(entry)} has no valid time`);
    if (removed > now) throw new Error(`The removal of ${nameOf(entry)} is in the future`);
    if (removed < Date.parse(entry.fetchedAt)) throw new Error(`The removal of ${nameOf(entry)} is before it was fetched`);
    if (listed.has(id) && removed < inventoryAt) throw new Error(`The removal of ${nameOf(entry)} is before the inventory that lists it`);
    if (removedAt.has(id)) throw new Error(`The removals have ${nameOf(entry)} twice`);
    removedAt.set(id, removed);
  }
  return { copies: value as Placed[], removedAt };
}

/** Every copy that the evidence names, once. The deadline follows from the source, so all records of a copy have to agree on it. */
function allCopies(copies: readonly Placed[]): Map<string, Placed> {
  const seen = new Map<string, Placed>();
  const versions = new Map<string, string>();
  for (const copy of copies) {
    const id = identity(copy);
    if (copy.versionId !== undefined) {
      // A version never changes, so a later time for it would only move its deadline.
      if ((versions.get(nameOf(copy)) ?? id) !== id) throw new Error(`The records of ${nameOf(copy)} name more than one fetch time`);
      versions.set(nameOf(copy), id);
    }
    if ((seen.get(id) ?? copy).source !== copy.source) throw new Error(`The records of ${nameOf(copy)} name more than one source`);
    seen.set(id, copy);
  }
  return seen;
}

/**
 * Whether the evidence shows that no private copy outlived its limit. A copy that
 * is gone counts only when a complete listing made by the deadline no longer has
 * it, so a removal in time without such a listing is a missed deadline.
 */
export function checkStorage(evidence: unknown, policy: SitePolicy, now: number): StorageResult {
  const problems: string[] = [];
  const pending: string[] = [];
  try {
    if (!isRecord(evidence)) throw new Error("The evidence is not readable");
    const inventory = readListing(evidence.inventory, "inventory", now);
    const confirmation = readListing(evidence.confirmation, "confirmation", now);
    if (confirmation.at < inventory.at) throw new Error("The confirmation is older than the inventory");
    const { copies: removals, removedAt } = readRemovals(evidence.removals, inventory.copies, inventory.at, now);
    const left = new Map(confirmation.copies.map((copy) => [identity(copy), copy]));

    for (const [id, copy] of allCopies([...inventory.copies, ...removals, ...confirmation.copies])) {
      const deadline = deadlineOf(copy, policy);
      const removed = removedAt.get(id);
      // The confirmation is made after the removals, so it cannot confirm this one, whatever it lists.
      const unconfirmed = removed !== undefined && removed > confirmation.at;
      if (unconfirmed) problems.push(`The removal of ${nameOf(copy)} is after the confirmation`);
      if (deadline === undefined) {
        problems.push(`${nameOf(copy)} may not be kept: its source has no permission with a known limit`);
      } else if (left.has(id)) {
        if (removed !== undefined && !unconfirmed) problems.push(`${nameOf(copy)} is still listed after its removal`);
        if (now >= deadline) problems.push(`${nameOf(copy)} is overdue since ${iso(deadline)}`);
        else pending.push(`${nameOf(copy)} has to be gone by ${iso(deadline)}`);
      } else {
        // The private bucket keeps no versions, so a later answer under the same key takes the place of the earlier one.
        const replaced = copy.place === "current" && confirmation.copies.some((other) =>
          other.place === "current" && other.key === copy.key && Date.parse(other.fetchedAt) > Date.parse(copy.fetchedAt));
        if (!replaced && removed === undefined) {
          problems.push(`${nameOf(copy)} has no record of a removal before the confirmation`);
        } else if (confirmation.at > deadline) {
          problems.push(`${nameOf(copy)} missed its deadline ${iso(deadline)}: no listing up to then shows that it was gone`);
        }
      }
    }
  } catch (error) {
    problems.push((error as Error).message);
  }
  return { ok: problems.length === 0, problems, pending };
}

export interface RestoreCopy {
  key: string;
  bytes: Buffer;
  /** The recorded `content-sha256`. */
  sha256: string;
  policy: SitePolicy;
  cities: readonly City[];
  now: number;
}

/** Why a kept version of a page may not be put back, or nothing. The policy and permissions of now count, not those of then. */
export function checkRestore({ key, bytes, sha256, policy, cities, now }: RestoreCopy): string | undefined {
  if (!isPublicKey(key)) return "it is not a key of the job";
  if (sha256 !== createHash("sha256").update(bytes).digest("hex")) return "its bytes do not match content-sha256";
  if (!weatherPrefixes.some((prefix) => key.startsWith(prefix) && key !== `${prefix}index.html`)) return undefined;
  const page = readPublishedPage(bytes);
  const refusal = airRefusal(page, cities.find((city) => pageFile(cityAddress(city)) === key), policy, now);
  if (refusal) return refusal;
  const proof = pageProof(bytes, sha256, page, "", now);
  return proof.verified ? undefined : proof.reason;
}

const usage = "Usage: npm run check:site-copies -- storage <evidence.json> | restore <key> <file> <content-sha256>";

/** The command. Returns whether the check passed. */
export function checkCopies(args: readonly string[], now: number, log: (line: string) => void, read: (path: string) => Buffer = (path) => readFileSync(path)): boolean {
  const [mode, ...values] = args;
  if (mode === "storage" && values.length === 1) {
    let evidence: unknown;
    try {
      evidence = JSON.parse(read(values[0]).toString("utf8"));
    } catch {
      log("FAILED: the evidence cannot be read");
      return false;
    }
    const { ok, problems, pending } = checkStorage(evidence, releasePolicy, now);
    for (const text of problems) log(`FAIL ${text}`);
    for (const text of pending) log(`PENDING ${text}`);
    log(`${ok ? "PASSED" : "FAILED"}: ${problems.length} problems, ${pending.length} pending`);
    return ok;
  }
  if (mode === "restore" && values.length === 3) {
    const [key, file, sha256] = values;
    let bytes: Buffer;
    try {
      bytes = read(file);
    } catch {
      log("REFUSED: the file cannot be read");
      return false;
    }
    const reason = checkRestore({ key, bytes, sha256, policy: releasePolicy, cities: cityList, now });
    log(reason ? `REFUSED ${key}: ${reason}` : `ALLOWED ${key} under the policy of this checkout`);
    return !reason;
  }
  log(usage);
  return false;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = checkCopies(process.argv.slice(2), Date.now(), (line) => console.log(line)) ? 0 : 1;
}
