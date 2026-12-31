import { execFileSync } from "node:child_process";
import { isInstant } from "./manifest.ts";

export interface FinalTag {
  name: string;
  instant: string;
}

/** Dates read from the repository, so a page's `lastmod` never depends on the clock. */
export interface GitFacts {
  readonly sourceInstants: Readonly<Record<string, string>>;
  readonly finalTags: readonly FinalTag[];
}

const finalTag = /^(?:android|ios)\/v(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/;

function toUtc(value: string | undefined, source: string): string {
  if (value === undefined || !isInstant(value)) throw new Error(`Missing or invalid instant for ${source}`);
  return new Date(value).toISOString().replace(/\.\d{3}Z$/, "Z");
}

export function sortFinalTags(tags: readonly FinalTag[]): FinalTag[] {
  return tags.map(({ name, instant }) => {
    if (!finalTag.test(name)) throw new Error(`Not a final release tag: ${name}`);
    return { name, instant: toUtc(instant, name) };
  }).sort((first, second) =>
    Date.parse(second.instant) - Date.parse(first.instant) || (first.name < second.name ? -1 : Number(first.name > second.name)));
}

/** Keeps annotated `android|ios/vMAJOR.MINOR.PATCH` tags. A candidate or lightweight tag is not a release. */
export function selectFinalTags(tags: readonly { name: string; type: string; instant: string }[]): FinalTag[] {
  return sortFinalTags(tags.filter(({ name, type }) => type === "tag" && finalTag.test(name)));
}

export function latestInstant(facts: GitFacts | undefined, paths: readonly string[]): string {
  if (!facts) throw new Error("Content pages need Git facts");
  if (!paths.length) throw new Error("A content page needs at least one source file");
  return paths.map((path) => toUtc(facts.sourceInstants[path], path))
    .reduce((latest, instant) => Date.parse(instant) > Date.parse(latest) ? instant : latest);
}

export function collectGitFacts(root: string, paths: readonly string[]): GitFacts {
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  let shallow: string;
  try {
    shallow = git("rev-parse", "--is-shallow-repository");
  } catch (cause) {
    throw new Error(`Git history is unavailable in ${root}`, { cause });
  }
  if (shallow !== "false") throw new Error("A shallow clone gives wrong page dates. Fetch the full history and tags.");
  const sourceInstants = Object.fromEntries(paths.map((path) => {
    const instant = git("log", "-1", "--format=%cI", "--", path);
    if (!instant) throw new Error(`No committed history for ${path}`);
    return [path, toUtc(instant, path)];
  }));
  const tags = git("for-each-ref", "--format=%(refname:strip=2)%09%(objecttype)%09%(taggerdate:iso-strict)", "refs/tags")
    .split("\n").filter(Boolean).map((line) => {
      const [name, type, instant = ""] = line.split("\t");
      return { name, type, instant };
    });
  return Object.freeze({
    sourceInstants: Object.freeze(sourceInstants),
    finalTags: Object.freeze(selectFinalTags(tags)),
  });
}
