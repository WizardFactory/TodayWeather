import {
  DEFAULT_UNITS,
  PLACES,
  POLLUTANTS,
  parseUnits,
  coordinates,
  exactCoordinates,
  validDaySummary,
  type Place,
  type Units,
  type Weather,
} from "@todayweather/core";
import { coordinateIdPoint } from "./deeplink";
import {
  KEY_PATTERN,
  NO_KEYS,
  isCoordinateId,
  isKeySegment,
  savedPlaceForSegment,
  type PlaceKeys,
} from "./addresses";
import { isLanguage, language, t, type Language } from "./i18n";
import { autoUnits } from "./locale";
export type Settings = {
  units: Units;
  theme: "light" | "dark" | "photo" | "classic";
  startup: "hourly" | "daily" | "air" | "overview" | "locations";
  refreshMinutes: number;
  /** Chosen UI language; null follows the browser. */
  language: Language | null;
  /**
   * Units the user chose explicitly. The others follow the browser country's
   * defaults and may be recalculated; a user's choice is never replaced.
   */
  userUnits: (keyof Units)[];
};
export type SavedState = {
  version: 1;
  places: Place[];
  selectedId: string | null;
  settings: Settings;
};
export const defaultState = (): SavedState => ({
  version: 1,
  places: [],
  selectedId: null,
  settings: {
    units: autoUnits(),
    theme: "light",
    startup: "hourly",
    refreshMinutes: 30,
    language: null,
    userUnits: [],
  },
});
export const STATE_KEY = "tw.web.v1.preferences";
export function restoreState(storage: Pick<Storage, "getItem">): SavedState {
  try {
    const parsed = JSON.parse(storage.getItem(STATE_KEY) ?? "null");
    if (!parsed || parsed.version !== 1) return defaultState();
    const places: Place[] = [];
    for (const p of Array.isArray(parsed.places) ? parsed.places : []) {
      try {
        if (
          !p ||
          typeof p.id !== "string" ||
          p.id.length > 100 ||
          !/^[a-zA-Z0-9_.-]+$/.test(p.id) ||
          typeof p.name !== "string" ||
          p.name.length > 160
        )
          continue;
        const c = coordinates(p.lat, p.lon);
        let warningLocation: Place["warningLocation"];
        try {
          if (p.warningLocation) {
            warningLocation = exactCoordinates(p.warningLocation.lat, p.warningLocation.lon);
          }
        } catch {
          /* Preserve saved places whose optional precise point did not validate. */
        }
        if (places.some((x) => x.id === p.id)) continue;
        places.push({
          id: p.id,
          name: p.name,
          address: typeof p.address === "string" ? p.address.slice(0, 300) : "",
          country: typeof p.country === "string" ? p.country.slice(0, 3) : "",
          ...c,
          ...(p.current ? { current: true } : {}),
          ...(warningLocation ? { warningLocation } : {}),
        });
      } catch {
        /* Discard invalid records without blocking startup. */
      }
      if (places.length >= 30) break;
    }
    const defaults = defaultState().settings,
      s = parsed.settings ?? {};
    let stored: Units | null = null;
    try {
      stored = parseUnits(s.units);
    } catch {
      /* Reset invalid units to the automatic defaults. */
    }
    const unitKeys = Object.keys(DEFAULT_UNITS) as (keyof Units)[];
    // Saved before automatic defaults existed: keep every stored unit.
    const userUnits = !stored
      ? []
      : Array.isArray(s.userUnits)
        ? unitKeys.filter((k) => s.userUnits.includes(k))
        : unitKeys;
    const units = { ...autoUnits() };
    for (const k of userUnits)
      (units as Record<string, string>)[k] = stored![k];
    return {
      version: 1,
      places,
      selectedId: places.some((p) => p.id === parsed.selectedId)
        ? parsed.selectedId
        : (places[0]?.id ?? null),
      settings: {
        units,
        theme: ["light", "dark", "photo", "classic"].includes(s.theme)
          ? s.theme
          : defaults.theme,
        startup: ["hourly", "daily", "air", "overview", "locations"].includes(
          s.startup,
        )
          ? s.startup
          : defaults.startup,
        refreshMinutes: [0, 30, 60, 180, 360, 720].includes(s.refreshMinutes)
          ? s.refreshMinutes
          : defaults.refreshMinutes,
        language: isLanguage(s.language) ? s.language : null,
        userUnits,
      },
    };
  } catch {
    return defaultState();
  }
}
export function resolvePlace(
  state: SavedState,
  id: string | undefined,
  keys: PlaceKeys = NO_KEYS,
): Place | undefined {
  // `s_<key>`: a saved coordinate place of this browser, else the unknown-place state (AD-8).
  if (isKeySegment(id)) return savedPlaceForSegment(state.places, keys, id!);
  const known =
    state.places.find((p) => p.id === id) ?? PLACES.find((p) => p.id === id);
  if (known) return known;
  // The same rule the "open in app" link uses for this route (canonicalLinkForRoute).
  const point = coordinateIdPoint(id);
  return point && { id: id!, name: "선택한 지역", address: "", country: "", ...point };
}
export function saveState(
  state: SavedState,
  storage: Pick<Storage, "setItem">,
): boolean {
  try {
    storage.setItem(STATE_KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}
export function weatherKey(
  place: Place,
  units: Units,
  lang: string = language(),
): string {
  return JSON.stringify([
    place.id,
    place.lat,
    place.lon,
    ...Object.keys(DEFAULT_UNITS).map((k) => units[k as keyof Units]),
    lang, // Server text (names, summaries) follows the request language.
    "v4", // Complete API daily history and numeric wind direction for PWA charts.
  ]);
}
export const MAX_PLACES = 30;
export function addPlace(state: SavedState, place: Place): SavedState {
  const found = state.places.find(
    (p) => p.id === place.id || (p.lat === place.lat && p.lon === place.lon),
  );
  if (found) {
    // Choosing a saved place at the current-location slot's coordinates
    // promotes the slot to a favorite so a later fix cannot replace it.
    if (!place.current && found.current)
      return {
        ...state,
        places: state.places.map((p) => (p === found ? place : p)),
        selectedId: place.id,
      };
    if (!place.current) return { ...state, selectedId: found.id };
    if (found.current) {
      const warningLocation = place.warningLocation;
      return {
        ...state,
        selectedId: found.id,
        places: warningLocation
          ? state.places.map((p) => (p === found ? {...p, warningLocation} : p))
          : state.places,
      };
    }
    // A new fix on a saved favorite: keep the favorite as is and retire the
    // stale current-location entry instead of converting or duplicating it.
    return {
      ...state,
      places: state.places.filter((p) => !p.current),
      selectedId: found.id,
    };
  }
  // One current-location slot: a new fix replaces the previous one in place.
  const slot = place.current ? state.places.findIndex((p) => p.current) : -1;
  if (slot >= 0) {
    const places = state.places
      .map((p, i) => (i === slot ? place : p))
      .filter((p, i) => i === slot || (!p.current && p.id !== place.id));
    return { ...state, places, selectedId: place.id };
  }
  if (state.places.length >= MAX_PLACES)
    throw new Error(t("error.maxPlaces", { max: MAX_PLACES }));
  return { ...state, places: [...state.places, place], selectedId: place.id };
}
export function removePlace(state: SavedState, id: string): SavedState {
  const places = state.places.filter((p) => p.id !== id);
  return {
    ...state,
    places,
    selectedId:
      state.selectedId === id ? (places[0]?.id ?? null) : state.selectedId,
  };
}
async function snapshots<T>(
  mode: IDBTransactionMode,
  action: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T | undefined> {
  return new Promise<T | undefined>((resolve) => {
    if (!globalThis.indexedDB) {
      resolve(undefined);
      return;
    }
    const open = indexedDB.open("tw.web.v1.snapshots", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("weather");
    open.onerror = () => resolve(undefined);
    open.onblocked = () => resolve(undefined);
    open.onsuccess = () => {
      const db = open.result;
      try {
        const tx = db.transaction("weather", mode),
          req = action(tx.objectStore("weather"));
        let result: T | undefined;
        req.onsuccess = () => {
          result = req.result;
        };
        tx.oncomplete = () => {
          db.close();
          resolve(result);
        };
        tx.onerror = tx.onabort = () => {
          db.close();
          resolve(undefined);
        };
      } catch {
        db.close();
        resolve(undefined);
      }
    };
  }).catch(() => undefined);
}
/** Place id that owns a snapshot key, or null for foreign/corrupt keys. */
export function snapshotOwner(key: string): string | null {
  try {
    const parsed = JSON.parse(key);
    return Array.isArray(parsed) && typeof parsed[0] === "string"
      ? parsed[0]
      : null;
  } catch {
    return null;
  }
}
const SNAPSHOT_MAX_AGE = 86400000;
/** Snapshot keys past the 24-hour retention (or with an invalid receipt time). */
export function expiredSnapshotKeys(
  entries: { key: string; value: unknown }[],
  now: number,
): string[] {
  return entries
    .filter(({ value }) => {
      const at = record(value) ? value.savedAt : undefined;
      return (
        typeof at !== "number" ||
        !Number.isFinite(at) ||
        at > now + 60000 ||
        now - at > SNAPSHOT_MAX_AGE
      );
    })
    .map((e) => e.key);
}
/** Keys and values read in one transaction, so they always align. */
async function snapshotEntries(): Promise<{ key: string; value: unknown }[]> {
  return new Promise<{ key: string; value: unknown }[]>((resolve) => {
    if (!globalThis.indexedDB) return resolve([]);
    const open = indexedDB.open("tw.web.v1.snapshots", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("weather");
    open.onerror = open.onblocked = () => resolve([]);
    open.onsuccess = () => {
      const db = open.result;
      try {
        const tx = db.transaction("weather", "readonly"),
          store = tx.objectStore("weather"),
          keys = store.getAllKeys(),
          values = store.getAll();
        tx.oncomplete = () => {
          db.close();
          resolve(
            keys.result.length === values.result.length
              ? keys.result.map((k, i) => ({
                  key: String(k),
                  value: values.result[i] as unknown,
                }))
              : [],
          );
        };
        tx.onerror = tx.onabort = () => {
          db.close();
          resolve([]);
        };
      } catch {
        db.close();
        resolve([]);
      }
    };
  }).catch(() => []);
}
async function deleteSnapshotKeys(keys: string[]) {
  for (const key of keys) await snapshots("readwrite", (s) => s.delete(key));
}
/** Remove every stored weather snapshot for a deleted or replaced place. */
export async function deleteSnapshotsFor(placeId: string): Promise<void> {
  await deleteSnapshotKeys(
    (await snapshotEntries())
      .filter((e) => snapshotOwner(e.key) === placeId)
      .map((e) => e.key),
  );
}
/** Enforce the 24-hour retention; runs at startup and after each write. */
export async function pruneSnapshots(now = Date.now()): Promise<void> {
  await deleteSnapshotKeys(expiredSnapshotKeys(await snapshotEntries(), now));
}
/**
 * Clear this app's browser data: preferences, place keys and the snapshot database. False when the keys lock could
 * not be taken: nothing is cleared then (AD-11, AD-12).
 */
export async function clearLocalData(
  storage: Pick<Storage, "removeItem">,
  locks: KeyLocks | undefined = defaultLocks(),
): Promise<boolean> {
  const clear = () => {
    try {
      storage.removeItem(KEYS_KEY);
      storage.removeItem(STATE_KEY);
      storage.removeItem("tw.web.v1.display");
    } catch {
      /* Storage may be unavailable; the database is still cleared. */
    }
  };
  // The whole keys record goes inside the lock. Only a browser without Web Locks, which has no
  // lock to take, removes it without one.
  if (!locks) clear();
  else
    try {
      await locks.request(KEYS_LOCK, clear);
    } catch {
      return false;
    }
  if (!globalThis.indexedDB) return true;
  await new Promise<void>((resolve) => {
    const req = indexedDB.deleteDatabase("tw.web.v1.snapshots");
    req.onsuccess = req.onerror = req.onblocked = () => resolve();
  });
  return true;
}
function withoutLiveForecastCapabilities(weather: Weather): Weather {
  const snapshot = { ...weather };
  delete snapshot.coordinateAirForecastAvailable;
  delete snapshot.coordinatePollenForecastAvailable;
  return snapshot;
}

export async function writeSnapshot(
  key: string,
  weather: Weather,
): Promise<void> {
  await snapshots("readwrite", (s) =>
    s.put({ weather: withoutLiveForecastCapabilities(weather), savedAt: Date.now() }, key),
  );
  await pruneSnapshots();
  // Small fixed bound; prune by recorded save time from one consistent read.
  const entries = await snapshotEntries();
  if (entries.length > 30) {
    const time = (v: unknown) =>
      record(v) && typeof v.savedAt === "number" ? v.savedAt : 0;
    const sorted = [...entries].sort((a, b) => time(a.value) - time(b.value));
    await deleteSnapshotKeys(
      sorted.slice(0, entries.length - 30).map((e) => e.key),
    );
  }
}
function record(value: unknown): value is Record<string, any> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
const finiteOrNull = (v: unknown) =>
  v === null || (typeof v === "number" && Number.isFinite(v));
function validPoint(p: unknown): boolean {
  if (!record(p)) return false;
  return (
    [
      "at",
      "windDirection",
      "icon",
      "iconPm",
      "description",
      "sunrise",
      "sunset",
      "uv",
      "discomfort",
    ].every((k) => typeof p[k] === "string") &&
    [
      "temperature",
      "low",
      "high",
      "humidity",
      "wind",
      "pressure",
      "visibility",
      "precipitation",
      "rainProbability",
      "feelsLike",
    ].every((k) => finiteOrNull(p[k])) &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(p.at) &&
    finiteOrNull(p.snowfall) &&
    ["pollenOak", "pollenPine", "pollenWeeds"].every(
      (key) =>
        p[key] === undefined ||
        (Number.isInteger(p[key]) && p[key] >= 0 && p[key] <= 3),
    ) &&
    (p.precipitationHours === null ||
      (typeof p.precipitationHours === "number" &&
        Number.isFinite(p.precipitationHours) &&
        p.precipitationHours > 0)) &&
    (p.snowfallHours === null ||
      (typeof p.snowfallHours === "number" &&
        Number.isFinite(p.snowfallHours) &&
        p.snowfallHours > 0)) &&
    ["precipitationApprox", "snowfallApprox"].every(
      (key) => p[key] === undefined || typeof p[key] === "boolean",
    ) &&
    (p.snowfallBasis === undefined || p.snowfallBasis === "forecast") &&
    [null, "observed", "partial", "approx", "forecast"].includes(
      p.precipitationBasis,
    )
  );
}
function validAir(station: unknown): boolean {
  if (
    !record(station) ||
    typeof station.name !== "string" ||
    !(station.observedAt === null || typeof station.observedAt === "string") ||
    typeof station.forecastSource !== "string" ||
    !(
      station.forecastPublishedAt === null ||
      typeof station.forecastPublishedAt === "string"
    ) ||
    !record(station.pollutants)
  )
    return false;
  return POLLUTANTS.every((code) => {
    const p = station.pollutants[code];
    return (
      record(p) &&
      finiteOrNull(p.value) &&
      finiteOrNull(p.grade) &&
      typeof p.label === "string" &&
      typeof p.guide === "string" &&
      typeof p.station === "string" &&
      Array.isArray(p.hourly) &&
      p.hourly.every(
        (h: unknown) =>
          record(h) &&
          typeof h.at === "string" &&
          finiteOrNull(h.value) &&
          finiteOrNull(h.grade) &&
          typeof h.forecast === "boolean",
      ) &&
      Array.isArray(p.daily) &&
      p.daily.every(
        (d: unknown) =>
          record(d) &&
          typeof d.at === "string" &&
          finiteOrNull(d.grade) &&
          typeof d.label === "string",
      )
    );
  });
}
const keyLanguage = (key: string) => {
  try {
    const parts = JSON.parse(key);
    return Array.isArray(parts) ? String(parts[parts.length - 2]) : "";
  } catch {
    return "";
  }
};
/** Cache is untrusted browser persistence: require complete normalized shape and a bounded receipt time. */
export function validateSnapshot(
  value: unknown,
  key: string,
  now = Date.now(),
): Weather | undefined {
  try {
    if (
      !record(value) ||
      typeof value.savedAt !== "number" ||
      !Number.isFinite(value.savedAt) ||
      value.savedAt > now + 60000 ||
      now - value.savedAt > 86400000
    )
      return;
    const w = value.weather;
    if (
      !record(w) ||
      w.schemaVersion !== 1 ||
      !["KMA", "VC"].includes(w.source) ||
      !["live", "demo"].includes(w.mode) ||
      !record(w.location) ||
      !record(w.units)
    )
      return;
    const fetched =
      typeof w.fetchedAt === "string" ? Date.parse(w.fetchedAt) : NaN;
    if (
      !Number.isFinite(fetched) ||
      fetched > now + 60000 ||
      now - fetched > 86400000
    )
      return;
    if (
      !["id", "name", "address", "country"].every(
        (k) => typeof w.location[k] === "string",
      )
    )
      return;
    coordinates(w.location.lat, w.location.lon);
    const units = parseUnits(w.units);
    if (
      !Object.keys(DEFAULT_UNITS).every(
        (k) => w.units[k] === units[k as keyof Units],
      ) ||
      // A snapshot is valid under the language it was saved in, whatever
      // the current UI language is.
      weatherKey(w.location as Place, units, keyLanguage(key)) !== key
    )
      return;
    if (
      !validPoint(w.current) ||
      !(w.yesterday === null || validPoint(w.yesterday)) ||
      !Array.isArray(w.hourly) ||
      !w.hourly.every(validPoint) ||
      !(
        w.chartHourly === undefined ||
        (Array.isArray(w.chartHourly) && w.chartHourly.every(validPoint))
      ) ||
      !Array.isArray(w.daily) ||
      !w.daily.every(validPoint) ||
      !Array.isArray(w.air) ||
      !w.air.every(validAir) ||
      (w.airSummary !== undefined &&
        (typeof w.airSummary !== "string" ||
          !w.airSummary.trim() ||
          w.airSummary.length > 500))
    )
      return;
    if (
      !["observedAt", "publishedAt", "forecastPublishedAt"].every(
        (k) => w[k] === null || typeof w[k] === "string",
      ) ||
      !Array.isArray(w.notices) ||
      !w.notices.every((n: unknown) => typeof n === "string") ||
      !record(w.availability) ||
      !["available", "partial"].includes(w.availability.weather) ||
      !["available", "unavailable"].includes(w.availability.air)
    )
      return;
    const snapshot = withoutLiveForecastCapabilities(w as Weather);
    // A damaged optional summary must not discard a usable offline forecast.
    if (
      w.daySummary !== undefined &&
      (w.source !== "KMA" ||
        w.location.country !== "KR" ||
        !validDaySummary(w.daySummary))
    ) {
      delete snapshot.daySummary;
    }
    // A damaged observation time falls back to current.at for the chart.
    if (
      w.liveAt !== undefined &&
      !(
        typeof w.liveAt === "string" &&
        /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(w.liveAt) &&
        Number.isFinite(Date.parse(`${w.liveAt}:00Z`))
      )
    ) {
      delete snapshot.liveAt;
    }
    // Older normalization revisions use different cache keys and never reach here.
    return snapshot;
  } catch {
    return;
  }
}
export async function readSnapshot(key: string): Promise<Weather | undefined> {
  const value = await snapshots("readonly", (s) => s.get(key)),
    weather = validateSnapshot(value, key);
  if (value && !weather) await snapshots("readwrite", (s) => s.delete(key));
  return weather;
}

/*
 * Place keys (#3277 spec AD-1, AD-5, AD-6, AD-11, AD-12, AD-14): a separate localStorage record, so a build from
 * before this change, which rewrites the preferences with the fields it knows, never drops it (AD-10).
 *
 * Every write of the record, and every preferences write that changes places, runs inside one Web Locks lock and
 * starts from the preferences and keys as stored at that moment, so a change made by another tab is never undone
 * (CODEX-3285-1). A save is two-phase: the record first gets a pending marker (the digest of the preferences about to
 * be written and the preferences they replace) while its confirmed keys stay as they were; then the preferences are
 * written and read back; then the record is confirmed. A save that fails is rolled back. A marker still present when
 * the lock is next taken means a save that was never confirmed: the preferences it wrote are restored to the previous
 * text, and the keys stay as they were confirmed (CODEX-3285-2).
 */
export const KEYS_KEY = "tw.web.v1.place-keys";
export const KEYS_LOCK = "tw.web.v1.place-keys";
/** The part of the Web Locks `LockManager` the record uses. */
export type KeyLocks = {
  request<T>(name: string, callback: () => T | Promise<T>): Promise<T>;
};
export type KeyStore = {
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem">;
  /** Absent when the browser has no Web Locks: no key is issued in that session (AD-12). */
  locks?: KeyLocks;
  random?: (bytes: Uint8Array) => Uint8Array;
};
export function defaultLocks(): KeyLocks | undefined {
  return (globalThis.navigator as { locks?: KeyLocks } | undefined)?.locks;
}
const MAX_KEYS = 200;
const validKey = (key: unknown): key is string =>
  typeof key === "string" && key.length <= 64 && KEY_PATTERN.test(key);
type Pending = { next: string; previous: string | null };
type KeyRecord = { keys: PlaceKeys; pending?: Pending };
function readRecord(storage: Pick<Storage, "getItem">): KeyRecord {
  try {
    const parsed = JSON.parse(storage.getItem(KEYS_KEY) ?? "null");
    if (!record(parsed) || parsed.version !== 1) return { keys: { places: {} } };
    const seen = new Set<string>();
    const places: Record<string, string> = {};
    if (record(parsed.places))
      for (const [id, key] of Object.entries(parsed.places).slice(0, MAX_KEYS)) {
        if (!isCoordinateId(id) || id.length > 100 || !validKey(key) || seen.has(key))
          continue;
        seen.add(key);
        places[id] = key;
      }
    const current =
      validKey(parsed.current) && !seen.has(parsed.current) ? parsed.current : undefined;
    const keys = current ? { places, current } : { places };
    const p = parsed.pending;
    const pending =
      record(p) &&
      typeof p.next === "string" &&
      (p.previous === null || typeof p.previous === "string")
        ? { next: p.next, previous: p.previous }
        : undefined;
    return pending ? { keys, pending } : { keys };
  } catch {
    return { keys: { places: {} } };
  }
}
/** The confirmed keys, validated: invalid entries and repeated keys are ignored. */
export function readPlaceKeys(storage: Pick<Storage, "getItem">): PlaceKeys {
  return readRecord(storage).keys;
}
function serializeRecord({ keys, pending }: KeyRecord): string {
  return JSON.stringify({ version: 1, ...keys, ...(pending ? { pending } : {}) });
}
const sameKeys = (a: PlaceKeys, b: PlaceKeys) =>
  serializeRecord({ keys: a }) === serializeRecord({ keys: b });
function writeRecord(storage: KeyStore["storage"], value: KeyRecord): boolean {
  try {
    const empty =
      !value.pending && !Object.keys(value.keys.places).length && !value.keys.current;
    const text = empty ? null : serializeRecord(value);
    if (text === null) storage.removeItem(KEYS_KEY);
    else storage.setItem(KEYS_KEY, text);
    return storage.getItem(KEYS_KEY) === text;
  } catch {
    return false;
  }
}
/** A short digest of the preferences text a pending save writes (FNV-1a, with the length). */
function digest(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16) + ":" + text.length;
}
/** Put the preferences back to `previous`; true when they read back as `previous`. */
function restorePreferences(storage: KeyStore["storage"], previous: string | null): boolean {
  try {
    if (storage.getItem(STATE_KEY) !== previous) {
      if (previous === null) storage.removeItem(STATE_KEY);
      else storage.setItem(STATE_KEY, previous);
    }
    return storage.getItem(STATE_KEY) === previous;
  } catch {
    return false;
  }
}
/** Resolve a save that was never confirmed (CODEX-3285-2). False when it cannot be resolved now. */
function settle(storage: KeyStore["storage"]): boolean {
  const { keys, pending } = readRecord(storage);
  if (!pending) return true;
  let stored: string | null;
  try {
    stored = storage.getItem(STATE_KEY);
  } catch {
    return false;
  }
  if (stored !== null && digest(stored) === pending.next && !restorePreferences(storage, pending.previous))
    return false;
  return writeRecord(storage, { keys });
}
/** Run inside the keys lock after settling a leftover save; without Web Locks, run directly. */
async function locked<T>(store: KeyStore, op: () => T): Promise<T> {
  if (!store.locks) return op();
  return store.locks.request(KEYS_LOCK, () => {
    if (!settle(store.storage)) throw new Error("unsettled place save");
    return op();
  });
}
const ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";
function newKey(taken: Set<string>, random: KeyStore["random"]): string {
  const fill =
    random ?? ((bytes: Uint8Array<ArrayBuffer>) => crypto.getRandomValues(bytes));
  for (;;) {
    const bytes: Uint8Array = fill(new Uint8Array(12));
    const key = Array.from(bytes, (b) => ALPHABET[b % 36]).join("");
    if (!taken.has(key)) {
      taken.add(key);
      return key;
    }
  }
}
/**
 * Keys for the coordinate places of `next`, using every key the record already has (AD-12). The current-location
 * entry keeps its key (AD-6); an entry promoted to a favorite takes it along, so its address stays.
 */
export function issueKeys(
  keys: PlaceKeys,
  before: Place[],
  next: Place[],
  random?: KeyStore["random"],
): PlaceKeys {
  const places = { ...keys.places };
  let current = keys.current;
  const taken = new Set([...Object.values(places), ...(current ? [current] : [])]);
  const entry = before.find((p) => p.current);
  const entryRemains = next.some((p) => p.current);
  for (const p of next) {
    if (!isCoordinateId(p.id)) continue;
    if (p.current) {
      current ??= newKey(taken, random);
    } else if (!places[p.id]) {
      if (current && !entryRemains && entry?.id === p.id) {
        places[p.id] = current;
        current = undefined;
      } else places[p.id] = newKey(taken, random);
    }
  }
  return current ? { places, current } : { places };
}
/** The record without the keys of places this change removed; every other key stays. */
export function dropKeys(keys: PlaceKeys, before: Place[], next: Place[]): PlaceKeys {
  const places = { ...keys.places };
  for (const p of before)
    if (!p.current && !next.some((n) => n.id === p.id && !n.current)) delete places[p.id];
  const current =
    before.some((p) => p.current) && !next.some((p) => p.current) ? undefined : keys.current;
  return current ? { places, current } : { places };
}
/** Keys whose place is not in the preferences are removed at start (AD-14). */
function withoutOrphans(keys: PlaceKeys, saved: Place[]): PlaceKeys {
  const places = Object.fromEntries(
    Object.entries(keys.places).filter(([id]) =>
      saved.some((p) => p.id === id && !p.current),
    ),
  );
  const current = saved.some((p) => p.current && isCoordinateId(p.id))
    ? keys.current
    : undefined;
  return current ? { places, current } : { places };
}
/**
 * At start, before the first render, inside the lock: resolve an unconfirmed save, remove orphan keys and give every
 * saved coordinate place a key (AD-5). Returns the confirmed keys; without Web Locks the record is only read.
 */
export async function startPlaceKeys(store: KeyStore): Promise<PlaceKeys> {
  const { storage } = store;
  if (!store.locks) return readPlaceKeys(storage);
  try {
    return await locked(store, () => {
      const saved = restoreState(storage).places;
      const keys = readPlaceKeys(storage);
      const next = issueKeys(withoutOrphans(keys, saved), saved, saved, store.random);
      if (!sameKeys(next, keys)) writeRecord(storage, { keys: next });
      return readPlaceKeys(storage);
    });
  } catch {
    return readPlaceKeys(storage);
  }
}
export type PlaceCommit =
  | { ok: true; state: SavedState; keys: PlaceKeys; removed: string[] }
  | { ok: false; reason: "full" | "storage" };
/**
 * Change the saved places (add, remove, replace on import), inside the lock: `change` is applied to the preferences
 * as stored now, keys are issued and dropped for the result, and both records are written, confirmed and read back
 * (AD-12, AD-14). `serialize` gives the text stored for a state. On failure nothing changes.
 */
export async function commitPlaces(
  store: KeyStore,
  change: (latest: SavedState) => SavedState,
  serialize: (state: SavedState) => string = JSON.stringify,
): Promise<PlaceCommit> {
  const { storage, locks } = store;
  const failed = { ok: false, reason: "storage" } as const;
  try {
    return await locked(store, (): PlaceCommit => {
      const previous = storage.getItem(STATE_KEY);
      const latest = restoreState(storage);
      let next: SavedState;
      try {
        next = change(latest);
      } catch {
        return { ok: false, reason: "full" };
      }
      const text = serialize(next);
      const keys = readPlaceKeys(storage);
      const nextKeys = locks
        ? dropKeys(issueKeys(keys, latest.places, next.places, store.random), latest.places, next.places)
        : keys;
      const removed = latest.places
        .filter((p) => !next.places.some((n) => n.id === p.id))
        .map((p) => p.id);
      const done = { ok: true, state: next, keys: nextKeys, removed } as const;
      if (text === previous && sameKeys(nextKeys, keys)) return done;
      // Phase 1: announce the save; the confirmed keys stay as they are.
      if (locks && !writeRecord(storage, { keys, pending: { next: digest(text), previous } })) {
        writeRecord(storage, { keys });
        return failed;
      }
      // A failed write cannot be confirmed either, so the previous text is written back without trusting a read,
      // and the pending marker stays: the next lock holder settles it (CODEX-3285-2).
      const rollback = () => {
        try {
          if (previous === null) storage.removeItem(STATE_KEY);
          else storage.setItem(STATE_KEY, previous);
        } catch {
          /* settle() restores it later */
        }
        return failed;
      };
      // Phase 2: the preferences, read back.
      try {
        storage.setItem(STATE_KEY, text);
        if (storage.getItem(STATE_KEY) !== text) return rollback();
      } catch {
        return rollback();
      }
      // Phase 3: confirm the keys.
      if (locks && !writeRecord(storage, { keys: nextKeys })) return rollback();
      return done;
    });
  } catch {
    return failed;
  }
}
/**
 * Store settings and the selection from a tab's state onto the places as stored now, inside the lock, so a tab whose
 * place list is out of date never writes it back (CODEX-3285-1). True when the preferences read back.
 */
export async function commitSettings(
  store: KeyStore,
  mine: SavedState,
  serialize: (state: SavedState) => string = JSON.stringify,
): Promise<boolean> {
  const { storage } = store;
  try {
    return await locked(store, () => {
      const latest = restoreState(storage);
      const next: SavedState = {
        ...latest,
        settings: mine.settings,
        selectedId: latest.places.some((p) => p.id === mine.selectedId)
          ? mine.selectedId
          : latest.selectedId,
      };
      const text = serialize(next);
      if (storage.getItem(STATE_KEY) !== text) storage.setItem(STATE_KEY, text);
      return storage.getItem(STATE_KEY) === text;
    });
  } catch {
    return false;
  }
}
