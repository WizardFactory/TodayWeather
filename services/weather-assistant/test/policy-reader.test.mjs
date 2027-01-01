import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createDecisionEvaluator, createTimeResolver, createWeatherAssistant, policyTable } from '../dist/index.js';
import { createWeatherReader } from '../dist/weather/index.js';

const { korea } = JSON.parse(readFileSync(new URL('../fixtures/weather-wire.json', import.meta.url)));
const crossing = JSON.parse(readFileSync(new URL(
  '../../../server/test/offline/fixtures/overseas-hourly-evidence.json', import.meta.url,
))).default;
const permitted = { dataUse: true, attribution: true };

function fixtureService(requestAt, wire, target, zone, criteria) {
  const clock = () => requestAt;
  return createWeatherAssistant({
    clock,
    resolve: () => ({
      status: 'ok', target,
      site: { id: 'approved_test', ref: 'ref_test', label: 'Fixture', zone, resolution: 'exact',
        expiresAt: '2027-01-01T00:00:00Z' },
    }),
    resolveTime: createTimeResolver(),
    decide: createDecisionEvaluator({ approval: {
      policyVersion: policyTable.version, scope: policyTable.scope, criteria,
    } }),
    readWeather: createWeatherReader({
      clock, approvals: { KMA: permitted, VC: permitted },
      fetch: async () => new Response(JSON.stringify(wire)),
    }),
  });
}

test('weather reader and policy hooks turn verified KMA rain intervals into umbrella advice', async () => {
  const service = fixtureService('2026-12-31T04:00:00Z', korea,
    { lat: 37.5, lon: 127, country: 'KR', private: true, slug: 'synthetic-private-point' }, 'Asia/Seoul', ['umbrella']);
  const answer = await service.get_activity_advice({
    language: 'en', place: { name: 'Synthetic' }, activity: 'umbrella',
    time: { kind: 'interval', from: '2026-12-31T06:00:00Z', until: '2026-12-31T08:00:00Z' },
  });
  assert.equal(answer.status, 'ok');
  assert.equal(answer.policyVersion, policyTable.version);
  assert.equal(answer.decision.action, 'bring_umbrella');
  assert.equal(answer.decision.site, answer.places[0].id);
  const rain = answer.facts.filter(fact => answer.decision.facts.includes(fact.id));
  assert.equal(rain.length, 2);
  assert.ok(rain.every(fact => fact.value === 'rain' && fact.credit === 'Korea Meteorological Administration'));
  assert.doesNotMatch(JSON.stringify(answer), /synthetic-private-point|"lat"|"lon"|"target"/);
});

test('unverified overseas issue time keeps verified hours visible and prevents policy advice', async () => {
  const service = fixtureService('2026-11-01T04:31:00Z', crossing,
    { lat: 40.71, lon: -74.01, country: 'US', private: true }, 'America/New_York', ['clothing']);
  const answer = await service.get_activity_advice({
    language: 'en', place: { name: 'Synthetic' }, activity: 'clothing',
    time: { kind: 'civil', day: '2026-11-01', clock: '01:00', fold: 'earlier' },
  });
  assert.equal(answer.status, 'partial');
  assert.equal(answer.decision.kind, 'abstain');
  assert.ok(answer.facts.some(fact => fact.metric === 'feels_like' && fact.credit === 'Visual Crossing'));
  assert.ok(answer.gaps.some(gap => gap.reason === 'unknown_issue' && gap.field === 'feels_like'));
});
