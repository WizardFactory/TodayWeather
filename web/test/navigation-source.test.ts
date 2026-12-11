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
    text: "href={GOOGLE_ADS_SETTINGS}",
    why: "The Google Ads Settings link has a fixed external target.",
  },
  {
    file: "App.tsx",
    text: "href={policyUrl(locale)}",
    why: "The privacy policy link targets a fixed list of paths on the separate landing origin.",
  },
  {
    file: "App.tsx",
    text: 'href="#main-content"',
    why: "Skip link: its click handler moves focus and prevents the fragment change, so the address never changes.",
  },
  {
    file: "App.tsx",
    text: "<a href={href}>",
    why: "The 'Open in app' link: appOpenHref only returns link.todayweather.ai or intent:// targets, never this app.",
  },
  {
    file: "App.tsx",
    text: "href={b.imageUrl}",
    why: "A KMA warning image on an external host (https only), opened in a new tab.",
  },
  {
    file: "App.tsx",
    text: "a.href = url;",
    why: "The backup download: a blob: URL on a detached anchor with `download`, not a navigation.",
  },
];

// CODEX-3285-11: also a router instance's navigate, dynamic or assigned hrefs and window.open.
const PATTERNS: [RegExp, string][] = [
  [/\buseNavigate\b/, "useNavigate"],
  [/<Navigate\b/, "<Navigate>"],
  [/<(Link|NavLink)\b/, "<Link>/<NavLink>"],
  [/\bsetSearchParams\b/, "setSearchParams"],
  [/\[\s*\w+\s*,\s*\w+\s*\]\s*=\s*useSearchParams\(/, "a useSearchParams setter"],
  [/\.navigate\s*\(/, "router.navigate"],
  [/\blocation\.(assign|replace)\s*\(/, "location.assign/replace"],
  [/\.href\s*=(?!=)/, "an assigned href"],
  [/\bhistory\.(pushState|replaceState|go|back|forward)\s*\(/, "history navigation"],
  [/\bhref=["'`]?[/#]/, "an in-app href"],
  [/\bhref=\{/, "a dynamic href"],
  [/\bwindow\.open\s*\(/, "window.open"],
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

  it("CODEX-3285-11 the patterns catch the ways around the helper", () => {
    const flagged = (line: string) => PATTERNS.some(([pattern]) => pattern.test(line));
    for (const line of [
      "router.navigate('/weather/p_0_0/hourly')",
      "void router.navigate(to, { replace: true })",
      "<a href={'/weather/' + id}>",
      "<a href={`/air/${id}`}>",
      "<a href={target}>",
      'location.href = "/loc?lat=1&lon=2"',
      "window.location.href = next",
      'window.open("/settings")',
      '<a href="/locations">',
      "<a href='#x'>",
    ])
      expect(flagged(line), line).toBe(true);
    for (const line of ['<a href="https://www.weather.go.kr/">', "if (a.href === b) {}"])
      expect(flagged(line), line).toBe(false);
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
