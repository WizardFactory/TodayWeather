import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { buildSite } from "./build.ts";
import { cities, releasePolicy, requestDigest, siteRequest, type AirGrant, type SitePolicy } from "./cities/policy.ts";
import { cityProvider } from "./cities/provider.ts";
import { answerFor, cityOf, dataTime, marketingSitemap, runAt, syntheticPolicy, viewsOf } from "./cities/tests/fixtures.ts";
import { airRefusal, pageProof, readPublishedPage, selectionRefusal } from "./published-page.ts";

const seoul = cityOf("seoul");
const render = (policy: SitePolicy, city = seoul) => {
  const answer = answerFor(city, policy.air[city.country]?.source);
  return buildSite({
    providers: [cityProvider([city], viewsOf([[city, answer]], policy), policy)], tokenStylesheet: "", siteStylesheet: "main { margin: 0; }", marketingSitemap,
  }).get(`${city.language}/weather/${city.slug}/index.html`)!.toString();
};
const plain = render(releasePolicy);
const withAir = render(syntheticPolicy);
const facts = (html: string) => readPublishedPage(Buffer.from(html));
const until = Date.parse(syntheticPolicy.air.KR.until);
const grant = (change: Partial<AirGrant>): SitePolicy =>
  ({ ...syntheticPolicy, air: { KR: { ...syntheticPolicy.air.KR, ...change } } });

describe("the air of a published page", () => {
  it.each([
    ["no air, whatever is permitted", plain, seoul, releasePolicy, runAt],
    ["no air on a page of a city that left the list", plain, undefined, releasePolicy, runAt],
    ["air that is selected and permitted", withAir, seoul, syntheticPolicy, runAt],
    ["air one millisecond before its permission ends", withAir, seoul, syntheticPolicy, until - 1],
  ])("may stay: %s", (_name, html, city, policy, now) => {
    expect(airRefusal(facts(html), city, policy, now)).toBeUndefined();
  });

  it.each([
    ["a source that is no longer selected", withAir, seoul, releasePolicy, runAt],
    ["another selected source", withAir, seoul, grant({ source: "openweather" }), runAt],
    ["a city that left the list", withAir, undefined, syntheticPolicy, runAt],
    ["a city of another country", withAir, cityOf("tokyo"), syntheticPolicy, runAt],
    ["a permission that has just ended", withAir, seoul, syntheticPolicy, until],
    ["a permission without a readable end", withAir, seoul, grant({ until: "soon" }), runAt],
    ["no air source", plain.replace(' data-air-source="none"', ""), seoul, releasePolicy, runAt],
    ["an empty air source", plain.replace('data-air-source="none"', 'data-air-source=""'), seoul, releasePolicy, runAt],
    ["an unknown air source", plain.replace('data-air-source="none"', 'data-air-source="waqi"'), seoul, syntheticPolicy, runAt],
    ["two air sources", plain.replace('data-air-source="none"', 'data-air-source="none" data-air-source="airkorea"'), seoul, syntheticPolicy, runAt],
    ["an air source outside the main element", plain.replace(' data-air-source="none"', "").replace("<h1>", '<h1 data-air-source="none">'), seoul, releasePolicy, runAt],
    ["a second main element", plain.replace("</main>", '</main><main data-air-source="none"></main>'), seoul, releasePolicy, runAt],
    ["values under none", withAir.replace('data-air-source="airkorea"', 'data-air-source="none"'), seoul, syntheticPolicy, runAt],
    ["a value in the text under none", plain.replace("<h1>", "<p>PM10 31</p><h1>"), seoul, releasePolicy, runAt],
    ["a named source without its section", plain.replace('data-air-source="none"', 'data-air-source="airkorea"'), seoul, syntheticPolicy, runAt],
    ["a section of another source", withAir.replace('data-air-section="airkorea"', 'data-air-section="openweather"'), seoul, syntheticPolicy, runAt],
    ["a permission with another credit", withAir, seoul, grant({ credit: "Another credit" }), runAt],
    ["a permission with another link", withAir, seoul, grant({ sourceUrl: "https://www.airkorea.or.kr/other" }), runAt],
    ["a permission with another notice", withAir, seoul, grant({ notices: ["Another notice"] }), runAt],
    ["a permission with one more notice", withAir, seoul, grant({ notices: [...syntheticPolicy.air.KR.notices, "Another notice"] }), runAt],
    ["another credit on the page", withAir.replace(/(<a data-air-credit [^>]*>)[^<]*/, "$1Another credit"), seoul, syntheticPolicy, runAt],
    ["another link on the page", withAir.replace(/(<a data-air-credit href=")[^"]*/, "$1https://example.invalid/"), seoul, syntheticPolicy, runAt],
    ["no notice on the page", withAir.replace(/ *<p data-air-notice>[^<]*<\/p>\n/g, ""), seoul, syntheticPolicy, runAt],
    ["another document", "<Error><Code>AccessDenied</Code></Error>", seoul, releasePolicy, runAt],
    ["no bytes", "", seoul, releasePolicy, runAt],
  ])("stops the run: %s", (_name, html, city, policy, now) => {
    expect(airRefusal(facts(html), city, policy, now)).toEqual(expect.any(String));
  });

  it("is not read from a comment", () => {
    expect(airRefusal(facts(plain.replace(' data-air-source="none"', "").replace("<h1>", '<!-- <main data-air-source="none"> --><h1>')), seoul, releasePolicy, runAt))
      .toEqual(expect.any(String));
  });
});

describe("the selected air sources of a run", () => {
  it("need nothing when every city asks for none, and a valid permission otherwise", () => {
    expect(selectionRefusal(releasePolicy, runAt)).toBeUndefined();
    expect(selectionRefusal(syntheticPolicy, until - 1)).toBeUndefined();
  });

  it.each([
    ["ended", syntheticPolicy, until],
    ["unreadable end", grant({ until: "2027-01-01" }), runAt],
    ["no credit", grant({ credit: " " }), runAt],
    ["no link", grant({ sourceUrl: "http://www.airkorea.or.kr/" }), runAt],
    ["no notice", grant({ notices: [] }), runAt],
    ["no source", grant({ source: "none" as "airkorea" }), runAt],
    ["unknown source", grant({ source: "waqi" as "airkorea" }), runAt],
    ["missing", { ...syntheticPolicy, air: { KR: undefined as unknown as AirGrant } }, runAt],
    ["unreadable", { ...syntheticPolicy, air: { KR: "airkorea" as unknown as AirGrant } }, runAt],
    ["unreadable list", { ...syntheticPolicy, air: null as unknown as SitePolicy["air"] }, runAt],
  ])("stop the run when a permission is: %s", (_name, policy, now) => {
    expect(selectionRefusal(policy, now)).toEqual(expect.any(String));
  });
});

describe("the proof on a published page", () => {
  const digest = requestDigest(siteRequest(seoul, releasePolicy));
  const other = requestDigest(siteRequest(cityOf("busan"), releasePolicy));
  const sha = (html: string) => createHash("sha256").update(html).digest("hex");
  const observed = Date.parse(dataTime);
  const proof = (html: string, now = runAt) => pageProof(Buffer.from(html), sha(html), facts(html), digest, now);
  const mark = `<time data-weather datetime="${dataTime}">`;

  it("sets the floor for the same request", () => {
    expect(plain).toContain(mark);
    expect(proof(plain)).toEqual({ verified: true, floor: dataTime });
  });

  it.each([
    ["missing", plain.replace(/ data-request="[^"]+"/, "")],
    ["malformed", plain.replace(digest, digest.slice(1))],
    ["repeated", plain.replace(` data-request="${digest}"`, ` data-request="${digest}" data-request="${other}"`)],
    ["on another element", plain.replace(/ data-request="[^"]+"/, "").replace("<h1>", `<h1 data-request="${other}">`)],
  ])("keeps the floor when the request is %s", (_name, html) => {
    expect(proof(html)).toEqual({ verified: true, floor: dataTime });
  });

  it("sets no floor for another request", () => {
    expect(proof(plain.replace(digest, other))).toEqual({ verified: true });
  });

  it.each([
    ["the digest is absent", plain, { stored: undefined }],
    ["the digest is of other bytes", plain, { stored: sha(`${plain} `) }],
    ["the digest is in capitals", plain, { stored: sha(plain).toUpperCase() }],
    ["the time is missing", plain.replace(mark, "<time>")],
    ["the time is given twice", plain.replace("<h1>", `${mark}</time><h1>`)],
    ["the mark is repeated on its element", plain.replace(mark, mark.replace("data-weather", "data-weather data-weather"))],
    ["its element has two times", plain.replace(mark, mark.replace(">", ' datetime="2026-09-24T07:50:00+09:00">'))],
    ["the time has no offset", plain.replace(mark, '<time data-weather datetime="2026-09-24T08:50:00">')],
    ["the time is not a time", plain.replace(mark, '<time data-weather datetime="now">')],
    ["the date does not exist", plain.replace(mark, '<time data-weather datetime="2026-02-30T08:50:00+09:00">')],
    ["the mark is on another element", plain.replace(mark, `<span data-weather datetime="${dataTime}">`)],
  ])("fails when %s", (_name, html, options?: { stored: string | undefined }) => {
    const stored = options ? options.stored : sha(html);
    expect(pageProof(Buffer.from(html), stored, facts(html), digest, runAt)).toEqual({ verified: false, reason: expect.any(String) });
  });

  it("allows a time ten minutes ahead and not a millisecond more", () => {
    expect(proof(plain, observed - 600_000)).toEqual({ verified: true, floor: dataTime });
    expect(proof(plain, observed - 600_001).verified).toBe(false);
  });

  it("refuses a time too far ahead also for another request", () => {
    expect(proof(plain.replace(digest, other), observed - 600_001).verified).toBe(false);
  });
});

it("reads the page of every city of the list", () => {
  for (const city of cities) {
    const page = facts(render(releasePolicy, city));
    expect(airRefusal(page, city, releasePolicy, runAt)).toBeUndefined();
    expect(page.request).toBe(requestDigest(siteRequest(city, releasePolicy)));
  }
});
