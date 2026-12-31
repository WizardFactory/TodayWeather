import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";
import {
  HANDOVER_MAX_AGE,
  acceptHandover,
  confirmWorker,
  controllerKnowsKeys,
  knowsKeysAtRender,
  startController,
  watchController,
} from "../src/navigation";

// CODEX-3285-9: s_<key> addresses are made only when the worker that answers offline navigations knows them.
const container = (controller: unknown) => ({ controller }) as unknown as ServiceWorkerContainer;

describe("controlling worker check (CODEX-3285-9)", () => {
  it("CODEX-3285-9 no controller: no older shell can answer a navigation", async () => {
    expect(await controllerKnowsKeys(container(null))).toBe(true);
  });

  it("CODEX-3285-9 a worker of this build answers on the port", async () => {
    const worker = {
      postMessage(data: { type: string }, [port]: MessagePort[]) {
        if (data.type === "PLACE_KEYS") port.postMessage(true);
      },
    };
    expect(await controllerKnowsKeys(container(worker))).toBe(true);
  });

  it("CODEX-3285-9 a worker from before this change never answers: no keys in addresses", async () => {
    const silent = { postMessage() {} };
    expect(await controllerKnowsKeys(container(silent), 50)).toBe(false);
  });

  it("CODEX-3285-9 the shipped worker answers the message", () => {
    const sw = readFileSync(new URL("../public/sw.js", import.meta.url), "utf8");
    expect(sw).toMatch(/type === "PLACE_KEYS"\) event\.ports\[0\]\?\.postMessage\(true\)/);
  });
});

/** A ServiceWorkerContainer double whose controller the test replaces. */
function fakeContainer(controller: unknown) {
  const target = new EventTarget() as EventTarget & { controller: unknown };
  target.controller = controller;
  return {
    container: target as unknown as ServiceWorkerContainer,
    replace(next: unknown) {
      target.controller = next;
      target.dispatchEvent(new Event("controllerchange"));
    },
  };
}
const answering = () => ({
  postMessage(_: unknown, [port]: MessagePort[]) {
    port.postMessage(true);
  },
});
const silent = () => ({ postMessage() {} });
const settle = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("controller changes (CODEX-3285-17)", () => {
  it("CODEX-3285-17 an older worker's late answer does not override the current worker's", async () => {
    const { container, replace } = fakeContainer(silent());
    const reports: boolean[] = [];
    const stop = watchController(container, (ok) => reports.push(ok), 60);
    replace(answering());
    await settle(120);
    expect(reports.at(-1)).toBe(true);
    expect(reports).toEqual([false, false, true]);
    stop();
  });

  it("CODEX-3285-17 a change to an older worker withdraws s_ addresses at once and keeps them withdrawn", async () => {
    const { container, replace } = fakeContainer(answering());
    const reports: boolean[] = [];
    const stop = watchController(container, (ok) => reports.push(ok), 60);
    await settle(10);
    expect(reports).toEqual([false, true]);
    replace(silent());
    expect(reports.at(-1)).toBe(false);
    await settle(120);
    expect(reports.at(-1)).toBe(false);
    // No controller at all: no older shell can answer a navigation.
    replace(null);
    expect(reports.at(-1)).toBe(true);
    stop();
  });
});

describe("hand-over (CODEX-3285-16)", () => {
  const href = "https://app.todayweather.ai/weather/seoul/hourly?from=link";
  const entry = (extra: object) => JSON.stringify({ to: href, at: 1_000, focus: true, ...extra });
  it("CODEX-3285-16 applies only to exactly its address and within ten seconds", () => {
    expect(acceptHandover(entry({}), href, 1_500)?.focus).toBe(true);
    expect(acceptHandover(entry({}), href, 1_000 + HANDOVER_MAX_AGE)).toBeUndefined();
    expect(acceptHandover(entry({}), href + "&x=1", 1_500)).toBeUndefined();
    expect(acceptHandover(entry({}), href, 500)).toBeUndefined();
    expect(acceptHandover(JSON.stringify({ to: href }), href, 1_500)).toBeUndefined();
    expect(acceptHandover("{bad", href, 1_500)).toBeUndefined();
    expect(acceptHandover(null, href, 1_500)).toBeUndefined();
  });

  it("a move to a new document keeps the air detail and the nationwide reading together, once", async () => {
    vi.resetModules();
    const { arrived, startDocument, takeRegionalArrival } = await import("../src/navigation");
    const regionalVisit = {
      kind: "air",
      reading: { region: "충남", metric: "pm25", value: 41, at: "2026-09-23 23:00", scope: "province-average" },
    };
    const url = new URL("https://app.todayweather.ai/weather/seoul/hourly");
    const store = new Map([[
      "tw.web.v1.navigation",
      JSON.stringify({ to: url.href, at: Date.now(), airDetail: "pm25", regionalVisit }),
    ]]);
    startDocument({
      location: url,
      sessionStorage: { getItem: (k: string) => store.get(k) ?? null, removeItem: (k: string) => store.delete(k) },
    } as unknown as Window);
    expect(arrived()).toMatchObject({ airDetail: "pm25", regionalVisit });
    expect(takeRegionalArrival()).toEqual(regionalVisit);
    expect(arrived().regionalVisit).toBeUndefined();
    expect(arrived().airDetail).toBe("pm25");
    expect(store.size).toBe(0);
  });
});

describe("worker check before the first render", () => {
  it("startController: no controller counts as known; an answering worker is confirmed", async () => {
    expect(await startController(fakeContainer(null).container)).toEqual({ controller: null, knowsKeys: true });
    const worker = answering();
    expect(await startController(fakeContainer(worker).container)).toEqual({ controller: worker, knowsKeys: true });
  });

  it("startController: an older worker that never answers is not confirmed after the bound, without hanging", async () => {
    const worker = silent();
    const started = Date.now();
    expect(await startController(fakeContainer(worker).container, 50)).toEqual({ controller: worker, knowsKeys: false });
    expect(Date.now() - started).toBeLessThan(500);
  });

  it("watchController does not withdraw s_ addresses for the controller the start confirmed, but checks a new one", async () => {
    const confirmed = answering();
    const { container, replace } = fakeContainer(confirmed);
    const reports: boolean[] = [];
    const stop = watchController(container, (ok) => reports.push(ok), 60, confirmed as unknown as ServiceWorker);
    expect(reports).toEqual([true]);
    replace(silent());
    expect(reports.at(-1)).toBe(false);
    await settle(120);
    expect(reports.at(-1)).toBe(false);
    stop();
  });
});

describe("first render (CODEX-3285-35)", () => {
  it("CODEX-3285-35 s_ addresses at first render only without a controller or for the controller the start confirmed", () => {
    const a = answering() as unknown as ServiceWorker;
    const b = silent() as unknown as ServiceWorker;
    const confirmedA = { controller: a, knowsKeys: true };
    expect(knowsKeysAtRender(confirmedA, fakeContainer(a).container)).toEqual({ knowsKeys: true, confirmed: a });
    // A answered, then B took control before the first render: B is not confirmed.
    expect(knowsKeysAtRender(confirmedA, fakeContainer(b).container)).toEqual({ knowsKeys: false, confirmed: null });
    // Not confirmed at start: not at render either.
    expect(knowsKeysAtRender({ controller: a, knowsKeys: false }, fakeContainer(a).container)).toEqual({
      knowsKeys: false,
      confirmed: null,
    });
    // No controller now: no older shell can answer.
    expect(knowsKeysAtRender(confirmedA, fakeContainer(null).container)).toEqual({ knowsKeys: true, confirmed: null });
    expect(knowsKeysAtRender(undefined, undefined)).toEqual({ knowsKeys: true, confirmed: null });
  });
});

describe("initial claim and update pre-confirmation (#3426)", () => {
  it("a worker that announces PLACE_KEYS before claiming control never transiently withdraws s_ addresses", async () => {
    const { container, replace } = fakeContainer(null);
    const reports: boolean[] = [];
    const stop = watchController(container, (ok) => reports.push(ok), 60);
    const worker = answering();
    const msg = new Event("message") as Event & { data: unknown; source: unknown };
    msg.data = { type: "PLACE_KEYS" };
    msg.source = worker;
    container.dispatchEvent(msg);
    replace(worker);
    expect(reports).not.toContain(false);
    expect(reports.at(-1)).toBe(true);
    // An unconfirmed older worker taking control still withdraws s_ addresses at once (CODEX-3285-17).
    replace(silent());
    expect(reports.at(-1)).toBe(false);
    await settle(100);
    expect(reports.at(-1)).toBe(false);
    stop();
  });

  it("startController listens early so a worker announcing PLACE_KEYS before first render is confirmed at render", async () => {
    const { container, replace } = fakeContainer(null);
    const start = await startController(container);
    const worker = answering() as unknown as ServiceWorker;
    const msg = new Event("message") as Event & { data: unknown; source: unknown };
    msg.data = { type: "PLACE_KEYS" };
    msg.source = worker;
    container.dispatchEvent(msg);
    replace(worker);
    expect(knowsKeysAtRender(start, container)).toEqual({ knowsKeys: true, confirmed: worker });
  });

  it("confirmWorker pre-confirms an installing/waiting worker before controllerchange and deduplicates concurrent probes", async () => {
    let calls = 0;
    let reply!: () => void;
    const worker = {
      state: "installing",
      postMessage(data: { type?: string }, [port]: MessagePort[]) {
        if (data?.type !== "PLACE_KEYS") return;
        calls += 1;
        reply = () => port.postMessage(true);
      },
    } as unknown as ServiceWorker;
    const first = confirmWorker(worker, 200);
    const second = confirmWorker(worker, 200);
    expect(calls).toBe(1);
    reply();
    expect(await Promise.all([first, second])).toEqual([true, true]);

    const { container, replace } = fakeContainer(null);
    const reports: boolean[] = [];
    const stop = watchController(container, (ok) => reports.push(ok), 60);
    replace(worker);
    expect(reports).not.toContain(false);
    expect(reports.at(-1)).toBe(true);
    expect(calls).toBe(1);
    stop();
  });

  it("confirmWorker ignores redundant workers and returns false for silent older workers", async () => {
    let calls = 0;
    const redundant = {
      state: "redundant",
      postMessage() {
        calls += 1;
      },
    } as unknown as ServiceWorker;
    expect(await confirmWorker(redundant, 50)).toBe(false);
    expect(calls).toBe(0);
    expect(await confirmWorker(silent() as unknown as ServiceWorker, 40)).toBe(false);
  });

  it("watchController promotes immediately if a PLACE_KEYS announcement arrives after controllerchange and ignores the stale timeout", async () => {
    const { container, replace } = fakeContainer(null);
    const reports: boolean[] = [];
    const stop = watchController(container, (ok) => reports.push(ok), 40);
    // Worker never answers the MessageChannel probe, but announces PLACE_KEYS on container.message.
    const worker = silent();
    replace(worker);
    expect(reports).toEqual([true, false]);
    const msg = new Event("message") as Event & { data: unknown; source: unknown };
    msg.data = { type: "PLACE_KEYS" };
    msg.source = worker;
    container.dispatchEvent(msg);
    expect(reports).toEqual([true, false, true]);
    // Wait past the 40ms probe timeout to prove ++generation prevented a stale false overwrite.
    await settle(80);
    expect(reports).toEqual([true, false, true]);
    stop();
  });

  it("an announcement from a non-controlling newer worker does not enable s_ while a silent older worker controls, then promotes on controllerchange", async () => {
    const { container, replace } = fakeContainer(silent());
    const reports: boolean[] = [];
    const stop = watchController(container, (ok) => reports.push(ok), 60);
    expect(reports).toEqual([false]);
    const newer = answering();
    const msg = new Event("message") as Event & { data: unknown; source: unknown };
    msg.data = { type: "PLACE_KEYS" };
    msg.source = newer;
    container.dispatchEvent(msg);
    // Still controlled by the silent older worker (CODEX-3285-17).
    expect(reports).toEqual([false]);
    replace(newer);
    expect(reports).toEqual([false, true]);
    await settle(90);
    expect(reports).toEqual([false, true]);
    stop();
  });

  it("sw.js announces PLACE_KEYS to remaining window clients even if one client throws, before calling clients.claim()", async () => {
    const handlers: Record<string, Function> = {};
    const events: string[] = [];
    runInNewContext(readFileSync(new URL("../public/sw.js", import.meta.url), "utf8"), {
      URL,
      Response,
      caches: { keys: async () => [], open: async () => ({}), delete: async () => true },
      fetch: async () => "network",
      self: {
        location: { origin: "https://web.example" },
        clients: {
          matchAll: async (opts?: { includeUncontrolled?: boolean; type?: string }) => {
            events.push(`matchAll:${opts?.includeUncontrolled}:${opts?.type}`);
            return [
              {
                postMessage() {
                  events.push("postMessage:throw");
                  throw new Error("closing tab");
                },
              },
              {
                postMessage(data: { type?: string }) {
                  events.push(`postMessage:${data?.type}`);
                },
              },
            ];
          },
          claim: async () => {
            events.push("claim");
          },
        },
        addEventListener: (name: string, fn: Function) => (handlers[name] = fn),
      },
    });
    let done: Promise<unknown> = Promise.resolve();
    handlers.activate({ waitUntil: (p: Promise<unknown>) => (done = p) });
    await done;
    expect(events).toEqual(["matchAll:true:window", "postMessage:throw", "postMessage:PLACE_KEYS", "claim"]);
  });
});
