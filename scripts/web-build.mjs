/**
 * Builds the WebApp into another directory for the browser tests of #3277
 * (spec "Build configuration", build table):
 *
 *   node scripts/web-build.mjs --out web/dist-ads-fixture --ads fixture
 *   node scripts/web-build.mjs --out web/dist-adfree --ads none
 *
 * `fixture` builds with the fixture ad values of web/e2e/ads-fixture.json
 * (publisher ca-pub-0000000000000000, which the uploader refuses, BC-5);
 * `none` builds without ad values whatever the environment holds. The other
 * build inputs come from the environment as for `npm run build:web`. The
 * deployment candidate is always the plain `npm run build` into web/dist.
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const FIXTURE = new URL("../web/e2e/ads-fixture.json", import.meta.url);

function options(argv) {
  const result = {};
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i];
    if (!["--out", "--ads"].includes(key)) throw Error("Unknown option: " + key);
    if (!argv[i + 1] || argv[i + 1].startsWith("--"))
      throw Error("Missing value: " + key);
    result[key.slice(2)] = argv[++i];
  }
  if (!result.out || !["fixture", "none"].includes(result.ads))
    throw Error(
      "Usage: web-build.mjs --out <directory> --ads fixture|none",
    );
  const out = resolve(result.out);
  if (out === resolve(ROOT, "web/dist"))
    throw Error(
      "web/dist is the candidate's directory; build it with npm run build",
    );
  return { out, ads: result.ads };
}

const run = (command, args, env, cwd = ROOT) => {
  const result = spawnSync(command, args, { cwd, env, stdio: "inherit" });
  if (result.status !== 0)
    throw Error(`${command} ${args.join(" ")} failed (${result.status})`);
};

try {
  const { out, ads } = options(process.argv.slice(2));
  const fixture = JSON.parse(readFileSync(FIXTURE, "utf8"));
  const env = {
    ...process.env,
    VITE_ADSENSE_CLIENT: ads === "fixture" ? fixture.client : "",
    VITE_ADSENSE_UNITS: ads === "fixture" ? JSON.stringify(fixture.units) : "",
  };
  run(process.execPath, ["packages/design-tokens/generate.mjs"], env);
  run(
    process.execPath,
    [
      resolve(ROOT, "node_modules/vite/bin/vite.js"),
      "build",
      "--outDir",
      out,
      "--emptyOutDir",
    ],
    env,
    resolve(ROOT, "web"),
  );
  run(process.execPath, ["scripts/web-precache.mjs", out], env);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
