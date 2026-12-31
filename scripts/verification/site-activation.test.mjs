/** The activation record of specs/issue-3452.md "Link promotion" (SC-7b, #3459). */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  activationDigest,
  canonicalActivation,
  parseActivation,
  readActivationFile,
} from "../site-activation.mjs";

const now = Date.parse("2027-01-20T00:00:00Z");
const record = {
  version: 1,
  host: "todayweather.ai",
  runId: "3f2b8c1e-5d47-4a90-8b6f-0c9d1e2f3a4b",
  sourceCommit: "a1".repeat(20),
  completedAt: "2027-01-15T03:12:45Z",
  result: "SUCCEEDED",
};
const parse = (value) =>
  parseActivation(typeof value === "string" ? value : JSON.stringify(value), { now });

test("accepts the exact record and hashes its canonical form", () => {
  const shuffled = `\n {"result":"SUCCEEDED", "completedAt":"${record.completedAt}",
    "sourceCommit":"${record.sourceCommit}","runId":"${record.runId}","host":"todayweather.ai","version":1}\n`;
  const canonical =
    `{"version":1,"host":"todayweather.ai","runId":"${record.runId}",` +
    `"sourceCommit":"${record.sourceCommit}","completedAt":"${record.completedAt}","result":"SUCCEEDED"}`;
  assert.deepEqual(parse(shuffled), record);
  assert.equal(canonicalActivation(parse(shuffled)), canonical);
  assert.equal(
    activationDigest(parse(shuffled)),
    createHash("sha256").update(canonical, "utf8").digest("hex"),
  );
  assert.equal(activationDigest(parse(record)), activationDigest(parse(shuffled)));
});

test("an old record stays valid: completedAt has no lifetime", () => {
  assert.equal(parse({ ...record, completedAt: "2024-02-29T23:59:59.999Z" }).completedAt, "2024-02-29T23:59:59.999Z");
});

test("rejects every other shape or value", () => {
  const { result: _result, ...missing } = record;
  const cases = {
    "missing field": missing,
    "extra field": { ...record, account: "x" },
    "array": [record],
    "null": "null",
    "empty": "",
    "not JSON": "{version:1}",
    "byte order mark": "\ufeff" + JSON.stringify(record),
    "string version": { ...record, version: "1" },
    "other version": { ...record, version: 2 },
    "numeric runId": { ...record, runId: 12 },
    "nested value": { ...record, result: { value: "SUCCEEDED" } },
    "upper-case UUID": { ...record, runId: record.runId.toUpperCase() },
    "nil UUID": { ...record, runId: "00000000-0000-0000-0000-000000000000" },
    "UUID with its ARN": { ...record, runId: "project:" + record.runId },
    "short commit": { ...record, sourceCommit: "a1a1a1a" },
    "upper-case commit": { ...record, sourceCommit: "A1".repeat(20) },
    "other host": { ...record, host: "app.todayweather.ai" },
    "failed result": { ...record, result: "FAILED" },
    "lower-case result": { ...record, result: "succeeded" },
    "trailing line feed in a value": { ...record, sourceCommit: record.sourceCommit + "\n" },
  };
  for (const [name, value] of Object.entries(cases))
    assert.throws(() => parse(value), /activation/i, name);
});

test("rejects a repeated field, also when it is written with an escape", () => {
  const text = JSON.stringify(record);
  for (const extra of ['"result":"SUCCEEDED"', '"\\u0072esult":"SUCCEEDED"'])
    assert.throws(() => parse(text.slice(0, -1) + "," + extra + "}"), /repeated/i, extra);
  // Punctuation inside a value is not a field.
  assert.throws(() => parse({ ...record, host: 'a":"b' }), /host/);
});

test("rejects offsets, calendar rollover and future times", () => {
  for (const completedAt of [
    "2027-01-15T03:12:45+00:00",
    "2027-01-15T12:12:45+09:00",
    "2027-01-15 03:12:45Z",
    "2027-01-15T03:12Z",
    "2027-01-15T03:12:45.1Z",
    "2027-01-15T03:12:45z",
    "2026-02-29T00:00:00Z",
    "2026-04-31T00:00:00Z",
    "2026-13-01T00:00:00Z",
    "2026-12-31T24:00:00Z",
    "2026-12-31T23:59:60Z",
    "2027-01-20T00:00:00.001Z",
    "2028-01-01T00:00:00Z",
  ])
    assert.throws(() => parse({ ...record, completedAt }), /completedAt/, completedAt);
  assert.equal(parse({ ...record, completedAt: "2027-01-20T00:00:00Z" }).completedAt, "2027-01-20T00:00:00Z");
});

test("an error never repeats the input", () => {
  for (const value of ["{secret-text", { ...record, host: "secret-text" }, { ...record, "secret-text": 1 }])
    assert.throws(() => parse(value), (error) => !error.message.includes("secret-text"));
});

test("reads a file as strict UTF-8 of a limited size", async () => {
  const dir = mkdtempSync(join(tmpdir(), "tw-activation-"));
  try {
    const file = join(dir, "record.json");
    writeFileSync(file, JSON.stringify(record));
    assert.deepEqual(await readActivationFile(file, { now }), record);
    writeFileSync(file, Buffer.concat([Buffer.from(JSON.stringify(record)), Buffer.from([0xff])]));
    await assert.rejects(readActivationFile(file, { now }), /UTF-8/);
    writeFileSync(file, JSON.stringify(record) + " ".repeat(5000));
    await assert.rejects(readActivationFile(file, { now }), /too long/);
    await assert.rejects(readActivationFile(join(dir, "none.json"), { now }), /Cannot read/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
