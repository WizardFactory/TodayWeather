import { describe, expect, it } from "vitest";
import { PLACES, type Place } from "@todayweather/core";
import {
  KEYS_KEY,
  STATE_KEY,
  addPlace,
  clearLocalData,
  defaultState,
  dropPlaceKeys,
  readPlaceKeys,
  removePlace,
  resolvePlace,
  restoreState,
  savePlaces,
  startPlaceKeys,
  weatherKey,
  type KeyLocks,
  type SavedState,
} from "../src/state";
import { KEY_PATTERN, placeSegment } from "../src/addresses";

// Test doubles: an in-memory Storage shared by "tabs" and a FIFO lock manager like Web Locks.
function memoryStorage() {
  const data = new Map<string, string>();
  const fail = new Set<string>();
  let locks: ReturnType<typeof fakeLocks> | undefined;
  const writesOutsideLock: string[] = [];
  return {
    data,
    fail,
    writesOutsideLock,
    watch(l: ReturnType<typeof fakeLocks>) {
      locks = l;
    },
    getItem: (k: string) => data.get(k) ?? null,
    setItem(k: string, v: string) {
      if (k === KEYS_KEY && locks && !locks.held) writesOutsideLock.push(k);
      if (fail.has(k)) throw new DOMException("full", "QuotaExceededError");
      data.set(k, String(v));
    },
    removeItem(k: string) {
      if (k === KEYS_KEY && locks && !locks.held) writesOutsideLock.push(k);
      data.delete(k);
    },
  };
}
function fakeLocks() {
  let tail: Promise<unknown> = Promise.resolve();
  const state = { held: false, names: [] as string[] };
  const locks = {
    get held() {
      return state.held;
    },
    names: state.names,
    request<T>(name: string, callback: () => T | Promise<T>): Promise<T> {
      state.names.push(name);
      const run = tail.then(async () => {
        state.held = true;
        try {
          return await callback();
        } finally {
          state.held = false;
        }
      });
      tail = run.catch(() => undefined);
      return run;
    },
  };
  return locks satisfies KeyLocks;
}
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
}
/** Deterministic random bytes so tests can show the key does not depend on the place. */
function sequence(seed = 1) {
  let n = seed;
  return (bytes: Uint8Array) => {
    for (let i = 0; i < bytes.length; i++) bytes[i] = (n = (n * 48271) % 2147483647) & 255;
    return bytes;
  };
}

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
const prefs = (state: SavedState) => JSON.stringify(state);

function tab(storage: ReturnType<typeof memoryStorage>, locks?: ReturnType<typeof fakeLocks>, seedValue = 1) {
  if (locks) storage.watch(locks);
  return { storage, locks, random: sequence(seedValue) };
}

describe("place keys record (AD-1, AD-5, AD-6, AD-11)", () => {
  it("AD-1 a saved coordinate place gets a random key, unique and unrelated to its coordinates", async () => {
    const keysFor = async (place: Place) => {
      const storage = memoryStorage();
      const before = defaultState();
      const next = addPlace(before, place);
      return savePlaces(tab(storage, fakeLocks(), 7), before, next, prefs(next));
    };
    const a = await keysFor(coordinate(37.5, 127));
    const b = await keysFor(coordinate(-33.9, 151.2));
    // The same random source gives the same key whatever the place: the key carries no coordinate.
    expect(a?.places["p_37.5_127"]).toBe(b?.places["p_-33.9_151.2"]);
    expect(a?.places["p_37.5_127"]).toMatch(KEY_PATTERN);
    expect(a!.places["p_37.5_127"].length).toBeGreaterThanOrEqual(8);

    const storage = memoryStorage();
    const locks = fakeLocks();
    let state = defaultState();
    for (let i = 0; i < 30; i++) {
      const next = addPlace(state, coordinate(10 + i, 20));
      await savePlaces(tab(storage, locks, 3), state, next, prefs(next));
      state = next;
    }
    const keys = Object.values(readPlaceKeys(storage).places);
    expect(keys).toHaveLength(30);
    expect(new Set(keys).size).toBe(30);
    // Keys live in their own record, not in the preferences.
    expect(storage.data.get(STATE_KEY)).not.toContain(keys[0]);
  });

  it("AD-5 preferences saved before this change get keys at the first start, unchanged", async () => {
    const storage = memoryStorage();
    const here = coordinate(37.571, 126.977, { current: true });
    const saved: SavedState = {
      ...defaultState(),
      places: [PLACES[0], coordinate(35.1, 129.0), here],
      selectedId: here.id,
    };
    seed(storage, saved);
    const before = storage.data.get(STATE_KEY);
    const keys = await startPlaceKeys(tab(storage, fakeLocks()));
    expect(Object.keys(keys.places)).toEqual(["p_35.1_129"]);
    expect(keys.current).toMatch(KEY_PATTERN);
    expect(storage.data.get(STATE_KEY)).toBe(before);
    expect(readPlaceKeys(storage)).toEqual(keys);
    // A second start keeps the same keys.
    expect(await startPlaceKeys(tab(storage, fakeLocks(), 99))).toEqual(keys);
  });

  it("AD-6 a new current-location fix keeps the entry's key; promoting the entry keeps it too", async () => {
    const storage = memoryStorage();
    const locks = fakeLocks();
    const s0 = defaultState();
    const s1 = addPlace(s0, coordinate(37.5, 127, { current: true }));
    const k1 = await savePlaces(tab(storage, locks), s0, s1, prefs(s1));
    const s2 = addPlace(s1, coordinate(37.6, 127.1, { current: true }));
    const k2 = await savePlaces(tab(storage, locks), s1, s2, prefs(s2));
    expect(k2?.current).toBe(k1?.current);
    expect(placeSegment(s2.places, k2!, "p_37.6_127.1")).toBe(`s_${k1!.current}`);
    // Choosing a place at the entry's coordinates makes it a favorite; its address stays.
    const s3 = addPlace(s2, coordinate(37.6, 127.1));
    const k3 = await savePlaces(tab(storage, locks), s2, s3, prefs(s3));
    expect(k3?.current).toBeUndefined();
    expect(k3?.places["p_37.6_127.1"]).toBe(k1?.current);
  });

  it("AD-11 deleting a place removes its key; clearing removes the record", async () => {
    const storage = memoryStorage();
    const locks = fakeLocks();
    const s0 = defaultState();
    const s1 = addPlace(addPlace(s0, coordinate(1, 1)), coordinate(2, 2));
    await savePlaces(tab(storage, locks), s0, s1, prefs(s1));
    const s2 = removePlace(s1, "p_1_1");
    storage.setItem(STATE_KEY, prefs(s2));
    const keys = await dropPlaceKeys(tab(storage, locks), s1.places, s2.places);
    expect(Object.keys(keys!.places)).toEqual(["p_2_2"]);
    await clearLocalData(storage, locks);
    expect(storage.data.has(KEYS_KEY)).toBe(false);
    expect(storage.data.has(STATE_KEY)).toBe(false);
    expect(storage.writesOutsideLock).toEqual([]);
  });
});

describe("two tabs (AD-12)", () => {
  it("AD-12 simultaneous first start: both tabs end with the same key", async () => {
    const storage = memoryStorage();
    const locks = fakeLocks();
    seed(storage, { ...defaultState(), places: [coordinate(1, 2)] });
    const [a, b] = await Promise.all([
      startPlaceKeys(tab(storage, locks, 1)),
      startPlaceKeys(tab(storage, locks, 2)),
    ]);
    expect(a).toEqual(b);
    expect(Object.keys(readPlaceKeys(storage).places)).toEqual(["p_1_2"]);
    expect(locks.names.every((n) => n === "tw.web.v1.place-keys")).toBe(true);
    expect(storage.writesOutsideLock).toEqual([]);
  });

  it("AD-12 the record is read again inside the lock: an existing key is used and other changes survive", async () => {
    const storage = memoryStorage();
    const locks = fakeLocks();
    const s0 = defaultState();
    const x = coordinate(1, 1),
      y = coordinate(2, 2);
    // Another tab holds the lock while it saves x and y.
    const other = deferred();
    const held = locks.request("tw.web.v1.place-keys", async () => {
      await other.promise;
      storage.data.set(
        KEYS_KEY,
        JSON.stringify({ version: 1, places: { "p_1_1": "otherkey0001", "p_2_2": "otherkey0002" } }),
      );
    });
    // This tab, with stale preferences, saves x as well.
    const next = addPlace(s0, x);
    const mine = savePlaces(tab(storage, locks, 5), s0, next, prefs(next));
    other.resolve();
    await held;
    const keys = await mine;
    expect(keys?.places["p_1_1"]).toBe("otherkey0001");
    // It wrote only its own change: the other tab's key for y is still there.
    expect(keys?.places["p_2_2"]).toBe("otherkey0002");
    void y;
  });

  it("AD-12 an issue in one tab overlapping a delete in the other ends with one consistent record", async () => {
    const storage = memoryStorage();
    const locks = fakeLocks();
    const s0 = defaultState();
    const s1 = addPlace(addPlace(s0, coordinate(1, 1)), coordinate(2, 2));
    await savePlaces(tab(storage, locks), s0, s1, prefs(s1));
    // Tab A deletes p_1_1 while tab B adds p_3_3, both from the same starting state.
    const deleted = removePlace(s1, "p_1_1");
    storage.setItem(STATE_KEY, prefs(deleted));
    const added = addPlace(deleted, coordinate(3, 3));
    await Promise.all([
      dropPlaceKeys(tab(storage, locks, 8), s1.places, deleted.places),
      savePlaces(tab(storage, locks, 9), deleted, added, prefs(added)),
    ]);
    const keys = readPlaceKeys(storage);
    expect(Object.keys(keys.places).sort()).toEqual(["p_2_2", "p_3_3"]);
    expect(new Set(Object.values(keys.places)).size).toBe(2);
    expect(storage.writesOutsideLock).toEqual([]);
  });

  it("AD-12 a tab starting while another saves does not remove the key being saved", async () => {
    const storage = memoryStorage();
    const locks = fakeLocks();
    const s0 = defaultState();
    seed(storage, s0);
    const next = addPlace(s0, coordinate(4, 4));
    // The saving tab writes the key, then the preferences, inside one lock.
    const gate = deferred();
    const saving = locks.request("tw.web.v1.place-keys", async () => {
      storage.data.set(KEYS_KEY, JSON.stringify({ version: 1, places: { "p_4_4": "savingkey001" } }));
      await gate.promise;
      storage.data.set(STATE_KEY, prefs(next));
    });
    const starting = startPlaceKeys(tab(storage, locks));
    gate.resolve();
    await saving;
    expect((await starting).places["p_4_4"]).toBe("savingkey001");
  });

  it("AD-12 without Web Locks no key is issued and nothing is written", async () => {
    const storage = memoryStorage();
    seed(storage, { ...defaultState(), places: [coordinate(1, 2)] });
    const stored = storage.data.get(STATE_KEY);
    expect(await startPlaceKeys({ storage })).toEqual({ places: {} });
    const s0 = restoreState(storage);
    const next = addPlace(s0, coordinate(3, 4));
    expect(await savePlaces({ storage }, s0, next, prefs(next))).toBeUndefined();
    expect(storage.data.has(KEYS_KEY)).toBe(false);
    expect(storage.data.get(STATE_KEY)).toBe(stored);
  });
});

describe("failed writes (AD-14)", () => {
  it("AD-14 a key that cannot be written leaves the place unsaved, also after a reload", async () => {
    const storage = memoryStorage();
    const locks = fakeLocks();
    const s0 = defaultState();
    seed(storage, s0);
    storage.fail.add(KEYS_KEY);
    const next = addPlace(s0, coordinate(5, 5));
    expect(await savePlaces(tab(storage, locks), s0, next, prefs(next))).toBeUndefined();
    // Key first: the preferences were not written.
    expect(restoreState(storage).places).toEqual([]);
    // Reload: still unsaved, and a later save succeeds (AD-3 then applies).
    storage.fail.clear();
    expect(await startPlaceKeys(tab(storage, locks))).toEqual({ places: {} });
    const keys = await savePlaces(tab(storage, locks), restoreState(storage), next, prefs(next));
    expect(placeSegment(next.places, keys!, "p_5_5")).toMatch(/^s_[a-z0-9]{8,}$/);
  });

  it("AD-14 preferences that cannot be written leave an orphan key, removed at the next start", async () => {
    const storage = memoryStorage();
    const locks = fakeLocks();
    const s0 = defaultState();
    seed(storage, s0);
    storage.fail.add(STATE_KEY);
    const next = addPlace(s0, coordinate(6, 6));
    expect(await savePlaces(tab(storage, locks), s0, next, prefs(next))).toBeUndefined();
    expect(Object.keys(readPlaceKeys(storage).places)).toEqual(["p_6_6"]);
    storage.fail.clear();
    expect(restoreState(storage).places).toEqual([]);
    expect(await startPlaceKeys(tab(storage, locks))).toEqual({ places: {} });
    const keys = await savePlaces(tab(storage, locks), s0, next, prefs(next));
    expect(keys?.places["p_6_6"]).toMatch(KEY_PATTERN);
  });

  it("AD-14 preferences that do not read back count as unsaved", async () => {
    const storage = memoryStorage();
    const locks = fakeLocks();
    const s0 = defaultState();
    const silent = { ...storage, setItem: (k: string, v: string) => (k === STATE_KEY ? undefined : storage.setItem(k, v)) };
    const next = addPlace(s0, coordinate(7, 7));
    expect(
      await savePlaces({ storage: silent, locks, random: sequence() }, s0, next, prefs(next)),
    ).toBeUndefined();
  });
});

describe("rollback to the previous build (AD-10)", () => {
  /** What a build from before this change writes: the preferences it knows, rebuilt field by field. */
  function previousBuildRewrite(raw: string): string {
    const s = JSON.parse(raw);
    return JSON.stringify({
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
    });
  }

  it("AD-10 the same address resolves after an older build rewrote the preferences", async () => {
    const storage = memoryStorage();
    const locks = fakeLocks();
    const s0 = defaultState();
    const here = coordinate(37.571, 126.977, { current: true });
    const s1 = addPlace(addPlace(s0, PLACES[1]), here);
    const keys = await savePlaces(tab(storage, locks), s0, s1, prefs(s1));
    const address = placeSegment(s1.places, keys!, here.id);
    const snapshot = weatherKey(here, s1.settings.units, "ko");
    const record = storage.data.get(KEYS_KEY);
    // The older build ignores the keys record and rewrites the preferences with the fields it knows.
    storage.data.set(STATE_KEY, previousBuildRewrite(storage.data.get(STATE_KEY)!));
    expect(storage.data.get(KEYS_KEY)).toBe(record);
    // The newer build returns.
    const back = await startPlaceKeys(tab(storage, locks));
    const state = restoreState(storage);
    expect(back).toEqual(keys);
    expect(resolvePlace(state, address, back)).toEqual(here);
    expect(state.selectedId).toBe(here.id);
    expect(weatherKey(resolvePlace(state, address, back)!, state.settings.units, "ko")).toBe(snapshot);
    // The place IDs (and so the older build's p_… addresses) are unchanged.
    expect(state.places.map((p) => p.id)).toEqual(["busan", here.id]);
  });
});
