/**
 * Where the bytes of a WebApp release come from (specs/issue-3452.md "Link
 * promotion"). A release is the artifact of a successful master push of the Web
 * app workflow, confirmed with GitHub, or a retained copy of one whose earlier
 * proof an approver has released again. The checked bytes are copied to a
 * private directory, and only that copy is used afterwards.
 *
 * Files and values given by the caller select a candidate and prove nothing.
 * Artifact contents are data, never code.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, mkdtemp, open, readFile, readdir, realpath, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import { activationDigest, canonicalActivation, parseActivation, readActivationFile, writtenFields } from "./site-activation.mjs";
import { WEBAPP_ORIGIN, packageLinks } from "./site-links.mjs";
import { checkTargets, decodeUtf8, readDirect } from "./site-target-check.mjs";

export const REPOSITORY = "WizardFactory/TodayWeather";
export const TAG_PATTERN = /^webapp\/v\d+\.\d+\.\d+$/;
const COMMIT = /^[a-f0-9]{40}$/;
const ARCHIVE_DIGEST = /^sha256:[a-f0-9]{64}$/;
const SHA256 = /^[a-f0-9]{64}$/;
const MAX_BYTES = 500_000_000;
const MAX_FILES = 10_000;

export const requireValue = (ok, message) => {
  if (!ok) throw Error(message);
};
export const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const positive = (value) => Number.isSafeInteger(value) && value > 0;
const hasExactly = (value, required, optional = []) =>
  value !== null &&
  typeof value === "object" &&
  !Array.isArray(value) &&
  required.every((key) => Object.hasOwn(value, key)) &&
  Object.keys(value).every((key) => required.includes(key) || optional.includes(key));

/* ------------------------------ GitHub ------------------------------ */

export function githubReader(token, fetcher = fetch) {
  requireValue(token, "GitHub read token required");
  return async (path) => {
    const response = await fetcher(`https://api.github.com/repos/${REPOSITORY}/${path}`, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
      },
    });
    if (!response.ok) throw Error(`GitHub read failed (${response.status}): ${path}`);
    return response.json();
  };
}

/** The run and artifact checks. `allowExpired` is for a retained copy only. */
export function validateBuild(selected, run, artifact, { allowExpired = false } = {}) {
  requireValue(
    run.id === selected.buildRunId &&
      run.event === "push" &&
      run.head_branch === "master" &&
      run.head_sha === selected.sourceCommit &&
      run.status === "completed" &&
      run.conclusion === "success" &&
      run.path === ".github/workflows/web.yml" &&
      run.repository?.full_name === REPOSITORY &&
      run.head_repository?.full_name === REPOSITORY,
    "Requires a successful upstream Web app master-push run for this commit",
  );
  requireValue(
    artifact.id === selected.artifactId &&
      artifact.name === "web-static-dist" &&
      (artifact.expired === false || (allowExpired && artifact.expired === true)) &&
      artifact.digest === selected.artifactDigest &&
      artifact.workflow_run?.id === run.id &&
      artifact.workflow_run?.head_sha === selected.sourceCommit &&
      artifact.workflow_run?.head_branch === "master",
    "Artifact identity, provenance, digest or expiry mismatch",
  );
}

export async function confirmBuild(selected, { token, fetcher, allowExpired }) {
  const get = githubReader(token, fetcher);
  const [run, artifact] = await Promise.all([
    get(`actions/runs/${selected.buildRunId}`),
    get(`actions/artifacts/${selected.artifactId}`),
  ]);
  validateBuild(selected, run, artifact, { allowExpired });
}

export function assertArchiveDigest(bytes, expected) {
  requireValue(
    ARCHIVE_DIGEST.test(expected) && "sha256:" + sha256(bytes) === expected,
    "Downloaded archive SHA256 mismatch",
  );
}

export function assertArtifactCommit(release, manifest) {
  requireValue(
    release.commit === manifest.sourceCommit,
    "Artifact release.json commit must exactly equal Release sourceCommit",
  );
}

const EXTRACT = `
import pathlib, stat, sys, unicodedata, zipfile
with zipfile.ZipFile(sys.argv[1]) as z:
    seen = {}
    entries = set()
    assert len(z.infolist()) <= ${MAX_FILES}, "Too many archive entries"
    assert sum(i.file_size for i in z.infolist()) <= ${MAX_BYTES}, "Artifact expands beyond limit"
    for i in z.infolist():
        name = i.orig_filename
        p = pathlib.PurePosixPath(name)
        assert name == i.filename and not p.is_absolute() and "\\\\" not in name, "Unsafe archive path"
        assert all(c.isprintable() and c != ":" for c in name), "Unsafe archive name"
        parts = (name[:-1] if name.endswith("/") else name).split("/")
        assert all(part not in ("", ".", "..") for part in parts), "Unsafe archive path"
        kind = stat.S_IFMT(i.external_attr >> 16)
        assert kind in (0, stat.S_IFREG, stat.S_IFDIR), "Only files and directories are allowed"
        assert not i.flag_bits & 1, "Encrypted archive entry"
        # One spelling for each path, as a file or as a directory, never both.
        for depth in range(1, len(parts) + 1):
            path = "/".join(parts[:depth])
            directory = depth < len(parts) or name.endswith("/")
            key = unicodedata.normalize("NFC", path).casefold()
            assert seen.setdefault(key, (path, directory)) == (path, directory), "Aliased archive entry"
            if depth == len(parts):
                assert key not in entries, "Duplicate archive entry"
                entries.add(key)
    z.extractall(sys.argv[2])
`;

/** Downloads the archive of the pinned digest into a new directory. */
export async function downloadArtifact(manifest, directory, token, fetcher = fetch) {
  requireValue(token, "GitHub read token required");
  const response = await fetcher(
    `https://api.github.com/repos/${REPOSITORY}/actions/artifacts/${manifest.artifactId}/zip`,
    { headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json" } },
  );
  requireValue(response.ok, "Artifact download failed");
  const bytes = Buffer.from(await response.arrayBuffer());
  requireValue(bytes.length <= MAX_BYTES, "Artifact archive too large");
  assertArchiveDigest(bytes, manifest.artifactDigest);
  await withPrivateDirectory(async (work) => {
    const zip = join(work, "artifact.zip");
    await writeFile(zip, bytes);
    await mkdir(directory, { recursive: false, mode: 0o700 });
    const extraction = spawnSync("python3", ["-I", "-c", EXTRACT, zip, resolve(directory)], {
      encoding: "utf8",
    });
    requireValue(
      !extraction.error && extraction.status === 0,
      "Artifact extraction rejected unsafe/invalid archive",
    );
  });
}

/* ------------------------------- Files ------------------------------- */

/** Runs `use` with a new directory only this user can read, and removes it. */
export async function withPrivateDirectory(use) {
  const directory = await mkdtemp(join(tmpdir(), "tw-release-")); // mode 0700
  try {
    return await use(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

/** Reads one regular file without following a symbolic link. */
export async function readRegularFile(file, label = file) {
  let handle;
  try {
    handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch {
    throw Error(`${label} is not a readable regular file`);
  }
  try {
    requireValue((await handle.stat()).isFile(), `${label} is not a regular file`);
    return await handle.readFile();
  } finally {
    await handle.close();
  }
}

/** Every file as sorted { path, sha256 }; `target` receives a private copy. */
async function readDirectory(directory, target) {
  const files = [];
  const names = new Set();
  let size = 0;
  if (target) await mkdir(target, { recursive: false, mode: 0o700 });
  async function walk(path) {
    for (const entry of await readdir(join(directory, path), { withFileTypes: true })) {
      const file = path ? path + "/" + entry.name : entry.name;
      requireValue(isPath(file), "Release has a file with an unsupported name");
      requireValue(!names.has(file.toLowerCase()), `Release has two names for ${file}`);
      names.add(file.toLowerCase());
      if (entry.isDirectory()) {
        if (target) await mkdir(join(target, file), { mode: 0o700 });
        await walk(file);
        continue;
      }
      requireValue(entry.isFile(), `${file} is not a regular file`);
      const bytes = await readRegularFile(join(directory, file), file);
      size += bytes.length;
      requireValue(files.length < MAX_FILES && size <= MAX_BYTES, "Release is too large");
      if (target) await writeFile(join(target, file), bytes, { flag: "wx", mode: 0o600 });
      files.push({ path: file, sha256: sha256(bytes) });
    }
  }
  await walk("");
  return files.sort(byPath);
}
const byPath = (a, b) => (a.path < b.path ? -1 : Number(a.path > b.path));
const isPath = (path) =>
  typeof path === "string" &&
  path.split("/").every((part) => /^[A-Za-z0-9._-]+$/.test(part) && part !== "." && part !== "..");

export const hashFiles = (directory) => readDirectory(directory);
export const stageFiles = (directory, target) => readDirectory(directory, target);

/** One-to-one comparison of paths and hashes. */
export function assertSameFiles(actual, expected, source) {
  const wanted = new Map(expected.map(({ path, sha256: hash }) => [path, hash]));
  for (const { path, sha256: hash } of actual) {
    requireValue(wanted.has(path), `Unexpected file ${path}: it is not in ${source}`);
    requireValue(wanted.get(path) === hash, `File ${path} differs from ${source}`);
    wanted.delete(path);
  }
  requireValue(wanted.size === 0, `Missing file ${[...wanted.keys()][0]} of ${source}`);
}

/** The controlled pages the exact HTML of an artifact links to. */
export async function artifactLinks(directory) {
  const documents = [];
  for (const { path } of await hashFiles(directory))
    if (/\.html?$/i.test(path)) {
      const bytes = await readFile(join(directory, path));
      documents.push(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    }
  return packageLinks(documents, "webapp");
}

/* ----------------------- Candidate and activation ----------------------- */

/** A linked release needs an activation; a link-free one refuses any. */
export function checkActivationUse(links, activation) {
  requireValue(
    !links.length || activation,
    `The artifact links to ${links.join(", ")} and needs a site activation record (--site-activation, or site_activation_json in the workflow)`,
  );
  requireValue(links.length || !activation, "The artifact has no link to the site, so it takes no site activation record");
}

const IDENTITY = ["schemaVersion", "target", "sourceCommit", "buildRunId", "artifactId", "artifactDigest"];
const BINDING = ["artifactDigest", "sourceCommit", "siteActivationDigest"];

export const isIdentity = (m) =>
  m.schemaVersion === 1 &&
  m.target === "webapp" &&
  COMMIT.test(m.sourceCommit) &&
  positive(m.buildRunId) &&
  positive(m.artifactId) &&
  typeof m.artifactDigest === "string" &&
  ARCHIVE_DIGEST.test(m.artifactDigest);
export const isReference = (value) =>
  typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(value);

/** What the approver sees and what is compared again after the approval. */
export function createCandidate({ manifest, tag, releaseId, activation = null }) {
  const siteActivationDigest = activation && activationDigest(activation);
  return {
    ...manifest,
    ...(tag === undefined ? {} : { tag, releaseId }),
    siteActivation: activation,
    siteActivationDigest,
    artifactBinding: {
      artifactDigest: manifest.artifactDigest,
      sourceCommit: manifest.sourceCommit,
      siteActivationDigest,
    },
  };
}

/** Reads a candidate file. A manual release may lack the Release fields. */
export function parseCandidate(text, options) {
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    throw Error("The approved candidate is not valid JSON");
  }
  requireValue(
    hasExactly(value, [...IDENTITY, "siteActivation", "siteActivationDigest", "artifactBinding"], [
      "tag",
      "releaseId",
      "rollbackReference",
    ]) && hasExactly(value.artifactBinding, BINDING),
    "The approved candidate has missing or unknown fields",
  );
  requireValue(
    writtenFields(text) ===
      [value, value.artifactBinding, value.siteActivation ?? {}].reduce((sum, part) => sum + Object.keys(part).length, 0),
    "The approved candidate has a repeated or nested field",
  );
  requireValue(
    isIdentity(value) &&
      (value.rollbackReference === undefined || isReference(value.rollbackReference)) &&
      Object.hasOwn(value, "tag") === Object.hasOwn(value, "releaseId") &&
      (value.tag === undefined || (TAG_PATTERN.test(value.tag) && positive(value.releaseId))),
    "The approved candidate has an invalid field",
  );
  const activation =
    value.siteActivation === null
      ? null
      : parseActivation(JSON.stringify(value.siteActivation), options);
  const digest = activation && activationDigest(activation);
  requireValue(
    value.siteActivationDigest === digest &&
      value.artifactBinding.siteActivationDigest === digest &&
      value.artifactBinding.artifactDigest === value.artifactDigest &&
      value.artifactBinding.sourceCommit === value.sourceCommit,
    "The approved candidate does not bind its artifact, commit and activation to each other",
  );
  return value;
}

/** Writes the approved record for `--site-activation`; false when there is none. */
export async function writeActivation(candidate, file) {
  if (!candidate.siteActivation) return false;
  await writeFile(file, canonicalActivation(candidate.siteActivation), { flag: "wx", mode: 0o600 });
  return true;
}

/* -------------------------------- Proof -------------------------------- */

const PROOF = ["version", "sourceCommit", "buildRunId", "artifactId", "artifactDigest", "siteActivationDigest", "files"];

const createProof = (selected, activation, files) => ({
  version: 1,
  sourceCommit: selected.sourceCommit,
  buildRunId: selected.buildRunId,
  artifactId: selected.artifactId,
  artifactDigest: selected.artifactDigest,
  siteActivationDigest: activation && activationDigest(activation),
  files,
});

/** The approver records the SHA-256 of exactly this text in the private log. */
export const serializeProof = (proof) => JSON.stringify(proof, null, 2) + "\n";

export function parseProof(text) {
  let proof;
  try {
    proof = JSON.parse(text);
  } catch {
    throw Error("The release proof is not valid JSON");
  }
  requireValue(
    hasExactly(proof, PROOF) &&
      proof.version === 1 &&
      isIdentity({ ...proof, schemaVersion: 1, target: "webapp" }) &&
      (proof.siteActivationDigest === null ||
        (typeof proof.siteActivationDigest === "string" && SHA256.test(proof.siteActivationDigest))) &&
      Array.isArray(proof.files) &&
      proof.files.length > 0 &&
      proof.files.every(
        (file, index) =>
          hasExactly(file, ["path", "sha256"]) &&
          isPath(file.path) &&
          typeof file.sha256 === "string" &&
          SHA256.test(file.sha256) &&
          (index === 0 || proof.files[index - 1].path < file.path),
      ) &&
      serializeProof(proof) === text,
    "The release proof has an invalid or unknown field, order or spelling",
  );
  return proof;
}

/**
 * Reads a file whose SHA-256 an approver recorded independently. The digest
 * comes from the trusted session (`name` is its environment variable), never
 * from an option or from beside the file, and is compared before the contents
 * are interpreted.
 */
export async function readPinned(file, digest, name) {
  requireValue(
    typeof digest === "string" && SHA256.test(digest),
    `Set ${name} to the approved SHA-256 from the private release log`,
  );
  const bytes = await readRegularFile(file);
  requireValue(sha256(bytes) === digest, `${file} does not match the approved ${name}`);
  return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
}

async function requireOutside(file, releasedDirectory, label) {
  const parent = await realpath(dirname(resolve(file)));
  const inside = relative(await realpath(releasedDirectory), parent);
  requireValue(
    inside === ".." || inside.startsWith(".." + sep),
    `Write the ${label} outside the released directory`,
  );
}

/** Writes the proof once, outside the released directory. Returns its SHA-256. */
export async function writeProof(file, proof, releasedDirectory) {
  await requireOutside(file, releasedDirectory, "release proof");
  const text = serializeProof(proof);
  try {
    await writeFile(file, text, { flag: "wx", mode: 0o600 });
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    requireValue(
      (await readRegularFile(file)).equals(Buffer.from(text)),
      `A different release proof already exists at ${file}`,
    );
  }
  return sha256(text);
}

/**
 * Opens the receipt before anything is requested or written, and writes through
 * that one open file at the end. A path that changes in between cannot lead the
 * receipt to the proof or to an input of the release. `others` maps options to
 * those files; `check` throws when one of them is the receipt. After a failure
 * an earlier receipt is unchanged and a new one is removed.
 */
export async function withReceipt(file, others, releasedDirectory, use) {
  if (!file) return use(null);
  await requireOutside(file, releasedDirectory, "file for --receipt");
  const flags = constants.O_RDWR | constants.O_NOFOLLOW | constants.O_NONBLOCK;
  const unusable = () => {
    throw Error("--receipt has to be a new or an ordinary writable file, not a link");
  };
  let created = true;
  const handle = await open(file, flags | constants.O_CREAT | constants.O_EXCL).catch((error) => {
    if (error.code !== "EEXIST") throw error;
    created = false;
    return open(file, flags).catch(unusable);
  });
  const identity = ({ dev, ino }) => `${dev}:${ino}`;
  try {
    const check = async () => {
      const own = await handle.stat({ bigint: true });
      for (const [option, path] of Object.entries(others)) {
        const other = path && (await stat(path, { bigint: true }).catch(() => null));
        requireValue(!other || identity(other) !== identity(own), `--receipt and ${option} are the same file`);
      }
      if (!own.isFile() || own.nlink !== 1n) unusable();
    };
    await check();
    return await use({
      check,
      async write(text) {
        await handle.truncate(0);
        await handle.write(text, 0);
        created = false;
      },
    });
  } finally {
    if (created) {
      const [own, named] = [await handle.stat({ bigint: true }), await lstat(file, { bigint: true }).catch(() => null)];
      if (named && identity(named) === identity(own)) await rm(file);
    }
    await handle.close();
  }
}

/* ----------------------------- Verification ----------------------------- */

/**
 * Checks a proposed directory against its approval and copies it into the
 * private directory `work`. Every failure throws before anything is written
 * elsewhere.
 */
export async function verifyRelease(options, work) {
  const { dir, approvedArtifact, retainedProof, siteActivation, token, fetcher, now } = options;
  requireValue(
    Boolean(approvedArtifact) !== Boolean(retainedProof),
    "Give one of --approved-artifact and --retained-proof",
  );
  const activation = siteActivation ? await readActivationFile(siteActivation, { now }) : null;
  const dist = join(work, "dist");
  let selected;
  let files;
  if (approvedArtifact) {
    selected = parseCandidate((await readRegularFile(approvedArtifact)).toString("utf8"), { now });
    await confirmBuild(selected, { token, fetcher });
    files = await stageFiles(dir, dist);
    const archive = join(work, "archive");
    await downloadArtifact(selected, archive, token, fetcher);
    assertSameFiles(files, await hashFiles(archive), "the approved artifact");
  } else {
    selected = parseProof(
      await readPinned(retainedProof, options.approvedProofDigest, "WEB_APPROVED_PROOF_SHA256"),
    );
    files = await stageFiles(dir, dist);
    assertSameFiles(files, selected.files, "the approved release proof");
    await confirmBuild(selected, { token, fetcher, allowExpired: true });
  }
  assertArtifactCommit(JSON.parse(await readFile(join(dist, "release.json"), "utf8")), selected);
  const links = await artifactLinks(dist);
  checkActivationUse(links, activation);
  if (approvedArtifact)
    requireValue(
      selected.siteActivationDigest === (activation && activationDigest(activation)),
      "The site activation record differs from the approved candidate",
    );
  else
    requireValue(
      links.length > 0 === (selected.siteActivationDigest !== null),
      "The release proof and the links of the artifact do not belong together",
    );
  return { dist, links, proof: createProof(selected, activation, files) };
}

/** The last check before a public write: the same bytes and working targets. */
export async function recheckRelease({ dist, links, proof }, { fetcher } = {}) {
  assertSameFiles(await hashFiles(dist), proof.files, "the verified release");
  await checkTargets(links, { fetcher });
}

/**
 * After a release or restore: the public version and page are, byte for byte,
 * those of its proof, and the page the public HTML links to works. It only
 * reads; what is public stays public when it throws. Returns the proof with its
 * SHA-256 and the links.
 */
export async function checkPublished(file, { fetcher } = {}) {
  const text = await readRegularFile(file);
  const proof = parseProof(text.toString("utf8"));
  const read = async (path, name, type) => {
    const url = WEBAPP_ORIGIN + path;
    const bytes = await readDirect(url, type, { fetcher }).catch((error) => {
      throw Error(`Public address ${url} is not confirmed: ${error.message}`);
    });
    requireValue(
      sha256(bytes) === proof.files.find((entry) => entry.path === name)?.sha256,
      `Public address ${url} differs from ${name} in the release proof`,
    );
    return bytes;
  };
  // The page can be equal in two versions; release.json names the commit.
  await read("/release.json", "release.json", "json");
  const links = packageLinks([decodeUtf8(await read("/", "index.html", "html"))], "webapp");
  requireValue(
    links.length > 0 === (proof.siteActivationDigest !== null),
    "The release proof and the links of the public page do not belong together",
  );
  await checkTargets(links, { fetcher });
  return { proof, digest: sha256(text), links };
}
