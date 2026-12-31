import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { regionalUnits } from "@todayweather/core/weather-request";
import { buildSite } from "./build.ts";
import { readCityMarks, readPageMarks, type PageMarks } from "./check-tree.ts";
import type { Transport } from "./cities/fetch.ts";
import { cityAddress, cityTitle, credits } from "./cities/page.ts";
import { cities as cityList, releasePolicy, type City, type SitePolicy } from "./cities/policy.ts";
import { cityProvider } from "./cities/provider.ts";
import { assertNotAhead, isoInstant } from "./cities/time.ts";
import { sitePages } from "./content/index.ts";
import { pageFile, siteOrigin, type Language, type SiteManifest } from "./manifest.ts";
import { contentProviders, pageProviders } from "./pages.ts";
import { airRefusal } from "./published-page.ts";
import { weatherPrefixes } from "./publish-keys.ts";
import { checkoutSources, type SiteSources } from "./publish.ts";
import { parseSitemap, sitemapEntries } from "./sitemap.ts";

/**
 * The read-only check of the public site (specs/issue-3452.md, "Activation"). An
 * operator starts it; no workflow does. It asks only `siteOrigin`, follows no
 * redirect and judges the first answer to each address.
 */

export interface LiveOptions {
  sources: SiteSources;
  cities: readonly City[];
  policy: SitePolicy;
  transport: Transport;
  now(): number;
  /** Slugs of the cities whose page an approved trial may miss or have old. */
  exceptions?: readonly string[];
  /** Tests shorten it. */
  timeoutMs?: number;
}

export interface LiveReport {
  /** `trial`: only the named exceptions keep the check from passing, or none was needed. It is not a pass. */
  result: "passed" | "trial" | "failed";
  failures: string[];
  /** Pages of the named exceptions that are missing or old. */
  excepted: string[];
  /** City pages over 90 minutes old. Only those over six hours are also failures. */
  late: string[];
}

export interface ExpectedPage {
  address: string;
  /** Whether the sitemap has to list it. */
  listed: boolean;
  /** Undefined for a marketing page: its public version is released by hand, so only the presence of a heading counts. */
  heading?: string;
  city?: City;
  /** The marks of the page in the local build. Undefined for a marketing page, and for a city, whose page needs weather. */
  local?: PageMarks;
}

const maxRequests = 4;
const maxBytes = 2_000_000;
const lateMs = 90 * 60_000;
const failedMs = 6 * 3_600_000;
const types = {
  HTML: /^text\/html[\t ]*;[\t ]*charset="?utf-8"?$/i,
  XML: /^application\/xml[\t ]*;[\t ]*charset="?utf-8"?$/i,
};
const adScript = /adsbygoogle|googlesyndication|doubleclick\.net|googletagservices/i;

/** The complete site: every page of the sources, every city of the list and the marketing pages, whatever the last run published. */
export function expectedPages(sources: SiteSources, cities: readonly City[]): ExpectedPage[] {
  const tree = buildSite({ ...sources, providers: [...pageProviders, cityProvider(cities, new Map()), ...contentProviders] });
  const manifest = JSON.parse(tree.get("manifest.json")!.toString("utf8")) as SiteManifest;
  const localOf = (address: string) => {
    const file = tree.get(pageFile(address));
    const local = file && readPageMarks(file.toString("utf8"));
    return { heading: local?.headings[0], local };
  };
  return [
    ...sitemapEntries(manifest, sources.marketingSitemap).map(({ address }) => ({ address, listed: true, ...localOf(address) })),
    ...cities.map((city) => ({ address: cityAddress(city), listed: true, heading: cityTitle(city), city })),
    ...manifest.pages.filter(({ kind }) => kind === "not-found").map(({ address }) => ({ address, listed: false, ...localOf(address) })),
  ];
}

/** An error whose text was chosen for the report. */
class CheckError extends Error {}
/** The answer of a page that is not there: 403 before the error responses of the distribution are added, 404 after. */
class MissingPage extends CheckError {
  constructor(message: string, readonly hasAds: boolean) {
    super(message);
  }
}

async function readBody(address: string, type: keyof typeof types, transport: Transport, signal: AbortSignal): Promise<string> {
  // Joined and not resolved, so a path that starts with two slashes stays on the site.
  const response = await transport(siteOrigin + address, {
    method: "GET", redirect: "manual", credentials: "omit", cache: "no-store",
    headers: { "User-Agent": "TodayWeatherSiteCheck/1 (+https://todayweather.ai)" }, signal,
  });
  const reader = response.body?.getReader();
  try {
    const missing = [403, 404].includes(response.status);
    if (response.status !== 200 && !missing) throw new CheckError(`answered ${response.status}`);
    if (!missing && !types[type].test(response.headers.get("Content-Type") ?? "")) throw new CheckError(`is not ${type} in UTF-8`);
    const chunks: Uint8Array[] = [];
    let length = 0;
    for (let part = await reader?.read(); part && !part.done; part = await reader?.read()) {
      length += part.value.length;
      if (length > maxBytes) throw new CheckError("is too large");
      chunks.push(part.value);
    }
    if (missing) {
      // An error page can have any type and encoding. The names of the ad scripts are ASCII, also between the zero bytes of UTF-16.
      const body = Buffer.concat(chunks).toString("latin1").replaceAll("\0", "");
      throw new MissingPage(`answered ${response.status}`, adScript.test(body));
    }
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks));
    } catch {
      throw new CheckError("is not valid UTF-8");
    }
  } catch (error) {
    void reader?.cancel().catch(() => undefined);
    throw error;
  }
}

async function readPage(address: string, type: keyof typeof types, { transport, timeoutMs = 10_000 }: LiveOptions): Promise<string> {
  const control = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new CheckError("no answer in time"));
      control.abort();
    }, timeoutMs);
  });
  try {
    // The race also ends a transport that ignores the signal.
    return await Promise.race([deadline, readBody(address, type, transport, control.signal)]);
  } catch (error) {
    throw error instanceof CheckError ? error : new CheckError("no answer");
  } finally {
    clearTimeout(timer);
  }
}

/** An approved trial may miss a page or have an old one. That is all it covers, so every other problem is a failure. */
interface Finding {
  problems: string[];
  missingOrOld: string[];
  late: boolean;
}

/** The link of each weather credit. Any of them can be right, because the credit follows the source of the answer. */
const weatherCredits = (language: Language) =>
  Object.values(credits).map((credit) => readPageMarks(`<main>${credit(sitePages[language].web)}</main>`).links[0]);

/** The required content of a city page that is not in its place. An answer without a temperature or a source has no page. */
function cityGaps({ parts, sectionClasses, temperatures, links }: PageMarks, { language, country }: City): string[] {
  // An optional section may be absent, but not empty. No section stands twice, not even once empty beside the complete one.
  const own = sectionClasses.map((name) => parts.filter(({ section }) => section === name));
  const complete = ["city-now", "city-sources"].every((name) => sectionClasses.includes(name))
    && new Set(sectionClasses).size === sectionClasses.length
    && own.every((headed) => headed.length === 1 && headed[0].heading && headed[0].filled)
    && !parts.some(({ heading, filled }) => heading && !filled);
  // One decimal and either sign, with the separator of the language. The value is not compared.
  const degrees = new RegExp(`^[-\u2212]?\\d{1,3}(?:[.,]\\d)?°${regionalUnits(country).temperatureUnit}(?: |$)`);
  const hasTemperature = temperatures.length === 1 && temperatures[0].section === "city-now" && degrees.test(temperatures[0].text);
  const known = weatherCredits(language);
  const shown = links.filter(({ section, href, text }) =>
    section === "city-sources" && known.some((credit) => credit.href === href && credit.text === text));
  return [
    ...(complete ? [] : ["sections"]),
    ...(hasTemperature ? [] : ["temperature"]),
    ...(shown.length === 1 ? [] : ["weather credit"]),
  ];
}

/**
 * What a generated page lacks. Its prose, the values of its weather and its request are not compared, because an
 * earlier page or one without forecasts is complete too. `linked` are the cities that the index of their language has to name.
 */
function incompleteParts(marks: PageMarks, { address, city, local }: ExpectedPage, linked: readonly City[]): string[] {
  const language = city?.language ?? local?.language;
  const incomplete = [
    ...marks.incomplete,
    ...(marks.language === language ? [] : ["language"]),
    ...(marks.canonical === siteOrigin + address ? [] : ["own address"]),
  ];
  if (city) {
    incomplete.push(...cityGaps(marks, city));
    if (!marks.hasRequest) incomplete.push("request");
    return incomplete;
  }
  const parts = local?.parts ?? [];
  if (marks.parts.length !== parts.length || parts.some(({ heading, filled }, index) =>
    marks.parts[index].heading !== heading || (filled && !marks.parts[index].filled))) incomplete.push("sections");
  // The other links stand in prose. An index page and the not-found page consist of theirs.
  const isIndex = parts.every(({ heading }) => !heading);
  const links = [
    ...(isIndex ? local?.links ?? [] : []).map(({ href }) => href),
    ...linked.map(cityAddress).filter((target) => target.startsWith(address)),
  ];
  if (links.some((target) => !marks.links.some(({ href }) => href === target))) incomplete.push("links");
  return incomplete;
}

function judge(html: string, page: ExpectedPage, linked: readonly City[], options: LiveOptions): Finding {
  const { address, heading, city, listed, local } = page;
  const marks = readPageMarks(html);
  const { headings, noindex } = marks;
  const found: Finding = { problems: [], missingOrOld: [], late: false };
  if (headings.length !== 1 || !headings[0] || (heading !== undefined && headings[0] !== heading)) {
    found.problems.push("does not have its expected heading");
  } else if (city || local) {
    const incomplete = incompleteParts(marks, page, linked);
    if (incomplete.length) found.problems.push(`is not a complete page: ${incomplete.join(", ")}`);
  }
  if (address === "/404.html" && !noindex) found.problems.push("does not say noindex");
  if (listed && noindex) found.problems.push("says noindex");
  if (adScript.test(html)) found.problems.push("has an ad script");
  if (!weatherPrefixes.some((prefix) => address.startsWith(`/${prefix}`) && address !== `/${prefix}`)) return found;

  const cityMarks = readCityMarks(html);
  const now = options.now();
  const air = airRefusal(cityMarks, city, options.policy, now);
  if (air) found.problems.push(`may not stay public: ${air}`);
  const instant = cityMarks.weatherTimes.length === 1 ? isoInstant(cityMarks.weatherTimes[0]) : undefined;
  if (instant === undefined) {
    found.problems.push("has no single valid weather time");
    return found;
  }
  try {
    assertNotAhead(instant, now);
  } catch {
    found.problems.push("has a weather time ahead of the clock");
  }
  found.late = now - instant > lateMs;
  if (now - instant > failedMs) found.missingOrOld.push("is older than six hours");
  return found;
}

export async function checkLive(options: LiveOptions): Promise<LiveReport> {
  const { sources, cities, exceptions = [] } = options;
  const unknown = exceptions.filter((slug) => !cities.some((city) => city.slug === slug));
  if (unknown.length) throw new Error(`Not a city of the list: ${unknown.join(", ")}`);
  const expected = expectedPages(sources, cities);
  const report: LiveReport = { result: "passed", failures: [], excepted: [], late: [] };
  // Text from the public sitemap can reach a terminal.
  const line = (address: string, problem: string) => `${address}: ${problem}`.replace(/[^\x20-\x7e]/g, "?");

  let listed: ReadonlySet<string> | undefined;
  try {
    listed = new Set(parseSitemap(await readPage("/sitemap.xml", "XML", options)).map(({ address }) => address));
  } catch (error) {
    // Nothing of a refused sitemap is used, not even to call a page missing.
    report.failures.push(line("/sitemap.xml", (error as Error).message));
  }
  const known = new Set(expected.map(({ address }) => address));
  const surplus = [...listed ?? []].filter((address) => !known.has(address)).map((address): ExpectedPage => ({ address, listed: true }));

  const linked = cities.filter(({ slug }) => !exceptions.includes(slug));
  const pages = [...expected, ...surplus];
  const findings: Finding[] = [];
  const queue = pages.entries();
  await Promise.all(Array.from({ length: maxRequests }, async () => {
    for (const [index, page] of queue) {
      try {
        findings[index] = judge(await readPage(page.address, "HTML", options), page, linked, options);
      } catch (error) {
        const { message } = error as Error;
        findings[index] = error instanceof MissingPage
          ? { problems: error.hasAds ? ["has an ad script"] : [], missingOrOld: [message], late: false }
          : { problems: [message], missingOrOld: [], late: false };
      }
    }
  }));

  pages.forEach((page, index) => {
    const { address, city } = page;
    const { problems, missingOrOld, late } = findings[index];
    if (surplus.includes(page) || (!page.listed && listed?.has(address))) problems.unshift("unexpected in the sitemap");
    if (page.listed && listed && !listed.has(address)) missingOrOld.unshift("missing in the sitemap");
    if (late) report.late.push(address);
    report.failures.push(...problems.map((problem) => line(address, problem)));
    (city && exceptions.includes(city.slug) ? report.excepted : report.failures).push(...missingOrOld.map((problem) => line(address, problem)));
  });
  if (report.failures.length) report.result = "failed";
  else if (exceptions.length) report.result = "trial";
  return report;
}

/** The slugs behind `--trial-without`, the only option. There is none for another address. */
export function liveArguments(args: readonly string[]): string[] {
  if (!args.length) return [];
  const slugs = args[1]?.split(",") ?? [];
  if (args.length !== 2 || args[0] !== "--trial-without" || !slugs.length || slugs.some((slug) => !slug)) {
    throw new Error("Usage: npm run check:site-live [-- --trial-without <city>,<city>]");
  }
  return slugs;
}

export function reportLines({ result, failures, excepted, late }: LiveReport): string[] {
  const verdict = { passed: "PASSED", trial: "TRIAL ONLY, not a pass", failed: "FAILED" }[result];
  return [
    ...failures.map((text) => `FAIL ${text}`),
    ...excepted.map((text) => `EXCEPTED ${text}`),
    ...late.map((address) => `LATE ${address} is over 90 minutes old`),
    `${verdict}: ${failures.length} failures, ${excepted.length} excepted, ${late.length} late`,
  ];
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  Promise.resolve().then(() => checkLive({
    exceptions: liveArguments(process.argv.slice(2)),
    sources: checkoutSources(fileURLToPath(new URL("../../", import.meta.url))),
    cities: cityList, policy: releasePolicy, transport: fetch, now: Date.now,
  })).then((report) => {
    for (const text of reportLines(report)) console.log(text);
    process.exitCode = { passed: 0, failed: 1, trial: 2 }[report.result];
  }, (error: Error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
