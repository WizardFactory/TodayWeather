import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, it } from "vitest";
import { outputFolder } from "./render.ts";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
let folder: string;
beforeEach(() => { folder = realpathSync(mkdtempSync(join(tmpdir(), "render-"))); });
afterEach(() => rmSync(folder, { recursive: true }));

it("accepts a new, an empty and an earlier render's folder", () => {
  expect(outputFolder(folder)).toBe(folder);
  expect(outputFolder(join(folder, "a", "b"))).toBe(join(folder, "a", "b"));
  writeFileSync(join(folder, "synthetic-weather.txt"), "");
  expect(outputFolder(folder)).toBe(folder);
});

it("refuses a folder with other files", () => {
  writeFileSync(join(folder, "manifest.json"), "{}");
  expect(() => outputFolder(folder)).toThrow("other files");
});

it("refuses the repository, the built site and a link to them", () => {
  mkdirSync(join(folder, "in"));
  symlinkSync(root, join(folder, "in", "link"));
  for (const path of [undefined, "", "/", root, join(root, ".."), join(root, "site-dist"), join(root, "landing"),
    join(folder, "in", "link"), join(folder, "in", "link", "site-dist")]) {
    expect(() => outputFolder(path), String(path)).toThrow();
  }
});
