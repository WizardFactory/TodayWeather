import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import {
  actionCodes, airStandards, createWeatherAssistant, operationNames, parseCall, parseResult, reasonIds, wireSchema,
} from '../dist/index.js';

const vectors = JSON.parse(readFileSync(new URL('../fixtures/contracts.json', import.meta.url), 'utf8'));
const fixture = id => structuredClone(vectors.find(vector => vector.id === id));
const at = '2026-04-15T04:00:00Z';

test('all six operations publish valid JSON Schema inputs and results from the same registry', () => {
  const ajv = new Ajv2020({ strict: true, strictRequired: false });
  addFormats(ajv);
  const validate = ajv.compile(JSON.parse(JSON.stringify(wireSchema)));
  const covered = new Set();
  for (const vector of vectors) {
    const call = parseCall(vector.request);
    assert.ok(validate(vector.request), vector.id);
    assert.ok(validate(vector.response), vector.id);
    assert.deepEqual(parseResult(vector.response, { call, at: vector.requestAt }), vector.response);
    covered.add(call.name);
  }
  assert.deepEqual([...covered].sort(), [...operationNames].sort());
  assert.deepEqual(airStandards, ['airkorea', 'airkorea_who', 'aqicn', 'airnow']);
  assert.deepEqual(actionCodes, [
    'bring_umbrella', 'consider_umbrella', 'low_need', 'warmer_layers', 'lighter_layers',
    'proceed', 'reconsider', 'avoid', 'abstain',
  ]);
  for (const reason of [
    'unknown_issue', 'unknown_observation', 'missing_validity', 'approval_missing',
    'unsuitable_terrain', 'direction_required', 'time_gap', 'time_fold', 'time_choices',
  ]) assert.ok(reasonIds.includes(reason), reason);
});

test('seven supported languages carry through valid lookup requests', () => {
  for (const language of ['en', 'es', 'ja', 'de', 'pt', 'fr', 'ko']) {
    const request = fixture('resolved-public-city').request;
    request.arguments.language = language;
    assert.equal(parseCall(request).arguments.language, language);
  }
});

const invalidCalls = [
  ['reference with a name', args => { args.place.ref = 'candidate_1'; }],
  ['incomplete point', args => { args.place = { lat: 0, origin: 'explicit_share' }; }],
  ['out of bounds point', args => { args.place = { lat: 120, lon: 0, origin: 'public_point' }; }],
  ['nonfinite point', args => { args.place = { lat: 0, lon: Infinity, origin: 'public_point' }; }],
  ['numeric point masquerading as name', args => { args.place.name = '0, 1'; }],
  ['full URL in name', args => { args.place.name = 'https://example.test/weather'; }],
  ['URL field', args => { args.url = 'https://example.test/weather'; }],
  ['device identifier', args => { args.deviceId = 'device_123'; }],
  ['caller sharing assertion', args => { args.place.consent = true; }],
  ['caller supplied evidence', args => { args.facts = []; }],
  ['end clock without end day', args => { delete args.time.endDay; }],
  ['fold without a clock', args => { delete args.time.clock; args.time.fold = 'later'; }],
  ['fold on ordinary civil time', args => { args.time.zone = 'Asia/Seoul'; args.time.fold = 'later'; }],
  ['reversed civil interval', args => { args.time.endDay = '2026-04-14'; }],
  ['unrecognized IANA zone', args => { args.time.zone = 'Mars/Olympus'; }],
  ['invalid civil date', args => { args.time.day = '2026-02-30'; }],
  ['reversed absolute interval', args => {
    args.time = { kind: 'interval', from: '2026-04-15T07:00:00Z', until: '2026-04-15T06:00:00Z' };
  }],
  ['empty tuning', args => { args.units = {}; }],
  ['UI grade alias', args => { args.units = { air: 'who' }; }],
  ['unknown locale', args => { args.language = 'it'; }],
];
for (const [name, mutate] of invalidCalls) {
  test('request rejects ' + name + ' before calling a dependency', async () => {
    const { request } = fixture('gap');
    mutate(request.arguments);
    const unexpected = () => assert.fail('an upstream dependency received invalid input');
    const assistant = createWeatherAssistant({
      clock: unexpected, resolve: unexpected, resolveTime: unexpected, readWeather: unexpected,
    });
    await assert.rejects(assistant.execute(request), { name: 'ContractError', boundary: 'request' });
  });
}

const invalidResults = [
  ['partial success without its window', 'gap', result => { delete result.places[0].window; }],
  ['wrong local day', 'gap', result => { result.places[0].window.localDate = '2026-04-14'; }],
  ['different requested interval', 'gap', result => { result.places[0].window.from = '2026-04-15T04:00:00Z'; }],
  ['missing location reference expiry', 'resolved-public-city', result => { delete result.places[0].expiresAt; }],
  ['reference capability', 'resolved-public-city', result => { result.places[0].token = 'secret123'; }],
  ['native-only handle', 'resolved-public-city', result => { result.nativeDestination = 'saved_home'; }],
  ['multi-site choice without its index', 'ambiguous', result => { delete result.choices[0].inputIndex; }],
  ['wrong choice input', 'ambiguous', result => { result.choices[0].inputIndex = 1; }],
  ['unsafe host', 'gap', result => { result.detailUrl = 'https://app.todayweather.ai/place/suwon'; }],
  ['host confusion', 'gap', result => { result.detailUrl = 'https://link.todayweather.ai@host.test/place/suwon'; }],
  ['noncanonical path', 'gap', result => { result.detailUrl = 'https://link.todayweather.ai/place/../open'; }],
  ['unapproved coordinate preview', 'gap', result => { result.detailUrl = 'https://link.todayweather.ai/loc?lat=0&lon=0'; }],
  ['device data in preview query', 'gap', result => { result.detailUrl = 'https://link.todayweather.ai/place/suwon?device=42'; }],
  ['host credentials in preview', 'gap', result => { result.detailUrl = 'https://private@link.todayweather.ai/place/suwon'; }],
  ['probability masquerading as a type', 'gap', result => { result.facts[0].value = 0; }],
  ['unknown metric', 'gap', result => { result.facts[0].metric = 'arbitrary'; }],
  ['unverified freshness bound', 'gap', result => { delete result.facts[0].expiresAt; }],
  ['expired fact at equality', 'gap', result => { result.facts[0].expiresAt = at; }],
  ['fact from a different site', 'gap', result => { result.facts[0].site = 'other_01'; }],
  ['invalid fact span', 'gap', result => { result.facts[0].until = result.facts[0].from; }],
  ['wrong fact coverage', 'gap', result => { result.facts[0].coverage = 'instant'; }],
  ['unknown issue without a typed gap', 'gap', result => { delete result.facts[0].issuedAt; }],
  ['unknown observation without a typed gap', 'zero-pm25', result => { delete result.facts[0].observedAt; }],
  ['unsupported with facts', 'gap', result => { result.status = 'unsupported'; }],
  ['missing advice action', 'activity', result => { delete result.decision.action; }],
  ['unknown advice action', 'activity', result => { result.decision.action = 'take_action'; }],
  ['unknown verdict', 'activity', result => { result.decision.kind = 'decide'; }],
  ['unknown reason phrase', 'activity', result => { result.decision.reasons = ['make_something_up']; }],
  ['decision missing supporting fact', 'activity', result => { result.decision.facts = ['lost_fact']; }],
  ['onset with a gap', 'gap', result => { result.precipitation.onsetAt = result.facts[0].from; }],
  ['dry diagnosis without complete dry coverage', 'gap', result => { result.precipitation = { state: 'dry' }; }],
  ['partial advice with an essential gap', 'activity', result => {
    result.status = 'partial';
    result.gaps = [{ reason: 'missing_field', site: result.places[0].id, field: 'wind' }];
  }],
];
for (const [name, id, mutate] of invalidResults) {
  test('result rejects ' + name, () => {
    const { request, response } = fixture(id);
    mutate(response);
    assert.throws(() => parseResult(response, { call: parseCall(request), at }), { name: 'ContractError' });
  });
}

test('only a nonessential typed gap allows a partial recommendation', () => {
  const { request, response } = fixture('activity');
  response.status = 'partial';
  response.gaps = [{ reason: 'missing_field', field: 'warning', essential: false }];
  assert.equal(parseResult(response, { call: parseCall(request), at }).decision.action, 'bring_umbrella');
});

test('a recommendation can never use a forecast row without its issue stamp', () => {
  const { request, response } = fixture('activity');
  const fact = response.facts[0];
  delete fact.issuedAt;
  response.status = 'partial';
  response.gaps = [{ reason: 'unknown_issue', field: fact.metric, site: fact.site, essential: false }];
  assert.throws(() => parseResult(response, { call: parseCall(request), at }), /timestamped evidence/);
});

test('unsupported answers may carry an abstention and typed reasons', () => {
  const { request, response } = fixture('activity');
  response.status = 'unsupported';
  response.gaps = [{ reason: 'approval_missing' }];
  response.decision = { kind: 'abstain', action: 'abstain', reasons: ['approval_missing'] };
  delete response.facts;
  assert.equal(parseResult(response, { call: parseCall(request), at }).decision.kind, 'abstain');
});

test('the full reference path executes each typed method with isolated dependencies', async () => {
  for (const vector of vectors) {
    const { name, arguments: args } = vector.request;
    const expected = vector.response;
    let reads = 0;
    const assistant = createWeatherAssistant({
      clock: () => vector.requestAt,
      resolve: (place, language) => {
        assert.equal(language, args.language);
        if (expected.choices) {
          return {
            status: 'needs_location', reason: 'ambiguous',
            choices: expected.choices.map(({ inputIndex, ...choice }) => choice),
          };
        }
        const index = name === 'compare_locations'
          ? args.places.findIndex(candidate => candidate.name === place.name) : 0;
        const { inputIndex, window, ...site } = expected.places[index];
        return { status: 'ok', site, publicPreview: expected.detailUrl };
      },
      resolveTime: (time, site) => {
        assert.deepEqual(time, args.time);
        return { status: 'ok', window: expected.places.find(place => place.id === site.id).window };
      },
      readWeather: input => {
        reads++;
        assert.equal(input.query.name, name);
        assert.equal(input.requestAt, vector.requestAt);
        const facts = expected.facts.filter(fact => fact.site === input.site.id);
        return { facts, gaps: facts.length ? [] : [{ reason: 'provider_unavailable' }] };
      },
      decide: () => {
        assert.equal(vector.id, 'activity');
        return { decision: expected.decision, policyVersion: expected.policyVersion };
      },
    });
    const result = await assistant[name](args);
    assert.equal(result.status, expected.status, vector.id);
    assert.deepEqual(result.places, expected.places, vector.id);
    assert.deepEqual(result.choices, expected.choices, vector.id);
    assert.deepEqual(result.facts, expected.facts, vector.id);
    assert.deepEqual(result.gaps, expected.gaps, vector.id);
    assert.deepEqual(result.decision, expected.decision, vector.id);
    assert.deepEqual(result.precipitation, expected.precipitation, vector.id);
    assert.equal(result.detailUrl, expected.detailUrl, vector.id);
    assert.equal(reads, expected.facts ? expected.places.length : 0, vector.id);
    assert.ok(result.summary.length, vector.id);
  }
});

test('compare_location choices report the original unresolved input indexes and do not read weather', async () => {
  const { request } = fixture('compare');
  const { choices } = fixture('ambiguous').response;
  const assistant = createWeatherAssistant({
    clock: () => at,
    resolve: (place) => {
      if (place.name === 'Seoul') {
        const { inputIndex: _index, ...site } = fixture('resolved-public-city').response.places[0];
        return { status: 'ok', site };
      }
      return {
        status: 'needs_location', reason: 'ambiguous',
        choices: choices.map(({ inputIndex: _index, ...choice }) => choice),
      };
    },
    resolveTime: () => assert.fail('time resolved before every place was selected'),
    readWeather: () => assert.fail('weather fetched before every place was selected'),
  });
  const result = await assistant.compare_locations(request.arguments);
  assert.equal(result.status, 'needs_location');
  assert.deepEqual(result.choices.map(choice => choice.inputIndex), [1, 1]);
});

test('missing PM2.5 does not fall back to AQI or a grade for another pollutant', async () => {
  const { request, response } = fixture('zero-pm25');
  const { window, inputIndex, ...site } = response.places[0];
  const assistant = createWeatherAssistant({
    clock: () => at,
    resolve: () => ({ status: 'ok', site }),
    resolveTime: () => ({ status: 'ok', window }),
    readWeather: () => ({ facts: [
      { ...response.facts[0], metric: 'aqi', unit: 'index', standard: 'airkorea' },
      { ...response.facts[0], metric: 'air_grade', pollutant: 'pm10', unit: 'grade', value: 1, standard: 'airkorea_who' },
    ] }),
  });
  const result = await assistant.get_air_quality(request.arguments);
  assert.equal(result.status, 'unavailable');
  assert.equal(result.facts, undefined);
  assert.deepEqual(result.gaps, [{ reason: 'missing_field', field: 'pm25', site: site.id }]);
});

test('numeric comparison cannot pick a winner without a direction or compatible per-site evidence', () => {
  const { request, response } = fixture('compare');
  request.arguments.criterion = 'temperature';
  response.status = 'ok';
  delete response.gaps;
  const [firstSite, secondSite] = response.places;
  const first = {
    ...response.facts[0], site: firstSite.id, metric: 'temperature', unit: 'C', value: 5,
  };
  const second = {
    ...first, id: 'temp_forecast2', site: secondSite.id, from: secondSite.window.from,
    until: secondSite.window.until, value: 7,
  };
  response.facts = [first, second];
  response.decision = {
    kind: 'recommend', site: secondSite.id, facts: [first.id, second.id], reasons: ['higher_value'],
  };
  assert.throws(() => parseResult(response, { call: parseCall(request), at }), /direction/);
  request.arguments.direction = 'higher';
  assert.equal(parseResult(response, { call: parseCall(request), at }).decision.site, secondSite.id);
  second.unit = 'F';
  assert.throws(() => parseResult(response, { call: parseCall(request), at }), /compatible/);
});

test('canonical coordinate destination is accepted only with an exact independently approved public preview', () => {
  const { request, response } = fixture('gap');
  const call = parseCall(request);
  response.detailUrl = 'https://link.todayweather.ai/loc?lat=37.267&lon=127.03&view=hourly';
  assert.throws(() => parseResult(response, { call, at }), /unapproved detail URL/);
  assert.equal(parseResult(response, { call, at, approvedPublicPointUrl: response.detailUrl }).detailUrl, response.detailUrl);
  response.detailUrl = 'https://link.todayweather.ai/loc?lat=91&lon=0';
  assert.throws(() => parseResult(response, { call, at, approvedPublicPointUrl: response.detailUrl }), /unapproved detail URL/);
});

const ny = {
  id: 'new_york', label: 'New York', resolution: 'exact', zone: 'America/New_York',
  ref: 'new_york_ref', expiresAt: '2026-11-01T07:00:00Z',
};
const fold = {
  zone: ny.zone, localDate: '2026-11-01', clock: '01:00',
  options: [
    { at: '2026-11-01T01:00:00-04:00', offset: '-04:00' },
    { at: '2026-11-01T01:00:00-05:00', offset: '-05:00' },
  ],
};
const nearFold = '2026-11-01T04:00:00Z';

test('a fold is a clarification with two offset-bearing choices before any weather read', async () => {
  const assistant = createWeatherAssistant({
    clock: () => nearFold,
    resolve: () => ({ status: 'ok', site: ny }),
    resolveTime: () => ({ status: 'needs_time', reason: 'time_fold', choices: fold }),
    readWeather: () => assert.fail('weather fetched during a fold clarification'),
  });
  const args = {
    language: 'en', place: { name: 'New York' },
    time: { kind: 'civil', day: '2026-11-01', clock: '01:00' },
  };
  const result = await assistant.get_precipitation(args);
  assert.equal(result.status, 'needs_time');
  assert.deepEqual(result.timeChoices, [{ ...fold, inputIndex: 0 }]);
  result.timeChoices[0].options[1].at = '2026-11-01T06:00:00Z';
  assert.throws(() => parseResult(result, { call: { name: 'get_precipitation', arguments: args }, at: nearFold }), /offset-bearing/);
});

test('a skipped DST clock cannot shift silently or reach the weather reader', async () => {
  const assistant = createWeatherAssistant({
    clock: () => '2026-03-08T04:00:00Z',
    resolve: () => ({ status: 'ok', site: ny }),
    resolveTime: () => ({
      status: 'ok',
      window: { zone: ny.zone, localDate: '2026-03-08', endLocalDate: '2026-03-08',
        from: '2026-03-08T07:30:00Z', until: '2026-03-08T08:30:00Z' },
    }),
    readWeather: () => assert.fail('invalid resolved time reached the reader'),
  });
  await assert.rejects(assistant.get_precipitation({
    language: 'en', place: { name: 'New York' }, time: { kind: 'civil', day: '2026-03-08', clock: '02:30' },
  }), /resolved window changed the requested local clock/i);
});

test('known weekend convention uses Saturday through Monday; an unknown convention asks for dates', async () => {
  const { response } = fixture('resolved-public-city');
  const site = response.places[0];
  delete site.inputIndex;
  const args = { language: 'en', place: { name: 'Suwon' }, time: { kind: 'civil', day: 'weekend' } };
  const weekend = {
    zone: site.zone, from: '2026-04-17T15:00:00Z', until: '2026-04-19T15:00:00Z',
    localDate: '2026-04-18', endLocalDate: '2026-04-19',
  };
  let reads = 0;
  let resolved = { status: 'needs_time', reason: 'weekend_convention' };
  const assistant = createWeatherAssistant({
    clock: () => at,
    resolve: () => ({ status: 'ok', site }),
    resolveTime: () => resolved,
    readWeather: () => { reads++; return { facts: [], gaps: [{ reason: 'provider_unavailable' }] }; },
  });
  assert.equal((await assistant.get_precipitation(args)).status, 'needs_time');
  assert.equal(reads, 0);
  resolved = { status: 'ok', window: weekend };
  assert.deepEqual((await assistant.get_precipitation(args)).places[0].window, weekend);
  assert.equal(reads, 1);
  resolved = {
    status: 'ok',
    window: { ...weekend, from: '2026-04-18T15:00:00Z', localDate: '2026-04-19' },
  };
  await assert.rejects(assistant.get_precipitation(args), /weekend window/i);
  assert.equal(reads, 1);
});

test('endDay alone is exclusive at midnight and the end is displayed using the final covered date', () => {
  const { response } = fixture('gap');
  const call = parseCall({
    name: 'get_precipitation',
    arguments: {
      language: 'ko', place: { name: 'Suwon' },
      time: { kind: 'civil', day: '2026-04-15', endDay: '2026-04-16' },
    },
  });
  response.places[0].window = {
    zone: 'Asia/Seoul', from: '2026-04-14T15:00:00Z', until: '2026-04-15T15:00:00Z',
    localDate: '2026-04-15', endLocalDate: '2026-04-15',
  };
  response.gaps = [
    { reason: 'gap', site: 'suwon_01', field: 'precipitation_type', from: '2026-04-14T15:00:00Z', until: '2026-04-15T06:00:00Z' },
    { reason: 'gap', site: 'suwon_01', field: 'precipitation_type', from: '2026-04-15T07:00:00Z', until: '2026-04-15T15:00:00Z' },
  ];
  assert.equal(parseResult(response, { call, at }).places[0].window.endLocalDate, '2026-04-15');
  response.places[0].window.until = '2026-04-15T16:00:00Z';
  response.places[0].window.endLocalDate = '2026-04-16';
  assert.throws(() => parseResult(response, { call, at }), /end changed the requested local clock/);
});
