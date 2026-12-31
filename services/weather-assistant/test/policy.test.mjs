import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { createDecisionEvaluator, createTimeResolver, createWeatherAssistant, policyTable } from '../dist/index.js';

const clockVectors = JSON.parse(readFileSync(new URL('../fixtures/policy-time.json', import.meta.url)));
const decisionVectors = JSON.parse(readFileSync(new URL('../fixtures/policy-decisions.json', import.meta.url)));
const { requestAt, time } = decisionVectors;
const { from, until } = time;
const { expiresAt } = decisionVectors.factDefaults;
const [seoul, newYork] = decisionVectors.sites.map(({ id, zone }) => site(id, zone));
const places = [{ name: seoul.id }, { name: newYork.id }];

function site(id, zone, resolution = 'exact') {
  return { id, label: id, zone, resolution, ref: 'ref_' + id, expiresAt,
    ...(resolution === 'exact' ? {} : { limitations: ['Lowland forecast'] }) };
}

function sample(id, metric, value, unit, extra = {}) {
  return { id: id + '_' + metric, site: id, metric, value, unit, source: 'Fixture',
    credit: 'Fixture source', basis: 'forecast', coverage: 'instant', from, until: from,
    issuedAt: requestAt, retrievedAt: requestAt, expiresAt, ...extra };
}

function setup(overrides = {}) {
  const resolveTime = createTimeResolver({
    weekendConvention: zone => clockVectors.weekendZones.includes(zone) ? 'saturday-sunday' : undefined,
  });
  return createWeatherAssistant({
    clock: () => requestAt,
    resolve: place => ({ status: 'ok', site: place.name === seoul.id ? seoul : newYork }),
    resolveTime,
    readWeather: ({ site }) => ({ facts: [sample(site.id, 'temperature', site.id === seoul.id ? 24 : 12, 'C')] }),
    ...overrides,
  });
}

for (const vector of clockVectors.cases) {
  test('production time hook · ' + vector.id, async () => {
    let reads = 0;
    const place = { name: 'fixture_place' };
    const target = { lat: 37.56, lon: 126.98, private: true };
    const assistant = setup({
      clock: () => vector.requestAt,
      resolve: () => ({ status: 'ok', site: {
        ...site('fixture_site', vector.zone), expiresAt: '2027-01-01T00:00:00Z',
      }, target }),
      readWeather: ({ site, requestAt, target: readTarget }) => {
        reads++;
        assert.equal(readTarget, target);
        return { facts: [sample(site.id, 'temperature', 12, 'C', {
          from: site.window.from, until: site.window.from, retrievedAt: requestAt, issuedAt: requestAt,
          expiresAt: '2027-01-01T00:00:00Z',
        })] };
      },
    });
    const result = await assistant.get_weather({ language: 'en', place, time: vector.time, view: 'hourly' });
    if (vector.reason) {
      assert.equal(result.status, 'needs_time');
      assert.equal(result.gaps[0].reason, vector.reason);
      assert.equal(reads, 0);
      if (vector.options) {
        assert.equal(result.timeChoices[0].inputIndex, 0);
        assert.deepEqual(result.timeChoices[0].options, vector.options);
      }
    } else {
      assert.equal(result.status, 'ok');
      const w = result.places[0].window;
      assert.equal(w.zone, vector.zone);
      assert.deepEqual([w.from, w.until, w.localDate, w.endLocalDate], vector.window);
      assert.equal(reads, 1);
    }
    assert.doesNotMatch(JSON.stringify(result), /37\.56|126\.98|"target"/);
  });
}

test('approved comparison recommends a site from both measurements regardless of input order', async () => {
  const args = { language: 'en', time, places, criterion: 'temperature', direction: 'higher' };
  const decide = createDecisionEvaluator({
    approval: { policyVersion: 'assistant-policy-1', scope: 'conformance', criteria: ['temperature'] },
  });
  const assistant = setup({ decide });
  for (const order of [places, [...places].reverse()]) {
    const result = await assistant.compare_locations({ ...args, places: order });
    assert.equal(result.status, 'ok');
    assert.equal(result.policyVersion, 'assistant-policy-1');
    assert.deepEqual(result.decision, {
      kind: 'recommend', site: seoul.id, facts: ['new_york_temperature', 'seoul_01_temperature'],
      reasons: ['higher_value'],
    });
  }
});

function approve(...criteria) {
  return createDecisionEvaluator({ approval: {
    policyVersion: decisionVectors.policyVersion, scope: decisionVectors.scope, criteria,
  } });
}

function fixtureFacts(id, profile, overrides) {
  return decisionVectors.profiles[profile].flatMap(metric => {
    const row = Object.hasOwn(overrides, metric) ? overrides[metric] : decisionVectors.measurements[metric];
    if (row === null) return [];
    const [value, unit, coverage, extra] = row;
    return [sample(id, metric, value, unit, {
      ...decisionVectors.factDefaults, coverage, ...(coverage === 'period' && { until }), ...extra,
    })];
  });
}

for (const vector of decisionVectors.advice) {
  test('production advice hook · ' + vector.activity + ' · ' + vector.id, async () => {
    const facts = fixtureFacts(seoul.id, vector.profile, vector.measurements);
    const assistant = setup({
      clock: () => decisionVectors.requestAt,
      decide: approve(vector.activity),
      readWeather: () => ({ facts }),
    });
    const result = await assistant.get_activity_advice({
      language: 'en', place: places[0], time: decisionVectors.time, activity: vector.activity,
    });
    assert.equal(result.policyVersion, decisionVectors.policyVersion);
    assert.equal(result.status, vector.gap ? 'partial' : 'ok');
    assert.equal(result.decision.action, vector.action);
    assert.deepEqual(result.decision.reasons, [vector.reason]);
    if (vector.gap) {
      assert.equal(result.decision.kind, 'abstain');
      assert.ok(result.gaps.some(gap => gap.reason === vector.gap));
      assert.equal(result.facts.length, facts.length);
    } else {
      assert.equal(result.decision.kind, 'recommend');
      assert.equal(result.decision.site, seoul.id);
      assert.deepEqual(result.decision.facts, facts.map(fact => fact.id).sort());
    }
  });
}

for (const vector of decisionVectors.comparisons) {
  test('production comparison hook · ' + vector.id, async () => {
    const [left, right] = decisionVectors.sites.map(({ id }, index) => fixtureFacts(id, vector.profile, vector.measurements[index]));
    const assistant = setup({
      clock: () => decisionVectors.requestAt,
      decide: approve(vector.criterion),
      readWeather: ({ site }) => ({ facts: site.id === seoul.id ? left : right }),
    });
    for (const order of [places, [...places].reverse()]) {
      const result = await assistant.compare_locations({
        language: 'en', places: order, time: decisionVectors.time, criterion: vector.criterion,
        ...(vector.direction && { direction: vector.direction }),
      });
      assert.equal(result.status, vector.gap ? 'partial' : 'ok');
      assert.equal(result.decision.kind, vector.kind);
      assert.deepEqual(result.decision.reasons, [vector.reason]);
      assert.equal(result.decision.site, vector.winner);
      if (vector.gap) {
        assert.ok(result.gaps.some(gap => gap.reason === vector.gap));
        assert.equal(result.facts.length, left.length + right.length);
      } else {
        assert.equal(result.policyVersion, decisionVectors.policyVersion);
        assert.deepEqual(result.decision.facts, [...left, ...right].map(fact => fact.id).sort());
        assert.equal(result.decision.action, vector.action);
      }
    }
  });
}

test('every activity with a policy has an independent advice vector and the exported table is immutable', () => {
  const enabled = Object.entries(policyTable.criteria).filter(([, entry]) => entry.kind === 'activity').map(([name]) => name);
  assert.deepEqual([...new Set(decisionVectors.advice.map(vector => vector.activity))].sort(), enabled.sort());
  assert.ok(Object.isFrozen(policyTable.criteria.travel.rules[0].anyOf[0]));
});

test('absent, mismatched and unscoped approvals preserve facts and suppress the decision', async () => {
  const unrelated = approve('umbrella');
  const unapproved = createDecisionEvaluator();
  const wrongVersion = createDecisionEvaluator({
    approval: { policyVersion: 'assistant-policy-0', scope: 'conformance', criteria: ['temperature'] },
  });
  const wrongScope = createDecisionEvaluator({
    approval: { policyVersion: 'assistant-policy-1', scope: 'production', criteria: ['temperature'] },
  });
  for (const decide of [unapproved, wrongVersion, unrelated, wrongScope]) {
    const result = await setup({ decide }).compare_locations({
      language: 'en', time, places, criterion: 'temperature', direction: 'higher',
    });
    assert.equal(result.status, 'partial');
    assert.equal(result.policyVersion, policyTable.version);
    assert.deepEqual(result.decision, { kind: 'abstain', action: 'abstain', reasons: ['approval_missing'] });
    assert.equal(result.facts.length, 2);
  }
});

test('captures one clock value and starts bounded fan-out only after every site resolves', async () => {
  const ids = ['site_one', 'site_two', 'site_three', 'site_four', 'site_five'];
  const pendingLocations = new Map();
  const pendingReads = new Map();
  let clocks = 0;
  const assistant = setup({
    clock: () => { clocks++; return requestAt; },
    resolve: place => new Promise(resolve => pendingLocations.set(place.name, resolve)),
    readWeather: request => new Promise(resolve => pendingReads.set(request.site.id, () => {
      assert.equal(request.requestAt, requestAt);
      assert.equal(request.site.window.from, requestAt);
      resolve({ facts: [sample(request.site.id, 'temperature', 10, 'C', {
        basis: 'observed', from: requestAt, until: requestAt, observedAt: requestAt,
      })] });
    })),
    decide: approve('temperature'),
  });
  const response = assistant.compare_locations({
    language: 'en', time: { kind: 'now' }, places: ids.map(name => ({ name })),
    criterion: 'temperature', direction: 'higher',
  });
  for (const id of ids.slice(0, -1)) pendingLocations.get(id)({ status: 'ok', site: site(id, 'Asia/Seoul') });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(pendingReads.size, 0);
  pendingLocations.get(ids[4])({ status: 'ok', site: site(ids[4], 'America/New_York') });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(pendingReads.size, 5);
  pendingReads.forEach(finish => finish());
  const result = await response;
  assert.equal(clocks, 1);
  assert.equal(result.status, 'ok');
  assert.equal(result.decision.kind, 'tie');
});

test('unresolved place and indexed fold clarification stop comparison before weather reads', async () => {
  let reads = 0;
  const compare = { language: 'en', places, criterion: 'temperature', direction: 'higher',
    time: { kind: 'civil', day: '2026-11-01', clock: '01:00' } };
  const expiresAt = '2026-11-02T00:00:00Z';
  const base = {
    clock: () => '2026-10-31T12:00:00Z',
    readWeather: () => { reads++; return {}; },
  };
  const fold = await setup({
    ...base,
    resolve: place => ({ status: 'ok', site: { ...(place.name === seoul.id ? seoul : newYork), expiresAt } }),
  }).compare_locations(compare);
  assert.equal(fold.status, 'needs_time');
  assert.equal(fold.timeChoices[0].inputIndex, 1);
  assert.equal(fold.timeChoices[0].options[1].at, '2026-11-01T01:00:00-05:00');
  const location = await setup({
    ...base,
    resolve: place => place.name === newYork.id ? { status: 'needs_location', reason: 'ambiguous' }
      : { status: 'ok', site: { ...seoul, expiresAt } },
  }).compare_locations(compare);
  assert.equal(location.status, 'needs_location');
  assert.equal(reads, 0);
});

test('invalid civil and absolute intervals reject before the reader', async () => {
  const assistant = setup({ readWeather: () => assert.fail('invalid time reached weather reader') });
  for (const time of [
    { kind: 'interval', from: until, until: from },
    { kind: 'civil', day: '2026-04-31' },
    { kind: 'civil', day: 'today', endClock: '18:00' },
    { kind: 'civil', day: 'today', fold: 'later' },
    { kind: 'civil', day: 'today', clock: '18:00', fold: 'earlier' },
    { kind: 'civil', day: 'tomorrow', endDay: 'today' },
    { kind: 'civil', day: 'today', clock: '18:00', endDay: 'today', endClock: '18:00' },
  ]) {
    await assert.rejects(assistant.get_weather({ language: 'en', time, place: places[0], view: 'hourly' }),
      error => error.name === 'ContractError' && error.boundary === 'request');
  }
});

test('rejected provider read retains the other destination and omits error text', async () => {
  const result = await setup({
    decide: approve('temperature'),
    readWeather: async ({ site }) => {
      if (site.id === newYork.id) throw new Error('private-target-latitude');
      return { facts: [sample(site.id, 'temperature', 14, 'C')] };
    },
  }).compare_locations({ language: 'en', places, time, criterion: 'temperature', direction: 'higher' });
  assert.equal(result.status, 'partial');
  assert.equal(result.facts.length, 1);
  assert.equal(result.facts[0].site, seoul.id);
  assert.equal(result.decision.kind, 'abstain');
  assert.ok(result.gaps.some(gap => gap.site === newYork.id && gap.reason === 'provider_unavailable'));
  assert.doesNotMatch(JSON.stringify(result), /private-target-latitude/);
});

test('approximate terrain with complete weather cannot win a hiking comparison', async () => {
  const result = await setup({
    decide: approve('hiking'),
    resolve: place => ({ status: 'ok', site: place.name === seoul.id ? seoul : {
      ...newYork, resolution: 'nearby', limitations: ['Lowland station'],
    } }),
    readWeather: ({ site }) => ({ facts: fixtureFacts(site.id, 'outdoor', {}) }),
  }).compare_locations({ language: 'en', places, time, criterion: 'hiking' });
  assert.equal(result.status, 'partial');
  assert.equal(result.decision.kind, 'abstain');
  assert.deepEqual(result.decision.reasons, ['unsuitable_terrain']);
  assert.equal(result.places[1].limitations[0], 'Lowland station');
  assert.equal(result.facts.length, 8);
});

test('a genuinely optional gap preserves a decision and a mandatory warning gap blocks one', async () => {
  for (const field of ['uv', 'warning']) {
    const result = await setup({
      decide: approve('travel'),
      readWeather: ({ site }) => ({
        facts: fixtureFacts(site.id, 'outdoor', {}),
        gaps: [{ site: site.id, field, reason: 'provider_unavailable', essential: false }],
      }),
    }).get_activity_advice({ language: 'en', place: places[0], time, activity: 'travel' });
    assert.equal(result.status, 'partial');
    assert.equal(result.decision.kind, field === 'uv' ? 'recommend' : 'abstain');
    if (field === 'warning') {
      assert.equal(result.gaps.length, 1);
      assert.equal(result.gaps[0].essential, true);
    }
  }
});

test('a single observed instant is compared only while fresh and with bounded sample skew', async () => {
  const now = { kind: 'now' };
  const baseObservation = '2026-04-15T03:50:00Z';
  for (const entry of [
    { stamp: '2026-04-15T03:20:00Z', status: 'ok' },
    { stamp: '2026-04-15T03:19:59Z', status: 'partial', gap: 'coverage_mismatch' },
    { stamp: '2026-04-15T02:29:59Z', status: 'partial', gap: 'expired' },
  ]) {
    const result = await setup({
      decide: approve('temperature'),
      readWeather: ({ site }) => {
        const stamp = site.id === seoul.id ? baseObservation : entry.stamp;
        return { facts: [sample(site.id, 'temperature', site.id === seoul.id ? 20 : 10, 'C', {
          basis: 'observed', from: stamp, until: stamp, observedAt: stamp,
        })] };
      },
    }).compare_locations({ language: 'en', places, time: now, criterion: 'temperature', direction: 'higher' });
    assert.equal(result.status, entry.status);
    assert.equal(result.facts.length, 2);
    if (entry.gap) assert.ok(result.gaps.some(gap => gap.reason === entry.gap));
    else {
      assert.equal(result.decision.site, seoul.id);
      assert.deepEqual(result.places.map(site => site.window.from), [requestAt, requestAt]);
      assert.deepEqual(result.facts.map(fact => fact.observedAt), [baseObservation, entry.stamp]);
    }
  }
});

test('DST weekend comparison preserves both windows and refuses unequal elapsed durations', async () => {
  const requestAt = '2026-03-06T12:00:00Z';
  const expiresAt = '2026-03-09T12:00:00Z';
  const result = await setup({
    clock: () => requestAt,
    resolve: place => ({ status: 'ok', site: { ...(place.name === seoul.id ? seoul : newYork), expiresAt } }),
    decide: approve('precipitation'),
    readWeather: ({ site }) => ({ facts: [sample(site.id, 'precipitation_amount', 0, 'mm', {
      from: site.window.from, until: site.window.until, coverage: 'period',
      issuedAt: requestAt, retrievedAt: requestAt, expiresAt,
    })] }),
  }).compare_locations({ language: 'en', places, time: { kind: 'civil', day: 'weekend' },
    criterion: 'precipitation', direction: 'lower' });
  assert.equal(result.status, 'partial');
  assert.deepEqual(result.places.map(({ window }) => (Date.parse(window.until) - Date.parse(window.from)) / 3600000), [48, 47]);
  assert.equal(result.facts.length, 2);
  assert.deepEqual(result.decision.reasons, ['coverage_mismatch']);
});

test('equal-duration windows require like accumulation periods and complete coverage', async () => {
  const end = '2026-04-15T07:00:00Z';
  const args = { language: 'en', places, time: { kind: 'interval', from, until: end },
    criterion: 'precipitation', direction: 'lower' };
  const matches = (id, amount) => [
    sample(id, 'precipitation_amount', amount, 'mm', { coverage: 'period', until }),
    sample(id, 'precipitation_amount', amount, 'mm', { id: id + '_second', coverage: 'period', from: until, until: end }),
  ];
  for (const [mode, expected] of [['matched', 'recommend'], ['hole', 'abstain'], ['aggregate', 'abstain']]) {
    const result = await setup({
      decide: approve('precipitation'),
      readWeather: ({ site }) => ({
        facts: site.id === seoul.id ? matches(site.id, 0) : mode === 'matched' ? matches(site.id, 2)
          : mode === 'hole' ? matches(site.id, 2).slice(0, 1)
            : [sample(site.id, 'precipitation_amount', 4, 'mm', { coverage: 'period', until: end })],
      }),
    }).compare_locations(args);
    assert.equal(result.decision.kind, expected);
    if (expected === 'recommend') assert.equal(result.decision.site, seoul.id);
    else assert.ok(result.gaps.some(gap => gap.reason === 'coverage_mismatch'));
  }
});

test('required facts need source time and credit even if they have a valid expiry', async () => {
  for (const [field, reason] of [['credit', 'approval_missing'], ['issuedAt', 'unknown_issue']]) {
    const result = await setup({
      decide: approve('temperature'),
      readWeather: ({ site }) => {
        const fact = sample(site.id, 'temperature', 20, 'C');
        if (site.id === seoul.id) delete fact[field];
        return { facts: [fact] };
      },
    }).compare_locations({ language: 'en', places, time, criterion: 'temperature', direction: 'higher' });
    assert.equal(result.status, 'partial');
    assert.equal(result.decision.kind, 'abstain');
    assert.equal(result.facts.length, 2);
    assert.ok(result.gaps.some(gap => gap.reason === reason && gap.site === seoul.id));
  }
});

test('beyond-policy horizons and unsupported activities keep only the weather evidence', async () => {
  const later = { kind: 'civil', day: '2026-04-20', clock: '15:00' };
  const result = await setup({
    decide: approve('hiking'),
    resolve: () => ({ status: 'ok', site: { ...seoul, expiresAt: '2026-04-21T00:00:00Z' } }),
    readWeather: ({ site }) => ({
      facts: fixtureFacts(site.id, 'outdoor', {}).map(fact => ({
        ...fact, from: site.window.from, until: fact.coverage === 'period' ? site.window.until : site.window.from,
        expiresAt: '2026-04-21T00:00:00Z',
      })),
    }),
  }).get_activity_advice({ language: 'en', place: places[0], time: later, activity: 'hiking' });
  assert.equal(result.decision.kind, 'abstain');
  assert.equal(result.gaps[0].reason, 'coverage_mismatch');
  const unavailable = await setup({ decide: approve('car_wash') }).get_activity_advice({
    language: 'en', place: places[0], time, activity: 'car_wash',
  });
  assert.equal(unavailable.decision.kind, 'abstain');
  assert.equal(unavailable.gaps[0].reason, 'approval_missing');
});

test('a tied subset cannot be reported as a winner or a tie of all candidates', async () => {
  const london = site('london_01', 'Europe/London');
  const all = [seoul, newYork, london];
  const result = await setup({
    decide: approve('temperature'),
    resolve: place => ({ status: 'ok', site: all.find(site => site.id === place.name) }),
    readWeather: ({ site }) => ({
      facts: [sample(site.id, 'temperature', site.id === london.id ? 10 : 20, 'C')],
    }),
  }).compare_locations({ language: 'en', places: all.map(site => ({ name: site.id })), time,
    criterion: 'temperature', direction: 'higher' });
  assert.equal(result.status, 'partial');
  assert.deepEqual(result.decision, { kind: 'abstain', action: 'abstain', reasons: ['insufficient'] });
  assert.equal(result.facts.length, 3);
});

test('total weather unavailability supplies gaps and an abstention without facts', async () => {
  const result = await setup({
    decide: approve('temperature'),
    readWeather: ({ site }) => ({ gaps: [{ reason: 'offline', site: site.id }] }),
  }).compare_locations({ language: 'en', places, time, criterion: 'temperature', direction: 'higher' });
  assert.equal(result.status, 'unavailable');
  assert.equal(result.decision.kind, 'abstain');
  assert.equal(result.facts, undefined);
  assert.deepEqual(result.gaps.map(gap => gap.site), places.map(place => place.name));
});
