/** The files of a marketing release and its receipt (SC-5c, #3457). Offline, without packages or Git. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  ASSET_FILES, buildPackage, checkPackage, createReceipt, packageDigest, parseReceipt, serializeReceipt, uploadOrder,
} from "../landing-package.mjs";

const repository = fileURLToPath(new URL("../../", import.meta.url));
const commit = "0123456789abcdef0123456789abcdef01234567";
const prefix = "landing-assets/0123456789ab/";
const measurementId = "G-DUMMY0000";
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const work = mkdtempSync(join(tmpdir(), "tw-landing-package-"));
after(() => rmSync(work, { recursive: true, force: true }));

/** What a package is built from, without the rest of the repository. */
function sources(name, change = () => {}) {
  const root = join(work, name);
  for (const path of ["landing/ko", "landing/assets", "landing/root", "landing/src", "landing/landing.css", "packages/design-tokens", "scripts/pwa-theme-generate.mjs", "web/public/theme.js"]) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    cpSync(join(repository, path), join(root, path), { recursive: true });
  }
  rmSync(join(root, "packages/design-tokens/generated"), { recursive: true, force: true });
  change(root);
  return root;
}
const edit = (root, path, change) => {
  const text = readFileSync(join(root, path), "utf8");
  const changed = change(text);
  assert.notEqual(changed, text, path);
  writeFileSync(join(root, path), changed);
};
const hashes = (files) => Object.fromEntries([...files].map(([key, { bytes }]) => [key, sha256(bytes)]));
const text = (files, key) => files.get(key)?.bytes.toString("utf8") ?? "";
const shared = (files) => Object.fromEntries(Object.entries(hashes(files)).filter(([key]) => !key.endsWith(".html")));

const documents = ["index.html", "ko/compare/index.html", "ko/widget/index.html"];
const roots = ["apple-touch-icon.png", "favicon.ico", "og/ko-d785e0ab.png", "robots.txt"];
let unlinked;
let linked;
let again;
before(async () => {
  [unlinked, linked, again] = await Promise.all([
    buildPackage({ root: sources("a"), commit, form: "unlinked", measurementId }),
    buildPackage({ root: sources("b"), commit, form: "linked", measurementId }),
    buildPackage({ root: sources("c"), commit, form: "linked", measurementId }),
  ]);
});

test("a package has exactly the pages, the assets of its commit and four root files", () => {
  const assets = readdirSync(join(repository, "landing/assets"));
  assert.deepEqual([...ASSET_FILES].sort(), assets.sort(), "Name a new asset in scripts/landing-package.mjs");
  for (const files of [unlinked, linked]) {
    const keys = [...files.keys()].map((key) => key.replace(/-[0-9a-f]{12}\.(css|js)$/, "-HASH.$1")).sort();
    assert.deepEqual(keys, [
      ...documents, ...roots,
      ...[...assets.filter((name) => name !== "landing-analytics.js"), "landing-HASH.css", "landing-analytics-HASH.js", "tokens.css"].map((name) => prefix + name),
    ].sort());
    for (const [key, { bytes }] of files) {
      const hash = /-([0-9a-f]{12})\.(?:css|js)$/.exec(key)?.[1];
      if (hash) assert.equal(sha256(bytes).slice(0, 12), hash, key);
    }
  }
});

test("both forms of a commit have the same assets and root files, and a build repeats byte for byte", () => {
  assert.equal(Object.keys(shared(linked)).length, 23);
  assert.deepEqual(shared(linked), shared(unlinked));
  assert.deepEqual(hashes(again), hashes(linked));
  assert.equal(packageDigest(again), packageDigest(linked));
  assert.notEqual(packageDigest(unlinked), packageDigest(linked));
  const lines = Object.entries(hashes(linked)).sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, hash]) => `${hash}  ${key}\n`).join("");
  assert.equal(packageDigest(linked), sha256(lines), "the digest covers the sorted paths and hashes");
});

test("the pages differ between the forms by the links and the structured data only", () => {
  for (const key of documents) {
    const page = text(linked, key);
    for (const target of ["/ko/weather/", "/ko/guide/", "/ko/help/"]) {
      assert.equal(page.split(`href="${target}"`).length, 2, `${key} ${target}`);
      assert.ok(!text(unlinked, key).includes(target), key);
    }
    const reduced = page.replace(/ {2}<script type="application\/ld\+json">[^<]*<\/script>\n/, "")
      .replace(/<a href="\/ko\/(?:weather|guide|help)\/">[^<]*<\/a>/g, "");
    assert.equal(reduced, text(unlinked, key));
  }
});

test("the pages load the assets of their release only, and the measurement setting is in the bytes", async () => {
  for (const files of [unlinked, linked]) {
    for (const key of documents) {
      const page = text(files, key);
      assert.ok(!page.includes("../") && !page.includes("<!-- landing-"), key);
      const used = [...page.matchAll(/\/landing-assets\/[^"'\s)]+/g)].map(([path]) => path.slice(1));
      assert.ok(used.length > 5 && used.every((path) => files.has(path)), key);
      assert.equal(page.split(`data-measurement-id="${measurementId}"`).length, 2, key);
      assert.ok(page.includes('id="analytics-preferences"'), key);
    }
  }
  const quiet = await buildPackage({ root: sources("quiet"), commit, form: "linked", measurementId: "" });
  for (const key of documents) assert.doesNotMatch(text(quiet, key), /data-measurement-id|analytics-preferences|landing-analytics/, key);
  assert.deepEqual(shared(quiet), shared(linked));
  assert.notEqual(packageDigest(quiet), packageDigest(linked));
  for (const invalid of ["UA-1", "G-x y", undefined]) {
    await assert.rejects(buildPackage({ root: sources(`invalid-${invalid}`), commit, form: "linked", measurementId: invalid }), (error) =>
      /measurement/i.test(error.message) && !(invalid && error.message.includes(invalid)));
  }
});

test("every file has the type and cache header of the runbook", () => {
  const immutable = "public, max-age=31536000, immutable";
  const types = { css: "text/css; charset=utf-8", js: "text/javascript; charset=utf-8", woff2: "font/woff2", txt: "text/plain; charset=utf-8", png: "image/png", webp: "image/webp", svg: "image/svg+xml" };
  for (const [key, { contentType, cacheControl }] of linked) {
    const expected = key.startsWith(prefix) ? [types[key.split(".").at(-1)], immutable]
      : key.endsWith(".html") ? ["text/html; charset=utf-8", "public, max-age=0, must-revalidate"]
        : key === "robots.txt" ? ["text/plain; charset=utf-8", "public, max-age=3600"]
          : [key === "favicon.ico" ? "image/x-icon" : "image/png", "public, max-age=86400"];
    assert.deepEqual([contentType, cacheControl], expected, key);
  }
});

test("the upload order is assets, root files, sub-pages and the home page last", () => {
  const order = uploadOrder([...linked.keys()]);
  assert.equal(order.length, linked.size);
  const rank = (key) => (key.startsWith(prefix) ? 0 : roots.includes(key) ? 1 : key === "index.html" ? 3 : 2);
  assert.deepEqual(order.map(rank), order.map(rank).sort());
  assert.equal(order.at(-1), "index.html");
});

for (const [name, change, message] of [
  ["another share image on one page", (root) => edit(root, "landing/ko/widget/index.html", (html) => html.replace("og/ko-d785e0ab.png", "og/ko-00000000.png")), /share image/],
  ["a share image of another host", (root) => ["index", "compare/index", "widget/index"].forEach((page) => edit(root, `landing/ko/${page}.html`, (html) => html.replace("https://todayweather.ai/og/", "https://example.invalid/og/"))), /share image/],
  ["a share image with other bytes", (root) => writeFileSync(join(root, "landing/root/og/ko-d785e0ab.png"), "other"), /share image/],
  ["an asset that is not named", (root) => writeFileSync(join(root, "landing/assets/new.webp"), "new"), /asset/],
  ["a missing asset", (root) => rmSync(join(root, "landing/assets/store-qr.svg")), /store-qr\.svg|asset/],
  ["an asset that is a link", (root) => { rmSync(join(root, "landing/assets/store-qr.svg")); symlinkSync("/etc/hosts", join(root, "landing/assets/store-qr.svg")); }, /store-qr\.svg|asset/],
  ["a page that is linked already", (root) => edit(root, "landing/ko/compare/index.html", (html) => html.replace("</main>", '<a href="/ko/guide/">x</a></main>')), /link/],
  ["a page that uses a missing asset", (root) => edit(root, "landing/ko/compare/index.html", (html) => html.replace("app-icon.png\">", "gone.png\">")), /gone\.png|asset/],
  ["another font address", (root) => edit(root, "landing/landing.css", (css) => css.replace("assets/landing-sans.woff2", "assets/other.woff2")), /font/],
]) {
  test(`a package is refused for ${name}`, async () => {
    for (const form of ["linked", "unlinked"]) {
      const root = sources(`refused-${name}-${form}`.replaceAll(" ", "-"), change);
      await assert.rejects(buildPackage({ root, commit, form, measurementId }), message, form);
    }
  });
}

test("a package needs a full commit and a known form", async () => {
  for (const wrong of [{ commit: "0123456789ab" }, { commit: commit.toUpperCase() }, { form: "both" }, { form: undefined }]) {
    await assert.rejects(buildPackage({ root: sources("wrong"), commit, form: "linked", measurementId, ...wrong }), /commit|form/i);
  }
});

test("a finished package is refused with another file, page or link", () => {
  assert.deepEqual(checkPackage(linked, { commit }), { form: "linked" });
  assert.deepEqual(checkPackage(unlinked, { commit }), { form: "unlinked" });
  const file = { bytes: Buffer.from("x"), contentType: "text/plain", cacheControl: "" };
  for (const key of ["sitemap.xml", "404.html", "ads.txt", "app-ads.txt", "mobile/privacy.html", "naver0.html", "site-assets/0123456789ab/site.css", "ko/weather/index.html", "og/other.png", "landing-assets/ffffffffffff/tokens.css", `${prefix}extra.css`, "receipt.json"]) {
    assert.throws(() => checkPackage(new Map([...linked, [key, file]]), { commit }), /not a file of a marketing release/, key);
  }
  for (const key of ["robots.txt", "index.html", `${prefix}tokens.css`, "og/ko-d785e0ab.png"]) {
    const without = new Map(linked);
    without.delete(key);
    assert.throws(() => checkPackage(without, { commit }), Error, key);
  }
  const mixed = new Map([...linked, ["ko/compare/index.html", unlinked.get("ko/compare/index.html")]]);
  assert.throws(() => checkPackage(mixed, { commit }), /one form/);
  const elsewhere = { ...linked.get("index.html"), bytes: Buffer.from(text(linked, "index.html").replace('"/ko/guide/"', '"/ko/guide/widgets/"')) };
  assert.throws(() => checkPackage(new Map([...linked, ["index.html", elsewhere]]), { commit }), /link/);
  assert.throws(() => checkPackage(linked, { commit: "f".repeat(40) }), Error);
  const cached = { ...linked.get("index.html"), cacheControl: "public, max-age=3600" };
  assert.throws(() => checkPackage(new Map([...linked, ["index.html", cached]]), { commit }), /header/);
});

test("a receipt binds commit, form, files, headers, digest and activation", () => {
  const activation = "a".repeat(64);
  const receipt = createReceipt({ commit, files: linked, form: "linked", siteActivationDigest: activation });
  assert.deepEqual(Object.keys(receipt), ["version", "host", "sourceCommit", "form", "siteActivationDigest", "packageDigest", "files"]);
  assert.deepEqual(receipt.files.map(({ key }) => key), [...linked.keys()].sort());
  assert.deepEqual(receipt.files.find(({ key }) => key === "index.html"), {
    key: "index.html", sha256: sha256(linked.get("index.html").bytes), contentType: "text/html; charset=utf-8", cacheControl: "public, max-age=0, must-revalidate",
  });
  const written = serializeReceipt(receipt);
  assert.deepEqual(parseReceipt(written), receipt);
  // The pages hold the measurement setting. The receipt names it nowhere.
  assert.ok(!written.includes(measurementId));
  assert.equal(createReceipt({ commit, files: unlinked, form: "unlinked", siteActivationDigest: null }).siteActivationDigest, null);
  assert.throws(() => createReceipt({ commit, files: unlinked, form: "unlinked", siteActivationDigest: activation }), /activation/);
  assert.throws(() => createReceipt({ commit, files: linked, form: "linked", siteActivationDigest: null }), /activation/);
  for (const [name, change] of [
    ["another commit", (value) => { value.sourceCommit = "f".repeat(40); }],
    ["a short commit", (value) => { value.sourceCommit = commit.slice(0, 12); }],
    ["another host", (value) => { value.host = "app.todayweather.ai"; }],
    ["another form", (value) => { value.form = "unlinked"; }],
    ["no activation", (value) => { value.siteActivationDigest = null; }],
    ["another file hash", (value) => { value.files[0].sha256 = "0".repeat(64); }],
    ["a file less", (value) => { value.files.pop(); }],
    ["the sitemap", (value) => { value.files.push({ ...value.files[0], key: "sitemap.xml" }); }],
    ["another order", (value) => { value.files.reverse(); }],
    ["another header", (value) => { value.files[0].cacheControl = "no-store"; }],
    ["an unknown field", (value) => { value.versionId = "x"; }],
  ]) {
    const changed = structuredClone(receipt);
    change(changed);
    assert.throws(() => parseReceipt(serializeReceipt(changed)), /receipt/i, name);
  }
  assert.throws(() => parseReceipt(JSON.stringify(receipt)), /receipt/i, "another spelling");
  assert.throws(() => parseReceipt("{"), /receipt/i);
});

test("a build leaves no file outside its source folder", () => {
  assert.equal(existsSync(join(work, "landing-assets")), false);
});
