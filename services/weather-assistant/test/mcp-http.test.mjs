import assert from 'node:assert/strict';
import test from 'node:test';
import { request } from 'node:http';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { presentationCatalogs } from '../dist/index.js';
import { cardUri, currentVersion, googlePath, legacyVersion, mcpPath, nativePath } from '../dist/standalone.js';
import { clockAt, handshake, rainWindow, reference, rpc, seoul, startFixture, tool, uiCapabilities } from '../scripts/fixture.mjs';


test('standalone MCP HTTP entry accepts an authenticated current discovery without initialization', async () => {
  const runtime = await import('../dist/standalone.js').catch(error => {
    if (error.code !== 'ERR_MODULE_NOT_FOUND' || !error.url?.endsWith('/dist/standalone.js')) throw error;
    assert.fail('Standalone MCP HTTP entry is missing');
  });
  const at = '2026-12-31T04:00:00Z';
  const service = await runtime.listenWeatherAssistant({
    clock: () => at,
    mcp: {
      enabled: () => true,
      verifyBearer: (bearer, { audience }) => bearer === 'synthetic-test' ? {
        callerId: 'test', selectionScope: 'test-flow', audience, scopes: ['weather:read'],
        issuedAt: at, expiresAt: '2026-12-31T04:04:00Z',
      } : undefined,
    },
  });
  try {
    const reply = await fetch(service.origin + '/mcp/v1', {
      method: 'POST',
      headers: {
        authorization: 'Bearer synthetic-test', 'content-type': 'application/json',
        accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2026-07-28',
        'mcp-method': 'server/discover',
      },
      body: JSON.stringify({
        jsonrpc: '2.0', id: 1, method: 'server/discover', params: { _meta: {
          'io.modelcontextprotocol/protocolVersion': '2026-07-28',
          'io.modelcontextprotocol/clientCapabilities': {},
        } },
      }),
    });
    assert.equal(reply.status, 200);
    const { result } = await reply.json();
    assert.ok(result.supportedVersions.includes('2026-07-28'));
    assert.equal(result.resultType, 'complete');
  } finally {
    await service.close();
  }
});


const now = { kind: 'now' };
const operations = [
  ['resolve_location', { place: seoul }],
  ['get_weather', { place: seoul, time: now, view: 'briefing', metrics: ['temperature', 'sky'] }],
  ['get_precipitation', { place: seoul, time: rainWindow }],
  ['get_air_quality', { place: seoul, time: now, pollutant: 'pm25', units: { air: 'airkorea' } }],
  ['get_activity_advice', { place: seoul, time: rainWindow, activity: 'umbrella' }],
  ['compare_locations', { places: [seoul, { name: 'Busan' }], time: rainWindow, criterion: 'temperature', direction: 'higher' }],
];
const argsFor = (name, language = 'en') => ({ language, ...operations.find(item => item[0] === name)?.[1] });

function answer(reply, google = false) {
  assert.equal(reply.status, 200, reply.raw);
  assert.ok(reply.body.result, reply.raw);
  const { content, structuredContent } = reply.body.result;
  if (google) {
    assert.equal(structuredContent, undefined);
    return JSON.parse(content[0].text);
  }
  assert.equal(content[0].text, structuredContent.summary +
    (structuredContent.detailUrl ? '\n' + structuredContent.detailUrl : ''));
  return structuredContent;
}

for (const profile of ['current', 'legacy', 'google']) {
  test(profile + ' transcript discovers and calls the six read-only operations', async t => {
    const service = await startFixture();
    t.after(() => service.close());
    const google = profile === 'google';
    const current = profile === 'current';
    const path = google ? googlePath : mcpPath;
    const options = { current, path };
    let serverInfo;
    let instructions;
    if (!current) {
      const opened = await handshake(service, { path });
      assert.equal(opened.status, 200, opened.raw);
      assert.equal(opened.body.result.protocolVersion, legacyVersion);
      ({ serverInfo, instructions } = opened.body.result);
      options.session = opened.headers.get('mcp-session-id');
      assert.equal(Boolean(options.session), !google);
      assert.equal((await rpc(service, 'notifications/initialized', {}, { ...options, notify: true })).status, 202);
    }
    const listing = await rpc(service, 'tools/list', {}, options);
    assert.equal(listing.status, 200, listing.raw);
    const { tools } = listing.body.result;
    assert.deepEqual(tools.map(item => item.name), operations.map(item => item[0]));
    for (const item of tools) {
      assert.equal(item.annotations.readOnlyHint, true);
      assert.equal(item.annotations.destructiveHint, false);
      assert.equal(item.annotations.idempotentHint, true);
      assert.equal(item.inputSchema.additionalProperties, false);
      assert.equal(Boolean(item.outputSchema), !google);
      assert.equal(item._meta?.ui, undefined);
    }
    if (google) {
      const changed = await rpc(service, 'tools/list', { _meta: { current_user_location_fine: { latitude_degrees: 0 } } }, options);
      assert.deepEqual(changed.body.result.tools, tools);
      const snapshot = { ...serverInfo, protocolVersion: legacyVersion, instructions, tools };
      const digest = createHash('sha256').update(JSON.stringify(snapshot)).digest('hex');
      assert.equal(digest, readFileSync(new URL('../fixtures/google-tool-schema.sha256', import.meta.url), 'utf8').trim());
    }
    for (const [name, args] of operations) {
      const output = answer(await tool(service, name, { language: 'en', ...args }, options), google);
      assert.ok(['ok', 'partial'].includes(output.status), name + ': ' + JSON.stringify(output));
      assert.ok(output.summary.length > 0);
      if (name === 'get_precipitation') assert.equal(output.precipitation.onsetAt, '2026-12-31T06:00:00Z');
      if (name === 'get_activity_advice') assert.equal(output.decision.action, 'bring_umbrella');
    }
    assert.ok(service.calls.length >= 5);
    assert.ok(service.calls.every(call => call.method === 'GET'));
  });
}

test('discovery examples cover every operation and locale on both profiles', async t => {
  const service = await startFixture();
  t.after(() => service.close());
  const google = { current: false, path: googlePath };
  assert.equal((await handshake(service, google)).status, 200);
  assert.equal((await rpc(service, 'notifications/initialized', {}, { ...google, notify: true })).status, 202);

  const discovery = await rpc(service, 'tools/list');
  const googleDiscovery = await rpc(service, 'tools/list', {}, google);
  assert.equal(discovery.status, 200, discovery.raw);
  assert.equal(googleDiscovery.status, 200, googleDiscovery.raw);
  const descriptions = reply => reply.body.result.tools.map(({ name, description }) => ({ name, description }));
  const listed = descriptions(discovery);
  assert.deepEqual(descriptions(googleDiscovery), listed);
  assert.deepEqual(descriptions(await rpc(service, 'tools/list', {}, { caps: uiCapabilities })), listed);
  assert.deepEqual(listed.map(({ name }) => name), operations.map(([name]) => name));

  const locales = ['en', 'es', 'ja', 'de', 'pt', 'fr', 'ko'];
  const englishTopics = {
    resolve_location: /Disneyland/,
    get_weather: /weather/,
    get_precipitation: /rain/,
    get_air_quality: /PM2\.5/,
    get_activity_advice: /umbrella/,
    compare_locations: /warmer.*Seoul.*Busan/i,
  };
  const tomorrow = [/\btomorrow\b/i, /\bmañana\b/i, /明日/, /\bmorgen\b/i, /amanhã/i, /\bdemain\b/i, /내일/];
  for (const { name, description } of listed) {
    assert.ok(Buffer.byteLength(description) <= 512, name + ' description length');
    const [purpose, ...examples] = description.split('\n');
    assert.ok(purpose.endsWith('Examples:'), name + ' example heading');
    if (name === 'get_weather') assert.match(purpose, /hourly.*timestamped samples.*gaps/i);
    const entries = examples.map(line => /^([a-z]{2}): (.+)$/.exec(line));
    assert.ok(entries.every(Boolean), name + ' nonempty labeled examples');
    assert.deepEqual(entries.map(([, locale]) => locale), locales, name);
    assert.equal(new Set(entries.map(([, , example]) => example)).size, locales.length, name);
    if (name === 'get_activity_advice' || name === 'compare_locations') {
      entries.forEach(([, locale, example], index) => assert.match(example, tomorrow[index], name + ' ' + locale));
    }
    assert.match(entries[0][2], englishTopics[name], name);
    assert.match(entries[2][2], /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u, name);
    assert.match(entries[6][2], /\p{Script=Hangul}/u, name);
  }
  assert.equal(service.calls.length, 0);
});

test('official SDK client discovers and calls the modern service', async t => {
  const service = await startFixture();
  t.after(() => service.close());
  const client = new Client({ name: 'sdk-oracle', version: '1.0.0' }, { supportedProtocolVersions: [currentVersion], versionNegotiation: { mode: 'auto' } });
  const transport = new StreamableHTTPClientTransport(new URL(service.origin + mcpPath), {
    requestInit: { headers: { Authorization: 'Bearer ' + reference.envelope } },
  });
  t.after(() => client.close());
  await client.connect(transport);
  assert.equal((await client.listTools()).tools.length, 6);
  const result = await client.callTool({ name: 'resolve_location', arguments: argsFor('resolve_location', 'ko') });
  assert.equal(result.structuredContent.places[0].label, '서울');
});

test('validates current envelope, version, mirrored headers, requests and content framing before I/O', async t => {
  const service = await startFixture();
  t.after(() => service.close());
  for (const [config, expect] of [
    [{ headers: { 'mcp-protocol-version': null } }, -32020],
    [{ headers: { 'mcp-method': null } }, -32020],
    [{ headers: { 'mcp-name': null } }, -32020],
    [{ headers: { 'mcp-name': 'private-test-header' } }, -32020],
    [{ headers: { 'mcp-protocol-version': legacyVersion } }, -32020],
    [{ methodHeader: 'ping' }, -32020],
  ]) {
    const denied = await tool(service, 'get_weather', argsFor('get_weather'), config);
    assert.equal(denied.status, 400, denied.raw);
    assert.equal(denied.body.error.code, expect, denied.raw);
    assert.doesNotMatch(denied.raw, /private-test-header/);
  }
  const metadata = (version, caps) => ({
    'io.modelcontextprotocol/protocolVersion': version,
    'io.modelcontextprotocol/clientCapabilities': caps,
  });
  const wrong = await rpc(service, 'tools/list', { _meta: metadata('2099-01-01', {}) },
    { headers: { 'mcp-protocol-version': '2099-01-01' } });
  assert.equal(wrong.status, 400, wrong.raw);
  assert.equal(wrong.body.error.code, -32022, wrong.raw);
  assert.ok(wrong.body.error.data.supported.includes(currentVersion));
  for (const caps of [null, ['tools'], undefined, { extensions: { 'io.modelcontextprotocol/ui': true } }]) {
    const bad = await rpc(service, 'tools/list', { _meta: metadata(currentVersion, caps) });
    assert.equal(bad.status, 400, bad.raw);
    assert.equal(bad.body.error.code, -32602, bad.raw);
  }
  const google = await rpc(service, 'server/discover', {}, { path: googlePath });
  assert.equal(google.status, 400);
  const unknown = await rpc(service, 'schedule_alarm', {});
  assert.equal(unknown.status, 404, unknown.raw);
  assert.equal(unknown.body.error.code, -32601);
  for (const [body, expected] of [['{', -32700], ['[]', -32600], ['null', -32600]]) {
    const invalid = await fetch(service.origin + mcpPath, { method: 'POST', body, headers: {
      authorization: 'Bearer ' + reference.envelope, 'content-type': 'application/json',
    } });
    assert.equal(invalid.status, 400);
    assert.equal((await invalid.json()).error.code, expected);
  }
  assert.equal(service.calls.length, 0);
});

test('legacy lifecycle binds the session to the verified caller and closes it', async t => {
  const service = await startFixture();
  t.after(() => service.close());
  const init = await handshake(service, { capabilities: uiCapabilities });
  assert.equal(init.status, 200, init.raw);
  const session = init.headers.get('mcp-session-id');
  assert.ok(session);
  const options = { current: false, session };
  assert.equal((await rpc(service, 'tools/list', {}, options)).status, 400);
  assert.equal((await rpc(service, 'tools/list', {}, { ...options, token: 'other-fixture' })).status, 404);
  assert.equal((await rpc(service, 'notifications/initialized', {}, { ...options, notify: true })).status, 202);
  const tools = await rpc(service, 'tools/list', {}, options);
  assert.equal(tools.body.result.tools[0]._meta.ui.resourceUri, cardUri);
  assert.equal((await rpc(service, 'resources/read', { uri: cardUri }, options)).status, 200);
  const deleted = await fetch(service.origin + mcpPath, { method: 'DELETE', headers: {
    authorization: 'Bearer ' + reference.envelope,
    'mcp-protocol-version': legacyVersion, 'mcp-session-id': session,
  } });
  assert.equal(deleted.status, 200);
  assert.equal((await rpc(service, 'tools/list', {}, options)).status, 404);
  assert.equal(service.calls.length, 0);
});

test('cards share the verified result and consume no additional weather reads', async t => {
  const service = await startFixture();
  t.after(() => service.close());
  const caps = uiCapabilities;
  const discovery = await rpc(service, 'server/discover', {}, { caps });
  assert.ok(discovery.body.result.capabilities.extensions['io.modelcontextprotocol/ui']);
  const listing = await rpc(service, 'tools/list', {}, { caps });
  assert.ok(listing.body.result.tools.every(item => item._meta.ui.resourceUri === cardUri));
  const output = answer(await tool(service, 'get_weather', argsFor('get_weather', 'ko'), { caps }));
  assert.match(output.summary, /서울.*맑음/);
  assert.equal(output.places[0].window.until, '2026-12-31T04:00:00.001Z');
  assert.doesNotMatch(output.summary, /\.001|clear/);
  assert.equal(service.calls.length, 1);
  const resource = await rpc(service, 'resources/read', { uri: cardUri }, { caps });
  assert.equal(resource.status, 200, resource.raw);
  const html = resource.body.result.contents[0].text;
  assert.match(html, /ui\/notifications\/tool-result/);
  assert.match(html, /textContent/);
  assert.doesNotMatch(html, /\bfetch\s*\(|innerHTML|document\.cookie|<script src=/);
  assert.equal((await rpc(service, 'resources/read', { uri: cardUri })).body.error.code, -32021);
  const noUI = await rpc(service, 'tools/list');
  assert.ok(noUI.body.result.tools.every(item => !item._meta?.ui));
  const badUri = await rpc(service, 'resources/read', { uri: 'https://private-cloud.test/raw' }, { caps });
  assert.ok(badUri.body.error);
  assert.doesNotMatch(badUri.raw, /private-cloud/);
  assert.equal(service.calls.length, 1);
});

test('unknown places, invalid schema, raw unverified coordinates, writes and redirect input stop before upstream work', async t => {
  const service = await startFixture();
  t.after(() => service.close());
  const weather = argsFor('get_weather');
  for (const args of [
    { ...weather, url: 'https://private-cloud.test/raw' },
    { ...weather, place: { lat: 100, lon: 0, origin: 'public_point' } },
    { ...weather, time: { kind: 'interval', from: rainWindow.until, until: rainWindow.from } },
  ]) {
    const rejected = await tool(service, 'get_weather', args);
    assert.equal(rejected.body.error.code, -32602, rejected.raw);
    assert.doesNotMatch(rejected.raw, /private-cloud/);
  }
  const target = { lat: 0, lon: 0, origin: 'public_point' };
  const blocked = answer(await tool(service, 'get_weather', { ...weather, place: target }, { caps: uiCapabilities }));
  assert.equal(blocked.status, 'permission_required');
  assert.equal(blocked.detailUrl, undefined);
  assert.doesNotMatch(JSON.stringify(blocked), /"lat"|"lon"|public_point/);
  const disallowed = await tool(service, 'get_weather', { ...weather, place: { name: 'https://private-cloud.test/raw' } });
  assert.equal(disallowed.body.error.code, -32602);
  assert.doesNotMatch(disallowed.raw, /private-cloud/);
  assert.equal(answer(await tool(service, 'get_weather', { ...weather, place: { name: 'Home' } })).status, 'needs_location');
  assert.equal(answer(await tool(service, 'get_weather', { ...weather, place: { name: 'Gwangju' } })).choices.length, 2);
  assert.equal((await tool(service, 'set_alarm', { when: 'tomorrow' })).body.error.code, -32602);
  assert.equal(service.calls.length, 0);
});

test('seven languages render choices, approved facts, reason codes and safe navigation', async t => {
  const service = await startFixture({ fixturePolicy: false });
  t.after(() => service.close());
  for (const [language, phrases] of Object.entries(presentationCatalogs)) {
    const choose = answer(await tool(service, 'resolve_location', { language, place: { name: 'Disneyland' } }));
    assert.equal(choose.choices.length, 5);
    const ordinals = [...choose.summary.matchAll(new RegExp(phrases.labels.choices + ' · (\\d)', 'g'))].map(match => match[1]);
    assert.deepEqual(ordinals, ['1', '2', '3', '4', '5']);
    const tokyo = answer(await tool(service, 'resolve_location', { language, place: { name: 'Disneyland', locality: 'Tokyo' } }));
    assert.equal(tokyo.places.length, 1);
    assert.match(tokyo.places[0].zone, /Asia\/Tokyo/);
    const facts = answer(await tool(service, 'get_weather', argsFor('get_weather', language)));
    assert.ok(facts.summary.includes(phrases.metrics.temperature));
    assert.ok(facts.summary.includes('Korea Meteorological Administration'));
    assert.match(facts.detailUrl, /^https:\/\/link\.todayweather\.ai\/place\/seoul$/);
    const advice = answer(await tool(service, 'get_activity_advice', argsFor('get_activity_advice', language)));
    assert.equal(advice.decision.action, 'abstain');
    assert.ok(advice.summary.includes(phrases.reasons.approval_missing));
  }
});

function nativeRequest(service, args, token = reference.native) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify(args);
    const req = request(service.origin + nativePath, {
      method: 'POST',
      headers: {
        Host: new URL(reference.nativeOrigin).host, 'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body), Authorization: 'Bearer ' + token,
      },
    }, res => {
      res.setEncoding('utf8');
      let raw = '';
      res.on('data', chunk => { raw += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, raw, body: raw && JSON.parse(raw) }));
      res.on('error', reject);
    });
    req.on('error', reject);
    req.end(body);
  });
}

test('mounts authenticated native public-name lookup independently of MCP and keeps scopes distinct', async t => {
  let active = false;
  const service = await startFixture({ mcp: { enabled: () => active } });
  t.after(() => service.close());
  assert.equal((await rpc(service, 'tools/list')).status, 503);
  const native = await nativeRequest(service, { language: 'ko', query: '서울' });
  assert.equal(native.status, 200, native.raw);
  assert.equal(native.headers['cache-control'], 'no-store');
  assert.equal(native.body.result.places[0].label, '서울');
  assert.equal(native.body.catalogPoint.country, 'KR');
  assert.equal((await nativeRequest(service, { language: 'ko', query: '서울', lat: 0 })).status, 400);
  assert.equal((await nativeRequest(service, { language: 'ko', query: '서울' }, reference.envelope)).status, 401);
  active = true;
  const foreignRef = answer(await tool(service, 'resolve_location', {
    language: 'en', place: { ref: native.body.result.places[0].ref },
  }));
  assert.equal(foreignRef.gaps[0].reason, 'expired_ref');
  assert.equal(service.calls.length, 0);
});

test('default startup and unauthorized or cross-origin traffic make no provider requests', async t => {
  const { listenWeatherAssistant } = await import('../dist/standalone.js');
  const disabled = await listenWeatherAssistant();
  t.after(() => disabled.close());
  assert.equal((await rpc(disabled, 'tools/list')).status, 503);
  assert.equal((await fetch(disabled.origin + nativePath, { method: 'POST' })).status, 503);
  const service = await startFixture();
  t.after(() => service.close());
  assert.equal((await tool(service, 'get_weather', argsFor('get_weather'), {
    headers: { origin: 'https://not-authorized.invalid' },
  })).status, 403);
  assert.equal((await tool(service, 'get_weather', argsFor('get_weather'), { token: 'invalid' })).status, 401);
  assert.equal((await tool(service, 'get_weather', argsFor('get_weather'), { path: mcpPath + '?query=raw' })).status, 404);
  assert.equal((await fetch(service.origin + mcpPath, { headers: {
    authorization: 'Bearer ' + reference.envelope,
  } })).status, 405);
  assert.equal(service.calls.length, 0);
  const noSources = await startFixture({ approveSources: false });
  t.after(() => noSources.close());
  const output = answer(await tool(noSources, 'get_weather', argsFor('get_weather')));
  assert.equal(output.status, 'unavailable');
  assert.equal(output.gaps[0].reason, 'approval_missing');
  assert.equal(noSources.calls.length, 0);
});

test('rate, body, fan-out and upstream limits have bounded admissions', async t => {
  const service = await startFixture({ limits: { requestsPerMinute: 2, maxBodyBytes: 800 } });
  t.after(() => service.close());
  const weather = argsFor('get_weather');
  assert.equal((await tool(service, 'get_weather', { ...weather, place: { name: 'a'.repeat(801) } })).status, 413);
  const compare = argsFor('compare_locations');
  const names = ['Seoul', 'Busan', 'Daegu', 'Ulsan', 'Incheon', 'Daejeon'];
  const over = await tool(service, 'compare_locations', { ...compare, places: names.map(name => ({ name })) });
  assert.equal(over.body.error.code, -32602);
  assert.equal((await tool(service, 'get_weather', weather)).status, 429);
  const googleOver = await rpc(service, 'tools/list', {}, { current: false, path: googlePath });
  assert.equal(googleOver.status, 429);
  assert.equal(googleOver.body.error.code, -32300);
  assert.equal(googleOver.headers.get('Retry-After'), '60');
  assert.equal(service.calls.length, 0);

  const bounded = await startFixture({ upstreamPerCallerPerMinute: 1 });
  t.after(() => bounded.close());
  await tool(bounded, 'get_weather', weather);
  const result = answer(await tool(bounded, 'get_weather', weather));
  assert.equal(result.status, 'unavailable');
  assert.ok(result.gaps.some(gap => gap.reason === 'budget'));
  assert.equal(bounded.calls.length, 1);
  await tool(bounded, 'get_weather', weather, { token: 'other-fixture' });
  assert.equal(bounded.calls.length, 2);
});

test('reader deadline aborts upstream without retrying and retryable failures have a single backed-off retry', async t => {
  const slow = await startFixture({
    weather: { timeoutMs: 25 },
    weatherResponse: (_url, init) => new Promise((_, reject) => {
      init.signal.addEventListener('abort', () => reject(init.signal.reason), { once: true });
    }),
  });
  t.after(() => slow.close());
  const args = argsFor('get_weather');
  const timedOut = answer(await tool(slow, 'get_weather', args));
  assert.ok(timedOut.gaps.some(gap => gap.reason === 'offline'));
  assert.equal(slow.calls.length, 1);
  assert.ok(slow.calls[0].signal.aborted);

  const failed = await startFixture({ weatherResponse: () => new Response(null, { status: 502 }) });
  t.after(() => failed.close());
  const result = answer(await tool(failed, 'get_weather', args));
  assert.ok(result.gaps.some(gap => gap.reason === 'provider_unavailable'));
  assert.equal(failed.calls.length, 2);
  assert.ok(failed.calls[1].at - failed.calls[0].at >= 90);
});

test('provider throttling suppresses retry and subsequent fetches, redirects fail closed', async t => {
  const throttled = await startFixture({ weatherResponse: () => new Response(null, { status: 429,
    headers: { 'Retry-After': '15' },
  }) });
  t.after(() => throttled.close());
  const args = argsFor('get_weather');
  for (let count = 0; count < 2; count++) {
    const result = answer(await tool(throttled, 'get_weather', args));
    assert.equal(result.status, 'unavailable');
    assert.ok(result.gaps.some(gap => gap.reason === 'budget'));
  }
  assert.equal(throttled.calls.length, 1);
  const redirected = await startFixture({ weatherResponse: () => Response.redirect('https://fixture.invalid/redirect') });
  t.after(() => redirected.close());
  assert.equal(answer(await tool(redirected, 'get_weather', args)).status, 'unavailable');
  assert.equal(redirected.calls.length, 1);
});

test('conformance rules stay off without fixture mode even if thresholds are supplied', async t => {
  const service = await startFixture({ fixtureMode: false });
  t.after(() => service.close());
  const result = answer(await tool(service, 'get_activity_advice', argsFor('get_activity_advice')));
  assert.ok(result.facts.some(fact => fact.value === 'rain'));
  assert.equal(result.decision.kind, 'abstain');
  assert.ok(result.gaps.some(gap => gap.reason === 'approval_missing'));
});

test('verified request-bound share yields facts without returning the position or pinging a second source', async t => {
  const place = { lat: 0, lon: 0, origin: 'explicit_share' };
  const events = [];
  const service = await startFixture({
    locations: {
      verifySharing: ctx => ctx.evidence ? [ctx.evidence] : [],
    },
    mcp: {
      observe: event => events.push(event),
      verifyBearer: (token, { audience, requestId }) => token === 'synthetic-share' ? {
        audience, callerId: 'shared-fixture', selectionScope: 'shared-flow', scopes: ['weather:read'],
        issuedAt: clockAt, expiresAt: '2026-12-31T04:04:00Z',
        evidence: { requestId, callerId: 'shared-fixture', purpose: 'weather', lat: 0, lon: 0,
          zone: 'Asia/Seoul', country: 'KR', issuedAt: clockAt, expiresAt: '2026-12-31T04:04:00Z' },
      } : undefined,
    },
  });
  t.after(() => service.close());
  const reply = await tool(service, 'get_weather', { ...argsFor('get_weather', 'ko'), place }, { token: 'synthetic-share' });
  const result = answer(reply);
  assert.equal(result.status, 'ok', reply.raw);
  assert.equal(result.places[0].label, '공유한 위치');
  assert.equal(result.detailUrl, undefined);
  assert.doesNotMatch(reply.raw, /"lat"|"lon"|0,0|shared-fixture|shared-flow/);
  assert.equal(service.calls.length, 1);
  const refused = answer(await tool(service, 'get_weather', { ...argsFor('get_weather', 'ko'), place: { ...place, lat: 0.1 } },
    { token: 'synthetic-share' }));
  assert.equal(refused.status, 'permission_required');
  assert.equal(service.calls.length, 1);
  assert.deepEqual(events.map(({ durationMs, ...event }) => event), [
    { profile: 'mcp', operation: 'get_weather', status: 'ok', detailAvailable: false },
    { profile: 'mcp', operation: 'get_weather', status: 'permission_required', detailAvailable: false },
  ]);
  assert.ok(events.every(event => Number.isInteger(event.durationMs)));
});

test('closing the standalone listener cancels in-flight weather and refuses further connections', async () => {
  let start;
  const started = new Promise(resolve => { start = resolve; });
  const service = await startFixture({
    weatherResponse: (_url, init) => new Promise((_, reject) => {
      init.signal.addEventListener('abort', () => reject(init.signal.reason), { once: true });
      start();
    }),
  });
  const request = tool(service, 'get_weather', argsFor('get_weather')).catch(() => undefined);
  await started;
  await service.close();
  await request;
  assert.equal(service.calls.length, 1);
  assert.ok(service.calls[0].signal.aborted);
  await assert.rejects(fetch(service.origin + mcpPath));
});

test('weekly briefing retains daily extrema, local days, missing coverage and attribution', async t => {
  const service = await startFixture();
  t.after(() => service.close());
  const result = answer(await tool(service, 'get_weather', {
    language: 'ko', place: seoul, view: 'daily', metrics: ['temperature'],
    time: { kind: 'civil', day: '2026-12-31', endDay: '2027-01-07' },
  }));
  assert.equal(result.status, 'partial');
  assert.equal(result.places[0].window.localDate, '2026-12-31');
  assert.equal(result.places[0].window.endLocalDate, '2027-01-06');
  assert.ok(result.facts.some(item => item.statistic === 'min' && item.value === -2));
  assert.ok(result.facts.some(item => item.statistic === 'max' && item.value === 4));
  assert.match(result.summary, /2026-12-31.*2027-01-07/);
  assert.match(result.summary, /Korea Meteorological Administration/);
  assert.ok(result.gaps.some(item => item.reason === 'gap'));
});
