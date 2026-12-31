import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const fixture = JSON.parse(await readFile(new URL('../fixtures/locations.json', import.meta.url)));
const { clock, native } = fixture;
const modules = await import('../dist/locations/index.js').catch(error => {
  if (error.code !== 'ERR_MODULE_NOT_FOUND' || !error.url?.endsWith('/dist/locations/index.js')) throw error;
  return {};
});
const { createLocationAdapter, createNativePlacesHandler } = modules;
const origin = 'https://places.example.test';
const token = 'test-token';
const url = origin + '/v1/places/resolve';
const grant = {
  callerId: 'native_test', selectionScope: 'lookup_test', audience: origin,
  issuedAt: '2026-04-15T03:59:30Z', expiresAt: '2026-04-15T04:02:00Z',
};
const jsonRequest = (body, options = {}) => new Request(options.url ?? url, {
  method: options.method ?? 'POST',
  headers: {
    'Content-Type': 'application/json',
    ...(options.token === null ? {} : { Authorization: 'Bearer ' + (options.token ?? token) }),
    ...options.headers,
  },
  ...((options.method ?? 'POST') === 'POST' ? { body: JSON.stringify(body) } : {}),
});

function setup(overrides = {}) {
  assert.equal(typeof createNativePlacesHandler, 'function', 'native HTTPS handler must be available');
  let reads = 0;
  const adapter = createLocationAdapter({
    clock: () => clock, provider: {
      enabled: () => true, approval: {
        source: 'Host test', attribution: 'Test fixture', termsUrl: 'https://provider.example.test/terms',
        channels: ['native'], languages: ['en'], expiresAt: '2026-04-15T05:00:00Z', requestsPerMinute: 10,
      },
      search: () => { reads++; return { status: 'ok', places: [] }; },
    },
  });
  const handler = createNativePlacesHandler({
    origin, adapter, clock: () => clock, enabled: () => true,
    verifyBearer: bearer => bearer === token ? grant : undefined, ...overrides,
  });
  return { handler, adapter, providerReads: () => reads };
}

test('native requires a separately enabled HTTPS endpoint and a verified short-lived bearer', async () => {
  const pairs = [
    [{ enabled: undefined }, jsonRequest(native.query), 503],
    [{ verifyBearer: undefined }, jsonRequest(native.query), 503],
    [{}, jsonRequest(native.query, { token: null }), 401],
    [{}, jsonRequest(native.query, { token: 'invalid-token' }), 401],
    [{ verifyBearer: () => ({ ...grant, audience: 'https://foreign.example' }) }, jsonRequest(native.query), 401],
    [{ verifyBearer: () => ({ ...grant, expiresAt: clock }) }, jsonRequest(native.query), 401],
    [{ verifyBearer: () => ({ ...grant, expiresAt: '2026-04-15T05:00:00Z' }) }, jsonRequest(native.query), 401],
    [{ verifyBearer: () => { throw Error('test-token'); } }, jsonRequest(native.query), 401],
    [{}, jsonRequest(native.query, { url: url.replace('https:', 'http:') }), 404],
    [{}, jsonRequest(native.query, { url: url + '?query=Seoul' }), 404],
    [{}, jsonRequest(native.query, { headers: { Origin: 'https://foreign.example' } }), 404],
    [{}, jsonRequest(native.query, { method: 'GET' }), 405],
  ];
  for (const [overrides, request, status] of pairs) {
    const { handler, providerReads } = setup(overrides);
    const response = await handler(request);
    assert.equal(response.status, status);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(response.headers.get('location'), null);
    assert.doesNotMatch(await response.text(), /test-token|foreign\.example|Gwangju/);
    assert.equal(providerReads(), 0);
  }
});

test('native exposes indexed choices and only a selected catalog point via its authenticated envelope', async () => {
  const { handler } = setup({ verifyBearer: bearer => bearer === token ? grant : { ...grant, selectionScope: 'foreign_flow' } });
  const choices = await (await handler(jsonRequest(native.query))).json();
  assert.equal(choices.result.status, 'needs_location');
  assert.equal(choices.catalogPoint, undefined);
  assert.equal(choices.result.choices.length, 2);
  const projected = choices.result.choices.map(({ ref, expiresAt, inputIndex, ...choice }) => {
    assert.equal(inputIndex, 0);
    assert.match(ref, /^[A-Za-z0-9_-]{8,128}$/);
    assert.ok(expiresAt > clock);
    return choice;
  });
  assert.deepEqual(projected, native.choices);
  const ref = choices.result.choices[1].ref;
  const refused = await (await handler(jsonRequest({ language: 'en', ref }, { token: 'other-authorized-test-token' }))).json();
  assert.equal(refused.result.gaps[0].reason, 'expired_ref');
  assert.equal(refused.catalogPoint, undefined);
  const match = await (await handler(jsonRequest({ language: 'en', ref }))).json();
  assert.equal(match.result.places[0].label, 'Gwangju-si');
  assert.deepEqual(match.catalogPoint, native.catalogPoint);
  assert.doesNotMatch(JSON.stringify(match.result), /"lat"|"lon"|target|37\.43|127\.26/);
  const hinted = await (await handler(jsonRequest(native.hinted))).json();
  assert.equal(hinted.result.places[0].label, '광주시');
  assert.deepEqual(hinted.catalogPoint, native.catalogPoint);
});

test('native rejects non-public inputs, extra keys, malformed JSON and oversized stream before provider I/O', async () => {
  const { handler, providerReads } = setup({ maxBodyBytes: 200 });
  for (const body of [
    { language: 'en', lat: 0, lon: 0, origin: 'public_point' },
    { language: 'en', query: 'Missing', token },
    { language: 'en', query: 'Missing', ref: 'lookup_123' },
    { language: 'en', query: '0,0' },
    { language: 'en', query: 'https://example.test/?lat=0&lon=0' },
    { language: 'en', query: 'Missing', locality: '0,0' },
    { language: 'en-US', query: 'Missing' },
  ]) {
    assert.equal((await handler(jsonRequest(body))).status, 400);
  }
  assert.equal((await handler(jsonRequest({ language: 'en', query: 'x' }, { headers: { 'Content-Type': 'text/plain' } }))).status, 415);
  const request = body => new Request(url, {
    method: 'POST', body, duplex: 'half', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
  });
  assert.equal((await handler(request('{'))).status, 400);
  const stream = new ReadableStream({ start(controller) {
    controller.enqueue(new Uint8Array(180));
    controller.enqueue(new Uint8Array(22));
    controller.close();
  } });
  assert.equal((await handler(request(stream))).status, 413);
  assert.equal(providerReads(), 0);
});

test('native rate limit is per authenticated caller and rollback invalidates native selections', async () => {
  let enabled = true;
  const { handler, providerReads } = setup({
    enabled: () => enabled, requestsPerMinute: 2, verifyBearer: bearer => ({
      ...grant, callerId: bearer === token ? grant.callerId : 'other_native_test',
    }),
  });
  const choices = await (await handler(jsonRequest(native.query))).json();
  const ref = choices.result.choices[1].ref;
  assert.equal((await handler(jsonRequest({ language: 'en', query: 'Unknown landmark' }))).status, 200);
  const limited = await handler(jsonRequest({ language: 'en', query: 'Other landmark' }));
  assert.equal(limited.status, 429);
  assert.ok(limited.headers.get('retry-after'));
  assert.equal(providerReads(), 1);
  assert.equal((await handler(jsonRequest(native.query, { token: 'other-token' }))).status, 200);
  enabled = false;
  assert.equal((await handler(jsonRequest(native.query))).status, 503);
  enabled = true;
  const stale = await (await handler(jsonRequest({ language: 'en', ref }))).json();
  assert.equal(stale.result.gaps[0].reason, 'expired_ref');
  assert.equal(stale.catalogPoint, undefined);
  assert.equal(providerReads(), 1);
});

test('provider matches expose attribution and omit catalog point metadata', async () => {
  const adapter = createLocationAdapter({
    clock: () => clock,
    catalog: [],
    provider: {
      enabled: () => true,
      approval: {
        source: 'Synthetic public landmark record', attribution: 'Fixture provider', termsUrl: 'https://provider.example.test/terms',
        channels: ['native'], languages: ['en'], expiresAt: '2026-04-15T05:00:00Z', requestsPerMinute: 10,
      },
      search: () => ({ status: 'ok', places: fixture.publicCatalog.slice(0, 2) }),
    },
  });
  const { handler } = setup({ adapter });
  const response = await handler(jsonRequest({ language: 'en', query: 'Disneyland', country: 'JP', locality: 'Tokyo' }));
  assert.equal(response.status, 200);
  const envelope = await response.json();
  assert.equal(envelope.result.places[0].label, 'Tokyo Disneyland');
  assert.deepEqual(envelope.result.places[0].limitations, ['Fixture provider']);
  assert.equal(envelope.catalogPoint, undefined);
  assert.doesNotMatch(JSON.stringify(envelope), /"lat"|"lon"|target|139\.8804/);
});

test('native rollback cuts an in-flight lookup and preserves the separate assistant scope', async () => {
  const assistantScope = { callerId: 'assistant_test', selectionScope: 'test_flow', channel: 'assistant' };
  let unblock;
  let entered;
  const pending = new Promise(resolve => { unblock = resolve; });
  const started = new Promise(resolve => { entered = resolve; });
  const adapter = createLocationAdapter({
    clock: () => clock,
    provider: {
      enabled: () => true,
      approval: {
        source: 'Synthetic public landmark record', attribution: 'Fixture provider', termsUrl: 'https://provider.example.test/terms',
        channels: ['native'], languages: ['en'], expiresAt: '2026-04-15T05:00:00Z', requestsPerMinute: 10,
      },
      search: () => { entered(); return pending; },
    },
  });
  const { handler } = setup({ adapter });
  const assistant = await adapter.resolve({ name: 'Suwon' }, 'en', assistantScope);
  const choices = await (await handler(jsonRequest(native.query))).json();
  const ref = choices.result.choices[0].ref;
  const request = handler(jsonRequest({ language: 'en', query: 'Future landmark', country: 'JP' }));
  await started;
  handler.invalidateSelections();
  unblock({ status: 'ok', places: [{
    ...fixture.publicCatalog[0], id: 'future-landmark', label: 'Future landmark',
  }] });
  assert.equal((await request).status, 503);
  const after = await (await handler(jsonRequest({ language: 'en', ref }))).json();
  assert.equal(after.result.gaps[0].reason, 'expired_ref');
  assert.equal((await adapter.resolve({ ref: assistant.site.ref }, 'en', assistantScope)).status, 'ok');
});

test('built-in Disneyland matches take precedence over provider lookup and keep park coordinates inside the native envelope', async () => {
  const { handler, providerReads } = setup();
  const choicesResponse = await handler(jsonRequest({ language: 'en', query: 'Disneyland' }));
  assert.equal(choicesResponse.status, 200);
  const choices = await choicesResponse.json();
  assert.equal(choices.result.status, 'needs_location');
  assert.equal(choices.result.choices.length, 5);
  assert.equal(choices.catalogPoint, undefined);
  const tokyo = choices.result.choices.find(choice => choice.locality === 'Urayasu, Chiba');
  const matchResponse = await handler(jsonRequest({ language: 'ja', ref: tokyo.ref }));
  assert.equal(matchResponse.status, 200);
  const match = await matchResponse.json();
  assert.equal(match.result.places[0].label, '東京ディズニーランド');
  assert.deepEqual(match.catalogPoint, {
    id: 'tokyo-disneyland', lat: 35.632777777778, lon: 139.88055555556, country: 'JP',
  });
  assert.doesNotMatch(JSON.stringify(match.result), /"lat"|"lon"|target|139\.88055555556/);
  assert.equal(providerReads(), 0);
});
