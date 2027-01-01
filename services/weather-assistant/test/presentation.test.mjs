import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import * as api from '../dist/index.js';

const links = JSON.parse(readFileSync(new URL('../fixtures/presentation-links.json', import.meta.url)));
const catalog = [{ id: 'seoul', lat: 37.567, lon: 126.978 }];
const at = '2026-04-15T04:00:00Z';
const until = '2026-04-15T05:00:00Z';
const site = {
  id: 'seoul_01', label: 'Seoul', zone: 'Asia/Seoul', resolution: 'exact', ref: 'seoul_ref', expiresAt: until,
};
const window = { zone: site.zone, localDate: '2026-04-15', endLocalDate: '2026-04-15', from: at, until };
const request = { language: 'en', place: { name: 'Seoul' }, time: { kind: 'interval', from: at, until } };
const forecast = {
  id: 'forecast_01', site: site.id, metric: 'temperature', value: 0, unit: 'C', source: 'KMA',
  basis: 'forecast', coverage: 'period', from: at, until, issuedAt: at,
  retrievedAt: at, expiresAt: until,
};
const languages = ['en', 'es', 'ja', 'de', 'pt', 'fr', 'ko'];

function assistant(target, overrides = {}, presentation = {}) {
  return api.createWeatherAssistant({
    clock: () => at,
    resolve: () => ({ status: 'ok', site, target, publicPreview: 'https://link.todayweather.ai/place/seoul' }),
    resolveTime: () => ({ status: 'ok', window }),
    readWeather: ({ query }) => ({
      facts: [query.name === 'get_air_quality' ? { ...forecast, metric: 'pm25', unit: 'µg/m³' } : forecast],
    }),
    ...api.createPresentation({ catalog, approvedPublicPoint: ({ lat, lon }) => lat === 0 && lon === 0, ...presentation }),
    ...overrides,
  });
}

test('supported languages cover every typed phrase and give useful text without detail metadata', () => {
  const keys = dict => Object.keys(dict).sort();
  const baseline = api.presentationCatalogs.en;
  for (const language of languages) {
    const phrases = api.presentationCatalogs[language];
    for (const [category, dictionary] of Object.entries(phrases)) {
      if (typeof dictionary !== 'object') continue;
      assert.deepEqual(keys(dictionary), keys(baseline[category]), category + ' ' + language);
      assert.ok(Object.values(dictionary).every(text => text.trim().length > 0));
    }
    assert.deepEqual(keys(phrases.reasons), [...api.reasonIds].sort());
    assert.deepEqual(keys(phrases.actions), [...api.actionCodes].sort());
    assert.deepEqual(keys(phrases.metrics), [...api.factMetrics].sort());
    assert.deepEqual(keys(phrases.statuses), [...api.statuses].sort());

    for (const reason of api.gapReasons) {
      const summary = api.formatWeatherResult({
        language, status: 'unavailable', gaps: [{ reason }], contractVersion: '1.0', policyVersion: 'reference-1',
      });
      assert.ok(summary.includes(phrases.reasons[reason]), reason);
      assert.ok(!summary.includes(reason) || phrases.reasons[reason].includes(reason), reason);
    }

    const summary = api.formatWeatherResult({
      contractVersion: '1.0', language, policyVersion: 'test-1', status: 'partial',
      places: [{ ...site, window }],
      facts: [{ ...forecast, value: 32, unit: 'F' }],
      gaps: [{ reason: 'expired', field: 'wind', site: site.id }],
      decision: { kind: 'abstain', action: 'abstain', reasons: ['insufficient_weather'] },
      detailUrl: 'https://link.todayweather.ai/place/seoul',
    });
    for (const token of ['Seoul', '2026-04-15', 'Asia/Seoul', '32', '°F', 'KMA',
      phrases.metrics.wind, phrases.reasons.expired, phrases.actions.abstain]) assert.ok(summary.includes(token), summary);
    assert.ok(!summary.includes('https') && !summary.includes('undefined'));
  }
});

test('language fallback preserves region and explicit preferences win per dimension', () => {
  assert.deepEqual(api.resolvePresentationPreferences(['it-CH'], { speed: 'm/s' }, { temperature: 'F' }), {
    language: 'en', region: 'CH', units: { temperature: 'F', speed: 'm/s', precipitation: 'mm', air: 'airnow' },
  });
  assert.deepEqual(api.resolvePresentationPreferences(['de', 'en-US']).units, {
    temperature: 'F', speed: 'mph', precipitation: 'in', air: 'airnow',
  });
  assert.equal(api.resolvePresentationPreferences(['ko-US']).language, 'ko');
  assert.equal(api.resolvePresentationPreferences(['zh-TW']).region, 'TW');
});

for (const vector of links) {
  test(vector.name + ' produces a query-aware detail from the service', async () => {
    const result = await assistant(vector.target)[vector.operation]({ ...request, ...vector.selection });
    assert.equal(result.status, 'ok');
    assert.equal(result.detailUrl, vector.url);
    assert.ok(result.summary.includes(vector.operation === 'get_air_quality' ? 'PM2.5' : '0 °C'));
    assert.ok(!result.summary.includes(result.detailUrl));
    assert.equal(result.target, undefined);
  });
}

test('unverified destinations, unsupported tabs and unavailable weather omit the detail', async () => {
  for (const target of [
    { lat: 37.567, lon: 126.978, private: false, slug: 'unknown-id' },
    { lat: 1, lon: 2, private: false, slug: 'seoul' },
    { lat: 91, lon: 0, private: false },
    { lat: 1, lon: 2, private: false },
    { lat: 0, lon: 0, private: false, slug: 'seoul?name=alias-canary' },
  ]) {
    assert.equal((await assistant(target).get_weather({ ...request, view: 'daily' })).detailUrl, undefined);
  }
  assert.equal((await assistant(links[0].target).get_weather({ ...request, view: 'life' })).detailUrl, undefined);
  assert.equal((await assistant(links[0].target, { readWeather: () => ({ facts: [] }) })
    .get_weather({ ...request, view: 'daily' })).detailUrl, undefined);
});

test('private target labels, keys, coordinates and resolver previews remain internal', async () => {
  const privateSite = {
    ...site, label: 'saved-label-canary', id: 'saved-id-canary', ref: 'saved-ref-canary', expiresAt: until,
    limitations: ['saved-limit-canary'],
  };
  const target = { lat: 12.345, lon: 67.891, private: true, slug: 'seoul' };
  const result = await assistant(target, {
    resolve: () => ({ status: 'ok', site: privateSite, target, publicPreview: links[0].url }),
    readWeather: () => ({ facts: [{ ...forecast, id: 'saved-id-canary-fact', site: privateSite.id }] }),
  }).get_weather({ ...request, place: { ref: 'saved-ref-canary' }, view: 'hourly' });
  assert.equal(result.status, 'ok');
  assert.equal(result.detailUrl, undefined);
  assert.ok(result.summary.includes('Shared location'));
  assert.ok(!/saved-|12\.345|67\.891|target/.test(JSON.stringify(result)));

  const explicit = await assistant(links[0].target, { authorizePoint: () => true })
    .resolve_location({ language: 'en', place: { lat: 0, lon: 0, origin: 'explicit_share' } });
  assert.equal(explicit.detailUrl, undefined);
  assert.ok(explicit.summary.includes('Shared location'));
});

test('host preferences enter the reader and preserve explicit Fahrenheit including differences', async () => {
  let received;
  const nowWindow = { ...window, until: '2026-04-15T04:00:00.001Z' };
  const observed = { ...forecast, basis: 'observed', coverage: 'instant', from: at, until: at, observedAt: at, value: 0 };
  const prior = '2026-04-14T04:00:00Z';
  const apiInstance = assistant(links[0].target, {
    resolveTime: () => ({ status: 'ok', window: nowWindow }),
    readWeather: ({ query }) => {
      received = query.arguments.units;
      return { facts: [observed, { ...observed, id: 'yesterday_01', from: prior, until: prior, observedAt: prior, value: 2 }] };
    },
  }, { preferences: () => ({ region: 'CH', savedUnits: { temperature: 'C', precipitation: 'in' } }) });
  const result = await apiInstance.get_weather({
    ...request, language: 'ko', time: { kind: 'now' }, view: 'briefing', metrics: ['yesterday_delta'], units: { temperature: 'F' },
  });
  assert.deepEqual(received, { temperature: 'F', speed: 'km/h', precipitation: 'in', air: 'airnow' });
  assert.ok(result.facts.some(fact => fact.metric === 'yesterday_delta' && fact.value === -3.6 && fact.unit === 'F'));
  assert.match(result.summary, /-3\.6 °F/);
});

const extremaLabels = {
  en: ['Low', 'High'], es: ['Mínima', 'Máxima'], ja: ['最低', '最高'], de: ['Tiefstwert', 'Höchstwert'],
  pt: ['Mínima', 'Máxima'], fr: ['Minimale', 'Maximale'], ko: ['최저', '최고'],
};

test('a week of local daily lows and highs fits in all seven text-only answers', async () => {
  const daily = [];
  for (let day = 15; day < 22; day++) {
    const from = '2026-04-' + (day - 1) + 'T15:00:00Z';
    const until = '2026-04-' + day + 'T15:00:00Z';
    daily.push(
      { ...forecast, id: 'day_min_' + day, coverage: 'aggregate', statistic: 'min', value: day - 20, from, until },
      { ...forecast, id: 'day_max_' + day, coverage: 'aggregate', statistic: 'max', value: day + 5, from, until },
    );
  }
  const weeklyWindow = {
    ...window, from: daily[0].from, until: daily.at(-1).until, endLocalDate: '2026-04-21',
  };
  const weekly = assistant(links[1].target, {
    resolveTime: () => ({ status: 'ok', window: weeklyWindow }),
    readWeather: () => ({ facts: daily }),
  });
  for (const language of languages) {
    const [low, high] = extremaLabels[language];
    const result = await weekly.get_weather({
      ...request, language, view: 'daily', metrics: ['temperature'],
      time: { kind: 'interval', from: weeklyWindow.from, until: weeklyWindow.until },
    });
    const { summary } = result;
    assert.equal(result.status, 'ok');
    assert.equal(result.facts.length, 14);
    assert.ok(summary.length <= 2048);
    for (let day = 15; day < 22; day++) {
      assert.ok(summary.includes('2026-04-' + day + ' · ' + low + ' ' + (day - 20) + ' °C'), summary);
      assert.ok(summary.includes(high + ' ' + (day + 5) + ' °C'), summary);
    }
    const onlyLow = api.formatWeatherResult({ ...result, facts: [daily[0]] });
    assert.ok(onlyLow.includes(low + ' -5 °C') && !onlyLow.includes(high), onlyLow);
  }
});

test('private display references cannot be used for another lookup', async () => {
  const privateWeather = assistant({ ...links[0].target, private: true });
  const first = await privateWeather.resolve_location({ language: 'en', place: request.place });
  const fresh = assistant(links[0].target, { resolve: () => assert.fail('private display reference reached the resolver') });
  const reused = await fresh.resolve_location({ language: 'en', place: { ref: first.places[0].ref } });
  assert.equal(reused.status, 'needs_location');
  assert.deepEqual(reused.gaps, [{ reason: 'expired_ref' }]);
});

test('the requested window displays its explicit time zone', () => {
  const summary = api.formatWeatherResult({
    contractVersion: '1.0', policyVersion: 'test-1', language: 'en', status: 'ok',
    places: [{ ...site, window: { ...window, zone: 'UTC' } }],
  });
  assert.ok(summary.includes('UTC · 2026-04-15 04:00:00+00:00'));
  assert.ok(!summary.includes('13:00:00'));
});

test('custom detail hooks cannot publish invalid hosts, schemes or display-data queries', async () => {
  for (const url of [
    'http://link.todayweather.ai/place/seoul',
    'https://app.todayweather.ai/place/seoul',
    'https://link.todayweather.ai@other.test/place/seoul',
    'https://link.todayweather.ai/place/seoul?name=private-label-canary',
    'https://link.todayweather.ai/loc?lat=91&lon=0',
    'https://link.todayweather.ai/loc?lat=0&lon=0',
    'https://link.todayweather.ai/place/seoul#private-label-canary',
  ]) {
    const result = await assistant(links[0].target, { detailUrl: () => ({ url }) })
      .get_weather({ ...request, view: 'hourly' });
    assert.equal(result.status, 'ok');
    assert.equal(result.detailUrl, undefined);
    assert.ok(!JSON.stringify(result).includes('private-label-canary'));
  }
});
