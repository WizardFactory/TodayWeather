import assert from 'node:assert/strict';
import test from 'node:test';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/server';
import { composeWeather } from '../dist/http/composition.js';
import { createTimeResolver } from '../dist/policy/index.js';
import { clockAt, handshake, startFixture, tool } from '../scripts/fixture.mjs';

const weekend = { kind: 'civil', day: 'weekend' };
const zones = [
  'Asia/Seoul', 'Asia/Tokyo', 'Asia/Singapore', 'Asia/Hong_Kong', 'Asia/Shanghai', 'America/New_York',
  'America/Los_Angeles', 'Europe/London', 'Europe/Paris', 'Europe/Berlin',
];
const permit = { dataUse: true, attribution: true };

test('default time resolution supports the ten local weekend conventions and an explicit override', () => {
  const resolve = createTimeResolver();
  for (const zone of zones) {
    const result = resolve(weekend, { zone }, clockAt);
    assert.equal(result.status, 'ok', zone);
    assert.equal(result.window.localDate, '2027-01-02', zone);
    assert.equal(result.window.endLocalDate, '2027-01-03', zone);
  }
  assert.equal(resolve(weekend, { zone: 'Asia/Kathmandu' }, clockAt).reason, 'weekend_convention');
  const override = createTimeResolver({ weekendConvention: zone => zone === 'Asia/Kathmandu' ? 'saturday-sunday' : undefined });
  assert.equal(override(weekend, { zone: 'Asia/Kathmandu' }, clockAt).status, 'ok');
  assert.equal(override(weekend, { zone: 'Asia/Seoul' }, clockAt).reason, 'weekend_convention');
});

test('composed runtime supports catalog weekends and passes through the override', async t => {
  const builtIn = await startFixture();
  const overridden = await startFixture({ time: { weekendConvention: () => undefined } });
  t.after(() => Promise.all([builtIn.close(), overridden.close()]));
  for (const [name, zone] of [
    ['Disneyland Paris', 'Europe/Paris'], ['Disneyland (California)', 'America/Los_Angeles'],
    ['Hong Kong Disneyland', 'Asia/Hong_Kong'], ['Shanghai Disneyland Park', 'Asia/Shanghai'],
  ]) {
    const args = { language: 'en', place: { name }, time: weekend, view: 'hourly' };
    const reply = await tool(builtIn, 'get_weather', args);
    assert.equal(reply.body.result.structuredContent.places[0].window.zone, zone, name);
    const denied = await tool(overridden, 'get_weather', args);
    assert.equal(denied.body.result.structuredContent.status, 'needs_time', name);
  }
  assert.equal(builtIn.calls.length, 4);
  assert.equal(overridden.calls.length, 0);
});

test('loopback rewrites both SDK success and error JSON without their stale Content-Length', async t => {
  t.mock.method(WebStandardStreamableHTTPServerTransport.prototype, 'handleRequest', async (_request, { parsedBody }) => {
    const success = ' { "jsonrpc": "2.0", "id": 1, "result": {} } ';
    const error = ' { "jsonrpc": "2.0", "id": 1, "error": { "code": -32603, "message": "internal" } } ';
    const body = parsedBody.id === 1 ? success : error;
    return new Response(body, { status: 200, headers: {
      'Content-Type': 'application/json', 'Content-Length': String(Buffer.byteLength(body)),
    } });
  });
  const service = await startFixture();
  t.after(() => service.close());
  const success = await handshake(service);
  const error = await handshake(service, { id: 2 });
  assert.deepEqual(success.body.result, {});
  assert.equal(error.body.error.message, 'Weather request unavailable');
  for (const response of [success, error]) assert.equal(response.headers.get('content-length'), null);
});

function readerCall(country, query = { name: 'get_weather', arguments: { view: 'hourly', metrics: ['temperature'] } }) {
  return {
    requestAt: clockAt,
    site: { id: 'synthetic', zone: 'UTC', window: { from: clockAt, until: '2026-12-31T05:00:00Z' } },
    target: { lat: 0, lon: 0, private: false, country },
    query: { ...query, arguments: { language: 'en', time: { kind: 'interval' }, ...query.arguments } },
  };
}

test('primary Retry-After uses injected wall time, monotonic deadlines and a 1–60 second range', async t => {
  let monotonic = 100;
  t.mock.method(performance, 'now', () => monotonic);
  for (const [header, seconds] of [
    ['15', 15], ['0', 1], ['9'.repeat(400), 60], ['300', 60], ['3.5', 60], ['invalid', 60], [null, 60],
    ['Thu, 31 Dec 2026 04:00:12 GMT', 12], ['Thu Dec 31 04:00:12 2026', 12],
    ['Thu, 31 Dec 2026 04:05:00 GMT', 60],
    ['Thu, 31 Dec 2026 03:59:59 GMT', 1],
  ]) {
    let calls = 0;
    let wallClock = clockAt;
    const read = composeWeather({
      clock: () => wallClock,
      weather: {
        enabled: () => true, approvals: { VC: permit },
        fetch: async () => {
          calls++;
          return calls === 1 ? new Response(null, { status: 429, headers: header ? { 'Retry-After': header } : {} })
            : new Response(null, { status: 404 });
        },
      },
    }).readerFor('fixture', new AbortController().signal, () => true);
    await read(readerCall('US'));
    wallClock = '2027-01-03T00:00:00Z';
    monotonic += seconds * 1000 - 1;
    await read(readerCall('US'));
    assert.equal(calls, 1, String(header));
    monotonic++;
    await read(readerCall('US'));
    assert.equal(calls, 2, String(header));
  }
});

test('upstream backoff isolates trusted country groups and supplemental route buckets', async () => {
  const attempts = [];
  const read = composeWeather({
    clock: () => clockAt,
    weather: {
      enabled: () => true,
      approvals: { KMA: permit, VC: permit, google_air: permit, google_pollen: permit, AEMET: permit },
      fetch: async url => {
        const path = new URL(url).pathname;
        attempts.push(path);
        if (attempts.length === 1 || path.endsWith('air-forecast')) return new Response(null, {
          status: 503, headers: { 'Retry-After': '60' },
        });
        return Response.json({
          source: attempts.length === 2 ? 'KMA' : 'VC', location: { lat: 0, long: 0 }, country: 'ES',
          timezone: { timezoneId: 'UTC' }, airForecastAvailable: true, pollenForecastAvailable: true,
        });
      },
    },
  }).readerFor('fixture', new AbortController().signal, () => true);

  await read(readerCall('US'));
  assert.deepEqual(attempts, ['/weather/v000903/coord/0,0']);
  await read(readerCall('FR'));
  assert.equal(attempts.length, 1, 'foreign country shares the other bucket');
  await read(readerCall('KR'));
  assert.equal(attempts.length, 2);
  const air = readerCall(undefined, { name: 'get_air_quality', arguments: { pollutant: 'pm25' } });
  await read(air);
  await read(air);
  assert.equal(attempts.filter(path => path.endsWith('air-forecast')).length, 1);
  await read(readerCall(undefined, { name: 'get_weather', arguments: { view: 'life', metrics: ['pollen', 'warning'] } }));
  assert.equal(attempts.filter(path => path.endsWith('pollen-forecast')).length, 1);
  assert.equal(attempts.filter(path => path.endsWith('warnings')).length, 1);
  assert.equal(attempts.filter(path => path.endsWith('/0,0')).length, 5);
});

test('coordinate preview approval is separate from public catalog resolution and private sharing', async t => {
  const point = { lat: 48.867, lon: 2.783 };
  const catalog = [
    { id: 'fixture-park', ...point, zone: 'Europe/Paris', country: 'FR', locality: 'Fixture town',
      label: 'Fixture Park', source: 'Fixture catalog', resolution: 'exact' },
  ];
  const seen = [];
  const make = approvedPublicPoint => startFixture({
    locations: { catalog, verifySharing: ctx => ctx.evidence ? [ctx.evidence] : [] },
    approvedPublicPoint,
    mcp: {
      verifyBearer: (_token, { audience, requestId }) => ({
        audience, callerId: 'fixture', selectionScope: 'fixture-flow', scopes: ['weather:read'],
        issuedAt: clockAt, expiresAt: '2026-12-31T04:04:00Z',
        evidence: { requestId, callerId: 'fixture', purpose: 'weather', ...point,
          zone: 'Asia/Seoul', country: 'KR', label: 'private-canary', issuedAt: clockAt, expiresAt: '2026-12-31T04:04:00Z' },
      }),
    },
  });
  const denied = await make();
  const approved = await make((candidate, context) => {
    seen.push(candidate);
    return context.callerId === 'fixture' && candidate.lat === point.lat && candidate.lon === point.lon;
  });
  t.after(() => Promise.all([denied.close(), approved.close()]));
  const resolve = (service, place) => tool(service, 'resolve_location', { language: 'en', place });
  const named = { name: 'Fixture Park' };
  assert.equal((await resolve(denied, named)).body.result.structuredContent.detailUrl, undefined);
  const result = (await resolve(approved, named)).body.result.structuredContent;
  assert.equal(result.detailUrl, 'https://link.todayweather.ai/loc?lat=48.867&lon=2.783');
  assert.equal(result.approvedPublicPointUrl, undefined);
  const privateResult = await resolve(approved, { ...point, origin: 'explicit_share' });
  assert.equal(privateResult.body.result.structuredContent.status, 'ok');
  assert.equal(privateResult.body.result.structuredContent.places[0].label, 'Shared location');
  assert.equal(privateResult.body.result.structuredContent.detailUrl, undefined);
  assert.ok(!privateResult.raw.includes('private-canary'));
  assert.deepEqual(seen, [point]);
  assert.equal(approved.calls.length, 0);
});

test('only the exact normalized JSON media type is rewritten and loses its old Content-Length', async t => {
  const types = [' Application/JSON ; CHARSET=UTF-8 ', 'application/json; charset=utf-8',
    'application/json-seq', 'application/jsonp', 'application/problem+json'];
  const jsonRpcError = ' { "jsonrpc": "2.0", "id": 1, "error": { "code": -32603, "message": "internal" } } ';
  const bodyLength = String(Buffer.byteLength(jsonRpcError));
  t.mock.method(WebStandardStreamableHTTPServerTransport.prototype, 'handleRequest', async (_request, { parsedBody }) =>
    new Response(jsonRpcError, { headers: {
      'Content-Type': types[parsedBody.id - 1], 'Content-Length': bodyLength,
    } }));
  const service = await startFixture();
  t.after(() => service.close());
  for (const [index, mediaType] of types.entries()) {
    await t.test(mediaType.trim(), async () => {
      const reply = await handshake(service, { id: index + 1 });
      assert.equal(reply.headers.get('content-type'), mediaType.trim());
      assert.equal(reply.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(reply.headers.get('cache-control'), 'no-store');
      if (index < 2) {
        assert.equal(reply.body.error.message, 'Weather request unavailable');
        assert.equal(reply.headers.get('content-length'), null);
      } else {
        assert.equal(reply.raw, jsonRpcError);
        assert.equal(reply.headers.get('content-length'), bodyLength);
      }
    });
  }
});
