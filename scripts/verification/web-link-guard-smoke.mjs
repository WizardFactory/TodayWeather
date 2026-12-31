/**
 * Offline smoke of the WebApp release tools (#3459 SC-7b). It runs the shell
 * text of the steps in .github/workflows/web-release.yml, and the manual and
 * restore commands, as separate processes. `aws` is web/test/fake-aws.cjs;
 * GitHub and the linked page are the synthetic transport, and the public WebApp
 * is what the fake bucket holds. The browser smoke is not run. One log holds every
 * request and AWS call in order. No credential, approval or network is used.
 *
 *   node scripts/verification/web-link-guard-smoke.mjs [--scenario SC-7b-1]
 *     [--dist <built web/dist>] [--recovery <web-static-dist.zip> --record <artifact.json>]
 *
 * `--recovery` rehearses the upload of a locally kept release archive with its
 * recorded GitHub metadata.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { activationDigest } from "../site-activation.mjs";
import { compatibilityProblem, readDocument, readHeader, templateCsp } from "../web-csp.mjs";
import { ACCOUNT, deployment } from "./fixtures/web-deployment.mjs";
import {
  COMMIT, LINKED, LINK_FREE, RECORD, TAG, TOKEN, artifactFiles, candidate, cityPage, readFiles, release,
  sha256, writeFiles,
} from "./fixtures/web-release.mjs";

const repository = fileURLToPath(new URL("../../", import.meta.url));
const workflow = readFileSync(join(repository, ".github/workflows/web-release.yml"), "utf8");
const preload = fileURLToPath(new URL("./fixtures/web-release-fetch.mjs", import.meta.url));
const options = {};
for (let i = 2; i < process.argv.length; i += 2) options[process.argv[i]] = process.argv[i + 1];
const roots = [];
process.on("exit", () => roots.forEach((root) => rmSync(root, { recursive: true, force: true })));

/** The shell text of one named workflow step. */
function step(name) {
  const text = workflow.split(/\n(?= {6}- )/).find((part) => part.includes(`name: ${name}\n`));
  assert.ok(text, `workflow step ${name}`);
  const block = text.match(/\n {8}run: \|\n((?: {10}.*(?:\n|$))+)/)?.[1];
  return block ? block.replace(/^ {10}/gm, "") : text.match(/\n {8}run: (.+)/)[1];
}

/** A release, a deployment and a workspace like the workflow's checkout. */
class Rehearsal {
  constructor({ linked = false, index = linked ? LINKED : LINK_FREE, record = linked ? RECORD : null, csp, published, files } = {}) {
    this.root = mkdtempSync(join(tmpdir(), "tw-link-guard-smoke-"));
    roots.push(this.root);
    this.record = record;
    this.outputs = {};
    this.files = files ?? artifactFiles({ index });
    this.published = published ?? release(this.files);
    this.work = this.at("work");
    mkdirSync(join(this.work, "approved"), { recursive: true });
    mkdirSync(this.at("bin"));
    mkdirSync(this.at("runner"));
    // The tools read these from their own checkout.
    for (const path of ["scripts", "infra/web/static"]) cpSync(join(repository, path), join(this.work, path), { recursive: true });
    copyFileSync(join(repository, "web/test/fake-aws.cjs"), this.at("bin/aws"));
    chmodSync(this.at("bin/aws"), 0o755);
    writeFileSync(this.at("state.json"), JSON.stringify(deployment({ bucket: "live-bucket", backup: "backup-bucket", distribution: "D123", csp })));
    writeFileSync(this.at("log"), "");
    this.answer([200, cityPage()]);
  }
  at(name) {
    return join(this.root, name);
  }
  /** GitHub's and the linked page's answers from now on. */
  answer(site = this.site) {
    this.site = site;
    writeFileSync(this.at("transport.json"), JSON.stringify({ ...this.published, archive: this.published.archive.toString("base64"), site }));
  }
  run(command, args, env = {}) {
    return spawnSync(command, args, {
      cwd: this.work,
      encoding: "utf8",
      env: {
        PATH: `${this.at("bin")}:${dirname(process.execPath)}:/usr/bin:/bin`,
        HOME: this.root,
        TMPDIR: this.root,
        NODE_OPTIONS: `--import ${preload}`,
        TEST_WEB_RELEASE_TRANSPORT: this.at("transport.json"),
        TEST_WEB_RELEASE_LOG: this.at("log"),
        FAKE_AWS_STATE: this.at("state.json"),
        FAKE_AWS_LOG: this.at("log"),
        ...env,
      },
    });
  }
  /** One workflow step under GitHub's shell options. */
  step(name, env = {}) {
    return this.run("bash", ["-e", "-c", step(name)], {
      GH_TOKEN: TOKEN,
      RELEASE_TAG: TAG,
      SITE_ACTIVATION_JSON: this.record ? JSON.stringify(this.record) : "",
      RUNNER_TEMP: this.at("runner"),
      WEB_BUCKET: "live-bucket",
      WEB_DISTRIBUTION: "D123",
      WEB_BACKUP_BUCKET: "backup-bucket",
      WEB_PREFLIGHT_REFERENCE: "inventory-synthetic",
      WEB_AWS_ACCOUNT: ACCOUNT,
      WEB_SNAPSHOT_ID: "100-1",
      ...env,
    });
  }
  /** Runs the guarded release until a step fails; returns that step's name. */
  guarded(before = {}, env = {}) {
    const state = JSON.parse(readFileSync(this.at("state.json"), "utf8"));
    const live = state.buckets["live-bucket"].objects;
    for (const [key, content] of Object.keys(live).length ? [] : Object.entries(EARLIER))
      live[key] = {
        body: Buffer.from(content).toString("base64"),
        contentType: { js: "text/javascript; charset=utf-8", png: "image/png" }[key.split(".").at(-1)] ?? "text/html; charset=utf-8",
        cacheControl: key.endsWith(".js") ? "public,max-age=31536000,immutable" : "no-cache",
        etag: `"${sha256(content).slice(0, 32)}"`,
        versionId: "v0",
      };
    writeFileSync(this.at("state.json"), JSON.stringify(state));
    for (const name of [
      "Verify Release, master-push artifact and environment protection",
      "Revalidate after approval",
      "Check the linked pages",
      "Private rollback snapshot",
      "Upload approved artifact",
      PUBLISHED,
    ]) {
      before[name]?.();
      const result = this.step(name, env);
      this.output = result.stdout + result.stderr;
      this.outputs[name] = this.output;
      if (result.status !== 0) return name;
      if (name.startsWith("Verify Release")) copyFileSync(join(this.work, "candidate.json"), join(this.work, "approved/candidate.json"));
    }
    return null;
  }
  /** The workflow's last step, with the job result GitHub would give it. */
  rollout(job) {
    const result = this.step("Record rollout separately from publication", {
      JOB_STATUS: job, SMOKE_STATUS: "success", SNAPSHOT_STATUS: "success", SOURCE_COMMIT: this.published.manifest.sourceCommit, RUN_URL: "synthetic",
    });
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(readFileSync(join(this.work, "test-results/rollout.json"), "utf8"));
  }
  /** The command an operator runs after an upload or a restore. */
  confirm(proof) {
    return this.run(process.execPath, ["scripts/web-release-guard.mjs", "published", proof]);
  }
  /** Replaces objects of the public bucket outside the tools. */
  put(files) {
    const state = JSON.parse(readFileSync(this.at("state.json"), "utf8"));
    const { objects } = state.buckets["live-bucket"];
    for (const [key, content] of Object.entries(files)) objects[key] = { ...objects[key], body: Buffer.from(content).toString("base64") };
    writeFileSync(this.at("state.json"), JSON.stringify(state));
  }
  get events() {
    return readFileSync(this.at("log"), "utf8").split("\n").filter(Boolean).map((line) => {
      if (!line.startsWith("[")) return line;
      const call = JSON.parse(line);
      if (call[0] === "s3") return "write " + call[3].slice("s3://live-bucket/".length);
      if (call[1] === "create-invalidation") return "write invalidation";
      return call[1] === "put-object" ? "backup " + call[call.indexOf("--key") + 1] : "aws " + call.slice(0, 2).join(" ");
    });
  }
  get writes() {
    return this.events.filter((event) => event.startsWith("write"));
  }
  objects(bucket = "live-bucket") {
    const { objects } = JSON.parse(readFileSync(this.at("state.json"), "utf8")).buckets[bucket];
    return Object.fromEntries(Object.entries(objects).map(([key, value]) => [key, Buffer.from(value.body, "base64")]));
  }
  deploy(args, env = {}, nodeArgs = []) {
    return this.run(process.execPath, [...nodeArgs, "scripts/deploy-web-static.mjs", "--bucket", "live-bucket", "--distribution", "D123", ...args], env);
  }
}
const PUBLISHED = "Check the published page and its links";
/** What the public bucket holds before a guarded release. */
const SHARE_IMAGE = "earlier share image";
const EARLIER = {
  "index.html": "earlier page",
  "assets/index-Older123.js": "export {}; // earlier",
  [`icons/share-ko-${sha256(SHARE_IMAGE).slice(0, 8)}.png`]: SHARE_IMAGE,
};
const bytes = (files) => Object.fromEntries(Object.entries(files).map(([key, value]) => [key, Buffer.from(value)]));
const refused = (rehearsal, result, message) => {
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, message);
  assert.deepEqual(rehearsal.writes, []);
  assert.deepEqual(rehearsal.objects(), {});
};

const scenarios = {
  "SC-7b-1"(note) {
    const offline = {
      NODE_OPTIONS: "", TEST_WEB_RELEASE_TRANSPORT: "", TEST_WEB_RELEASE_LOG: "", AWS_CLI: "/does-not-exist",
    };
    const plan = (rehearsal, dist) => {
      const block = rehearsal.at("no-network.mjs");
      writeFileSync(block, 'globalThis.fetch = () => { console.error("NETWORK USED"); process.exit(9); };');
      const result = rehearsal.deploy(["--dir", dist], offline, ["--import", block]);
      assert.equal(result.status, 0, result.stderr);
      assert.deepEqual(rehearsal.events, []);
      return JSON.parse(result.stdout);
    };
    const linked = new Rehearsal({ linked: true });
    let dist = options["--dist"] ? resolve(options["--dist"]) : writeFiles(linked.at("dist"), linked.files);
    const waiting = plan(linked, dist);
    assert.deepEqual(waiting.siteLinks, ["/ko/weather/"]);
    assert.equal(waiting.permitsWrite, false);
    assert.match(waiting.waitingFor.join(), /site activation record,the live check/);
    note(`linked plan (${options["--dist"] ? "real build" : "synthetic"}): offline, waiting for its live check, ${waiting.commands.length} proposed commands`);

    // Recovery without the link: a kept release archive, or a synthetic one.
    const recovery = options["--recovery"] ? keptRelease() : new Rehearsal();
    dist = writeFiles(recovery.at("dist"), recovery.files);
    assert.deepEqual(plan(recovery, dist).siteLinks, []);
    const upload = (name, change = () => {}, receipt = "upload.json") => {
      mkdirSync(recovery.at(name));
      const copy = writeFiles(join(recovery.at(name), "dist"), recovery.files);
      change(copy);
      writeFileSync(join(recovery.at(name), "candidate.json"), JSON.stringify(recovery.candidate ?? candidate(recovery.published)));
      return recovery.deploy(
        ["--dir", copy, "--execute", "--approved-artifact", join(recovery.at(name), "candidate.json"), "--provenance-out", join(recovery.at(name), "proof.json"), "--receipt", join(recovery.at(name), receipt)],
        { GH_TOKEN: TOKEN },
      );
    };
    refused(recovery, upload("changed", (copy) => writeFileSync(join(copy, "theme.js"), "x")), /theme\.js differs/);
    const before = recovery.events.length;
    for (const [name, receipt] of [["receipt-is-proof", "proof.json"], ["receipt-is-candidate", "candidate.json"], ["receipt-in-release", "dist/release.json"]]) {
      refused(recovery, upload(name, undefined, receipt), /--receipt/);
      assert.equal(existsSync(join(recovery.at(name), "proof.json")), false, name);
      assert.deepEqual(readFiles(join(recovery.at(name), "dist")), bytes(recovery.files), name);
      JSON.parse(readFileSync(join(recovery.at(name), "candidate.json"), "utf8"));
    }
    assert.equal(recovery.events.length, before, "no request for an unusable receipt");
    note("receipt on the proof, the candidate or a released file: refused before any request, inputs unchanged");
    const result = upload("exact");
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(recovery.objects(), bytes(recovery.files));
    const receipt = JSON.parse(readFileSync(join(recovery.at("exact"), "upload.json"), "utf8"));
    assert.deepEqual(Object.keys(receipt), ["commit", "builtAt", "invalidationId"]);
    assert.match(receipt.invalidationId, /^[A-Z0-9]+$/);
    assert.equal(recovery.events.some((event) => event.startsWith("site")), false);
    for (const call of ["github actions/runs/", "aws cloudfront get-distribution-config", "aws cloudfront get-response-headers-policy"])
      assert.ok(recovery.events.some((event) => event.startsWith(call)), call);
    const uploaded = recovery.writes.length;
    const proof = join(recovery.at("exact"), "proof.json");
    const confirmed = recovery.confirm(proof);
    assert.equal(confirmed.status, 0, confirmed.stderr);
    assert.match(confirmed.stdout, /no linked page/);
    recovery.put({ "index.html": LINKED });
    const stale = recovery.confirm(proof);
    assert.equal(stale.status, 1);
    assert.match(stale.stderr, /index\.html in the release proof/);
    assert.equal(recovery.events.some((event) => event.startsWith("site")), false);
    assert.equal(recovery.writes.length, uploaded, "the published check writes nothing");
    note("after the recovery: public page and version confirmed against the proof; a stale linked page is reported, without a target request");
    note(`link-free recovery (${options["--recovery"] ? basename(options["--recovery"]) : "synthetic"}): ${recovery.writes.length} fake writes after origin, byte, hosting and header checks; no target request; one changed byte wrote nothing`);
  },

  "SC-7b-2"(note) {
    const s = new Rehearsal({ linked: true });
    assert.equal(s.guarded(), null, s.output);
    const { events } = s;
    const probes = events.flatMap((event, index) => (event.startsWith("site") ? [index] : []));
    const backup = events.indexOf("backup webapp-rollbacks/100-1/snapshot.json");
    assert.equal(probes.length, 3);
    assert.ok(probes[0] < events.findIndex((event) => event.startsWith("aws")), "first check before any AWS call");
    assert.ok(probes[0] < backup && backup < probes[1], "backup between the checks");
    assert.equal(events[probes[1] + 1], "write assets/index-AbCd1234.js", "second check directly before the first write");
    assert.deepEqual(s.writes.slice(-3), ["write index.html", "write sw.js", "write invalidation"]);
    assert.deepEqual(events.slice(events.indexOf("write invalidation") + 1), [
      "aws cloudfront wait", "app https://app.todayweather.ai/release.json", "app https://app.todayweather.ai/", events[probes[0]],
    ], "after the invalidation: public version, public page, linked page");
    assert.equal(s.rollout("success").deploymentStatus, "deployed");
    assert.deepEqual(s.objects(), bytes({ ...EARLIER, ...s.files }));
    const read = (name) => JSON.parse(readFileSync(join(s.work, name), "utf8"));
    const proof = read("test-results/provenance.json");
    const approved = read("approved/candidate.json");
    const digest = activationDigest(RECORD);
    assert.equal(proof.siteActivationDigest, digest);
    assert.deepEqual(approved.artifactBinding, { artifactDigest: proof.artifactDigest, sourceCommit: COMMIT, siteActivationDigest: digest });
    assert.deepEqual(proof.files, Object.keys(s.files).sort().map((path) => ({ path, sha256: sha256(s.files[path]) })));
    assert.deepEqual(Object.keys(read("test-results/upload.json")), ["commit", "builtAt", "invalidationId"]);
    note(`guarded release: live check, backup, live check, ${s.writes.length} fake writes, invalidation wait, public version and page, live check, recorded as deployed; candidate, record and proof digests agree`);
  },

  "SC-7b-3"(note) {
    const cases = [
      // [name, workflow step that has to fail, message, setup, actions before a step]
      ["no record", "Verify Release", /needs a site activation/, { record: null }],
      ["invalid record", "Verify Release", /exactly these fields/, { record: { ...RECORD, extra: 1 } }],
      ["future record", "Verify Release", /completedAt/, { record: { ...RECORD, completedAt: "2999-01-01T00:00:00Z" } }],
      ["swapped record", "Revalidate", /differ/, {}, { Revalidate: (s) => (s.record = { ...RECORD, completedAt: "2026-12-29T00:00:00Z" }) }],
      ["swapped candidate", "Revalidate", /differ/, {}, { Revalidate: (s) => edit(s, "approved/candidate.json", (c) => (c.siteActivation = null)) }],
      ["swapped archive", "Revalidate", /SHA256/, {}, { Revalidate: (s) => ((s.published.archive = Buffer.from("x")), s.answer()) }],
      ["expired artifact", "Revalidate", /expiry/, {}, { Revalidate: (s) => ((s.published.artifact.expired = true), s.answer()) }],
      ["manual build", "Verify Release", /master-push/, { change: (s) => (s.published.run.event = "workflow_dispatch") }],
      ["forbidden page", "Check the linked pages", /403/, { site: [403, ""] }],
      ["redirect", "Check the linked pages", /301/, { site: [301, ""] }],
      ["deceptive 200", "Check the linked pages", /heading/, { site: [200, cityPage("점검 중")] }],
      ["200 with a Refresh header", "Check the linked pages", /Refresh header/, { site: [200, cityPage(), { refresh: "0; url=/en/" }] }],
      ["canonical address only in a template", "Check the linked pages", /outside its (?:head|body)/, {
        site: [200, cityPage().replace(/<link [^>]+>/, "").replace("<main>", `<template>${cityPage().match(/<link [^>]+>/)[0]}</template><main>`)],
      }],
      ["page without an answer (the real 10 s limit)", "Check the linked pages", /time limit of 10000 ms/, { site: [0, ""] }],
      ["page down after the backup", "Upload approved", /503/, {}, { Upload: (s) => s.answer([503, ""]) }],
      ["bytes changed after the backup", "Upload approved", /index\.html differs/, {}, { Upload: (s) => writeFileSync(join(s.work, "candidate-dist/index.html"), LINK_FREE) }],
      ["candidate changed after the backup", "Upload approved", /differs from the approved|bind/, {}, { Upload: (s) => edit(s, "approved/candidate.json", (c) => (c.siteActivationDigest = "0".repeat(64))) }],
    ];
    for (const [name, failing, message, { change = () => {}, site, ...setup }, before = {}] of cases) {
      const s = new Rehearsal({ linked: true, ...setup });
      change(s);
      s.answer(site);
      const hooks = Object.fromEntries(
        Object.entries(before).map(([key, action]) => [
          { Revalidate: "Revalidate after approval", Upload: "Upload approved artifact" }[key], () => action(s),
        ]),
      );
      const stopped = s.guarded(hooks);
      assert.ok(stopped?.startsWith(failing), `${name}: stopped at ${stopped}: ${s.output}`);
      assert.match(s.output, message, name);
      assert.deepEqual(s.writes, [], name);
      assert.deepEqual(s.objects(), bytes(EARLIER), name);
      if (!failing.startsWith("Upload")) assert.equal(s.events.some((event) => /^(aws|backup)/.test(event)), false, name);
      note(`${name}: stopped at "${stopped}", no public write`);
    }
    // The release is public in these cases: the check withholds "deployed", nothing more.
    const later = [
      ["page down after the release", /503/, (s) => s.answer([503, ""])],
      ["public page without the link", /index\.html in the release proof/, (s) => s.put({ "index.html": LINK_FREE })],
      ["another public version", /release\.json in the release proof/, (s) => s.put({ "release.json": artifactFiles({ commit: "b2".repeat(20) })["release.json"] })],
    ];
    for (const [name, message, action] of later) {
      const s = new Rehearsal({ linked: true });
      const stopped = s.guarded({ [PUBLISHED]: () => action(s) });
      assert.equal(stopped, PUBLISHED, `${name}: ${s.output}`);
      assert.match(s.output, message, name);
      assert.equal(s.writes.at(-1), "write invalidation", name);
      const { deploymentStatus, operatorReconciliationRequired } = s.rollout("failure");
      assert.deepEqual([deploymentStatus, operatorReconciliationRequired], ["failed", true], name);
      note(`${name}: ${s.writes.length} fake writes had been made; stopped at "${stopped}", recorded as failed`);
    }
    restore(note);
    note(operatorRehearsal());
  },
};

function edit(s, name, change) {
  const file = join(s.work, name);
  const value = JSON.parse(readFileSync(file, "utf8"));
  change(value);
  writeFileSync(file, JSON.stringify(value));
}

/** A kept master artifact with its recorded metadata, under a matching header. */
function keptRelease() {
  const archive = readFileSync(options["--recovery"]);
  const [record] = [JSON.parse(readFileSync(options["--record"], "utf8"))].flat();
  assert.equal("sha256:" + sha256(archive), record.digest, "archive and recorded digest");
  const directory = mkdtempSync(join(tmpdir(), "tw-link-guard-smoke-"));
  roots.push(directory);
  const unpacked = spawnSync("unzip", ["-q", options["--recovery"], "-d", directory]);
  assert.equal(unpacked.status, 0);
  const files = readFiles(directory);
  const { head_sha: commit, id: runId } = record.workflow_run;
  assert.equal(JSON.parse(files["release.json"]).commit, commit);
  const published = release(files, { archive, commit });
  Object.assign(published.manifest, { buildRunId: runId, artifactId: record.id });
  published.run.id = runId;
  published.artifact = record;
  const document = readDocument(files["index.html"].toString("utf8"));
  const csp = document.kind === "none" ? undefined : templateCsp("bridge", [document.bootstrapHash]);
  if (csp) assert.equal(compatibilityProblem(document, readHeader(csp)), null);
  const { rollbackReference: _none, ...manifest } = published.manifest;
  const rehearsal = new Rehearsal({ files, published, csp });
  const { tag: _tag, releaseId: _id, ...manual } = candidate({ manifest });
  return Object.assign(rehearsal, { candidate: manual });
}

/** A verified release, then a newer one that fails after its backup; that backup is checked. */
function restore(note) {
  const s = new Rehearsal({ linked: true });
  assert.equal(s.guarded(), null, s.output);
  const commit = "b2".repeat(20);
  const files = { ...artifactFiles({ index: LINKED, commit }), "theme.js": "/* newer theme */" };
  const newer = () => {
    const rehearsal = new Rehearsal({ linked: true, files, published: release(files, { commit }) });
    copyFileSync(s.at("state.json"), rehearsal.at("state.json"));
    return rehearsal;
  };
  const next = newer();
  const stopped = next.guarded({ "Upload approved artifact": () => next.answer([503, ""]) }, { WEB_SNAPSHOT_ID: "200-1" });
  assert.equal(stopped, "Upload approved artifact", next.output);
  assert.deepEqual(next.writes, []);
  assert.deepEqual(next.objects(), s.objects());
  const prefix = "webapp-rollbacks/200-1/";
  // The runbook's command, under a common umask.
  assert.equal(s.run("sh", ["-c", `umask 022; cd "${s.root}"; mkdir -m 700 restore restore/objects`]).status, 0);
  for (const name of ["restore", "restore/objects"]) assert.equal(statSync(s.at(name)).mode & 0o777, 0o700, name);
  for (const [key, content] of Object.entries(next.objects("backup-bucket")))
    if (key.startsWith(prefix)) writeFileSync(s.at("restore/" + key.slice(prefix.length)), content);
  // The run log of the completed backup step is the source of this pin.
  const recorded = next.outputs["Private rollback snapshot"].match(/snapshot\.json SHA-256 ([a-f0-9]{64})/)[1];
  assert.equal(recorded, sha256(readFileSync(s.at("restore/snapshot.json"))));
  const pins = {
    WEB_APPROVED_SNAPSHOT_SHA256: recorded,
    WEB_APPROVED_PROOF_SHA256: sha256(readFileSync(join(s.work, "test-results/provenance.json"))),
    GH_TOKEN: TOKEN,
  };
  writeFileSync(s.at("activation.json"), JSON.stringify(RECORD));
  const proof = join(s.work, "test-results/provenance.json");
  const copy = ["--snapshot", s.at("restore/snapshot.json"), "--objects", s.at("restore/objects")];
  const args = [...copy, "--release-proof", proof];
  const check = (more = ["--site-activation", s.at("activation.json")], env = {}) =>
    s.run(process.execPath, ["scripts/web-restore-guard.mjs", ...args, ...more], { ...pins, ...env });
  const before = s.writes.length;
  const good = check();
  assert.equal(good.status, 0, good.stderr);
  const plan = JSON.parse(good.stdout);
  assert.deepEqual(Object.fromEntries(plan.restore.map((item) => [item.key, readFileSync(join(s.at("restore/objects"), item.object))])), bytes(s.files));
  assert.deepEqual(plan.notRestored, Object.keys(EARLIER).filter((key) => key !== "index.html").sort());
  note("release refused after its backup: the digest from the backup step and the earlier version's proof open that backup; an older script and share image stay behind");
  const refusedProof = join(next.work, "test-results/provenance.json");

  // The newer version is released after all; then the planned files are copied back by hand.
  const live = newer();
  assert.equal(live.guarded({}, { WEB_SNAPSHOT_ID: "300-1" }), null, live.output);
  const confirm = (file, message) => {
    const result = live.confirm(file);
    if (message) assert.match(result.stderr, message);
    assert.equal(result.status, message ? 1 : 0, result.stderr);
  };
  const newerProof = join(live.work, "test-results/provenance.json");
  confirm(proof, /release\.json in the release proof/);
  live.put(Object.fromEntries(plan.restore.map((item) => [item.key, readFileSync(join(s.at("restore/objects"), item.object))])));
  confirm(proof);
  confirm(newerProof, /release\.json in the release proof/);
  live.answer([503, ""]);
  confirm(proof, /503/);
  note("restored version: confirmed only with its own proof and a working page; before the copy, and with the replaced version's proof, it is refused");

  const object = join(s.at("restore/objects"), plan.restore.find((item) => item.key === "index.html").object);
  const original = readFileSync(object);
  const refusals = {
    "the refused release's proof": [
      () => check(["--site-activation", s.at("activation.json"), "--release-proof", refusedProof], { WEB_APPROVED_PROOF_SHA256: sha256(readFileSync(refusedProof)) }),
      /release\.json/,
    ],
    "no release proof": [
      () => s.run(process.execPath, ["scripts/web-restore-guard.mjs", ...copy, "--site-activation", s.at("activation.json")], pins),
      /a backup without a release proof cannot be restored/,
    ],
    "a shared objects directory in a private one": [
      () => {
        chmodSync(s.at("restore/objects"), 0o755);
        const result = check();
        chmodSync(s.at("restore/objects"), 0o700);
        return result;
      },
      /chmod 700/,
    ],
    "no activation": [() => check([]), /--site-activation/],
    "unapproved snapshot": [() => check(undefined, { WEB_APPROVED_SNAPSHOT_SHA256: "0".repeat(64) }), /WEB_APPROVED_SNAPSHOT_SHA256/],
    "no approved proof": [() => check(undefined, { WEB_APPROVED_PROOF_SHA256: "" }), /WEB_APPROVED_PROOF_SHA256/],
    "mutated HTML": [() => (writeFileSync(object, LINK_FREE), check()), /differs from the approved snapshot/],
    "target down": [() => (writeFileSync(object, original), s.answer([403, ""]), check()), /403/],
  };
  for (const [name, [action, message]] of Object.entries(refusals)) {
    const result = action();
    assert.equal(result.status, 1, name);
    assert.match(result.stderr, message, name);
    assert.equal(result.stdout, "", name);
    note(`restore with ${name}: refused`);
  }
  assert.equal(s.writes.length, before, "the restore guard writes nothing");
  assert.ok(existsSync(s.at("restore/objects")));
}

/**
 * The runbook's comparison with a synthetic private log. The tools cannot see
 * that log: they accept a withdrawn record, and the approver has to refuse it.
 */
function operatorRehearsal() {
  const newer = { ...RECORD, runId: RECORD.runId.replace(/^./, "4"), completedAt: "2026-12-31T00:00:00Z" };
  const decide = (log, record) => {
    const last = log.at(-1);
    if (last.type === "withdrawal") return "refuse: withdrawn";
    return last.digest === activationDigest(record) ? "approve" : "refuse: superseded";
  };
  const entry = (record) => ({ type: "activation", digest: activationDigest(record) });
  assert.equal(decide([entry(RECORD)], RECORD), "approve"); // its age does not matter
  assert.equal(decide([entry(RECORD), entry(newer)], RECORD), "refuse: superseded");
  assert.equal(decide([entry(RECORD), { type: "withdrawal" }], RECORD), "refuse: withdrawn");
  const tool = new Rehearsal({ linked: true });
  assert.equal(tool.guarded(), null, tool.output);
  return "operator step rehearsed on a synthetic log: superseded and withdrawn records are refused by the approver only, an old current record is approved";
}

const wanted = options["--scenario"] ? [options["--scenario"]] : Object.keys(scenarios);
for (const id of wanted) {
  assert.ok(scenarios[id], `unknown scenario ${id}`);
  scenarios[id]((text) => console.log(`SMOKE ${id}: ${text}`));
  console.log(`PASS ${id}`);
}
