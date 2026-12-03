/**
 * CI-3296-1, CODEX-3296-8 (#3277): no browser test reaches an external host, also when a service worker controls the
 * page. In WebKit, Playwright's routes do not see the requests of a page that a service worker controls, so the ad
 * script once bypassed the stub. playwright.config.ts therefore launches every browser with the isolation proxy of
 * `./isolation-proxy.ts` (only loopback bypasses it), which never forwards and records each target it refused.
 *
 * In each browser, a page under a pass-through service worker makes a fetch and loads a script, and the worker itself
 * makes a fetch, each to its own host under example.com. No route exists for them. The test passes only when the
 * proxy recorded all three targets: a failure for any other reason (no DNS, no TLS, no network) leaves no record, so
 * without the proxy setting the test fails, also on a machine without internet.
 */
import { test, expect } from "@playwright/test";
import { createServer } from "node:http";
import { proxyRecords } from "./isolation-proxy";

const PAGE = `<!doctype html><html><head><meta charset="UTF-8"/></head><body><p>page</p><script>
  navigator.serviceWorker.register("/sw.js");
</script></body></html>`;
// Takes control and passes every page request through, like the app's worker for other origins; on a message it
// makes a request of its own.
const WORKER = `self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", () => {});
self.addEventListener("message", (e) => {
  fetch(e.data, { mode: "no-cors", cache: "no-store" }).then(
    () => e.ports[0].postMessage("answered"),
    () => e.ports[0].postMessage("failed"),
  );
});`;

test("CI-3296-1 CODEX-3296-8: requests of a service-worker-controlled page and of the worker itself end at the isolation proxy", async ({
  browser,
  browserName,
}) => {
  const server = createServer((req, res) => {
    if (req.url === "/sw.js") {
      res.writeHead(200, { "Content-Type": "text/javascript" });
      res.end(WORKER);
    } else if (req.url === "/local.json") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end("{}");
    } else {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(PAGE);
    }
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const origin = "http://127.0.0.1:" + (server.address() as any).port;
  const token = `${browserName}-${Date.now().toString(36)}`;
  const hosts = {
    fetch: `fetch-${token}.example.com`,
    script: `script-${token}.example.com`,
    worker: `worker-${token}.example.com`,
  };
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    await page.goto(origin + "/");
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.reload();
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    const results = await page.evaluate(async (hosts) => {
      const fetched = (url: string, mode: RequestMode) =>
        fetch(url, { mode, cache: "no-store" }).then(
          (r) => (r.type === "opaque" ? "opaque" : r.status),
          () => "failed",
        );
      return {
        controlled: !!navigator.serviceWorker.controller,
        local: await fetched("/local.json", "same-origin"),
        fetch: await fetched(`https://${hosts.fetch}/`, "no-cors"),
        script: await new Promise<string>((resolve) => {
          const script = document.createElement("script");
          script.src = `https://${hosts.script}/escape.js`;
          script.onload = () => resolve("loaded");
          script.onerror = () => resolve("failed");
          document.head.append(script);
        }),
        worker: await new Promise<string>((resolve) => {
          const channel = new MessageChannel();
          channel.port1.onmessage = (e) => resolve(e.data);
          navigator.serviceWorker.controller!.postMessage(`https://${hosts.worker}/`, [channel.port2]);
        }),
      };
    }, hosts);
    expect(results).toEqual({
      controlled: true,
      local: 200,
      fetch: "failed",
      script: "failed",
      worker: "failed",
    });
    // Each refusal was the proxy's. Only this test's hosts count: the browser's own traffic (Firefox's, for example)
    // also ends at the proxy.
    const asked = Object.values(hosts).map((host) => `${host}:443`);
    const targets = (await proxyRecords()).map((r) => r.target).filter((t) => asked.includes(t));
    expect([...new Set(targets)].sort()).toEqual([...asked].sort());
  } finally {
    await context.close();
    server.close();
  }
});
