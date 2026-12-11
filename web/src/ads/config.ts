/**
 * Build-time ad values (#3277 spec "Build configuration", BC-1 to BC-4). The same function decides for the build
 * (`web/vite.config.ts`: build failure, `release.json` `ads`, the document policy) and for the client, so a client can
 * only see values the build accepted. Nothing at run time (URL, storage) changes the result.
 */

export const PLACEMENTS = ["weather", "air", "places"] as const;
export type Placement = (typeof PLACEMENTS)[number];
export type Theme = "light" | "dark";
/** One ad unit, copied from the code the AdSense console generates for it. */
export type AdUnit = { slot: string; layoutKey: string };
export type AdUnits = Partial<Record<Placement, Record<Theme, AdUnit>>>;
export type AdSettings = { client: string; units: AdUnits };

/** The publisher ID the tests build with; the uploader refuses an artifact that carries it (BC-5). */
export const FIXTURE_CLIENT = "ca-pub-0000000000000000";

const CLIENT = /^ca-pub-\d{16}$/;
const SLOT = /^\d+$/;
// Printable ASCII without spaces or quotes: the layout key goes into an attribute as is.
const LAYOUT_KEY = /^[\x21\x23-\x26\x28-\x7e]+$/;
const THEMES: Theme[] = ["light", "dark"];
const UNIT_FIELDS = ["slot", "layoutKey"];

const isObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const fail = (name: string, problem: string): never => {
  throw new Error(`${name} ${problem}`);
};

function readUnits(text: string): AdUnits {
  const name = "VITE_ADSENSE_UNITS";
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return fail(name, "is not valid JSON");
  }
  if (!isObject(value))
    return fail(name, 'must be a JSON object with the keys "weather", "air" and "places"');
  const keys = Object.keys(value);
  if (!keys.length) fail(name, "names no placement");
  const units: AdUnits = {};
  for (const key of keys) {
    if (!(PLACEMENTS as readonly string[]).includes(key))
      fail(name, `has an unknown placement "${key}"; allowed: ${PLACEMENTS.join(", ")}`);
    const pair = value[key];
    if (!isObject(pair) || Object.keys(pair).sort().join() !== "dark,light")
      fail(name, `placement "${key}" must have exactly the units "light" and "dark"`);
    const themed = {} as Record<Theme, AdUnit>;
    for (const theme of THEMES) {
      const unit = (pair as Record<string, unknown>)[theme];
      const where = `placement "${key}" unit "${theme}"`;
      if (!isObject(unit) || Object.keys(unit).sort().join() !== [...UNIT_FIELDS].sort().join())
        fail(name, `${where} must have exactly "slot" and "layoutKey"`);
      const { slot, layoutKey } = unit as Record<string, unknown>;
      if (typeof slot !== "string" || !SLOT.test(slot))
        fail(name, `${where} needs a "slot" of digits`);
      if (typeof layoutKey !== "string" || !LAYOUT_KEY.test(layoutKey))
        fail(name, `${where} needs a non-empty "layoutKey" without spaces or quotes`);
      themed[theme] = { slot: slot as string, layoutKey: layoutKey as string };
    }
    units[key as Placement] = themed;
  }
  return units;
}

/**
 * BC-1: both values absent or empty, null (ad-free). BC-2: both valid, the settings. BC-3: only one value, or a
 * malformed one, throws naming the value. BC-4: valid values in a demo build throw.
 */
export function readAdSettings(env: Record<string, string | undefined>): AdSettings | null {
  const client = env.VITE_ADSENSE_CLIENT?.trim() ? env.VITE_ADSENSE_CLIENT : "";
  const units = env.VITE_ADSENSE_UNITS?.trim() ? env.VITE_ADSENSE_UNITS : "";
  if (!client && !units) return null;
  if (!client) fail("VITE_ADSENSE_CLIENT", "is missing while VITE_ADSENSE_UNITS is set; set both or neither");
  if (!units) fail("VITE_ADSENSE_UNITS", "is missing while VITE_ADSENSE_CLIENT is set; set both or neither");
  if (!CLIENT.test(client)) fail("VITE_ADSENSE_CLIENT", "must be ca-pub- and 16 digits");
  const settings = { client, units: readUnits(units) };
  if ((env.VITE_WEB_MODE ?? "live") === "demo")
    fail("VITE_ADSENSE_CLIENT", "and VITE_ADSENSE_UNITS are set for a demo build; demo builds never carry ads");
  return settings;
}
