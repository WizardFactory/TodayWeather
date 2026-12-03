import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AD_SCRIPT,
  createLoader,
  PRIVACY_TIMEOUT,
  privacyAddress,
  type AdWindow,
  type LoaderEnv,
  type TcData,
} from "../src/ads/loader";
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
    window: {} as AdWindow,
    document: {
      createElement: (tag: string) => ({ tag, remove() { removed.push(this as FakeScript); } }),
      head: { appendChild: (s: FakeScript) => added.push(s) },
    },
  };
  const loader = createLoader(
    () =>
      ({
        document: env.document as unknown as Document,
        window: env.window,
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

/**
 * Google's Privacy & messaging script as the loader sees it (https://developers.google.com/funding-choices/fc-api-docs):
 * `googlefc.callbackQueue` runs `CONSENT_API_READY` items once the TCF API exists, and `__tcfapi("addEventListener")`
 * calls back at once and on every change.
 */
function google(win: AdWindow, initial: TcData | null) {
  let state = initial;
  let listeners: { id: number; callback: (data: TcData | boolean | null, success: boolean) => void }[] = [];
  let next = 1;
  const reopened: number[] = [];
  const delayed: (() => void)[] = [];
  let delayOrdinaryCallbacks = false;
  const run = (item: unknown) => {
    if (typeof item === "function") item();
    else (item as { CONSENT_API_READY?: () => void }).CONSENT_API_READY?.();
  };
  return {
    reopened,
    delayCallbacks: () => { delayOrdinaryCallbacks = true; },
    flushCallbacks: () => delayed.splice(0).forEach((fn) => fn()),
    listeners: () => listeners.length,
    /** The script arrives: the API is defined and the queued items run. */
    arrive() {
      const queued = (win.googlefc?.callbackQueue ?? []) as unknown[];
      win.__tcfapi = (command, _version, callback, parameter) => {
        if (command === "addEventListener") {
          const id = next++;
          listeners.push({ id, callback });
          callback(state ? { ...state, listenerId: id } : null, state !== null);
        } else if (command === "removeEventListener") {
          listeners = listeners.filter((l) => l.id !== parameter);
          callback(true, true);
        }
      };
      win.googlefc = {
        callbackQueue: { push: (item) => typeof item === "function" && delayOrdinaryCallbacks ? delayed.push(item) : run(item) },
        showRevocationMessage: () => reopened.push(1),
      };
      queued.forEach(run);
    },
    emit(data: TcData) {
      state = data;
      for (const l of [...listeners]) l.callback({ ...data, listenerId: l.id }, true);
    },
  };
}
const paused = (win: AdWindow) => win.adsbygoogle?.pauseAdRequests;

describe("CP-1 ad requests held until Google reports the consent answer", () => {
  it("CP-1 the script is added with ad requests paused, set before the script element", () => {
    const { env, added, loader } = fake();
    void loader.load(request());
    expect(added).toHaveLength(1);
    expect(paused(env.window)).toBe(1);
    expect(env.window.googlefc?.callbackQueue).toHaveLength(1);
  });

  it("CP-1 resumes on an answer, pauses again while the message is open, resumes on the next answer", async () => {
    const { env, added, loader } = fake();
    const g = google(env.window, { gdprApplies: true, eventStatus: "cmpuishown" });
    const loaded = loader.load(request());
    g.arrive();
    added[0].onload!();
    expect(await loaded).toBe(true);
    expect(paused(env.window)).toBe(1);
    g.emit({ gdprApplies: true, eventStatus: "useractioncomplete" });
    expect(paused(env.window)).toBe(0);
    g.emit({ gdprApplies: true, eventStatus: "cmpuishown" });
    expect(paused(env.window)).toBe(1);
    g.emit({ gdprApplies: true, eventStatus: "useractioncomplete" });
    expect(paused(env.window)).toBe(0);
  });

  it("CP-1 a stored choice or a region without the framework resumes at once", () => {
    for (const data of [
      { gdprApplies: true, eventStatus: "tcloaded" },
      { gdprApplies: false, eventStatus: "tcloaded" },
      { gdprApplies: false },
    ]) {
      const { env, loader } = fake();
      const g = google(env.window, data);
      void loader.load(request());
      g.arrive();
      expect(paused(env.window), JSON.stringify(data)).toBe(0);
    }
  });

  it("CP-1 without an answer requests stay paused: no TCF API, a failed call, a message still waiting", () => {
    const silent = fake();
    void silent.loader.load(request());
    expect(paused(silent.env.window)).toBe(1);
    for (const data of [null, { gdprApplies: true, eventStatus: "cmpuishown" }, { eventStatus: "tcloaded" }, {}]) {
      const { env, loader } = fake();
      const g = google(env.window, data);
      void loader.load(request());
      g.arrive();
      expect(paused(env.window), JSON.stringify(data)).toBe(1);
    }
  });

  it("CP-1 the hold is registered once per document, also when a failed load is tried again", async () => {
    const { env, added, loader } = fake();
    const first = loader.load(request(1));
    added[0].onerror!();
    await first;
    void loader.load(request(2));
    expect(added).toHaveLength(2);
    expect(env.window.googlefc?.callbackQueue).toHaveLength(1);
  });
});

describe("CP-3 Ad privacy choices", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("CP-3 only the clean Settings address may load the script for the press", () => {
    expect(privacyAddress("/settings")).toBe(true);
    expect(privacyAddress("/settings/")).toBe(true);
    for (const address of [
      "/settings?x=1",
      "/settings/p_0_0",
      "/settings?center=37.55%2C126.98",
      "/settings#lat=37.5",
      "/settings?",
      "/weather/seoul/hourly",
      "/help",
    ])
      expect(privacyAddress(address), address).toBe(false);
  });

  it("CP-3 AD-9 the press adds no script in a document that is not clean, at another address or without ad values", async () => {
    for (const [address, clean, settings] of [
      ["/settings", false, SETTINGS],
      ["/settings?x=1", true, SETTINGS],
      ["/weather/seoul/hourly", true, SETTINGS],
      ["/settings", true, null],
    ] as [string, boolean, AdSettings | null][]) {
      const { added, loader } = fake(address, clean);
      expect(await loader.loadForPrivacy(settings), address).toBe(false);
      expect(await loader.choosePrivacy(settings), address).toBe("failed");
      expect(added, address).toEqual([]);
    }
  });

  it("CP-3 with a choice that can be reopened: loads the script once and opens Google's message", async () => {
    const { env, added, loader } = fake("/settings");
    const g = google(env.window, { gdprApplies: true, eventStatus: "tcloaded" });
    const outcome = loader.choosePrivacy(SETTINGS);
    expect(added).toHaveLength(1);
    expect(added[0].src).toBe(`${AD_SCRIPT}?client=${CLIENT}`);
    g.arrive();
    added[0].onload!();
    expect(await outcome).toBe("opened");
    expect(g.reopened).toHaveLength(1);
    // The press's own listener is removed; the hold's stays.
    expect(g.listeners()).toBe(1);
    // A second press in the same document reuses the script.
    expect(await loader.choosePrivacy(SETTINGS)).toBe("opened");
    expect(added).toHaveLength(1);
    expect(g.reopened).toHaveLength(2);
  });

  it("CP-3 in a region where no choice applies: none, and the message is not opened", async () => {
    const { env, added, loader } = fake("/settings/");
    const g = google(env.window, { gdprApplies: false, eventStatus: "tcloaded" });
    const outcome = loader.choosePrivacy(SETTINGS);
    g.arrive();
    added[0].onload!();
    expect(await outcome).toBe("none");
    expect(g.reopened).toEqual([]);
  });

  it("CP-3 the script fails to load: failed, and the reader's retry loads it again", async () => {
    const { env, added, loader } = fake("/settings");
    const first = loader.choosePrivacy(SETTINGS);
    added[0].onerror!();
    expect(await first).toBe("failed");
    const g = google(env.window, { gdprApplies: false });
    const retry = loader.choosePrivacy(SETTINGS);
    expect(added).toHaveLength(2);
    g.arrive();
    added[1].onload!();
    expect(await retry).toBe("none");
  });

  it("CP-3 no answer within ten seconds: failed (script still loading, or Google silent)", async () => {
    vi.useFakeTimers();
    expect(PRIVACY_TIMEOUT).toBe(10_000);
    const hanging = fake("/settings");
    let settled = false;
    const loading = hanging.loader.choosePrivacy(SETTINGS);
    void loading.then(() => (settled = true));
    await vi.advanceTimersByTimeAsync(PRIVACY_TIMEOUT - 1);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await loading).toBe("reload");

    const silent = fake("/settings");
    const quiet = silent.loader.choosePrivacy(SETTINGS);
    silent.added[0].onload!();
    await vi.advanceTimersByTimeAsync(PRIVACY_TIMEOUT);
    expect(await quiet).toBe("failed");
  });

  it("CP-3 an answer after the deadline opens nothing and removes the press's listener", async () => {
    vi.useFakeTimers();
    const { env, added, loader } = fake("/settings");
    const g = google(env.window, { eventStatus: "loading" } as TcData);
    const outcome = loader.choosePrivacy(SETTINGS);
    g.arrive();
    added[0].onload!();
    await vi.advanceTimersByTimeAsync(PRIVACY_TIMEOUT);
    expect(await outcome).toBe("failed");
    expect(g.listeners()).toBe(1);
    g.emit({ gdprApplies: true, eventStatus: "tcloaded" });
    expect(g.reopened).toEqual([]);
    expect(g.listeners()).toBe(1);
  });
  it.each(["cancel", "timeout"])("CP-3 cancels a deferred Google message on %s", async (reason) => {
    vi.useFakeTimers();
    const { env, added, loader } = fake("/settings");
    const g = google(env.window, { gdprApplies: true, eventStatus: "tcloaded" });
    const controller = new AbortController();
    const outcome = loader.choosePrivacy(SETTINGS, controller.signal);
    g.arrive();
    g.delayCallbacks();
    added[0].onload!();
    await vi.advanceTimersByTimeAsync(0);
    expect(g.reopened).toEqual([]);
    if (reason === "cancel") controller.abort();
    else await vi.advanceTimersByTimeAsync(PRIVACY_TIMEOUT);
    expect(await outcome).toBe("failed");
    g.flushCallbacks();
    expect(g.reopened).toEqual([]);
  });

});
