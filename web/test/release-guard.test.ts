import { afterEach, describe, it, expect, vi } from "vitest";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { join, resolve } from "node:path";
// @ts-expect-error synthetic releases shared with the script tests
import * as synthetic from "../../scripts/verification/fixtures/web-release.mjs";
// @ts-expect-error standalone release guard
import * as guard from "../../scripts/web-release-guard.mjs";
const {
  validateCandidate,
  validateEnvironment,
  parseManifest,
  assertArtifactCommit,
} = guard;
const sha = "a".repeat(40);
const digest = "sha256:" + "b".repeat(64);
const manifest = {
  schemaVersion: 1,
  target: "webapp",
  sourceCommit: sha,
  buildRunId: 12,
  artifactId: 34,
  artifactDigest: digest,
  rollbackReference: "webapp-backup-2653",
};
const candidate = () => ({
  repository: "WizardFactory/TodayWeather",
  tag: "webapp/v1.2.3",
  tagCommit: sha,
  release: {
    id: 1,
    tag_name: "webapp/v1.2.3",
    draft: false,
    prerelease: false,
    body: "```release-manifest\n" + JSON.stringify(manifest) + "\n```",
  },
  run: {
    id: 12,
    event: "push",
    head_branch: "master",
    head_sha: sha,
    status: "completed",
    conclusion: "success",
    path: ".github/workflows/web.yml",
    repository: { full_name: "WizardFactory/TodayWeather" },
    head_repository: { full_name: "WizardFactory/TodayWeather" },
  },
  artifact: {
    id: 34,
    name: "web-static-dist",
    expired: false,
    digest,
    workflow_run: { id: 12, head_sha: sha, head_branch: "master" },
  },
});
it("accepts only the explicit webapp Release and exact successful master-push artifact", () => {
  expect(validateCandidate(candidate())).toEqual(manifest);
  for (const patch of [
    { event: "pull_request" },
    { event: "workflow_dispatch" },
    { head_branch: "main" },
    { conclusion: "failure" },
    { status: "in_progress" },
    { path: ".github/workflows/" + "other.yml" },
    { head_sha: "c".repeat(40) },
    { head_repository: { full_name: "fork/repo" } },
  ]) {
    const c = candidate();
    Object.assign(c.run, patch);
    expect(() => validateCandidate(c)).toThrow();
  }
  for (const patch of [
    { expired: true },
    { id: 99 },
    { digest: "sha256:" + "c".repeat(64) },
    { name: "web-browser-evidence" },
    { workflow_run: { id: 99, head_sha: sha, head_branch: "master" } },
  ]) {
    const c = candidate();
    Object.assign(c.artifact, patch);
    expect(() => validateCandidate(c)).toThrow();
  }
  for (const patch of [
    { tagCommit: "d".repeat(40) },
    { repository: "fork/repo" },
    { tag: "backend/tw-svc/v1.2.3" },
  ])
    expect(() => validateCandidate({ ...candidate(), ...patch })).toThrow();
  for (const patch of [{ draft: true }, { prerelease: true }]) {
    const c = candidate();
    Object.assign(c.release, patch);
    expect(() => validateCandidate(c)).toThrow();
  }
});
it("rejects ambiguous manifests, unknown targets, shortened/dirty commits and unsafe references", () => {
  const body = (m: object) =>
    "```release-manifest\n" + JSON.stringify(m) + "\n```";
  for (const patch of [
    { target: "backend" },
    { sourceCommit: sha.slice(0, 7) },
    { sourceCommit: sha + "-dirty" },
    { buildRunId: 0 },
    { artifactId: "34" },
    { artifactDigest: "unknown" },
    { rollbackReference: "" },
    { siteActivation: null },
  ])
    expect(() => parseManifest(body({ ...manifest, ...patch }))).toThrow();
  expect(() => parseManifest(body(manifest) + "\n" + body(manifest))).toThrow();
  for (const commit of [
    sha.slice(0, 7),
    sha + "-dirty",
    "unknown",
    "f".repeat(40),
  ])
    expect(() => assertArtifactCommit({ commit }, manifest)).toThrow();
  expect(() => assertArtifactCommit({ commit: sha }, manifest)).not.toThrow();
});
const env = () => ({
  name: "webapp-production",
  can_admins_bypass: false,
  protection_rules: [
    {
      type: "required_reviewers",
      prevent_self_review: true,
      reviewers: [{ type: "User", reviewer: { id: 1 } }],
    },
  ],
  deployment_branch_policy: {
    protected_branches: false,
    custom_branch_policies: true,
  },
});
it("fails closed for absent approval rules, bypass, self-review or non-master environment scope", () => {
  expect(() =>
    validateEnvironment(env(), {
      branch_policies: [{ name: "master", type: "branch" }],
    }),
  ).not.toThrow();
  for (const patch of [
    { can_admins_bypass: true },
    { protection_rules: [] },
    {
      protection_rules: [
        {
          type: "required_reviewers",
          prevent_self_review: false,
          reviewers: [1],
        },
      ],
    },
    {
      protection_rules: [
        {
          type: "required_reviewers",
          prevent_self_review: true,
          reviewers: [],
        },
      ],
    },
    { deployment_branch_policy: null },
  ])
    expect(() =>
      validateEnvironment(
        { ...env(), ...patch },
        { branch_policies: [{ name: "master", type: "branch" }] },
      ),
    ).toThrow();
  for (const policies of [
    [],
    [{ name: "*", type: "branch" }],
    [{ name: "master", type: "tag" }],
    [
      { name: "master", type: "branch" },
      { name: "main", type: "branch" },
    ],
  ])
    expect(() =>
      validateEnvironment(env(), { branch_policies: policies }),
    ).toThrow();
});
it("keeps production credentials and writes inside the approved manual master job", () => {
  const text = readFileSync(".github/workflows/web-release.yml", "utf8");
  expect(text).toContain("workflow_dispatch:");
  expect(text).not.toMatch(/^  (push|release|pull_request|workflow_run):/m);
  expect(text).toContain("github.ref == 'refs/heads/master'");
  expect(text).toContain("environment: webapp-production");
  expect(text).toContain("cancel-in-progress: false");
  expect(text).toContain("id-token: write");
  expect(text.indexOf("Revalidate after approval")).toBeLessThan(
    text.indexOf("aws-actions/configure-aws-credentials"),
  );
  expect(text.indexOf("Private rollback snapshot")).toBeLessThan(
    text.indexOf("Upload approved artifact"),
  );
  expect(text).toContain('--expect-commit "$SOURCE_COMMIT"');
  expect(text).toContain("if: always()");
  expect(text).not.toMatch(/contents: write|pull-requests: write/);
});
it("rejects corrupted downloaded archive bytes instead of accepting an action warning", async () => {
  const { assertArchiveDigest } = guard;
  const { createHash } = await import("node:crypto");
  const bytes = Buffer.from("archive");
  const hash = "sha256:" + createHash("sha256").update(bytes).digest("hex");
  expect(() => assertArchiveDigest(bytes, hash)).not.toThrow();
  expect(() => assertArchiveDigest(Buffer.from("modified"), hash)).toThrow(
    /SHA256/,
  );
});

/** Steps of one job as [title, text], in order. */
const steps = (text: string) =>
  text
    .split(/\n(?= {6}- )/)
    .slice(1)
    .map((step) => [
      step.match(/(?:- |  )name: (.+)/)?.[1] ?? step.match(/- (?:run|uses): (.+)/)?.[1] ?? "",
      step,
    ]);
it("SC-7b: checks the approved activation and the linked page before credentials, backup and upload", () => {
  const text = readFileSync(".github/workflows/web-release.yml", "utf8");
  const input = text.match(/\n {6}site_activation_json:\n((?: {8}.*\n)+)/)?.[1] ?? "";
  expect(input).toMatch(/required: false/);
  expect(input).toMatch(/type: string/);
  expect(text.match(/\n {6}[a-z_]+:\n {8}description/g)).toHaveLength(2);
  const all = steps(text);
  const step = (name: string) => all.find(([title]) => title === name)?.[1] ?? "";
  // The input reaches the guard through the environment only.
  for (const [name, body] of all) {
    const run = body.slice(Math.max(0, body.search(/\n? *(?:- )?run: /)));
    if (/run: /.test(body)) expect(run, name).not.toContain("${{");
    expect(run, name).not.toContain("SITE_ACTIVATION_JSON");
  }
  for (const name of [
    "Verify Release, master-push artifact and environment protection",
    "Revalidate after approval",
  ])
    expect(step(name)).toContain("SITE_ACTIVATION_JSON: ${{ inputs.site_activation_json }}");
  expect(text.match(/inputs\.site_activation_json/g)).toHaveLength(2);
  const names = all.map(([title]) => title);
  const order = [
    "Verify Release, master-push artifact and environment protection",
    "Revalidate after approval",
    "Check the linked pages",
    "Obtain scoped temporary AWS credentials",
    "Private rollback snapshot",
    "Upload approved artifact",
    "Verify deployed release and live smoke",
    "Check the published page and its links",
    "Record rollout separately from publication",
  ].map((name) => names.indexOf(name));
  expect(order).not.toContain(-1);
  expect([...order].sort((a, b) => a - b)).toEqual(order);
  const recheck = step("Revalidate after approval");
  const commands = [
    'fetch "$RELEASE_TAG" current.json',
    "cmp approved/candidate.json current.json",
    "download current.json candidate-dist",
    'fetch "$RELEASE_TAG" verified.json candidate-dist',
    "cmp current.json verified.json",
    'activation approved/candidate.json "$RUNNER_TEMP/site-activation.json"',
  ].map((command) => recheck.indexOf(command));
  expect(commands).not.toContain(-1);
  expect([...commands].sort((a, b) => a - b)).toEqual(commands);
  expect(step("Check the linked pages")).toContain(
    "web-release-guard.mjs targets approved/candidate.json candidate-dist",
  );
  const upload = step("Upload approved artifact");
  expect(upload).toContain("GH_TOKEN: ${{ github.token }}");
  for (const option of [
    "--execute",
    "--approved-artifact approved/candidate.json",
    "--provenance-out test-results/provenance.json",
    "--receipt test-results/upload.json",
    '--site-activation "$RUNNER_TEMP/site-activation.json"',
    '"${activation[@]}"',
  ])
    expect(upload).toContain(option);
  expect(text.slice(text.lastIndexOf("path: |"))).toContain("test-results/provenance.json");
  // The last check reads the proof this run wrote. Its failure fails the job.
  const published = step("Check the published page and its links");
  expect(published).toMatch(/\n {8}run: node scripts\/web-release-guard\.mjs published test-results\/provenance\.json\s*$/);
  expect(published).not.toMatch(/continue-on-error|if:|env:/);
  const record = step("Record rollout separately from publication");
  expect(record).toContain("if: always()");
  expect(record).toContain("JOB_STATUS: ${{ job.status }}");
});
it.each([
  ["deployed", "success", false],
  ["failed", "failure", true],
])("SC-7b: records %s when the job ends with %s after a passed smoke", { timeout: 30_000 }, (status, job, reconcile) => {
  const root = mkdtempSync(join(tmpdir(), "tw-rollout-"));
  try {
    const step = steps(readFileSync(".github/workflows/web-release.yml", "utf8")).find(([name]) => name === "Record rollout separately from publication")![1];
    const run = step.match(/\n {8}run: \|\n((?: {10}.*(?:\n|$))+)/)![1].replace(/^ {10}/gm, "");
    const result = spawnSync("bash", ["-e", "-c", run.replace("scripts/", resolve("scripts") + "/")], {
      cwd: root,
      encoding: "utf8",
      env: { ...process.env, JOB_STATUS: job, SMOKE_STATUS: "success", SNAPSHOT_STATUS: "success", SOURCE_COMMIT: sha, RUN_URL: "https://example.invalid/run" },
    });
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(readFileSync(join(root, "test-results/rollout.json"), "utf8"))).toMatchObject({
      deploymentStatus: status,
      operatorReconciliationRequired: reconcile,
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
it("SC-7b: the Web app workflow runs the guard's script tests", () => {
  const web = readFileSync(".github/workflows/web.yml", "utf8");
  const line = web.split("\n").find((l) => l.includes("web-provenance.test.mjs")) ?? "";
  expect(line).toMatch(/run: node --test /);
  for (const name of [
    "site-activation", "site-links", "site-target-check", "site-target-pages", "web-provenance", "web-restore-guard",
  ]) {
    expect(line).toContain(`scripts/verification/${name}.test.mjs`);
    expect(existsSync(`scripts/verification/${name}.test.mjs`)).toBe(true);
  }
});

describe("SC-7b: the guard's commands", () => {
  /** These cases unpack the archive in a separate process, which can take seconds on a busy machine. */
  const SUBPROCESS = { timeout: 30_000 };
  const { LINKED, RECORD, TAG, TOKEN, artifactFiles, cityPage, readFiles, release, transport } = synthetic;
  const roots: string[] = [];
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true }));
  });
  function setup(linked: boolean, activation = linked ? JSON.stringify(RECORD, null, 1) : "") {
    const root = mkdtempSync(join(tmpdir(), "tw-guard-"));
    roots.push(root);
    const files = artifactFiles(linked ? { index: LINKED } : {});
    const published = release(files);
    vi.stubEnv("GH_TOKEN", TOKEN);
    vi.stubEnv("SITE_ACTIVATION_JSON", activation);
    vi.stubEnv("GITHUB_OUTPUT", join(root, "output"));
    const printed: string[] = [];
    vi.spyOn(console, "log").mockImplementation((line) => void printed.push(String(line)));
    const log: string[] = [];
    const at = (name: string) => join(root, name);
    const guard_ = (args: string[], site = () => cityPage() as unknown) =>
      (guard as any).main(args, { fetcher: transport(published, { site, log }) });
    const json = (name: string) => JSON.parse(readFileSync(at(name), "utf8"));
    return { files, published, printed, log, at, guard: guard_, json };
  }
  it.each([
    ["a link-free", false],
    ["a linked", true],
  ])("binds the record to %s artifact and gives the same file after the approval", SUBPROCESS, async (_name, linked) => {
    const s = setup(linked);
    await s.guard(["fetch", TAG, s.at("candidate.json")]);
    expect(s.json("candidate.json")).toEqual(synthetic.candidate(s.published, linked ? RECORD : null));
    await s.guard(["fetch", TAG, s.at("current.json")]);
    await s.guard(["download", s.at("current.json"), s.at("dist")]);
    expect(Object.keys(readFiles(s.at("dist"))).sort()).toEqual(Object.keys(s.files).sort());
    await s.guard(["fetch", TAG, s.at("verified.json"), s.at("dist")]);
    for (const name of ["current.json", "verified.json"])
      expect(readFileSync(s.at(name))).toEqual(readFileSync(s.at("candidate.json")));
    await s.guard(["activation", s.at("candidate.json"), s.at("activation.json")]);
    expect(existsSync(s.at("activation.json"))).toBe(linked);
    if (linked) {
      expect(s.json("activation.json")).toEqual(RECORD);
      expect(statSync(s.at("activation.json")).mode & 0o077).toBe(0);
    }
    s.log.length = 0;
    await s.guard(["targets", s.at("candidate.json"), s.at("dist")]);
    expect(s.log).toEqual(linked ? ["site " + synthetic.CITY] : []);
    // Neither the log nor the job outputs carry the record.
    const visible = s.printed.join("\n") + readFileSync(s.at("output"), "utf8");
    for (const value of [RECORD.runId, RECORD.sourceCommit, RECORD.completedAt])
      expect(visible).not.toContain(value);
    expect(readFileSync(s.at("output"), "utf8")).toContain(`artifact_id=${s.published.artifact.id}`);
  });
  it.each<[string, boolean, string, RegExp]>([
    ["no record for a linked artifact", true, "", /needs a site activation/],
    ["blank text for a linked artifact", true, " \n", /needs a site activation/],
    ["a record for a link-free artifact", false, JSON.stringify(synthetic.RECORD), /no link/],
    ["a malformed record", true, "$(id)", /not valid JSON/],
    ["a record with another field", true, JSON.stringify({ ...synthetic.RECORD, note: "x" }), /exactly these fields/],
    ["a future record", true, JSON.stringify({ ...synthetic.RECORD, completedAt: "2999-01-01T00:00:00Z" }), /completedAt/],
  ])("offers no candidate for %s", SUBPROCESS, async (_name, linked, activation, message) => {
    const s = setup(linked, activation);
    await expect(s.guard(["fetch", TAG, s.at("candidate.json")])).rejects.toThrow(message);
    expect(existsSync(s.at("candidate.json"))).toBe(false);
  });
  it("notices a record, artifact or download replaced after the approval", SUBPROCESS, async () => {
    const s = setup(true);
    await s.guard(["fetch", TAG, s.at("candidate.json")]);
    vi.stubEnv("SITE_ACTIVATION_JSON", JSON.stringify({ ...RECORD, completedAt: "2026-12-29T00:00:00Z" }));
    await s.guard(["fetch", TAG, s.at("current.json")]);
    expect(readFileSync(s.at("current.json"))).not.toEqual(readFileSync(s.at("candidate.json")));
    vi.stubEnv("SITE_ACTIVATION_JSON", JSON.stringify(RECORD));
    await s.guard(["download", s.at("candidate.json"), s.at("dist")]);
    writeFileSync(join(s.at("dist"), "theme.js"), "x");
    await expect(s.guard(["fetch", TAG, s.at("verified.json"), s.at("dist")])).rejects.toThrow(/theme\.js/);
    s.published.archive = Buffer.from("other");
    await expect(s.guard(["fetch", TAG, s.at("again.json")])).rejects.toThrow(/SHA256/);
  });
  it("stops on a target that is down, and on links the candidate does not cover", SUBPROCESS, async () => {
    const s = setup(true);
    await s.guard(["fetch", TAG, s.at("candidate.json")]);
    await s.guard(["download", s.at("candidate.json"), s.at("dist")]);
    await expect(
      s.guard(["targets", s.at("candidate.json"), s.at("dist")], () => new Response("", { status: 403 })),
    ).rejects.toThrow(/403/);
    writeFileSync(s.at("free.json"), JSON.stringify(synthetic.candidate(s.published)));
    await expect(s.guard(["targets", s.at("free.json"), s.at("dist")])).rejects.toThrow(/needs a site activation/);
  });
  it("selects a master artifact for the manual path without a Release", SUBPROCESS, async () => {
    const s = setup(true);
    const ids = [String(s.published.run.id), String(s.published.artifact.id)];
    await s.guard(["select", ...ids, s.at("manual.json")]);
    const { tag: _t, releaseId: _r, rollbackReference: _b, ...expected } = synthetic.candidate(s.published, RECORD);
    expect(s.json("manual.json")).toEqual(expected);
    expect(s.log.some((line) => /releases|environments/.test(line))).toBe(false);
    s.published.run.event = "workflow_dispatch";
    await expect(s.guard(["select", ...ids, s.at("other.json")])).rejects.toThrow(/master-push/);
    await expect(s.guard(["select", "1;x", ids[1], s.at("other.json")])).rejects.toThrow(/numeric/);
    expect(existsSync(s.at("other.json"))).toBe(false);
  });
});
