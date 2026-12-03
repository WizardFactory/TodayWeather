import { describe, expect, it } from "vitest";
import { AD_SCRIPT, createLoader, type LoaderEnv } from "../src/ads/loader";
import type { AdSettings } from "../src/ads/config";
import type { PageState } from "../src/ads/eligibility";

// #3277 RQ-1, RQ-7 and the loader's own checks: a clean document (AD-9) and an address that may add the script.
const CLIENT = "ca-pub-0000000000000000";
const pair = { light: { slot: "1", layoutKey: "k" }, dark: { slot: "2", layoutKey: "k" } };
const SETTINGS: AdSettings = { client: CLIENT, units: { weather: pair } };
const WEATHER: PageState = { content: "weather", online: true };

type FakeScript = Record<string, unknown> & { onload?: () => void; onerror?: () => void };
function fake(address = "/weather/seoul/hourly", clean = true) {
  const added: FakeScript[] = [];
  const removed: FakeScript[] = [];
  const env = {
    address,
    clean,
    document: {
      createElement: (tag: string) => ({ tag, remove() { removed.push(this as FakeScript); } }),
      head: { appendChild: (s: FakeScript) => added.push(s) },
    },
  };
  const loader = createLoader(
    () =>
      ({
        document: env.document as unknown as Document,
        address: () => env.address,
        clean: () => env.clean,
      }) satisfies LoaderEnv,
  );
  return { env, added, removed, loader };
}
const request = (visit = 1, page = WEATHER, settings: AdSettings | null = SETTINGS) => ({
  placement: "weather" as const,
  page,
  settings,
  visit,
});

describe("ad script loader", () => {
  it("RQ-1 the first eligible slot adds the ad script once per document, async, with the publisher", async () => {
    const { added, loader } = fake();
    const first = loader.load(request());
    const second = loader.load(request());
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({
      tag: "script",
      async: true,
      crossOrigin: "anonymous",
      src: `${AD_SCRIPT}?client=${CLIENT}`,
    });
    expect(AD_SCRIPT).toBe("https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js");
    added[0].onload!();
    expect(await first).toBe(true);
    expect(await second).toBe(true);
    expect(await loader.load(request(2))).toBe(true);
    expect(added).toHaveLength(1);
  });

  it("AD-9 RQ-8 refuses in a document that is not clean, even at an allowed address", async () => {
    const { added, loader } = fake("/weather/seoul/hourly", false);
    expect(await loader.load(request())).toBe(false);
    expect(added).toEqual([]);
  });

  it("EL-4 refuses at an address that may not add the script, checked when it would add it", async () => {
    for (const address of [
      "/weather/seoul/hourly?from=link",
      "/weather/p_37.5_127.1/hourly",
      "/weather/seoul/hourly#lat=37.5",
      "/settings",
      "/loc?lat=37.5&lon=127.1",
      "/air/seoul",
    ]) {
      const { added, loader } = fake(address);
      expect(await loader.load(request()), address).toBe(false);
      expect(added, address).toEqual([]);
    }
  });

  it("EL-7 EL-8 EL-9 refuses when no slot is eligible: no content, offline, an ad-free build", async () => {
    for (const [page, settings] of [
      [{ content: null, online: true }, SETTINGS],
      [{ content: "weather", online: false }, SETTINGS],
      [WEATHER, null],
      [WEATHER, { client: CLIENT, units: { air: pair } }],
    ] as [PageState, AdSettings | null][]) {
      const { added, loader } = fake();
      expect(await loader.load(request(1, page, settings))).toBe(false);
      expect(added).toEqual([]);
    }
  });

  it("RQ-7 a failed load gives no content and no retry in the visit; the next visit may try again", async () => {
    const { added, removed, loader } = fake();
    const first = loader.load(request(1));
    added[0].onerror!();
    expect(await first).toBe(false);
    expect(removed).toEqual([added[0]]);
    expect(await loader.load(request(1))).toBe(false);
    expect(added).toHaveLength(1);
    const next = loader.load(request(2));
    expect(added).toHaveLength(2);
    added[1].onload!();
    expect(await next).toBe(true);
  });
});
