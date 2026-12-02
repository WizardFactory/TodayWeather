import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { controllerKnowsKeys } from "../src/navigation";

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
