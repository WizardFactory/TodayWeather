import { readFileSync } from 'node:fs';
import { policyTable } from '../dist/index.js';
import { cardMime, currentVersion, legacyVersion, listenWeatherAssistant, mcpPath, uiExtension } from '../dist/standalone.js';

export const clockAt = '2026-12-31T04:00:00Z';
const expiry = '2026-12-31T04:04:00Z';
const { korea } = JSON.parse(readFileSync(new URL('../fixtures/weather-wire.json', import.meta.url)));
const { weekendZones } = JSON.parse(readFileSync(new URL('../fixtures/policy-time.json', import.meta.url)));
const permit = { dataUse: true, attribution: true };

export const reference = {
  envelope: 'synthetic-assistant',
  native: 'synthetic-native',
  nativeOrigin: 'https://places.fixture.invalid',
};
export const uiCapabilities = { extensions: { [uiExtension]: { mimeTypes: [cardMime] } } };
export const rainWindow = { kind: 'interval', from: '2026-12-31T05:00:00Z', until: '2026-12-31T07:00:00Z' };
export const seoul = { name: 'Seoul' };

export function fixtureClock() { return clockAt; }

export async function startFixture(overrides = {}) {
  const calls = [];
  const {
    weatherResponse, fixturePolicy = true, fixtureMode = true, approveSources = true,
    mcp, native, weather, ...options
  } = overrides;
  const service = await listenWeatherAssistant({
    clock: fixtureClock,
    ...(fixtureMode && { mode: 'fixture' }),
    ...(fixturePolicy && { fixturePolicy: {
      policyVersion: policyTable.version, scope: policyTable.scope, criteria: ['umbrella', 'temperature'],
    } }),
    time: { weekendConvention: (zone) => weekendZones.includes(zone) ? 'saturday-sunday' : undefined },
    ...options,
    mcp: {
      enabled: () => true, googleEnabled: () => true, cards: true,
      verifyBearer: (token, { audience }) => [reference.envelope, 'other-fixture'].includes(token) ? ({
        callerId: token === reference.envelope ? 'fixture' : 'other', selectionScope: 'fixture-flow', audience,
        scopes: ['weather:read'], issuedAt: clockAt, expiresAt: expiry,
      }) : undefined,
      ...mcp,
    },
    native: {
      origin: reference.nativeOrigin, enabled: () => true,
      verifyBearer: (token, audience) => token === reference.native ? {
        callerId: 'native-test', selectionScope: 'native-flow', audience, issuedAt: clockAt, expiresAt: expiry,
      } : undefined,
      ...native,
    },
    weather: {
      enabled: () => true,
      ...(approveSources && { approvals: { KMA: permit, airkorea: permit, VC: permit } }),
      fetch: async (url, init) => {
        const parsed = new URL(url);
        calls.push({ url, method: init.method, signal: init.signal, at: performance.now() });
        if (weatherResponse) return weatherResponse(url, init, calls.length);
        // Synthetic data for approved catalog points, using the same verified
        // sample shapes and local timestamps as the independent reader tests.
        const [, lat, long] = /\/coord\/([^,]+),([^/]+)$/.exec(parsed.pathname) ?? [];
        if (!lat || !long) return new Response(null, { status: 404 });
        return Response.json({ ...korea, location: { lat: Number(lat), long: Number(long) } });
      },
      ...weather,
    },
  });
  return { ...service, calls };
}

export async function rpc(service, method, args = {}, options = {}) {
  const {
    id = 1, current = true, path = mcpPath, token = reference.envelope, caps = {},
    headers = {}, notify = false, session, methodHeader = method,
  } = options;
  const version = current ? currentVersion : legacyVersion;
  const params = current ? {
    ...args,
    _meta: {
      'io.modelcontextprotocol/protocolVersion': version,
      'io.modelcontextprotocol/clientCapabilities': caps,
      'io.modelcontextprotocol/clientInfo': { name: 'fixture-client', version: '1.0.0' },
      ...args._meta,
    },
  } : args;
  const rpcHeaders = {
    authorization: 'Bearer ' + token, accept: 'application/json, text/event-stream',
    'content-type': 'application/json',
    ...(method !== 'initialize' && { 'mcp-protocol-version': version }),
    ...(session && { 'mcp-session-id': session }),
    ...(current && { 'mcp-method': methodHeader }),
    ...(current && args.name && { 'mcp-name': args.name }),
    ...(current && args.uri && { 'mcp-name': args.uri }),
    ...headers,
  };
  for (const name of Object.keys(rpcHeaders)) if (rpcHeaders[name] == null) delete rpcHeaders[name];
  const response = await fetch(service.origin + path, {
    method: 'POST', headers: rpcHeaders,
    body: JSON.stringify({ jsonrpc: '2.0', ...(notify ? {} : { id }), method, params }),
  });
  const raw = await response.text();
  return { status: response.status, headers: response.headers, raw, body: raw ? JSON.parse(raw) : undefined };
}

export async function handshake(service, options = {}) {
  return rpc(service, 'initialize', {
    protocolVersion: legacyVersion,
    clientInfo: { name: 'legacy-client', version: '1.0.0' }, capabilities: options.capabilities ?? {},
  }, { ...options, current: false });
}

export function tool(service, operation, args, options) {
  return rpc(service, 'tools/call', { name: operation, arguments: args }, options);
}
