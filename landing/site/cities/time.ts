import { isInstant } from "../manifest.ts";
import { CityError } from "./policy.ts";

export interface LocalInstant {
  ms: number;
  /** Local date and time with seconds and the numeric UTC offset. */
  text: string;
}

const futureToleranceMs = 10 * 60_000;
const dayMs = 86_400_000;
const wallTime = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/;

/** Milliseconds that a zone is ahead of UTC at an instant. */
function offsetAt(ms: number, timeZone: string): number {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
    timeZone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric",
    hour: "numeric", minute: "numeric", second: "numeric",
  }).formatToParts(ms).map(({ type, value }) => [type, Number(value)]));
  return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second) - Math.floor(ms / 1000) * 1000;
}

export function inTimeZone(ms: number, timeZone: string): string {
  const offset = offsetAt(ms, timeZone);
  const minutes = Math.abs(offset) / 60_000;
  const two = (value: number) => String(value).padStart(2, "0");
  const wall = new Date(ms + offset).toISOString().slice(0, 19);
  return `${wall}${offset < 0 ? "-" : "+"}${two(Math.floor(minutes / 60))}:${two(minutes % 60)}`;
}

/**
 * Turns a wall time of the answer into an instant. The earlier one counts when
 * daylight saving repeats the hour. An hour that the change skips is an error.
 */
export function localInstant(wall: string | null, timeZone: string): LocalInstant {
  const match = wallTime.exec(wall ?? "");
  const [, date, hour, minute, second = "00"] = match ?? [];
  // KMA writes midnight as hour 24 of the day that ends.
  const midnight = hour === "24";
  if (!match || match[0] !== wall || !isInstant(`${date}T${midnight ? "00" : hour}:${minute}:${second}Z`)
    || (midnight && (minute !== "00" || second !== "00"))) {
    throw new CityError("data-time", "Missing or invalid local time");
  }
  const utc = Date.parse(`${date}T${midnight ? "00" : hour}:${minute}:${second}Z`) + (midnight ? dayMs : 0);
  const instants = [utc - dayMs, utc + dayMs]
    .map((near) => utc - offsetAt(near, timeZone))
    .filter((ms) => ms + offsetAt(ms, timeZone) === utc);
  if (!instants.length) throw new CityError("data-time", "Local time does not exist");
  const ms = Math.min(...instants);
  return { ms, text: inTimeZone(ms, timeZone) };
}

/** Reads an ISO instant with an offset. Anything else, a local time included, is undefined. */
export function isoInstant(value: unknown): number | undefined {
  return typeof value === "string" && isInstant(value) ? Date.parse(value) : undefined;
}

export function assertNotAhead(ms: number, now: number): void {
  if (ms > now + futureToleranceMs) throw new CityError("data-time", "Data time is ahead of the run");
}
