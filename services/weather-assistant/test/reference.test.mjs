import assert from 'node:assert/strict';
import test from 'node:test';
import { createWeatherAssistant } from '../dist/index.js';

const clock = '2026-04-15T04:00:00Z';
const place = { name: 'Suwon', country: 'KR' };
const site = { id: 'suwon_01', label: 'Suwon', zone: 'Asia/Seoul', resolution: 'exact', ref: 'suwon_ref', expiresAt: '2026-04-15T04:15:00Z' };
const window = {
  zone: 'Asia/Seoul', localDate: '2026-04-15', endLocalDate: '2026-04-15',
  from: '2026-04-15T05:00:00Z', until: '2026-04-15T07:00:00Z',
};
const rain = {
  id: 'wet_hour', site: site.id, metric: 'precipitation_type', value: 'rain', unit: 'category',
  basis: 'forecast', source: 'KMA', coverage: 'period', issuedAt: '2026-04-15T03:00:00Z',
  from: '2026-04-15T06:00:00Z', until: window.until, retrievedAt: clock,
  expiresAt: '2026-04-15T04:05:00Z',
};
const dry = {
  ...rain, id: 'dry_hour', value: 'dry', from: window.from, until: rain.from,
};
const request = { language: 'en', place, time: { kind: 'interval', from: window.from, until: window.until } };

function setup(facts, extras = {}) {
  return createWeatherAssistant({
    clock: () => clock,
    resolve: () => ({ status: 'ok', site }),
    resolveTime: () => ({ status: 'ok', window }),
    readWeather: () => ({ facts, ...extras }),
  });
}

test('confirmed wet hour after a gap retains the window and never claims onset', async () => {
  const result = await setup([rain]).get_precipitation(request);
  assert.equal(result.status, 'partial');
  assert.deepEqual(result.places[0].window, window);
  assert.equal(result.precipitation.firstWetAt, rain.from);
  assert.equal(result.precipitation.state, 'wet');
  assert.equal(result.precipitation.onsetAt, undefined);
  assert.deepEqual(result.gaps[0], {
    reason: 'gap', site: site.id, field: 'precipitation_type', from: dry.from, until: dry.until,
  });
});

test('adjacent dry hour from the same issue supports onset', async () => {
  const result = await setup([rain, dry]).get_precipitation(request);
  assert.equal(result.status, 'ok');
  assert.equal(result.precipitation.onsetAt, rain.from);
});

test('all missing, all dry, and expired answers are distinct', async () => {
  const missing = await setup([]).get_precipitation(request);
  assert.equal(missing.status, 'unavailable');
  assert.equal(missing.gaps[0].reason, 'gap');
  assert.equal(missing.precipitation, undefined);
  const allDry = await setup([dry, { ...rain, value: 'dry' }]).get_precipitation(request);
  assert.equal(allDry.status, 'ok');
  assert.equal(allDry.precipitation.state, 'dry');
  const expired = await setup([{ ...rain, expiresAt: clock }]).get_precipitation(request);
  assert.equal(expired.status, 'unavailable');
  assert.ok(expired.gaps.some(gap => gap.reason === 'expired'));
});

test('malformed point, foreign keys and writes stop before dependencies run', async () => {
  function unexpected() { assert.fail('dependency was called'); }
  const api = createWeatherAssistant({
    clock: unexpected, resolve: unexpected, resolveTime: unexpected, readWeather: unexpected,
  });
  for (const call of [
    { name: 'set_alarm', arguments: { language: 'en' } },
    { name: 'get_precipitation', arguments: { ...request, url: 'https://foreign.test/api' } },
    { name: 'get_precipitation', arguments: { ...request, deviceId: 'device_01' } },
    { name: 'get_precipitation', arguments: { ...request, place: { lat: 0, origin: 'public_point' } } },
  ]) {
    await assert.rejects(async () => api.execute(call), { name: 'ContractError' });
  }
});

const atSeoul = {
  zone: 'Asia/Seoul', localDate: '2026-04-15', endLocalDate: '2026-04-15',
  from: clock, until: '2026-04-15T04:00:00.001Z',
};
const priorAt = '2026-04-14T04:00:00Z';
const temperature = {
  id: 'current_temperature', site: site.id, metric: 'temperature', value: 0, unit: 'C',
  basis: 'observed', source: 'KMA station', coverage: 'instant', observedAt: clock,
  from: clock, until: clock, retrievedAt: clock, expiresAt: rain.expiresAt,
};
const oldTemperature = {
  ...temperature, id: 'prior_temperature', value: 2, observedAt: priorAt, from: priorAt, until: priorAt,
};
const briefing = {
  language: 'en', place, time: { kind: 'now' }, view: 'briefing', metrics: ['yesterday_delta'],
};

function briefingAssistant(bundle) {
  return createWeatherAssistant({
    clock: () => clock,
    resolve: () => ({ status: 'ok', site }),
    resolveTime: () => ({ status: 'ok', window: atSeoul }),
    readWeather: () => bundle,
  });
}

test('named KMA fields keep zeros and drop invalid sentinels before conversion', async () => {
  const { readKmaCelsius, readKmaPrecipitationType } = await import('../dist/index.js');
  assert.equal(readKmaCelsius({ t1h: 0 }), 0);
  assert.equal(readKmaCelsius({ t1h: -20 }), -20);
  assert.equal(readKmaCelsius({ temp: 10 }), undefined);
  for (const t1h of [-99, -999, '0', null, Infinity]) assert.equal(readKmaCelsius({ t1h }), undefined);
  assert.equal(readKmaPrecipitationType({ pty: 0 }), 'dry');
  assert.equal(readKmaPrecipitationType({ pty: 7 }), 'snow');
  assert.equal(readKmaPrecipitationType({ precipitation: 0 }), undefined);
  for (const pty of [-1, -99, 8, 0.5, '0', null]) assert.equal(readKmaPrecipitationType({ pty }), undefined);
});

test('briefing recovers a compatible yesterday comparison hidden by the ranked rows and honors Fahrenheit', async () => {
  const result = await briefingAssistant({
    facts: [temperature, oldTemperature],
    rankedRows: [{
      id: 'rank_one', text: 'Wind advisory', validFrom: clock, expiresAt: rain.expiresAt,
      source: 'KMA', retrievedAt: clock,
    }],
  }).get_weather({ ...briefing, units: { temperature: 'F' } });
  assert.equal(result.status, 'ok');
  assert.deepEqual(result.facts.map(fact => [fact.metric, fact.value, fact.unit]), [
    ['temperature', 32, 'F'], ['yesterday_delta', -3.6, 'F'], ['ranked_summary', 'Wind advisory', 'text'],
  ]);
});

test('missing, offset, or incompatible yesterday observations leave the current temperature available', async () => {
  for (const prior of [
    [],
    [{ ...oldTemperature, source: 'Unmatched modeled source' }],
    [{
      ...oldTemperature, observedAt: '2026-04-14T04:01:00Z',
      from: '2026-04-14T04:01:00Z', until: '2026-04-14T04:01:00Z',
    }],
  ]) {
    const result = await briefingAssistant({ facts: [temperature, ...prior] }).get_weather(briefing);
    assert.equal(result.status, 'partial');
    assert.deepEqual(result.places[0].window, atSeoul);
    assert.deepEqual(result.facts.map(fact => fact.metric), ['temperature']);
    assert.ok(result.gaps.some(gap => gap.reason === 'missing_field' && gap.field === 'yesterday_delta'));
  }
});

test('optional warning omission and expired ranked rows retain distinct gaps', async () => {
  const result = await briefingAssistant({
    facts: [temperature],
    rankedRows: [{
      id: 'rank_old', text: 'Old ranking', validFrom: '2026-04-15T03:55:00Z', expiresAt: clock,
      source: 'KMA', retrievedAt: '2026-04-15T03:58:00Z',
    }],
  }).get_weather({ ...briefing, metrics: ['temperature', 'warning'] });
  assert.equal(result.status, 'partial');
  assert.deepEqual(result.facts.map(fact => fact.metric), ['temperature']);
  assert.deepEqual(result.gaps.map(gap => [gap.field, gap.reason, gap.essential]), [
    ['ranked_summary', 'expired', false], ['warning', 'missing_field', false],
  ]);
  const warningsOnly = await briefingAssistant({ facts: [] }).get_weather({ ...briefing, metrics: ['warning'] });
  assert.equal(warningsOnly.status, 'unavailable');
  assert.equal(warningsOnly.facts, undefined);
});

test('a ranked warning does not erase rain and an earlier issue cannot establish onset', async () => {
  const result = await setup([rain, { ...dry, issuedAt: '2026-04-15T02:00:00Z' }], {
    rankedRows: [{
      id: 'rank_one', text: 'Wind advisory', validFrom: clock, expiresAt: rain.expiresAt,
      source: 'KMA', retrievedAt: clock,
    }],
  }).get_precipitation(request);
  assert.equal(result.status, 'ok');
  assert.equal(result.precipitation.state, 'wet');
  assert.equal(result.precipitation.onsetAt, undefined);
});

test('a dry predecessor can support the onset of a single requested wet hour', async () => {
  const assistant = createWeatherAssistant({
    clock: () => clock,
    resolve: () => ({ status: 'ok', site }),
    resolveTime: () => ({ status: 'ok', window: { ...window, from: rain.from } }),
    readWeather: () => ({ facts: [dry, rain] }),
  });
  const result = await assistant.get_precipitation({
    ...request, time: { kind: 'interval', from: rain.from, until: rain.until },
  });
  assert.equal(result.precipitation.onsetAt, rain.from);
  assert.deepEqual(result.facts.map(fact => fact.id), [dry.id, rain.id]);
});

test('two dry hours and a zero probability cannot establish a dry day', async () => {
  const day = { ...window, from: '2026-04-14T15:00:00Z', until: '2026-04-15T15:00:00Z' };
  const probability = {
    ...rain, id: 'chance_001', metric: 'precipitation_probability', value: 0, unit: '%',
  };
  const assistant = createWeatherAssistant({
    clock: () => clock,
    resolve: () => ({ status: 'ok', site }),
    resolveTime: () => ({ status: 'ok', window: day }),
    readWeather: () => ({ facts: [dry, { ...rain, value: 'dry' }, probability] }),
  });
  const result = await assistant.get_precipitation({ ...request, time: { kind: 'civil', day: 'today' } });
  assert.equal(result.status, 'partial');
  assert.equal(result.precipitation.state, 'unknown');
  assert.equal(result.facts.find(fact => fact.id === probability.id).value, 0);
});

test('unknown issuance leaves usable bounded evidence; missing validity drops it entirely', async () => {
  const { issuedAt: _issued, ...unknownIssue } = rain;
  const missingValidity = { ...dry, expiresAt: undefined };
  const result = await setup([unknownIssue, missingValidity]).get_precipitation(request);
  assert.equal(result.status, 'partial');
  assert.equal(result.facts.length, 1);
  assert.equal(result.facts[0].issuedAt, undefined);
  assert.equal(result.facts[0].retrievedAt, clock);
  assert.deepEqual(result.places[0].window, window);
  assert.deepEqual(result.gaps.map(gap => gap.reason), ['unknown_issue', 'missing_validity', 'gap']);
  assert.equal(result.precipitation.onsetAt, undefined);
});

test('expired evidence and a failed refresh remain distinct across local midnight', async () => {
  const beforeMidnight = '2026-04-15T14:59:59Z';
  const afterMidnight = '2026-04-15T15:00:00Z';
  let wallClock = beforeMidnight;
  let reads = 0;
  const evening = {
    ...window, localDate: '2026-04-16', endLocalDate: '2026-04-16',
    from: '2026-04-16T00:00:00Z', until: '2026-04-16T01:00:00Z',
  };
  const nearMidnight = {
    ...rain, from: evening.from, until: evening.until, expiresAt: afterMidnight,
    retrievedAt: beforeMidnight,
  };
  const assistant = createWeatherAssistant({
    clock: () => wallClock,
    resolve: () => {
      wallClock = afterMidnight;
      return { status: 'ok', site: { ...site, expiresAt: '2026-04-15T15:10:00Z' } };
    },
    resolveTime: () => ({ status: 'ok', window: evening }),
    readWeather: input => {
      if (++reads === 1) {
        assert.equal(input.requestAt, beforeMidnight);
        return { facts: [nearMidnight] };
      }
      assert.equal(input.requestAt, afterMidnight);
      return { facts: [nearMidnight], gaps: [{ reason: 'provider_unavailable' }] };
    },
  });
  const first = await assistant.get_precipitation({
    ...request, time: { kind: 'civil', day: 'tomorrow', clock: '09:00' },
  });
  assert.deepEqual(first.places[0].window, evening);
  assert.equal(first.precipitation.firstWetAt, evening.from);
  const second = await assistant.get_precipitation({
    ...request, time: { kind: 'interval', from: evening.from, until: evening.until },
  });
  assert.equal(second.status, 'unavailable');
  assert.deepEqual(second.gaps.map(gap => gap.reason), ['provider_unavailable', 'expired', 'gap']);
  assert.equal(second.precipitation, undefined);
});

test('zero coordinates never reach resolution unless trusted context independently approves the point', async () => {
  let lookups = 0;
  const assistant = createWeatherAssistant({
    clock: () => clock,
    authorizePoint: (point, context) => context?.point.lat === point.lat && context.point.lon === point.lon,
    resolve: () => { lookups++; return { status: 'ok', site, publicPreview: 'https://link.todayweather.ai/place/suwon' }; },
    resolveTime: () => assert.fail('location-only call resolved a time'),
    readWeather: () => assert.fail('location-only call read weather'),
  });
  for (const origin of ['public_point', 'explicit_share']) {
    const args = { language: 'en', place: { lat: 0, lon: 0, origin } };
    assert.equal((await assistant.resolve_location(args)).status, 'permission_required');
    assert.equal((await assistant.resolve_location(args, { point: { lat: 0, lon: 1 } })).status, 'permission_required');
    const shared = await assistant.resolve_location(args, { point: { lat: 0, lon: 0 } });
    assert.equal(shared.status, 'ok');
    assert.equal(shared.detailUrl, undefined);
    assert.ok(!JSON.stringify(shared).includes('explicit_share'));
  }
  assert.equal(lookups, 2);
});

test('direct lookup uses bounded, read-only dependencies and never changes the selected place or preferences', async () => {
  const state = Object.freeze({ selected: 'seoul', favorites: Object.freeze(['seoul']), units: 'F', alarm: '07:00' });
  let reads = 0;
  const assistant = createWeatherAssistant({
    clock: () => clock,
    resolve: (query, language, context) => {
      assert.deepEqual(query, place);
      assert.equal(context, state);
      assert.equal(language, 'en');
      return { status: 'ok', site, publicPreview: 'https://app.todayweather.ai/place/suwon', target: { localHandle: 'native_saved_key' } };
    },
    resolveTime: () => ({ status: 'ok', window }),
    readWeather: input => {
      reads++;
      assert.equal(input.target.localHandle, 'native_saved_key');
      assert.equal(input.query.arguments.place, undefined);
      return { facts: [dry, rain] };
    },
  });
  const result = await assistant.get_precipitation(request, state);
  assert.equal(reads, 1);
  assert.equal(result.status, 'ok');
  assert.equal(result.detailUrl, undefined);
  assert.ok(!JSON.stringify(result).includes('native_saved_key'));
  assert.deepEqual(state, { selected: 'seoul', favorites: ['seoul'], units: 'F', alarm: '07:00' });
});

test('foreign evidence raised by a reader is rejected before any advice policy', async () => {
  const assistant = createWeatherAssistant({
    clock: () => clock,
    resolve: () => ({ status: 'ok', site }),
    resolveTime: () => ({ status: 'ok', window }),
    readWeather: () => ({ facts: [{ ...rain, site: 'foreign_place' }] }),
    decide: () => assert.fail('foreign evidence reached an advice policy'),
  });
  await assert.rejects(assistant.get_activity_advice({ ...request, activity: 'umbrella' }), /Foreign evidence site/);
});
