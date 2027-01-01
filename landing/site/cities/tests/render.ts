import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { buildSite, writeTree } from "../../build.ts";
import { catalogKeys, webCatalogKeys } from "../../catalogs/index.ts";
import { checkTree } from "../../check-tree.ts";
import { contentSourcePaths } from "../../content-pages.ts";
import { collectGitFacts } from "../../git-facts.ts";
import { contentProviders, pageProviders } from "../../pages.ts";
import { cities } from "../policy.ts";
import { cityProvider } from "../provider.ts";
import { answerFor, viewsOf } from "./fixtures.ts";

// Writes the whole site with synthetic weather for offline checks and screenshots:
//   node --import tsx landing/site/cities/tests/render.ts <output-folder>
// Its result must never be published.

const root = realpathSync(fileURLToPath(new URL("../../../../", import.meta.url)));

/** `writeTree` empties its folder first, so only a new, an empty or an earlier render's folder is accepted. */
export function outputFolder(argument: string | undefined): string {
  if (!argument) throw new Error("Give an output folder");
  let existing = resolve(argument);
  const missing: string[] = [];
  while (!existsSync(existing)) {
    missing.unshift(existing.slice(dirname(existing).length).replace(/^[/\\]/, ""));
    existing = dirname(existing);
  }
  const folder = join(realpathSync(existing), ...missing);
  const within = (parent: string, path: string) => `${path}${sep}`.startsWith(parent.endsWith(sep) ? parent : `${parent}${sep}`);
  if (within(folder, root) || (within(root, folder) && !within(join(root, "reports"), folder))) {
    throw new Error("The output folder must be outside the repository or under its reports folder");
  }
  if (existsSync(folder)) {
    const files = readdirSync(folder);
    if (files.length && !files.includes("synthetic-weather.txt")) throw new Error("The output folder has other files");
  }
  return folder;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const folder = outputFolder(process.argv[2]);
  const read = (path: string) => readFileSync(join(root, path), "utf8");
  const marketingSitemap = read("landing/root/sitemap.xml");
  const tree = buildSite({
    providers: [...pageProviders, cityProvider(cities, viewsOf(cities.map((city) => [city, answerFor(city)]))), ...contentProviders],
    tokenStylesheet: read("packages/design-tokens/generated/tokens.css"),
    siteStylesheet: read("landing/site/styles/site.css"),
    marketingSitemap,
    gitFacts: collectGitFacts(root, contentSourcePaths),
  });
  const problems = checkTree(tree, { catalogKeys: [...catalogKeys, ...webCatalogKeys], marketingSitemap });
  if (problems.length) throw new Error(JSON.stringify(problems));
  // The mark is outside the checked tree. The publishing check rejects a file that the manifest doesn't list.
  writeTree(new Map([...tree, ["synthetic-weather.txt", Buffer.from("Synthetic weather for tests. Do not publish.\n")]]), folder);
  console.log(`${tree.size} files with synthetic weather in ${folder}`);
}
