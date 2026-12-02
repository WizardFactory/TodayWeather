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
  startSalt,
  weatherKey,
  writePreferences,
  type SaltLocks,
  type SavedState,
} from "../src/state";
import { placeSegment, savedPlaceForSegment } from "../src/addresses";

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
    storage.data.set(SALT_KEY, "existing-salt-value-000001");
    storage.failReads.add(SALT_KEY);
    expect(await startSalt(storage, fakeLocks(), random)).toBeNull();
    expect(storage.writes).toEqual([]);
    storage.failReads.clear();
    expect(await startSalt(storage, fakeLocks(), random)).toBe("existing-salt-value-000001");
    // An existing value that is not a valid salt is not overwritten either.
    storage.data.set(SALT_KEY, "short");
    expect(await startSalt(storage, fakeLocks(), random)).toBeNull();
    expect(storage.data.get(SALT_KEY)).toBe("short");
  });

  it("AD-12 without Web Locks, or when the salt cannot be written, no salt is used", async () => {
    const storage = memoryStorage();
    storage.data.set(SALT_KEY, "existing-salt-value-000001");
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
    expect(savedPlaceForSegment(state.places, "another-salt-value-00001", address)).toBeUndefined();
    expect(savedPlaceForSegment(state.places, null, address)).toBeUndefined();
    expect(resolvePlace(defaultState(), address, salt)).toBeUndefined();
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
  it("CODEX-3285-6 a preferences write counts only when it reads back", () => {
    const storage = memoryStorage();
    expect(writePreferences(storage, "{\"version\":1}")).toBe(true);
    storage.failWrites.add(STATE_KEY);
    expect(writePreferences(storage, "{\"version\":2}")).toBe(false);
    expect(storage.data.get(STATE_KEY)).toBe("{\"version\":1}");
    const silent = { getItem: () => "{\"version\":1}", setItem: () => undefined };
    expect(writePreferences(silent, "{\"version\":3}")).toBe(false);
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
