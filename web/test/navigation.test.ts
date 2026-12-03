import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  HANDOVER_MAX_AGE,
  acceptHandover,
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
