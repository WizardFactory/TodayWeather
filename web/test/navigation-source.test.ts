import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

// AD-9: one navigation helper applies the clean-document rule; links and programmatic navigation use nothing else.
const SRC = join(import.meta.dirname, "../src");
const HELPER = "navigation.tsx";

function sources(dir = SRC): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.(ts|tsx)$/.test(entry.name) ? [path] : [];
  });
}

/** Router exports a module other than the helper may import: routing, route data and router setup only. */
const ALLOWED_ROUTER_IMPORTS = new Set([
  "Routes",
  "Route",
  "useParams",
  "useLocation",
  "useSearchParams",
  "useNavigationType",
  "createBrowserRouter",
  "RouterProvider",
]);

/**
 * Justified exceptions, each matched literally in one file. Anything else that navigates outside the helper fails.
 */
const EXCEPTIONS: { file: string; text: string; why: string }[] = [
  {
    file: "App.tsx",
    text: 'href="#main-content"',
    why: "Skip link: its click handler moves focus and prevents the fragment change, so the address never changes.",
  },
];

const PATTERNS: [RegExp, string][] = [
  [/\buseNavigate\b/, "useNavigate"],
  [/<Navigate\b/, "<Navigate>"],
  [/<(Link|NavLink)\b/, "<Link>/<NavLink>"],
  [/\bsetSearchParams\b/, "setSearchParams"],
  [/\[\s*\w+\s*,\s*\w+\s*\]\s*=\s*useSearchParams\(/, "a useSearchParams setter"],
  [/\blocation\.(assign|replace)\s*\(/, "location.assign/replace"],
  [/\blocation\.href\s*=/, "location.href ="],
  [/\bhistory\.(pushState|replaceState|go|back|forward)\s*\(/, "history navigation"],
  [/\bhref=["'{`]+[/#]/, "an in-app href"],
];

describe("navigation helper source check (AD-9)", () => {
  const files = sources().filter((f) => relative(SRC, f) !== HELPER);

  it("AD-9 only the navigation helper imports the router's navigation functions", () => {
    const found: string[] = [];
    for (const file of files) {
      const text = readFileSync(file, "utf8");
      for (const match of text.matchAll(
        /import\s*(?:type\s*)?\{([^}]*)\}\s*from\s*["']react-router(?:-dom)?["']/g,
      ))
        for (const name of match[1].split(",").map((n) => n.trim().split(/\s+as\s+/)[0]))
          if (name && !ALLOWED_ROUTER_IMPORTS.has(name))
            found.push(`${relative(SRC, file)}: imports ${name}`);
    }
    expect(found).toEqual([]);
  });

  it("AD-9 links and programmatic navigation outside the helper are listed exceptions only", () => {
    const found: string[] = [];
    for (const file of files) {
      const name = relative(SRC, file);
      let text = readFileSync(file, "utf8");
      for (const e of EXCEPTIONS)
        if (e.file === name) text = text.split(e.text).join("");
      text.split("\n").forEach((line, i) => {
        for (const [pattern, label] of PATTERNS)
          if (pattern.test(line)) found.push(`${name}:${i + 1} ${label}: ${line.trim()}`);
      });
    }
    expect(found).toEqual([]);
  });

  it("AD-9 every listed exception still exists", () => {
    for (const e of EXCEPTIONS)
      expect(readFileSync(join(SRC, e.file), "utf8"), e.why).toContain(e.text);
  });

  it("AD-9 the helper is the module that navigates", () => {
    const helper = readFileSync(join(SRC, HELPER), "utf8");
    expect(helper).toMatch(/useNavigate/);
    expect(helper).toMatch(/location\.replace\(/);
    expect(helper).toMatch(/location\.assign\(/);
  });
});
