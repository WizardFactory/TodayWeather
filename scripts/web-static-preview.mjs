/**
 * Local static-only verification server. No proxy, API routes, credentials, or
 * collectors. It serves an artifact directory (default web/dist) through the
 * repository's navigation function with the response headers of the template
 * (infra/web/static/stack.json) in a chosen Content-Security-Policy header
 * state:
 *
 *   node scripts/web-static-preview.mjs [--root <dir>]
 *     [--header original|bridge|reduced] [--bootstrap-hash sha256-A[,sha256-B]]
 *
 * The default state is bridge with the bootstrap hash of the served
 * index.html, the production header until the ads release. PORT selects the
 * port (default 4174).
 */
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { resolve, join, extname } from "node:path";
import { pathToFileURL } from "node:url";
import { runInNewContext } from "node:vm";
import { readDocument, templateHeaders } from "./web-csp.mjs";

const ROUTE = new URL("../infra/web/static/route-request.js", import.meta.url);
const mime = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
};

/** Response headers of the template for a header state. */
export function previewHeaders({ state, hashes }) {
  const policy = templateHeaders({ state, hashes });
  return {
    "Content-Security-Policy":
      policy.SecurityHeadersConfig.ContentSecurityPolicy.ContentSecurityPolicy,
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    ...Object.fromEntries(
      policy.CustomHeadersConfig.Items.map((h) => [h.Header, h.Value]),
    ),
  };
}

/**
 * Starts the preview. Without `hashes`, the bridge state uses the bootstrap
 * hash of `root`/index.html. Resolves to { url, close }.
 */
export async function startStaticPreview({
  root = "web/dist",
  state = "bridge",
  hashes,
  port = 4174,
} = {}) {
  root = resolve(root);
  if (state === "bridge" && !hashes?.length) {
    const document = readDocument(
      await readFile(join(root, "index.html"), "utf8"),
    );
    if (!document.bootstrapHash)
      throw Error(
        `${root}/index.html has no bootstrap hash for the bridge header; pass --bootstrap-hash`,
      );
    hashes = [document.bootstrapHash];
  }
  const headers = previewHeaders({ state, hashes: hashes ?? [] });
  const handler = runInNewContext(
    (await readFile(ROUTE, "utf8")) + "\nhandler;",
  );
  const server = createServer(async (req, res) => {
    const result = handler({
      request: {
        uri: new URL(req.url, "http://static").pathname,
        method: req.method,
      },
    });
    if (result.statusCode) {
      res.writeHead(result.statusCode);
      res.end();
      return;
    }
    try {
      const file = join(root, decodeURIComponent(result.uri));
      if (!(await stat(file)).isFile()) throw Error();
      res.writeHead(200, {
        ...headers,
        "Content-Type": mime[extname(file)] ?? "application/octet-stream",
        "Cache-Control": result.uri.startsWith("/assets/")
          ? "public, max-age=31536000, immutable"
          : "no-cache",
        "X-Content-Type-Options": "nosniff",
      });
      res.end(req.method === "HEAD" ? undefined : await readFile(file));
    } catch {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise((ok, fail) =>
    server.once("error", fail).listen(port, "127.0.0.1", ok),
  );
  const close = () =>
    new Promise((ok) => {
      server.closeAllConnections?.();
      server.close(() => ok());
    });
  return {
    url: "http://127.0.0.1:" + server.address().port,
    headers,
    close,
  };
}

export function parseArgs(argv) {
  const options = {};
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i];
    if (!["--root", "--header", "--bootstrap-hash"].includes(key))
      throw Error("Unknown option: " + key);
    if (!argv[i + 1] || argv[i + 1].startsWith("--"))
      throw Error("Missing value: " + key);
    const value = argv[++i];
    if (key === "--root") options.root = value;
    else if (key === "--header") options.state = value;
    else options.hashes = value.split(",");
  }
  return options;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  try {
    const preview = await startStaticPreview({
      ...parseArgs(process.argv.slice(2)),
      port: Number(process.env.PORT ?? 4174),
    });
    console.log(
      `Static files only: ${preview.url} (Content-Security-Policy: ${preview.headers["Content-Security-Policy"]})`,
    );
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
