/**
 * The live check of specs/issue-3452.md "Link promotion": every page a release
 * links to has to answer directly, with its own canonical address and heading.
 * Addresses come from the fixed list, never from a document or an option. Only
 * tests pass a transport or a shorter deadline; no command line option or
 * environment variable does.
 */
import { SITE_ORIGIN, TARGETS, readPageFacts } from "./site-links.mjs";

const TIMEOUT_MS = 10_000;
const MAX_BYTES = 1024 * 1024;
const TYPES = {
  html: { accept: "text/html", name: "HTML", pattern: /^text\/html[\t ]*(?:;[\t ]*charset=(?:utf-8|"utf-8")[\t ]*)?$/i },
  json: { accept: "application/json", name: "JSON", pattern: /^application\/json[\t ]*(?:;[\t ]*charset=(?:utf-8|"utf-8")[\t ]*)?$/i },
};

async function readBody(url, { accept, name, pattern }, fetcher, signal) {
  const response = await fetcher(url, {
    method: "GET",
    redirect: "manual",
    cache: "no-store",
    headers: { accept, "user-agent": "release-target-check" },
    signal,
  });
  const reader = response.body?.getReader();
  try {
    if (response.status !== 200) throw Error(`answered ${response.status} instead of 200`);
    if (response.redirected || (response.url && response.url !== url)) throw Error("was redirected");
    if (response.headers.has("refresh")) throw Error("has a Refresh header");
    const type = response.headers.get("content-type") ?? "";
    if (!pattern.test(type)) throw Error(`is not ${name} in UTF-8`);
    const length = response.headers.get("content-length");
    if (Number(length) > MAX_BYTES) throw Error("is larger than 1 MiB");
    if (!reader) throw Error("has no content");
    const chunks = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength; // decoded bytes, whatever the transfer encoding
      if (size > MAX_BYTES) throw Error("is larger than 1 MiB");
      chunks.push(value);
    }
    if (length !== null && !response.headers.has("content-encoding") && Number(length) !== size)
      throw Error("is incomplete");
    return Buffer.concat(chunks);
  } catch (error) {
    // Do not wait: a stalled transport must not hold the result back.
    reader?.cancel().catch(() => {});
    throw error;
  }
}

/**
 * The exact bytes of a direct `200`, after the transfer encoding only. Address
 * and type are the caller's constants.
 */
export async function readDirect(url, type, { fetcher = fetch, timeoutMs = TIMEOUT_MS } = {}) {
  const abort = new AbortController();
  let timer;
  const deadline = new Promise((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(Error(`did not answer within the time limit of ${timeoutMs} ms`));
      abort.abort();
    }, timeoutMs);
  });
  try {
    const body = readBody(url, TYPES[type], fetcher, abort.signal);
    body.catch(() => {}); // may still fail after the deadline has won
    return await Promise.race([body, deadline]);
  } finally {
    clearTimeout(timer);
  }
}

export function decodeUtf8(bytes) {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw Error("is not valid UTF-8");
  }
}

async function checkTarget(path, options) {
  if (!Object.hasOwn(TARGETS, path)) throw Error("Refusing to check an address that is not a known target");
  const url = SITE_ORIGIN + path;
  try {
    const { canonicals, headings } = readPageFacts(decodeUtf8(await readDirect(url, "html", options)));
    if (canonicals.length !== 1 || canonicals[0] !== url) throw Error("does not have its own canonical address");
    if (headings.length !== 1 || headings[0] !== TARGETS[path]) throw Error("does not have its expected heading");
  } catch (error) {
    throw Error(`Linked page ${url} is not ready: ${error.message}`);
  }
}

/** Resolves when every given target is ready; throws for the first one that is not. */
export async function checkTargets(paths, options) {
  for (const path of paths) await checkTarget(path, options);
}
