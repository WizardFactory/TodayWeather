/**
 * Read-only check of a downloaded private snapshot (web-release-snapshot.mjs)
 * before an operator copies it back (specs/issue-3452.md "Link promotion").
 * It writes nothing to AWS and calls no AWS command. It prints the exact list of
 * objects that may be restored: the files of the proven release, nothing else.
 *
 *   node scripts/web-restore-guard.mjs --snapshot <snapshot.json> \
 *     --objects <directory> --release-proof <proof.json> \
 *     [--site-activation <record.json>]
 *
 * `--objects` holds the snapshot's numbered files (0, 1, ...) and is readable by
 * the operator only. WEB_APPROVED_SNAPSHOT_SHA256 and WEB_APPROVED_PROOF_SHA256
 * are the digests an approver recorded in the private release log. GH_TOKEN
 * confirms the master run and artifact of the proof.
 */
import { lstat, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { planUpload } from "./deploy-web-static.mjs";
import { activationDigest, isUtcInstant, readActivationFile } from "./site-activation.mjs";
import { checkTargets } from "./site-target-check.mjs";
import { readDocument } from "./web-csp.mjs";
import {
  artifactLinks,
  assertArtifactCommit,
  assertSameFiles,
  checkActivationUse,
  confirmBuild,
  hashFiles,
  parseProof,
  readPinned,
  requireValue,
  stageFiles,
  withPrivateDirectory,
} from "./web-provenance.mjs";

const FIELDS = [
  "schemaVersion",
  "snapshotId",
  "preflightReference",
  "createdAt",
  "inventory",
  "metadata",
  "checksums",
  "versions",
  "versioning",
  "distributionBefore",
];
/** Response headers of a plain upload. Anything else is not a release object. */
const PLAIN_HEADERS = ["ContentDisposition", "ContentEncoding", "ContentLanguage", "Expires", "WebsiteRedirectLocation"];
/** Vite's hashed files of earlier releases, which the uploader never removes. */
const HASHED_ASSET = /^assets\/[A-Za-z0-9._-]+-[A-Za-z0-9_-]{8}\.[a-z0-9]+$/;
/** The share image is named after the start of its SHA-256. */
const SHARE_IMAGE = /^icons\/share-[a-z]{2}-([0-9a-f]{8})\.png$/;
const isEarlierFile = ({ key, sha256: hash }) => {
  const image = SHARE_IMAGE.exec(key);
  return HASHED_ASSET.test(key) || (image !== null && hash.startsWith(image[1]));
};
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const sameKeys = (value, keys) =>
  isObject(value) && Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));

/** Checks the completion manifest and returns its entries in inventory order. */
export function readSnapshot(text, now = Date.now()) {
  let snapshot;
  try {
    snapshot = JSON.parse(text);
  } catch {
    throw Error("The snapshot manifest is not valid JSON");
  }
  const contents = snapshot?.inventory?.Contents;
  requireValue(
    sameKeys(snapshot, FIELDS) &&
      snapshot.schemaVersion === 1 &&
      /^\d+-\d+$/.test(snapshot.snapshotId) &&
      typeof snapshot.preflightReference === "string" &&
      isUtcInstant(snapshot.createdAt) &&
      Date.parse(snapshot.createdAt) <= now &&
      ["versions", "versioning", "distributionBefore"].every((field) => isObject(snapshot[field])) &&
      Array.isArray(contents) &&
      contents.length > 0,
    "The snapshot manifest is incomplete or has an invalid field",
  );
  const keys = contents.map((entry) => entry?.Key);
  requireValue(
    keys.every((key) => typeof key === "string" && key) &&
      new Set(keys).size === keys.length &&
      sameKeys(snapshot.checksums, keys) &&
      sameKeys(snapshot.metadata, keys),
    "The snapshot manifest does not describe each object exactly once",
  );
  const entries = contents.map(({ Key: key, Size: size }, index) => {
    const checksum = snapshot.checksums[key];
    const metadata = snapshot.metadata[key];
    requireValue(
      sameKeys(checksum, ["object", "sha256", "size"]) &&
        checksum.object === `objects/${index}` &&
        /^[a-f0-9]{64}$/.test(checksum.sha256) &&
        Number.isSafeInteger(size) &&
        checksum.size === size &&
        isObject(metadata) &&
        metadata.ContentLength === size,
      `The snapshot manifest is inconsistent for object ${index}`,
    );
    return { key, object: String(index), sha256: checksum.sha256, size, metadata };
  });
  return { snapshotId: snapshot.snapshotId, entries };
}

async function requirePrivateDirectory(directory) {
  const status = await lstat(directory).catch(() => null);
  requireValue(
    status?.isDirectory() && status.uid === process.getuid() && (status.mode & 0o077) === 0,
    "Keep the downloaded objects in a directory of your own that no other user can read (chmod 700)",
  );
}

/** Every failure throws. The result is a plan; the operator copies the files. */
export async function checkRestore(options) {
  const { snapshot, objects, releaseProof, siteActivation, token, fetcher, now } = options;
  requireValue(
    snapshot && objects && releaseProof,
    "Supply --snapshot, --objects and --release-proof; a backup without a release proof cannot be restored",
  );
  const manifest = await readPinned(snapshot, options.approvedSnapshotDigest, "WEB_APPROVED_SNAPSHOT_SHA256");
  const proof = parseProof(
    await readPinned(releaseProof, options.approvedProofDigest, "WEB_APPROVED_PROOF_SHA256"),
  );
  const { snapshotId, entries } = readSnapshot(manifest, now);
  await requirePrivateDirectory(objects);
  const activation = siteActivation ? await readActivationFile(siteActivation, { now }) : null;
  return withPrivateDirectory(async (work) => {
    // Every listed object once, and no file that the manifest does not list.
    const staged = join(work, "objects");
    assertSameFiles(
      await stageFiles(objects, staged),
      entries.map(({ object, sha256: hash }) => ({ path: object, sha256: hash })),
      "the approved snapshot",
    );
    // The proven release under its own names; older hashed files stay behind.
    const proven = new Set(proof.files.map(({ path }) => path));
    const dist = join(work, "dist");
    await mkdir(dist);
    for (const entry of entries) {
      const { key, object } = entry;
      if (!proven.has(key)) {
        requireValue(isEarlierFile(entry), `The release proof does not cover ${JSON.stringify(key)}`);
        continue;
      }
      await mkdir(dirname(join(dist, key)), { recursive: true });
      await writeFile(join(dist, key), await readFile(join(staged, object)), { flag: "wx" });
    }
    assertSameFiles(await hashFiles(dist), proof.files, "the release proof");
    assertArtifactCommit(JSON.parse(await readFile(join(dist, "release.json"), "utf8")), proof);
    // The uploader's own rules for files, headers and order.
    const uploads = (await planUpload({ dir: dist, bucket: "restore-check", distribution: "RESTORE" }))
      .filter(([service]) => service === "s3")
      .map((command) => ({
        key: command[3].slice("s3://restore-check/".length),
        contentType: command[command.indexOf("--content-type") + 1],
        cacheControl: command[command.indexOf("--cache-control") + 1],
      }));
    const restore = uploads.map(({ key, contentType, cacheControl }) => {
      const { object, size, metadata, sha256: hash } = entries.find((entry) => entry.key === key);
      requireValue(
        metadata.ContentType === contentType &&
          metadata.CacheControl === cacheControl &&
          PLAIN_HEADERS.every((header) => !metadata[header]),
        `The recorded headers of ${key} are not those of a release`,
      );
      return {
        key,
        object,
        size,
        sha256: hash,
        checksumSha256: Buffer.from(hash, "hex").toString("base64"),
        contentType,
        cacheControl,
        metadata: metadata.Metadata ?? {},
      };
    });
    const document = readDocument(await readFile(join(dist, "index.html"), "utf8"));
    requireValue(document.kind !== "invalid", `The document policy is not valid: ${document.problems[0]}`);
    await confirmBuild(proof, { token, fetcher, allowExpired: true });
    const linkedPages = await artifactLinks(dist);
    checkActivationUse(linkedPages, activation);
    requireValue(
      linkedPages.length > 0 === (proof.siteActivationDigest !== null),
      "The release proof and the links of the backup do not belong together",
    );
    await checkTargets(linkedPages, { fetcher });
    return {
      version: 1,
      permitsWrite: false,
      snapshotId,
      snapshotSha256: options.approvedSnapshotDigest,
      proofSha256: options.approvedProofDigest,
      sourceCommit: proof.sourceCommit,
      siteActivationDigest: activation && activationDigest(activation),
      linkedPages,
      documentPolicy: { kind: document.kind, bootstrapHash: document.bootstrapHash },
      restore,
      notRestored: entries.filter(({ key }) => !proven.has(key)).map(({ key }) => key),
    };
  });
}

/** `fetcher` is for tests; no option or variable replaces it. */
export async function main(argv, { fetcher = fetch } = {}) {
  const names = {
    "--snapshot": "snapshot",
    "--objects": "objects",
    "--release-proof": "releaseProof",
    "--site-activation": "siteActivation",
  };
  const options = {};
  for (let i = 0; i < argv.length; i += 2) {
    if (!Object.hasOwn(names, argv[i])) throw Error("Unknown option: " + argv[i]);
    if (!argv[i + 1] || argv[i + 1].startsWith("--")) throw Error("Missing value: " + argv[i]);
    options[names[argv[i]]] = argv[i + 1];
  }
  const plan = await checkRestore({
    ...options,
    approvedSnapshotDigest: process.env.WEB_APPROVED_SNAPSHOT_SHA256,
    approvedProofDigest: process.env.WEB_APPROVED_PROOF_SHA256,
    token: process.env.GH_TOKEN,
    fetcher,
  });
  console.log(JSON.stringify(plan, null, 2));
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href)
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
