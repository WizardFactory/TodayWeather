import { readFile, writeFile, readdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
/**
 * Writes the service worker of a built artifact with its version and
 * precache list:
 *
 *   node scripts/web-precache.mjs [<artifact directory>]
 *
 * The directory defaults to web/dist; a relative one is resolved from the
 * working directory (the test builds of #3277 use web/dist-ads-fixture and
 * web/dist-adfree).
 */
const root = process.argv[2]
  ? pathToFileURL(resolve(process.argv[2]) + "/")
  : new URL("../web/dist/", import.meta.url);
const assets = (await readdir(new URL("assets/", root)))
  .sort()
  .map((file) => "/assets/" + file);
const shell = [
  "/",
  "/index.html",
  "/icons/favicon.png",
  "/manifest.webmanifest",
  // Early theme script; optional so older or minimal artifacts still build.
  ...(existsSync(new URL("theme.js", root)) ? ["/theme.js"] : []),
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  ...assets,
];
const worker = await readFile(
  new URL("../web/public/sw.js", import.meta.url),
  "utf8",
);
const digest = createHash("sha256").update(worker);
for (const file of shell.filter((file) => file !== "/")) {
  const bytes = await readFile(new URL(file.slice(1), root));
  digest
    .update(file)
    .update("\0")
    .update(String(bytes.length))
    .update("\0")
    .update(bytes);
}
const version = digest.digest("hex").slice(0, 16);
await writeFile(
  new URL("sw.js", root),
  worker
    .replace("__BUILD_VERSION__", version)
    .replace(/\/\*__PRECACHE__\*\/\s*\[[\s\S]*?\]/, JSON.stringify(shell)),
);
