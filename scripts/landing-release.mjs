/**
 * The manual release of the marketing pages of todayweather.ai
 * (specs/issue-3452.md "Link promotion", docs/operations/landing-deploy.md).
 *
 *   preview  builds one form from this checkout into a folder. Offline
 *   plan     lists the uploads of such a folder. Offline
 *   package  builds the reviewed preview again from master and writes its receipt
 *   upload   writes an approved package to the bucket
 *   restore  brings an approved earlier release back from a snapshot
 *   verify   compares the public pages with a receipt. Reads only
 *
 * Preview and plan reach no network, Git or AWS and permit no write. The
 * approvals of the other commands are environment variables of the operator's
 * session, copied from the approval and the private release log:
 *
 *   LANDING_APPROVED_COMMIT           full commit on master
 *   LANDING_APPROVED_RECEIPT_SHA256   digest of the original receipt
 *   LANDING_APPROVED_SNAPSHOT_SHA256  digest of the snapshot to restore from
 *   LANDING_GA_ID                     measurement setting, may be empty
 *
 * The tool never deletes, never writes a sitemap and never prints the
 * measurement setting or the name of the bucket.
 */
import { spawn, spawnSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { lstat, mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { MARKETING_PAGES, packageForm } from "./landing-links.mjs";
import {
  FORMS, HOST, assetPrefix, buildPackage, checkPackage, createReceipt, hasReleaseHeaders, isAsset, isPage, isRoot, isShareImage,
  packageDigest, parseReceipt, serializeReceipt, uploadOrder,
} from "./landing-package.mjs";
import { activationDigest, readActivationFile } from "./site-activation.mjs";
import { SITE_ORIGIN, TARGETS } from "./site-links.mjs";
import { checkTargets, decodeUtf8, readDirect } from "./site-target-check.mjs";
import { assertSameFiles, hashFiles, readPinned, readRegularFile, requireValue, sha256, stageFiles, withPrivateDirectory } from "./web-provenance.mjs";

/** The one place an approved commit comes from. Only tests pass another one, as an argument of `main`. */
export const UPSTREAM = "https://github.com/WizardFactory/TodayWeather.git";
const COMMIT = /^[0-9a-f]{40}$/;
const SCRIPTS = fileURLToPath(new URL("./", import.meta.url));
/** What decides the bytes and the checks. An approved commit is released with its own tool. */
const TOOL_FILES = [
  "landing-links.mjs", "landing-package.mjs", "landing-release.mjs", "site-activation.mjs", "site-links.mjs",
  "site-target-check.mjs", "web-provenance.mjs",
];
/** Headers that no release sets. An object with one of them is not a release object. */
const OTHER_HEADERS = ["ContentDisposition", "ContentEncoding", "ContentLanguage", "Expires", "WebsiteRedirectLocation"];
const iso = (ms) => new Date(ms).toISOString();
const print = (value) => JSON.stringify(value, null, 2);
const byKey = (a, b) => (a < b ? -1 : Number(a > b));
/** The files a release replaces. Assets and the share image keep their bytes for good. */
const isMutable = (key) => isPage(key) || (isRoot(key) && !isShareImage(key));

/* --------------------------------- Master --------------------------------- */

function runTool(command, args, { env, failure }) {
  const result = spawnSync(command, args, { env, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  requireValue(!result.error && result.status === 0, failure);
  return result.stdout;
}

/** Fetches master into the private folder `work`, requires the commit on its first-parent line and gives a way to its files. */
function fetchMaster(commit, { origin, env }, work) {
  // Nothing of the operator's Git configuration can lead the fixed address elsewhere.
  const gitEnv = {
    PATH: env.PATH, TMPDIR: env.TMPDIR ?? "/tmp", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_TERMINAL_PROMPT: "0",
    GIT_ALLOW_PROTOCOL: origin.startsWith("https:") ? "https" : "file",
  };
  const repository = join(work, "master.git");
  const git = (args, failure) => runTool("git", ["--git-dir", repository, ...args], { env: gitEnv, failure });
  git(["init", "--quiet", "--bare", repository], "Cannot prepare a repository for master");
  git(["fetch", "--quiet", "--no-tags", origin, "+refs/heads/master:refs/heads/master"], "Cannot fetch master of the upstream repository");
  const line = git(["rev-list", "--first-parent", "refs/heads/master"], "Cannot read the history of master").split("\n");
  requireValue(line.includes(commit), "The approved commit is not in the first-parent history of master");
  return {
    /** The files of the commit in a new folder, as an archive gives them. */
    async extract(name) {
      const folder = join(work, name);
      await mkdir(folder, { mode: 0o700 });
      const failure = "Cannot read the files of the approved commit";
      git(["archive", "--format=tar", "--output", `${folder}.tar`, commit], failure);
      runTool("tar", ["-xf", `${folder}.tar`, "-C", folder], { env: gitEnv, failure });
      return folder;
    },
  };
}

async function requireOwnTool(folder) {
  for (const name of TOOL_FILES) {
    const approved = await readRegularFile(join(folder, "scripts", name), name).catch(() => null);
    requireValue(approved?.equals(await readFile(join(SCRIPTS, name))),
      `The approved commit has another release tool (scripts/${name}). Run the tool from a clean export of that commit`);
  }
}

/** Builds the approved commit from its archive and requires the running tool to be its own. */
async function buildApproved({ commit, form, measurementId }, context, work, copies) {
  const master = fetchMaster(commit, context, work);
  const builds = [];
  for (let i = 0; i < copies; i++) {
    const root = await master.extract(`source-${i}`);
    await requireOwnTool(root);
    builds.push(await buildPackage({ root, commit, form, measurementId }));
  }
  for (const build of builds) requireValue(packageDigest(build) === packageDigest(builds[0]), "Two builds of the approved commit differ");
  return builds[0];
}

/* --------------------------------- Bucket --------------------------------- */

/** Runs the AWS CLI. Its messages can name the bucket or the account, so only the error code is passed on. */
function runAws(args, env) {
  const { GH_TOKEN: _token, GITHUB_TOKEN: _github, ...others } = env;
  const childEnv = Object.fromEntries(Object.entries(others).filter(([name]) => !name.startsWith("LANDING_")));
  return new Promise((done, fail) => {
    const child = spawn("aws", args, { env: { ...childEnv, AWS_PAGER: "", AWS_IGNORE_CONFIGURED_ENDPOINT_URLS: "true" }, stdio: ["ignore", "pipe", "pipe"], timeout: 120_000 });
    let [stdout, stderr] = ["", ""];
    child.stdout.on("data", (data) => { stdout += data; });
    child.stderr.on("data", (data) => { stderr += data; });
    child.on("error", () => fail(Error("The AWS CLI is not available")));
    child.on("close", (status) => (status === 0 ? done(stdout) : fail(Error(`AWS ${args[1]} failed (${/\((\w+)\)/.exec(stderr)?.[1] ?? "no code"})`))));
  });
}

function bucketStore(bucket, run, work) {
  requireValue(/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket ?? ""), "Supply --bucket with a valid bucket name");
  let files = 0;
  const call = async (command, args) => {
    const subject = args[0] === "--key" ? args[1] : "the bucket";
    const output = await run(["s3api", command, "--bucket", bucket, ...args, "--output", "json"]).catch((error) => {
      throw Error(`${subject}: ${error.message}`);
    });
    let answer;
    try {
      answer = JSON.parse(output || "{}");
    } catch {
      answer = null;
    }
    requireValue(answer !== null && typeof answer === "object" && !Array.isArray(answer), `AWS ${command} gave no readable answer`);
    return answer;
  };
  const isText = (value) => typeof value === "string" && value !== "" && value !== "null";
  return {
    async requireVersioning() {
      requireValue((await call("get-bucket-versioning", [])).Status === "Enabled", "The versioning of the bucket is not enabled");
    },
    /** The keys below a prefix. Only a complete listing says that an object is missing. */
    async list(prefix) {
      const { IsTruncated: more, KeyCount: total, Contents: contents = [] } = await call("list-objects-v2", ["--prefix", prefix, "--no-paginate"]);
      const keys = Array.isArray(contents) ? contents.map((entry) => entry?.Key) : [];
      requireValue(more === false && total === keys.length && keys.every((key) => typeof key === "string" && key.startsWith(prefix)), `Incomplete listing of ${prefix}`);
      return keys;
    },
    async read(key, versionId) {
      const file = join(work, `read-${++files}`);
      const answer = await call("get-object", ["--key", key, ...(versionId ? ["--version-id", versionId] : []), file]);
      const bytes = await readFile(file);
      requireValue(answer.ContentLength === bytes.length, `${key} is incomplete`);
      requireValue(isText(answer.VersionId) && isText(answer.ETag) && (!versionId || answer.VersionId === versionId), `${key} has no clear version`);
      return {
        bytes, sha256: sha256(bytes), contentType: answer.ContentType, cacheControl: answer.CacheControl,
        plain: OTHER_HEADERS.every((header) => !answer[header]), versionId: answer.VersionId, etag: answer.ETag,
      };
    },
    /** Writes the bytes, only if the object is still the one that was checked. */
    async write(key, { bytes, contentType, cacheControl }, earlier) {
      const file = join(work, `write-${++files}`);
      await writeFile(file, bytes, { flag: "wx", mode: 0o600 });
      const answer = await call("put-object", [
        "--key", key, "--body", file, "--content-type", contentType, "--cache-control", cacheControl,
        "--checksum-sha256", Buffer.from(sha256(bytes), "hex").toString("base64"),
        ...(earlier ? ["--if-match", earlier.etag] : ["--if-none-match", "*"]),
      ]);
      requireValue(isText(answer.VersionId) && isText(answer.ETag), `The write of ${key} gave no version`);
      return { versionId: answer.VersionId, etag: answer.ETag };
    },
  };
}

async function mapLimited(items, use) {
  const results = new Array(items.length);
  const queue = items.entries();
  const worker = async () => {
    for (const [index, item] of queue) results[index] = await use(item);
  };
  // All of them end before a failure is passed on: they write into a folder that is removed then.
  const ended = await Promise.allSettled(Array.from({ length: 6 }, worker));
  const failed = ended.find(({ status }) => status === "rejected");
  if (failed) throw failed.reason;
  return results;
}

/** The current object of every key, or null. Refuses an unknown object under the asset prefix. */
async function readCurrent(store, keys, commit) {
  await store.requireVersioning();
  const prefix = assetPrefix(commit);
  const assets = await store.list(prefix);
  const unknown = assets.find((key) => !keys.includes(key));
  requireValue(unknown === undefined, `The bucket has an unknown object of this commit: ${unknown}`);
  const present = new Set(assets);
  for (const key of keys.filter((name) => !isAsset(name))) if ((await store.list(key)).includes(key)) present.add(key);
  return new Map(await mapLimited(keys, async (key) => [key, present.has(key) ? await store.read(key) : null]));
}

/**
 * The keys to write, in their order. Equal objects are left alone. An asset or
 * share image with other bytes or headers stops the release: browsers and caches
 * keep these addresses.
 */
function planWrites(files, current, commit, { approvedRoots, assetsPresent }) {
  const changed = uploadOrder(files.keys()).filter((key) => {
    const object = current.get(key);
    const equal = object?.sha256 === sha256(files.get(key).bytes);
    const headers = object !== null && object.plain && hasReleaseHeaders(key, object, commit);
    if (isMutable(key)) return !(equal && headers);
    requireValue(object || !assetsPresent, `${key} of the release is missing in the bucket`);
    if (!object) return true;
    requireValue(equal, `The bucket has other bytes at ${key}, which never change`);
    requireValue(headers, `The bucket has other headers at ${key}, which never change`);
    return false;
  });
  const roots = changed.filter(isRoot);
  const extra = approvedRoots.find((key) => !roots.includes(key));
  requireValue(extra === undefined, `--approve-root ${extra} names a file that this release does not change`);
  const missing = roots.filter((key) => !approvedRoots.includes(key));
  requireValue(!missing.length, `The release changes root files. Each needs its own approval: ${missing.map((key) => `--approve-root ${key}`).join(" ")}`);
  return changed;
}

/* -------------------------------- Snapshot -------------------------------- */

const SNAPSHOT_FIELDS = "version,host,takenAt,objects,created";
const OBJECT_FIELDS = "key,sha256,contentType,cacheControl,versionId,etag";

/**
 * Keeps the pages and root files that are public now, before the first write.
 * `created` names the share image if the bucket did not have it yet. That is
 * evidence only: the image never changes, so a restore leaves it where it is.
 * Gives the digest of the snapshot.
 */
async function writeSnapshot(folder, current, takenAt) {
  await mkdir(folder, { mode: 0o700 });
  const objects = [];
  for (const key of [...current.keys()].filter(isMutable).sort(byKey)) {
    const object = current.get(key);
    if (!object) {
      objects.push({ key, absent: true });
      continue;
    }
    const file = join(folder, "objects", key);
    await mkdir(dirname(file), { recursive: true, mode: 0o700 });
    await writeFile(file, object.bytes, { flag: "wx", mode: 0o600 });
    objects.push({ key, sha256: object.sha256, contentType: object.contentType, cacheControl: object.cacheControl, versionId: object.versionId, etag: object.etag });
  }
  const created = [...current.keys()].filter((key) => isShareImage(key) && !current.get(key)).map((key) => ({ key, absent: true }));
  const text = print({ version: 1, host: HOST, takenAt, objects, created }) + "\n";
  await writeFile(join(folder, "snapshot.json"), text, { flag: "wx", mode: 0o600 });
  return sha256(text);
}

/** The objects of a snapshot, if they are the complete replaceable part of the approved release. */
function readSnapshot(text, receipt) {
  let snapshot;
  try {
    snapshot = JSON.parse(text);
  } catch {
    throw Error("The snapshot is not valid JSON");
  }
  requireValue(snapshot !== null && typeof snapshot === "object" && Object.keys(snapshot).join() === SNAPSHOT_FIELDS &&
    snapshot.version === 1 && snapshot.host === HOST && Array.isArray(snapshot.objects), "The snapshot has an invalid or unknown field");
  const files = receipt.files.filter(({ key }) => isMutable(key));
  const problem = "The snapshot is not that of the approved release";
  // The image that the replacing release brought. The one of this release was there already, and restore looks for it.
  const { created } = snapshot;
  requireValue(Array.isArray(created) && created.length <= 1 && created.every((entry) => entry !== null && typeof entry === "object" &&
    Object.keys(entry).join() === "key,absent" && typeof entry.key === "string" && isShareImage(entry.key) && entry.absent === true),
  "The snapshot has invalid evidence of a new share image");
  requireValue(created.every(({ key }) => !receipt.files.some((file) => file.key === key)), `${problem}: it lacks the share image`);
  requireValue(snapshot.objects.length === files.length, `${problem}: it has other files`);
  files.forEach((file, index) => {
    const object = snapshot.objects[index];
    requireValue(object?.key === file.key && Object.keys(object).join() === OBJECT_FIELDS && typeof object.versionId === "string" && object.versionId,
      `${problem}: it lacks ${file.key}`);
    requireValue(object.sha256 === file.sha256 && hasReleaseHeaders(file.key, object, receipt.sourceCommit), `${problem}: ${file.key} differs`);
  });
  return snapshot.objects;
}

/* --------------------------------- Checks --------------------------------- */

const requireCommit = (env) => {
  const commit = env.LANDING_APPROVED_COMMIT;
  requireValue(typeof commit === "string" && COMMIT.test(commit), "Set LANDING_APPROVED_COMMIT to the full commit that AK approved");
  return commit;
};
const requireMeasurement = (env) => {
  requireValue(typeof env.LANDING_GA_ID === "string", "Set LANDING_GA_ID to the approved measurement ID, or to an empty value for pages without measurement");
  return env.LANDING_GA_ID;
};
const linksOf = (form) => (form === "linked" ? Object.keys(TARGETS) : []);

/** Linked pages need a valid activation record, and pages without links take none. */
async function readActivation(file, form, now) {
  requireValue(form === "linked" || !file, "A release without links takes no site activation record");
  if (form !== "linked") return null;
  requireValue(file, "The pages link to the generated pages and need a site activation record (--site-activation)");
  return activationDigest(await readActivationFile(file, { now }));
}

/** The receipt that the approver recorded, for the commit that AK approved. */
async function readReceipt(file, env) {
  const receipt = parseReceipt(await readPinned(file, env.LANDING_APPROVED_RECEIPT_SHA256, "LANDING_APPROVED_RECEIPT_SHA256"));
  return receipt;
}
const requireSameCommit = (receipt, commit) =>
  requireValue(receipt.sourceCommit === commit, "The receipt is that of another commit than LANDING_APPROVED_COMMIT");

const exists = (path) => lstat(path).then(() => true, () => false);
const requireNew = async (path, name) => requireValue(!(await exists(path)), `${name} exists already: ${path}`);
/** A new path of the operator that is not part of a folder whose files are compared one by one. */
async function requireNewOutside(path, folder, name) {
  await requireNew(path, name);
  if (!folder) return;
  const parent = await realpath(dirname(resolve(path))).catch(() => null);
  requireValue(parent, `The folder for ${name} does not exist`);
  const inside = relative(await realpath(folder), parent);
  requireValue(inside === ".." || inside.startsWith(`..${sep}`), `Keep ${name} outside ${folder}`);
}

const asPaths = (files) => files.map(({ key, sha256: hash }) => ({ path: key, sha256: hash }));
const pathsOf = (files) => [...files].map(([key, { bytes }]) => ({ path: key, sha256: sha256(bytes) }));

async function writePackageFiles(folder, files) {
  for (const [key, { bytes }] of files) {
    const file = join(folder, "site", key);
    await mkdir(dirname(file), { recursive: true, mode: 0o700 });
    await writeFile(file, bytes, { flag: "wx", mode: 0o600 });
  }
}

/* ---------------------------------- Write ---------------------------------- */

/**
 * The part that upload and restore share. Everything before the first
 * `store.write` only reads the bucket. From then on a failure leaves the log at
 * "incomplete", with the objects that are public.
 */
async function release({ command, files, receipt, receiptSha256, activation, options, assetsPresent }, context, store) {
  const { sourceCommit: commit, form } = receipt;
  const { now, log } = context;
  requireValue(checkPackage(files, { commit }).form === form, "The files have another form than their receipt");
  const current = await readCurrent(store, [...files.keys()], commit);
  const keys = planWrites(files, current, commit, { approvedRoots: options.approveRoot, assetsPresent });
  const snapshotSha256 = await writeSnapshot(options.backup, current, iso(now()));

  // Last, right before the first write: the exact bytes, their links and the pages they lead to.
  assertSameFiles(pathsOf(files), asPaths(receipt.files), "the approved receipt");
  const documents = new Map(MARKETING_PAGES.map(({ address, key }) => [address, decodeUtf8(files.get(key).bytes)]));
  requireValue(packageForm(documents) === form, "The files have another form than their receipt");
  await checkTargets(linksOf(form), context.transport);

  const record = {
    version: 1, command, status: "incomplete", sourceCommit: commit, form, receiptSha256, siteActivationDigest: activation, snapshotSha256,
    startedAt: iso(now()), endedAt: null, attempted: null, written: [], unchanged: files.size - keys.length, failure: null,
  };
  const save = (flag) => writeFile(options.executionLog, print(record) + "\n", { flag, mode: 0o600 });
  await save("wx");
  try {
    for (const key of keys) {
      record.attempted = key;
      await save("w");
      const answer = await store.write(key, files.get(key), current.get(key));
      record.written.push({ key, ...answer, at: iso(now()) });
      await save("w");
    }
    for (const { key, versionId } of record.written) {
      record.attempted = key;
      const { sha256: hash, contentType, cacheControl, plain } = await store.read(key, versionId);
      const file = files.get(key);
      requireValue(plain && hash === sha256(file.bytes) && contentType === file.contentType && cacheControl === file.cacheControl, `${key} does not read back as written`);
    }
    record.attempted = null;
    record.status = "complete";
  } catch (error) {
    record.failure = error.message;
    throw Error(`The ${command} is incomplete: ${error.message}. ${record.written.length} of ${keys.length} objects are confirmed as written${record.attempted ? `, ${record.attempted} may be` : ""}. Follow the recovery in the runbook`);
  } finally {
    record.endedAt = iso(now());
    await save("w");
  }
  const written = new Set(keys);
  log(print({
    command, status: record.status, sourceCommit: commit, form, receiptSha256, siteActivationDigest: activation, snapshotSha256, written: keys, unchanged: record.unchanged,
    invalidate: [
      ...MARKETING_PAGES.filter(({ key }) => written.has(key)).flatMap(({ address, key }) => [address, `/${key}`]),
      ...keys.filter(isRoot).sort(byKey).map((key) => `/${key}`),
    ],
  }));
}

/* -------------------------------- Commands -------------------------------- */

async function preview({ commit, form, out }, { env, log }) {
  await requireNew(out, "--out");
  const files = await buildPackage({ root: resolve(SCRIPTS, ".."), commit, form, measurementId: requireMeasurement(env) });
  await mkdir(out, { mode: 0o700 });
  await writePackageFiles(out, files);
  log(print({ command: "preview", permitsWrite: false, sourceCommit: commit, form, packageDigest: packageDigest(files), links: linksOf(form), folder: join(out, "site"), waitingFor: waitingFor(form) }));
}
const waitingFor = (form) => [
  "AK's approval of the commit, the form and the release settings",
  "a build of the same bytes from master, and its receipt",
  ...(form === "linked" ? ["the current site activation record", "the live check of the linked pages"] : []),
];

/** Reads a folder that preview or package wrote. */
async function readFolder(folder, commit) {
  const files = new Map();
  const listed = await hashFiles(join(folder, "site")).catch((error) => {
    throw error.code ? Error(`${folder} has no readable site folder`) : error;
  });
  for (const { path } of listed) {
    const type = contentTypeOf(path, commit);
    files.set(path, { bytes: await readRegularFile(join(folder, "site", path), path), ...type });
  }
  return files;
}
/** The headers a release gives a key. Any other key has none, and checkPackage refuses it. */
function contentTypeOf(key, commit) {
  const types = ["text/html; charset=utf-8", "text/plain; charset=utf-8", "text/css; charset=utf-8", "text/javascript; charset=utf-8", "image/x-icon", "image/png", "image/webp", "image/svg+xml", "font/woff2"];
  const caches = ["public, max-age=0, must-revalidate", "public, max-age=3600", "public, max-age=86400", "public, max-age=31536000, immutable"];
  for (const contentType of types)
    for (const cacheControl of caches) if (hasReleaseHeaders(key, { contentType, cacheControl }, commit)) return { contentType, cacheControl };
  return { contentType: "", cacheControl: "" };
}

async function plan({ dir, commit }, { log }) {
  const files = await readFolder(dir, commit);
  const { form } = checkPackage(files, { commit });
  log(print({
    command: "plan", permitsWrite: false, sourceCommit: commit, form, packageDigest: packageDigest(files), links: linksOf(form), waitingFor: waitingFor(form),
    uploads: uploadOrder(files.keys()).map((key) => {
      const { bytes, contentType, cacheControl } = files.get(key);
      return { key, size: bytes.length, sha256: sha256(bytes), contentType, cacheControl };
    }),
  }));
}

async function makePackage({ form, candidate, out, siteActivation }, context) {
  const { env, now, log, transport } = context;
  requireValue(FORMS.includes(form), "Give --form linked or --form unlinked");
  const commit = requireCommit(env);
  const measurementId = requireMeasurement(env);
  await requireNew(out, "--out");
  const activation = await readActivation(siteActivation, form, now());
  await withPrivateDirectory(async (work) => {
    const files = await buildApproved({ commit, form, measurementId }, context, work, 2);
    const reviewed = await hashFiles(join(candidate, "site")).catch((error) => {
      throw error.code ? Error("--candidate is not a folder of the preview command") : error;
    });
    assertSameFiles(reviewed, pathsOf(files), "the approved commit");
    await checkTargets(linksOf(form), transport);
    const text = serializeReceipt(createReceipt({ commit, files, form, siteActivationDigest: activation }));
    await mkdir(out, { mode: 0o700 });
    await writePackageFiles(out, files);
    await writeFile(join(out, "receipt.json"), text, { flag: "wx", mode: 0o600 });
    log(print({
      command: "package", sourceCommit: commit, form, packageDigest: packageDigest(files), siteActivationDigest: activation, links: linksOf(form),
      receipt: join(out, "receipt.json"), receiptSha256: sha256(text),
    }));
  });
}

async function upload(options, context) {
  const { env, now, run } = context;
  const commit = requireCommit(env);
  const measurementId = requireMeasurement(env);
  const receipt = await readReceipt(join(options.package, "receipt.json"), env);
  requireSameCommit(receipt, commit);
  const { form } = receipt;
  const activation = await readActivation(options.siteActivation, form, now());
  requireValue(activation === receipt.siteActivationDigest, "The approved receipt names another site activation record. Package again with the current one");
  await requireNewOutside(options.backup, options.package, "--backup");
  await requireNewOutside(options.executionLog, options.package, "--execution-log");
  await withPrivateDirectory(async (work) => {
    const files = await buildApproved({ commit, form, measurementId }, context, work, 1);
    assertSameFiles(asPaths(receipt.files), pathsOf(files), "the approved commit");
    // Only the checked private copy is used from here on.
    const staged = join(work, "staged");
    assertSameFiles(await stageFiles(join(options.package, "site"), staged), asPaths(receipt.files), "the approved receipt");
    const checked = new Map();
    for (const { key, contentType, cacheControl } of receipt.files) checked.set(key, { bytes: await readFile(join(staged, key)), contentType, cacheControl });
    await release({ command: "upload", files: checked, receipt, receiptSha256: env.LANDING_APPROVED_RECEIPT_SHA256, activation, options, assetsPresent: false },
      context, bucketStore(options.bucket, run, work));
  });
}

async function restore(options, context) {
  const { env, now, run } = context;
  const commit = requireCommit(env);
  const receipt = await readReceipt(options.receipt, env);
  requireSameCommit(receipt, commit);
  const objects = readSnapshot(await readPinned(options.snapshot, env.LANDING_APPROVED_SNAPSHOT_SHA256, "LANDING_APPROVED_SNAPSHOT_SHA256"), receipt);
  const activation = await readActivation(options.siteActivation, receipt.form, now());
  await requireNewOutside(options.backup, options.objects, "--backup");
  await requireNewOutside(options.executionLog, options.objects, "--execution-log");
  await withPrivateDirectory(async (work) => {
    fetchMaster(commit, context, work);
    const store = bucketStore(options.bucket, run, work);
    await store.requireVersioning();
    let retained;
    if (options.objects) {
      retained = join(work, "retained");
      assertSameFiles(await stageFiles(options.objects, retained), asPaths(objects), "the approved snapshot");
    }
    const files = new Map();
    for (const { key, sha256: hash, contentType, cacheControl } of receipt.files) {
      const chosen = objects.find((object) => object.key === key);
      let bytes;
      if (chosen && retained) bytes = await readFile(join(retained, key));
      else if (chosen) {
        const version = await store.read(key, chosen.versionId);
        requireValue(version.plain && hasReleaseHeaders(key, version, commit), `The chosen version of ${key} has other headers than the approved release`);
        bytes = version.bytes;
      } else {
        requireValue((await store.list(key)).includes(key), `${key} of the release is missing in the bucket`);
        bytes = (await store.read(key)).bytes;
        requireValue(sha256(bytes) === hash, `The bucket has other bytes at ${key}, which never change`);
      }
      requireValue(sha256(bytes) === hash, `The chosen version of ${key} differs from the approved release`);
      files.set(key, { bytes, contentType, cacheControl });
    }
    await release({ command: "restore", files, receipt, receiptSha256: env.LANDING_APPROVED_RECEIPT_SHA256, activation, options, assetsPresent: true }, context, store);
  });
}

async function verify({ receipt: file }, { env, log, transport }) {
  const receipt = await readReceipt(file, env);
  const documents = new Map();
  for (const { address, key } of MARKETING_PAGES) {
    const url = SITE_ORIGIN + address;
    const bytes = await readDirect(url, "html", transport).catch((error) => {
      throw Error(`Public address ${url} is not confirmed: ${error.message}`);
    });
    requireValue(sha256(bytes) === receipt.files.find((entry) => entry.key === key).sha256, `Public address ${url} differs from ${key} in the receipt`);
    documents.set(address, decodeUtf8(bytes));
  }
  requireValue(packageForm(documents) === receipt.form, "The public pages have another form than the receipt");
  await checkTargets(linksOf(receipt.form), transport);
  log(print({ command: "verify", status: "confirmed", sourceCommit: receipt.sourceCommit, form: receipt.form, receiptSha256: env.LANDING_APPROVED_RECEIPT_SHA256, links: linksOf(receipt.form) }));
}

const WRITE_OPTIONS = { "--bucket": "bucket", "--backup": "backup", "--execution-log": "executionLog" };
const COMMANDS = {
  preview: { use: preview, required: { "--commit": "commit", "--form": "form", "--out": "out" } },
  plan: { use: plan, required: { "--dir": "dir", "--commit": "commit" } },
  package: { use: makePackage, required: { "--form": "form", "--candidate": "candidate", "--out": "out" }, optional: { "--site-activation": "siteActivation" } },
  upload: { use: upload, required: { "--package": "package", ...WRITE_OPTIONS }, optional: { "--site-activation": "siteActivation" }, roots: true },
  restore: { use: restore, required: { "--receipt": "receipt", "--snapshot": "snapshot", ...WRITE_OPTIONS }, optional: { "--objects": "objects", "--site-activation": "siteActivation" }, roots: true },
  verify: { use: verify, required: { "--receipt": "receipt" } },
};

/** The second argument is for tests. No option or variable replaces anything in it but `env`. */
export async function main(argv, { origin = UPSTREAM, run, fetcher = fetch, timeoutMs, now = Date.now, env = process.env, log = console.log } = {}) {
  const [name, ...rest] = argv;
  requireValue(name !== undefined && Object.hasOwn(COMMANDS, name), `Give a command: ${Object.keys(COMMANDS).join(", ")}`);
  const { use, required, optional = {}, roots = false } = COMMANDS[name];
  const names = { ...required, ...optional };
  const options = { approveRoot: [] };
  for (let i = 0; i < rest.length; i += 2) {
    const [key, value] = [rest[i], rest[i + 1]];
    const isApproval = roots && key === "--approve-root";
    requireValue(isApproval || Object.hasOwn(names, key), `Unknown option: ${key}`);
    requireValue(value && !value.startsWith("--"), `Missing value: ${key}`);
    if (isApproval) options.approveRoot.push(value);
    else {
      requireValue(!Object.hasOwn(options, names[key]), `${key} is given twice`);
      options[names[key]] = value;
    }
  }
  const missing = Object.keys(required).find((key) => !Object.hasOwn(options, required[key]));
  requireValue(missing === undefined, `Supply ${missing}`);
  await use(options, { origin, env, now, log, run: run ?? ((args) => runAws(args, env)), transport: { fetcher, ...(timeoutMs === undefined ? {} : { timeoutMs }) } });
}

/**
 * Whether Node started this file. The module has its real path, but the
 * argument can lead through a linked folder, so the real files are compared.
 * A Node with import.meta.main also tells an import whose first argument is this file.
 */
function isStarted() {
  if (import.meta.main === false) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false; // No argument, or one that is no file.
  }
}

if (isStarted())
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
