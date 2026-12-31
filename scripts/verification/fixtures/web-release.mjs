/**
 * Synthetic WebApp releases for the offline tests of the release tools (#3459
 * SC-7b): a complete artifact, its archive, GitHub's answers about it and the
 * linked page. Nothing here is a real run, artifact or approval, and nothing
 * reaches a network.
 */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { crc32 } from "node:zlib";
import { activationDigest } from "../../site-activation.mjs";

export const COMMIT = "a1".repeat(20);
export const RUN_ID = 9001;
export const ARTIFACT_ID = 7001;
export const TAG = "webapp/v9.9.9";
export const TOKEN = "synthetic-token";
export const CITY = "https://todayweather.ai/ko/weather/";
export const APP = "https://app.todayweather.ai/";
export const RECORD = {
  version: 1,
  host: "todayweather.ai",
  runId: "3f2b8c1e-5d47-4a90-8b6f-0c9d1e2f3a4b",
  sourceCommit: "c3".repeat(20),
  completedAt: "2026-12-30T03:12:45Z",
  result: "SUCCEEDED",
};
export const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

const shell = (body) =>
  `<!doctype html><html lang="ko"><head><meta charset="UTF-8"/><script src="/theme.js"></script><script type="module" crossorigin src="/assets/index-AbCd1234.js"></script></head><body>${body}<div id="root"></div></body></html>`;
export const LINKED = shell(`<noscript><h1>오늘날씨</h1><a href="${CITY}">도시별 날씨 보기</a></noscript>`);
export const LINK_FREE = shell("");

export const cityPage = (heading = "도시별 날씨", canonical = CITY) =>
  `<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>x</title><link rel="canonical" href="${canonical}"></head><body><main><h1>${heading}</h1></main></body></html>`;

/** The files of a complete live/direct build. */
export const artifactFiles = ({ index = LINK_FREE, commit = COMMIT } = {}) => ({
  "index.html": index,
  "sw.js": 'const VERSION="abc";',
  "theme.js": "/* theme */",
  "manifest.webmanifest": "{}",
  "icons/icon-192.png": "icon 192",
  "icons/icon-512.png": "icon 512",
  "assets/index-AbCd1234.js": "export {};",
  "release.json": JSON.stringify({
    schemaVersion: 1,
    siteOrigin: "https://app.todayweather.ai",
    transport: "direct",
    mode: "live",
    apiOrigin: "https://todayweather.wizardfactory.net",
    ads: false,
    commit,
    builtAt: "2026-12-30T00:00:00.000Z",
  }),
});

export function writeFiles(dir, files) {
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), content);
  }
  return dir;
}

/** Every file below a directory as { path: bytes }. */
export const readFiles = (dir) =>
  Object.fromEntries(
    readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name))
      .map((file) => [file.slice(dir.length + 1), readFileSync(file)]),
  );

/** A stored (uncompressed) zip. An entry is [name, content, unix mode]. */
export function zip(entries) {
  const locals = [];
  const central = [];
  let offset = 0;
  for (const [name, content, mode = 0o100644] of entries) {
    const file = Buffer.from(name);
    const data = Buffer.from(content);
    const common = Buffer.alloc(26);
    common.writeUInt16LE(20, 0);
    common.writeUInt16LE(0x800, 2); // UTF-8 names
    common.writeUInt16LE(0x21, 8);
    common.writeUInt32LE(crc32(data), 10);
    common.writeUInt32LE(data.length, 14);
    common.writeUInt32LE(data.length, 18);
    common.writeUInt16LE(file.length, 22);
    const local = Buffer.concat([Buffer.from("PK\x03\x04", "latin1"), common, file, data]);
    const tail = Buffer.alloc(14);
    tail.writeUInt32LE((mode << 16) >>> 0, 6);
    tail.writeUInt32LE(offset, 10);
    central.push(Buffer.concat([Buffer.from("PK\x01\x02\x14\x03", "latin1"), common, tail, file]));
    locals.push(local);
    offset += local.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(18);
  end.writeUInt16LE(entries.length, 4);
  end.writeUInt16LE(entries.length, 6);
  end.writeUInt32LE(directory.length, 8);
  end.writeUInt32LE(offset, 12);
  return Buffer.concat([...locals, directory, Buffer.from("PK\x05\x06", "latin1"), end]);
}

/** One published release: archive, manifest and GitHub's records about them. */
export function release(files, { commit = COMMIT, archive = zip(Object.entries(files)) } = {}) {
  const repository = "WizardFactory/TodayWeather";
  const manifest = {
    schemaVersion: 1,
    target: "webapp",
    sourceCommit: commit,
    buildRunId: RUN_ID,
    artifactId: ARTIFACT_ID,
    artifactDigest: "sha256:" + sha256(archive),
    rollbackReference: "webapp-change-synthetic",
  };
  return {
    archive,
    manifest,
    run: {
      id: RUN_ID,
      event: "push",
      head_branch: "master",
      head_sha: commit,
      status: "completed",
      conclusion: "success",
      path: ".github/workflows/web.yml",
      repository: { full_name: repository },
      head_repository: { full_name: repository },
    },
    artifact: {
      id: ARTIFACT_ID,
      name: "web-static-dist",
      expired: false,
      digest: manifest.artifactDigest,
      workflow_run: { id: RUN_ID, head_sha: commit, head_branch: "master" },
    },
    release: {
      id: 55,
      tag_name: TAG,
      draft: false,
      prerelease: false,
      body: "```release-manifest\n" + JSON.stringify(manifest) + "\n```",
    },
    environment: {
      name: "webapp-production",
      can_admins_bypass: false,
      protection_rules: [
        { type: "required_reviewers", prevent_self_review: true, reviewers: [{ type: "User" }] },
      ],
      deployment_branch_policy: { protected_branches: false, custom_branch_policies: true },
    },
    policies: { branch_policies: [{ name: "master", type: "branch" }] },
  };
}

/** The approved candidate file, as the release guard writes it. */
export function candidate({ manifest }, record = null) {
  const siteActivationDigest = record && activationDigest(record);
  return {
    ...manifest,
    tag: TAG,
    releaseId: 55,
    siteActivation: record,
    siteActivationDigest,
    artifactBinding: {
      artifactDigest: manifest.artifactDigest,
      sourceCommit: manifest.sourceCommit,
      siteActivationDigest,
    },
  };
}

/** Answers of the public WebApp that serves these files. */
export const publicApp = (files) => (path) => {
  const file = path || "index.html";
  return Object.hasOwn(files, file)
    ? new Response(files[file], { headers: { "content-type": HEADERS[file.split(".").pop()] } })
    : new Response("", { status: 403 });
};

/**
 * A transport that knows GitHub's API for one release, the city index and the
 * public WebApp. `site` answers the live check, `app` a path of the WebApp;
 * `log` receives one line for each request.
 */
export function transport(published, { site = () => cityPage(), app = publicApp({}), log = [] } = {}) {
  const api = "https://api.github.com/repos/WizardFactory/TodayWeather/";
  const { sourceCommit, buildRunId, artifactId } = published.manifest;
  const routes = {
    [`releases/tags/${encodeURIComponent(TAG)}`]: () => published.release,
    [`git/ref/tags/${encodeURIComponent(TAG)}`]: () => ({
      object: { type: "commit", sha: sourceCommit },
    }),
    [`actions/runs/${buildRunId}`]: () => published.run,
    [`actions/artifacts/${artifactId}`]: () => published.artifact,
    "environments/webapp-production": () => published.environment,
    "environments/webapp-production/deployment-branch-policies?per_page=100": () => published.policies,
  };
  return async (url, init = {}) => {
    if (url === CITY) {
      log.push("site " + url);
      const answer = await site();
      return answer instanceof Response
        ? answer
        : new Response(answer, { headers: { "content-type": "text/html; charset=utf-8" } });
    }
    if (String(url).startsWith(APP)) {
      log.push("app " + url);
      return app(url.slice(APP.length));
    }
    if (!String(url).startsWith(api)) throw Error("Unexpected request: " + url);
    const path = url.slice(api.length);
    log.push("github " + path);
    if (init.headers?.Authorization !== `Bearer ${TOKEN}`) return new Response("", { status: 401 });
    if (path === `actions/artifacts/${artifactId}/zip`)
      return published.artifact.expired ? new Response("", { status: 410 }) : new Response(published.archive);
    const value = routes[path]?.();
    return value ? Response.json(value) : new Response("", { status: 404 });
  };
}

/**
 * Command line, environment and `node --import` module that let a child
 * process upload `dist` as an approved release. `site` is [status, body] of the
 * linked page; `log` receives the child's requests.
 */
export function approval(dist, root, { record = null, site = [200, cityPage()], change = () => {} } = {}) {
  const files = readFiles(dist);
  const published = release(files, { commit: JSON.parse(files["release.json"]).commit });
  change(published);
  const file = (name) => join(root, name);
  writeFileSync(file("approved-candidate.json"), JSON.stringify(candidate(published, record)));
  writeFileSync(file("transport.json"), JSON.stringify({ ...published, archive: published.archive.toString("base64"), site }));
  if (record) writeFileSync(file("site-activation.json"), JSON.stringify(record));
  return {
    published,
    log: file("requests.log"),
    nodeArgs: ["--import", fileURLToPath(new URL("./web-release-fetch.mjs", import.meta.url))],
    args: [
      "--approved-artifact", file("approved-candidate.json"),
      "--provenance-out", file("provenance.json"),
      ...(record ? ["--site-activation", file("site-activation.json")] : []),
    ],
    env: { GH_TOKEN: TOKEN, TEST_WEB_RELEASE_TRANSPORT: file("transport.json"), TEST_WEB_RELEASE_LOG: file("requests.log") },
  };
}

const HEADERS = {
  html: "text/html; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  json: "application/json",
  webmanifest: "application/manifest+json",
  png: "image/png",
};
/** A downloaded guarded backup: snapshot.json and its numbered objects. */
export function backup(files) {
  const keys = Object.keys(files).sort();
  const bytes = keys.map((key) => Buffer.from(files[key]));
  const each = (value) => Object.fromEntries(keys.map((key, index) => [key, value(key, index)]));
  return {
    objects: Object.fromEntries(bytes.map((content, index) => [String(index), content])),
    snapshot: {
      schemaVersion: 1,
      snapshotId: "123-1",
      preflightReference: "inventory-synthetic",
      createdAt: "2026-12-30T05:00:00.000Z",
      inventory: { Contents: keys.map((Key, index) => ({ Key, Size: bytes[index].length, ETag: `"${index}"` })) },
      metadata: each((key, index) => ({
        ContentLength: bytes[index].length,
        ContentType: HEADERS[key.split(".").pop()],
        CacheControl: key.startsWith("assets/") ? "public,max-age=31536000,immutable" : "no-cache",
        Metadata: {},
      })),
      checksums: each((_key, index) => ({
        object: `objects/${index}`,
        sha256: sha256(bytes[index]),
        size: bytes[index].length,
      })),
      versions: { Versions: [], DeleteMarkers: [] },
      versioning: { Status: "Enabled" },
      distributionBefore: { ETag: "E1", DistributionConfig: {} },
    },
  };
}
