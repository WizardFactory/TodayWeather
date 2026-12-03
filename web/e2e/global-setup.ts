import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { DIST } from "./artifact";
import { startIsolationProxy } from "./isolation-proxy";

/**
 * Starts the browsers' isolation proxy for the run (CI-3296-1; its teardown is returned) and fails fast when the
 * artifact under test (web/dist by default) is older than its sources (G22).
 */
export default async function globalSetup() {
  const proxy = await startIsolationProxy();
  try {
    checkArtifact();
  } catch (error) {
    await proxy.close();
    throw error;
  }
  return proxy.close;
}

function checkArtifact() {
  // Explicit opt-out for recording Red runs against a deliberately older build.
  if (process.env.WEB_E2E_ALLOW_STALE_DIST === "1") return;
  const built = statSync(join(DIST, "index.html"), { throwIfNoEntry: false });
  if (!built)
    throw new Error(`${DIST} is missing; run npm run build:web (or the build of that directory) first.`);
  const newest = (path: string): number => {
    const s = statSync(path);
    if (!s.isDirectory()) return s.mtimeMs;
    return Math.max(
      0,
      ...readdirSync(path).map((name) => newest(join(path, name))),
    );
  };
  const sources = Math.max(
    ...[
      "web/src",
      "web/public",
      "web/index.html",
      "web/vite.config.ts",
      "scripts/web-precache.mjs",
      "packages/weather-core/src",
      ...readdirSync("web")
        .filter((name) => name.startsWith(".env"))
        .map((name) => join("web", name)),
    ].map(newest),
  );
  if (sources > built.mtimeMs)
    throw new Error(
      `${DIST} is older than its sources (web app, build config, precache script or weather-core); build it again first.`,
    );
}
