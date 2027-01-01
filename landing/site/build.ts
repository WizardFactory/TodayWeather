import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { catalogs } from "./catalogs/index.ts";
import { contentSourcePaths } from "./content-pages.ts";
import { collectGitFacts, type GitFacts } from "./git-facts.ts";
import { createManifest, pageFile, type PageEntry } from "./manifest.ts";
import { contentProviders, pageProviders } from "./pages.ts";
import { renderSitemap } from "./sitemap.ts";
import { structuredData } from "./structured-data.ts";
import { escapeHtml } from "./templates/escape.ts";
import { renderShell } from "./templates/shell.ts";

export type SiteTree = ReadonlyMap<string, Buffer>;

export interface BuildInputs {
  providers: readonly PageProvider[];
  tokenStylesheet: string;
  siteStylesheet: string;
  /** The text of `landing/root/sitemap.xml`, the checked list of the marketing pages. */
  marketingSitemap: string;
  /** Required when a content provider runs. */
  readonly gitFacts?: GitFacts;
}

export type PageProvider = (inputs: Readonly<BuildInputs>) => readonly PageEntry[];

function lineFeeds(text: string): string {
  return text.replace(/\r\n?/g, "\n");
}

export function buildSite(inputs: Readonly<BuildInputs>): SiteTree {
  const entries = inputs.providers.flatMap((provider) => provider(inputs));
  const manifest = createManifest(entries);
  const findEntry = new Map(entries.map((entry) => [entry.address, entry]));
  const tokenCss = lineFeeds(inputs.tokenStylesheet);
  const separator = tokenCss && !tokenCss.endsWith("\n") ? "\n" : "";
  const css = Buffer.from(tokenCss + separator + lineFeeds(inputs.siteStylesheet));
  const hash = createHash("sha256").update(css).digest("hex").slice(0, 12);
  const stylesheet = `site-assets/${hash}/site.css`;
  const tree = new Map<string, Buffer>();
  for (const page of manifest.pages) {
    const { language } = page;
    const catalog = catalogs[language];
    const entry = findEntry.get(page.address)!;
    const body = entry.body({ language, catalog, manifest, escape: escapeHtml });
    const html = renderShell(page, manifest, catalog, "/" + stylesheet, body, entry.main,
      structuredData(page, manifest, catalog, body, entry.faq));
    tree.set(pageFile(page.address), Buffer.from(lineFeeds(html)));
  }
  tree.set(stylesheet, css);
  tree.set("sitemap.xml", Buffer.from(renderSitemap(manifest, inputs.marketingSitemap)));
  tree.set("manifest.json", Buffer.from(JSON.stringify(manifest, null, 2) + "\n"));
  return tree;
}

export function writeTree(tree: SiteTree, dir: string): void {
  for (const file of tree.keys()) {
    if (file.includes("\\") || file.split("/").some((part) => !part || part === "." || part === "..")) {
      throw new Error(`Invalid tree path: ${file}`);
    }
  }
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  for (const [file, bytes] of tree) {
    const target = join(dir, file);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, bytes);
  }
}

export function readTree(dir: string): SiteTree {
  const tree = new Map<string, Buffer>();
  function readDirectory(directory: string) {
    const entries = readdirSync(directory, { withFileTypes: true });
    entries.sort((first, second) => first.name < second.name ? -1 : Number(first.name > second.name));
    for (const entry of entries) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) {
        readDirectory(path);
      } else if (entry.isFile()) {
        tree.set(relative(dir, path).split(sep).join("/"), readFileSync(path));
      } else {
        throw new Error(`Unsupported file in built tree: ${path}`);
      }
    }
  }
  readDirectory(dir);
  return tree;
}

async function buildSources(): Promise<void> {
  // Loaded here only: the city pages need installed packages, and buildSite is also imported without any.
  const { cityProviders } = await import("./cities/provider.ts");
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const tree = buildSite({
    providers: [...pageProviders, ...cityProviders, ...contentProviders],
    tokenStylesheet: readFileSync(join(root, "packages/design-tokens/generated/tokens.css"), "utf8"),
    siteStylesheet: readFileSync(join(root, "landing/site/styles/site.css"), "utf8"),
    marketingSitemap: readFileSync(join(root, "landing/root/sitemap.xml"), "utf8"),
    gitFacts: collectGitFacts(root, contentSourcePaths),
  });
  writeTree(tree, join(root, "site-dist"));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  void buildSources();
}
