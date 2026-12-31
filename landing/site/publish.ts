import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { linkedPages } from "../../scripts/landing-links.mjs";
import { buildSite, type BuildInputs, type SiteTree } from "./build.ts";
import { catalogKeys, webCatalogKeys } from "./catalogs/index.ts";
import { checkTree } from "./check-tree.ts";
import { decideCity, storedWeather, type CityOutcome, type StoredAnswer } from "./cities/answer.ts";
import { fetchAnswers, type Transport } from "./cities/fetch.ts";
import { cityAddress } from "./cities/page.ts";
import { cities as cityList, CityError, releasePolicy, requestDigest, siteRequest, type City, type SitePolicy } from "./cities/policy.ts";
import { cityProvider } from "./cities/provider.ts";
import type { CityView } from "./cities/weather.ts";
import { contentSourcePaths } from "./content-pages.ts";
import { collectGitFacts } from "./git-facts.ts";
import { pageFile, type SiteManifest } from "./manifest.ts";
import { contentProviders, pageProviders } from "./pages.ts";
import { isPublicKey, isStateKey, publicHeaders, publicPrefixes, statePrefixes, weatherPrefixes } from "./publish-keys.ts";
import { airRefusal, pageProof, readPublishedPage, selectionRefusal, type PageProof, type PublishedPage } from "./published-page.ts";
import { awsRunner, limitStore, s3Store, type ObjectInfo, type ObjectStore, type Runner } from "./stores.ts";

/**
 * One run of the hourly job (specs/issue-3452.md, "Hourly publication"). It reads
 * what is public and what is stored, refuses air that may not stay, renders the
 * whole site, checks it, and only then writes, in a fixed order. It deletes nothing.
 */

export interface SiteSources extends Omit<BuildInputs, "providers"> {
  /**
   * The marketing pages by address, in the form that the manual release links with. The run only checks the way to
   * its pages with them. It publishes none of them, and what is public now can still be the form without links.
   */
  marketingPages: ReadonlyMap<string, string>;
}

export interface Publication {
  /** The landing bucket. */
  site: ObjectStore;
  /** The private bucket with the stored answers and the run summaries. */
  state: ObjectStore;
  transport: Transport;
  clock(): number;
  commit(): string;
  sources(): Promise<SiteSources>;
  policy: SitePolicy;
  cities: readonly City[];
  /** Lines for the build log. They name no value of an answer. */
  log(line: string): void;
}

interface CitySummary {
  city: string;
  outcome: CityOutcome["status"];
  dataTime: string | null;
}

export interface RunSummary {
  startedAt: string;
  endedAt: string;
  commit: string | null;
  cities: CitySummary[];
  written: { key: string; at: string }[];
}

/** A reason to stop whose text may stand in the log. */
class RunError extends Error {}

const maxReads = 8;
const maxAgeMs = 6 * 3_600_000;
const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const iso = (ms: number) => new Date(ms).toISOString();
const messageOf = (error: unknown) => (error instanceof Error ? error.message : "unknown error");

async function mapLimited<T, R>(items: readonly T[], use: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = [];
  const queue = items.entries();
  await Promise.all(Array.from({ length: maxReads }, async () => {
    for (const [index, item] of queue) results[index] = await use(item);
  }));
  return results;
}

/** Gives an error of a step that has seen no answer yet the name of that step. Its text may stand in the log. */
async function step<T>(name: string, run: () => T | Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    throw new RunError(`${name}: ${messageOf(error)}`);
  }
}

interface Published {
  /** Every object under the weather prefixes other than an index, by key. */
  pages: Map<string, ObjectInfo & { bytes: Buffer; page: PublishedPage }>;
  /** The recorded digest and headers of every other object that this run may replace. */
  others: Map<string, ObjectInfo>;
}

async function readPublished(site: ObjectStore, own: ReadonlySet<string>): Promise<Published> {
  const keys = [...new Set((await mapLimited(publicPrefixes, (prefix) => site.list(prefix))).flat())];
  const isCityPage = (key: string) => weatherPrefixes.some((prefix) => key.startsWith(prefix) && key !== `${prefix}index.html`);
  const pages = await mapLimited(keys.filter(isCityPage), async (key) => {
    const object = await site.read(key);
    return [key, { ...object, page: readPublishedPage(object.bytes) }] as const;
  });
  const others = await mapLimited(keys.filter((key) => own.has(key)), async (key) => [key, await site.head(key)] as const);
  return { pages: new Map(pages), others: new Map(others) };
}

/** The stored answers by city, unchecked. An unreadable one counts as none. An access error stops the run. */
async function readStored(state: ObjectStore, cities: readonly City[]): Promise<Map<string, unknown>> {
  const keys = new Set(await state.list("answers/"));
  const stored = await mapLimited(cities.filter(({ slug }) => keys.has(answerKey(slug))), async ({ slug }) => {
    const { bytes } = await state.read(answerKey(slug));
    try {
      return [slug, JSON.parse(bytes.toString("utf8")) as unknown] as const;
    } catch {
      return [slug, undefined] as const;
    }
  });
  return new Map(stored);
}

const answerKey = (slug: string) => `answers/${slug}.json`;
const cityFile = (city: City) => pageFile(cityAddress(city));

/** Stops the run when a selected source has no valid permission or a public page has air that may not stay. */
function checkAir(pages: Published["pages"], { policy, cities }: Publication, now: number): void {
  const selection = selectionRefusal(policy, now);
  const byFile = new Map(cities.map((city) => [cityFile(city), city]));
  const refused = [...pages].flatMap(([key, { page }]) => {
    const reason = airRefusal(page, byFile.get(key), policy, now);
    return reason ? [`/${key.replace(/index\.html$/, "")} (${reason})`] : [];
  });
  if (selection || refused.length) {
    throw new RunError(`Withdraw the air first. ${[...(selection ? [selection] : []), ...refused].join("; ")}`);
  }
}

/** The files of a tree in the order they are written: stylesheet, pages, indexes, not-found page, sitemap. */
function writeOrder(tree: SiteTree): string[] {
  const { pages } = JSON.parse(tree.get("manifest.json")!.toString("utf8")) as SiteManifest;
  const files = (index: boolean) => pages
    .filter(({ kind }) => kind !== "not-found" && kind.endsWith("-index") === index).map(({ address }) => pageFile(address));
  const order = [...[...tree.keys()].filter((file) => file.startsWith("site-assets/")), ...files(false), ...files(true), "404.html", "sitemap.xml"];
  if (order.length !== tree.size - 1 || order.some((file) => !tree.has(file) || !isPublicKey(file))) throw new RunError("The tree has a file that the job may not write");
  return order;
}

/** The files to upload. Equal bytes are never written again, not even to repair a header. */
async function changedFiles(tree: SiteTree, { pages, others }: Published, { site, log }: Publication): Promise<string[]> {
  const changed: string[] = [];
  for (const file of writeOrder(tree)) {
    const bytes = tree.get(file)!;
    const digest = sha256(bytes);
    const object = pages.get(file) ?? others.get(file);
    if (file.startsWith("site-assets/") && object) {
      // Browsers keep this address for a year, so it can never get other bytes.
      const published = await step(`Read ${file}`, () => site.read(file));
      if (sha256(published.bytes) !== digest) throw new RunError(`The published stylesheet has other bytes: ${file}`);
    } else if (object?.sha256 !== digest) {
      changed.push(file);
      continue;
    }
    const { contentType, cacheControl } = publicHeaders(file);
    if (object.contentType !== contentType || object.cacheControl !== cacheControl) {
      log(`${file} is unchanged but has a wrong type or cache header. An operator has to repair it.`);
    }
  }
  return changed;
}

export async function publishSite(publication: Publication): Promise<boolean> {
  const { clock, policy, cities, log } = publication;
  const site = limitStore(publication.site, publicPrefixes, isPublicKey);
  const state = limitStore(publication.state, statePrefixes, isStateKey);
  const stores = { ...publication, site, state };
  const startedAt = iso(clock());
  const summary: RunSummary = { startedAt, endedAt: startedAt, commit: null, cities: [], written: [] };
  let ok = false;

  async function run(): Promise<void> {
    summary.commit = await step("Read the commit", publication.commit);
    const sources = await step("Read the sources", publication.sources);
    const build = (views: ReadonlyMap<string, CityView>) =>
      buildSite({ ...sources, providers: [...pageProviders, cityProvider(cities, views, policy), ...contentProviders] });
    const content = await step("Build the content pages", () => build(new Map()));

    const [stored, published] = await step("Read the published objects and stored answers", async () =>
      Promise.all([readStored(state, cities), readPublished(site, new Set(content.keys()))]));
    checkAir(published.pages, stores, clock());

    const requests = new Map(cities.map((city) => [city.slug, siteRequest(city, policy)]));
    const proofs = new Map(cities.flatMap((city): [string, PageProof][] => {
      const object = published.pages.get(cityFile(city));
      return object ? [[city.slug, pageProof(object.bytes, object.sha256, object.page, requestDigest(requests.get(city.slug)!), clock())]] : [];
    }));
    // No answer could be used for a city whose page is not verified, so it is not requested.
    const asked = cities.filter(({ slug }) => proofs.get(slug)?.verified !== false);
    const answers = await fetchAnswers(asked.map(({ slug }) => requests.get(slug)!), { transport: publication.transport });
    const fetched = new Map(asked.map(({ slug }, index) => [slug, answers[index]]));

    const now = clock();
    const views = new Map<string, CityView>();
    const copies: { city: City; copy: StoredAnswer }[] = [];
    for (const city of cities) {
      const { slug } = city;
      const proof = proofs.get(slug);
      const request = requests.get(slug)!;
      const outcome: CityOutcome = proof?.verified === false
        ? { status: "failed", failure: new CityError("published-page", `${cityAddress(city)} has to be replaced or withdrawn, ${proof.reason}`) }
        : decideCity({ request, policy, now, fetched: fetched.get(slug)!, stored: stored.get(slug), publishedAt: proof?.floor });
      const view = "view" in outcome ? outcome.view : undefined;
      if (view) views.set(slug, view);
      const copy = outcome.status === "accepted" ? storedWeather(outcome.view, request, policy, now) : undefined;
      if (copy) copies.push({ city, copy });
      summary.cities.push({ city: slug, outcome: outcome.status, dataTime: view?.weather.observedAt ?? null });
      if (outcome.status === "absent") log(`${slug} is absent: its answer is older than its page`);
      if ("failure" in outcome && outcome.failure) log(`${slug} ${outcome.status === "stored" ? "uses its stored answer" : "failed"}: ${outcome.failure.reason}, ${outcome.failure.message}`);
      if ("fault" in outcome && outcome.fault) log(`${slug}: ${outcome.fault}`);
    }

    const tree = build(views);
    const problems = checkTree(tree, {
      catalogKeys: [...catalogKeys, ...webCatalogKeys], marketingSitemap: sources.marketingSitemap,
      marketingPages: sources.marketingPages, airGrants: Object.values(policy.air),
      cityRequests: new Map(cities.map((city) => [cityAddress(city), requestDigest(requests.get(city.slug)!)])),
    });
    if (problems.length) throw new RunError(`The tree fails its checks. ${problems.map(({ address, rule }) => `${address} (${rule})`).join(", ")}`);
    const changed = await changedFiles(tree, published, stores);

    // Time has passed since the first check, and a permission ends at an instant.
    checkAir(published.pages, stores, clock());
    const write = async (store: ObjectStore, key: string, bytes: Buffer, headers: { contentType: string; cacheControl?: string }) => {
      await step(`Write ${key}`, () => store.write(key, bytes, { ...headers, sha256: sha256(bytes) }));
      summary.written.push({ key, at: iso(clock()) });
    };
    for (const { city, copy } of copies) {
      if (!storedWeather({ weather: copy.weather }, requests.get(city.slug)!, policy, clock())) continue;
      await write(state, answerKey(city.slug), Buffer.from(`${JSON.stringify(copy)}\n`), { contentType: "application/json" });
    }
    for (const file of changed) await write(site, file, tree.get(file)!, publicHeaders(file));

    const checkedAt = clock();
    const stale = summary.cities.filter(({ dataTime }) => dataTime === null || checkedAt - Date.parse(dataTime) > maxAgeMs);
    if (stale.length) throw new RunError(`Published, but these cities have no page of this run or are older than six hours: ${stale.map(({ city }) => city).join(", ")}`);
  }

  try {
    await run();
    ok = true;
  } catch (error) {
    // Only a RunError has a text that was chosen for the log.
    log(`The run failed. ${error instanceof RunError ? error.message : `Unexpected ${error instanceof Error ? error.name : "error"}`}`);
  }
  try {
    summary.endedAt = iso(clock());
    const bytes = Buffer.from(`${JSON.stringify(summary, null, 2)}\n`);
    const key = `runs/${startedAt.replaceAll(":", "-")}-${summary.commit?.slice(0, 12) ?? "unknown"}.json`;
    await state.write(key, bytes, { contentType: "application/json", sha256: sha256(bytes) });
  } catch (error) {
    log(`The run summary was not written. ${messageOf(error)}`);
    return false;
  }
  const count = (outcome: string) => summary.cities.filter((city) => city.outcome === outcome).length;
  log(`${ok ? "Finished" : "Failed"}: ${count("accepted")} accepted, ${count("stored")} stored, ${count("failed")} failed, ${count("absent")} absent, ${summary.written.length} objects written`);
  return ok;
}

/** The sources of a checkout with its full history. Writes the generated design tokens first. */
export function checkoutSources(root: string): SiteSources {
  const read = (path: string) => readFileSync(join(root, path), "utf8");
  execFileSync(process.execPath, [join(root, "packages/design-tokens/generate.mjs")], { cwd: root, stdio: "ignore" });
  return {
    tokenStylesheet: read("packages/design-tokens/generated/tokens.css"),
    siteStylesheet: read("landing/site/styles/site.css"),
    marketingSitemap: read("landing/root/sitemap.xml"),
    marketingPages: linkedPages(read),
    gitFacts: collectGitFacts(root, contentSourcePaths),
  };
}

export interface JobContext {
  env: Readonly<Record<string, string | undefined>>;
  root: string;
  run: Runner;
  transport: Transport;
  clock(): number;
  log(line: string): void;
}

/** The job with the repository's sources and policy. The two bucket names are its only settings. */
export function publishFromCheckout({ env, root, run, transport, clock, log }: JobContext): Promise<boolean> {
  return publishSite({
    site: s3Store(env.LANDING_BUCKET, run),
    state: s3Store(env.STATE_BUCKET, run),
    transport, clock, log,
    policy: releasePolicy,
    cities: cityList,
    commit: () => {
      const commit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
      if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error("HEAD is not a commit");
      return commit;
    },
    // Here and not in package.json, so a failure still has a summary.
    sources: async () => checkoutSources(root),
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  void publishFromCheckout({
    env: process.env,
    root: fileURLToPath(new URL("../../", import.meta.url)),
    run: awsRunner(),
    transport: fetch,
    clock: Date.now,
    log: (line) => console.log(line),
  }).then((ok) => { process.exitCode = ok ? 0 : 1; });
}
