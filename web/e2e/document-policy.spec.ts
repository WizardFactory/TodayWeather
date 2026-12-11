/**
 * Document policy cases of #3277 WA-2 (specs/issue-3277.md, "Content security
 * policy"). They run in Chromium, WebKit and Firefox (CS-5). Each test serves
 * its own copy of an artifact with scripts/web-static-preview.mjs on a free
 * port, in the header state under test, so the shared preview on port 4174
 * is not involved. Violations are read from the `securitypolicyviolation`
 * event, which all three browsers fire (their console texts differ).
 */
import { test, expect } from "@playwright/test";
import type { BrowserContext, Page } from "@playwright/test";
import {
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { startStaticPreview } from "../../scripts/web-static-preview.mjs";
import { readDocument } from "../../scripts/web-csp.mjs";
import { DIST } from "./artifact";

const API = "https://todayweather.wizardfactory.net";
const OTHER = "https://other.example.test";
const DARK = JSON.stringify({
  version: 1,
  appearance: "dark",
  heroStyle: "plain",
  textScale: 1,
  motion: false,
});

type Preview = { url: string; close: () => Promise<void> };
let previews: Preview[] = [];
const dirs: string[] = [];
test.afterEach(async () => {
  await Promise.all(previews.map((p) => p.close()));
  previews = [];
  for (const dir of dirs.splice(0))
    rmSync(dir, { recursive: true, force: true });
});
const serve = async (options: {
  root?: string;
  state?: string;
  hashes?: string[];
}) => {
  const preview: Preview = await startStaticPreview({ port: 0, ...options });
  previews.push(preview);
  return preview;
};
/** A writable copy of an artifact directory. */
const copy = (source: string) => {
  const dir = mkdtempSync(join(tmpdir(), "tw-policy-"));
  dirs.push(dir);
  cpSync(source, dir, { recursive: true });
  return dir;
};

/**
 * Records violations and keeps every request inside the test: the public API
 * and the other origin are aborted, and the requests to the other origin that
 * reach the network are counted.
 */
async function guard(context: BrowserContext) {
  const violations: string[] = [];
  const escaped: string[] = [];
  await context.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (e) =>
      console.log(`CSP-VIOLATION ${e.effectiveDirective} ${e.blockedURI}`),
    );
    addEventListener("DOMContentLoaded", () => {
      (window as unknown as Record<string, unknown>).__appearanceAtParse =
        document.documentElement.dataset.resolvedAppearance ?? null;
    });
  });
  await context.route(API + "/**", (route) => route.abort());
  await context.route(OTHER + "/**", (route) => {
    escaped.push(route.request().url());
    return route.abort();
  });
  const watch = (page: Page) =>
    page.on("console", (m) => {
      if (m.text().startsWith("CSP-VIOLATION "))
        violations.push(m.text().slice(14));
    });
  context.on("page", watch);
  return { violations, escaped };
}

const dist = DIST;
const builtBootstrapHash = () =>
  readDocument(readFileSync(join(dist, "index.html"), "utf8")).bootstrapHash;

test("CS-1: the built index.html carries the policy first and one hashed bootstrap", () => {
  const html = readFileSync(join(dist, "index.html"), "utf8");
  expect(html).toMatch(
    /<head><meta charset="UTF-8"\/><meta http-equiv="Content-Security-Policy" content="/,
  );
  const document = readDocument(html);
  expect(document).toMatchObject({ kind: "ad-free", problems: [] });
  expect(html.match(/<script\b/g)).toHaveLength(1);
  expect(
    readFileSync(join(dist, document.entry), "utf8").length,
  ).toBeGreaterThan(0);
  // /theme.js stays a served and precached file for rollback targets (CS-2).
  expect(readFileSync(join(dist, "theme.js"), "utf8")).toBe(
    readFileSync("web/public/theme.js", "utf8"),
  );
  expect(readFileSync(join(dist, "sw.js"), "utf8")).toContain('"/theme.js"');
});

for (const state of ["bridge", "reduced"] as const)
  test.describe(`ad-free build under the ${state} header (CS-3, CS-5)`, () => {
    test("the bootstrap applies the appearance before the entry runs, and a lazy language chunk loads", async ({
      browser,
    }) => {
      const preview = await serve({ state });
      const context = await browser.newContext({ locale: "en-US" });
      const { violations } = await guard(context);
      await context.addInitScript((display) => {
        if (!sessionStorage.getItem("seeded")) {
          localStorage.setItem("tw.web.v1.display", display);
          sessionStorage.setItem("seeded", "1");
        }
      }, DARK);
      const page = await context.newPage();
      const chunks: string[] = [];
      page.on("request", (r) => {
        if (/\/assets\/en-[^/]+\.js$/.test(r.url())) chunks.push(r.url());
      });
      await page.goto(preview.url + "/settings");
      await expect(
        page.getByRole("heading", { name: "Settings", level: 1 }),
      ).toBeVisible();
      await expect(page.locator("html")).toHaveAttribute("lang", "en");
      await expect(page.locator("html")).toHaveAttribute(
        "data-resolved-appearance",
        "dark",
      );
      // Applied by the bootstrap while parsing, before the entry module ran.
      expect(
        await page.evaluate(() => (window as any).__appearanceAtParse),
      ).toBe("dark");
      expect(chunks).toHaveLength(1);
      expect(violations).toEqual([]);
      await context.close();
    });

    test("the service worker installs, controls a reload and starts the app offline", async ({
      browser,
    }) => {
      const preview = await serve({ state });
      const context = await browser.newContext();
      const { violations } = await guard(context);
      const page = await context.newPage();
      await page.goto(preview.url + "/settings");
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await page.evaluate(() => navigator.serviceWorker.ready);
      await page.reload();
      await page.waitForFunction(() => !!navigator.serviceWorker.controller);
      // Offline: the server is gone, the worker answers with its cached
      // shell and the header stored with it (CS-11).
      await preview.close();
      previews = previews.filter((p) => p !== preview);
      await page.goto(preview.url + "/help");
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      expect(violations).toEqual([]);
      await context.close();
    });

    test("parser-inserted and unhashed inline scripts, and a frame, image or connection to another origin are blocked", async ({
      browser,
    }) => {
      const root = copy(dist);
      const index = join(root, "index.html");
      writeFileSync(join(root, "assets/probe.js"), "window.__probe = 1;");
      writeFileSync(
        index,
        readFileSync(index, "utf8").replace(
          "</head>",
          '<script src="/assets/probe.js"></script><script>window.__inline = 1;</script></head>',
        ),
      );
      const preview = await serve({
        root,
        state,
        hashes: state === "bridge" ? [builtBootstrapHash()] : undefined,
      });
      const context = await browser.newContext();
      const { violations, escaped } = await guard(context);
      const page = await context.newPage();
      await page.goto(preview.url + "/settings");
      // The hashed bootstrap and the module graph it starts still run.
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      expect(
        await page.evaluate(() => [
          (window as any).__probe,
          (window as any).__inline,
        ]),
      ).toEqual([undefined, undefined]);
      await page.evaluate((other) => {
        fetch(other + "/connect").catch(() => undefined);
        new Image().src = other + "/image.png";
        const frame = document.createElement("iframe");
        frame.src = other + "/frame.html";
        document.body.append(frame);
      }, OTHER);
      const directive = (name: string) =>
        violations.some((v) => v.split(" ")[0] === name);
      await expect
        .poll(() =>
          ["connect-src", "img-src", "frame-src"].filter((d) => !directive(d)),
        )
        .toEqual([]);
      // The parser-inserted script and the inline script without the hash
      // (under the bridge header the inline one is reported by both policies).
      const scripts = violations.filter((v) => v.startsWith("script-src"));
      expect(scripts.some((v) => v.endsWith("/assets/probe.js"))).toBe(true);
      expect(scripts.some((v) => v.endsWith(" inline"))).toBe(true);
      expect(
        scripts.every(
          (v) => v.endsWith("/assets/probe.js") || v.endsWith(" inline"),
        ),
      ).toBe(true);
      expect(escaped).toEqual([]);
      await context.close();
    });
  });

test("CODEX-3283-1: under the reduced header a changed data-entry cannot load a module from another origin", async ({
  browser,
}) => {
  const root = copy(dist);
  const index = join(root, "index.html");
  const built = readFileSync(index, "utf8");
  const entry = readDocument(built).entry;
  for (const changed of [`${OTHER}${entry}`, `//other.example.test${entry}`]) {
    // The attribute is outside the hashed text, so the bootstrap still runs.
    writeFileSync(
      index,
      built.replace(`data-entry="${entry}"`, `data-entry="${changed}"`),
    );
    const preview = await serve({ root, state: "reduced" });
    const context = await browser.newContext();
    const { escaped } = await guard(context);
    const page = await context.newPage();
    const requested: string[] = [];
    page.on("request", (r) => requested.push(r.url()));
    await page.goto(preview.url + "/settings");
    await page.waitForLoadState("load");
    // The bootstrap ran (appearance applied) but loaded no entry at all.
    await expect(page.locator("html")).toHaveAttribute(
      "data-resolved-appearance",
      /light|dark/,
    );
    await page.waitForTimeout(300);
    expect(escaped, changed).toEqual([]);
    expect(
      requested.filter((u) => !u.startsWith(preview.url)),
      changed,
    ).toEqual([]);
    expect(
      requested.some((u) => u.endsWith(".js")),
      changed,
    ).toBe(false);
    expect(await page.locator("#root").innerHTML()).toBe("");
    await context.close();
  }
});

test("a frozen pre-change shell behind the bridge header loads /theme.js, installs its worker and starts offline (CS-6)", async ({
  browser,
}) => {
  const preview = await serve({
    root: "web/e2e/pre-policy-shell",
    state: "bridge",
    hashes: [builtBootstrapHash()],
  });
  const context = await browser.newContext();
  const { violations } = await guard(context);
  await context.addInitScript((display) => {
    localStorage.setItem("tw.web.v1.display", display);
  }, DARK);
  const page = await context.newPage();
  await page.goto(preview.url + "/weather/seoul/hourly");
  await expect(page.locator("#started")).toHaveText("started dark");
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await preview.close();
  previews = previews.filter((p) => p !== preview);
  await page.goto(preview.url + "/air/seoul");
  await expect(page.locator("#started")).toHaveText("started dark");
  expect(violations).toEqual([]);
  await context.close();
});
