import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createWeatherAssistantHttp } from './http/handler.js';
import type { WeatherAssistantHttpOptions } from './http/handler.js';
import { googlePath, mcpPath, nativePath } from './http/tools.js';

export { createWeatherAssistantHttp };
export type { WeatherAssistantHttpOptions, McpAccess, McpObservation, VerifiedMcpGrant } from './http/handler.js';
export { cardMime, cardUri, uiExtension } from './http/card.js';
export { currentVersion, legacyVersion, mcpPath, googlePath, nativePath, googleSnapshot } from './http/tools.js';

export interface ListenerOptions<Evidence> extends Omit<WeatherAssistantHttpOptions<Evidence>, 'origin'> {
  port?: number;
  /** HTTPS origin used by a trusted local reverse proxy. Loopback is always the bind address. */
  origin?: string;
}

async function deliver(output: ServerResponse, response: Response) {
  output.writeHead(response.status, Object.fromEntries(response.headers));
  if (!response.body) output.end();
  else await pipeline(Readable.fromWeb(response.body), output);
}

/** Start a Node loopback listener. External HTTPS and its redaction policy belong to the ingress. */
export async function listenWeatherAssistant<Evidence = unknown>(options: ListenerOptions<Evidence> = {}) {
  let handler: ReturnType<typeof createWeatherAssistantHttp<Evidence>> | undefined;
  let localOrigin: string;
  const server = createServer({ maxHeaderSize: 8192, requestTimeout: 10_000,
    keepAliveTimeout: 2_000 }, (input: IncomingMessage, output: ServerResponse) => {
    const target = input.url;
    const authority = input.headers.host;
    const mcpOrigin = options.origin ?? localOrigin;
    const nativeOrigin = options.native?.origin;
    const routeOrigin = target === nativePath ? nativeOrigin ?? mcpOrigin
      : target === mcpPath || target === googlePath ? mcpOrigin : undefined;
    if (!handler || !routeOrigin || authority !== new URL(routeOrigin).host) {
      input.resume();
      output.writeHead(404, { 'Cache-Control': 'no-store' }).end();
      return;
    }

    const abort = new AbortController();
    output.once('close', () => { if (!output.writableFinished) abort.abort(); });
    const run = async () => {
      const headers = new Headers();
      for (const [name, value] of Object.entries(input.headers)) {
        if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(', ') : value);
      }
      const method = input.method ?? 'GET';
      const body = method === 'POST' ? Readable.toWeb(input) : undefined;
      const init: RequestInit = { method, headers, signal: abort.signal, ...(body && { body, duplex: 'half' }) };
      const response = await handler!.fetch(new Request(routeOrigin + target, init));
      await deliver(output, response);
    };
    void run().catch(() => {
      if (!output.headersSent && !output.destroyed) output.writeHead(503, { 'Cache-Control': 'no-store' }).end();
      else output.destroy();
    }).finally(() => {
      if (!input.readableEnded) input.resume();
    });
  });
  server.headersTimeout = 5_000;
  server.maxConnections = 64;

  async function close() {
    const closed = new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    server.closeAllConnections();
    await handler?.close();
    await closed;
  }

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port ?? 0, '127.0.0.1', () => {
      server.removeListener('error', reject);
      resolve();
    });
  });
  try {
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Expected TCP listener');
    localOrigin = 'http://127.0.0.1:' + address.port;
    handler = createWeatherAssistantHttp({ ...options, origin: options.origin ?? localOrigin });
    return {
      origin: localOrigin,
      close,
      invalidateAssistant: handler.invalidateAssistant,
      invalidateNative: handler.invalidateNative,
    };
  } catch (error) {
    await close();
    throw error;
  }
}
