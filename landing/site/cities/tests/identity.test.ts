import { describe, expect, it } from "vitest";
import { buildSite, type SiteTree } from "../../build.ts";
import { catalogKeys, webCatalogKeys } from "../../catalogs/index.ts";
import { checkTree } from "../../check-tree.ts";
import { pageProviders } from "../../pages.ts";
import { releasePolicy, requestDigest, requestIdentity, siteRequest, type SitePolicy, type SiteRequest } from "../policy.ts";
import { cityProvider } from "../provider.ts";
import { answerFor, cityOf, marketingSitemap, viewsOf } from "./fixtures.ts";

const [seoul, newYork] = ["seoul", "new-york"].map(cityOf);
// The texts and their digests were computed with shasum, without this code.
const vectors = [
  [seoul, '{"city":"seoul","lat":37.567,"lon":126.978,"language":"ko","units":{"temperatureUnit":"C","windSpeedUnit":"m/s","pressureUnit":"hPa","distanceUnit":"km","precipitationUnit":"mm","airUnit":"airkorea"},"timeZone":"Asia/Seoul","airProvider":"none","policyVersion":1}',
    "e6a4d0d17832f5f41f365cf83ed834009e98299ffc5aab365fc82f9c38815026"],
  [newYork, '{"city":"new-york","lat":40.713,"lon":-74.006,"language":"en","units":{"temperatureUnit":"F","windSpeedUnit":"mph","pressureUnit":"inHg","distanceUnit":"mi","precipitationUnit":"in","airUnit":"airnow"},"timeZone":"America/New_York","airProvider":"none","policyVersion":1}',
    "bc943b5a9861edb0bc02b62b189283bffba830ea8078176c665821b23cc6b72b"],
] as const;

describe("the identity of a city's request", () => {
  it.each(vectors)("is hashed as plain JSON in its fixed order", (city, text, digest) => {
    const request = siteRequest(city, releasePolicy);
    expect(JSON.stringify(requestIdentity(request))).toBe(text);
    expect(requestDigest(request)).toBe(digest);
  });

  it("is hashed as UTF-8", () => {
    // printf %s '{"city":"서울",…}' | shasum -a 256
    const request = siteRequest({ ...seoul, slug: "서울" }, releasePolicy);
    expect(requestDigest(request)).toBe("f4131d74aec7701140714c3c050fa879750c44d5b1f5ec3d8e39f4410480d9aa");
  });

  it("changes with every part of the request", () => {
    const base = siteRequest(seoul, releasePolicy);
    const others: SiteRequest[] = [
      ...[{ slug: "seoul-2" }, { lat: 37.568 }, { lon: 126.979 }, { language: "en" as const }, { timeZone: "Asia/Tokyo" }]
        .map((change) => ({ ...base, city: { ...seoul, ...change } })),
      { ...base, units: { ...base.units, windSpeedUnit: "km/h" } },
      { ...base, airProvider: "airkorea" },
      { ...base, policyVersion: 2 },
    ];
    expect(new Set([base, ...others].map(requestDigest)).size).toBe(others.length + 1);
    // The name is only a text of the page.
    expect(requestDigest({ ...base, city: { ...seoul, name: "Seoul" } })).toBe(requestDigest(base));
  });
});

describe("the request on a city page", () => {
  const site = (policy: SitePolicy = releasePolicy) => buildSite({
    providers: [...pageProviders, cityProvider([seoul, newYork], viewsOf([seoul, newYork].map((city) => [city, answerFor(city)])), policy)],
    tokenStylesheet: "", siteStylesheet: "main { margin: 0; }", marketingSitemap,
  });
  const tree = site();
  const seoulFile = "ko/weather/seoul/index.html";
  const requests = new Map(vectors.map(([city, , digest]) => [`/${city.language}/weather/${city.slug}/`, digest]));
  const inspect = (candidate: SiteTree) => checkTree(candidate, { catalogKeys: [...catalogKeys, ...webCatalogKeys], marketingSitemap, cityRequests: requests })
    .map(({ address, rule }) => [address, rule]);
  const changed = (file: string, change: (html: string) => string) => {
    const before = tree.get(file)!.toString();
    expect(change(before)).not.toBe(before);
    return new Map(tree).set(file, Buffer.from(change(before)));
  };

  it("is its digest on the main element of a city page only", () => {
    expect(tree.get(seoulFile)!.toString()).toContain(`<main id="main" class="site-inner site-main" data-air-source="none" data-request="${vectors[0][2]}">`);
    expect(tree.get("en/weather/new-york/index.html")!.toString()).toContain(`data-request="${vectors[1][2]}"`);
    expect([...tree].filter(([, bytes]) => bytes.includes("data-request"))).toHaveLength(2);
    expect(inspect(tree)).toEqual([]);
  });

  it("follows the policy of the run", () => {
    const later = site({ ...releasePolicy, version: 2 }).get(seoulFile)!.toString();
    expect(later).not.toContain(vectors[0][2]);
    expect(later).toMatch(/ data-request="[0-9a-f]{64}">/);
  });

  it.each([
    ["missing", (html: string) => html.replace(/ data-request="[^"]+"/, "")],
    ["empty", (html: string) => html.replace(/data-request="[^"]+"/, 'data-request=""')],
    ["in capitals", (html: string) => html.replace(vectors[0][2], vectors[0][2].toUpperCase())],
    ["of another city", (html: string) => html.replace(vectors[0][2], vectors[1][2])],
    ["repeated on the main element", (html: string) => html.replace(/( data-request="[^"]+")/, "$1$1")],
    ["repeated on another element", (html: string) => html.replace("<h1>", `<h1 data-request="${vectors[0][2]}">`)],
  ])("is refused when it is %s", (_name, change) => {
    expect(inspect(changed(seoulFile, change))).toEqual([["/ko/weather/seoul/", "city"]]);
  });

  it("is refused on another kind of page", () => {
    expect(inspect(changed("ko/weather/index.html", (html) => html.replace('id="main"', `id="main" data-request="${vectors[0][2]}"`))))
      .toEqual([["/ko/weather/", "city"]]);
  });
});
