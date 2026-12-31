/**
 * The activation record of the hourly site publication (specs/issue-3452.md
 * "Link promotion"): the operator writes it to the private release log after
 * the first successful scheduled build. A release that links to the new pages
 * needs it. This module checks its form only. The approver compares it with the
 * newest activation in the log and refuses a superseded or withdrawn one.
 */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

const MAX_LENGTH = 4096;
const checks = {
  version: (value) => value === 1,
  host: (value) => value === "todayweather.ai",
  runId: (value) =>
    matches(value, /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/),
  sourceCommit: (value) => matches(value, /^[0-9a-f]{40}$/),
  completedAt: (value, now) => isUtcInstant(value) && Date.parse(value) <= now,
  result: (value) => value === "SUCCEEDED",
};
const fields = Object.keys(checks);

function matches(value, pattern) {
  return typeof value === "string" && pattern.test(value);
}

/** An existing UTC time as YYYY-MM-DDTHH:mm:ss[.sss]Z, without calendar rollover. */
export function isUtcInstant(value) {
  if (!matches(value, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/)) return false;
  const time = Date.parse(value);
  if (Number.isNaN(time)) return false;
  return new Date(time).toISOString() === (value.length === 20 ? value.slice(0, -1) + ".000Z" : value);
}

/**
 * How many fields the JSON text writes, at any depth. JSON.parse keeps the last
 * of two equal keys, so a larger number than the parsed value has shows one.
 */
export const writtenFields = (text) =>
  (text.match(/"(?:[^"\\]|\\.)*"|[^\s"]/g) ?? []).filter((token) => token === ":").length;

/** Checks the JSON text and returns the record. Messages never repeat the input. */
export function parseActivation(text, { now = Date.now() } = {}) {
  if (typeof text !== "string" || text.length > MAX_LENGTH)
    throw Error("Site activation is not text or is too long");
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    throw Error("Site activation is not valid JSON");
  }
  if (value === null || typeof value !== "object" || Array.isArray(value))
    throw Error("Site activation must be a JSON object");
  if (writtenFields(text) !== Object.keys(value).length)
    throw Error("Site activation has a repeated or nested field");
  if (Object.keys(value).length !== fields.length || fields.some((field) => !Object.hasOwn(value, field)))
    throw Error(`Site activation must have exactly these fields: ${fields.join(", ")}`);
  for (const field of fields)
    if (!checks[field](value[field], now))
      throw Error(`Site activation has an invalid ${field}`);
  return Object.fromEntries(fields.map((field) => [field, value[field]]));
}

/** The one serialization that is hashed: fixed field order, no whitespace. */
export const canonicalActivation = (record) =>
  JSON.stringify(Object.fromEntries(fields.map((field) => [field, record[field]])));

export const activationDigest = (record) =>
  createHash("sha256").update(canonicalActivation(record), "utf8").digest("hex");

export async function readActivationFile(file, options) {
  let bytes;
  try {
    bytes = await readFile(file);
  } catch {
    throw Error("Cannot read the site activation file");
  }
  let text;
  try {
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw Error("Site activation is not valid UTF-8");
  }
  return parseActivation(text, options);
}
