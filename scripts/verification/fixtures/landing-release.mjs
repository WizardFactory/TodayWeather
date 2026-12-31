/**
 * Synthetic surroundings of the marketing release tool (#3457 SC-5c): a local
 * Git origin, a versioned bucket in memory behind `aws s3api` arguments, and the
 * linked pages. Nothing here is a real commit, approval, account or object, and
 * nothing reaches a network.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { MARKETING_PAGES } from "../../landing-links.mjs";

export const repository = fileURLToPath(new URL("../../../", import.meta.url));
export const BUCKET = "synthetic-landing";
export const MEASUREMENT_ID = "G-DUMMY0000";
export const RECORD = {
  version: 1,
  host: "todayweather.ai",
  runId: "3f2b8c1e-5d47-4a90-8b6f-0c9d1e2f3a4b",
  sourceCommit: "c3".repeat(20),
  completedAt: "2026-12-30T03:12:45Z",
  result: "SUCCEEDED",
};
export const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

/* ------------------------------- Origin ------------------------------- */

const SOURCES = [
  "landing/ko", "landing/assets", "landing/root", "landing/src", "landing/landing.css",
  "packages/design-tokens/generate.mjs", "packages/design-tokens/resolver.mjs", "packages/design-tokens/tokens.json", "packages/design-tokens/package.json",
  "web/public/theme.js", "scripts/pwa-theme-generate.mjs",
  "scripts/landing-links.mjs", "scripts/landing-package.mjs", "scripts/landing-release.mjs",
  "scripts/site-links.mjs", "scripts/site-activation.mjs", "scripts/site-target-check.mjs", "scripts/web-provenance.mjs",
];

/**
 * A repository whose `master` has, on its first-parent line, `old`, `release`
 * and a later `latest`. `side` came in as the second parent of a merge and
 * `integration` is on a branch only. `altered` is on master with another tool.
 * `image`, the last one, is `release` with another share image.
 */
export function createOrigin(folder) {
  mkdirSync(folder, { recursive: true });
  const git = (...args) => {
    const result = spawnSync("git", args, {
      cwd: folder, encoding: "utf8",
      env: {
        PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null",
        GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.invalid", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.invalid",
        GIT_AUTHOR_DATE: "2026-12-30T00:00:00Z", GIT_COMMITTER_DATE: "2026-12-30T00:00:00Z",
      },
    });
    if (result.status !== 0) throw Error(`git ${args[0]}: ${result.stderr}`);
    return result.stdout.trim();
  };
  const commit = (message) => {
    git("add", "-A", "-f");
    git("commit", "-q", "--allow-empty", "-m", message);
    return git("rev-parse", "HEAD");
  };
  const edit = (path, change) => writeFileSync(join(folder, path), change(readFileSync(join(folder, path), "utf8")));
  git("init", "-q", "-b", "master");
  for (const path of SOURCES) {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    cpSync(join(repository, path), join(folder, path), { recursive: true });
  }
  const page = "landing/ko/compare/index.html";
  const current = readFileSync(join(folder, page), "utf8");
  edit(page, (html) => html.replace("</main>", "<p>오늘</p></main>"));
  const old = commit("old");
  git("checkout", "-q", "-b", "feature");
  const side = commit("side");
  git("checkout", "-q", "master");
  writeFileSync(join(folder, page), current);
  commit("release sources");
  git("merge", "-q", "--no-ff", "-m", "release", "feature");
  const release = git("rev-parse", "HEAD");
  git("checkout", "-q", "-b", "integration");
  const integration = commit("integration");
  git("checkout", "-q", "master");
  edit("scripts/landing-links.mjs", (text) => `${text}// another tool\n`);
  const altered = commit("altered");
  git("checkout", "-q", release, "--", "scripts");
  edit("landing/root/robots.txt", (text) => `${text}\n`);
  const latest = commit("latest");
  git("checkout", "-q", release, "--", "landing");
  const [name] = readdirSync(join(folder, "landing/root/og"));
  const other = Buffer.concat([readFileSync(join(folder, "landing/root/og", name)), Buffer.from("other")]);
  const shareImage = `og/ko-${sha256(other).slice(0, 8)}.png`;
  rmSync(join(folder, "landing/root/og", name));
  writeFileSync(join(folder, "landing/root", shareImage), other);
  for (const { source } of MARKETING_PAGES) edit(source, (html) => html.replaceAll(`og/${name}`, shareImage));
  const image = commit("another share image");
  return { url: `file://${folder}`, shareImage, commits: { old, side, release, integration, altered, latest, image } };
}

/* -------------------------------- Bucket -------------------------------- */

const refuse = (code) => {
  throw Error(`AWS failed (${code})`);
};
/** The options the real `aws s3api` commands have and the tool may use. */
const COMMANDS = {
  "get-bucket-versioning": ["--bucket", "--output"],
  "list-objects-v2": ["--bucket", "--prefix", "--continuation-token", "--output", "--no-paginate"],
  "get-object": ["--bucket", "--key", "--version-id", "--output"],
  "put-object": ["--bucket", "--key", "--body", "--content-type", "--cache-control", "--checksum-sha256", "--if-match", "--if-none-match", "--output"],
};

/** A versioned bucket. `calls` has every command in order; `before` can fail one. */
export class Bucket {
  constructor() {
    this.objects = new Map(); // key → versions, the newest last
    this.calls = [];
    this.versioning = "Enabled";
    this.before = () => {};
    this.after = (_name, _key, answer) => answer;
    this.count = 0;
    this.run = async (args) => this.execute(args);
  }
  /** A bucket with the same versions and no calls yet. */
  copy() {
    const bucket = new Bucket();
    bucket.count = this.count;
    for (const [key, versions] of this.objects) bucket.objects.set(key, versions.map((version) => ({ ...version })));
    return bucket;
  }
  put(key, bytes, headers = {}) {
    const version = {
      bytes: Buffer.from(bytes), VersionId: `v${++this.count}`, ETag: `"${sha256(bytes).slice(0, 32)}-${this.count}"`,
      ContentType: "text/html; charset=utf-8", CacheControl: "public, max-age=0, must-revalidate", ...headers,
    };
    this.objects.set(key, [...(this.objects.get(key) ?? []), version]);
    return version;
  }
  current(key) {
    return this.objects.get(key)?.at(-1);
  }
  /** Every key with the hash and headers of its current object. */
  state() {
    return Object.fromEntries([...this.objects.keys()].sort().map((key) => {
      const { bytes, ContentType, CacheControl } = this.current(key);
      return [key, `${sha256(bytes)} ${ContentType} ${CacheControl}`];
    }));
  }
  writes() {
    return this.calls.filter(([name]) => name === "put-object").map(([, key]) => key);
  }
  execute(args) {
    const [service, name, ...rest] = args;
    if (service !== "s3api" || !COMMANDS[name]) throw Error(`Unexpected command: ${service} ${name}`);
    const options = {};
    let outfile;
    for (let i = 0; i < rest.length; i++) {
      if (!rest[i].startsWith("--")) {
        if (outfile || name !== "get-object") throw Error(`Unexpected argument of ${name}`);
        outfile = rest[i];
      } else if (!COMMANDS[name].includes(rest[i])) throw Error(`Unknown option of ${name}: ${rest[i]}`);
      else options[rest[i]] = rest[i] === "--no-paginate" ? true : rest[++i];
    }
    if (options["--bucket"] !== BUCKET) throw Error("Unexpected bucket");
    const key = options["--key"] ?? options["--prefix"] ?? "";
    this.calls.push([name, key, options]);
    this.before(name, key, this.writes().length);
    return JSON.stringify(this.after(name, key, this.answer(name, key, options, outfile)));
  }
  answer(name, key, options, outfile) {
    if (name === "get-bucket-versioning") return this.versioning ? { Status: this.versioning } : {};
    if (name === "list-objects-v2") {
      const Contents = [...this.objects.keys()].filter((entry) => entry.startsWith(key)).sort().map((Key) => ({ Key }));
      return { IsTruncated: false, KeyCount: Contents.length, ...(Contents.length ? { Contents } : {}) };
    }
    if (name === "get-object") {
      const versions = this.objects.get(key) ?? [];
      const wanted = options["--version-id"];
      const version = wanted ? versions.find(({ VersionId }) => VersionId === wanted) : versions.at(-1);
      if (!version) refuse(wanted ? "NoSuchVersion" : "NoSuchKey");
      const { bytes, ...info } = version;
      writeFileSync(outfile, bytes);
      return { ...info, ContentLength: bytes.length };
    }
    const bytes = readFileSync(options["--body"]);
    if (createHash("sha256").update(bytes).digest("base64") !== options["--checksum-sha256"]) refuse("BadDigest");
    const present = this.current(key);
    if (options["--if-none-match"] !== undefined && present) refuse("PreconditionFailed");
    if (options["--if-match"] !== undefined && options["--if-match"] !== present?.ETag) refuse("PreconditionFailed");
    const { VersionId, ETag } = this.put(key, bytes, { ContentType: options["--content-type"], CacheControl: options["--cache-control"] });
    return { VersionId, ETag, ChecksumSHA256: options["--checksum-sha256"] };
  }
}

/** What other writers own in the bucket. No release may change it. */
export function addForeignObjects(bucket) {
  const xml = { ContentType: "application/xml; charset=utf-8" };
  bucket.put("sitemap.xml", "<urlset>hourly</urlset>", xml);
  for (const key of ["404.html", "ko/weather/index.html", "ko/guide/index.html", "ko/help/index.html", "mobile/privacy.html", "naver0000.html"]) bucket.put(key, `foreign ${key}`);
  for (const key of ["ads.txt", "app-ads.txt"]) bucket.put(key, `foreign ${key}`, { ContentType: "text/plain" });
  bucket.put("site-assets/0123456789ab/site.css", "main{}", { ContentType: "text/css; charset=utf-8" });
  return Object.keys(bucket.state());
}

/* -------------------------------- Targets -------------------------------- */

export const HEADINGS = { "/ko/weather/": "도시별 날씨", "/ko/guide/": "날씨 가이드", "/ko/help/": "오늘날씨 이용 안내" };
export const targetPage = (address, { heading = HEADINGS[address], canonical = `https://todayweather.ai${address}` } = {}) =>
  `<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>x</title><link rel="canonical" href="${canonical}"></head><body><main><h1>${heading}</h1></main></body></html>`;
const html = (body, init = {}) => new Response(body, { headers: { "content-type": "text/html; charset=utf-8" }, ...init });

/** The public site. `change` maps an address to another answer; `requests` has every address asked for. */
export function publicSite({ change = {}, bucket } = {}) {
  const requests = [];
  const fetcher = async (url, { signal } = {}) => {
    const { origin, pathname } = new URL(url);
    if (origin !== "https://todayweather.ai") throw Error(`Unexpected request to ${origin}`);
    requests.push(pathname);
    if (change[pathname]) return change[pathname](signal);
    if (HEADINGS[pathname]) return html(targetPage(pathname));
    const page = bucket?.current(`${pathname.slice(1)}index.html`);
    return page ? html(page.bytes) : html("missing", { status: 404 });
  };
  return { fetcher, requests, change };
}
export const broken = {
  "a missing page": () => html("x", { status: 404 }),
  "a closed page": () => html("x", { status: 403 }),
  "a redirect": () => new Response(null, { status: 301, headers: { location: "https://todayweather.ai/" } }),
  "another heading": () => html(targetPage("/ko/guide/", { heading: "안내" })),
  "another canonical address": () => html(targetPage("/ko/guide/", { canonical: "https://todayweather.ai/ko/help/" })),
  "another type": () => new Response(targetPage("/ko/guide/"), { headers: { "content-type": "text/plain" } }),
  "no answer in time": (signal) => new Promise((_resolve, reject) => signal?.addEventListener("abort", () => reject(Error("aborted")))),
};

export const removeFolder = (folder) => rmSync(folder, { recursive: true, force: true });
