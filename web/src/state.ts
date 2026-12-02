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
/** Clear this app's browser data: preferences, place keys and the snapshot database. */
export async function clearLocalData(
  storage: Pick<Storage, "removeItem">,
  locks: KeyLocks | undefined = defaultLocks(),
): Promise<void> {
  const clear = () => {
    try {
      storage.removeItem(KEYS_KEY);
      storage.removeItem(STATE_KEY);
      storage.removeItem("tw.web.v1.display");
    } catch {
      /* Storage may be unavailable; the database is still cleared. */
    }
  };
  // The whole keys record goes inside the lock (AD-11, AD-12). Without Web Locks there is
  // no lock to take, and the record must still go with the rest of the data.
  if (locks) await locks.request(KEYS_LOCK, clear).catch(clear);
  else clear();
  if (!globalThis.indexedDB) return;
  await new Promise<void>((resolve) => {
    const req = indexedDB.deleteDatabase("tw.web.v1.snapshots");
    req.onsuccess = req.onerror = req.onblocked = () => resolve();
  });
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
 * before this change, which rewrites the preferences with the fields it knows, never drops it (AD-10). Every write of
 * the record happens inside one Web Locks lock, after reading the record again inside that lock.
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
/** The stored record, validated: invalid entries and repeated keys are ignored. */
export function readPlaceKeys(storage: Pick<Storage, "getItem">): PlaceKeys {
  try {
    const parsed = JSON.parse(storage.getItem(KEYS_KEY) ?? "null");
    if (!record(parsed) || parsed.version !== 1) return { places: {} };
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
    return current ? { places, current } : { places };
  } catch {
    return { places: {} };
  }
}
function serializeKeys(keys: PlaceKeys): string {
  return JSON.stringify({ version: 1, ...keys });
}
const sameKeys = (a: PlaceKeys, b: PlaceKeys) => serializeKeys(a) === serializeKeys(b);
const emptyKeys = (keys: PlaceKeys) => !Object.keys(keys.places).length && !keys.current;
function writeKeys(storage: KeyStore["storage"], keys: PlaceKeys): boolean {
  try {
    if (emptyKeys(keys)) storage.removeItem(KEYS_KEY);
    else storage.setItem(KEYS_KEY, serializeKeys(keys));
    return sameKeys(readPlaceKeys(storage), keys);
  } catch {
    return false;
  }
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
 * At start, before the first render: remove orphan keys and give every saved coordinate place a key (AD-5), inside
 * the lock. Returns the record as read back; without Web Locks the record is only read.
 */
export async function startPlaceKeys(store: KeyStore): Promise<PlaceKeys> {
  const { storage, locks } = store;
  if (!locks) return readPlaceKeys(storage);
  try {
    return await locks.request(KEYS_LOCK, () => {
      const saved = restoreState(storage).places;
      const keys = readPlaceKeys(storage);
      const next = issueKeys(withoutOrphans(keys, saved), saved, saved, store.random);
      if (!sameKeys(next, keys)) writeKeys(storage, next);
      return readPlaceKeys(storage);
    });
  } catch {
    return readPlaceKeys(storage);
  }
}
/**
 * Saving places that include a new coordinate place (AD-14), inside the lock: the keys first, then the preferences
 * (`preferences` is the text to store), each read back; then the keys of places this change removed. Returns the
 * keys as read back, or undefined when the place counts as unsaved (a failed write, or no Web Locks).
 */
export async function savePlaces(
  store: KeyStore,
  before: SavedState,
  next: SavedState,
  preferences: string,
): Promise<PlaceKeys | undefined> {
  const { storage, locks } = store;
  if (!locks) return;
  try {
    return await locks.request(KEYS_LOCK, () => {
      const keys = readPlaceKeys(storage);
      const issued = issueKeys(keys, before.places, next.places, store.random);
      if (!sameKeys(issued, keys) && !writeKeys(storage, issued)) return;
      if (!sameKeys(readPlaceKeys(storage), issued)) return;
      try {
        storage.setItem(STATE_KEY, preferences);
        if (storage.getItem(STATE_KEY) !== preferences) return;
      } catch {
        return;
      }
      const dropped = dropKeys(issued, before.places, next.places);
      if (!sameKeys(dropped, issued)) writeKeys(storage, dropped);
      return readPlaceKeys(storage);
    });
  } catch {
    return;
  }
}
/** After places were removed and the preferences written: remove their keys inside the lock (AD-11). */
export async function dropPlaceKeys(
  store: KeyStore,
  before: Place[],
  next: Place[],
): Promise<PlaceKeys | undefined> {
  const { storage, locks } = store;
  if (!locks) return;
  try {
    return await locks.request(KEYS_LOCK, () => {
      const keys = readPlaceKeys(storage);
      const dropped = dropKeys(keys, before, next);
      if (!sameKeys(dropped, keys)) writeKeys(storage, dropped);
      return readPlaceKeys(storage);
    });
  } catch {
    return;
  }
}
