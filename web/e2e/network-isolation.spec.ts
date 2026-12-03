/**
 * CI-3296-1 (#3277): no browser test reaches an external host, also when a service worker controls the page. In
 * WebKit, Playwright's routes do not see the requests of a page that a service worker controls, so the ad script
 * once bypassed the stub; playwright.config.ts therefore launches every browser with a proxy on a closed loopback
 * port that only loopback bypasses. This test checks that net in each browser: a page controlled by its service
 * worker requests an external host for which no route exists, and the request fails, while a loopback request of the
 * same page succeeds. The host is example.com (reserved for documentation), so even a broken net would only reach that.
 */
import { test, expect } from "@playwright/test";
import { createServer } from "node:http";

const PAGE = `<!doctype html><html><head><meta charset="UTF-8"/></head><body><p id="state">page</p><script>
  navigator.serviceWorker.register("/sw.js");
</script></body></html>`;
// A worker that takes control and passes every request through, like the app's worker for other origins.
const WORKER = `self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", () => {});`;

test("CI-3296-1: a service-worker-controlled page cannot reach an external host that no route answers", async ({
  browser,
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
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    await page.goto(origin + "/");
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.reload();
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    const results = await page.evaluate(async () => {
      const attempt = (url: string, mode: RequestMode) =>
        fetch(url, { mode, cache: "no-store" }).then(
          (r) => (r.type === "opaque" ? "opaque" : r.status),
          () => "failed",
        );
      return {
        controlled: !!navigator.serviceWorker.controller,
        local: await attempt("/local.json", "same-origin"),
        external: await attempt("https://example.com/", "no-cors"),
        script: await new Promise<string>((resolve) => {
          const script = document.createElement("script");
          script.src = "https://example.com/escape.js";
          script.onload = () => resolve("loaded");
          script.onerror = () => resolve("failed");
          document.head.append(script);
        }),
      };
    });
    expect(results).toEqual({ controlled: true, local: 200, external: "failed", script: "failed" });
  } finally {
    await context.close();
    server.close();
  }
});
