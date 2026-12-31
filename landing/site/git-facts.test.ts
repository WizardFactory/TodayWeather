import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { collectGitFacts, latestInstant, selectFinalTags } from "./git-facts.ts";

let root: string;
const git = (args: string[], date = "2026-12-01T00:00:00Z", cwd = root) => execFileSync("git", args, {
  cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
  env: {
    PATH: process.env.PATH, HOME: root, GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "Test", GIT_AUTHOR_EMAIL: "test@example.invalid", GIT_AUTHOR_DATE: date,
    GIT_COMMITTER_NAME: "Test", GIT_COMMITTER_EMAIL: "test@example.invalid", GIT_COMMITTER_DATE: date,
  },
});
const commit = (path: string, text: string, date: string) => {
  writeFileSync(join(root, path), text);
  git(["add", path]);
  git(["commit", "-qm", path], date);
};

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "todayweather-git-facts-"));
  git(["init", "-q", "-b", "main"]);
  mkdirSync(join(root, "content"));
  commit("content/a.ts", "a", "2026-12-01T09:00:00+09:00");
  commit("content/b.ts", "b", "2026-12-02T00:00:00Z");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("collectGitFacts", () => {
  it("reads each source's last commit and only the annotated final tags", () => {
    git(["tag", "-a", "android/v2.1.0", "-m", "final"], "2026-12-03T05:55:19+09:00");
    git(["tag", "-a", "ios/v2.1.0", "-m", "final"], "2026-12-03T05:57:27+09:00");
    git(["tag", "-a", "ios/v2.2.0-rc.1", "-m", "candidate"], "2026-12-04T00:00:00Z");
    git(["tag", "-a", "web/v3.0.0", "-m", "other"], "2026-12-05T00:00:00Z");
    git(["tag", "android/v9.0.0"]);
    const facts = collectGitFacts(root, ["content/a.ts", "content/b.ts"]);
    expect(facts.sourceInstants).toEqual({
      "content/a.ts": "2026-12-01T00:00:00Z",
      "content/b.ts": "2026-12-02T00:00:00Z",
    });
    expect(facts.finalTags).toEqual([
      { name: "ios/v2.1.0", instant: "2026-12-02T20:57:27Z" },
      { name: "android/v2.1.0", instant: "2026-12-02T20:55:19Z" },
    ]);
    expect(Object.isFrozen(facts)).toBe(true);
    expect(Object.isFrozen(facts.sourceInstants)).toBe(true);
    expect(Object.isFrozen(facts.finalTags)).toBe(true);
  });

  it("fails for a source without a commit and names it", () => {
    writeFileSync(join(root, "content/new.ts"), "new");
    expect(() => collectGitFacts(root, ["content/a.ts", "content/new.ts"])).toThrow(/committed history.*content\/new\.ts/i);
  });

  it("fails for a shallow clone, whose dates would be wrong", () => {
    const shallow = join(root, "shallow");
    git(["clone", "-q", "--depth", "1", `file://${root}`, shallow]);
    expect(() => collectGitFacts(shallow, ["content/a.ts"])).toThrow(/shallow/i);
  });

  it("fails outside a Git repository", () => {
    const archive = mkdtempSync(join(tmpdir(), "todayweather-archive-"));
    try {
      expect(() => collectGitFacts(archive, ["content/a.ts"])).toThrow(/git history/i);
    } finally {
      rmSync(archive, { recursive: true, force: true });
    }
  });
});

describe("selectFinalTags", () => {
  const tag = (name: string, instant = "2026-12-01T00:00:00Z", type = "tag") => ({ name, type, instant });

  it("ignores candidates, lightweight tags and unrelated names", () => {
    expect(selectFinalTags([
      tag("android/v2.0.0"), tag("android/v2.0.0-rc.1"), tag("ios/v2.0"), tag("ios/v2.0.0.1"), tag("ios/v02.0.0"),
      tag("ios/v2.0.0", "", "commit"), tag("server/v2.0.0"), tag("x/ios/v2.0.0"), tag("ios/v2.0.0 "),
    ]).map(({ name }) => name)).toEqual(["android/v2.0.0"]);
  });

  it("sorts by tagger instant across offsets, newest first, then by name", () => {
    expect(selectFinalTags([
      tag("ios/v1.0.0", "2026-12-01T00:00:00Z"), tag("android/v1.0.0", "2026-12-01T09:00:00+09:00"),
      tag("android/v1.0.1", "2026-12-01T08:00:00+09:00"), tag("ios/v1.0.1", "2026-12-01T00:30:00Z"),
    ])).toEqual([
      { name: "ios/v1.0.1", instant: "2026-12-01T00:30:00Z" },
      { name: "android/v1.0.0", instant: "2026-12-01T00:00:00Z" },
      { name: "ios/v1.0.0", instant: "2026-12-01T00:00:00Z" },
      { name: "android/v1.0.1", instant: "2026-11-30T23:00:00Z" },
    ]);
  });

  it("rejects a final annotated tag without a usable tagger instant", () => {
    expect(() => selectFinalTags([tag("ios/v2.0.0", "")])).toThrow(/ios\/v2\.0\.0/);
    expect(() => selectFinalTags([tag("ios/v2.0.0", "2026-02-30T00:00:00Z")])).toThrow(/ios\/v2\.0\.0/);
  });
});

describe("latestInstant", () => {
  const facts = {
    sourceInstants: { "a.ts": "2026-12-01T09:00:00+09:00", "b.ts": "2026-12-01T00:30:00Z", "bad.ts": "yesterday" },
    finalTags: [],
  };

  it("compares instants, not their text", () => {
    expect(latestInstant(facts, ["a.ts", "b.ts"])).toBe("2026-12-01T00:30:00Z");
    expect(latestInstant(facts, ["a.ts"])).toBe("2026-12-01T00:00:00Z");
  });

  it("rejects absent facts, a missing path, a malformed instant and an empty list", () => {
    expect(() => latestInstant(undefined, ["a.ts"])).toThrow(/git facts/i);
    expect(() => latestInstant(facts, ["a.ts", "c.ts"])).toThrow(/c\.ts/);
    expect(() => latestInstant(facts, ["bad.ts"])).toThrow(/bad\.ts/);
    expect(() => latestInstant(facts, [])).toThrow(/source/i);
  });
});
