/** Origin, exact bytes and proof of a WebApp release (SC-7b, #3459). Offline. */
import assert from "node:assert/strict";
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, test } from "node:test";
import { activationDigest } from "../site-activation.mjs";
import {
  createCandidate,
  parseCandidate,
  parseProof,
  recheckRelease,
  serializeProof,
  stageFiles,
  verifyRelease,
  withPrivateDirectory,
  writeProof,
} from "../web-provenance.mjs";
import { main as guard } from "../web-release-guard.mjs";
import { APP, CITY, COMMIT, LINKED, LINK_FREE, RECORD, TAG, TOKEN, artifactFiles, candidate, cityPage, publicApp, readFiles, release, sha256, transport, writeFiles, zip } from "./fixtures/web-release.mjs";

const temporary = [];
const directory = () => {
  const dir = mkdtempSync(join(tmpdir(), "tw-provenance-test-"));
  temporary.push(dir);
  return dir;
};
afterEach(() => temporary.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })));

/** A proposed directory with its approval; `change` edits the setup. */
function setup({ linked = false, record = linked ? RECORD : null, change = () => {} } = {}) {
  const root = directory();
  const files = artifactFiles(linked ? { index: LINKED } : {});
  const published = release(files);
  const state = { root, files, published, approved: candidate(published, record), record, log: [] };
  change(state);
  const dir = writeFiles(join(root, "dist"), state.files);
  writeFileSync(join(root, "candidate.json"), JSON.stringify(state.approved));
  if (state.record) writeFileSync(join(root, "activation.json"), JSON.stringify(state.record));
  return {
    ...state,
    dir,
    options: {
      dir,
      approvedArtifact: join(root, "candidate.json"),
      siteActivation: state.record ? join(root, "activation.json") : undefined,
      token: TOKEN,
      fetcher: transport(state.published, { log: state.log }),
    },
  };
}
const verify = (options, use = (verified) => verified) =>
  withPrivateDirectory(async (work) => use(await verifyRelease(options, work), work));

test("accepts exactly the approved master artifact and proves its bytes", async () => {
  for (const linked of [false, true]) {
    const s = setup({ linked });
    await verify(s.options, (verified) => {
      assert.deepEqual(readFiles(verified.dist), Object.fromEntries(Object.entries(s.files).map(([k, v]) => [k, Buffer.from(v)])));
      assert.deepEqual(verified.links, linked ? ["/ko/weather/"] : []);
      assert.deepEqual(verified.proof, {
        version: 1,
        sourceCommit: COMMIT,
        buildRunId: s.published.run.id,
        artifactId: s.published.artifact.id,
        artifactDigest: "sha256:" + sha256(s.published.archive),
        siteActivationDigest: linked ? activationDigest(RECORD) : null,
        files: Object.keys(s.files).sort().map((path) => ({ path, sha256: sha256(s.files[path]) })),
      });
    });
    assert.ok(s.log.some((line) => line.endsWith("/zip")));
  }
});

test("staging is private, independent of the source and removed in every case", async () => {
  const s = setup();
  let work;
  await verify(s.options, async (verified, dir) => {
    work = dir;
    assert.equal(statSync(work).mode & 0o777, 0o700);
    assert.equal(statSync(join(verified.dist, "index.html")).mode & 0o077, 0);
    writeFileSync(join(s.dir, "index.html"), "changed later");
    assert.equal(readFileSync(join(verified.dist, "index.html"), "utf8"), s.files["index.html"]);
    await recheckRelease(verified, s.options);
    writeFileSync(join(verified.dist, "index.html"), "changed");
    await assert.rejects(recheckRelease(verified, s.options), /index\.html/);
  });
  assert.equal(existsSync(work), false);
  await assert.rejects(verify({ ...s.options, dir: join(s.root, "none") }, () => {}));
  await assert.rejects(
    withPrivateDirectory(async (dir) => {
      work = dir;
      throw Error("stopped");
    }),
    /stopped/,
  );
  assert.equal(existsSync(work), false);
});

test("refuses every origin other than the successful master push", async () => {
  const cases = {
    "a manual run": ({ published }) => (published.run.event = "workflow_dispatch"),
    "a pull request": ({ published }) => (published.run.event = "pull_request"),
    "the integration branch": ({ published }) => {
      published.run.head_branch = "integration/3277-web-ads";
      published.artifact.workflow_run.head_branch = "integration/3277-web-ads";
    },
    "a fork": ({ published }) => (published.run.head_repository.full_name = "fork/TodayWeather"),
    "a failed run": ({ published }) => (published.run.conclusion = "failure"),
    "an unfinished run": ({ published }) => (published.run.status = "in_progress"),
    "another workflow": ({ published }) => (published.run.path = ".github/workflows/design-system.yml"),
    "another commit": ({ published }) => (published.run.head_sha = "b".repeat(40)),
    "another artifact name": ({ published }) => (published.artifact.name = "web-browser-evidence"),
    "the artifact of another run": ({ published }) => (published.artifact.workflow_run.id = 1),
    "another digest": ({ published }) => (published.artifact.digest = "sha256:" + "0".repeat(64)),
    "an expired artifact": ({ published }) => (published.artifact.expired = true),
    "an unknown run": ({ published }) => (published.run = undefined),
    "a changed archive": ({ published }) => (published.archive = zip([["index.html", "x"]])),
  };
  for (const [name, change] of Object.entries(cases))
    await assert.rejects(verify(setup({ change }).options), undefined, name);
  await assert.rejects(verify({ ...setup().options, token: "" }), /token/);
});

test("refuses release.json of another commit, also when the archive carries it", async () => {
  const files = artifactFiles({ commit: "d".repeat(40) });
  const s = setup({
    change: (state) => {
      state.files = files;
      state.published = release(files);
      state.approved = candidate(state.published);
    },
  });
  await assert.rejects(verify(s.options), /release\.json commit/);
});

test("refuses a proposed directory that differs from the archive", async () => {
  const cases = {
    "a changed file": [(s) => writeFileSync(join(s.dir, "theme.js"), "x"), /theme\.js/],
    "a missing file": [(s) => rmSync(join(s.dir, "theme.js")), /theme\.js/],
    "an extra file": [(s) => writeFileSync(join(s.dir, "assets/extra.js"), "x"), /extra\.js/],
    "a symbolic link": [
      (s) => {
        rmSync(join(s.dir, "theme.js"));
        writeFileSync(join(s.root, "theme.js"), s.files["theme.js"]);
        symlinkSync(join(s.root, "theme.js"), join(s.dir, "theme.js"));
      },
      /regular file/,
    ],
    "a linked directory": [
      (s) => {
        mkdirSync(join(s.root, "more"));
        symlinkSync(join(s.root, "more"), join(s.dir, "more"));
      },
      /regular file/,
    ],
  };
  for (const [name, [change, message]] of Object.entries(cases)) {
    const s = setup();
    change(s);
    await assert.rejects(verify(s.options), message, name);
  }
});

test("a hard link to an equal file is copied, never shared", async () => {
  const s = setup();
  rmSync(join(s.dir, "theme.js"));
  writeFileSync(join(s.root, "theme.js"), s.files["theme.js"]);
  linkSync(join(s.root, "theme.js"), join(s.dir, "theme.js"));
  await verify(s.options, (verified) => {
    writeFileSync(join(s.root, "theme.js"), "changed");
    assert.equal(readFileSync(join(verified.dist, "theme.js"), "utf8"), s.files["theme.js"]);
  });
});

test("refuses unsafe archive entries even with a matching digest", async () => {
  const files = artifactFiles();
  const entries = Object.entries(files);
  for (const [name, extra] of Object.entries({
    "a parent path": ["../escape.js", "x"],
    "an absolute path": ["/escape.js", "x"],
    "a backslash": ["assets\\x.js", "x"],
    "a dot segment": ["assets/./x.js", "x"],
    "an empty segment": ["assets//x.js", "x"],
    "a repeated entry": ["theme.js", files["theme.js"]],
    "a repeated directory": ["assets/", "", 0o040755],
    "a name differing in case": ["Theme.js", "x"],
    "a directory differing in case": ["Assets/y.js", "x"],
    "a file in place of a directory": ["assets", "x"],
    "a symbolic link": ["link.js", "theme.js", 0o120777],
    "a device": ["device", "", 0o020666],
    "a control character": ["assets/a\u0001.js", "x"],
  })) {
    const s = setup({
      change: (state) => {
        const more = extra[0] === "assets/" ? [extra, extra] : [extra];
        state.published = release(files, { archive: zip([...entries, ...more]) });
        state.approved = candidate(state.published);
      },
    });
    await assert.rejects(verify(s.options), /unsafe\/invalid archive/, name);
  }
});

test("accepts one directory entry before or after its files", async () => {
  const files = artifactFiles();
  const directory = ["assets/", "", 0o040755];
  for (const entries of [[directory, ...Object.entries(files)], [...Object.entries(files), directory]]) {
    const s = setup({
      change: (state) => {
        state.published = release(files, { archive: zip(entries) });
        state.approved = candidate(state.published);
      },
    });
    await verify(s.options);
  }
});

test("a linked artifact needs the approved activation, a link-free one refuses any", async () => {
  const linked = setup({ linked: true });
  await assert.rejects(verify({ ...linked.options, siteActivation: undefined }), /--site-activation/);
  writeFileSync(join(linked.root, "other.json"), JSON.stringify({ ...RECORD, completedAt: "2026-12-30T04:00:00Z" }));
  await assert.rejects(verify({ ...linked.options, siteActivation: join(linked.root, "other.json") }), /differs from the approved/);
  writeFileSync(join(linked.root, "other.json"), JSON.stringify({ ...RECORD, completedAt: "2999-01-01T00:00:00Z" }));
  await assert.rejects(verify({ ...linked.options, siteActivation: join(linked.root, "other.json") }), /completedAt/);
  const free = setup();
  writeFileSync(join(free.root, "activation.json"), JSON.stringify(RECORD));
  await assert.rejects(verify({ ...free.options, siteActivation: join(free.root, "activation.json") }), /no link/);
});

test("rechecks the live target of a linked artifact", async () => {
  const s = setup({ linked: true });
  await verify(s.options, async (verified) => {
    await recheckRelease(verified, s.options);
    const fetcher = transport(s.published, { site: () => new Response("", { status: 403 }) });
    await assert.rejects(recheckRelease(verified, { fetcher }), /403/);
  });
  const free = setup();
  await verify(free.options, async (verified) => {
    await recheckRelease(verified, { fetcher: () => assert.fail("a link-free release has no target") });
  });
});

/** A proof file of a published release and the command that compares the public site with it. */
async function published({ linked = true, change = () => {} } = {}) {
  const s = setup({ linked });
  const proof = await verify(s.options, (verified) => verified.proof);
  change(proof);
  const file = join(s.root, "provenance.json");
  writeFileSync(file, serializeProof(proof));
  return {
    ...s,
    proof,
    async check({ files = s.files, ...answers } = {}) {
      const log = [];
      const printed = [];
      const { log: print } = console;
      console.log = (line) => printed.push(line);
      try {
        await guard(["published", file], { fetcher: transport(s.published, { app: publicApp(files), log, ...answers }) });
        return { log, printed: printed.join("\n") };
      } catch (error) {
        return { log, printed: printed.join("\n"), error: error.message };
      } finally {
        console.log = print;
      }
    },
  };
}

test("after a release the public version, page and linked page are read once more", async () => {
  for (const linked of [true, false]) {
    const s = await published({ linked });
    const { log, printed, error } = await s.check();
    assert.equal(error, undefined);
    assert.deepEqual(log, [`app ${APP}release.json`, `app ${APP}`, ...(linked ? [`site ${CITY}`] : [])]);
    assert.ok(printed.includes(COMMIT) && printed.includes(sha256(serializeProof(s.proof))), printed);
    assert.match(printed, linked ? /ready: \/ko\/weather\// : /no linked page/);
  }
});

test("a public site that is not the proven release is not confirmed and no target is asked", async () => {
  const linked = await published();
  const free = await published({ linked: false });
  const other = JSON.stringify({ ...JSON.parse(linked.files["release.json"]), commit: "b2".repeat(20) });
  const html = (body, headers = {}, status = 200) => (path) =>
    path ? publicApp(linked.files)(path) : new Response(body, { status, headers: { "content-type": "text/html; charset=utf-8", ...headers } });
  const cases = {
    "another version with the same page": [linked, { files: { ...linked.files, "release.json": other } }, /release\.json/],
    "a page without the link": [linked, { files: { ...linked.files, "index.html": LINK_FREE } }, /index\.html/],
    "a stale page with the link": [free, { files: { ...free.files, "index.html": LINKED } }, /index\.html/],
    "one added byte order mark": [linked, { app: html("\ufeff" + LINKED) }, /index\.html/],
    "a changed line end": [linked, { app: html(LINKED + "\n") }, /index\.html/],
    "a page that is not public": [linked, { app: html("", {}, 403) }, /403/],
    "a redirect": [linked, { app: html(null, { location: "/" }, 302) }, /302/],
    "a Refresh header": [linked, { app: html(LINKED, { refresh: "0; url=/" }) }, /Refresh/],
    "another type": [linked, { app: html(LINKED, { "content-type": "text/plain" }) }, /HTML/],
    "no release.json": [linked, { files: { "index.html": LINKED } }, /403/],
    "an app that cannot be reached": [linked, { app: () => { throw Error("no route"); } }, /no route/],
  };
  for (const [name, [s, answers, message]] of Object.entries(cases)) {
    const result = await s.check(answers);
    assert.match(result.error ?? "", message, name);
    assert.equal(result.printed, "", name);
    assert.equal(result.log.some((line) => line.startsWith("site")), false, name);
  }
});

test("a linked page that fails after the release is reported", async () => {
  const s = await published();
  for (const [site, message] of [
    [() => new Response("", { status: 503 }), /ko\/weather\/.*503/],
    [() => cityPage("점검 중"), /heading/],
  ]) {
    const result = await s.check({ site });
    assert.match(result.error ?? "", message);
    assert.equal(result.printed, "");
  }
});

test("the published check needs a proof whose links and activation belong together", async () => {
  for (const [linked, digest] of [[true, null], [false, activationDigest(RECORD)]]) {
    const s = await published({ linked, change: (proof) => (proof.siteActivationDigest = digest) });
    const result = await s.check();
    assert.match(result.error ?? "", /do not belong together/);
    assert.equal(result.log.some((line) => line.startsWith("site")), false);
  }
  const s = await published();
  writeFileSync(join(s.root, "provenance.json"), JSON.stringify(s.proof));
  const result = await s.check();
  assert.match(result.error ?? "", /release proof has an invalid/);
  assert.deepEqual(result.log, []);
});

test("reads the candidate strictly", () => {
  const { published } = setup();
  const valid = candidate(published, RECORD);
  const parse = (value) => parseCandidate(JSON.stringify(value));
  assert.deepEqual(parse(valid), valid);
  const { siteActivationDigest: _a, artifactBinding: _b, siteActivation: _c, tag, releaseId, ...manifest } = valid;
  assert.deepEqual(createCandidate({ manifest, tag, releaseId, activation: RECORD }), valid);
  // The manual path may have no Release: only these fields may be absent.
  const { rollbackReference: _d, tag: _t, releaseId: _r, ...manual } = valid;
  assert.deepEqual(parse(manual), manual);
  const digest = "0".repeat(64);
  for (const [name, value] of Object.entries({
    "unknown field": { ...valid, approved: true },
    "missing run": { ...valid, buildRunId: undefined },
    "missing binding": { ...valid, artifactBinding: undefined },
    "string run": { ...valid, buildRunId: "9001" },
    "short commit": { ...valid, sourceCommit: COMMIT.slice(0, 7) },
    "other target": { ...valid, target: "landing" },
    "bad tag": { ...valid, tag: "v1" },
    "tag without Release": { ...valid, releaseId: undefined },
    "null rollback reference": { ...valid, rollbackReference: null },
    "swapped activation": { ...valid, siteActivation: { ...RECORD, sourceCommit: "e".repeat(40) } },
    "swapped activation digest": { ...valid, siteActivationDigest: digest },
    "digest without record": { ...valid, siteActivation: null },
    "swapped binding commit": { ...valid, artifactBinding: { ...valid.artifactBinding, sourceCommit: "e".repeat(40) } },
    "swapped binding digest": { ...valid, artifactBinding: { ...valid.artifactBinding, artifactDigest: "sha256:" + digest } },
    "extra binding field": { ...valid, artifactBinding: { ...valid.artifactBinding, x: 1 } },
  }))
    assert.throws(() => parse(value), /[Cc]andidate|activation/, name);
  assert.throws(() => parseCandidate("{"), /candidate/i);
  assert.throws(() => parseCandidate(JSON.stringify(valid).replace("{", `{"target":"webapp",`)), /repeated/);
  // A number spelled shorter must not make room for the repeated field.
  const large = JSON.stringify({ ...valid, buildRunId: 1e15 });
  const balanced = large.replace("1000000000000000", "1e15").replace("{", '{"target":"",');
  assert.equal(balanced.length, large.length);
  const text = JSON.stringify(valid);
  for (const repeated of [
    balanced,
    text.replace("{", '{"\\u0074arget":"webapp",'),
    text.replace('"artifactBinding":{', `$&"sourceCommit":"${COMMIT}",`),
    text.replace('"siteActivation":{', '$&"version":1,'),
  ])
    assert.throws(() => parseCandidate(repeated), /repeated/, repeated.slice(0, 60));
  assert.deepEqual(parseCandidate(JSON.stringify(valid, null, 2) + "\n"), valid);
  assert.equal(valid.tag, TAG);
});

test("reads the proof strictly in its one serialization", async () => {
  const s = setup({ linked: true });
  const { proof } = await verify(s.options);
  const text = serializeProof(proof);
  assert.deepEqual(parseProof(text), proof);
  const change = (patch) => serializeProof({ ...proof, ...patch });
  for (const [name, value] of Object.entries({
    "other spacing": JSON.stringify(proof),
    "extra field": change({ approved: true }),
    "other version": change({ version: 2 }),
    "no files": change({ files: [] }),
    "unsorted files": change({ files: [...proof.files].reverse() }),
    "repeated file": change({ files: [proof.files[0], ...proof.files] }),
    "escaping path": change({ files: [{ path: "../x", sha256: "0".repeat(64) }] }),
    "upper-case hash": change({ files: [{ path: "a", sha256: "A".repeat(64) }] }),
    "extra file field": change({ files: [{ path: "a", sha256: "0".repeat(64), size: 1 }] }),
    "bad activation digest": change({ siteActivationDigest: "" }),
  }))
    assert.throws(() => parseProof(value), /proof/i, name);
});

/** An earlier proof with its bytes, whose artifact GitHub has expired. */
async function retained({ linked = false } = {}) {
  const s = setup({ linked });
  const { proof } = await verify(s.options);
  const file = join(s.root, "proof.json");
  writeFileSync(file, serializeProof(proof));
  s.published.artifact.expired = true;
  s.log.length = 0;
  const { approvedArtifact: _unused, ...options } = s.options;
  return { ...s, file, options: { ...options, retainedProof: file, approvedProofDigest: sha256(readFileSync(file)) } };
}

test("a retained copy needs the independently approved digest of its proof", async () => {
  for (const linked of [false, true]) {
    const s = await retained({ linked });
    const { proof } = await verify(s.options);
    assert.deepEqual(proof, parseProof(readFileSync(s.file, "utf8")));
    assert.equal(s.log.some((line) => line.endsWith("/zip")), false);
  }
  const s = await retained();
  for (const approvedProofDigest of [undefined, "", "0".repeat(64), s.options.approvedProofDigest.toUpperCase(), "sha256:" + s.options.approvedProofDigest])
    await assert.rejects(verify({ ...s.options, approvedProofDigest }), /WEB_APPROVED_PROOF_SHA256/);
  // The digest is compared before anything in the file is interpreted.
  writeFileSync(s.file, "not json");
  await assert.rejects(verify(s.options), /WEB_APPROVED_PROOF_SHA256/);
  assert.deepEqual(s.log, []);
});

test("a retained copy tolerates the expiry only", async () => {
  const cases = {
    "a changed file": (s) => writeFileSync(join(s.dir, "theme.js"), "x"),
    "an extra file": (s) => writeFileSync(join(s.dir, "assets/extra.js"), "x"),
    "a run that is no master push": (s) => (s.published.run.event = "workflow_dispatch"),
    "another digest at GitHub": (s) => (s.published.artifact.digest = "sha256:" + "0".repeat(64)),
    "an unknown expiry": (s) => (s.published.artifact.expired = null),
    "no metadata": (s) => (s.published.artifact = undefined),
  };
  for (const [name, change] of Object.entries(cases)) {
    const s = await retained();
    change(s);
    if (name === "no metadata") s.options.fetcher = async () => new Response("", { status: 404 });
    await assert.rejects(verify(s.options), undefined, name);
  }
  // An old activation in the proof does not replace the current record.
  const linked = await retained({ linked: true });
  await assert.rejects(verify({ ...linked.options, siteActivation: undefined }), /--site-activation/);
  const newer = { ...RECORD, completedAt: "2026-12-31T00:00:00Z" };
  writeFileSync(linked.options.siteActivation, JSON.stringify(newer));
  assert.equal((await verify(linked.options)).proof.siteActivationDigest, activationDigest(newer));
});

test("exactly one source of approval is used", async () => {
  const s = await retained();
  await assert.rejects(verify({ ...s.options, approvedArtifact: join(s.root, "candidate.json") }), /one of/);
  await assert.rejects(verify({ ...s.options, retainedProof: undefined }), /one of/);
});

test("the proof is written once and never into the released directory", async () => {
  const s = setup();
  const { proof } = await verify(s.options);
  const file = join(s.root, "provenance.json");
  await assert.rejects(writeProof(join(s.dir, "provenance.json"), proof, s.dir), /outside/);
  assert.equal(readdirSync(s.dir).includes("provenance.json"), false);
  assert.equal(await writeProof(file, proof, s.dir), sha256(serializeProof(proof)));
  assert.equal(await writeProof(file, proof, s.dir), sha256(readFileSync(file)));
  await assert.rejects(writeProof(file, { ...proof, sourceCommit: "e".repeat(40) }, s.dir), /different/);
  assert.equal(readFileSync(file, "utf8"), serializeProof(proof));
});

test("staging refuses names that alias each other", async () => {
  const s = setup();
  const target = join(s.root, "stage");
  writeFileSync(join(s.dir, "assets/\u00e9.js"), "x");
  await assert.rejects(stageFiles(s.dir, target), /unsupported name/);
});
