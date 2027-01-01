import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { linkedPages } from "../../../../scripts/landing-links.mjs";
import { contentSourcePaths } from "../../content-pages.ts";
import { publishSite, type SiteSources } from "../../publish.ts";
import type { ObjectInfo, ObjectStore, WriteOptions } from "../../stores.ts";
import { requestUrl } from "../fetch.ts";
import { releasePolicy, siteRequest, type City, type SitePolicy } from "../policy.ts";
import { answerFor, marketingSitemap, type Answer } from "./fixtures.ts";

// Test inputs only: a publication with two stores in memory and answers given by the test.

export const sha256 = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");

export class MemoryStore implements ObjectStore {
  readonly objects = new Map<string, ObjectInfo & { bytes: Buffer }>();
  /** Every call in its order, such as `write sitemap.xml`. */
  readonly calls: string[] = [];
  /** Calls that fail, as they stand in `calls`. */
  readonly broken = new Set<string>();

  private record(call: string) {
    this.calls.push(call);
    if (this.broken.has(call)) throw new Error("AWS call failed (AccessDenied)");
  }
  async list(prefix: string) {
    this.record(`list ${prefix}`);
    return [...this.objects.keys()].filter((key) => key.startsWith(prefix));
  }
  async head(key: string) {
    this.record(`head ${key}`);
    const { bytes: _bytes, ...info } = this.get(key);
    return info;
  }
  async read(key: string) {
    this.record(`read ${key}`);
    return this.get(key);
  }
  async write(key: string, bytes: Buffer, { sha256: digest, ...headers }: WriteOptions) {
    this.record(`write ${key}`);
    this.objects.set(key, { bytes: Buffer.from(bytes), sha256: digest, ...headers });
  }
  get(key: string) {
    const object = this.objects.get(key);
    if (!object) throw new Error("AWS call failed (404)");
    return object;
  }
  text = (key: string) => this.objects.get(key)?.bytes.toString("utf8");
  /** Puts bytes as an operator would, with a correct digest unless another one is given. */
  put(key: string, bytes: Buffer | string, info: ObjectInfo = {}) {
    this.objects.set(key, { sha256: sha256(bytes), contentType: "text/html; charset=utf-8", cacheControl: "public, max-age=0, must-revalidate", ...info, bytes: Buffer.from(bytes) });
  }
  writes = () => this.calls.filter((call) => call.startsWith("write ")).map((call) => call.slice(6));
}

export const testSources = (): SiteSources => ({
  tokenStylesheet: ":root { --test: 1; }",
  siteStylesheet: readFileSync(new URL("../../styles/site.css", import.meta.url), "utf8"),
  marketingSitemap,
  marketingPages: linkedPages((path) => readFileSync(new URL(`../../../../${path}`, import.meta.url), "utf8")),
  gitFacts: {
    sourceInstants: Object.fromEntries(contentSourcePaths.map((path) => [path, "2026-09-01T00:00:00Z"])),
    finalTags: [{ name: "android/v2.1.0", instant: "2026-09-02T00:00:00Z" }],
  },
});

export interface RunOptions {
  cities: readonly City[];
  now: number;
  policy?: SitePolicy;
  /** The answer of a city, or the HTTP status it fails with. Without an entry it is the sample answer. */
  answers?: Record<string, Answer | number>;
  sources?: () => SiteSources;
  clock?: () => number;
}

/** The two buckets of the job over several runs. */
export function publication() {
  const site = new MemoryStore();
  const state = new MemoryStore();
  return {
    site,
    state,
    async run({ cities, now, policy = releasePolicy, answers = {}, sources = testSources, clock = () => now }: RunOptions) {
      const before = [site.calls.length, state.calls.length];
      const log: string[] = [];
      const requests: string[] = [];
      const urls = new Map(cities.map((city) => [requestUrl(siteRequest(city, policy)), city]));
      const ok = await publishSite({
        site, state, clock, policy, cities, log: (line) => { log.push(line); }, commit: () => "0123456789abcdef0123456789abcdef01234567",
        sources: async () => sources(),
        transport: async (url) => {
          const city = urls.get(url);
          if (!city) throw new Error(`Unexpected request ${url}`);
          requests.push(city.slug);
          const answer = answers[city.slug] ?? answerFor(city, siteRequest(city, policy).airProvider);
          if (typeof answer === "number") return new Response("private error text", { status: answer });
          return new Response(JSON.stringify(answer), { headers: { "Content-Type": "application/json" } });
        },
      });
      const siteCalls = site.calls.slice(before[0]);
      const stateCalls = state.calls.slice(before[1]);
      const written = (calls: string[]) => calls.filter((call) => call.startsWith("write ")).map((call) => call.slice(6));
      const runs = written(stateCalls).filter((key) => key.startsWith("runs/"));
      return {
        ok, log, requests, siteCalls, stateCalls,
        pages: written(siteCalls),
        answers: written(stateCalls).filter((key) => key.startsWith("answers/")),
        runs,
        summary: runs.length && state.objects.has(runs[0]) ? JSON.parse(state.text(runs[0])!) : undefined,
      };
    },
  };
}
