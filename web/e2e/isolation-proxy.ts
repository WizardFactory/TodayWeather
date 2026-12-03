/**
 * CI-3296-1, CODEX-3296-8 (#3277): the browsers' proxy. playwright.config.ts launches every browser with this proxy
 * (loopback bypasses it), and the global setup starts it. It never forwards: it answers every `CONNECT` and every
 * proxied request with 403 and records the target `host:port`, so a request that no Playwright route answered (for
 * example one a service worker makes in WebKit, whose routes do not see it) fails without leaving the machine, and a
 * test can see that it was the proxy that refused it. A direct request to `/records` returns the record as JSON.
 */
import { createServer, type Server } from "node:http";

/** The proxy's port: one above the preview's 4174 (4175 is the design gallery's default). */
export const PROXY_PORT = Number(process.env.WEB_E2E_PROXY_PORT ?? 4176);
export const PROXY_URL = `http://127.0.0.1:${PROXY_PORT}`;

export type ProxyRecord = { method: string; target: string };

export async function startIsolationProxy(port = PROXY_PORT): Promise<{ close: () => Promise<void> }> {
  const records: ProxyRecord[] = [];
  const server: Server = createServer((req, res) => {
    const url = req.url ?? "";
    // A request for the proxy itself (origin form) reads the record.
    if (url.startsWith("/")) {
      if (url === "/records") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(records));
      } else {
        res.writeHead(404);
        res.end();
      }
      return;
    }
    // A proxied plain request (absolute form): record its target and refuse it.
    let target = url;
    try {
      const parsed = new URL(url);
      target = `${parsed.hostname}:${parsed.port || (parsed.protocol === "https:" ? 443 : 80)}`;
    } catch {
      /* Keep the raw form. */
    }
    records.push({ method: req.method ?? "", target });
    res.writeHead(403, { "Content-Type": "text/plain", Connection: "close" });
    res.end("Refused by the browser tests' isolation proxy");
  });
  server.on("connect", (req, socket) => {
    records.push({ method: "CONNECT", target: req.url ?? "" });
    socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
  });
  await new Promise<void>((resolve, reject) =>
    server.once("error", (error) =>
      reject(
        new Error(
          `The isolation proxy cannot listen on 127.0.0.1:${port} (${error.message}); browser tests need it`,
        ),
      ),
    ).listen(port, "127.0.0.1", resolve),
  );
  return {
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections?.();
        server.close(() => resolve());
      }),
  };
}

/** What the running proxy has recorded so far. */
export async function proxyRecords(): Promise<ProxyRecord[]> {
  const response = await fetch(`${PROXY_URL}/records`);
  return (await response.json()) as ProxyRecord[];
}
