import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { request } from 'node:http';
import { presentationCatalogs } from '../dist/index.js';
import { builtInCatalog } from '../dist/locations/catalog.js';
import { cardUri, googlePath, nativePath } from '../dist/standalone.js';
import { handshake, reference, rpc, seoul, startFixture, tool, uiCapabilities } from '../scripts/fixture.mjs';

const root = new URL('../../../', import.meta.url);
const json = path => JSON.parse(readFileSync(new URL(path, root), 'utf8'));
const serviceRoot = 'services/weather-assistant/';
const swiftAssets = 'ios/Core/Sources/TWDomain/Assistant/AssistantAssets/';
const kotlinAssets = 'android/assistant-domain/src/main/resources/tw-assistant/';
const languages = ['de', 'en', 'es', 'fr', 'ja', 'ko', 'pt'];

test('native bundles preserve the service catalog, policy and all seven phrase dictionaries', () => {
  assert.deepEqual(Object.keys(presentationCatalogs).sort(), languages);
  for (const [path, want] of [
    [swiftAssets + 'places.json', builtInCatalog],
    [kotlinAssets + 'catalog.json', builtInCatalog],
    [swiftAssets + 'phrases.json', presentationCatalogs],
    [kotlinAssets + 'phrases.json', presentationCatalogs],
    [swiftAssets + 'policy-v1.json', json(serviceRoot + 'src/policy/policy-v1.json')],
  ]) {
    assert.deepEqual(json(path), want, path);
  }
});

test('both MCP SDK entry points and the shared protocol SDK resolve to exact locked releases', () => {
  const manifest = json(serviceRoot + 'package.json');
  const { packages } = json(serviceRoot + 'package-lock.json');
  const recursivePins = new Set();
  for (const part of ['server', 'client']) {
    const name = '@modelcontextprotocol/' + part;
    const version = manifest.dependencies[name] ?? manifest.devDependencies[name];
    assert.match(version, /^\d+\.\d+\.\d+$/);
    const pkg = packages['node_modules/' + name];
    assert.equal(pkg.version, version);
    assert.match(pkg.integrity, /^sha512-/);
    recursivePins.add(version);
  }
  assert.equal(recursivePins.size, 1, 'SDK client and server must be upgraded together');
  const core = packages['node_modules/@modelcontextprotocol/core'];
  assert.equal(core.version, [...recursivePins][0]);
  assert.match(core.integrity, /^sha512-/);
});

const weather = { place: seoul, language: 'ko', time: { kind: 'now' }, view: 'hourly', metrics: ['temperature'] };
const result = reply => {
  assert.equal(reply.status, 200, reply.raw);
  assert.ok(reply.body.result.structuredContent, reply.raw);
  return reply.body.result.structuredContent;
};

function native(service, args) {
  return new Promise((resolve, reject) => {
    const req = request(service.origin + nativePath, {
      method: 'POST',
      headers: {
        Host: new URL(reference.nativeOrigin).host,
        Authorization: 'Bearer ' + reference.native,
        'Content-Type': 'application/json',
      },
    }, res => {
      let raw = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { raw += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, body: raw && JSON.parse(raw) }));
      res.on('error', reject);
    });
    req.on('error', reject);
    req.end(JSON.stringify(args));
  });
}

test('rolling back the card preserves the Korean answer and web destination without resource access', async t => {
  const active = await startFixture();
  const textOnly = await startFixture({ mcp: { cards: false } });
  t.after(() => Promise.all([active.close(), textOnly.close()]));
  const opts = { caps: uiCapabilities };
  const listing = await rpc(active, 'tools/list', {}, opts);
  assert.ok(listing.body.result.tools.every(entry => entry._meta.ui.resourceUri === cardUri));
  assert.equal((await rpc(active, 'resources/read', { uri: cardUri }, opts)).status, 200);
  const plain = await rpc(textOnly, 'tools/list', {}, opts);
  assert.ok(plain.body.result.tools.every(entry => !entry._meta?.ui));
  assert.ok((await rpc(textOnly, 'resources/read', { uri: cardUri }, opts)).body.error);
  const withCard = result(await tool(active, 'get_weather', weather, opts));
  const withoutCard = result(await tool(textOnly, 'get_weather', weather, opts));
  assert.deepEqual(withoutCard.facts, withCard.facts);
  assert.equal(withoutCard.summary, withCard.summary);
  const [preview] = json(serviceRoot + 'fixtures/presentation-links.json');
  assert.equal(withoutCard.detailUrl, preview.url);
  assert.equal(active.calls.length, 1);
  assert.equal(textOnly.calls.length, 1);
});

test('profile rollback denies new reads and stale selections while the independent surface keeps working', async t => {
  let mcpOn = true;
  let googleOn = true;
  let nativeOn = true;
  const service = await startFixture({
    mcp: { enabled: () => mcpOn, googleEnabled: () => googleOn },
    native: { enabled: () => nativeOn },
  });
  t.after(() => service.close());
  const google = { current: false, path: googlePath };
  const name = { language: 'ko', query: '광주' };
  const choices = { language: 'ko', place: { name: '광주' } };
  const mcpRef = result(await tool(service, 'resolve_location', choices)).choices[0].ref;
  const nativeReply = await native(service, name);
  assert.equal(nativeReply.status, 200);
  const nativeRef = nativeReply.body.result.choices[0].ref;
  const opened = await handshake(service);
  const legacy = { current: false, session: opened.headers.get('mcp-session-id') };
  assert.ok(legacy.session);
  assert.equal((await handshake(service, google)).status, 200);

  googleOn = false;
  assert.equal((await handshake(service, google)).status, 503);
  assert.equal((await rpc(service, 'tools/list')).status, 200);

  mcpOn = false;
  service.invalidateAssistant();
  assert.equal((await tool(service, 'get_weather', weather)).status, 503);
  assert.equal((await native(service, { language: 'ko', ref: nativeRef })).status, 200);
  mcpOn = true;
  assert.equal((await rpc(service, 'tools/list', {}, legacy)).status, 404);
  const stale = result(await tool(service, 'get_weather', { ...weather, place: { ref: mcpRef } }));
  assert.equal(stale.status, 'needs_location');
  assert.ok(stale.gaps.some(gap => gap.reason === 'expired_ref'));

  nativeOn = false;
  service.invalidateNative();
  assert.equal((await native(service, name)).status, 503);
  assert.equal((await rpc(service, 'tools/list')).status, 200);
  nativeOn = true;
  const expired = await native(service, { language: 'ko', ref: nativeRef });
  assert.equal(expired.status, 200);
  assert.equal(expired.body.result.status, 'needs_location');
  assert.ok(expired.body.result.gaps.some(gap => gap.reason === 'expired_ref'));
  assert.equal(service.calls.length, 0);
});

test('all seven languages retain the overseas fold, explicit units and source credit through MCP', async t => {
  const { default: overseas } = json('server/test/offline/fixtures/overseas-hourly-evidence.json');
  const at = '2026-11-01T04:31:00Z';
  const city = builtInCatalog.find(({ id }) => id === 'new-york');
  const service = await startFixture({
    clock: () => at,
    weatherResponse: () => Response.json({ ...overseas, location: { lat: city.lat, lon: city.lon } }),
    mcp: {
      verifyBearer: (token, { audience }) => token === reference.envelope ? {
        callerId: 'overseas-fixture', selectionScope: 'fold', scopes: ['weather:read'],
        audience, issuedAt: at, expiresAt: '2026-11-01T04:34:00Z',
      } : undefined,
    },
  });
  t.after(() => service.close());
  for (const [index, language] of languages.entries()) {
    const output = result(await tool(service, 'get_weather', {
      language, place: { name: 'New York' }, view: 'hourly', metrics: ['temperature'],
      time: { kind: 'interval', from: at, until: '2026-11-01T07:00:00Z' },
      units: { temperature: 'C' },
    }));
    assert.equal(output.places[0].window.zone, 'America/New_York', language);
    assert.equal(output.places[0].window.localDate, '2026-11-01', language);
    const temperatures = output.facts.filter(fact => fact.metric === 'temperature');
    assert.deepEqual(temperatures.map(fact => [fact.from, fact.unit]), [
      ['2026-11-01T05:00:00Z', 'C'], ['2026-11-01T06:00:00Z', 'C'],
    ], language);
    assert.equal(temperatures[0].value, 0, language);
    assert.ok(temperatures[1].value < 0, language);
    assert.ok(output.summary.includes(presentationCatalogs[language].metrics.temperature), language);
    assert.match(output.summary, /Visual Crossing/);
    assert.equal(output.detailUrl, 'https://link.todayweather.ai/place/new-york', language);
    assert.equal(service.calls.length, index + 1, language);
  }
});

test('Portuguese assistant answers and discovery use Brazilian Portuguese', () => {
  const sources = [
    JSON.stringify(presentationCatalogs.pt),
    JSON.stringify(json(swiftAssets + 'phrases.json').pt),
    JSON.stringify(json(kotlinAssets + 'phrases.json').pt),
    JSON.stringify(json(kotlinAssets + 'android-summary-phrases.json').pt),
    ...['AppShortcuts', 'Localizable'].map(table =>
      readFileSync(new URL('ios/Support/AssistantLocalizations/pt.lproj/' + table + '.strings', root), 'utf8')),
    readFileSync(new URL('android/app/src/assistant/res/values-pt/weather_app_functions_strings.xml', root), 'utf8'),
    ...[
      serviceRoot + 'src/http/tools.ts',
      serviceRoot + 'src/http/card.ts',
      serviceRoot + 'src/presentation/format.ts',
      'ios/Core/Sources/TWDomain/Assistant/AssistantPresentation.swift',
      'android/app/src/assistant/kotlin/net/wizardfactory/todayweather/assistant/WeatherAppFunctions.kt',
    ].flatMap(path => [...readFileSync(new URL(path, root), 'utf8')
      .matchAll(/^\s*(?:"?pt"?:|\* - pt —) (.*)$/gm)].map(match => match[1])),
  ];
  for (const text of sources) {
    assert.doesNotMatch(String(text), /\b(?:ozono|azoto|respetiva|introduza|ligaç(?:ão|ões)|utilizador)\b|\bface a\b/iu);
  }
});
