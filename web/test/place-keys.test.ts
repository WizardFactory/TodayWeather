import { describe, expect, it } from "vitest";
import { PLACES, type Place } from "@todayweather/core";
import {
  KEYS_KEY,
  STATE_KEY,
  addPlace,
  clearLocalData,
  commitPlaces,
  commitSettings,
  defaultState,
  readPlaceKeys,
  removePlace,
  resolvePlace,
  restoreState,
  startPlaceKeys,
  weatherKey,
  type KeyLocks,
  type SavedState,
} from "../src/state";
import { KEY_PATTERN, placeSegment } from "../src/addresses";

// Test doubles: an in-memory Storage shared by "tabs" and a FIFO lock manager like Web Locks.
type Memory = ReturnType<typeof memoryStorage>;
function memoryStorage() {
  const data = new Map<string, string>();
  /** Keys whose writes throw (storage full). */
  const fail = new Set<string>();
  /** Writes allowed before a key starts failing. */
  const writesLeft = new Map<string, number>();
  /** Keys whose reads return a fixed value (a write that does not read back). */
  const staleRead = new Map<string, string | null>();
  let locks: ReturnType<typeof fakeLocks> | undefined;
  const writesOutsideLock: string[] = [];
  const write = (k: string) => {
    if (k === KEYS_KEY && locks && !locks.held) writesOutsideLock.push(k);
    const left = writesLeft.get(k);
    if (left !== undefined) {
      if (left <= 0) throw new DOMException("full", "QuotaExceededError");
      writesLeft.set(k, left - 1);
    }
    if (fail.has(k)) throw new DOMException("full", "QuotaExceededError");
  };
  return {
    data,
    fail,
    writesLeft,
    staleRead,
    writesOutsideLock,
    watch(l: ReturnType<typeof fakeLocks>) {
      locks = l;
    },
    getItem: (k: string) => (staleRead.has(k) ? staleRead.get(k)! : (data.get(k) ?? null)),
    setItem(k: string, v: string) {
      write(k);
      data.set(k, String(v));
    },
    removeItem(k: string) {
      write(k);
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
const seed = (storage: Memory, state: SavedState) =>
  storage.data.set(STATE_KEY, JSON.stringify(state));
function tab(storage: Memory, locks?: ReturnType<typeof fakeLocks>, seedValue = 1) {
  if (locks) storage.watch(locks);
  return { storage, locks, random: sequence(seedValue) };
}
const add = (place: Place) => (s: SavedState) => addPlace(s, place);
const remove = (id: string) => (s: SavedState) => removePlace(s, id);
const saved = (storage: Memory) => restoreState(storage).places.map((p) => p.id);
/** A restart: the start step, then what the app reads. */
async function restart(storage: Memory, locks = fakeLocks()) {
  const keys = await startPlaceKeys(tab(storage, locks));
  return { keys, state: restoreState(storage) };
}

describe("place keys record (AD-1, AD-5, AD-6, AD-11)", () => {
  it("AD-1 a saved coordinate place gets a random key, unique and unrelated to its coordinates", async () => {
    const keysFor = async (place: Place) => {
      const result = await commitPlaces(tab(memoryStorage(), fakeLocks(), 7), add(place));
      return result.ok ? result.keys : undefined;
    };
    const a = await keysFor(coordinate(37.5, 127));
    const b = await keysFor(coordinate(-33.9, 151.2));
    // The same random source gives the same key whatever the place: the key carries no coordinate.
    expect(a?.places["p_37.5_127"]).toBe(b?.places["p_-33.9_151.2"]);
    expect(a?.places["p_37.5_127"]).toMatch(KEY_PATTERN);

    const storage = memoryStorage();
    const locks = fakeLocks();
    for (let i = 0; i < 30; i++)
      expect((await commitPlaces(tab(storage, locks, 3), add(coordinate(10 + i, 20)))).ok).toBe(true);
    const keys = Object.values(readPlaceKeys(storage).places);
    expect(keys).toHaveLength(30);
    expect(new Set(keys).size).toBe(30);
    expect(storage.data.get(STATE_KEY)).not.toContain(keys[0]);
    // A 31st place does not fit (the list limit), and nothing is written.
    const before = storage.data.get(STATE_KEY);
    expect(await commitPlaces(tab(storage, locks), add(coordinate(80, 80)))).toEqual({
      ok: false,
      reason: "full",
    });
    expect(storage.data.get(STATE_KEY)).toBe(before);
  });

  it("AD-5 preferences saved before this change get keys at the first start, unchanged", async () => {
    const storage = memoryStorage();
    const here = coordinate(37.571, 126.977, { current: true });
    seed(storage, { ...defaultState(), places: [PLACES[0], coordinate(35.1, 129.0), here], selectedId: here.id });
    const before = storage.data.get(STATE_KEY);
    const keys = await startPlaceKeys(tab(storage, fakeLocks()));
    expect(Object.keys(keys.places)).toEqual(["p_35.1_129"]);
    expect(keys.current).toMatch(KEY_PATTERN);
    expect(storage.data.get(STATE_KEY)).toBe(before);
    expect(await startPlaceKeys(tab(storage, fakeLocks(), 99))).toEqual(keys);
  });

  it("AD-6 a new current-location fix keeps the entry's key; promoting the entry keeps it too", async () => {
    const storage = memoryStorage();
    const locks = fakeLocks();
    const first = await commitPlaces(tab(storage, locks), add(coordinate(37.5, 127, { current: true })));
    const second = await commitPlaces(tab(storage, locks), add(coordinate(37.6, 127.1, { current: true })));
    if (!first.ok || !second.ok) throw Error("save failed");
    expect(second.keys.current).toBe(first.keys.current);
    expect(second.removed).toEqual(["p_37.5_127"]);
    const promoted = await commitPlaces(tab(storage, locks), add(coordinate(37.6, 127.1)));
    if (!promoted.ok) throw Error("save failed");
    expect(promoted.keys.current).toBeUndefined();
    expect(promoted.keys.places["p_37.6_127.1"]).toBe(first.keys.current);
  });

  it("AD-11 deleting a place removes its key; clearing removes the record inside the lock", async () => {
    const storage = memoryStorage();
    const locks = fakeLocks();
    await commitPlaces(tab(storage, locks), add(coordinate(1, 1)));
    await commitPlaces(tab(storage, locks), add(coordinate(2, 2)));
    const result = await commitPlaces(tab(storage, locks), remove("p_1_1"));
    expect(result.ok && Object.keys(result.keys.places)).toEqual(["p_2_2"]);
    expect(result.ok && result.removed).toEqual(["p_1_1"]);
    expect(await clearLocalData(storage, locks)).toBe(true);
    expect(storage.data.has(KEYS_KEY)).toBe(false);
    expect(storage.data.has(STATE_KEY)).toBe(false);
    expect(storage.writesOutsideLock).toEqual([]);
  });

  it("CODEX-3285-1 a rejected lock request clears nothing; only a browser without Web Locks clears unlocked", async () => {
    const storage = memoryStorage();
    await commitPlaces(tab(storage, fakeLocks()), add(coordinate(1, 1)));
    const rejecting: KeyLocks = { request: () => Promise.reject(new DOMException("x", "AbortError")) };
    expect(await clearLocalData(storage, rejecting)).toBe(false);
    expect(storage.data.has(KEYS_KEY)).toBe(true);
    expect(storage.data.has(STATE_KEY)).toBe(true);
    expect(await clearLocalData(storage, undefined)).toBe(true);
    expect(storage.data.has(KEYS_KEY)).toBe(false);
  });
});

describe("two tabs (AD-12, CODEX-3285-1)", () => {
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
    const other = deferred();
    // Another tab holds the lock while it saves x and y.
    const held = locks.request("tw.web.v1.place-keys", async () => {
      await other.promise;
      storage.data.set(
        KEYS_KEY,
        JSON.stringify({ version: 1, places: { "p_1_1": "otherkey0001", "p_2_2": "otherkey0002" } }),
      );
      seed(storage, { ...defaultState(), places: [coordinate(1, 1), coordinate(2, 2)] });
    });
    const mine = commitPlaces(tab(storage, locks, 5), add(coordinate(1, 1)));
    other.resolve();
    await held;
    const result = await mine;
    expect(result.ok && result.keys.places).toEqual({ "p_1_1": "otherkey0001", "p_2_2": "otherkey0002" });
    expect(saved(storage)).toEqual(["p_1_1", "p_2_2"]);
  });

  for (const order of ["delete first", "save first"] as const)
    it(`CODEX-3285-1 a save and a delete ordered by the lock (${order}): the delete holds and the new place stays, before and after restart`, async () => {
      const storage = memoryStorage();
      const locks = fakeLocks();
      await commitPlaces(tab(storage, locks), add(coordinate(1, 1)));
      await commitPlaces(tab(storage, locks), add(coordinate(2, 2)));
      // Both tabs saw [1, 2]. The lock decides the order; neither writes its stale list.
      const gate = deferred();
      const holder = locks.request("tw.web.v1.place-keys", () => gate.promise);
      const deleting = () => commitPlaces(tab(storage, locks, 8), remove("p_1_1"));
      const saving = () => commitPlaces(tab(storage, locks, 9), add(coordinate(3, 3)));
      const runs = order === "delete first" ? [deleting(), saving()] : [saving(), deleting()];
      gate.resolve();
      await holder;
      const results = await Promise.all(runs);
      expect(results.every((r) => r.ok)).toBe(true);
      const check = () => {
        expect(saved(storage)).toEqual(["p_2_2", "p_3_3"]);
        expect(Object.keys(readPlaceKeys(storage).places).sort()).toEqual(["p_2_2", "p_3_3"]);
      };
      check();
      await restart(storage);
      check();
      expect(storage.writesOutsideLock).toEqual([]);
    });

  it("CODEX-3285-1 a settings write from a tab with a stale place list keeps the stored places", async () => {
    const storage = memoryStorage();
    const locks = fakeLocks();
    await commitPlaces(tab(storage, locks), add(coordinate(1, 1)));
    const stale = restoreState(storage);
    await commitPlaces(tab(storage, locks), remove("p_1_1"));
    await commitPlaces(tab(storage, locks), add(coordinate(2, 2)));
    const mine = { ...stale, settings: { ...stale.settings, refreshMinutes: 60 } };
    expect(await commitSettings(tab(storage, locks), mine)).toBe(true);
    const state = restoreState(storage);
    expect(state.places.map((p) => p.id)).toEqual(["p_2_2"]);
    expect(state.settings.refreshMinutes).toBe(60);
    // The stale selection names a deleted place: the stored selection stays.
    expect(state.selectedId).toBe("p_2_2");
  });

  it("AD-12 a tab starting while another saves does not remove the key being saved", async () => {
    const storage = memoryStorage();
    const locks = fakeLocks();
    seed(storage, defaultState());
    const gate = deferred();
    const saving = locks.request("tw.web.v1.place-keys", async () => {
      storage.data.set(KEYS_KEY, JSON.stringify({ version: 1, places: { "p_4_4": "savingkey001" } }));
      await gate.promise;
      seed(storage, { ...defaultState(), places: [coordinate(4, 4)] });
    });
    const starting = startPlaceKeys(tab(storage, locks));
    gate.resolve();
    await saving;
    expect((await starting).places["p_4_4"]).toBe("savingkey001");
  });

  it("AD-12 without Web Locks no key is issued; the place is still saved with its p_ address", async () => {
    const storage = memoryStorage();
    seed(storage, { ...defaultState(), places: [coordinate(1, 2)] });
    expect(await startPlaceKeys({ storage })).toEqual({ places: {} });
    const result = await commitPlaces({ storage }, add(coordinate(3, 4)));
    expect(result.ok && result.keys).toEqual({ places: {} });
    expect(storage.data.has(KEYS_KEY)).toBe(false);
    expect(saved(storage)).toEqual(["p_1_2", "p_3_4"]);
  });
});

describe("failed writes (AD-14, CODEX-3285-2, CODEX-3285-6)", () => {
  it("AD-14 a key that cannot be written leaves the place unsaved, also after a restart; a later save succeeds", async () => {
    const storage = memoryStorage();
    const locks = fakeLocks();
    seed(storage, defaultState());
    storage.fail.add(KEYS_KEY);
    expect(await commitPlaces(tab(storage, locks), add(coordinate(5, 5)))).toEqual({ ok: false, reason: "storage" });
    expect(saved(storage)).toEqual([]);
    storage.fail.clear();
    expect((await restart(storage)).keys).toEqual({ places: {} });
    const result = await commitPlaces(tab(storage, locks), add(coordinate(5, 5)));
    expect(result.ok && placeSegment(result.state.places, result.keys, "p_5_5")).toMatch(/^s_[a-z0-9]{8,}$/);
  });

  it("AD-14 preferences that cannot be written leave no key behind, also after a restart", async () => {
    const storage = memoryStorage();
    const locks = fakeLocks();
    seed(storage, defaultState());
    storage.fail.add(STATE_KEY);
    expect((await commitPlaces(tab(storage, locks), add(coordinate(6, 6)))).ok).toBe(false);
    expect(readPlaceKeys(storage)).toEqual({ places: {} });
    storage.fail.clear();
    const { keys, state } = await restart(storage);
    expect(keys).toEqual({ places: {} });
    expect(state.places).toEqual([]);
  });

  it("CODEX-3285-2 a promotion whose preferences write fails keeps the old s_<key> resolvable after a restart", async () => {
    const storage = memoryStorage();
    const locks = fakeLocks();
    const here = coordinate(37.6, 127.1, { current: true });
    const first = await commitPlaces(tab(storage, locks), add(here));
    if (!first.ok) throw Error("save failed");
    const address = placeSegment(first.state.places, first.keys, here.id);
    storage.fail.add(STATE_KEY);
    expect((await commitPlaces(tab(storage, locks), add(coordinate(37.6, 127.1)))).ok).toBe(false);
    storage.fail.clear();
    const { keys, state } = await restart(storage);
    expect(resolvePlace(state, address, keys)).toEqual(here);
  });

  it("CODEX-3285-2 preferences that were written but do not read back are not adopted at restart", async () => {
    const storage = memoryStorage();
    const locks = fakeLocks();
    seed(storage, defaultState());
    const previous = storage.data.get(STATE_KEY)!;
    // The write lands, but reading it back returns the old text.
    storage.staleRead.set(STATE_KEY, previous);
    expect((await commitPlaces(tab(storage, locks), add(coordinate(7, 7)))).ok).toBe(false);
    storage.staleRead.clear();
    const { keys, state } = await restart(storage);
    expect(state.places).toEqual([]);
    expect(keys).toEqual({ places: {} });
  });

  it("CODEX-3285-2 an unconfirmed save whose rollback also failed is undone by the next start", async () => {
    const storage = memoryStorage();
    const locks = fakeLocks();
    seed(storage, defaultState());
    const previous = storage.data.get(STATE_KEY)!;
    storage.staleRead.set(STATE_KEY, previous);
    // One preferences write succeeds (the save); the rollback write then fails.
    storage.writesLeft.set(STATE_KEY, 1);
    expect((await commitPlaces(tab(storage, locks), add(coordinate(8, 8)))).ok).toBe(false);
    storage.staleRead.clear();
    storage.writesLeft.clear();
    expect(saved(storage)).toEqual(["p_8_8"]);
    const { keys, state } = await restart(storage);
    expect(state.places).toEqual([]);
    expect(keys).toEqual({ places: {} });
  });

  for (const locked of [true, false])
    it(`CODEX-3285-6 an import that needs no new key is not applied when the preferences do not store (${locked ? "Web Locks" : "no Web Locks"})`, async () => {
      const storage = memoryStorage();
      const store = locked ? tab(storage, fakeLocks()) : { storage };
      await commitPlaces(store, add(PLACES[0]));
      const before = storage.data.get(STATE_KEY);
      storage.fail.add(STATE_KEY);
      const imported = { ...defaultState(), places: [PLACES[1]] };
      expect(await commitPlaces(store, () => imported)).toEqual({ ok: false, reason: "storage" });
      expect(storage.data.get(STATE_KEY)).toBe(before);
      storage.fail.clear();
      storage.staleRead.set(STATE_KEY, before!);
      expect((await commitPlaces(store, () => imported)).ok).toBe(false);
      storage.staleRead.clear();
      expect(saved(storage)).toEqual(["seoul"]);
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
    const here = coordinate(37.571, 126.977, { current: true });
    await commitPlaces(tab(storage, locks), add(PLACES[1]));
    const result = await commitPlaces(tab(storage, locks), add(here));
    if (!result.ok) throw Error("save failed");
    const address = placeSegment(result.state.places, result.keys, here.id);
    const snapshot = weatherKey(here, result.state.settings.units, "ko");
    const record = storage.data.get(KEYS_KEY);
    storage.data.set(STATE_KEY, previousBuildRewrite(storage.data.get(STATE_KEY)!));
    expect(storage.data.get(KEYS_KEY)).toBe(record);
    const { keys, state } = await restart(storage);
    expect(keys).toEqual(result.keys);
    expect(resolvePlace(state, address, keys)).toEqual(here);
    expect(state.selectedId).toBe(here.id);
    expect(weatherKey(resolvePlace(state, address, keys)!, state.settings.units, "ko")).toBe(snapshot);
    expect(state.places.map((p) => p.id)).toEqual(["busan", here.id]);
  });
});
