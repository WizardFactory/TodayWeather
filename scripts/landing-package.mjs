/**
 * The files of a manual release of the marketing pages (specs/issue-3452.md
 * "Link promotion"): the three pages in one form, the assets of the commit and
 * the root files. The same sources, commit, form and measurement setting give
 * the same bytes. The list of keys is closed; a sitemap is never one of them.
 *
 * It needs no packages and no Git, and it writes nothing public.
 */
import { spawnSync } from "node:child_process";
import { readdir } from "node:fs/promises";
import { extname, join } from "node:path";
import { MARKETING_PAGES, linkPage, packageForm } from "./landing-links.mjs";
import { SITE_ORIGIN } from "./site-links.mjs";
import { readRegularFile, requireValue, sha256 } from "./web-provenance.mjs";

export const HOST = "todayweather.ai";
export const FORMS = ["linked", "unlinked"];
/** The files of landing/assets. A new asset is named here in a reviewed change. */
export const ASSET_FILES = Object.freeze([
  "android-daily.webp", "android-widget.webp", "app-icon.png", "ios-hourly.webp", "ios-widget-designs.webp",
  "ios-widget-edit.webp", "ios-widget-home.webp", "ios-widget.webp", "landing-analytics.js", "landing-sans-OFL.txt",
  "landing-sans.woff2", "store-qr.svg", "web-desktop-dark.webp", "web-desktop.webp", "web-mobile-dark.webp",
  "web-mobile.webp", "winter-hourly.webp",
]);
const SCRIPT = "landing-analytics.js";
const FONT_IN_SOURCE = 'url("assets/landing-sans.woff2")';

const COMMIT = /^[0-9a-f]{40}$/;
const SHA256 = /^[0-9a-f]{64}$/;
const MEASUREMENT_ID = /^(?:G-[A-Z0-9]+)?$/;
const SHARE_IMAGE = /^og\/ko-([0-9a-f]{8})\.png$/;
const HASHED = /^(?:landing-([0-9a-f]{12})\.css|landing-analytics-([0-9a-f]{12})\.js)$/;
const IMMUTABLE = "public, max-age=31536000, immutable";
const DAY = "public, max-age=86400";
const ASSET_TYPES = {
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".woff2": "font/woff2",
  ".png": "image/png",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
};
/**
 * The root files. An object of an earlier manual upload can have the second
 * spelling of a type; with equal bytes it counts as unchanged.
 */
const ROOT_FILES = {
  "robots.txt": { types: ["text/plain; charset=utf-8", "text/plain"], cacheControl: "public, max-age=3600" },
  "favicon.ico": { types: ["image/x-icon", "image/vnd.microsoft.icon"], cacheControl: DAY },
  "apple-touch-icon.png": { types: ["image/png"], cacheControl: DAY },
};
const PAGE_HEADERS = { types: ["text/html; charset=utf-8"], cacheControl: "public, max-age=0, must-revalidate" };
const PAGE_KEYS = MARKETING_PAGES.map(({ key }) => key);

export const assetPrefix = (commit) => {
  requireValue(typeof commit === "string" && COMMIT.test(commit), "Give the full commit: 40 lowercase hexadecimal digits");
  return `landing-assets/${commit.slice(0, 12)}/`;
};
export const isPage = (key) => PAGE_KEYS.includes(key);
export const isAsset = (key) => key.startsWith("landing-assets/");
export const isShareImage = (key) => SHARE_IMAGE.test(key);
export const isRoot = (key) => Object.hasOwn(ROOT_FILES, key) || isShareImage(key);

/** The allowed types, the preferred one first, and the cache header of a key. Undefined for any other key. */
function headersOf(key, commit) {
  if (isPage(key)) return PAGE_HEADERS;
  if (Object.hasOwn(ROOT_FILES, key)) return ROOT_FILES[key];
  if (isShareImage(key)) return { types: ["image/png"], cacheControl: DAY };
  const prefix = assetPrefix(commit);
  if (!key.startsWith(prefix)) return undefined;
  const name = key.slice(prefix.length);
  const known = name === "tokens.css" || HASHED.test(name) || (ASSET_FILES.includes(name) && name !== SCRIPT);
  return known ? { types: [ASSET_TYPES[extname(name)]], cacheControl: IMMUTABLE } : undefined;
}

/** Whether an object that has the bytes of a release file also has its headers. */
export function hasReleaseHeaders(key, { contentType, cacheControl }, commit) {
  const headers = headersOf(key, commit);
  return headers !== undefined && headers.types.includes(contentType) && headers.cacheControl === cacheControl;
}

const byKey = (a, b) => (a < b ? -1 : Number(a > b));

/** Assets before the files that use them, and the home page last. */
export function uploadOrder(keys) {
  const rank = (key) => (isAsset(key) ? 0 : isRoot(key) ? 1 : key === "index.html" ? 3 : 2);
  return [...keys].sort((a, b) => rank(a) - rank(b) || byKey(a, b));
}

/** One digest over the sorted keys and hashes, in the format of `shasum -a 256`. */
export const digestOf = (entries) =>
  sha256([...entries].sort((a, b) => byKey(a.key, b.key)).map(({ key, sha256: hash }) => `${hash}  ${key}\n`).join(""));
const hashesOf = (files) => [...files].map(([key, { bytes }]) => ({ key, sha256: sha256(bytes) }));
export const packageDigest = (files) => digestOf(hashesOf(files));

/** Checks that a list of keys and hashes is exactly one release of the commit. */
function checkInventory(entries, commit) {
  const prefix = assetPrefix(commit);
  const keys = entries.map(({ key }) => key);
  for (const key of keys) requireValue(headersOf(key, commit), `${key} is not a file of a marketing release`);
  const required = [...PAGE_KEYS, ...Object.keys(ROOT_FILES),
    ...["tokens.css", ...ASSET_FILES.filter((name) => name !== SCRIPT)].map((name) => prefix + name)];
  for (const key of required) requireValue(keys.includes(key), `The release lacks ${key}`);
  const one = (pattern, name) => {
    const found = entries.filter(({ key }) => pattern.test(key));
    requireValue(found.length === 1, `The release needs one ${name}`);
    return found[0];
  };
  const image = one(SHARE_IMAGE, "share image");
  requireValue(image.sha256.startsWith(SHARE_IMAGE.exec(image.key)[1]), "The name of the share image differs from its hash");
  for (const [pattern, name] of [[/\/landing-([0-9a-f]{12})\.css$/, "stylesheet"], [/\/landing-analytics-([0-9a-f]{12})\.js$/, "analytics script"]]) {
    const { key, sha256: hash } = one(pattern, name);
    requireValue(hash.startsWith(pattern.exec(key)[1]), `The name of the ${name} differs from its hash`);
  }
  requireValue(new Set(keys).size === keys.length && keys.length === required.length + 3, "The release has a file twice");
}

const decode = (bytes, key) => {
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw Error(`${key} is not valid UTF-8`);
  }
};

/** The one share image that the three pages name, as a key. */
function shareImageOf(documents) {
  const keys = new Set([...documents].map(([address, html]) => {
    const urls = [...html.matchAll(/<meta property="og:image" content="([^"]*)">/g)].map((match) => match[1]);
    requireValue(urls.length === 1 && urls[0].startsWith(`${SITE_ORIGIN}/`), `${address} needs one share image of ${HOST}`);
    return urls[0].slice(SITE_ORIGIN.length + 1);
  }));
  const [key] = keys;
  requireValue(keys.size === 1 && isShareImage(key), "The three pages must name the same share image, og/ko-<hash>.png");
  return key;
}

/** Checks the exact bytes and headers of a complete package. Gives its form. */
export function checkPackage(files, { commit }) {
  checkInventory(hashesOf(files), commit);
  for (const [key, file] of files) requireValue(hasReleaseHeaders(key, file, commit), `${key} has a wrong type or cache header`);
  const documents = new Map(MARKETING_PAGES.map(({ address, key }) => [address, decode(files.get(key).bytes, key)]));
  const form = packageForm(documents);
  requireValue(files.has(shareImageOf(documents)), "The package lacks the share image of its pages");
  for (const [address, html] of documents) {
    requireValue(!html.includes("../") && !html.includes("<!-- landing-"), `${address} is not a packaged page`);
    const used = [...html.matchAll(/landing-assets\/[^"'\s),]+/g)].map(([key]) => key);
    requireValue(used.length > 0, `${address} uses no asset`);
    for (const key of used) requireValue(files.has(key), `${address} uses a missing asset: ${key}`);
  }
  return { form };
}

/** Runs one script of the sources with nothing of this environment but `env`. */
function runSource(root, script, { input, env = {} } = {}) {
  const result = spawnSync(process.execPath, [join(root, script)], { cwd: root, input, env, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
  requireValue(!result.error && result.status === 0, `${script} failed`);
  return result.stdout;
}

/**
 * Builds the package from a source tree, as key → { bytes, contentType,
 * cacheControl }. The tree's token generator and consent step run in it; the
 * generator writes its ignored output there. `measurementId` is required, and
 * empty for pages without the consent step.
 */
export async function buildPackage({ root, commit, form, measurementId }) {
  const prefix = assetPrefix(commit);
  requireValue(FORMS.includes(form), "Give the form of the pages: linked or unlinked");
  requireValue(typeof measurementId === "string" && MEASUREMENT_ID.test(measurementId), "Set LANDING_GA_ID to the approved measurement ID, or to an empty value for pages without measurement");
  const read = (path) => readRegularFile(join(root, path), path);
  const names = await readdir(join(root, "landing/assets"));
  const unnamed = names.find((name) => !ASSET_FILES.includes(name));
  requireValue(unnamed === undefined, `landing/assets has an asset that the release does not name: ${unnamed}`);
  runSource(root, "packages/design-tokens/generate.mjs");

  const contents = new Map();
  const hashed = (name, bytes) => name.replace(/(\.\w+)$/, `-${sha256(bytes).slice(0, 12)}$1`);
  contents.set(`${prefix}tokens.css`, await read("packages/design-tokens/generated/tokens.css"));
  const css = decode(await read("landing/landing.css"), "landing.css");
  requireValue(css.split(FONT_IN_SOURCE).length === 2, "landing.css must load the subset font once");
  const stylesheet = Buffer.from(css.replace(FONT_IN_SOURCE, 'url("landing-sans.woff2")'));
  const stylesheetName = hashed("landing.css", stylesheet);
  contents.set(prefix + stylesheetName, stylesheet);
  const script = await read(`landing/assets/${SCRIPT}`);
  const scriptName = hashed(SCRIPT, script);
  contents.set(prefix + scriptName, script);
  for (const name of ASSET_FILES) if (name !== SCRIPT) contents.set(prefix + name, await read(`landing/assets/${name}`));

  const sources = new Map();
  for (const { address, source } of MARKETING_PAGES) sources.set(address, decode(await read(source), source));
  const shareImage = shareImageOf(sources);
  for (const key of [...Object.keys(ROOT_FILES), shareImage]) contents.set(key, await read(`landing/root/${key}`));

  for (const { address, key } of MARKETING_PAGES) {
    const source = sources.get(address);
    // The links are checked in both forms, so a source with a link of its own is refused in both.
    const linked = linkPage(source, address);
    const page = (form === "linked" ? linked : source)
      .replace(/(?:\.\.\/)+packages\/design-tokens\/generated\/tokens\.css/g, `/${prefix}tokens.css`)
      .replace(/(?:\.\.\/)+landing\.css/g, `/${prefix}${stylesheetName}`)
      .replace(/(?:\.\.\/)+assets\//g, `/${prefix}`);
    const rendered = runSource(root, "landing/src/analytics/render.mjs", { input: page, env: { LANDING_GA_ID: measurementId } });
    contents.set(key, Buffer.from(rendered.replaceAll(`/${prefix}${SCRIPT}`, `/${prefix}${scriptName}`)));
  }
  const files = new Map(uploadOrder(contents.keys()).map((key) => {
    const { types, cacheControl } = headersOf(key, commit);
    return [key, { bytes: contents.get(key), contentType: types[0], cacheControl }];
  }));
  requireValue(checkPackage(files, { commit }).form === form, "The package has another form than the one asked for");
  return files;
}

/* ------------------------------- Receipt ------------------------------- */

const FIELDS = ["version", "host", "sourceCommit", "form", "siteActivationDigest", "packageDigest", "files"];
const FILE_FIELDS = ["key", "sha256", "contentType", "cacheControl"];
const sameFields = (value, fields) =>
  value !== null && typeof value === "object" && !Array.isArray(value) && Object.keys(value).join() === fields.join();

function checkReceipt(receipt) {
  requireValue(
    sameFields(receipt, FIELDS) && receipt.version === 1 && receipt.host === HOST && FORMS.includes(receipt.form) &&
      Array.isArray(receipt.files) &&
      receipt.files.every((file, index) => sameFields(file, FILE_FIELDS) && typeof file.key === "string" &&
        typeof file.sha256 === "string" && SHA256.test(file.sha256) &&
        (index === 0 || receipt.files[index - 1].key < file.key)),
    "The receipt has an invalid or unknown field, or another order",
  );
  requireValue(
    receipt.form === "linked"
      ? typeof receipt.siteActivationDigest === "string" && SHA256.test(receipt.siteActivationDigest)
      : receipt.siteActivationDigest === null,
    "The receipt of a linked release names its activation record, and that of an unlinked one names none",
  );
  try {
    checkInventory(receipt.files, receipt.sourceCommit);
  } catch (error) {
    throw Error(`The receipt is not that of a complete release: ${error.message}`);
  }
  for (const file of receipt.files)
    requireValue(hasReleaseHeaders(file.key, file, receipt.sourceCommit), `The receipt has a wrong header for ${file.key}`);
  requireValue(receipt.packageDigest === digestOf(receipt.files), "The receipt has another package digest than its files");
  return receipt;
}

/** What the approver releases. It holds no account detail, and nothing is added to it after an upload. */
export const createReceipt = ({ commit, files, form, siteActivationDigest }) => checkReceipt({
  version: 1,
  host: HOST,
  sourceCommit: commit,
  form,
  siteActivationDigest,
  packageDigest: packageDigest(files),
  files: [...files].map(([key, { bytes, contentType, cacheControl }]) => ({ key, sha256: sha256(bytes), contentType, cacheControl }))
    .sort((a, b) => byKey(a.key, b.key)),
});

/** The approver records the SHA-256 of exactly this text in the private release log. */
export const serializeReceipt = (receipt) => JSON.stringify(receipt, null, 2) + "\n";

export function parseReceipt(text) {
  let receipt;
  try {
    receipt = JSON.parse(text);
  } catch {
    throw Error("The receipt is not valid JSON");
  }
  checkReceipt(receipt);
  requireValue(serializeReceipt(receipt) === text, "The receipt is not spelled as the release tool writes it");
  return receipt;
}
