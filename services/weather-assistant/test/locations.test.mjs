import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createWeatherAssistant } from '../dist/service.js';
import { startFixture, tool } from '../scripts/fixture.mjs';

const fixture = JSON.parse(await readFile(new URL('../fixtures/locations.json', import.meta.url)));
const { clock, publicCatalog } = fixture;
const locations = await import('../dist/locations/index.js').catch(error => {
  if (error.code !== 'ERR_MODULE_NOT_FOUND' || !error.url?.endsWith('/dist/locations/index.js')) throw error;
  return {};
});
const { createLocationAdapter, protectTerrainAdvice } = locations;
const context = { callerId: 'caller_01', selectionScope: 'conversation_01', requestId: 'turn_01', channel: 'assistant' };
const approve = {
  source: 'Synthetic public landmark record',
  attribution: 'Test fixture',
  termsUrl: 'https://poi.example.test/terms',
  channels: ['assistant', 'native'],
  languages: ['en', 'ko', 'ja'],
  expiresAt: '2026-04-15T05:00:00Z',
  requestsPerMinute: 10,
};
const window = {
  zone: 'Asia/Seoul', from: clock, until: '2026-04-15T04:00:00.001Z',
  localDate: '2026-04-15', endLocalDate: '2026-04-15',
};
const brief = place => ({ language: 'en', time: { kind: 'now' }, view: 'briefing', place });
function reader({ site }) {
  return { facts: [{
    id: 'temperature_test', site: site.id, metric: 'temperature', value: 0, unit: 'C',
    basis: 'observed', coverage: 'instant', source: 'Synthetic weather station',
    observedAt: clock, from: clock, until: clock, retrievedAt: clock, expiresAt: '2026-04-15T04:05:00Z',
  }] };
}

test('Gwangju requires labelled selection before weather and scopes the reference to the caller and flow', async () => {
  assert.equal(typeof createLocationAdapter, 'function', 'location adapter must be available');
  let now = clock;
  let reads = 0;
  const adapter = createLocationAdapter({ clock: () => now });
  const assistant = createWeatherAssistant({
    clock: () => now, ...adapter, resolveTime: () => ({ status: 'ok', window }),
    readWeather: input => { reads++; return reader(input); },
  });
  const result = await assistant.get_weather(brief({ name: 'Gwangju' }), context);
  assert.equal(result.status, 'needs_location');
  assert.equal(result.gaps[0].reason, 'ambiguous');
  assert.equal(result.choices.length, 2);
  assert.equal(reads, 0);
  const choice = result.choices.find(item => item.locality === 'Gyeonggi-do');
  assert.equal(choice.label, 'Gwangju-si');
  assert.equal(choice.inputIndex, 0);
  const selected = { ref: choice.ref };
  for (const scope of [{ ...context, callerId: 'caller_02' }, { ...context, selectionScope: 'another_flow' }, undefined]) {
    const refused = await assistant.get_weather(brief(selected), scope);
    assert.equal(refused.status, 'needs_location');
    assert.equal(refused.gaps[0].reason, 'expired_ref');
  }
  assert.equal(reads, 0);
  const repeatedContext = { ...context, requestId: 'turn_02' };
  const resolved = await assistant.get_weather(brief(selected), repeatedContext);
  assert.equal(resolved.places[0].label, 'Gwangju-si');
  assert.equal(reads, 1);
  assert.doesNotMatch(JSON.stringify(resolved), /"lat"|"lon"|"target"|37\.43|127\.26/);
  now = choice.expiresAt;
  assert.equal((await assistant.get_weather(brief(selected), repeatedContext)).gaps[0].reason, 'expired_ref');
  assert.equal(reads, 1);
});

test('verified provider aliases distinguish synthetic destinations outside the catalog', async () => {
  let calls = 0;
  const adapter = createLocationAdapter({
    clock: () => clock,
    catalog: [],
    provider: { enabled: () => true, approval: approve, search: () => {
      calls++;
      return { status: 'ok', places: publicCatalog.slice(0, 2) };
    } },
  });
  const found = await adapter.resolve({ name: '디즈니랜드', locality: '도쿄', country: 'JP' }, 'ko', context);
  assert.equal(found.status, 'ok');
  assert.equal(found.site.label, '도쿄 디즈니랜드');
  assert.equal(found.site.zone, 'Asia/Tokyo');
  assert.equal(found.target.lon, 139.8804);
  assert.equal(calls, 1);
  const ambiguous = await adapter.resolve({ name: 'Disneyland' }, 'en', context);
  assert.equal(ambiguous.reason, 'ambiguous');
  assert.deepEqual(new Set(ambiguous.choices.map(choice => choice.country)), new Set(['JP', 'US']));
  const wrong = await adapter.resolve({ name: 'Disneyland', country: 'DE', locality: 'Tokyo' }, 'en', context);
  assert.equal(wrong.reason, 'unknown_name');
});

test('no match, private aliases, absent approval, exhausted quota and provider failures are separate', async () => {
  let calls = 0;
  const lookup = (provider, language = 'en', name = 'Unknown landmark') =>
    createLocationAdapter({ clock: () => clock, provider }).resolve({ name }, language, context);
  const search = () => { calls++; return { status: 'ok', places: [] }; };
  assert.equal((await lookup({ enabled: () => true, approval: approve, search })).reason, 'unknown_name');
  assert.equal((await lookup({ enabled: () => false, approval: approve, search })).reason, 'approval_missing');
  assert.equal((await lookup({ enabled: () => true, approval: { ...approve, termsUrl: '' }, search })).reason, 'approval_missing');
  assert.equal((await lookup({ enabled: () => true, approval: approve, search }, 'fr')).reason, 'approval_missing');
  assert.equal((await lookup({ enabled: () => true, approval: approve, search }, 'ko', '우리 집')).reason, 'unknown_name');
  assert.equal(calls, 1);
  const base = { enabled: () => true, approval: approve };
  for (const search of [() => { throw Error('private test marker'); }, () => ({ status: 'ok', places: [{ ...publicCatalog[0], lat: 91 }] })]) {
    const failure = await lookup({ ...base, search });
    assert.equal(failure.reason, 'provider_unavailable');
    assert.doesNotMatch(JSON.stringify(failure), /private test marker/);
  }
  const adapter = createLocationAdapter({
    clock: () => clock, provider: { ...base, approval: { ...approve, requestsPerMinute: 1 }, search },
  });
  assert.equal((await adapter.resolve({ name: 'Unknown landmark' }, 'en', context)).reason, 'unknown_name');
  assert.equal((await adapter.resolve({ name: 'Another landmark' }, 'en', context)).reason, 'budget');
  assert.equal(calls, 2);
});

test('reference reuse rechecks provider enablement and channel', async () => {
  let enabled = true;
  const adapter = createLocationAdapter({
    clock: () => clock, catalog: [], provider: {
      enabled: () => enabled, approval: approve, search: () => ({ status: 'ok', places: publicCatalog.slice(0, 2) }),
    },
  });
  const first = await adapter.resolve({ name: 'Disneyland' }, 'en', context);
  const ref = first.choices.find(choice => choice.country === 'JP').ref;
  assert.equal((await adapter.resolve({ ref }, 'en', { ...context, channel: 'native' })).reason, 'expired_ref');
  enabled = false;
  assert.equal((await adapter.resolve({ ref }, 'en', context)).reason, 'expired_ref');
});

test('zero coordinates are allowed only with matching verified sharing and are never serialized', async () => {
  const zero = { lat: 0, lon: 0, origin: 'explicit_share' };
  const proof = {
    callerId: context.callerId, requestId: context.requestId, lat: 0, lon: 0, zone: 'UTC',
    purpose: 'weather', issuedAt: '2026-04-15T03:59:00Z', expiresAt: '2026-04-15T04:01:00Z',
    label: 'Private synthetic label',
  };
  const adapter = createLocationAdapter({ clock: () => clock, verifySharing: ctx => ctx.evidence === 'verified' ? [proof] : [] });
  const trusted = { ...context, evidence: 'verified' };
  const seen = [];
  const assistant = createWeatherAssistant({
    clock: () => clock, ...adapter, resolveTime: () => ({ status: 'ok', window: { ...window, zone: 'UTC' } }),
    readWeather: input => { seen.push(input.target); return reader(input); },
  });
  for (const [place, scope] of [
    [zero, context], [{ ...zero, origin: 'public_point' }, context], [{ ...zero, lon: 1 }, trusted],
    [zero, { ...trusted, requestId: 'turn_02' }], [zero, { ...trusted, callerId: 'caller_02' }],
  ]) {
    assert.equal((await assistant.get_weather(brief(place), scope)).status, 'permission_required');
  }
  await assert.rejects(assistant.get_weather(brief({ ...zero, lon: 181 }), trusted), { name: 'ContractError' });
  assert.equal(seen.length, 0);
  const resolved = await assistant.get_weather(brief(zero), trusted);
  assert.equal(resolved.status, 'ok');
  assert.deepEqual(seen, [{ lat: 0, lon: 0, private: true }]);
  assert.doesNotMatch(JSON.stringify(resolved), /Private synthetic label|"lat"|"lon"|detailUrl|target/);
  assert.equal((await adapter.resolve({ ref: resolved.places[0].ref }, 'en', trusted)).reason, 'expired_ref');
  const city = await adapter.resolve({ lat: 35.16, lon: 126.852, origin: 'public_point' }, 'en', context);
  assert.equal(city.site.label, 'Gwangju Metropolitan City');
  assert.equal(city.target.private, false);
});

test('a lowland substitute names its actual point and inhibits hiking judgment while retaining facts', async () => {
  let verdicts = 0;
  const adapter = createLocationAdapter({ clock: () => clock, catalog: publicCatalog });
  const assistant = createWeatherAssistant({
    clock: () => clock, ...adapter, resolveTime: () => ({ status: 'ok', window }),
    readWeather: protectTerrainAdvice(reader), decide: () => { verdicts++; },
  });
  const { view: _view, ...input } = brief({ name: '한라산 정상' });
  const forecast = await assistant.get_activity_advice({ ...input, activity: 'hiking' }, context);
  assert.equal(forecast.places[0].label, 'Jeju City');
  assert.equal(forecast.places[0].resolution, 'approximate');
  assert.match(forecast.places[0].limitations[0], /Lowland forecast/);
  assert.equal(forecast.facts[0].value, 0);
  assert.equal(forecast.decision.action, 'abstain');
  assert.equal(forecast.gaps[0].reason, 'unsuitable_terrain');
  assert.equal(verdicts, 0);
});

test('one unresolved input blocks the full comparison and its choices carry the disputed index', async () => {
  const adapter = createLocationAdapter({ clock: () => clock });
  const assistant = createWeatherAssistant({
    clock: () => clock, ...adapter,
    resolveTime: () => assert.fail('unresolved places reached time resolution'),
    readWeather: () => assert.fail('an ambiguous comparison triggered a weather read'),
  });
  const result = await assistant.compare_locations({
    language: 'en', time: { kind: 'now' }, criterion: 'temperature', direction: 'higher',
    places: [{ name: 'Seoul' }, { name: '광주' }],
  }, context);
  assert.equal(result.status, 'needs_location');
  assert.equal(result.places, undefined);
  assert.equal(result.choices.length, 2);
  assert.deepEqual(result.choices.map(choice => choice.inputIndex), [1, 1]);
});

test('expired, future or contradictory attestations and unverified non-catalog points do not resolve', async () => {
  const base = {
    callerId: context.callerId, requestId: context.requestId, lat: -1, lon: 2, zone: 'UTC',
    purpose: 'weather', issuedAt: '2026-04-15T03:59:00Z', expiresAt: '2026-04-15T04:01:00Z',
  };
  const place = { lat: -1, lon: 2, origin: 'public_point' };
  for (const claims of [
    [], [{ ...base, expiresAt: clock }], [{ ...base, issuedAt: '2026-04-15T04:00:30Z' }],
    [{ ...base, lon: -2 }], [{ ...base, purpose: 'analytics' }],
    [{ ...base, zone: 'Not/AZone' }], [base, { ...base, zone: 'Asia/Tokyo' }],
  ]) {
    const adapter = createLocationAdapter({ clock: () => clock, verifySharing: () => claims });
    const result = await adapter.resolve(place, 'en', context);
    assert.equal(result.status, 'permission_required');
    assert.equal(result.target, undefined);
  }
});

test('authenticated MCP never sends private aliases or coordinate text to its place provider', async t => {
  const vectors = JSON.parse(await readFile(new URL('../fixtures/public-lookup-privacy.json', import.meta.url)));
  let calls = 0;
  const service = await startFixture({
    locations: { catalog: [], provider: {
      enabled: () => true,
      approval: { ...approve, expiresAt: '2027-01-01T00:00:00Z', requestsPerMinute: 50 },
      search: () => { calls++; return { status: 'ok', places: [] }; },
    } },
  });
  t.after(() => service.close());
  const publicPlaces = [...vectors.public, { name: 'Gate No.5/12' }, { name: 'Pier No.5 3rd Ave' }];
  for (const [places, expectedCalls] of [[vectors.aliases, 0], [vectors.coordinates, 0], [publicPlaces, 1], [vectors.saved, 1]]) {
    for (const place of places) {
      const before = calls;
      const reply = await tool(service, 'resolve_location', { language: 'en', place });
      assert.equal(reply.status, 200);
      const answer = reply.body.result.structuredContent;
      assert.equal(answer.status, 'needs_location', JSON.stringify(place));
      assert.equal(answer.gaps[0].reason, 'unknown_name', JSON.stringify(place));
      assert.equal(calls - before, expectedCalls, JSON.stringify(place));
    }
  }
  assert.equal(service.calls.length, 0);
});
