import { randomUUID } from 'node:crypto';
import {
  createMcpHandler, isLegacyRequest, ProtocolError, WebStandardStreamableHTTPServerTransport,
} from '@modelcontextprotocol/server';
import type { AuthInfo } from '@modelcontextprotocol/server';
import { createNativePlacesHandler } from '../locations/index.js';
import type { NativePlacesOptions } from '../locations/index.js';
import { validScopePart } from '../locations/catalog.js';
import { freshGrant, instantMs } from '../locations/resolver.js';
import type { PresentationPreferences } from '../presentation/index.js';
import type { Call, Operation, Result } from '../schema.js';
import { composeWeather } from './composition.js';
import type { CompositionOptions } from './composition.js';
import { HttpFailure, integer, minuteBudget, readJson, withDeadline } from './limits.js';
import { createToolServer, currentVersion, googlePath, legacyVersion, mcpPath, nativePath } from './tools.js';

const versions = [currentVersion, legacyVersion];
const guardHeaders = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
const safeMessages = new Map<number, string>([
  [-32700, 'Invalid JSON'], [-32600, 'Invalid request'], [-32601, 'Method not found'],
  [-32602, 'Invalid parameters'], [-32603, 'Weather request unavailable'],
  [-32002, 'Resource unavailable'], [-32020, 'Missing or mismatched MCP header'],
  [-32021, 'MCP Apps capability required'], [-32022, 'Unsupported protocol version'],
  [-32300, 'Caller rate limit exceeded'], [-32302, 'Request authorization expired'], [-32500, 'Weather request deadline exceeded'],
]);
const logger = { debug() {}, info() {}, warn() {}, error() {}, log() {} };

type Profile = 'mcp' | 'google';

export interface McpObservation {
  profile: Profile;
  operation: Operation;
  status: Result['status'] | 'transport_failure';
  durationMs: number;
  detailAvailable: boolean;
}

export interface VerifiedMcpGrant<Evidence> {
  callerId: string;
  selectionScope: string;
  audience: string;
  scopes: readonly string[];
  issuedAt: string;
  expiresAt: string;
  evidence?: Evidence;
  preferences?: PresentationPreferences;
}

export interface McpAccess<Evidence> {
  enabled?: () => boolean;
  googleEnabled?: () => boolean;
  /** Deployment approval for serving the resource on the general profile. */
  cards?: boolean;
  allowedOrigins?: readonly string[];
  /** Optional aggregate sink. Events carry no input, caller or location data. */
  observe?: (event: Readonly<McpObservation>) => void;
  verifyBearer?: (token: string, request: Readonly<{
    audience: string; profile: Profile; requestId: string; signal: AbortSignal;
  }>) => VerifiedMcpGrant<Evidence> | undefined | Promise<VerifiedMcpGrant<Evidence> | undefined>;
}

export interface WeatherAssistantHttpOptions<Evidence = unknown> extends CompositionOptions<Evidence> {
  /** External MCP origin. Trust this configured value rather than forwarded headers. */
  origin: string;
  mcp?: McpAccess<Evidence>;
  native?: Omit<NativePlacesOptions, 'adapter' | 'clock'>;
  limits?: { requestsPerMinute?: number; globalPerMinute?: number; maxBodyBytes?: number; deadlineMs?: number };
}

type Session = {
  owner: string;
  flow: string;
  until: number;
  ready: boolean;
  transport: WebStandardStreamableHTTPServerTransport;
};

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function origin(value: string) {
  const parsed = new URL(value);
  if (parsed.origin !== value || (parsed.protocol !== 'https:' &&
    !(parsed.protocol === 'http:' && parsed.hostname === '127.0.0.1'))) throw new Error('Invalid service origin');
  return value;
}

function failure(status: number, code: string, headers?: Record<string, string>) {
  return Response.json({ error: code }, { status, headers: { ...guardHeaders, ...headers } });
}

function rpcError(status: number, id: unknown, code: number) {
  return Response.json({
    jsonrpc: '2.0', id: typeof id === 'string' || Number.isSafeInteger(id) ? id : null,
    error: { code, message: safeMessages.get(code) ?? 'Invalid request' },
  }, { status, headers: status === 429 ? { ...guardHeaders, 'Retry-After': '60' } : guardHeaders });
}

const denied = () => failure(401, 'unauthorized', { 'WWW-Authenticate': 'Bearer' });
const limited = (profile?: Profile) => profile === 'google' ? rpcError(429, null, -32300)
  : failure(429, 'rate_limited', { 'Retry-After': '60' });

export function createWeatherAssistantHttp<Evidence = unknown>(options: WeatherAssistantHttpOptions<Evidence>) {
  const mcpOrigin = origin(options.origin);
  const nativeOrigin = options.native?.origin;
  const { mode, ...composition } = options;
  const { assistant, locations, readerFor, clock } = composeWeather({
    ...composition, ...(mode === 'fixture' && mcpOrigin.startsWith('http://127.0.0.1:') && { mode }),
  });
  const native = createNativePlacesHandler({ ...options.native, adapter: locations, clock });
  const mcp = options.mcp;
  const allowedOrigins = new Set([mcpOrigin, ...mcp?.allowedOrigins ?? []].map(origin));
  const requests = minuteBudget(integer(options.limits?.requestsPerMinute ?? 60, 240));
  const global = minuteBudget(integer(options.limits?.globalPerMinute ?? 300, 1500));
  const maxBytes = integer(options.limits?.maxBodyBytes ?? 8192, 32768);
  const deadline = integer(options.limits?.deadlineMs ?? 4500, 10000);
  const shutdown = new AbortController();
  const sessions = new Map<string, Session>();
  const contexts = new WeakMap<AuthInfo, {
    grant: VerifiedMcpGrant<Evidence>; signal: AbortSignal; active: () => boolean; requestId: string; profile: Profile;
  }>();
  let inFlight = 0;
  let generation = 0;

  function enabled(profile: Profile) {
    try {
      return !shutdown.signal.aborted && mcp?.enabled?.() === true &&
        (profile !== 'google' || mcp.googleEnabled?.() === true) && !!mcp.verifyBearer;
    } catch {
      return false;
    }
  }

  async function execute(call: Call, auth: AuthInfo | undefined, sdkSignal: AbortSignal) {
    const context = auth && contexts.get(auth);
    if (!context || !context.active()) throw new ProtocolError(-32302, 'Request authorization expired');
    const { grant, active, requestId, profile } = context;
    const signal = AbortSignal.any([context.signal, sdkSignal]);
    const read = readerFor(grant.callerId, signal, active);
    const started = performance.now();
    let result: Result | undefined;
    try {
      const answer = await withDeadline(signal, () => assistant.execute(call, {
        callerId: grant.callerId, selectionScope: grant.selectionScope, requestId, channel: 'assistant',
        ...(grant.evidence !== undefined && { evidence: grant.evidence }),
        ...(grant.preferences !== undefined && { preferences: grant.preferences }),
        active, signal, read,
      }));
      if (!active()) throw new ProtocolError(-32302, 'Request authorization expired');
      result = answer;
      return result;
    } finally {
      try {
        mcp?.observe?.({
          profile, operation: call.name, status: result?.status ?? 'transport_failure',
          durationMs: Math.round(performance.now() - started), detailAvailable: Boolean(result?.detailUrl),
        });
      } catch {
        // A telemetry sink cannot change a tool response.
      }
    }
  }

  const cards = mcp?.cards === true;
  const modern = createMcpHandler(() => createToolServer({ google: false, cards, versions, execute }), {
    legacy: 'reject', responseMode: 'json', maxSubscriptions: 0, maxRequestBodySize: maxBytes,
    logger, onerror: () => {},
  });

  function legacyServer(google: boolean, sessionId?: string, onClose?: () => void) {
    const server = createToolServer({ google, cards: cards && !google, versions: [legacyVersion], execute });
    const transport = new WebStandardStreamableHTTPServerTransport({
      enableJsonResponse: true,
      ...(sessionId && { sessionIdGenerator: () => sessionId }),
      ...(onClose && { onsessionclosed: onClose }),
    });
    transport.onerror = () => {};
    return { server, transport };
  }

  function discardSession(id: string) {
    const session = sessions.get(id);
    sessions.delete(id);
    if (session) void session.transport.close().catch(() => {});
  }

  function discardAll() {
    generation++;
    for (const id of sessions.keys()) discardSession(id);
    locations.invalidateSelections('assistant');
  }

  async function legacy(request: Request, profile: Profile, body: Record<string, unknown>, auth: AuthInfo) {
    const version = request.headers.get('mcp-protocol-version');
    const id = request.headers.get('mcp-session-id');
    const initialize = request.method === 'POST' && body.method === 'initialize';
    if ((version !== null || !initialize) && version !== legacyVersion) return rpcError(400, body.id, -32602);
    if (profile === 'google') {
      if (request.method !== 'POST') return failure(405, 'method_not_allowed', { Allow: 'POST' });
      if (id !== null) return failure(404, 'invalid_session');
      const { server, transport } = legacyServer(true);
      await server.connect(transport);
      try { return await transport.handleRequest(request, { parsedBody: body, authInfo: auth }); }
      finally { await server.close(); }
    }

    for (const [key, session] of sessions) if (session.until <= performance.now()) discardSession(key);
    const grant = contexts.get(auth)!.grant;
    if (initialize) {
      if (id !== null) return rpcError(400, body.id, -32600);
      if (sessions.size >= 64 || [...sessions.values()].filter(item => item.owner === grant.callerId).length >= 4) {
        return limited();
      }
      const sessionId = randomUUID();
      const { server, transport } = legacyServer(false, sessionId, () => sessions.delete(sessionId));
      const session = {
        owner: grant.callerId, flow: grant.selectionScope, until: performance.now() + 300_000,
        ready: false, transport,
      };
      server.oninitialized = () => { session.ready = true; };
      sessions.set(sessionId, session);
      try {
        await server.connect(transport);
        const response = await transport.handleRequest(request, { parsedBody: body, authInfo: auth });
        if (!response.ok || !response.headers.has('mcp-session-id')) discardSession(sessionId);
        return response;
      } catch (error) {
        discardSession(sessionId);
        throw error;
      }
    }
    if (!id) return rpcError(400, body.id, -32600);
    const session = sessions.get(id);
    if (!session || session.owner !== grant.callerId || session.flow !== grant.selectionScope) {
      return failure(404, 'invalid_session');
    }
    if (request.method === 'POST' && !session.ready && !['notifications/initialized', 'ping'].includes(String(body.method))) {
      return rpcError(400, body.id, -32600);
    }
    return session.transport.handleRequest(request, { parsedBody: body, authInfo: auth });
  }

  async function sanitize(response: Response) {
    const headers = new Headers(response.headers);
    for (const [name, value] of Object.entries(guardHeaders)) headers.set(name, value);
    const mediaType = headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase();
    if (mediaType === 'application/json') {
      headers.delete('content-length');
      const body = record(await response.json());
      const error = record(body.error);
      if (typeof error.code === 'number') {
        const data = record(error.data);
        const safeData = error.code === -32022 ? {
          supported: Array.isArray(data.supported) ? data.supported.filter(version => versions.includes(version)) : [],
          ...(typeof data.requested === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(data.requested) &&
            { requested: data.requested }),
        } : error.code === -32021 && data.requiredCapabilities
          ? { requiredCapabilities: ['extensions.io.modelcontextprotocol/ui'] } : undefined;
        const status = error.code === -32021 ? 400 : response.status;
        return new Response(JSON.stringify({
          jsonrpc: '2.0', ...(Object.hasOwn(body, 'id') && { id: body.id }),
          error: { code: error.code, message: safeMessages.get(error.code) ?? 'Request unavailable',
            ...(safeData && { data: safeData }) },
        }), { status, headers });
      }
      return new Response(JSON.stringify(body), { status: response.status, headers });
    }
    return new Response(response.body, { status: response.status, headers });
  }

  async function fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.href === (nativeOrigin ?? mcpOrigin) + nativePath) {
      if (shutdown.signal.aborted) return failure(503, 'lookup_disabled');
      return native(request);
    }
    const profile: Profile | undefined = url.href === mcpOrigin + mcpPath ? 'mcp'
      : url.href === mcpOrigin + googlePath ? 'google' : undefined;
    if (!profile || (request.headers.has('host') && request.headers.get('host') !== url.host)) {
      return failure(404, 'not_found');
    }
    const suppliedOrigin = request.headers.get('origin');
    if (suppliedOrigin !== null && !allowedOrigins.has(suppliedOrigin)) return failure(403, 'origin_denied');
    if (!enabled(profile)) {
      if (!enabled('mcp')) discardAll();
      return failure(503, 'assistant_disabled');
    }
    if (!['POST', 'DELETE'].includes(request.method) || (profile === 'google' && request.method !== 'POST')) {
      return failure(405, 'method_not_allowed', { Allow: profile === 'google' ? 'POST' : 'POST, DELETE' });
    }
    const token = /^Bearer ([A-Za-z0-9._~+/=-]{1,2048})$/i.exec(request.headers.get('authorization') ?? '')?.[1];
    if (!token) return denied();
    if (inFlight >= 24 || !global('mcp')) return limited(profile);
    inFlight++;
    const signal = AbortSignal.any([request.signal, shutdown.signal, AbortSignal.timeout(deadline)]);
    const audience = url.href;
    const requestId = randomUUID();
    let rpcId: unknown;
    try {
      let grant: VerifiedMcpGrant<Evidence> | undefined;
      try {
        grant = await withDeadline(signal, () => mcp?.verifyBearer?.(token, { audience, profile, requestId, signal }));
      } catch {
        return denied();
      }
      if (!grant || !validScopePart(grant.callerId) || !validScopePart(grant.selectionScope) ||
        !Array.isArray(grant.scopes) || !grant.scopes.includes('weather:read') || grant.audience !== audience) return denied();
      const verified = grant;
      const epoch = generation;
      const active = () => epoch === generation && enabled(profile) && freshGrant(verified.issuedAt, verified.expiresAt, instantMs(clock()), 300_000);
      if (!active()) return denied();
      if (!requests(grant.callerId)) return limited(profile);
      const auth: AuthInfo = { token: '', clientId: grant.callerId, scopes: ['weather:read'] };
      contexts.set(auth, { grant, active, signal, requestId, profile });

      const body = request.method === 'POST' ? record(await readJson(request, maxBytes, signal)) : {};
      if (request.method === 'POST' && (body.jsonrpc !== '2.0' || typeof body.method !== 'string' ||
        (Object.hasOwn(body, 'id') && !(typeof body.id === 'string' && /^[\x21-\x7e]{1,128}$/.test(body.id) ||
          Number.isSafeInteger(body.id))))) return rpcError(400, null, -32600);
      rpcId = body.id;
      if (!active()) return denied();
      const reply = await withDeadline(signal, async () => {
        if (profile === 'google' || await isLegacyRequest(request, body)) return legacy(request, profile, body, auth);
        return modern.fetch(request, { parsedBody: body, authInfo: auth });
      });
      if (!active()) return enabled(profile) ? denied() : failure(503, 'assistant_disabled');
      return await sanitize(reply);
    } catch (error) {
      if (error instanceof HttpFailure) {
        return error.code === 'invalid_json' ? rpcError(400, null, -32700) : failure(error.status, error.code);
      }
      if (signal.aborted) return profile === 'google' ? rpcError(504, rpcId, -32500) : failure(504, 'request_timeout');
      return failure(503, 'request_unavailable');
    } finally {
      inFlight--;
    }
  }

  return {
    fetch,
    invalidateAssistant: discardAll,
    invalidateNative: native.invalidateSelections,
    async close() {
      shutdown.abort();
      discardAll();
      native.invalidateSelections();
      await modern.close();
    },
  };
}
