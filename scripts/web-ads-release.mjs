/**
 * The WebApp's ads release switch (#3277 spec BC-6), for the Web app
 * workflow only; neither the build nor the client reads it.
 *
 *   node scripts/web-ads-release.mjs inputs [--switch <file>]
 *     Prints `ads=true` when this run's candidate build gets the repository
 *     ad variables (a push to master with the switch on), else `ads=false`.
 *     The workflow appends it to $GITHUB_OUTPUT.
 *   node scripts/web-ads-release.mjs check <dist> [--switch <file>]
 *     Fails when <dist>/release.json `ads` differs from that choice, so a
 *     switch that is on without valid variables, or ads without the switch,
 *     fails the run.
 *
 * The run context comes from GITHUB_EVENT_NAME and GITHUB_REF. The switch is
 * web/ads-release.json unless --switch names another file.
 */
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { releaseAds } from "./web-csp.mjs";

const SWITCH = new URL("../web/ads-release.json", import.meta.url);
const CANDIDATE_REF = "refs/heads/master";

/** The switch's value: exactly {"ads": false} or {"ads": true}. */
export function readSwitch(text) {
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    value = undefined;
  }
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).join() !== "ads" ||
    typeof value.ads !== "boolean"
  )
    throw Error(
      'web/ads-release.json must be exactly {"ads": false} or {"ads": true}',
    );
  return value.ads;
}

/**
 * Whether the candidate build gets the ad variables: only on a push to
 * master, and only when the switch is on. Pull requests, manual runs and
 * other branches build ad-free whatever the switch says.
 */
export const candidateAds = ({ switchAds, event, ref }) =>
  switchAds === true && event === "push" && ref === CANDIDATE_REF;

/** Why a built release.json does not match the choice, or null. */
export function releaseProblem(release, expected) {
  const ads = releaseAds(release);
  return ads === expected
    ? null
    : `release.json says "ads": ${ads}, but this run's candidate must have "ads": ${expected} (web/ads-release.json and the run's event); with the switch on, check that the repository variables VITE_ADSENSE_CLIENT and VITE_ADSENSE_UNITS are set and valid`;
}

export function main(argv, env = process.env) {
  const [command, ...rest] = argv;
  let switchFile = SWITCH;
  const positional = [];
  for (let i = 0; i < rest.length; i++) {
    if (rest[i] === "--switch") {
      if (!rest[i + 1] || rest[i + 1].startsWith("--"))
        throw Error("Missing value: --switch");
      switchFile = resolve(rest[++i]);
    } else positional.push(rest[i]);
  }
  const expected = candidateAds({
    switchAds: readSwitch(readFileSync(switchFile, "utf8")),
    event: env.GITHUB_EVENT_NAME,
    ref: env.GITHUB_REF,
  });
  if (command === "inputs" && positional.length === 0)
    return `ads=${expected}\n`;
  if (command === "check" && positional.length === 1) {
    const release = JSON.parse(
      readFileSync(join(positional[0], "release.json"), "utf8"),
    );
    const problem = releaseProblem(release, expected);
    if (problem) throw Error(problem);
    return `release.json "ads": ${expected} matches the release switch for this run\n`;
  }
  throw Error(
    "Usage: web-ads-release.mjs inputs [--switch <file>] | check <dist> [--switch <file>]",
  );
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  try {
    process.stdout.write(main(process.argv.slice(2)));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
