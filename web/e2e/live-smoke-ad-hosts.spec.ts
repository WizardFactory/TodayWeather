/**
 * CODEX-3283-5 (#3277): the live smoke blocks Google's ad hosts before its
 * first navigation, so no run makes an ad request, while the site's own and
 * the API's requests pass. A local page requests each kind of host.
 */
import { test, expect } from "@playwright/test";
import { createServer } from "node:http";
import { blockAdHosts } from "../../scripts/web-live-smoke.mjs";

const API = "https://todayweather.wizardfactory.net";
const AD_URLS = [
  "https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-0000000000000000",
  "https://tpc.googlesyndication.com/simgad/1",
  "https://securepubads.g.doubleclick.net/gampad/ads",
  "https://www.googleadservices.com/pagead/conversion.js",
  "https://fundingchoicesmessages.google.com/i/pub-0000000000000000",
  "https://ep1.adtrafficquality.google/getconfig/sodar",
];

test("CODEX-3283-5, CODEX-3283-9: the live smoke aborts ad hosts and lets app and API requests through; a test fallback records zero escaped requests", async ({
  browser,
}) => {
  const page = `<!doctype html><html><head><meta charset="UTF-8"/></head><body><script>
    const urls = ${JSON.stringify([...AD_URLS, "/local.json", API + "/v000903/nation/KR"])};
    window.results = Promise.all(urls.map((u) =>
      fetch(u, { mode: u.startsWith("/") || u.startsWith("${API}") ? "cors" : "no-cors" })
        .then((r) => [u, r.status], () => [u, "failed"])));
  </script></body></html>`;
  const server = createServer((req, res) => {
    if (req.url === "/local.json") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end("{}");
      return;
    }
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(page);
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const origin = "http://127.0.0.1:" + (server.address() as any).port;
  const context = await browser.newContext();
  try {
    // CODEX-3283-9: a test-only fallback, registered first so it runs only
    // for requests no later route handles (Playwright tries the most recently
    // registered route first). Everything that is neither this page nor the
    // mocked API is recorded and aborted, so nothing leaves the machine even
    // if the blocker under test regresses.
    const escaped: string[] = [];
    await context.route(
      (url) => url.origin !== origin,
      (route) => {
        escaped.push(route.request().url());
        return route.abort();
      },
    );
    const blocked = await blockAdHosts(context);
    await context.route(API + "/**", (route) =>
      route.fulfill({
        json: [],
        headers: { "access-control-allow-origin": "*" },
      }),
    );
    const tab = await context.newPage();
    await tab.goto(origin + "/");
    const results = Object.fromEntries(
      await tab.evaluate(() => (window as any).results),
    );
    for (const url of AD_URLS) expect(results[url], url).toBe("failed");
    expect(results["/local.json"]).toBe(200);
    expect(results[API + "/v000903/nation/KR"]).toBe(200);
    expect(blocked).toEqual({
      total: AD_URLS.length,
      hosts: Object.fromEntries(AD_URLS.map((u) => [new URL(u).hostname, 1])),
    });
    // The blocker handled every ad request; none reached the fallback.
    expect(escaped).toEqual([]);
  } finally {
    await context.close();
    server.close();
  }
});
