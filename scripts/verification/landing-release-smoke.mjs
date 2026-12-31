/**
 * Runs the marketing release tool as separate processes in synthetic
 * surroundings (#3457 SC-5c). For tests only: it reaches a local Git origin, a
 * bucket in a file and invented pages, never AWS, GitHub or the public site.
 *
 *   node scripts/verification/landing-release-smoke.mjs init STATE
 *   node scripts/verification/landing-release-smoke.mjs run STATE <landing-release.mjs arguments>
 *
 * STATE has `state.json`: the commits of the origin, the objects of the bucket,
 * `broken` (address → a name of `broken` in the fixtures) and `failWrite` (the
 * number of the write that fails). A caller edits it between two commands.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { main } from "../landing-release.mjs";
import { Bucket, RECORD, addForeignObjects, broken, createOrigin, publicSite } from "./fixtures/landing-release.mjs";

const [command, folder, ...argv] = process.argv.slice(2);
if (!["init", "run"].includes(command) || !folder) throw Error("Give init or run, and the state folder");
const file = join(resolve(folder), "state.json");
const save = (state, bucket) => writeFileSync(file, JSON.stringify({
  ...state, count: bucket.count,
  objects: Object.fromEntries([...bucket.objects].map(([key, versions]) => [key, versions.map(({ bytes, ...rest }) => ({ ...rest, bytes: bytes.toString("base64") }))])),
}, null, 1));

if (command === "init") {
  mkdirSync(resolve(folder));
  const { url, commits } = createOrigin(join(resolve(folder), "origin"));
  const bucket = new Bucket();
  addForeignObjects(bucket);
  writeFileSync(join(folder, "activation.json"), JSON.stringify(RECORD));
  save({ url, commits, broken: {}, failWrite: null }, bucket);
  console.log(JSON.stringify(commits));
} else {
  const { objects, count, ...state } = JSON.parse(readFileSync(file, "utf8"));
  const bucket = new Bucket();
  bucket.count = count;
  for (const [key, versions] of Object.entries(objects)) bucket.objects.set(key, versions.map(({ bytes, ...rest }) => ({ ...rest, bytes: Buffer.from(bytes, "base64") })));
  bucket.before = (name, _key, writes) => {
    if (name === "put-object" && writes === state.failWrite) throw Error("AWS failed (SlowDown)");
  };
  const change = Object.fromEntries(Object.entries(state.broken).map(([address, name]) => [address, broken[name]]));
  const site = publicSite({ change, bucket });
  try {
    await main(argv, { origin: state.url, run: bucket.run, fetcher: site.fetcher, timeoutMs: 300, now: () => Date.parse("2026-12-31T00:00:00Z") });
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
  save(state, bucket);
  console.error(`${bucket.writes().length} writes, ${bucket.calls.length} bucket calls, ${site.requests.length} page requests`);
}
