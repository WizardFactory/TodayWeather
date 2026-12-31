/**
 * Read-only Release/build/environment guard. Artifact contents are data, never
 * code. The run, artifact and byte checks are in web-provenance.mjs, which the
 * uploader uses too; this file adds the Release and the environment.
 */
import { readFile, writeFile, appendFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseActivation } from "./site-activation.mjs";
import { checkTargets } from "./site-target-check.mjs";
import {
  REPOSITORY,
  TAG_PATTERN,
  artifactLinks,
  assertArtifactCommit,
  assertSameFiles,
  checkActivationUse,
  checkPublished,
  createCandidate,
  downloadArtifact,
  githubReader,
  hashFiles,
  isIdentity,
  isReference,
  parseCandidate,
  requireValue,
  validateBuild,
  withPrivateDirectory,
  writeActivation,
} from "./web-provenance.mjs";
export {
  REPOSITORY,
  assertArchiveDigest,
  assertArtifactCommit,
  downloadArtifact,
} from "./web-provenance.mjs";
export const ENVIRONMENT = "webapp-production";
const MANIFEST_FIELDS = [
  "schemaVersion",
  "target",
  "sourceCommit",
  "buildRunId",
  "artifactId",
  "artifactDigest",
  "rollbackReference",
];
export function parseManifest(body) {
  const blocks = [
    ...String(body ?? "").matchAll(
      /^```release-manifest\r?\n([\s\S]*?)^```\s*$/gm,
    ),
  ];
  requireValue(
    blocks.length === 1,
    "Exactly one release-manifest block is required",
  );
  const m = JSON.parse(blocks[0][1]);
  requireValue(
    m !== null && typeof m === "object" && isIdentity(m),
    "Manifest requires webapp, a full clean sourceCommit, immutable run/artifact IDs and SHA256 digest",
  );
  requireValue(
    isReference(m.rollbackReference),
    "Manifest requires an opaque rollbackReference",
  );
  requireValue(
    Object.keys(m).every((field) => MANIFEST_FIELDS.includes(field)),
    "Manifest has an unknown field",
  );
  return m;
}
export function validateCandidate({
  repository,
  tag,
  tagCommit,
  release,
  run,
  artifact,
}) {
  requireValue(
    repository === REPOSITORY && TAG_PATTERN.test(tag),
    "Only upstream webapp/vMAJOR.MINOR.PATCH releases qualify",
  );
  requireValue(
    release.tag_name === tag &&
      release.draft === false &&
      release.prerelease === false,
    "Release must be published and not prerelease",
  );
  const m = parseManifest(release.body);
  requireValue(
    tagCommit === m.sourceCommit,
    "Tag and Release sourceCommit differ",
  );
  validateBuild(m, run, artifact);
  return m;
}
export function validateEnvironment(environment, policies) {
  const rule = environment.protection_rules?.find(
    (r) => r.type === "required_reviewers",
  );
  requireValue(
    environment.name === ENVIRONMENT &&
      environment.can_admins_bypass === false &&
      rule?.prevent_self_review === true &&
      rule.reviewers?.length > 0,
    "Environment requires reviewers, no self-review and no admin bypass",
  );
  requireValue(
    environment.deployment_branch_policy?.custom_branch_policies === true &&
      environment.deployment_branch_policy?.protected_branches === false &&
      policies.branch_policies?.length === 1 &&
      policies.branch_policies[0].name === "master" &&
      policies.branch_policies[0].type === "branch",
    "Environment must allow only the master branch",
  );
}
export async function githubSnapshot(tag, token, fetcher = fetch) {
  requireValue(TAG_PATTERN.test(tag), "Invalid webapp tag");
  const get = githubReader(token, fetcher);
  const release = await get(`releases/tags/${encodeURIComponent(tag)}`);
  const m = parseManifest(release.body);
  let object = (await get(`git/ref/tags/${encodeURIComponent(tag)}`)).object;
  for (let i = 0; object.type === "tag" && i < 5; i++)
    object = (await get(`git/tags/${object.sha}`)).object;
  requireValue(object.type === "commit", "Tag does not resolve to a commit");
  const [run, artifact, environment, policies] = await Promise.all([
    get(`actions/runs/${m.buildRunId}`),
    get(`actions/artifacts/${m.artifactId}`),
    get(`environments/${ENVIRONMENT}`),
    get(`environments/${ENVIRONMENT}/deployment-branch-policies?per_page=100`),
  ]);
  validateEnvironment(environment, policies);
  const snapshot = {
    repository: REPOSITORY,
    tag,
    tagCommit: object.sha,
    release,
    run,
    artifact,
  };
  validateCandidate(snapshot);
  return snapshot;
}
/**
 * Downloads the pinned artifact, reads its links and binds the activation record
 * of SITE_ACTIVATION_JSON to it. A given directory has to hold the same files.
 */
async function bindCandidate({ manifest, tag, releaseId }, directory, fetcher) {
  const text = process.env.SITE_ACTIVATION_JSON ?? "";
  const activation = text.trim() ? parseActivation(text) : null;
  return withPrivateDirectory(async (work) => {
    const dist = join(work, "dist");
    await downloadArtifact(manifest, dist, process.env.GH_TOKEN, fetcher);
    if (directory)
      assertSameFiles(
        await hashFiles(directory),
        await hashFiles(dist),
        "the approved artifact",
      );
    assertArtifactCommit(
      JSON.parse(await readFile(join(dist, "release.json"), "utf8")),
      manifest,
    );
    const links = await artifactLinks(dist);
    checkActivationUse(links, activation);
    return {
      links,
      candidate: createCandidate({ manifest, tag, releaseId, activation }),
    };
  });
}
/** A master artifact without a Release, for the manual path. */
async function selectBuild(runId, artifactId, fetcher) {
  for (const id of [runId, artifactId])
    requireValue(/^[1-9]\d{0,15}$/.test(id ?? ""), "Give the numeric run and artifact IDs");
  const get = githubReader(process.env.GH_TOKEN, fetcher);
  const [run, artifact] = await Promise.all([
    get(`actions/runs/${runId}`),
    get(`actions/artifacts/${artifactId}`),
  ]);
  const manifest = {
    schemaVersion: 1,
    target: "webapp",
    sourceCommit: run.head_sha,
    buildRunId: Number(runId),
    artifactId: Number(artifactId),
    artifactDigest: artifact.digest,
  };
  requireValue(isIdentity(manifest), "The run or artifact has no full commit or SHA256 digest");
  validateBuild(manifest, run, artifact);
  return { manifest };
}
const readCandidate = async (file) => parseCandidate(await readFile(file, "utf8"));
const USAGE =
  "Usage: web-release-guard.mjs fetch TAG OUTPUT [DIST] | select RUN_ID ARTIFACT_ID OUTPUT | check SNAPSHOT OUTPUT [DIST] | download CANDIDATE DIST | activation CANDIDATE OUTPUT | targets CANDIDATE DIST | published PROOF";
/** `fetcher` is for tests; no option or variable replaces it. */
export async function main(argv, { fetcher = fetch } = {}) {
  const [command, ...args] = argv;
  if (command === "download") {
    const [candidate, directory] = args;
    return downloadArtifact(
      await readCandidate(candidate),
      directory,
      process.env.GH_TOKEN,
      fetcher,
    );
  }
  if (command === "activation") {
    const [candidate, output] = args;
    const written = await writeActivation(await readCandidate(candidate), output);
    console.log(written ? "Wrote the approved site activation" : "No site activation is needed");
    return;
  }
  if (command === "targets") {
    const [file, directory] = args;
    const candidate = await readCandidate(file);
    const links = await artifactLinks(directory);
    checkActivationUse(links, candidate.siteActivation);
    await checkTargets(links, { fetcher });
    console.log(links.length ? `Linked pages are ready: ${links.join(", ")}` : "No linked page to check");
    return;
  }
  if (command === "published") {
    requireValue(args.length === 1, USAGE);
    const { proof, digest, links } = await checkPublished(args[0], { fetcher });
    console.log(
      `Public release ${proof.sourceCommit} matches the release proof with SHA-256 ${digest}; ${links.length ? `linked pages are ready: ${links.join(", ")}` : "no linked page to check"}`,
    );
    return;
  }
  let selected;
  let output;
  let directory;
  if (command === "fetch" || command === "check") {
    const [input] = args;
    [, output, directory] = args;
    const snapshot =
      command === "fetch"
        ? await githubSnapshot(input, process.env.GH_TOKEN, fetcher)
        : JSON.parse(await readFile(input, "utf8"));
    selected = {
      manifest: validateCandidate(snapshot),
      tag: snapshot.tag,
      releaseId: snapshot.release.id,
    };
    if (command === "check") {
      if (directory)
        assertArtifactCommit(
          JSON.parse(await readFile(join(directory, "release.json"), "utf8")),
          selected.manifest,
        );
      // Offline check of a saved GitHub snapshot. It binds no artifact bytes,
      // so its output is not a candidate and the uploader refuses it.
      await writeFile(output, JSON.stringify(selected, null, 2) + "\n");
      console.log(`Checked the saved Release data of ${selected.tag}`);
      return;
    }
  } else if (command === "select") {
    output = args[2];
    selected = await selectBuild(args[0], args[1], fetcher);
  } else throw Error(USAGE);
  requireValue(output, USAGE);
  const { candidate, links } = await bindCandidate(selected, directory, fetcher);
  await writeFile(output, JSON.stringify(candidate, null, 2) + "\n");
  if (process.env.GITHUB_OUTPUT)
    await appendFile(
      process.env.GITHUB_OUTPUT,
      `source_commit=${candidate.sourceCommit}\nbuild_run_id=${candidate.buildRunId}\nartifact_id=${candidate.artifactId}\n`,
    );
  console.log(
    `Verified ${candidate.tag ?? "manual selection"}: ${candidate.sourceCommit}, run ${candidate.buildRunId}, artifact ${candidate.artifactId}; ${links.length ? `links to ${links.join(", ")}, site activation bound` : "no link to the site"}`,
  );
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
)
  main(process.argv.slice(2)).catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  });
