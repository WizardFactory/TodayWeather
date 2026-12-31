import { languages } from "./manifest.ts";

/**
 * The keys of the hourly job. `infra/landing/site-publish/stack.json` allows the
 * same ones, and a test compares the two.
 */

const sections = ["weather", "guide", "help", "about", "updates"];
const pageKey = new RegExp(`^(?:${languages.join("|")})/(?:${sections.join("|")})/(?:[a-z0-9-]{1,64}/)?index\\.html$`);
const stylesheetKey = /^site-assets\/[0-9a-f]{12}\/site\.css$/;
const stateKey = /^(?:answers\/[a-z0-9-]{1,64}|runs\/[A-Za-z0-9-][A-Za-z0-9.-]*)\.json$/;

const matches = (pattern: RegExp, key: string) => pattern.exec(key)?.[0] === key;

/** The prefixes that hold city pages, and with them everything that may show air. */
export const weatherPrefixes: readonly string[] = languages.map((language) => `${language}/weather/`);
/** What the job lists in the landing bucket. The last two are whole keys. */
export const publicPrefixes: readonly string[] = [
  ...languages.flatMap((language) => sections.map((section) => `${language}/${section}/`)), "site-assets/", "404.html", "sitemap.xml",
];
export const statePrefixes: readonly string[] = ["answers/", "runs/"];

/** Whether the job may write a key of the landing bucket. */
export function isPublicKey(key: string): boolean {
  return key === "404.html" || key === "sitemap.xml" || matches(pageKey, key) || matches(stylesheetKey, key);
}

/** Whether the job may write a key of its private bucket. */
export function isStateKey(key: string): boolean {
  return matches(stateKey, key);
}

export function publicHeaders(key: string): { contentType: string; cacheControl: string } {
  if (!isPublicKey(key)) throw new Error(`No headers for ${key}`);
  if (key.startsWith("site-assets/")) return { contentType: "text/css; charset=utf-8", cacheControl: "public, max-age=31536000, immutable" };
  return {
    contentType: key === "sitemap.xml" ? "application/xml; charset=utf-8" : "text/html; charset=utf-8",
    cacheControl: "public, max-age=0, must-revalidate",
  };
}
