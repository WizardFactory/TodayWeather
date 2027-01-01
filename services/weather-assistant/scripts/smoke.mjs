import assert from 'node:assert/strict';
import { cardUri, googlePath, legacyVersion } from '../dist/standalone.js';
import { handshake, rainWindow, rpc, seoul, startFixture, tool, uiCapabilities } from './fixture.mjs';

const service = await startFixture();
try {
  const caps = uiCapabilities;
  const discovery = await rpc(service, 'server/discover', {}, { caps });
  assert.equal(discovery.status, 200, discovery.raw);
  const brief = await tool(service, 'get_weather', {
    language: 'ko', place: seoul, time: { kind: 'now' }, view: 'briefing',
    metrics: ['temperature', 'feels_like', 'wind', 'sky'],
  }, { caps });
  assert.match(brief.body.result.structuredContent.summary, /서울.*맑음/);
  const calls = service.calls.length;
  const card = await rpc(service, 'resources/read', { uri: cardUri }, { caps });
  assert.match(card.body.result.contents[0].text, /ui\/notifications\/tool-result/);
  const choices = await tool(service, 'resolve_location', {
    language: 'en', place: { name: 'Disneyland' },
  }, { caps });
  assert.equal(choices.body.result.structuredContent.choices.length, 5);
  assert.equal(service.calls.length, calls);
  const google = { current: false, path: googlePath };
  assert.equal((await handshake(service, google)).body.result.protocolVersion, legacyVersion);
  assert.equal((await rpc(service, 'notifications/initialized', {}, { ...google, notify: true })).status, 202);
  const precipitation = await tool(service, 'get_precipitation', { language: 'en', place: seoul, time: rainWindow }, google);
  assert.equal(JSON.parse(precipitation.body.result.content[0].text).precipitation.onsetAt, '2026-12-31T06:00:00Z');
  assert.equal(precipitation.body.result.structuredContent, undefined);
  const rejected = await tool(service, 'get_weather', {
    language: 'en', place: { lat: 0, lon: 0, origin: 'public_point' }, time: { kind: 'now' }, view: 'briefing',
  });
  assert.equal(rejected.body.result.structuredContent.status, 'permission_required');
  assert.equal(service.calls.length, calls + 1);
  assert.ok(service.calls.every(call => call.method === 'GET'));
  console.log('PASS authenticated modern briefing, ambiguity, card reuse, Google JSON text, precipitation onset and denied point');
  console.log(JSON.stringify({ weatherReads: service.calls.length, writes: 0 }));
} finally {
  await service.close();
}
