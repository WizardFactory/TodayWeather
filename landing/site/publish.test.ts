import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { cities, releasePolicy, requestDigest, siteRequest, type City, type SitePolicy } from "./cities/policy.ts";
import { answerFor, cityOf, dataTime, runAt, syntheticPolicy, type Answer } from "./cities/tests/fixtures.ts";
import { publication, sha256, testSources, type MemoryStore, type RunOptions } from "./cities/tests/publication.ts";
import { languages } from "./manifest.ts";
import { linkPage } from "../../scripts/landing-links.mjs";
import { checkoutSources, publishFromCheckout } from "./publish.ts";

const [seoul, busan, newYork, tokyo] = ["seoul", "busan", "new-york", "tokyo"].map(cityOf);
const some = [seoul, busan, newYork];
const file = (city: City) => `${city.language}/weather/${city.slug}/index.html`;
const address = (city: City) => `/${city.language}/weather/${city.slug}/`;
const storing: SitePolicy = { ...releasePolicy, storage: { KMA: { until: "2027-01-01T00:00:00Z", maxHours: 6 }, VC: { until: "2027-01-01T00:00:00Z", maxHours: 6 } } };
const airOnly: SitePolicy = { ...syntheticPolicy, storage: {} };

/** Seoul's sample observed at another hour of 2026-09-24, with a temperature that tells the answers apart. */
const seoulAt = (hour: number, temperature = hour + 0.5): Answer => {
  const answer = answerFor(seoul);
  Object.assign(answer.current, { stnDateTime: `2026-09-24 ${String(hour).padStart(2, "0")}:00`, t1h: temperature });
  return answer;
};
const noon = Date.parse("2026-09-24T12:05:00+09:00");
const timeOf = (hour: number) => `2026-09-24T${String(hour).padStart(2, "0")}:00:00+09:00`;
const pageTime = (store: MemoryStore, city = seoul) => /<time data-weather datetime="([^"]+)"/.exec(store.text(file(city)) ?? "")?.[1];
const inIndex = (store: MemoryStore, city = seoul) => store.text(`${city.language}/weather/index.html`)!.includes(`href="${address(city)}"`);
const lastmod = (store: MemoryStore, city = seoul) =>
  new RegExp(`<loc>https://todayweather\\.ai${address(city)}</loc>\\n    <lastmod>([^<]+)</lastmod>`).exec(store.text("sitemap.xml")!)?.[1];
const outcomes = (summary: any) => Object.fromEntries(summary.cities.map(({ city, outcome, dataTime: time }: any) => [city, [outcome, time]]));
/** Two stores after a good run of Seoul alone with an answer of the given hour. */
const published = async (hour: number, policy = releasePolicy, now = noon) => {
  const world = publication();
  expect((await world.run({ cities: [seoul], now, policy, answers: { seoul: seoulAt(hour) } })).ok).toBe(true);
  return world;
};
const snapshot = (store: MemoryStore) => new Map([...store.objects].map(([key, { bytes }]) => [key, sha256(bytes)]));

describe("the air of published pages (rights)", () => {
  const withAir = async () => {
    const world = publication();
    expect((await world.run({ cities: some, now: runAt, policy: airOnly })).ok).toBe(true);
    expect(world.site.text(file(seoul))).toContain('data-air-source="airkorea"');
    return world;
  };
  /** Nothing but the summary was written, and no city was requested. */
  const stopped = (result: Awaited<ReturnType<ReturnType<typeof publication>["run"]>>) => {
    expect(result.ok).toBe(false);
    expect([result.requests, result.pages, result.answers]).toEqual([[], [], []]);
    expect(result.runs).toHaveLength(1);
    expect(result.summary).toMatchObject({ cities: [], written: [] });
  };

  it("lets a run with permitted air pass again", async () => {
    const world = await withAir();
    expect((await world.run({ cities: some, now: runAt, policy: airOnly })).ok).toBe(true);
  });

  it("stops the run when the policy goes back to none and the request would fail", async () => {
    const world = await withAir();
    const before = snapshot(world.site);
    const result = await world.run({ cities: some, now: runAt, answers: { seoul: 503, busan: 503 } });
    stopped(result);
    expect(snapshot(world.site)).toEqual(before);
    expect(result.log.join("\n")).toContain(address(seoul));
  });

  it("passes after a replacement or a withdrawal, and stops again after a restore", async () => {
    const world = await withAir();
    const old = world.site.text(file(seoul))!;
    const replacement = publication();
    await replacement.run({ cities: some, now: runAt });
    world.site.put(file(seoul), replacement.site.text(file(seoul))!);
    stopped(await world.run({ cities: some, now: runAt })); // Busan still has air.
    world.site.objects.delete(file(busan));
    const repaired = await world.run({ cities: some, now: runAt });
    expect(repaired.ok).toBe(true);
    for (const city of [seoul, busan]) expect(world.site.text(file(city))).toContain('data-air-source="none"');
    world.site.put(file(seoul), old);
    stopped(await world.run({ cities: some, now: runAt }));
  });

  it("finds air on the page of a city that left the list, was renamed or moved to another language", async () => {
    const world = await withAir();
    stopped(await world.run({ cities: [busan, newYork], now: runAt, policy: airOnly }));
    stopped(await world.run({ cities: [{ ...seoul, slug: "seoul-city" }, busan, newYork], now: runAt, policy: airOnly }));
    stopped(await world.run({ cities: [{ ...seoul, language: "en" }, busan, newYork], now: runAt, policy: airOnly }));
  });

  it.each([
    ["an ended permission", { ...airOnly, air: { KR: { ...airOnly.air.KR, until: new Date(runAt).toISOString() } } }],
    ["an unreadable permission", { ...airOnly, air: { KR: { ...airOnly.air.KR, until: "later" } } }],
    ["a permission with another credit", { ...airOnly, air: { KR: { ...airOnly.air.KR, credit: "Another credit" } } }],
    ["a permission with another notice", { ...airOnly, air: { KR: { ...airOnly.air.KR, notices: ["Another notice"] } } }],
    ["a permission of another source", { ...airOnly, air: { KR: { ...airOnly.air.KR, source: "openweather" as const } } }],
  ])("stops the run for %s", async (_name, policy) => {
    stopped(await (await withAir()).run({ cities: some, now: runAt, policy }));
  });

  it("stops a run that selects a source without a valid permission before any page shows it", async () => {
    stopped(await publication().run({ cities: some, now: runAt, policy: { ...airOnly, air: { KR: { ...airOnly.air.KR, notices: [] } } } }));
  });

  it.each([
    ["no air source", (html: string) => html.replace(' data-air-source="none"', "")],
    ["two air sources", (html: string) => html.replace(' data-air-source="none"', ' data-air-source="none" data-air-source="airkorea"')],
    ["air under none", (html: string) => html.replace("<h1>", "<p>PM10 31 µg/m³</p><h1>")],
  ])("stops the run for a page with %s", async (_name, change) => {
    const world = await published(11);
    world.site.put(file(seoul), change(world.site.text(file(seoul))!));
    stopped(await world.run({ cities: [seoul], now: noon }));
  });

  it("comes before the proof: a bad digest, a bad time, a newer page and another request do not hide air", async () => {
    for (const [change, info] of [
      [(html: string) => html, { sha256: "00" }],
      [(html: string) => html.replace("data-weather", "data-other"), {}],
      [(html: string) => html.replaceAll(/data-weather datetime="[^"]+"/g, 'data-weather datetime="2026-09-24T09:10:00+09:00"'), {}],
      [(html: string) => html.replace(/data-request="[^"]+"/, `data-request="${"0".repeat(64)}"`), {}],
    ] as const) {
      const world = await withAir();
      world.site.put(file(seoul), change(world.site.text(file(seoul))!), info);
      stopped(await world.run({ cities: some, now: runAt }));
    }
  });

  it.each(["ko/weather/old-city/index.html", "ko/weather/seoul/page.html", "es/weather/a/b/c.txt"])("reads the unknown object %s", async (key) => {
    const world = await published(11);
    world.site.put(key, "no marker");
    stopped(await world.run({ cities: [seoul], now: noon }));
  });

  it("leaves the page of a removed city without air alone, out of index and sitemap", async () => {
    const world = publication();
    await world.run({ cities: some, now: runAt });
    const before = world.site.text(file(busan));
    const result = await world.run({ cities: [seoul, newYork], now: runAt });
    expect(result.ok).toBe(true);
    expect(world.site.text(file(busan))).toBe(before);
    expect([inIndex(world.site, busan), lastmod(world.site, busan)]).toEqual([false, undefined]);
  });

  it("checks the permission again just before the first write", async () => {
    const world = await withAir();
    const before = snapshot(world.site);
    const end = runAt + 60_000;
    const policy = { ...airOnly, air: { KR: { ...airOnly.air.KR, until: new Date(end).toISOString() } } };
    let now = runAt;
    const answers = { seoul: { ...answerFor(seoul, "airkorea") }, busan: { ...answerFor(busan, "airkorea") } };
    // The time passes while the answers arrive.
    const result = await world.run({ cities: some, now, policy, answers, clock: () => { now += 15_000; return now; } });
    expect(result.requests.length).toBeGreaterThan(0);
    expect([result.ok, result.pages, result.answers]).toEqual([false, [], []]);
    expect(snapshot(world.site)).toEqual(before);
  });

  it("asks for no air and stores nothing under the release policy", async () => {
    const world = publication();
    const result = await world.run({ cities, now: runAt });
    expect(result.ok).toBe(true);
    expect([...result.requests].sort()).toEqual(cities.map(({ slug }) => slug).sort());
    expect(result.answers).toEqual([]);
    expect([...world.state.objects.keys()].filter((key) => !key.startsWith("runs/"))).toEqual([]);
    for (const city of cities) expect(siteRequest(city, releasePolicy).airProvider).toBe("none");
  });
});

describe("the floor of a city", () => {
  const prohibited = releasePolicy;
  const cases: [string, SitePolicy, (world: ReturnType<typeof publication>) => void][] = [
    ["no private copy", storing, (world) => world.state.objects.delete("answers/seoul.json")],
    ["an expired private copy", storing, (world) => editStored(world, (copy) => { copy.fetchedAt = "2026-09-24T06:05:00+09:00"; })],
    ["storage that is not permitted", prohibited, () => undefined],
    ["a private copy of 10:00", storing, (world) => editStored(world, (copy) => { copy.weather.observedAt = timeOf(10); copy.weather.current.temperature = 10.5; })],
    ["a private copy in another format", storing, (world) => editStored(world, (copy) => { copy.format = 2; })],
    ["a damaged private copy", storing, (world) => world.state.put("answers/seoul.json", "{")],
  ];
  const editStored = (world: ReturnType<typeof publication>, change: (copy: any) => void) => {
    const copy = JSON.parse(world.state.text("answers/seoul.json")!);
    change(copy);
    world.state.put("answers/seoul.json", JSON.stringify(copy));
  };

  it.each(cases)("keeps a page of 11:00 with %s against an answer of 10:00", async (_name, policy, prepare) => {
    const world = await published(11, policy);
    prepare(world);
    const page = world.site.text(file(seoul));
    const copy = world.state.text("answers/seoul.json");
    const result = await world.run({ cities: [seoul], now: noon, policy, answers: { seoul: seoulAt(10) } });
    expect(result.ok).toBe(false);
    expect(outcomes(result.summary)).toEqual({ seoul: ["absent", null] });
    expect(world.site.text(file(seoul))).toBe(page);
    expect(world.state.text("answers/seoul.json")).toBe(copy);
    expect([result.answers, result.pages]).toEqual([[], ["ko/weather/index.html", "sitemap.xml"]]);
    expect([inIndex(world.site), lastmod(world.site)]).toEqual([false, undefined]);
  });

  it.each(cases)("replaces a page of 11:00 with %s by an equal or later answer", async (_name, policy, prepare) => {
    for (const hour of [11, 12]) {
      const world = await published(11, policy);
      prepare(world);
      const result = await world.run({ cities: [seoul], now: noon, policy, answers: { seoul: seoulAt(hour, 30.5) } });
      expect(result.ok).toBe(true);
      expect(outcomes(result.summary)).toEqual({ seoul: ["accepted", timeOf(hour)] });
      expect([pageTime(world.site), lastmod(world.site), inIndex(world.site)]).toEqual([timeOf(hour), timeOf(hour), true]);
      expect(world.site.text(file(seoul))).toContain("30.5°C");
      if (policy === storing) expect(JSON.parse(world.state.text("answers/seoul.json")!).weather.observedAt).toBe(timeOf(hour));
    }
  });

  it.each([["fails", 503], ["answers 10:00", seoulAt(10)], ["answers without a temperature", seoulAt(12, -50)]])(
    "publishes a stored 12:00 over a page of 11:00 when the request %s", async (_name, answer) => {
      const world = await published(11, storing);
      world.site.broken.add(`write ${file(seoul)}`);
      expect((await world.run({ cities: [seoul], now: noon, policy: storing, answers: { seoul: seoulAt(12) } })).ok).toBe(false);
      expect(pageTime(world.site)).toBe(timeOf(11));
      world.site.broken.clear();
      const result = await world.run({ cities: [seoul], now: noon, policy: storing, answers: { seoul: answer } });
      expect(result.ok).toBe(true);
      expect(outcomes(result.summary)).toEqual({ seoul: ["stored", timeOf(12)] });
      expect([pageTime(world.site), lastmod(world.site)]).toEqual([timeOf(12), timeOf(12)]);
      expect(result.answers).toEqual([]);
    });

  it("does not use a stored 12:00 of an ended or prohibited storage", async () => {
    for (const policy of [releasePolicy, { ...storing, storage: { KMA: { until: "2026-09-24T12:05:00+09:00", maxHours: 6 } } }]) {
      const world = await published(12, storing);
      world.site.put(file(seoul), (await published(11)).site.text(file(seoul))!);
      const result = await world.run({ cities: [seoul], now: noon, policy, answers: { seoul: 503 } });
      expect([result.ok, outcomes(result.summary), pageTime(world.site)]).toEqual([false, { seoul: ["failed", null] }, timeOf(11)]);
    }
  });

  it("publishes 10:00 for a changed request and stores the new identity", async () => {
    const moved = { ...seoul, lat: 37.6 };
    const answer = seoulAt(10);
    answer.location.lat = 37.6;
    const world = await published(11, storing);
    const failed = await world.run({ cities: [moved], now: noon, policy: storing, answers: { seoul: 503 } });
    expect([failed.ok, outcomes(failed.summary), pageTime(world.site), inIndex(world.site)]).toEqual([false, { seoul: ["failed", null] }, timeOf(11), false]);
    const result = await world.run({ cities: [moved], now: noon, policy: storing, answers: { seoul: answer } });
    expect([result.ok, pageTime(world.site), lastmod(world.site)]).toEqual([true, timeOf(10), timeOf(10)]);
    expect(JSON.parse(world.state.text("answers/seoul.json")!).request.lat).toBe(37.6);
  });

  it("publishes 10:00 for another language at another address and leaves the old page", async () => {
    const english = { ...seoul, language: "en" as const, name: "Seoul" };
    const world = await published(11);
    const old = world.site.text(file(seoul));
    // Busan keeps the Korean index, which the marketing pages link to.
    const result = await world.run({ cities: [english, busan], now: noon, answers: { seoul: seoulAt(10) } });
    expect([result.ok, pageTime(world.site, english), world.site.text(file(seoul))]).toEqual([true, timeOf(10), old]);
  });

  it.each([
    ["is missing", (html: string) => html.replace(/ data-request="[^"]+"/, "")],
    ["cannot be read", (html: string) => html.replace(/data-request="[^"]+"/, 'data-request="?"')],
  ])("stays when the request of a verified page %s", async (_name, change) => {
    const world = await published(11);
    world.site.put(file(seoul), change(world.site.text(file(seoul))!));
    const older = await world.run({ cities: [seoul], now: noon, answers: { seoul: seoulAt(10) } });
    expect(outcomes(older.summary)).toEqual({ seoul: ["absent", null] });
    expect((await world.run({ cities: [seoul], now: noon, answers: { seoul: seoulAt(11) } })).ok).toBe(true);
    expect(world.site.text(file(seoul))).toContain(`data-request="${requestDigest(siteRequest(seoul, releasePolicy))}"`);
  });

  it("does not exist for a page that no listing has", async () => {
    const world = await published(11);
    world.site.objects.delete(file(seoul));
    expect((await world.run({ cities: [seoul], now: noon, answers: { seoul: seoulAt(10) } })).ok).toBe(true);
    expect(pageTime(world.site)).toBe(timeOf(10));
  });

  it.each([
    ["other bytes", (html: string) => `${html} `, { keep: true }],
    ["no digest", (html: string) => html, { sha256: undefined }],
    ["no time", (html: string) => html.replace("data-weather", "data-old")],
    ["two times", (html: string) => html.replace("<h1>", '<time data-weather datetime="2026-09-24T01:00:00Z"></time><h1>')],
    ["an invalid time", (html: string) => html.replace(/data-weather datetime="[^"]+"/, 'data-weather datetime="2026-09-24T25:00:00Z"')],
    ["a time too far ahead", (html: string) => html.replace(/data-weather datetime="[^"]+"/, 'data-weather datetime="2026-09-24T12:15:00.001+09:00"')],
  ] as [string, (html: string) => string, { sha256?: undefined; keep?: true }?][])(
    "cannot be read from a page with %s: only that city fails, also with a good stored answer", async (_name, change, info) => {
      const world = publication();
      const policy = storing;
      await world.run({ cities: [seoul, busan], now: noon, policy, answers: { seoul: seoulAt(11) } });
      const html = world.site.text(file(seoul))!;
      world.site.put(file(seoul), change(html), info?.keep ? { sha256: sha256(html) } : info && "sha256" in info ? { sha256: undefined } : {});
      const bad = world.site.text(file(seoul));
      const copy = world.state.text("answers/seoul.json");
      const result = await world.run({ cities: [seoul, busan], now: noon, policy, answers: { seoul: seoulAt(12) } });
      expect(result.ok).toBe(false);
      expect(outcomes(result.summary)).toEqual({ seoul: ["failed", null], busan: ["accepted", dataTime] });
      expect(result.requests).toEqual(["busan"]);
      expect(result.answers).toEqual(["answers/busan.json"]);
      expect([world.site.text(file(seoul)), world.state.text("answers/seoul.json")]).toEqual([bad, copy]);
      expect([inIndex(world.site), lastmod(world.site), inIndex(world.site, busan)]).toEqual([false, undefined, true]);
      expect(result.log.join("\n")).toContain(address(seoul));
    });

  it("accepts a page exactly ten minutes ahead of the clock", async () => {
    const world = await published(12);
    const now = Date.parse(timeOf(12)) - 600_000;
    const same = await world.run({ cities: [seoul], now, answers: { seoul: seoulAt(12) } });
    expect(outcomes(same.summary)).toEqual({ seoul: ["accepted", timeOf(12)] });
    const late = await world.run({ cities: [seoul], now: now - 1, answers: { seoul: seoulAt(11) } });
    expect(outcomes(late.summary)).toEqual({ seoul: ["failed", null] });
  });

  it("takes no weather from an old page", async () => {
    const world = await published(11, storing);
    world.state.objects.delete("answers/seoul.json");
    world.site.put(file(seoul), world.site.text(file(seoul))!.replaceAll("11.5°C", "77.7°C"));
    const failed = await world.run({ cities: [seoul], now: noon, policy: storing, answers: { seoul: 503 } });
    expect(failed.answers).toEqual([]);
    await world.run({ cities: [seoul], now: noon, policy: storing, answers: { seoul: seoulAt(12) } });
    for (const store of [world.site, world.state]) for (const [key, { bytes }] of store.objects) expect(bytes.includes("77.7"), key).toBe(false);
  });

  it("is the city's own after a run that stopped between two city pages", async () => {
    const world = publication();
    const both = [seoul, busan];
    const busanAt = (hour: number) => { const answer = answerFor(busan); answer.current.stnDateTime = `2026-09-24 ${hour}:00`; return answer; };
    await world.run({ cities: both, now: noon, answers: { seoul: seoulAt(10), busan: busanAt(10) } });
    world.site.broken.add(`write ${file(seoul)}`); // Busan's page comes first.
    await world.run({ cities: both, now: noon, answers: { seoul: seoulAt(12), busan: busanAt(12) } });
    expect([pageTime(world.site, busan), pageTime(world.site)]).toEqual([timeOf(12), timeOf(10)]);
    world.site.broken.clear();
    const result = await world.run({ cities: both, now: noon, answers: { seoul: seoulAt(11), busan: busanAt(11) } });
    expect(outcomes(result.summary)).toEqual({ busan: ["absent", null], seoul: ["accepted", timeOf(11)] });
    expect([pageTime(world.site, busan), pageTime(world.site)]).toEqual([timeOf(12), timeOf(11)]);
  });
});

describe("stored answers and failure", () => {
  it("renders a failed city from its stored answer with its old time", async () => {
    const world = publication();
    await world.run({ cities: some, now: runAt, policy: storing });
    const before = snapshot(world.site);
    const result = await world.run({ cities: some, now: runAt + 3_600_000, policy: storing, answers: { seoul: 503 } });
    expect(result.ok).toBe(true);
    expect(outcomes(result.summary).seoul).toEqual(["stored", dataTime]);
    expect(snapshot(world.site)).toEqual(before);
    expect(result.log.join("\n")).toMatch(/seoul.*unavailable/);
  });

  it("gives the page of a stored answer the current template", async () => {
    const world = publication();
    await world.run({ cities: some, now: runAt, policy: storing });
    const sources = () => ({ ...testSources(), siteStylesheet: "main { margin: 1px; }" });
    const result = await world.run({ cities: some, now: runAt, policy: storing, sources, answers: { seoul: 503, busan: 503, "new-york": 503 } });
    expect(result.ok).toBe(true);
    expect(result.pages).toEqual(expect.arrayContaining(some.map(file)));
    expect([pageTime(world.site), lastmod(world.site)]).toEqual([dataTime, dataTime]);
    expect(result.answers).toEqual([]);
  });

  it("leaves a city out whose answer cannot be normalized, and publishes the others", async () => {
    const world = publication();
    const result = await world.run({ cities: some, now: runAt, answers: { busan: { ...answerFor(busan), current: undefined } } });
    expect(result.ok).toBe(false);
    expect(Object.entries(outcomes(result.summary)).map(([city, [outcome]]: any) => [city, outcome])).toEqual([["seoul", "accepted"], ["busan", "failed"], ["new-york", "accepted"]]);
    expect(world.site.objects.has(file(busan))).toBe(false);
    expect([inIndex(world.site, busan), lastmod(world.site, busan)]).toEqual([false, undefined]);
    for (const city of [seoul, newYork]) expect([inIndex(world.site, city), lastmod(world.site, city)]).toEqual([true, pageTime(world.site, city)]);
  });

  it("reports an answer that does not repeat the air selection", async () => {
    const answer = answerFor(seoul);
    delete answer.airSelection;
    const result = await publication().run({ cities: [seoul], now: runAt, answers: { seoul: answer } });
    expect([result.ok, result.log.some((line) => /seoul.*air-selection/.test(line))]).toEqual([false, true]);
  });

  it("never carries air over from an earlier page or answer", async () => {
    const world = publication();
    await world.run({ cities: [seoul], now: runAt, policy: syntheticPolicy });
    expect(world.site.text(file(seoul))).toContain("PM10");
    for (const { bytes } of world.state.objects.values()) expect(bytes.toString()).not.toMatch(/pm10|pm25|currentAir|airSelection|환경공단/i);
    const result = await world.run({ cities: [seoul], now: runAt, policy: syntheticPolicy, answers: { seoul: 503 } });
    expect(result.ok).toBe(true);
    expect(world.site.text(file(seoul))).not.toMatch(/PM10|PM2\.5/);
    expect(world.site.text(file(seoul))).toContain('data-air-source="none"');
  });

  it("neither uses nor removes an expired copy or the copy of a removed city", async () => {
    const world = publication();
    await world.run({ cities: some, now: runAt, policy: storing });
    const copies = [world.state.text("answers/seoul.json"), world.state.text("answers/busan.json")];
    const result = await world.run({ cities: [seoul], now: runAt + 6 * 3_600_000, policy: storing, answers: { seoul: 503 } });
    expect([result.ok, outcomes(result.summary)]).toEqual([false, { seoul: ["failed", null] }]);
    expect([world.state.text("answers/seoul.json"), world.state.text("answers/busan.json")]).toEqual(copies);
    expect(result.stateCalls).not.toContain("read answers/busan.json");
  });

  it("gives one instant to the page, the sitemap and the stored answer when daylight saving repeats the hour", async () => {
    const world = publication();
    const answer = answerFor(newYork);
    Object.assign(answer.thisTime[1], { date: "20261101", time: 1, stnDateTime: "2026.11.01 01:30", dateObj: "2026.11.01 01:30" });
    const result = await world.run({ cities: [newYork, seoul], now: Date.parse("2026-11-01T05:45:00Z"), policy: storing, answers: { "new-york": answer } });
    const instant = "2026-11-01T01:30:00-04:00";
    expect(result.log).toEqual(expect.any(Array));
    expect([pageTime(world.site, newYork), lastmod(world.site, newYork), JSON.parse(world.state.text("answers/new-york.json")!).weather.observedAt, outcomes(result.summary)["new-york"][1]])
      .toEqual([instant, instant, instant, instant]);
  });
});

describe("the freshness of a run", () => {
  it.each([[0, true], [1, false]])("six hours and %i ms gives %s", async (more, ok) => {
    const world = publication();
    const result = await world.run({ cities: [seoul], now: Date.parse(dataTime) + 6 * 3_600_000 + more });
    expect([result.ok, outcomes(result.summary), pageTime(world.site)]).toEqual([ok, { seoul: ["accepted", dataTime] }, dataTime]);
  });

  it("fails after every write when one of 62 cities is missing, also when its page is recent", async () => {
    const world = publication();
    expect((await world.run({ cities, now: runAt })).ok).toBe(true);
    const page = world.site.text(file(tokyo));
    const result = await world.run({ cities, now: runAt, answers: { tokyo: 503 } });
    expect(result.ok).toBe(false);
    expect(result.pages).toEqual(["ja/weather/index.html", "sitemap.xml"]);
    expect(world.site.text(file(tokyo))).toBe(page);
    expect(world.site.text("sitemap.xml")!.match(/<loc>/g)).toHaveLength(155);
    expect(result.summary.cities).toHaveLength(62);
    expect(result.log.join("\n")).toMatch(/tokyo/);
  });
});

/** The class of a key in the order of the specification. */
const classOf = (key: string) => [
  /^answers\//, /^site-assets\//, /^\w\w\/(?:weather\/[^/]+|guide\/[^/]+|help|about|updates)\/index\.html$/, /^\w\w\/(?:weather|guide)\/index\.html$/, /^404\.html$/, /^sitemap\.xml$/, /^runs\//,
].findIndex((pattern) => pattern.test(key));

describe("the writes of a run (order, keys, headers)", () => {
  /** The writes of both stores in one order. */
  const ordered = async (world: ReturnType<typeof publication>, options: RunOptions) => {
    const calls: string[] = [];
    for (const store of [world.site, world.state]) {
      const write = store.write.bind(store);
      store.write = async (key, bytes, info) => { calls.push(key); return write(key, bytes, info); };
    }
    return { calls, result: await world.run(options) };
  };

  it("has the specified keys, order, types and digests", async () => {
    const world = publication();
    const { calls, result } = await ordered(world, { cities, now: runAt, policy: storing });
    expect(result.ok).toBe(true);
    const classes = calls.map(classOf);
    expect(classes).toEqual([...classes].sort((first, second) => first - second));
    expect([0, 1, 2, 3, 4, 5, 6].map((kind) => classes.filter((found) => found === kind).length)).toEqual([62, 1, 62 + 56 + 21, 14, 1, 1, 1]);
    expect(new Set(calls).size).toBe(calls.length);
    const html = ["text/html; charset=utf-8", "public, max-age=0, must-revalidate"];
    for (const [key, { bytes, sha256: digest, contentType, cacheControl }] of world.site.objects) {
      expect(digest, key).toBe(sha256(bytes));
      expect([contentType, cacheControl], key).toEqual(key === "sitemap.xml" ? ["application/xml; charset=utf-8", html[1]]
        : key.startsWith("site-assets/") ? ["text/css; charset=utf-8", "public, max-age=31536000, immutable"] : html);
    }
    expect(world.site.objects.has("manifest.json")).toBe(false);
    for (const [key, { contentType, cacheControl }] of world.state.objects) expect([contentType, cacheControl], key).toEqual(["application/json", undefined]);
    expect(world.site.text("sitemap.xml")!.match(/<loc>/g)).toHaveLength(156);
  });

  it("touches no protected object and lists only its own prefixes", async () => {
    const world = publication();
    const others = ["index.html", "ko/index.html", "ko/compare/index.html", "ko/widget/index.html", "landing-assets/a/landing.css", "robots.txt", "app-ads.txt", "ads.txt", "mobile/privacy.html", "og/a.png", "favicon.ico"];
    for (const key of others) world.site.put(key, `kept ${key}`);
    const result = await world.run({ cities: some, now: runAt });
    for (const key of others) expect(world.site.text(key)).toBe(`kept ${key}`);
    const lists = result.siteCalls.filter((call) => call.startsWith("list ")).map((call) => call.slice(5));
    expect(lists.sort()).toEqual([...languages.flatMap((language) => ["about", "guide", "help", "updates", "weather"].map((section) => `${language}/${section}/`)), "404.html", "site-assets/", "sitemap.xml"].sort());
    expect(result.siteCalls.some((call) => others.some((key) => call.endsWith(` ${key}`)))).toBe(false);
  });

  it("skips every file that did not change", async () => {
    const world = publication();
    await world.run({ cities: some, now: runAt, policy: storing });
    const { calls, result } = await ordered(world, { cities: some, now: runAt + 1000, policy: storing });
    expect(result.ok).toBe(true);
    expect(calls).toEqual(["answers/seoul.json", "answers/busan.json", "answers/new-york.json", result.runs[0]]);
  });

  it("takes the sitemap over from the manual release", async () => {
    const world = publication();
    world.site.put("sitemap.xml", testSources().marketingSitemap, { sha256: undefined, cacheControl: "public, max-age=3600" });
    await world.run({ cities: some, now: runAt });
    expect(world.site.objects.get("sitemap.xml")).toMatchObject({ cacheControl: "public, max-age=0, must-revalidate", contentType: "application/xml; charset=utf-8" });
  });

  it("does not write equal bytes again because of a wrong header, but reports it", async () => {
    const world = publication();
    await world.run({ cities: some, now: runAt });
    for (const [key, info] of [["en/help/index.html", { contentType: "binary/octet-stream" }], [file(seoul), { cacheControl: "public, max-age=3600" }]] as const) {
      const object = world.site.objects.get(key)!;
      world.site.objects.set(key, { ...object, ...info });
    }
    const result = await world.run({ cities: some, now: runAt });
    expect([result.ok, result.pages]).toEqual([true, []]);
    for (const key of ["en/help/index.html", file(seoul)]) expect(result.log.filter((line) => line.includes(key) && line.includes("operator"))).toHaveLength(1);
  });

  it("never writes a stylesheet key that exists", async () => {
    const first = publication();
    await first.run({ cities: some, now: runAt });
    const key = [...first.site.objects.keys()].find((name) => name.startsWith("site-assets/"))!;
    const css = first.site.text(key)!;

    const undigested = publication();
    undigested.site.put(key, css, { sha256: undefined, contentType: "text/css; charset=utf-8", cacheControl: "public, max-age=31536000, immutable" });
    const kept = await undigested.run({ cities: some, now: runAt });
    expect([kept.ok, kept.pages.includes(key)]).toEqual([true, false]);

    for (const info of [{}, { sha256: undefined }, { sha256: sha256(css) }]) {
      const other = publication();
      other.site.put(key, `${css} `, info);
      const result = await other.run({ cities: some, now: runAt, policy: storing });
      expect([result.ok, result.pages, result.answers, result.runs.length]).toEqual([false, [], [], 1]);
      expect(other.site.text(key)).toBe(`${css} `);
    }
  });
});

describe("a failure", () => {
  const nothingButSummary = (result: Awaited<ReturnType<ReturnType<typeof publication>["run"]>>) =>
    expect([result.ok, result.pages, result.answers, result.runs.length]).toEqual([false, [], [], 1]);

  it.each([
    ["site", "list ko/weather/"], ["site", "list es/updates/"], ["site", "list sitemap.xml"], ["site", `read ${file(seoul)}`], ["site", "head en/help/index.html"],
    ["site", "head sitemap.xml"], ["state", "list answers/"], ["state", "read answers/seoul.json"],
  ] as const)("of access to the %s store (%s) stops the run before a request or a write", async (name, call) => {
    const world = publication();
    await world.run({ cities: some, now: runAt, policy: storing });
    world[name].broken.add(call);
    const result = await world.run({ cities: some, now: runAt, policy: storing });
    nothingButSummary(result);
    expect(result.requests).toEqual([]);
  });

  it("to read the published stylesheet names the step and its key", async () => {
    const world = publication();
    await world.run({ cities: some, now: runAt });
    const key = [...world.site.objects.keys()].find((name) => name.startsWith("site-assets/"))!;
    world.site.broken.add(`read ${key}`);
    const result = await world.run({ cities: some, now: runAt, policy: storing });
    nothingButSummary(result);
    expect(result.log.join("\n")).toContain(`Read ${key}: `);
    expect(result.log.join("\n")).not.toContain("Unexpected");
  });

  it("to read a listed object is not a missing object", async () => {
    const world = publication();
    await world.run({ cities: some, now: runAt });
    const list = world.site.list.bind(world.site);
    world.site.list = async (prefix) => [...await list(prefix), ...(prefix === "ja/weather/" ? [file(tokyo)] : [])];
    nothingButSummary(await world.run({ cities: some, now: runAt }));
  });

  it.each([
    ["to read the sources", () => { throw new Error("No committed history"); }],
    ["to build the pages", () => ({ ...testSources(), gitFacts: undefined })],
    ["of the list of marketing pages", () => ({ ...testSources(), marketingSitemap: "<urlset/>" })],
  ])("%s writes the summary only", async (_name, sources) => {
    const world = publication();
    const result = await world.run({ cities: some, now: runAt, policy: storing, sources });
    nothingButSummary(result);
    expect([result.requests, result.siteCalls]).toEqual([[], []]);
  });

  it("of the tree check writes neither answers nor pages", async () => {
    // The name of the city reads like a place that no text was put into.
    const result = await publication().run({ cities: [{ ...seoul, name: "{name}" }, busan], now: runAt, policy: storing });
    nothingButSummary(result);
    expect(result.requests).toEqual(["seoul", "busan"]);
    expect(result.log.join("\n")).toContain("/ko/weather/seoul/");
  });

  const stylesheet = async () => {
    const world = publication();
    await world.run({ cities: some, now: runAt });
    return [...world.site.objects.keys()].find((key) => key.startsWith("site-assets/"))!;
  };
  it.each([
    ["an answer", "state", "answers/busan.json"], ["the stylesheet", "site", ""], ["a city page", "site", file(busan)], ["a content page", "site", "fr/guide/widgets/index.html"],
    ["an index", "site", "ko/weather/index.html"], ["the not-found page", "site", "404.html"], ["the sitemap", "site", "sitemap.xml"],
  ] as const)("to write %s stops there, and the next run writes the rest", async (_name, store, name) => {
    const key = name || await stylesheet();
    const world = publication();
    world[store].broken.add(`write ${key}`);
    const calls: string[] = [];
    for (const each of [world.site, world.state]) {
      const write = each.write.bind(each);
      each.write = async (written, bytes, info) => { calls.push(written); return write(written, bytes, info); };
    }
    const result = await world.run({ cities: some, now: runAt, policy: storing });
    expect(result.ok).toBe(false);
    expect(calls.slice(-2)).toEqual([key, result.runs[0]]);
    expect(world.site.objects.has("sitemap.xml")).toBe(false);
    expect(result.summary.written.map((entry: any) => entry.key)).toEqual(calls.slice(0, -2));
    // Every page that is public has its stylesheet.
    if ([...world.site.objects.keys()].some((written) => written.endsWith(".html"))) expect([...world.site.objects.keys()].some((written) => written.startsWith("site-assets/"))).toBe(true);

    world[store].broken.clear();
    const written = new Set(result.pages.filter((page) => page !== key));
    const next = await world.run({ cities: some, now: runAt, policy: storing });
    expect(next.ok).toBe(true);
    expect(next.pages.filter((page) => written.has(page))).toEqual([]);
    expect(next.pages.at(-1)).toBe("sitemap.xml");
    const clean = publication();
    await clean.run({ cities: some, now: runAt, policy: storing });
    expect(snapshot(world.site)).toEqual(snapshot(clean.site));
  });

  it("to write the summary fails the run and keeps the pages", async () => {
    const world = publication();
    const write = world.state.write.bind(world.state);
    world.state.write = async (key, bytes, info) => {
      if (key.startsWith("runs/")) throw new Error("AWS put-object failed (AccessDenied)");
      return write(key, bytes, info);
    };
    const result = await world.run({ cities: some, now: runAt });
    expect(result.ok).toBe(false);
    expect(world.site.objects.has("sitemap.xml")).toBe(true);
    expect(result.log.join("\n")).toContain("summary");
  });
});

describe("the way from the marketing pages", () => {
  const checkedIn = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

  it.each<[string, (html: string) => string, string]>([
    // The Korean city index still leads to the guides, but those of the other languages are then four links away.
    ["the guide link", (html) => html.replace('href="/ko/guide/"', 'href="/ko/widget/"'), "/en/guide/uv-index/"],
    ["the guide link to a template", (html) => html.replace(/<a href="\/ko\/guide\/">.*?<\/a>/, (link) => `<template>${link}</template>`), "/en/guide/uv-index/"],
    ["every new link", (html) => html.replaceAll(/href="\/ko\/(?:weather|guide|help)\/"/g, 'href="/ko/widget/"'), "/ko/weather/"],
  ])("stops a run before it writes a page or an answer when the marketing pages lose %s", async (_name, change, lost) => {
    const sources = () => {
      const all = testSources();
      return { ...all, marketingPages: new Map([...all.marketingPages].map(([address, html]) => [address, change(html)])) };
    };
    const world = publication();
    const stopped = await world.run({ cities: [seoul], now: runAt, policy: storing, sources });
    expect([stopped.ok, stopped.pages, stopped.answers]).toEqual([false, [], []]);
    expect(stopped.summary).toMatchObject({ written: [] });
    expect(stopped.log.join("\n")).toContain(`${lost} (reachability)`);
  });

  it("uses the same linked pages as the manual release, and writes none of them", async () => {
    const { marketingPages } = checkoutSources(fileURLToPath(new URL("../../", import.meta.url)));
    expect([...marketingPages]).toEqual([
      ["/", "landing/ko/index.html"], ["/ko/compare/", "landing/ko/compare/index.html"], ["/ko/widget/", "landing/ko/widget/index.html"],
    ].map(([address, path]) => [address, linkPage(checkedIn(path), address)]));
    const { pages } = await publication().run({ cities: [seoul], now: runAt });
    expect(pages.filter((key) => ["index.html", "ko/compare/index.html", "ko/widget/index.html"].includes(key) || key.startsWith("landing-assets/"))).toEqual([]);
  }, 60_000);
});

describe("the run summary and the log", () => {
  it("name the outcomes and the written keys with their times, and nothing else", async () => {
    const world = publication();
    let now = runAt;
    const result = await world.run({ cities: [seoul, busan], now, policy: storing, answers: { busan: 503 }, clock: () => (now += 1) });
    expect(Object.keys(result.summary)).toEqual(["startedAt", "endedAt", "commit", "cities", "written"]);
    expect(result.summary).toMatchObject({
      startedAt: new Date(runAt + 1).toISOString(), commit: "0123456789abcdef0123456789abcdef01234567",
      cities: [{ city: "seoul", outcome: "accepted", dataTime }, { city: "busan", outcome: "failed", dataTime: null }],
    });
    for (const city of result.summary.cities) expect(Object.keys(city)).toEqual(["city", "outcome", "dataTime"]);
    const { written, endedAt } = result.summary;
    expect(written.map(({ key }: any) => key)).toEqual([...result.answers, ...result.pages]);
    const times = written.map((entry: any) => { expect(Object.keys(entry)).toEqual(["key", "at"]); return Date.parse(entry.at); });
    expect(times).toEqual([...times].sort((first, second) => first - second));
    expect(Date.parse(endedAt)).toBeGreaterThan(times.at(-1));
    expect(result.runs[0]).toBe(`runs/${new Date(runAt + 1).toISOString().replaceAll(":", "-")}-0123456789ab.json`);
  });

  it("hold no weather, server text or air", async () => {
    const answer = { ...answerFor(seoul, "airkorea"), address: "PRIVATE-ADDRESS" };
    answer.current.weather = "PRIVATE-TEXT";
    const result = await publication().run({ cities: [seoul, busan], now: runAt, policy: syntheticPolicy, answers: { seoul: answer, busan: 503 } });
    const text = JSON.stringify([result.log, result.summary]);
    expect(text).not.toMatch(/PRIVATE|private error|23\.4|PM10|pm10|temperature|https?:/);
  });

  it("are written when the commit cannot be read", async () => {
    const { publishSite } = await import("./publish.ts");
    const world = publication();
    const ok = await publishSite({
      site: world.site, state: world.state, clock: () => runAt, policy: releasePolicy, cities: some, log: () => undefined, sources: async () => testSources(),
      transport: async () => { throw new Error("No request may be made"); }, commit: () => { throw new Error("not a repository"); },
    });
    expect([ok, world.site.writes()]).toEqual([false, []]);
    expect(JSON.parse(world.state.text(world.state.writes()[0])!)).toMatchObject({ commit: null, cities: [], written: [] });
  });
});

describe("the command of the job", () => {
  const root = fileURLToPath(new URL("../../", import.meta.url));
  /** Answers `aws s3api` commands from objects in memory. No AWS CLI runs. */
  const bucketRunner = () => {
    const objects = new Map<string, any>();
    const commands: string[] = [];
    const run = async (args: readonly string[]) => {
      const option = (name: string) => args[args.indexOf(name) + 1];
      const [bucket, key] = [option("--bucket"), option("--key")];
      const path = `${bucket}/${key}`;
      commands.push(args[1] === "list-objects-v2" ? `list ${bucket}/${option("--prefix")}` : `${args[1]} ${path}`);
      if (args[1] === "list-objects-v2") {
        const names = [...objects.keys()].filter((name) => name.startsWith(`${bucket}/${option("--prefix")}`)).map((name) => ({ Key: name.slice(bucket.length + 1) }));
        return JSON.stringify({ IsTruncated: false, KeyCount: names.length, ...(names.length ? { Contents: names } : {}) });
      }
      if (args[1] === "put-object") {
        const [name, value] = option("--metadata").split("=");
        objects.set(path, { bytes: readFileSync(option("--body")), info: { ContentType: option("--content-type"), Metadata: { [name]: value }, ...(args.includes("--cache-control") ? { CacheControl: option("--cache-control") } : {}) } });
        return "{}";
      }
      const object = objects.get(path);
      if (!object) throw new Error("AWS call failed (404)");
      if (args[1] === "get-object") writeFileSync(args[6], object.bytes);
      return JSON.stringify({ ...object.info, ContentLength: object.bytes.length });
    };
    return { objects, commands, run };
  };
  const context = (run: (args: readonly string[]) => Promise<string>, log: string[]) => ({
    root, run, clock: () => runAt, log: (line: string) => { log.push(line); },
    env: { LANDING_BUCKET: "synthetic-landing", STATE_BUCKET: "synthetic-state" } as Record<string, string | undefined>,
    transport: async (url: string) => {
      const city = cities.find(({ lat, lon }) => url.includes(`/coord/${lat},${lon}?`))!;
      return new Response(JSON.stringify(answerFor(city)), { headers: { "Content-Type": "application/json" } });
    },
  });

  it("publishes the repository's pages and 62 cities with the release policy, and nothing in a second run", async () => {
    const [store, log] = [bucketRunner(), [] as string[]];
    expect(await publishFromCheckout(context(store.run, log)), log.join("\n")).toBe(true);
    const keys = [...store.objects.keys()];
    expect(keys.filter((key) => key.startsWith("synthetic-landing/"))).toHaveLength(156 - 3 + 3);
    expect(keys.filter((key) => key.startsWith("synthetic-state/")).map((key) => key.split("/")[1])).toEqual(["runs"]);
    expect(store.objects.get("synthetic-landing/sitemap.xml").bytes.toString().match(/<loc>/g)).toHaveLength(156);
    expect(log.join("\n")).not.toMatch(/synthetic-/);
    store.commands.length = 0;
    expect(await publishFromCheckout({ ...context(store.run, log), clock: () => runAt + 1000 })).toBe(true);
    expect(store.commands.filter((command) => command.startsWith("put-object")).map((command) => command.split("/")[1])).toEqual(["runs"]);
  }, 60_000);

  it.each([
    ["LANDING_BUCKET", ["list synthetic-state/answers/", "put-object synthetic-state/runs"]],
    ["STATE_BUCKET", []],
  ])("fails without %s and writes no page", async (name, expected) => {
    const [store, log] = [bucketRunner(), [] as string[]];
    const settings = context(store.run, log);
    expect(await publishFromCheckout({ ...settings, env: { ...settings.env, [name]: undefined } })).toBe(false);
    expect(store.commands.filter((command) => !command.startsWith("list synthetic-landing/")).map((command) => command.replace(/(runs)\/.*/, "$1"))).toEqual(expected);
    expect(log.join("\n")).toContain("bucket name");
  }, 60_000);
});
