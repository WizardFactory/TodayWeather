/**
 * Approval, upload and restore of a marketing release (SC-5c, #3457). Offline:
 * a local Git origin, a bucket in memory and synthetic pages. Needs Git, and no
 * packages.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { activationDigest } from "../site-activation.mjs";
import { UPSTREAM, main } from "../landing-release.mjs";
import {
  BUCKET, Bucket, MEASUREMENT_ID, RECORD, addForeignObjects, broken, createOrigin, publicSite, removeFolder, repository, sha256,
} from "./fixtures/landing-release.mjs";

const work = mkdtempSync(join(tmpdir(), "tw-landing-release-test-"));
after(() => removeFolder(work));
let count = 0;
const path = (name) => join(work, `${++count}-${name}`);
const NOW = Date.parse("2026-12-31T00:00:00Z");
const pages = ["index.html", "ko/compare/index.html", "ko/widget/index.html"];
const rootFiles = ["apple-touch-icon.png", "favicon.ico", "robots.txt"];
const image = "og/ko-d785e0ab.png";
let origin;
let commits;

/** Runs one command. Whatever it reaches that the test does not give fails. */
async function call(argv, { env = {}, ...options } = {}) {
  const output = [];
  try {
    await main(argv, {
      origin: origin.url, now: () => NOW, timeoutMs: 100, log: (line) => output.push(line),
      run: async () => { throw Error("Unexpected AWS call"); },
      fetcher: async () => { throw Error("Unexpected request"); },
      env: { PATH: process.env.PATH, ...env },
      ...options,
    });
    return { ok: true, output: output.join("\n") };
  } catch (error) {
    return { ok: false, error: error.message, output: output.join("\n") };
  }
}
const refused = (result, message) => {
  assert.equal(result.ok, false, `expected a refusal: ${message}`);
  assert.match(result.error, message);
};
const jsonFile = (value, name = "file.json") => {
  const file = path(name);
  writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value));
  return file;
};
const changedCopy = (folder, change) => {
  const copy = path("copy");
  cpSync(folder, copy, { recursive: true });
  change(copy);
  return copy;
};
const receiptOf = (folder) => join(folder, "receipt.json");
const digestOf = (file) => sha256(readFileSync(file));

async function preview(commit, form, id = MEASUREMENT_ID) {
  const out = path(`preview-${form}`);
  const result = await call(["preview", "--commit", commit, "--form", form, "--out", out], { env: { LANDING_GA_ID: id } });
  return { out, result };
}
/** The approved package of a commit, made as the operator makes it. */
async function makePackage(commit, form, { id = MEASUREMENT_ID, record = RECORD, candidate, site = publicSite(), ...options } = {}) {
  const out = path(`package-${form}`);
  const result = await call([
    "package", "--form", form, "--candidate", candidate ?? (await preview(commit, form, id)).out, "--out", out,
    ...(record && form === "linked" ? ["--site-activation", jsonFile(record)] : []),
  ], { env: { LANDING_APPROVED_COMMIT: commit, LANDING_GA_ID: id }, fetcher: site.fetcher, ...options });
  return { out, commit, form, id, result, digest: result.ok ? digestOf(receiptOf(out)) : undefined };
}
function upload(release, bucket, { site = publicSite(), record = RECORD, roots = [], env = {}, log = path("log.json"), backup = path("backup"), folder = release.out, ...options } = {}) {
  return call([
    "upload", "--package", folder, "--bucket", BUCKET, "--backup", backup, "--execution-log", log,
    ...(record && release.form === "linked" ? ["--site-activation", jsonFile(record)] : []),
    ...roots.flatMap((key) => ["--approve-root", key]),
  ], {
    env: { LANDING_APPROVED_COMMIT: release.commit, LANDING_APPROVED_RECEIPT_SHA256: release.digest, LANDING_GA_ID: release.id, ...env },
    run: bucket.run, fetcher: site.fetcher, ...options,
  }).then((result) => ({ ...result, backup, log: existsSync(log) ? JSON.parse(readFileSync(log, "utf8")) : undefined }));
}
function restore(release, bucket, snapshot, { site = publicSite(), record = RECORD, roots = [], env = {}, objects, log = path("log.json"), backup = path("backup"), receipt = receiptOf(release.out), ...options } = {}) {
  return call([
    "restore", "--receipt", receipt, "--snapshot", snapshot, ...(objects ? ["--objects", objects] : []),
    "--bucket", BUCKET, "--backup", backup, "--execution-log", log,
    ...(record && release.form === "linked" ? ["--site-activation", jsonFile(record)] : []),
    ...roots.flatMap((key) => ["--approve-root", key]),
  ], {
    env: { LANDING_APPROVED_COMMIT: release.commit, LANDING_APPROVED_RECEIPT_SHA256: release.digest, LANDING_APPROVED_SNAPSHOT_SHA256: digestOf(snapshot), ...env },
    run: bucket.run, fetcher: site.fetcher, ...options,
  }).then((result) => ({ ...result, backup, log: existsSync(log) ? JSON.parse(readFileSync(log, "utf8")) : undefined }));
}
/** Nothing was written, and no log says that something was. */
const untouched = (bucket, before, result, message) => {
  refused(result, message);
  assert.deepEqual(bucket.writes(), []);
  assert.deepEqual(bucket.state(), before);
};
const allRoots = [...rootFiles, image];

let linked;
let unlinked;
before(async () => {
  origin = createOrigin(join(work, "origin"));
  commits = origin.commits;
  [linked, unlinked] = await Promise.all([makePackage(commits.release, "linked"), makePackage(commits.release, "unlinked")]);
});
/** A bucket in which a release is public, with the files of other owners. Every caller gets its own copy. */
const filled = new Map();
async function published(release) {
  if (!filled.has(release)) {
    const bucket = new Bucket();
    addForeignObjects(bucket);
    const result = await upload(release, bucket, { roots: allRoots });
    assert.equal(result.ok, true, result.error);
    filled.set(release, bucket);
  }
  return filled.get(release).copy();
}

describe("preview and plan", () => {
  it("write the approved bytes to a folder without Git, AWS or a request, and permit no write", async () => {
    for (const release of [linked, unlinked]) {
      const { out, result } = await preview(commits.release, release.form);
      assert.equal(result.ok, true, result.error);
      const answer = JSON.parse(result.output);
      assert.equal(answer.permitsWrite, false);
      assert.deepEqual(answer.links, release.form === "linked" ? ["/ko/weather/", "/ko/guide/", "/ko/help/"] : []);
      assert.equal(answer.waitingFor.some((line) => /activation/.test(line)), release.form === "linked");
      assert.ok(!result.output.includes(MEASUREMENT_ID));
      const receipt = JSON.parse(readFileSync(receiptOf(release.out), "utf8"));
      assert.equal(answer.packageDigest, receipt.packageDigest);
      for (const { key, sha256: hash } of receipt.files) assert.equal(digestOf(join(out, "site", key)), hash, key);
      assert.deepEqual(readdirSync(out), ["site"]);
      const plan = await call(["plan", "--dir", out, "--commit", commits.release]);
      assert.equal(plan.ok, true, plan.error);
      const planned = JSON.parse(plan.output);
      assert.equal(planned.permitsWrite, false);
      assert.equal(planned.uploads.length, 26);
      assert.equal(planned.uploads.at(-1).key, "index.html");
    }
  });

  it("refuse a folder that exists, a short commit and an unset measurement setting", async () => {
    const args = (out, commit = commits.release) => ["preview", "--commit", commit, "--form", "linked", "--out", out];
    const env = { LANDING_GA_ID: "" };
    refused(await call(args(work), { env }), /exists/);
    refused(await call(args(path("p"), commits.release.slice(0, 12)), { env }), /full commit/);
    refused(await call(args(path("p"))), /LANDING_GA_ID/);
  });

  it("cannot be uploaded: a preview has no receipt", async () => {
    const bucket = new Bucket();
    const { out } = await preview(commits.release, "unlinked");
    untouched(bucket, {}, await upload({ ...unlinked, out }, bucket), /receipt\.json/);
  });
});

describe("the command line", () => {
  it("has a fixed upstream and no option or variable for another one", async () => {
    assert.equal(UPSTREAM, "https://github.com/WizardFactory/TodayWeather.git");
    for (const option of ["--origin", "--upstream", "--fetcher", "--force", "--skip-targets", "--delete"])
      refused(await call(["upload", option, "x"]), /Unknown option/);
    refused(await call(["publish"]), /command/i);
    refused(await call(["upload", "--package"]), /Missing value/);
    refused(await call(["package", "--form", "linked", "--form", "unlinked"]), /twice/);
  });

  describe("as a process", () => {
    const tool = "scripts/landing-release.mjs";
    const node = (args, options = {}) => {
      const { status, stdout, stderr } = spawnSync(process.execPath, args, { cwd: work, encoding: "utf8", env: { PATH: process.env.PATH, LANDING_GA_ID: MEASUREMENT_ID }, ...options });
      return { status, stdout, stderr };
    };
    let alias;
    before(() => {
      alias = path("export");
      symlinkSync(repository, alias);
    });

    it("runs its command from a real or linked folder, by a relative or absolute path", async () => {
      for (const [name, file, cwd] of [
        ["real, relative", tool, repository], ["linked, relative", tool, alias],
        ["real, absolute", join(repository, tool), work], ["linked, absolute", join(alias, tool), work], ["linked, relative from outside", join(".", alias.slice(work.length), tool), work],
      ]) {
        assert.deepEqual(node([file, "verify"], { cwd }), { status: 1, stdout: "", stderr: "Supply --receipt\n" }, name);
        assert.deepEqual(node([file], { cwd }).status, 1, name);
      }
      const out = path("preview-linked-folder");
      const made = node([join(alias, tool), "preview", "--commit", commits.release, "--form", "unlinked", "--out", out]);
      assert.equal(made.status, 0, made.stderr);
      const planned = node([join(alias, tool), "plan", "--dir", out, "--commit", commits.release]);
      assert.equal(planned.status, 0, planned.stderr);
      const { packageDigest } = JSON.parse(readFileSync(receiptOf(unlinked.out), "utf8"));
      for (const { stdout } of [made, planned]) assert.deepEqual([JSON.parse(stdout).packageDigest, JSON.parse(stdout).permitsWrite], [packageDigest, false]);
    });

    it("runs nothing when it is imported", () => {
      const importer = path("importer.mjs");
      const file = join(repository, tool);
      for (const from of [file, join(alias, tool)]) {
        const code = `await import(${JSON.stringify(pathToFileURL(from).href)}); console.log("imported");`;
        writeFileSync(importer, code);
        const inline = ["--input-type=module", "--eval", code];
        for (const [name, args, input] of [
          ["another script", [importer, "verify"]], ["no script", inline], ["the name of a command", [...inline, "verify"]], ["an unknown file", [...inline, "/no/such/file.mjs"]],
          ["a folder", [...inline, repository]], ["a pseudo name", [...inline, "[eval]"]], ["standard input", ["--input-type=module", "-", "verify"], code],
          // Before import.meta.main, Node does not tell this one from a start of the tool.
          ...(import.meta.main === undefined ? [] : [["its own path as an argument", [...inline, file, "verify"]]]),
        ]) assert.deepEqual(node(args, { input }), { status: 0, stdout: "imported\n", stderr: "" }, name);
      }
    });
  });
});

describe("packaging", () => {
  it("gives a private receipt of master bytes and prints its digest", async () => {
    for (const release of [linked, unlinked]) {
      assert.equal(release.result.ok, true, release.result.error);
      const answer = JSON.parse(release.result.output);
      assert.equal(answer.receiptSha256, release.digest);
      assert.equal(statSync(receiptOf(release.out)).mode & 0o777, 0o600);
      assert.equal(statSync(release.out).mode & 0o777, 0o700);
      const receipt = JSON.parse(readFileSync(receiptOf(release.out), "utf8"));
      assert.equal(receipt.sourceCommit, commits.release);
      assert.equal(receipt.siteActivationDigest, release.form === "linked" ? activationDigest(RECORD) : null);
      assert.ok(!release.result.output.includes(MEASUREMENT_ID));
    }
  });

  it("refuses commits that are not on the first-parent line of master, with and without links", async () => {
    for (const form of ["linked", "unlinked"]) {
      for (const commit of ["side", "integration", "unknown"]) {
        const id = commits[commit] ?? "e".repeat(40);
        const release = await makePackage(id, form);
        refused(release.result, /first-parent history of master/);
        assert.equal(existsSync(release.out), false);
      }
    }
    refused((await makePackage(commits.release, "unlinked", { env: { LANDING_APPROVED_COMMIT: commits.release.slice(0, 12), LANDING_GA_ID: MEASUREMENT_ID } })).result, /LANDING_APPROVED_COMMIT/);
    refused((await makePackage(commits.release, "unlinked", { env: { LANDING_GA_ID: MEASUREMENT_ID } })).result, /LANDING_APPROVED_COMMIT/);
  });

  it("refuses a commit whose release tool is not the running one", async () => {
    const candidate = (await preview(commits.altered, "unlinked")).out;
    refused((await makePackage(commits.altered, "unlinked", { candidate })).result, /release tool/);
  });

  it("refuses a reviewed candidate with other bytes, another form, another setting or another file", async () => {
    const { out } = await preview(commits.release, "unlinked");
    for (const [change, message] of [
      [(folder) => writeFileSync(join(folder, "site/index.html"), readFileSync(join(folder, "site/index.html"), "utf8").replace("오늘", "내일")), /index\.html differs/],
      [(folder) => writeFileSync(join(folder, "site/sitemap.xml"), "<urlset/>"), /Unexpected file sitemap\.xml/],
      [(folder) => removeFolder(join(folder, "site/robots.txt")), /Missing file robots\.txt/],
    ]) refused((await makePackage(commits.release, "unlinked", { candidate: changedCopy(out, change) })).result, message);
    refused((await makePackage(commits.release, "linked", { candidate: out })).result, /differs/);
    refused((await makePackage(commits.release, "unlinked", { candidate: out, id: "G-OTHER" })).result, /differs/);
  });

  it("needs a valid activation record for links, and takes none without them", async () => {
    const candidate = (await preview(commits.release, "linked")).out;
    refused((await makePackage(commits.release, "linked", { candidate, record: null })).result, /site activation/i);
    for (const record of ["{", { ...RECORD, result: "FAILED" }, { ...RECORD, completedAt: "2027-06-01T00:00:00Z" }, { ...RECORD, host: "app.todayweather.ai" }])
      refused((await makePackage(commits.release, "linked", { candidate, record })).result, /site activation/i);
    const out = path("p");
    refused(await call(["package", "--form", "unlinked", "--candidate", (await preview(commits.release, "unlinked")).out, "--out", out, "--site-activation", jsonFile(RECORD)],
      { env: { LANDING_APPROVED_COMMIT: commits.release, LANDING_GA_ID: MEASUREMENT_ID } }), /takes no site activation/i);
  });

  it("refuses links to a page that is not ready, and asks for no page without links", async () => {
    const candidate = (await preview(commits.release, "linked")).out;
    for (const [name, answer] of Object.entries(broken)) {
      const release = await makePackage(commits.release, "linked", { candidate, site: publicSite({ change: { "/ko/guide/": answer } }) });
      refused(release.result, /ko\/guide\/ is not ready/);
      assert.equal(existsSync(release.out), false, name);
    }
    const site = publicSite();
    assert.equal((await makePackage(commits.release, "unlinked", { site })).result.ok, true);
    assert.deepEqual(site.requests, []);
  });
});

describe("an upload", () => {
  it("writes the checked bytes in order, on conditions, and leaves everything else alone", async () => {
    for (const release of [linked, unlinked]) {
      const bucket = new Bucket();
      const foreign = addForeignObjects(bucket);
      const before = bucket.state();
      bucket.put("index.html", "earlier home");
      bucket.put("ko/widget/index.html", "earlier widget");
      const earlier = bucket.current("index.html");
      const site = publicSite();
      const result = await upload(release, bucket, { roots: allRoots, site });
      assert.equal(result.ok, true, result.error);
      const receipt = JSON.parse(readFileSync(receiptOf(release.out), "utf8"));
      const written = bucket.writes();
      assert.deepEqual([...written].sort(), receipt.files.map(({ key }) => key));
      assert.ok(written.slice(0, 19).every((key) => key.startsWith(`landing-assets/${commits.release.slice(0, 12)}/`)));
      assert.deepEqual(written.slice(19), [...rootFiles.slice(0, 2), image, "robots.txt", "ko/compare/index.html", "ko/widget/index.html", "index.html"]);
      for (const { key, sha256: hash, contentType, cacheControl } of receipt.files)
        assert.equal(bucket.state()[key], `${hash} ${contentType} ${cacheControl}`);
      const now = bucket.state();
      for (const key of foreign) assert.equal(now[key], before[key], key);
      const puts = bucket.calls.filter(([name]) => name === "put-object").map(([, key, options]) => [key, options["--if-match"] ?? options["--if-none-match"]]);
      for (const [key, condition] of puts) assert.equal(condition, key === "index.html" ? earlier.ETag : key === "ko/widget/index.html" ? condition : "*");
      assert.deepEqual(site.requests, release.form === "linked" ? ["/ko/weather/", "/ko/guide/", "/ko/help/"] : []);

      assert.equal(result.log.status, "complete");
      assert.equal(result.log.receiptSha256, release.digest);
      assert.deepEqual(result.log.written.map(({ key }) => key), written);
      for (const { key, versionId, etag } of result.log.written) assert.deepEqual([versionId, etag], [bucket.current(key).VersionId, bucket.current(key).ETag]);
      assert.equal(digestOf(receiptOf(release.out)), release.digest, "the receipt is as approved");
      const answer = JSON.parse(result.output);
      assert.deepEqual(answer.invalidate, ["/", "/index.html", "/ko/compare/", "/ko/compare/index.html", "/ko/widget/", "/ko/widget/index.html", "/apple-touch-icon.png", "/favicon.ico", `/${image}`, "/robots.txt"]);
      const snapshot = JSON.parse(readFileSync(join(result.backup, "snapshot.json"), "utf8"));
      assert.equal(answer.snapshotSha256, digestOf(join(result.backup, "snapshot.json")));
      assert.deepEqual(snapshot.objects.map(({ key, absent }) => [key, absent === true]), [...rootFiles, ...pages].sort().map((key) => [key, !["index.html", "ko/widget/index.html"].includes(key)]));
      assert.deepEqual(snapshot.created, [{ key: image, absent: true }], "the share image was not there, and is no object to restore");
      const home = snapshot.objects.find(({ key }) => key === "index.html");
      assert.deepEqual([home.versionId, home.sha256], [earlier.VersionId, sha256("earlier home")]);
      assert.equal(readFileSync(join(result.backup, "objects/index.html"), "utf8"), "earlier home");
      assert.equal(statSync(result.backup).mode & 0o777, 0o700);
      for (const text of [result.output, JSON.stringify(result.log)]) assert.ok(!text.includes(MEASUREMENT_ID) && !text.includes(BUCKET));
    }
  });

  it("writes no equal object again", async () => {
    const bucket = await published(unlinked);
    const again = await upload(unlinked, bucket);
    assert.equal(again.ok, true, again.error);
    assert.deepEqual(bucket.writes(), []);
    const change = await upload(linked, bucket);
    assert.equal(change.ok, true, change.error);
    assert.deepEqual(bucket.writes(), ["ko/compare/index.html", "ko/widget/index.html", "index.html"]);
    assert.deepEqual(JSON.parse(change.output).invalidate, ["/", "/index.html", "/ko/compare/", "/ko/compare/index.html", "/ko/widget/", "/ko/widget/index.html"]);
  });

  it("accepts root files with the type of an earlier manual upload", async () => {
    const bucket = await published(unlinked);
    bucket.put("robots.txt", bucket.current("robots.txt").bytes, { ContentType: "text/plain", CacheControl: "public, max-age=3600" });
    assert.equal((await upload(unlinked, bucket)).ok, true);
    assert.deepEqual(bucket.writes(), []);
  });

  it("is refused for another approval than the one of the package", async () => {
    const bucket = await published(unlinked);
    const before = bucket.state();
    for (const release of [linked, unlinked]) {
      const other = release === linked ? unlinked : linked;
      for (const [env, message] of [
        [{ LANDING_APPROVED_RECEIPT_SHA256: other.digest }, /does not match the approved LANDING_APPROVED_RECEIPT_SHA256/],
        [{ LANDING_APPROVED_RECEIPT_SHA256: undefined }, /LANDING_APPROVED_RECEIPT_SHA256/],
        [{ LANDING_APPROVED_COMMIT: commits.latest }, /another commit/],
        [{ LANDING_APPROVED_COMMIT: undefined }, /LANDING_APPROVED_COMMIT/],
        [{ LANDING_GA_ID: "G-OTHER" }, /differs/],
        [{ LANDING_GA_ID: "" }, /differs/],
        [{ LANDING_GA_ID: undefined }, /LANDING_GA_ID/],
      ]) untouched(bucket, before, await upload(release, bucket, { env }), message);
    }
  });

  it("is refused for a changed package, also when its receipt was made to fit", async () => {
    const bucket = await published(unlinked);
    const before = bucket.state();
    const spoil = (folder) => writeFileSync(join(folder, "site/index.html"), `${readFileSync(join(folder, "site/index.html"), "utf8")} `);
    untouched(bucket, before, await upload(linked, bucket, { folder: changedCopy(linked.out, spoil) }), /index\.html differs/);
    untouched(bucket, before, await upload(linked, bucket, { folder: changedCopy(linked.out, (folder) => writeFileSync(join(folder, "site/ads.txt"), "x")) }), /Unexpected file ads\.txt/);
    // Someone who also controls the approved digest still can't release bytes that master doesn't give.
    const forged = changedCopy(linked.out, (folder) => {
      spoil(folder);
      const receipt = JSON.parse(readFileSync(receiptOf(folder), "utf8"));
      receipt.files.find(({ key }) => key === "index.html").sha256 = digestOf(join(folder, "site/index.html"));
      receipt.packageDigest = sha256(receipt.files.map(({ key, sha256: hash }) => `${hash}  ${key}\n`).join(""));
      writeFileSync(receiptOf(folder), JSON.stringify(receipt, null, 2) + "\n");
    });
    untouched(bucket, before, await upload({ ...linked, out: forged, digest: digestOf(receiptOf(forged)) }, bucket), /differs from the approved commit/);
  });

  it("is refused for a package whose commit left master, for example of an integration branch", async () => {
    const bucket = await published(unlinked);
    const before = bucket.state();
    for (const release of [linked, unlinked]) {
      const forged = changedCopy(release.out, (folder) => {
        const receipt = readFileSync(receiptOf(folder), "utf8").replaceAll(commits.release, commits.integration).replaceAll(commits.release.slice(0, 12), commits.integration.slice(0, 12));
        writeFileSync(receiptOf(folder), receipt);
      });
      const result = await upload({ ...release, out: forged, digest: digestOf(receiptOf(forged)), commit: commits.integration }, bucket);
      untouched(bucket, before, result, /receipt|first-parent history of master/);
    }
  });

  it("is refused for a missing, other or superseded activation record", async () => {
    const bucket = await published(unlinked);
    const before = bucket.state();
    untouched(bucket, before, await upload(linked, bucket, { record: null }), /site activation/i);
    untouched(bucket, before, await upload(linked, bucket, { record: { ...RECORD, completedAt: "2026-12-30T04:12:45Z" } }), /another site activation/i);
    untouched(bucket, before, await upload(linked, bucket, { record: "{}" }), /site activation/i);
  });

  it("is refused when a page it links to is lost after packaging", async () => {
    const bucket = await published(unlinked);
    const before = bucket.state();
    for (const answer of Object.values(broken)) {
      const site = publicSite({ change: { "/ko/guide/": answer } });
      const result = await upload(linked, bucket, { site });
      untouched(bucket, before, result, /ko\/guide\/ is not ready/);
      assert.equal(result.log?.status ?? "none", "none", "no execution started");
    }
  });

  it("is refused for a key of the commit with other bytes, headers or an unknown name", async () => {
    const asset = `landing-assets/${commits.release.slice(0, 12)}/tokens.css`;
    for (const [key, bytes, headers, message] of [
      [asset, "other", { ContentType: "text/css; charset=utf-8", CacheControl: "public, max-age=31536000, immutable" }, /other bytes/],
      [asset, null, { ContentType: "text/css; charset=utf-8", CacheControl: "no-store" }, /other headers/],
      [asset, null, { ContentType: "text/css; charset=utf-8", CacheControl: "public, max-age=31536000, immutable", ContentEncoding: "gzip" }, /other headers/],
      [image, "other", { ContentType: "image/png", CacheControl: "public, max-age=86400" }, /other bytes/],
      [`landing-assets/${commits.release.slice(0, 12)}/unknown.css`, "x", {}, /unknown/],
    ]) {
      const bucket = await published(unlinked);
      bucket.put(key, bytes ?? bucket.current(key).bytes, headers);
      const before = bucket.state();
      for (const release of [linked, unlinked]) untouched(bucket, before, await upload(release, bucket, { roots: [image] }), message);
    }
  });

  it("needs an approval that names exactly the root files that change", async () => {
    const bucket = await published(unlinked);
    bucket.put("robots.txt", "User-agent: *\n", { ContentType: "text/plain", CacheControl: "public, max-age=3600" });
    const before = bucket.state();
    untouched(bucket, before, await upload(unlinked, bucket), /--approve-root robots\.txt/);
    untouched(bucket, before, await upload(unlinked, bucket, { roots: ["robots.txt", "favicon.ico"] }), /favicon\.ico/);
    untouched(bucket, before, await upload(unlinked, bucket, { roots: ["sitemap.xml"] }), /sitemap\.xml/);
    assert.equal((await upload(unlinked, bucket, { roots: ["robots.txt"] })).ok, true);
    assert.deepEqual(bucket.writes(), ["robots.txt"]);
  });

  it("is refused when the bucket gives no clear answer", async () => {
    const fail = (name, wanted) => (bucket) => { bucket.before = (command, key) => { if (command === name && (!wanted || key === wanted)) throw Error("AWS failed (AccessDenied)"); }; };
    for (const [name, change, message] of [
      ["no versioning", (bucket) => { bucket.versioning = undefined; }, /versioning/i],
      ["suspended versioning", (bucket) => { bucket.versioning = "Suspended"; }, /versioning/i],
      ["no listing", fail("list-objects-v2"), /AccessDenied/],
      ["no read", fail("get-object", "index.html"), /AccessDenied/],
      ["a partial listing", (bucket) => { bucket.after = (command, _key, answer) => (command === "list-objects-v2" ? { ...answer, IsTruncated: true } : answer); }, /listing/],
      ["a partial object", (bucket) => { bucket.after = (command, _key, answer) => (command === "get-object" ? { ...answer, ContentLength: 1 } : answer); }, /incomplete/],
      ["no version", (bucket) => { bucket.after = (command, _key, answer) => (command === "get-object" ? { ...answer, VersionId: undefined } : answer); }, /version/i],
    ]) {
      const bucket = await published(unlinked);
      const before = bucket.state();
      change(bucket);
      const result = await upload(linked, bucket);
      untouched(bucket, before, result, message);
      assert.equal(result.log?.status ?? "none", "none", name);
    }
  });

  it("refuses a backup or log that exists or lies in the package", async () => {
    const bucket = await published(unlinked);
    const before = bucket.state();
    untouched(bucket, before, await upload(linked, bucket, { backup: work }), /exists/);
    untouched(bucket, before, await upload(linked, bucket, { log: jsonFile("{}") }), /exists/);
    untouched(bucket, before, await upload(linked, bucket, { log: join(linked.out, "log.json") }), /outside/);
    untouched(bucket, before, await upload(linked, bucket, { backup: join(linked.out, "backup") }), /outside/);
  });

  it("stops at a failed write, records what is public and can be completed or replaced", async () => {
    const bucket = new Bucket();
    addForeignObjects(bucket);
    bucket.before = (name, key, writes) => { if (name === "put-object" && writes === 25) throw Error("AWS failed (SlowDown)"); };
    const result = await upload(linked, bucket, { roots: allRoots });
    refused(result, /SlowDown.*incomplete|incomplete.*SlowDown/s);
    assert.doesNotMatch(result.output, /"status": "complete"/);
    assert.equal(result.log.status, "incomplete");
    assert.equal(result.log.written.length, 24);
    assert.equal(result.log.attempted, "ko/widget/index.html");
    assert.equal(result.log.written.at(-1).key, "ko/compare/index.html");
    assert.equal(bucket.current("index.html"), undefined, "the home page comes last");
    assert.equal(digestOf(receiptOf(linked.out)), linked.digest);
    bucket.before = () => {};
    bucket.calls.length = 0;
    const recovery = await upload(unlinked, bucket, { site: publicSite({ change: { "/ko/guide/": broken["a missing page"] } }) });
    assert.equal(recovery.ok, true, recovery.error);
    assert.deepEqual(bucket.writes(), pages.slice(1).concat("index.html"));
  });

  /** A linked upload to a bucket without root files that `fail` stops, with its files as they are then. */
  async function interrupted(fail) {
    const bucket = new Bucket();
    addForeignObjects(bucket);
    const site = bucket.state();
    fail(bucket);
    const first = await upload(linked, bucket, { roots: allRoots });
    refused(first, /incomplete/);
    bucket.before = () => {};
    bucket.after = (_name, _key, answer) => answer;
    bucket.calls.length = 0;
    const kept = [join(first.backup, "snapshot.json"), receiptOf(linked.out)];
    return { bucket, first, site, kept: () => kept.map(digestOf), before: kept.map(digestOf) };
  }
  /** A refused retry writes nothing and leaves neither a backup nor a log, but the next one takes new paths anyway. */
  async function refusedRetry(bucket, roots, message) {
    const result = await upload(linked, bucket, { roots });
    untouched(bucket, bucket.state(), result, message);
    assert.deepEqual([existsSync(result.backup), result.log], [false, undefined]);
  }

  it("is completed after a stop between two root files only with the approval of those that are still missing", async () => {
    const { bucket, first, site, kept, before } = await interrupted((stopped) => {
      stopped.before = (name, _key, writes) => { if (name === "put-object" && writes === 22) throw Error("AWS failed (SlowDown)"); };
    });
    assert.deepEqual(first.log.written.slice(19).map(({ key }) => key), ["apple-touch-icon.png", "favicon.ico"]);
    assert.equal(first.log.attempted, image);
    await refusedRetry(bucket, allRoots, /--approve-root apple-touch-icon\.png names a file that this release does not change/);
    await refusedRetry(bucket, [], /Each needs its own approval: --approve-root og\/ko-d785e0ab\.png --approve-root robots\.txt$/);
    await refusedRetry(bucket, ["robots.txt"], /own approval: --approve-root og\/ko-d785e0ab\.png$/);
    const last = await upload(linked, bucket, { roots: [image, "robots.txt"] });
    assert.equal(last.ok, true, last.error);
    assert.deepEqual(bucket.writes(), [image, "robots.txt", ...pages.slice(1), "index.html"]);
    assert.deepEqual(kept(), before, "the first backup and the receipt are as they were");
    const now = bucket.state();
    for (const key of Object.keys(site)) assert.equal(now[key], site[key], key);
  });

  it("is completed after an answer got lost while its root file was stored", async () => {
    const { bucket, first, kept, before } = await interrupted((stopped) => {
      stopped.after = (name, key, answer) => { if (name === "put-object" && key === image) throw Error("AWS failed (timeout)"); return answer; };
    });
    assert.deepEqual([first.log.attempted, first.log.written.length], [image, 21]);
    assert.ok(bucket.current(image), "stored, but not confirmed");
    await refusedRetry(bucket, [image, "robots.txt"], /--approve-root og\/ko-d785e0ab\.png names a file that this release does not change/);
    await refusedRetry(bucket, [], /own approval: --approve-root robots\.txt$/);
    const last = await upload(linked, bucket, { roots: ["robots.txt"] });
    assert.equal(last.ok, true, last.error);
    assert.deepEqual(bucket.writes(), ["robots.txt", ...pages.slice(1), "index.html"]);
    assert.deepEqual(kept(), before);
  });

  it("is completed after all root files without an approval of any: such a call publishes at once", async () => {
    const { bucket, first, kept, before } = await interrupted((stopped) => {
      stopped.before = (name, _key, writes) => { if (name === "put-object" && writes === 24) throw Error("AWS failed (SlowDown)"); };
    });
    assert.deepEqual(first.log.written.slice(19).map(({ key }) => key), [...rootFiles.slice(0, 2), image, "robots.txt"]);
    await refusedRetry(bucket, allRoots, /names a file that this release does not change/);
    const last = await upload(linked, bucket);
    assert.equal(last.ok, true, last.error);
    assert.deepEqual(bucket.writes(), [...pages.slice(1), "index.html"]);
    assert.deepEqual(kept(), before);
  });

  it("stops when another writer changed a page since the checks", async () => {
    const bucket = await published(unlinked);
    bucket.before = (name, key, writes) => { if (name === "put-object" && writes === 2) bucket.put("ko/widget/index.html", "someone else"); };
    const result = await upload(linked, bucket);
    refused(result, /PreconditionFailed/);
    assert.deepEqual([result.log.status, result.log.written.map(({ key }) => key)], ["incomplete", ["ko/compare/index.html"]]);
    assert.equal(bucket.current("ko/widget/index.html").bytes.toString(), "someone else");
  });

  it("reports a written object that does not read back", async () => {
    const bucket = await published(unlinked);
    bucket.after = (name, key, answer) => (name === "get-object" && bucket.writes().length === 3 ? { ...answer, CacheControl: "no-store" } : answer);
    const result = await upload(linked, bucket);
    refused(result, /incomplete/);
    assert.equal(result.log.status, "incomplete");
    assert.equal(result.log.written.length, 3);
  });
});

describe("a restore", () => {
  /** `first` was public, then `second` was uploaded. The backup of that upload has the pages of `first`. */
  async function replaced(first, second, roots = []) {
    const bucket = await published(first);
    const { backup, ok, error } = await upload(second, bucket, { roots });
    assert.equal(ok, true, error);
    bucket.calls.length = 0;
    return { bucket, backup, snapshot: join(backup, "snapshot.json") };
  }

  it("brings back an approved release without links from its versions or its retained copy, also with the targets down", async () => {
    for (const retained of [false, true]) {
      const { bucket, backup, snapshot } = await replaced(unlinked, linked);
      const before = bucket.state();
      const down = publicSite({ change: { "/ko/weather/": broken["a missing page"], "/ko/guide/": broken["a missing page"] } });
      const result = await restore(unlinked, bucket, snapshot, { site: down, objects: retained ? join(backup, "objects") : undefined });
      assert.equal(result.ok, true, result.error);
      assert.deepEqual(down.requests, []);
      assert.deepEqual(bucket.writes(), ["ko/compare/index.html", "ko/widget/index.html", "index.html"]);
      assert.equal(result.log.status, "complete");
      const receipt = JSON.parse(readFileSync(receiptOf(unlinked.out), "utf8"));
      const now = bucket.state();
      for (const { key, sha256: hash, contentType, cacheControl } of receipt.files) assert.equal(now[key], `${hash} ${contentType} ${cacheControl}`);
      for (const key of Object.keys(before)) if (!pages.includes(key)) assert.equal(now[key], before[key], key);
    }
  });

  it("brings back linked pages only with a record and pages that work now", async () => {
    const { bucket, snapshot } = await replaced(linked, unlinked);
    const before = bucket.state();
    untouched(bucket, before, await restore(linked, bucket, snapshot, { record: null }), /site activation/i);
    untouched(bucket, before, await restore(linked, bucket, snapshot, { record: { ...RECORD, result: "WITHDRAWN" } }), /site activation/i);
    for (const answer of Object.values(broken))
      untouched(bucket, before, await restore(linked, bucket, snapshot, { site: publicSite({ change: { "/ko/guide/": answer } }) }), /ko\/guide\/ is not ready/);
    // A later activation than that of the first release is as good. The operator compares it with the log.
    const later = { ...RECORD, runId: "4f2b8c1e-5d47-4a90-8b6f-0c9d1e2f3a4b", completedAt: "2026-12-30T09:00:00Z" };
    const result = await restore(linked, bucket, snapshot, { record: later });
    assert.equal(result.ok, true, result.error);
    assert.equal(JSON.parse(result.output).siteActivationDigest, activationDigest(later));
    assert.deepEqual(bucket.writes(), ["ko/compare/index.html", "ko/widget/index.html", "index.html"]);
  });

  it("is refused without the original approval", async () => {
    const { bucket, snapshot } = await replaced(unlinked, linked);
    const before = bucket.state();
    for (const [env, message] of [
      [{ LANDING_APPROVED_RECEIPT_SHA256: undefined }, /LANDING_APPROVED_RECEIPT_SHA256/],
      [{ LANDING_APPROVED_RECEIPT_SHA256: "0".repeat(64) }, /LANDING_APPROVED_RECEIPT_SHA256/],
      [{ LANDING_APPROVED_SNAPSHOT_SHA256: undefined }, /LANDING_APPROVED_SNAPSHOT_SHA256/],
      [{ LANDING_APPROVED_SNAPSHOT_SHA256: "0".repeat(64) }, /LANDING_APPROVED_SNAPSHOT_SHA256/],
      [{ LANDING_APPROVED_COMMIT: commits.latest }, /another commit/],
    ]) untouched(bucket, before, await restore(unlinked, bucket, snapshot, { env }), message);
    // The snapshot has the pages without links, so another approved release does not fit it.
    untouched(bucket, before, await restore(linked, bucket, snapshot), /not that of the approved release/);
    untouched(bucket, before, await restore(unlinked, bucket, snapshot, { origin: `file://${join(work, "nowhere")}` }), /master/);
  });

  it("is refused for damaged bytes, another version, header or an incomplete set", async () => {
    const { bucket, backup, snapshot } = await replaced(unlinked, linked);
    const before = bucket.state();
    const versions = bucket.objects.get("index.html");
    const good = versions[0];
    for (const change of [{ bytes: Buffer.from("damaged") }, { ContentType: "text/plain" }, { CacheControl: "public, max-age=3600" }, { ContentEncoding: "gzip" }]) {
      versions[0] = { ...good, ...change };
      untouched(bucket, before, await restore(unlinked, bucket, snapshot), /index\.html/);
    }
    versions[0] = good;
    const variant = (change) => {
      const value = JSON.parse(readFileSync(snapshot, "utf8"));
      change(value.objects);
      return jsonFile(JSON.stringify(value, null, 2) + "\n", "snapshot.json");
    };
    for (const change of [
      (objects) => { objects.find(({ key }) => key === "index.html").versionId = versions.at(-1).VersionId; },
      (objects) => { objects.find(({ key }) => key === "index.html").versionId = "gone"; },
      (objects) => { objects.splice(objects.findIndex(({ key }) => key === "ko/widget/index.html"), 1); },
      (objects) => { objects.splice(objects.findIndex(({ key }) => key === "index.html"), 1, { key: "index.html", absent: true }); },
      (objects) => { objects.push({ ...objects[0], key: "sitemap.xml" }); },
      (objects) => { objects.reverse(); },
    ]) untouched(bucket, before, await restore(unlinked, bucket, variant(change)), /snapshot|index\.html/);
    const damaged = changedCopy(join(backup, "objects"), (folder) => writeFileSync(join(folder, "ko/widget/index.html"), "damaged"));
    untouched(bucket, before, await restore(unlinked, bucket, snapshot, { objects: damaged }), /ko\/widget\/index\.html/);
    const extra = changedCopy(join(backup, "objects"), (folder) => writeFileSync(join(folder, "sitemap.xml"), "x"));
    untouched(bucket, before, await restore(unlinked, bucket, snapshot, { objects: extra }), /sitemap\.xml/);
  });

  it("is refused when an asset or the share image of the release is gone or changed", async () => {
    for (const key of [`landing-assets/${commits.release.slice(0, 12)}/app-icon.png`, image]) {
      const { bucket, snapshot } = await replaced(unlinked, linked);
      const versions = bucket.objects.get(key);
      bucket.objects.delete(key);
      untouched(bucket, bucket.state(), await restore(unlinked, bucket, snapshot, { roots: key === image ? [image] : [] }), /missing/);
      bucket.objects.set(key, versions);
      bucket.put(key, "other", { ContentType: "image/png", CacheControl: versions[0].CacheControl });
      untouched(bucket, bucket.state(), await restore(unlinked, bucket, snapshot), /other bytes/);
    }
  });

  describe("from before a new share image", () => {
    let next;
    before(async () => {
      // A preview comes from the sources of its commit. The working tree of the origin has those of the last one.
      const candidate = path("preview-image");
      const made = spawnSync("node", ["scripts/landing-release.mjs", "preview", "--commit", commits.image, "--form", "unlinked", "--out", candidate],
        { cwd: join(work, "origin"), env: { PATH: process.env.PATH, LANDING_GA_ID: MEASUREMENT_ID }, encoding: "utf8" });
      assert.equal(made.status, 0, made.stderr);
      next = await makePackage(commits.image, "unlinked", { candidate });
    });
    const read = (snapshot) => JSON.parse(readFileSync(snapshot, "utf8"));

    it("records that the new image was missing, and leaves both images as they are", async () => {
      assert.equal(next.result.ok, true, next.result.error);
      assert.notEqual(origin.shareImage, image);
      for (const retained of [false, true]) {
        const { bucket, backup, snapshot } = await replaced(unlinked, next, [origin.shareImage]);
        const { created, objects } = read(snapshot);
        assert.deepEqual(created, [{ key: origin.shareImage, absent: true }]);
        assert.deepEqual(objects.map(({ key }) => key), [...rootFiles, ...pages].sort(), "evidence only, no seventh object to restore");
        const images = [image, origin.shareImage].map((key) => bucket.objects.get(key));
        const result = await restore(unlinked, bucket, snapshot, { objects: retained ? join(backup, "objects") : undefined });
        assert.equal(result.ok, true, result.error);
        assert.deepEqual(bucket.writes(), [...pages.slice(1), "index.html"]);
        assert.deepEqual([image, origin.shareImage].map((key) => bucket.objects.get(key)), images);
        assert.deepEqual(read(join(result.backup, "snapshot.json")).created, [], "the image of the restored release was there");
      }
    });

    it("needs the earlier image with its bytes and headers, whatever the new one has", async () => {
      const { bucket, snapshot } = await replaced(unlinked, next, [origin.shareImage]);
      const versions = bucket.objects.get(image);
      const headers = { ContentType: versions[0].ContentType, CacheControl: versions[0].CacheControl };
      const good = versions[0].bytes;
      bucket.objects.delete(image);
      for (const roots of [[], [image], [origin.shareImage]])
        untouched(bucket, bucket.state(), await restore(unlinked, bucket, snapshot, { roots }), /og\/ko-d785e0ab\.png of the release is missing/);
      bucket.put(image, bucket.current(origin.shareImage).bytes, headers);
      untouched(bucket, bucket.state(), await restore(unlinked, bucket, snapshot), /other bytes at og\/ko-d785e0ab\.png/);
      bucket.put(image, good, { ...headers, CacheControl: "no-store" });
      untouched(bucket, bucket.state(), await restore(unlinked, bucket, snapshot), /other headers at og\/ko-d785e0ab\.png/);
      bucket.put(image, good, headers);
      // The other image is not part of this release: nothing reads or writes it.
      bucket.put(origin.shareImage, "someone else");
      const state = bucket.state();
      const result = await restore(unlinked, bucket, snapshot);
      assert.equal(result.ok, true, result.error);
      assert.equal(bucket.state()[origin.shareImage], state[origin.shareImage]);
      assert.ok(!bucket.calls.some(([name, key]) => name !== "list-objects-v2" && key === origin.shareImage));
    });

    it("takes no other evidence of the missing image", async () => {
      const { bucket, snapshot } = await replaced(unlinked, next, [origin.shareImage]);
      const state = bucket.state();
      const entry = { key: origin.shareImage, absent: true };
      for (const [name, created] of Object.entries({
        none: undefined, "no list": entry, null: null, "a name only": [origin.shareImage], "an empty entry": [null], twice: [entry, entry],
        "a present image": [{ ...entry, absent: false }], "no statement": [{ key: entry.key }], "another field": [{ ...entry, versionId: "v1" }],
        "a page": [{ ...entry, key: "index.html" }], robots: [{ ...entry, key: "robots.txt" }], "a sitemap": [{ ...entry, key: "sitemap.xml" }],
        "the image of the earlier release": [{ ...entry, key: image }],
      })) {
        const changed = jsonFile(JSON.stringify({ ...read(snapshot), created }, null, 2) + "\n", "snapshot.json");
        const result = await restore(unlinked, bucket, changed);
        assert.equal(result.ok, false, name);
        untouched(bucket, state, result, /The snapshot/);
      }
    });
  });

  it("does not restore the pages from before the guard, which have no receipt", async () => {
    const bucket = new Bucket();
    addForeignObjects(bucket);
    for (const key of pages) bucket.put(key, `earlier ${key}`);
    const { backup, ok } = await upload(unlinked, bucket, { roots: allRoots });
    assert.equal(ok, true);
    bucket.calls.length = 0;
    untouched(bucket, bucket.state(), await restore(unlinked, bucket, join(backup, "snapshot.json")), /snapshot/);
  });

  it("records an interrupted restore as incomplete", async () => {
    const { bucket, snapshot } = await replaced(unlinked, linked);
    bucket.before = (name, _key, writes) => { if (name === "put-object" && writes === 2) throw Error("AWS failed (InternalError)"); };
    const result = await restore(unlinked, bucket, snapshot);
    refused(result, /incomplete/);
    assert.deepEqual([result.log.status, result.log.command, result.log.written.length], ["incomplete", "restore", 1]);
  });
});

describe("the check after a release", () => {
  const verify = (release, site, env = {}) => call(["verify", "--receipt", receiptOf(release.out)], {
    env: { LANDING_APPROVED_RECEIPT_SHA256: release.digest, ...env }, fetcher: site.fetcher,
  });
  it("compares the public pages with the receipt and asks for the linked pages again", async () => {
    for (const release of [linked, unlinked]) {
      const bucket = await published(release);
      const site = publicSite({ bucket });
      const result = await verify(release, site);
      assert.equal(result.ok, true, result.error);
      assert.deepEqual(site.requests, ["/", "/ko/compare/", "/ko/widget/", ...(release.form === "linked" ? ["/ko/weather/", "/ko/guide/", "/ko/help/"] : [])]);
      refused(await verify(release === linked ? unlinked : linked, site), /differs/);
      assert.deepEqual(bucket.calls, []);
    }
    const bucket = await published(linked);
    refused(await verify(linked, publicSite({ bucket, change: { "/ko/help/": broken["a missing page"] } })), /ko\/help\/ is not ready/);
  });
});

it("the AWS CLI gets no approval or GitHub token, and only its error code is passed on", async () => {
  const bin = path("bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "aws"), `#!/bin/sh\n{ env; echo "$@"; } >> ${join(bin, "calls")}\necho "An error occurred (AccessDenied) when calling: arn:aws:s3:::${BUCKET} 123456789012" >&2\nexit 254\n`, { mode: 0o700 });
  const result = await upload(unlinked, new Bucket(), {
    run: undefined, env: { PATH: `${bin}:${process.env.PATH}`, GH_TOKEN: "dummy-token", GITHUB_TOKEN: "dummy-token", AWS_PROFILE: "dummy-profile" },
  });
  refused(result, /^the bucket: AWS get-bucket-versioning failed \(AccessDenied\)$/);
  const calls = readFileSync(join(bin, "calls"), "utf8");
  assert.match(calls, /^AWS_PROFILE=dummy-profile$/m);
  assert.match(calls, new RegExp(`^s3api get-bucket-versioning --bucket ${BUCKET} --output json$`, "m"));
  assert.doesNotMatch(calls, /LANDING_|GH_TOKEN|GITHUB_TOKEN|put-object/);
});

it("the fixture command runs the tool in processes of its own", () => {
  const state = path("state");
  const run = (args, env = {}) => spawnSync(process.execPath, [fileURLToPath(new URL("./landing-release-smoke.mjs", import.meta.url)), ...args], {
    encoding: "utf8", env: { PATH: process.env.PATH, ...env },
  });
  const { release } = JSON.parse(run(["init", state]).stdout);
  const env = { LANDING_GA_ID: MEASUREMENT_ID, LANDING_APPROVED_COMMIT: release };
  assert.equal(run(["run", state, "preview", "--commit", release, "--form", "unlinked", "--out", join(state, "preview")], env).status, 0);
  const packed = run(["run", state, "package", "--form", "unlinked", "--candidate", join(state, "preview"), "--out", join(state, "package")], env);
  assert.equal(packed.status, 0, packed.stderr);
  const target = ["--package", join(state, "package"), "--bucket", BUCKET, "--backup", join(state, "backup"), "--execution-log", join(state, "log.json"), ...allRoots.flatMap((key) => ["--approve-root", key])];
  assert.match(run(["run", state, "upload", ...target], env).stderr, /LANDING_APPROVED_RECEIPT_SHA256[^]*\n0 writes/);
  assert.match(run(["run", state, "upload", ...target], { ...env, LANDING_APPROVED_RECEIPT_SHA256: JSON.parse(packed.stdout).receiptSha256 }).stderr, /^26 writes/);
});
