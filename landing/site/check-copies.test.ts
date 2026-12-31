import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { checkCopies, checkRestore, checkStorage, type CopyListing } from "./check-copies.ts";
import { releasePolicy, type SitePolicy } from "./cities/policy.ts";
import { cityOf, runAt, syntheticPolicy } from "./cities/tests/fixtures.ts";
import { publication, sha256 } from "./cities/tests/publication.ts";

const storing: SitePolicy = { ...releasePolicy, storage: { KMA: { until: "2026-10-01T00:00:00Z", maxHours: 6 } } };
const at = (hour: number, minute = 0) => new Date(Date.UTC(2026, 8, 24, hour, minute)).toISOString();
const copy = (city: string, hour: number, more: object = {}) => ({ key: `answers/${city}.json`, source: "KMA", fetchedAt: at(hour), ...more });
const listing = (listedAt: string, { current = [], versions = [], backups = [], recovery = [] }: Partial<Record<"current" | "versions" | "backups" | "recovery", object[]>> = {}) =>
  ({ listedAt, complete: true, places: { current, versions, backups, recovery } }) as CopyListing;

/** Seoul's answer of 00:00 has to be gone by 06:00. */
const evidence = (change: object = {}) => ({
  inventory: listing(at(1), { current: [copy("seoul", 0)], versions: [copy("seoul", 0, { versionId: "v1" })] }),
  removals: [{ place: "current", ...copy("seoul", 0), removedAt: at(5) }, { place: "versions", ...copy("seoul", 0, { versionId: "v1" }), removedAt: at(5) }],
  confirmation: listing(at(5, 30)),
  ...change,
});
const check = (value: unknown, now = Date.parse(at(7)), policy = storing) => checkStorage(value, policy, now);

describe("the storage limit of private weather", () => {
  it("is met by a removal and a fresh complete listing before the deadline", () => {
    expect(check(evidence())).toEqual({ ok: true, problems: [], pending: [] });
    expect(check(evidence({ confirmation: listing(at(6)) })).ok).toBe(true);
  });

  it("is missed by a listing one minute after the deadline, although every copy is gone", () => {
    const { ok, problems } = check(evidence({ confirmation: listing(at(6, 1)) }));
    expect(ok).toBe(false);
    expect(problems.join("\n")).toMatch(/answers\/seoul\.json.*missed/);
  });

  it("is missed by a removal after the deadline", () => {
    const { removals } = evidence();
    const late = removals.map((entry) => ({ ...entry, removedAt: at(6, 5) }));
    expect(check(evidence({ removals: late, confirmation: listing(at(6, 10)) })).problems.join("\n")).toContain("missed");
  });

  it.each([
    ["the current object", { current: [copy("seoul", 0)] }, /current/],
    ["a kept version", { versions: [copy("seoul", 0, { versionId: "v1" })] }, /versions/],
    ["a backup", { backups: [copy("seoul", 0)] }, /backups/],
    ["a recovery copy", { recovery: [copy("seoul", 0)] }, /recovery/],
  ])("is exceeded by %s that is still listed after a failed refresh or a stopped schedule", (_name, places, place) => {
    const left = check({ inventory: listing(at(1), places), removals: [], confirmation: listing(at(6, 30), places) });
    expect(left.ok).toBe(false);
    expect(left.problems.join("\n")).toMatch(place);
    expect(left.problems.join("\n")).toContain("overdue");
    // Before the deadline it is only announced.
    const early = check({ inventory: listing(at(1), places), removals: [], confirmation: listing(at(2), places) }, Date.parse(at(3)));
    expect([early.ok, early.pending.length]).toEqual([true, 1]);
    // An old listing does not make a copy younger.
    expect(check({ inventory: listing(at(1), places), removals: [], confirmation: listing(at(2), places) }, Date.parse(at(6))).ok).toBe(false);
  });

  it("covers a city that left the list and its kept version until both are gone", () => {
    const old = { current: [copy("old-city", 0)], versions: [copy("old-city", 0, { versionId: "v0" })] };
    const removal = (place: "current" | "versions") => ({ place, ...old[place][0], removedAt: at(4) });
    const half = { inventory: listing(at(1), old), removals: [removal("current")], confirmation: listing(at(5), { versions: old.versions }) };
    expect(check(half).problems).toHaveLength(1);
    expect(check({ ...half, removals: [removal("current"), removal("versions")], confirmation: listing(at(5)) }).ok).toBe(true);
  });

  it("takes an object that a later answer replaced as gone, but not one of another place", () => {
    const newer = { current: [copy("seoul", 4)] };
    const one = { inventory: listing(at(1), { current: [copy("seoul", 0)] }), removals: [], confirmation: listing(at(5), newer) };
    expect(check(one)).toMatchObject({ ok: true, pending: [expect.stringContaining("answers/seoul.json")] });
    expect(check({ ...one, inventory: listing(at(1), { backups: [copy("seoul", 0)] }) }).ok).toBe(false);
  });

  it("has the end of the permission as its deadline when that comes first", () => {
    const policy = { ...storing, storage: { KMA: { until: at(3), maxHours: 6 } } };
    expect(check(evidence(), undefined, policy).problems.join("\n")).toContain("missed");
    expect(check(evidence({ removals: evidence().removals.map((entry) => ({ ...entry, removedAt: at(2) })), confirmation: listing(at(2, 30)) }), undefined, policy).ok).toBe(true);
  });

  it.each([
    ["no permission", releasePolicy, {}],
    ["no known limit", { ...storing, storage: { KMA: { until: at(20), maxHours: Number.NaN } } }, {}],
    ["no readable end", { ...storing, storage: { KMA: { until: "later", maxHours: 6 } } }, {}],
    ["an unknown source", storing, { source: "OTHER" }],
    ["no fetch time", storing, { fetchedAt: "yesterday" }],
  ])("allows no copy with %s", (_name, policy, change) => {
    const places = { current: [copy("seoul", 0, change)] };
    const result = check({ inventory: listing(at(1), places), removals: [], confirmation: listing(at(2), places) }, Date.parse(at(3)), policy);
    expect(result.ok).toBe(false);
    expect(result.problems.join("\n")).toMatch(/may not be kept/);
  });

  it("passes without any copy under the release policy", () => {
    expect(check({ inventory: listing(at(1)), removals: [], confirmation: listing(at(2)) }, undefined, releasePolicy)).toEqual({ ok: true, problems: [], pending: [] });
  });

  it.each([
    ["no confirmation", { confirmation: undefined }],
    ["no inventory", { inventory: undefined }],
    ["an incomplete listing", { confirmation: { ...listing(at(5, 30)), complete: false } }],
    ["a place that nobody listed", { confirmation: { ...listing(at(5, 30)), places: { current: [], versions: [], backups: [] } } }],
    ["a listing without a time", { confirmation: listing("today") }],
    ["a listing from the future", { confirmation: listing(at(7, 1)) }],
    ["a listing made before the removal", { confirmation: listing(at(4)) }],
    ["a listing older than the inventory", { confirmation: listing(at(0, 30)) }],
    ["no record of the removal", { removals: [] }],
    ["an unreadable time of removal", { removals: evidence().removals.map((entry) => ({ ...entry, removedAt: "" })) }],
    ["unreadable removals", { removals: "none" }],
    ["an unreadable object", { inventory: listing(at(1), { current: [null as unknown as object] }) }],
  ])("is not shown by evidence with %s", (_name, change) => {
    const { ok, problems } = check(evidence(change));
    expect(ok).toBe(false);
    expect(problems.length).toBeGreaterThan(0);
  });

  describe("contradictory evidence", () => {
    const one = copy("seoul", 0);
    const gone = (change: object = {}) => ({ place: "current", ...one, removedAt: at(5), ...change });
    /** The example of the runbook: listed at 01:00, removed at 05:00, listed again at 05:30. */
    const example = (change: object = {}) => ({ inventory: listing(at(1), { current: [one] }), removals: [gone()], confirmation: listing(at(5, 30)), ...change });

    it("is not the example of the runbook", () => {
      const runbook = readFileSync(new URL("../../docs/operations/landing-deploy.md", import.meta.url), "utf8");
      const [block] = [...runbook.matchAll(/```json\n([\s\S]*?)```/g)].map((match) => match[1]).filter((text) => text.includes('"removals"'));
      expect(check(JSON.parse(block))).toEqual({ ok: true, problems: [], pending: [] });
    });

    it.each([
      ["another source in the inventory than in the removal", { inventory: listing(at(1), { current: [{ ...one, source: "VC" }] }) }, /source/],
      ["another source in the removal than in the inventory", { removals: [gone({ source: "VC" })] }, /source/],
      ["another source in the two listings", { removals: [], confirmation: listing(at(5, 30), { current: [{ ...one, source: "VC" }] }) }, /source/],
      ["a removal before the answer was fetched", { inventory: listing(at(1)), removals: [gone({ fetchedAt: at(2), removedAt: at(1, 30) })] }, /before it was fetched/],
      ["a removal before the inventory that still lists the copy", { removals: [gone({ removedAt: at(0, 30) })] }, /before the inventory/],
      ["an inventory made before its copy was fetched", { inventory: listing(at(-1), { current: [one] }) }, /inventory .*before it was fetched/],
      ["a confirmation made before its copy was fetched", { confirmation: listing(at(5, 30), { current: [copy("seoul", 6)] }) }, /confirmation .*before it was fetched/],
      ["a copy that is still listed after its removal", { confirmation: listing(at(5, 30), { current: [one] }) }, /still listed/],
      ["two times of removal for one copy", { removals: [gone({ removedAt: at(6, 30) }), gone()] }, /twice/],
      ["a copy that one listing names twice", { inventory: listing(at(1), { current: [one, one] }) }, /twice/],
      ["two current objects under one key", { inventory: listing(at(1), { current: [one, copy("seoul", 1)] }) }, /twice/],
      ["a removal in the future", { removals: [gone({ removedAt: at(7, 30) })], confirmation: listing(at(5, 30), { current: [one] }) }, /future/],
    ])("is %s", (_name, change, reason) => {
      // Before every deadline, so that nothing else can refuse the evidence.
      const later: SitePolicy = { ...storing, storage: { KMA: { until: at(23), maxHours: 20 }, VC: { until: at(23), maxHours: 20 } } };
      for (const policy of [storing, later]) {
        const { ok, problems } = check(example(change), undefined, policy);
        expect(ok).toBe(false);
        expect(problems.join("\n")).toMatch(reason);
      }
    });

    it.each([
      ["replaced", { current: [copy("seoul", 4)] }],
      ["gone", {}],
      ["still listed", { current: [one] }],
    ])("is a removal after the confirmation, also of a copy that is %s", (_name, places) => {
      const later: SitePolicy = { ...storing, storage: { KMA: { until: at(23), maxHours: 20 } } };
      const removedLate = example({ removals: [gone({ removedAt: at(5, 31) })], confirmation: listing(at(5, 30), places) });
      for (const policy of [storing, later]) {
        const { ok, problems } = check(removedLate, undefined, policy);
        expect(ok).toBe(false);
        expect(problems.join("\n")).toMatch(/removal .*after the confirmation/);
      }
    });

    it("is not a replacement with a removal up to the confirmation, or without one", () => {
      const replaced = listing(at(5, 30), { current: [copy("seoul", 4)] });
      for (const removals of [[], [gone()], [gone({ removedAt: at(5, 30) })]]) {
        expect(check(example({ removals, confirmation: replaced }))).toMatchObject({ ok: true, problems: [] });
      }
    });

    it("is one version with two fetch times, which would move its deadline", () => {
      const version = (hour: number) => copy("seoul", hour, { versionId: "v1" });
      const moved = check({
        inventory: listing(at(1), { versions: [version(0)] }),
        removals: [{ place: "versions", ...version(0), removedAt: at(5) }],
        confirmation: listing(at(5, 30), { versions: [version(4)] }),
      });
      expect(moved.ok).toBe(false);
      expect(moved.problems.join()).toMatch(/version v1 .*fetch time/);
    });

    it("is not another spelling of the same time", () => {
      expect(check(example({ removals: [gone({ fetchedAt: "2026-09-24T09:00:00+09:00" })] }))).toEqual({ ok: true, problems: [], pending: [] });
    });

    it("is not a removal at the time of a listing, one before an inventory without the copy, or a copy made after the inventory", () => {
      expect(check(example({ removals: [gone({ removedAt: at(1) })] })).ok).toBe(true);
      expect(check(example({ removals: [gone({ removedAt: at(5, 30) })] })).ok).toBe(true);
      expect(check(example({ inventory: listing(at(1)), removals: [gone({ removedAt: at(0, 30) })] })).ok).toBe(true);
      const backup = { backups: [one] };
      expect(check(example({ confirmation: listing(at(5, 30), backup) }), Date.parse(at(5, 45)))).toMatchObject({ ok: true, pending: [expect.stringContaining("backups")] });
    });
  });

  it("is not shown by something else than evidence", () => {
    for (const value of [null, [], "x", {}]) expect(check(value).ok).toBe(false);
  });
});

describe("a restore", () => {
  const seoul = cityOf("seoul");
  const key = "ko/weather/seoul/index.html";
  const pages = async (policy: SitePolicy) => {
    const world = publication();
    await world.run({ cities: [seoul], now: runAt, policy });
    return world.site.objects;
  };
  const restore = (bytes: Buffer, change: object = {}) => checkRestore({ key, bytes, sha256: sha256(bytes), policy: releasePolicy, cities: [seoul], now: runAt, ...change });

  it("is allowed for exact bytes without air", async () => {
    const objects = await pages(releasePolicy);
    expect(restore(objects.get(key)!.bytes)).toBeUndefined();
    expect(restore(objects.get("en/help/index.html")!.bytes, { key: "en/help/index.html" })).toBeUndefined();
  });

  it("is refused for air that is not selected or permitted now, also after the policy change was reverted", async () => {
    const { bytes } = (await pages({ ...syntheticPolicy, storage: {} })).get(key)!;
    expect(restore(bytes)).toContain("not selected");
    expect(restore(bytes, { policy: syntheticPolicy })).toBeUndefined();
    expect(restore(bytes, { policy: syntheticPolicy, now: Date.parse(syntheticPolicy.air.KR.until) })).toContain("no valid permission");
    expect(restore(bytes, { policy: syntheticPolicy, cities: [] })).toContain("not selected");
    for (const change of [{ credit: "Another credit" }, { sourceUrl: "https://www.airkorea.or.kr/other" }, { notices: ["Another notice"] }]) {
      const policy = { ...syntheticPolicy, air: { KR: { ...syntheticPolicy.air.KR, ...change } } };
      expect(restore(bytes, { policy }), JSON.stringify(change)).toContain("differs from its permission");
    }
  });

  it("is refused for other bytes, a missing digest, a foreign key and a page without a marker", async () => {
    const { bytes } = (await pages(releasePolicy)).get(key)!;
    expect(restore(bytes, { sha256: sha256("x") })).toContain("content-sha256");
    expect(restore(bytes, { sha256: "" })).toContain("content-sha256");
    for (const foreign of ["index.html", "ads.txt", "mobile/privacy.html", "ko/weather/../../ads.txt"]) expect(restore(bytes, { key: foreign })).toContain("not a key of the job");
    expect(restore(Buffer.from(bytes.toString().replace(' data-air-source="none"', "")))).toContain("air source");
  });
});

describe("the command", () => {
  const command = (args: string[], files: Record<string, string | Buffer> = {}) => {
    const lines: string[] = [];
    const ok = checkCopies(args, Date.parse(at(7)), (line) => { lines.push(line); }, (path) => {
      if (!(path in files)) throw new Error("ENOENT");
      return Buffer.from(files[path]);
    });
    return { ok, text: lines.join("\n") };
  };

  it("judges the evidence under the release policy, which permits no copy", () => {
    expect(command(["storage", "e.json"], { "e.json": JSON.stringify({ inventory: listing(at(1)), removals: [], confirmation: listing(at(2)) }) }))
      .toEqual({ ok: true, text: "PASSED: 0 problems, 0 pending" });
    const kept = command(["storage", "e.json"], { "e.json": JSON.stringify(evidence()) });
    expect(kept.ok).toBe(false);
    expect(kept.text).toContain("FAIL current answers/seoul.json may not be kept");
  });

  it("allows and refuses a restore", () => {
    const page = "<!doctype html>";
    expect(command(["restore", "en/help/index.html", "p", sha256(page)], { p: page })).toEqual({ ok: true, text: "ALLOWED en/help/index.html under the policy of this checkout" });
    expect(command(["restore", "en/weather/new-york/index.html", "p", sha256(page)], { p: page }).text).toMatch(/^REFUSED .*air source/);
  });

  it("fails for a missing or unreadable file and for other arguments", () => {
    for (const args of [["storage", "none"], ["restore", "404.html", "none", "x"], [], ["storage"], ["delete", "x"], ["restore", "404.html", "p"]]) expect(command(args).ok, args.join(" ")).toBe(false);
    expect(command(["storage", "e"], { e: "{" }).ok).toBe(false);
  });
});
