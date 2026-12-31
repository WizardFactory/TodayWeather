import assert from "node:assert/strict";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { mkdir, mkdtemp, readFile, readdir } from "node:fs/promises";
import { createServer } from "node:http";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import { buildSite, writeTree } from "../../landing/site/build.ts";
import { catalogKeys } from "../../landing/site/catalogs/index.ts";
import { checkTree } from "../../landing/site/check-tree.ts";
import { languages, type PageEntry } from "../../landing/site/manifest.ts";
import { cityIndexPage } from "../../landing/site/templates/city-index.ts";
import { notFoundPage } from "../../landing/site/templates/not-found.ts";

const root = realpathSync(fileURLToPath(new URL("../../", import.meta.url)));
const reports = join(root, "reports");

// Resolve symlinks in the existing prefix before creating the destination.
function canonicalPath(path: string): string {
  try {
    return realpathSync(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return join(canonicalPath(dirname(path)), basename(path));
  }
}

function isWithin(parent: string, path: string): boolean {
  const offset = relative(parent, path);
  return offset !== ".." && !offset.startsWith(`..${sep}`) && !isAbsolute(offset);
}

function capturePath(path: string): string {
  const target = canonicalPath(resolve(path));
  if (isWithin(root, target)) {
    assert.ok(isWithin(reports, target), "Capture output inside this checkout must be under reports/");
  } else {
    for (let parent = target; dirname(parent) !== parent; parent = dirname(parent)) {
      assert.ok(!existsSync(join(parent, ".git")), "External capture output must be outside Git checkouts");
    }
  }
  return target;
}

const [output, ...extraArgs] = process.argv.slice(2);
assert.equal(extraArgs.length, 0, "Usage: tsx scripts/verification/landing-site-capture.mts [output-directory]");
const work = capturePath(join(reports, "verification", "landing-site"));
const requested = output ? capturePath(output) : undefined;
if (requested) {
  await mkdir(requested, { recursive: true });
  assert.equal((await readdir(requested)).length, 0, "Choose an empty capture directory");
}
await mkdir(work, { recursive: true });
const captures = requested ?? await mkdtemp(join(work, "captures-"));
const dist = await mkdtemp(join(work, "capture-tree-"));
const lastmod = "2026-12-13T00:00:00Z";
const cities = [
  ["ko", "seoul", "서울"], ["ko", "busan", "부산"], ["ko", "incheon", "인천"],
  ["en", "london", "London"], ["en", "new-york", "New York"], ["ja", "tokyo", "東京"],
] as const;
const cityPages: PageEntry[] = cities.map(([language, slug, name]) => ({
  address: `/${language}/weather/${slug}/`, language, kind: "city", title: name, description: name, lastmod,
  body: ({ escape }) => `<h1>${escape(name)}</h1>`,
}));
const links = cityPages.map(({ title, address }) => ({ name: title, address }));
const sections = [
  ["guide-index", "guide", "날씨 가이드", "Weather guides"],
  ["help", "help", "이용 안내", "Help"],
  ["about", "about", "서비스 소개", "About us"],
  ["updates", "updates", "업데이트 소식", "Updates"],
] as const;
const sectionPages: PageEntry[] = sections.flatMap(([kind, path, ko, en]) =>
  (["ko", "en"] as const).map((language) => {
    const title = language === "ko" ? ko : en;
    return { address: `/${language}/${path}/`, language, kind, title, description: title, lastmod,
      body: ({ escape }) => `<h1>${escape(title)}</h1>` };
  }),
);
const tree = buildSite({
  tokenStylesheet: readFileSync(join(root, "packages/design-tokens/generated/tokens.css"), "utf8"),
  siteStylesheet: readFileSync(join(root, "landing/site/styles/site.css"), "utf8"),
  providers: [() => [
    notFoundPage(), ...cityPages, ...sectionPages,
    ...languages.map((language) => cityIndexPage(language, links, lastmod)),
  ]],
});
assert.deepEqual(checkTree(tree, { catalogKeys }), []);
writeTree(tree, dist);
const server = createServer(async (request, response) => {
  const pathname = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
  const file = pathname.slice(1) + (pathname.endsWith("/") ? "index.html" : "");
  if (!tree.has(file)) {
    response.writeHead(404).end();
    return;
  }
  const type = file.endsWith(".css") ? "text/css" : "text/html";
  response.writeHead(200, { "Content-Type": `${type}; charset=utf-8` }).end(await readFile(join(dist, file)));
});

async function geometryAndContrast(page: import("@playwright/test").Page) {
  return page.evaluate<{
    width: number;
    scrollWidth: number;
    dark: boolean;
    minContrast: number;
    headerAboveContent: boolean;
    contentAboveFooter: boolean;
  }>(String.raw`(() => {
    const css = document.documentElement;
    const linear = (part) => part / 255 <= .04045 ? part / 255 / 12.92 : ((part / 255 + .055) / 1.055) ** 2.4;
    const luminance = (color) => {
      const values = color.match(/[\d.]+/g).map(Number);
      return .2126 * linear(values[0]) + .7152 * linear(values[1]) + .0722 * linear(values[2]);
    };
    const text = [...document.querySelectorAll("header a, main h1, main p, main a, footer p, footer a")];
    const ratios = text.map((node) => {
      let background = node;
      while (background.parentElement && getComputedStyle(background).backgroundColor === "rgba(0, 0, 0, 0)") {
        background = background.parentElement;
      }
      const colors = [luminance(getComputedStyle(node).color), luminance(getComputedStyle(background).backgroundColor)];
      return (Math.max(...colors) + .05) / (Math.min(...colors) + .05);
    });
    return {
      width: css.clientWidth,
      scrollWidth: css.scrollWidth,
      dark: matchMedia("(prefers-color-scheme: dark)").matches,
      minContrast: Math.min(...ratios),
      headerAboveContent: document.querySelector("header").getBoundingClientRect().bottom <= document.querySelector("main").getBoundingClientRect().top,
      contentAboveFooter: document.querySelector("main").getBoundingClientRect().bottom <= document.querySelector("footer").getBoundingClientRect().top,
    };
  })()`);
}

const browser = await chromium.launch({ args: ["--disable-background-networking"] });
try {
  await new Promise<void>((ready, fail) => {
    server.once("error", fail);
    server.listen(0, "127.0.0.1", ready);
  });
  const { port } = server.address() as { port: number };
  const origin = `http://127.0.0.1:${port}`;
  console.log(JSON.stringify({ chromium: browser.version(), origin, dist, captures }));
  for (const [width, height] of [[390, 720], [1280, 760]]) {
    for (const colorScheme of ["light", "dark"] as const) {
      const context = await browser.newContext({ colorScheme, viewport: { width, height } });
      await context.route("**/*", (route) => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
      const page = await context.newPage();
      for (const [name, address] of [["ko-index", "/ko/weather/"], ["en-index", "/en/weather/"], ["not-found", "/404.html"]]) {
        assert.equal((await page.goto(origin + address))?.status(), 200);
        await page.locator("main h1").waitFor();
        const metrics = await geometryAndContrast(page);
        assert.equal(metrics.width, width);
        assert.equal(metrics.scrollWidth, width);
        assert.equal(metrics.dark, colorScheme === "dark");
        assert.ok(metrics.headerAboveContent && metrics.contentAboveFooter);
        assert.ok(metrics.minContrast >= 4.5, `Contrast ${metrics.minContrast} at ${address}`);
        const file = `${name}-${width}-${colorScheme}.png`;
        await page.screenshot({ path: join(captures, file), fullPage: true });
        console.log(JSON.stringify({ file, ...metrics }));
      }
      await page.goto(origin + "/ko/weather/");
      await page.getByRole("link", { name: "English", exact: true }).click();
      await page.waitForURL(origin + "/en/weather/");
      await page.getByRole("link", { name: "London", exact: true }).click();
      await page.waitForURL(origin + "/en/weather/london/");
      await context.close();
    }
  }
} finally {
  await browser.close();
  await new Promise<void>((closed) => server.close(() => closed()));
}
