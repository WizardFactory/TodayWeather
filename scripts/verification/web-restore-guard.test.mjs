/** The read-only check before a private snapshot is copied back (SC-7b, #3459). */
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { checkRestore } from "../web-restore-guard.mjs";
import { serializeProof, verifyRelease, withPrivateDirectory } from "../web-provenance.mjs";
import { CITY, COMMIT, LINKED, RECORD, TOKEN, artifactFiles, backup, candidate, cityPage, release, sha256, transport, writeFiles } from "./fixtures/web-release.mjs";

const temporary = [];
afterEach(() => temporary.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })));
const OLD_ASSET = "assets/index-Zz_9-abc.js";

/**
 * A backup of one release and one older hashed asset, with the proof of that
 * release. `change` edits the backup before its digest is approved, `tamper`
 * the files afterwards.
 */
async function setup({ linked = false, change = () => {}, tamper = () => {}, proofChange = (p) => p } = {}) {
  const root = mkdtempSync(join(tmpdir(), "tw-restore-test-"));
  temporary.push(root);
  const files = artifactFiles(linked ? { index: LINKED } : {});
  const published = release(files);
  const file = (name) => join(root, name);
  writeFiles(file("dist"), files);
  writeFileSync(file("candidate.json"), JSON.stringify(candidate(published, linked ? RECORD : null)));
  writeFileSync(file("activation.json"), JSON.stringify(RECORD));
  const { proof } = await withPrivateDirectory((work) =>
    verifyRelease(
      {
        dir: file("dist"),
        approvedArtifact: file("candidate.json"),
        siteActivation: linked ? file("activation.json") : undefined,
        token: TOKEN,
        fetcher: transport(published),
      },
      work,
    ),
  );
  writeFileSync(file("proof.json"), serializeProof(proofChange(structuredClone(proof))));
  published.artifact.expired = true; // the usual case for a rollback
  const live = { ...files, [OLD_ASSET]: "export {}; // older" };
  const saved = backup(live);
  change(saved, live);
  writeFileSync(file("snapshot.json"), JSON.stringify(saved.snapshot, null, 2));
  writeFiles(file("objects"), saved.objects);
  chmodSync(file("objects"), 0o700);
  const log = [];
  const options = {
    snapshot: file("snapshot.json"),
    objects: file("objects"),
    releaseProof: file("proof.json"),
    siteActivation: linked ? file("activation.json") : undefined,
    approvedSnapshotDigest: sha256(readFileSync(file("snapshot.json"))),
    approvedProofDigest: sha256(readFileSync(file("proof.json"))),
    token: TOKEN,
    fetcher: transport(published, { log }),
  };
  tamper({ file, options, saved });
  return { file, files, live, options, published, log, saved };
}

test("plans exactly the approved release and leaves older hashed assets alone", async () => {
  for (const linked of [false, true]) {
    const s = await setup({ linked });
    const plan = await checkRestore(s.options);
    assert.equal(plan.permitsWrite, false);
    assert.equal(plan.sourceCommit, COMMIT);
    assert.deepEqual(plan.linkedPages, linked ? ["/ko/weather/"] : []);
    assert.deepEqual(plan.restore.map((item) => item.key).sort(), Object.keys(s.files).sort());
    assert.deepEqual(plan.restore.slice(-2).map((item) => item.key), ["index.html", "sw.js"]);
    assert.deepEqual(plan.notRestored, [OLD_ASSET]);
    for (const item of plan.restore) {
      const bytes = readFileSync(join(s.options.objects, item.object));
      assert.deepEqual(bytes, Buffer.from(s.files[item.key]));
      assert.equal(item.sha256, sha256(bytes));
      // The value S3 compares with the bytes it receives.
      assert.equal(item.checksumSha256, Buffer.from(item.sha256, "hex").toString("base64"));
      assert.equal(item.contentType, s.saved.snapshot.metadata[item.key].ContentType);
    }
    assert.equal(s.log.filter((line) => line === "site " + CITY).length, linked ? 1 : 0);
  }
});

test("needs both approved digests before it reads anything", async () => {
  for (const name of ["approvedSnapshotDigest", "approvedProofDigest"])
    for (const value of [undefined, "", "0".repeat(64)]) {
      const s = await setup();
      await assert.rejects(checkRestore({ ...s.options, [name]: value }), name === "approvedProofDigest" ? /WEB_APPROVED_PROOF_SHA256/ : /WEB_APPROVED_SNAPSHOT_SHA256/);
      assert.deepEqual(s.log, []);
    }
  const s = await setup();
  await assert.rejects(checkRestore({ ...s.options, releaseProof: undefined }), /--release-proof/);
  await assert.rejects(checkRestore({ ...s.options, releaseProof: s.file("missing.json") }), /not a readable/);
});

test("refuses bytes that are not the recorded ones", async () => {
  const index = (s) => String(Object.keys(s.saved.snapshot.checksums).indexOf("index.html"));
  const cases = {
    "changed HTML": (s) => writeFileSync(join(s.file("objects"), index(s)), LINKED),
    "a missing object": (s) => rmSync(join(s.file("objects"), "0")),
    "an unlisted object": (s) => writeFileSync(join(s.file("objects"), "99"), "x"),
    "an unlisted directory": (s) => (mkdirSync(join(s.file("objects"), "more")), writeFileSync(join(s.file("objects"), "more/1"), "x")),
    "a renamed object": (s) => renameSync(join(s.file("objects"), "0"), join(s.file("objects"), "00")),
    "a linked object": (s) => {
      renameSync(join(s.file("objects"), "0"), s.file("elsewhere"));
      symlinkSync(s.file("elsewhere"), join(s.file("objects"), "0"));
    },
    "a changed older asset": (s) => writeFileSync(join(s.file("objects"), String(Object.keys(s.saved.snapshot.checksums).indexOf(OLD_ASSET))), "x"),
    "a changed manifest": (s) => writeFileSync(s.file("snapshot.json"), readFileSync(s.file("snapshot.json"), "utf8").replace("123-1", "124-1")),
    "a directory others can read": (s) => chmodSync(s.file("objects"), 0o755),
  };
  for (const [name, tamper] of Object.entries(cases))
    await assert.rejects(checkRestore((await setup({ tamper })).options), undefined, name);
});

test("refuses an incomplete or inconsistent manifest even when its digest is approved", async () => {
  const cases = {
    "no completion fields": ({ snapshot }) => delete snapshot.distributionBefore,
    "an unknown field": ({ snapshot }) => (snapshot.note = "x"),
    "another version": ({ snapshot }) => (snapshot.schemaVersion = 2),
    "a bad identity": ({ snapshot }) => (snapshot.snapshotId = "../123"),
    "a bad time": ({ snapshot }) => (snapshot.createdAt = "2026-02-30T00:00:00.000Z"),
    "a future time": ({ snapshot }) => (snapshot.createdAt = "2999-01-01T00:00:00.000Z"),
    "an empty inventory": ({ snapshot }) => (snapshot.inventory.Contents = []),
    "a repeated key": ({ snapshot }) => snapshot.inventory.Contents.push(snapshot.inventory.Contents[0]),
    "a missing checksum": ({ snapshot }) => delete snapshot.checksums["theme.js"],
    "missing headers": ({ snapshot }) => delete snapshot.metadata["theme.js"],
    "a checksum without a key": ({ snapshot }) => (snapshot.checksums["x.js"] = snapshot.checksums["theme.js"]),
    "two keys for one object": ({ snapshot }) => (snapshot.checksums["theme.js"].object = snapshot.checksums["sw.js"].object),
    "a path outside": ({ snapshot }) => (snapshot.checksums["theme.js"].object = "objects/../snapshot.json"),
    "a wrong checksum": ({ snapshot }) => (snapshot.checksums["theme.js"].sha256 = "0".repeat(64)),
    "a wrong size": ({ snapshot }) => (snapshot.checksums["theme.js"].size += 1),
    "another content type": ({ snapshot }) => (snapshot.metadata["index.html"].ContentType = "text/plain"),
    "another cache rule": ({ snapshot }) => (snapshot.metadata["sw.js"].CacheControl = "public,max-age=31536000,immutable"),
    "a redirect header": ({ snapshot }) => (snapshot.metadata["index.html"].WebsiteRedirectLocation = "/ko/weather/"),
    "a content encoding": ({ snapshot }) => (snapshot.metadata["index.html"].ContentEncoding = "gzip"),
  };
  for (const [name, change] of Object.entries(cases))
    await assert.rejects(checkRestore((await setup({ change })).options), undefined, name);
});

test("refuses a backup that is not the proven release", async () => {
  const rebuilt = (edit) => (saved, live) => {
    edit(live);
    Object.assign(saved, backup(live));
  };
  const cases = {
    "a file that differs from the proof": rebuilt((live) => (live["theme.js"] = "x")),
    "a release file that is missing": rebuilt((live) => delete live["theme.js"]),
    "an unproven shell file": rebuilt((live) => (live["icon.svg"] = "x")),
    "an unproven page": rebuilt((live) => (live["old.html"] = LINKED)),
    "an unproven asset without a hash": rebuilt((live) => (live["assets/readme.js"] = "x")),
    "an unproven nested asset": rebuilt((live) => (live["assets/old/index-Zz_9-abc.js"] = "x")),
  };
  for (const [name, change] of Object.entries(cases))
    await assert.rejects(checkRestore((await setup({ change })).options), /proof|proven/, name);
  await assert.rejects(checkRestore((await setup({ proofChange: (p) => ({ ...p, sourceCommit: "e".repeat(40) }) })).options), /commit/);
  const manual = await setup();
  manual.published.run.event = "workflow_dispatch";
  await assert.rejects(checkRestore(manual.options), /master-push/);
  const unknown = await setup();
  await assert.rejects(checkRestore({ ...unknown.options, fetcher: async () => new Response("", { status: 404 }) }), /404/);
});

test("leaves an older share image behind only when its name proves its bytes", async () => {
  const image = "an older share image";
  const named = (hash) => `icons/share-ko-${hash.slice(0, 8)}.png`;
  const older = named(sha256(image));
  const add = (key, content = image) => (saved, live) => {
    live[key] = content;
    Object.assign(saved, backup(live));
  };
  const s = await setup({ change: add(older) });
  const plan = await checkRestore(s.options);
  assert.deepEqual(plan.notRestored, [OLD_ASSET, older]);
  assert.deepEqual(plan.restore.map((item) => item.key).sort(), Object.keys(s.files).sort());
  for (const [name, change] of Object.entries({
    "other bytes under that name": add(older, "other"),
    "a name of other bytes": add(named("0".repeat(64))),
    "another icon": add(older.replace("share-ko", "logo-ko")),
    "no hash": add("icons/share-ko.png"),
    "another directory": add(older.replace("icons/", "icons/old/")),
    "another type": add(older.replace(".png", ".js")),
  }))
    await assert.rejects(checkRestore((await setup({ change })).options), /does not cover/, name);
  // Bytes changed after the backup still stop, although they are not restored.
  const tampered = await setup({
    change: add(older),
    tamper: ({ options, saved }) => writeFileSync(join(options.objects, saved.snapshot.checksums[older].object.split("/")[1]), "x"),
  });
  await assert.rejects(checkRestore(tampered.options), /approved snapshot/);
});

test("a linked backup needs the current activation and a working page", async () => {
  const s = await setup({ linked: true });
  await assert.rejects(checkRestore({ ...s.options, siteActivation: undefined }), /--site-activation/);
  await assert.rejects(
    checkRestore({ ...s.options, fetcher: transport(s.published, { site: () => new Response("", { status: 403 }) }) }),
    /403/,
  );
  await assert.rejects(
    checkRestore({ ...s.options, fetcher: transport(s.published, { site: () => cityPage("점검 중") }) }),
    /heading/,
  );
  const free = await setup();
  await assert.rejects(checkRestore({ ...free.options, siteActivation: free.file("activation.json") }), /no link/);
});

test("the command prints the plan, takes digests from the session only and calls no AWS", async () => {
  const s = await setup();
  const script = fileURLToPath(new URL("../web-restore-guard.mjs", import.meta.url));
  writeFileSync(s.file("transport.json"), JSON.stringify({ ...s.published, archive: "", site: [200, cityPage()] }));
  const run = (args, env = {}) =>
    spawnSync(
      process.execPath,
      ["--import", fileURLToPath(new URL("./fixtures/web-release-fetch.mjs", import.meta.url)), script, ...args],
      {
        encoding: "utf8",
        env: {
          PATH: s.file("no-commands"),
          GH_TOKEN: TOKEN,
          TEST_WEB_RELEASE_TRANSPORT: s.file("transport.json"),
          TEST_WEB_RELEASE_LOG: s.file("requests.log"),
          WEB_APPROVED_SNAPSHOT_SHA256: s.options.approvedSnapshotDigest,
          WEB_APPROVED_PROOF_SHA256: s.options.approvedProofDigest,
          ...env,
        },
      },
    );
  const args = ["--snapshot", s.options.snapshot, "--objects", s.options.objects, "--release-proof", s.options.releaseProof];
  const passed = run(args);
  assert.equal(passed.status, 0, passed.stderr);
  assert.equal(JSON.parse(passed.stdout).restore.length, Object.keys(s.files).length);
  const refused = run(args, { WEB_APPROVED_SNAPSHOT_SHA256: "" });
  assert.equal(refused.status, 1);
  assert.equal(refused.stdout, "");
  assert.match(refused.stderr, /WEB_APPROVED_SNAPSHOT_SHA256/);
  for (const extra of [["--execute"], ["--approved-digest", "x"]]) {
    const unknown = run([...args, ...extra]);
    assert.equal(unknown.status, 1);
    assert.match(unknown.stderr, /Unknown option/);
  }
  assert.match(run(args.slice(0, 4)).stderr, /--release-proof/);
  assert.equal(existsSync(s.options.objects), true);
  assert.doesNotMatch(readFileSync(script, "utf8"), /child_process|"aws"/);
});
