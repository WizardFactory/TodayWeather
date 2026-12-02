import { describe, expect, it } from "vitest";
import { PLACES, type Place } from "@todayweather/core";
import {
  SALT_KEY,
  STATE_KEY,
  addPlace,
  clearLocalData,
  defaultState,
  removePlace,
  resolvePlace,
  restoreState,
  canonicalSalt,
  usableSalt,
  startSalt,
  weatherKey,
  writePreferences,
  type SaltLocks,
  type SavedState,
} from "../src/state";
import { placeSegment, savedPlaceForSegment } from "../src/addresses";
import { addressKey } from "../src/address-key";
import { linkArrivalPlace } from "../src/deeplink";

// Test doubles: an in-memory Storage shared by "tabs" and a FIFO lock manager like Web Locks.
function memoryStorage() {
  const data = new Map<string, string>();
  const writes: string[] = [];
  const failReads = new Set<string>();
  const failWrites = new Set<string>();
  const keepOnRemove = new Set<string>();
  return {
    data,
    writes,
    failReads,
    failWrites,
    keepOnRemove,
    getItem(k: string) {
      if (failReads.has(k)) throw new DOMException("denied", "SecurityError");
      return data.get(k) ?? null;
    },
    setItem(k: string, v: string) {
      if (failWrites.has(k)) throw new DOMException("full", "QuotaExceededError");
      writes.push(k);
      data.set(k, String(v));
    },
    removeItem(k: string) {
      if (failWrites.has(k)) throw new DOMException("denied", "SecurityError");
      if (!keepOnRemove.has(k)) data.delete(k);
    },
  };
}
function fakeLocks() {
  let tail: Promise<unknown> = Promise.resolve();
  const names: string[] = [];
  const locks = {
    names,
    request<T>(name: string, callback: () => T | Promise<T>): Promise<T> {
      names.push(name);
      const run = tail.then(callback);
      tail = run.catch(() => undefined);
      return run;
    },
  };
  return locks satisfies SaltLocks;
}
let counter = 0;
const random = (bytes: Uint8Array<ArrayBuffer>) => bytes.map(() => ++counter & 255);
const coordinate = (lat: number, lon: number, extra: Partial<Place> = {}): Place => ({
  id: `p_${lat}_${lon}`,
  name: `${lat},${lon}`,
  address: "",
  country: "KR",
  lat,
  lon,
  ...extra,
});
const seed = (storage: ReturnType<typeof memoryStorage>, state: SavedState) =>
  storage.data.set(STATE_KEY, JSON.stringify(state));
const S = /^s_[a-z2-7]{13}$/;
/** Bytes 0..31 and 100..131 in base64url without padding. */
const CANONICAL = "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8";
const OTHER = "ZGVmZ2hpamtsbW5vcHFyc3R1dnd4eXp7fH1-f4CBgoM";

describe("address salt (AD-1, AD-5, AD-12)", () => {
  it("AD-12 two tabs starting together create one salt and agree on it", async () => {
    const storage = memoryStorage();
    const locks = fakeLocks();
    const [a, b] = await Promise.all([startSalt(storage, locks, random), startSalt(storage, locks, random)]);
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(b).toBe(a);
    expect(storage.writes.filter((k) => k === SALT_KEY)).toHaveLength(1);
    expect(locks.names.every((n) => n === "tw.web.v1.address-salt")).toBe(true);
    // A later start reads it without the lock and never writes it again.
    expect(await startSalt(storage, locks, random)).toBe(a);
    expect(storage.writes.filter((k) => k === SALT_KEY)).toHaveLength(1);
  });

  it("AD-12 a salt that cannot be read is never replaced; the session makes no s_ address", async () => {
    const storage = memoryStorage();
    storage.data.set(SALT_KEY, CANONICAL);
    storage.failReads.add(SALT_KEY);
    expect(await startSalt(storage, fakeLocks(), random)).toBeNull();
    expect(storage.writes).toEqual([]);
    storage.failReads.clear();
    expect(await startSalt(storage, fakeLocks(), random)).toBe(CANONICAL);
  });

  it.each([
    ["too short", "short"],
    ["25 characters that do not decode", "a".repeat(25)],
    ["44 characters", CANONICAL + "A"],
    ["padding", CANONICAL.slice(0, 42) + "="],
    ["43 characters whose last one has spare bits set", CANONICAL.slice(0, 42) + "B"],
    ["standard base64 alphabet", "+" + CANONICAL.slice(1)],
  ])("CODEX-3285-22 a stored salt that is not canonical (%s) is not used and not overwritten", async (_, value) => {
    expect(canonicalSalt(value)).toBe(false);
    const storage = memoryStorage();
    storage.data.set(SALT_KEY, value);
    expect(await startSalt(storage, fakeLocks(), random)).toBeNull();
    expect(storage.data.get(SALT_KEY)).toBe(value);
    expect(storage.writes).toEqual([]);
  });

  it("CODEX-3285-22 a created salt is used only when the value read back equals the value written", async () => {
    expect(canonicalSalt(CANONICAL)).toBe(true);
    const storage = memoryStorage();
    const replacing = {
      ...storage,
      getItem: (k: string) => (k === SALT_KEY && storage.data.has(k) ? OTHER : storage.getItem(k)),
    };
    expect(await startSalt(replacing, fakeLocks(), random)).toBeNull();
  });

  it("CODEX-3285-31 one rule decides whether a stored value is usable: Web Locks present and canonical", () => {
    const locks = fakeLocks();
    expect(usableSalt(CANONICAL, locks)).toBe(CANONICAL);
    expect(usableSalt(CANONICAL, null)).toBeNull();
    expect(usableSalt("a".repeat(41), locks)).toBeNull();
    expect(usableSalt(null, locks)).toBeNull();
    expect(usableSalt(undefined, locks)).toBeNull();
  });

  it("AD-12 without Web Locks, or when the salt cannot be written, no salt is used", async () => {
    const storage = memoryStorage();
    storage.data.set(SALT_KEY, CANONICAL);
    expect(await startSalt(storage, null, random)).toBeNull();
    const empty = memoryStorage();
    empty.failWrites.add(SALT_KEY);
    expect(await startSalt(empty, fakeLocks(), random)).toBeNull();
    expect(placeSegment([coordinate(1, 2)], null, "p_1_2")).toBe("p_1_2");
  });

  it("AD-5 preferences saved before this change get addresses at the first start, unchanged", async () => {
    const storage = memoryStorage();
    const here = coordinate(37.571, 126.977, { current: true });
    seed(storage, { ...defaultState(), places: [PLACES[0], coordinate(35.1, 129), here], selectedId: here.id });
    const before = storage.data.get(STATE_KEY);
    const salt = await startSalt(storage, fakeLocks(), random);
    const state = restoreState(storage);
    expect(placeSegment(state.places, salt, "seoul")).toBe("seoul");
    expect(placeSegment(state.places, salt, "p_35.1_129")).toMatch(S);
    expect(placeSegment(state.places, salt, here.id)).toMatch(S);
    expect(storage.data.get(STATE_KEY)).toBe(before);
  });
});

describe("derived addresses resolve (AD-6, AD-7, AD-8, AD-10)", () => {
  it("AD-6 AD-10 the address is stable across a restart, a current-location fix and an older build's rewrite", async () => {
    const storage = memoryStorage();
    const salt = await startSalt(storage, fakeLocks(), random);
    let state = addPlace(addPlace(defaultState(), PLACES[1]), coordinate(37.5, 127, { current: true }));
    const address = placeSegment(state.places, salt, "p_37.5_127");
    // A new fix replaces the entry: same address (AD-6).
    state = addPlace(state, coordinate(37.6, 127.1, { current: true }));
    expect(placeSegment(state.places, salt, "p_37.6_127.1")).toBe(address);
    expect(resolvePlace(state, address, salt)?.id).toBe("p_37.6_127.1");
    // Restart: the same salt, the same address.
    seed(storage, state);
    const again = await startSalt(storage, fakeLocks(), random);
    expect(again).toBe(salt);
    // An older build ignores the salt and rewrites the preferences with the fields it knows (AD-10).
    const s = JSON.parse(storage.data.get(STATE_KEY)!);
    storage.data.set(
      STATE_KEY,
      JSON.stringify({
        version: 1,
        places: s.places.map((p: Place) => ({
          id: p.id,
          name: p.name,
          address: p.address,
          country: p.country,
          lat: p.lat,
          lon: p.lon,
          ...(p.current ? { current: true } : {}),
        })),
        selectedId: s.selectedId,
        settings: s.settings,
      }),
    );
    const restored = restoreState(storage);
    const place = resolvePlace(restored, address, await startSalt(storage, fakeLocks(), random));
    expect(place?.id).toBe("p_37.6_127.1");
    expect(restored.selectedId).toBe("p_37.6_127.1");
    expect(weatherKey(place!, restored.settings.units, "ko")).toBe(
      weatherKey(state.places[1], state.settings.units, "ko"),
    );
  });

  it("AD-8 an s_ address resolves only to a place stored in this browser", async () => {
    const salt = await startSalt(memoryStorage(), fakeLocks(), random);
    const home = coordinate(1.5, 2.5);
    const state = addPlace(defaultState(), home);
    const address = placeSegment(state.places, salt, home.id);
    expect(savedPlaceForSegment(state.places, salt, address)).toEqual(home);
    expect(savedPlaceForSegment(removePlace(state, home.id).places, salt, address)).toBeUndefined();
    expect(savedPlaceForSegment(state.places, OTHER, address)).toBeUndefined();
    expect(savedPlaceForSegment(state.places, null, address)).toBeUndefined();
    expect(resolvePlace(defaultState(), address, salt)).toBeUndefined();
  });

  it("CODEX-3285-23 of two entries marked current, only the first has the role key; each opens its own point", () => {
    const first = coordinate(2, 0, { current: true });
    const second = coordinate(3, 0, { current: true });
    const stored = JSON.stringify({ version: 1, places: [first, second] });
    const state = restoreState({ getItem: () => stored });
    const a = placeSegment(state.places, CANONICAL, first.id);
    const b = placeSegment(state.places, CANONICAL, second.id);
    expect(a).not.toBe(b);
    expect(a).toBe(`s_${addressKey(CANONICAL, { id: "x", current: true })}`);
    expect(b).toBe(`s_${addressKey(CANONICAL, { id: second.id })}`);
    expect(resolvePlace(state, a, CANONICAL)).toMatchObject({ lat: 2, lon: 0 });
    expect(resolvePlace(state, b, CANONICAL)).toMatchObject({ lat: 3, lon: 0 });
  });

  it("CODEX-3285-5 CODEX-3285-28 a catalog ID is kept only at exactly the catalog point; any other point gets its coordinate ID", () => {
    const imported = JSON.stringify({
      version: 1,
      places: [
        { ...PLACES[0], name: "Imported", lat: 44, lon: 21 },
        PLACES[1],
        // 0.01° to 0.04° away: no longer kept (CODEX-3285-28).
        { ...PLACES[2], name: "Near", lat: PLACES[2].lat + 0.03 },
        // The catalog point, written with more digits: the same rounded point keeps its ID.
        { ...PLACES[3], lat: PLACES[3].lat + 0.0002 },
        coordinate(44, 21),
      ],
      selectedId: PLACES[0].id,
    });
    const state = restoreState({ getItem: () => imported });
    // Name, address and order are kept; a duplicate of a normalised ID is dropped.
    const near = `p_${Math.round((PLACES[2].lat + 0.03) * 1000) / 1000}_${PLACES[2].lon}`;
    expect(state.places.map((p) => [p.id, p.name])).toEqual([
      ["p_44_21", "Imported"],
      [PLACES[1].id, PLACES[1].name],
      [near, "Near"],
      [PLACES[3].id, PLACES[3].name],
    ]);
    expect(state.places[0].address).toBe(PLACES[0].address);
    expect(state.selectedId).toBe("p_44_21");
    expect(placeSegment(state.places, CANONICAL, "p_44_21")).toMatch(S);
  });

  it("CODEX-3285-32 every stored ID is a catalog ID at its exact point or the coordinate ID of the place's own point", () => {
    const stored = JSON.stringify({
      version: 1,
      places: [
        // The reviewer's case: a coordinate ID that names another point.
        { ...coordinate(0, 0), name: "Mismatch", lat: 44, lon: 21 },
        // A valid coordinate ID, written with the same rounding, stays.
        coordinate(1.5, 2.5),
        // Any other ID (an old or hand-made backup) gets the coordinate ID of its point.
        { ...coordinate(0, 0), id: "future-city", name: "Future", lat: 3.25, lon: 4.5 },
        // A coordinate ID with a different spelling of the same point is rewritten to the canonical one.
        { ...coordinate(5, 6), id: "p_5.000_6" },
      ],
      selectedId: "p_0_0",
    });
    const state = restoreState({ getItem: () => stored });
    expect(state.places.map((p) => [p.id, p.name])).toEqual([
      ["p_44_21", "Mismatch"],
      ["p_1.5_2.5", "1.5,2.5"],
      ["p_3.25_4.5", "Future"],
      ["p_5_6", "5,6"],
    ]);
    expect(state.selectedId).toBe("p_44_21");
    // The p_0_0 link arrival no longer finds a place that is not at 0,0; a valid p_ place is still found.
    expect(linkArrivalPlace(state.places, "p_0_0")).toBeUndefined();
    expect(linkArrivalPlace(state.places, "p_1.5_2.5")?.name).toBe("1.5,2.5");
    for (const p of state.places)
      if (p.id.startsWith("p_")) expect(p.id).toBe(`p_${p.lat}_${p.lon}`);
  });

  it("CODEX-3285-34 a selection on an entry merged into another at the same point selects the kept entry", () => {
    const stored = JSON.stringify({
      version: 1,
      places: [PLACES[0], coordinate(44, 21), { ...coordinate(0, 0), id: "legacy-saved", lat: 44, lon: 21 }],
      selectedId: "legacy-saved",
    });
    const state = restoreState({ getItem: () => stored });
    expect(state.places.map((p) => p.id)).toEqual(["seoul", "p_44_21"]);
    expect(state.selectedId).toBe("p_44_21");
  });

  it("CODEX-3285-30 a repeated catalog ID: the first occurrence wins, and the selection follows only the kept entry", () => {
    const restore = (places: object[]) =>
      restoreState({ getItem: () => JSON.stringify({ version: 1, places, selectedId: "seoul" }) });
    const elsewhere = { ...PLACES[0], name: "Imported", lat: 44, lon: 21 };
    // The catalog city first: it stays; the later copy elsewhere is a duplicate of "seoul" and is dropped.
    const first = restore([PLACES[0], elsewhere, PLACES[1]]);
    expect(first.places.map((p) => p.id)).toEqual(["seoul", PLACES[1].id]);
    expect(first.selectedId).toBe("seoul");
    // The copy elsewhere first: it is kept under its coordinate ID, the later catalog copy is dropped.
    const second = restore([elsewhere, PLACES[0], PLACES[1]]);
    expect(second.places.map((p) => p.id)).toEqual(["p_44_21", PLACES[1].id]);
    expect(second.selectedId).toBe("p_44_21");
    // A normalised ID that repeats an existing coordinate ID: the first entry wins and keeps the selection mapping.
    const third = restore([coordinate(44, 21), elsewhere]);
    expect(third.places.map((p) => [p.id, p.name])).toEqual([["p_44_21", "44,21"]]);
    expect(third.selectedId).toBe("p_44_21");
  });

  it("AD-7 an imported coordinate place resolves with this browser's salt; the backup carries no salt", async () => {
    const salt = await startSalt(memoryStorage(), fakeLocks(), random);
    const backup = JSON.stringify({ version: 1, places: [coordinate(3.5, 4.5)] });
    const imported = restoreState({ getItem: () => backup });
    const address = placeSegment(imported.places, salt, "p_3.5_4.5");
    expect(address).toMatch(S);
    expect(resolvePlace(imported, address, salt)?.id).toBe("p_3.5_4.5");
    expect(backup).not.toContain(salt!);
  });
});

describe("confirmed writes (AD-14, CODEX-3285-6, CODEX-3285-18)", () => {
  it("CODEX-3285-6 CODEX-3285-20 a save or import counts when setItem completes, and not when it throws", () => {
    const storage = memoryStorage();
    expect(writePreferences(storage, "{\"version\":1}")).toBe(true);
    storage.failWrites.add(STATE_KEY);
    expect(writePreferences(storage, "{\"version\":2}")).toBe(false);
    expect(storage.data.get(STATE_KEY)).toBe("{\"version\":1}");
    // No read-back: a completed write counts, also when a later read would fail.
    storage.failWrites.clear();
    storage.failReads.add(STATE_KEY);
    expect(writePreferences(storage, "{\"version\":3}")).toBe(true);
    expect(storage.data.get(STATE_KEY)).toBe("{\"version\":3}");
  });

  const database = (outcome: "success" | "error" | "blocked") => ({
    deleteDatabase() {
      const request: Record<string, (() => void) | undefined> = {};
      queueMicrotask(() =>
        (outcome === "success" ? request.onsuccess : outcome === "error" ? request.onerror : request.onblocked)?.(),
      );
      return request as unknown as IDBOpenDBRequest;
    },
  });
  const filled = () => {
    const storage = memoryStorage();
    for (const key of [STATE_KEY, "tw.web.v1.display", SALT_KEY]) storage.data.set(key, "x");
    return storage;
  };

  it("CODEX-3285-18 clearing succeeds only when every removal is confirmed", async () => {
    const ok = filled();
    expect(await clearLocalData(ok, database("success"))).toBe(true);
    expect([...ok.data.keys()]).toEqual([]);
    expect(await clearLocalData(filled(), database("blocked"))).toBe(false);
    expect(await clearLocalData(filled(), database("error"))).toBe(false);
    const throwing = filled();
    throwing.failWrites.add(STATE_KEY);
    expect(await clearLocalData(throwing, database("success"))).toBe(false);
    expect(throwing.data.has(STATE_KEY)).toBe(true);
    const sticky = filled();
    sticky.keepOnRemove.add(SALT_KEY);
    expect(await clearLocalData(sticky, database("success"))).toBe(false);
  });
});
