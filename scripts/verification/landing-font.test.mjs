/**
 * The subset font of the marketing pages is reproducible: one font for both
 * forms of a commit (specs/issue-3452.md "Link promotion"). It builds the font
 * into temporary folders with a Python that has the pinned tools:
 *
 *   LANDING_FONT_PYTHON=<python> node --test scripts/verification/landing-font.test.mjs
 *
 * npm run test:landing checks the glyphs of the tracked font without Python.
 */
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const root = fileURLToPath(new URL("../../", import.meta.url));
const python = process.env.LANDING_FONT_PYTHON;
const work = mkdtempSync(join(tmpdir(), "tw-landing-font-"));
after(() => rmSync(work, { recursive: true, force: true }));
const run = async (args, cwd = root) => (await promisify(execFile)(python, ["-B", ...args], { cwd, encoding: "utf8" })).stdout;

const FACTS = `
import json, sys
from fontTools.ttLib import TTFont
def facts(path):
    font = TTFont(path)
    return {"cmap": sorted(font.getBestCmap()), "names": [[r.nameID, str(r)] for r in font["name"].names if r.langID == 0x409]}
print(json.dumps([facts(p) for p in sys.argv[1:]]))
`;
/** Builds the font of the repository at `source` into its own folder. */
async function build(name, source = root) {
  const folder = join(work, name);
  mkdirSync(folder);
  await run([join(source, "scripts/landing-font-subset.py"), "--output", join(folder, "landing-sans.woff2")], source);
  return folder;
}
const font = (folder) => readFileSync(join(folder, "landing-sans.woff2"));
const tracked = join(root, "landing/assets");
/** A copy of the font's inputs in which one label of the links has another text. */
function withOtherLabel() {
  const copy = join(work, "source");
  for (const path of ["scripts/landing-font-subset.py", "scripts/landing-links.mjs", "scripts/site-links.mjs", "landing/ko", "web/src/assets"]) {
    mkdirSync(dirname(join(copy, path)), { recursive: true });
    cpSync(join(root, path), join(copy, path), { recursive: true });
  }
  mkdirSync(join(copy, "landing/assets"));
  const links = join(copy, "scripts/landing-links.mjs");
  const text = readFileSync(links, "utf8");
  assert.ok(text.includes('"이용 안내"'));
  writeFileSync(links, text.replace('"이용 안내"', '"이용 안내 뷁"'));
  return copy;
}

let folders;
let facts;
before(async () => {
  assert.ok(python, "Set LANDING_FONT_PYTHON to a Python with fonttools 4.60.2 and brotli 1.2.0");
  folders = await Promise.all([build("first"), build("second"), build("label", withOtherLabel())]);
  facts = JSON.parse(await run(["-c", FACTS, ...[...folders, tracked].map((folder) => join(folder, "landing-sans.woff2")), join(root, "web/src/assets/PretendardVariable.woff2")]));
});

test("the tools have the versions of the tracked font", async () => {
  assert.equal(await run(["-c", "import fontTools, brotli; print(fontTools.version, brotli.__version__)"]), "4.60.2 1.2.0\n");
});

test("two builds give the bytes of the tracked font", () => {
  assert.ok(font(folders[0]).equals(font(folders[1])), "The two builds differ");
  const [built, , , kept] = facts.map(({ cmap }) => cmap.length);
  assert.ok(font(folders[0]).equals(font(tracked)), `Rerun scripts/landing-font-subset.py: ${built} characters, the tracked font has ${kept}`);
});

test("the font covers the links that the release adds", () => {
  for (const { cmap } of [facts[0], facts[3]]) {
    for (const char of "도시별 날씨 가이드 이용 안내") assert.ok(cmap.includes(char.codePointAt(0)), char);
  }
  assert.ok(!facts[0].cmap.includes("뷁".codePointAt(0)));
  assert.ok(facts[2].cmap.includes("뷁".codePointAt(0)), "A character that only the linked form has");
});

test("the font has its own name and the original credits and license", () => {
  const [subset, original] = [facts[0], facts[4]].map(({ names }) => names);
  const reserved = subset.filter(([id, text]) => ![0, 7, 8, 9, 13, 14].includes(id) && /pretendard/i.test(text));
  assert.deepEqual(reserved, []);
  assert.deepEqual([...new Set(subset.filter(([id]) => [1, 16].includes(id)).map(([, text]) => text))], ["TW Landing Sans"]);
  // The English records. The tool leaves out their Korean translations, as it always has.
  const credits = (names) => names.filter(([id]) => [0, 7, 8, 9, 13, 14].includes(id));
  assert.ok(credits(original).length > 0);
  assert.deepEqual(credits(subset), credits(original));
  const license = readFileSync(join(root, "web/src/assets/Pretendard-OFL.txt"));
  for (const folder of [...folders, tracked]) assert.ok(readFileSync(join(folder, "landing-sans-OFL.txt")).equals(license));
});
