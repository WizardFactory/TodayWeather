import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createWeatherReader } from '../dist/weather/index.js';

const w1 = JSON.parse(await readFile(
  new URL('../../../server/test/offline/fixtures/overseas-hourly-evidence.json', import.meta.url),
));
const at = '2026-11-01T04:31:00Z';
const site = {
  id: 'weather_test', ref: 'weather_ref', expiresAt: '2026-11-02T00:00:00Z',
  label: 'New York', zone: 'America/New_York', resolution: 'exact',
  window: {
    zone: 'America/New_York', localDate: '2026-11-01', endLocalDate: '2026-11-01',
    from: at, until: '2026-11-01T12:00:00Z',
  },
};
const request = {
  requestAt: at, target: { lat: 40.71, lon: -74.01, country: 'US', private: true }, site,
  query: { name: 'get_weather', arguments: { language: 'fr', time: { kind: 'interval', from: at, until: site.window.until }, view: 'hourly' } },
};
const approved = { dataUse: true, attribution: true };

test('reads fixed-origin VC wire hours independently and keeps signed zero, bounds and unknown issuance', async () => {
  const calls = [];
  const reader = createWeatherReader({
    approvals: { VC: approved },
    clock: () => at,
    fetch: async (url, init) => {
      calls.push([url, init]);
      return new Response(JSON.stringify(w1.default));
    },
  });
  const result = await reader(request);
  assert.equal(calls.length, 1);
  assert.equal(new URL(calls[0][0]).origin, 'https://todayweather.wizardfactory.net');
  assert.equal(new URL(calls[0][0]).pathname, '/weather/v000903/coord/40.71,-74.01');
  assert.equal(calls[0][1].cache, 'no-store');
  assert.equal(calls[0][1].redirect, 'error');
  assert.equal(calls[0][1].headers['Accept-Language'], 'fr');
  const temperatures = result.facts.filter(fact => fact.metric === 'temperature');
  assert.deepEqual(temperatures.slice(0, 2).map(({ from, value }) => [from, value]), [
    ['2026-11-01T05:00:00Z', 0], ['2026-11-01T06:00:00Z', -17.77777777777778],
  ]);
  const amount = result.facts.find(fact => fact.metric === 'precipitation_amount');
  assert.deepEqual([amount.from, amount.until, amount.value, amount.credit, amount.issuedAt], [
    '2026-11-01T04:00:00Z', '2026-11-01T05:00:00Z', 3.175, 'Visual Crossing', undefined,
  ]);
  assert.ok(result.gaps.some(gap => gap.reason === 'unknown_issue'));
  assert.ok(!result.facts.some(fact => fact.metric === 'precipitation_probability'));
});

test('weekly weather keeps labelled daily extrema on the 25-hour New York date', async () => {
  const reader = createWeatherReader({
    approvals: { VC: approved }, clock: () => at,
    fetch: async () => new Response(JSON.stringify(w1.default)),
  });
  const from = '2026-11-01T04:00:00Z';
  const until = '2026-11-03T05:00:00Z';
  const result = await reader({
    ...request,
    site: { ...site, window: { ...site.window, from, until, endLocalDate: '2026-11-03' } },
    query: { name: 'get_weather', arguments: { language: 'en', time: { kind: 'interval', from, until }, view: 'daily' } },
  });
  assert.deepEqual(result.facts.filter(fact => fact.metric === 'temperature').map(fact =>
    [fact.statistic, fact.value, fact.unit, fact.from, fact.until],
  ), [
    ['min', 10, 'C', from, '2026-11-02T05:00:00Z'],
    ['max', 22.8, 'C', from, '2026-11-02T05:00:00Z'],
  ]);
  assert.ok(result.gaps.some(gap => gap.field === 'temperature' && gap.reason === 'gap' &&
    gap.from === '2026-11-02T05:00:00Z' && gap.until === until));
});

const fixtures = JSON.parse(await readFile(new URL('../fixtures/weather-wire.json', import.meta.url)));
const krAt = '2026-12-31T04:00:00Z';
const krTarget = { lat: 37.5, lon: 127, country: 'KR', private: true, slug: 'private-weather-test' };
const krSite = {
  id: 'synthetic_site', ref: 'synthetic_ref', expiresAt: '2027-01-08T00:00:00Z',
  label: 'Synthetic location', zone: 'Asia/Seoul', resolution: 'exact',
};
const {
  korea, airForecast, pollenForecast, warnings, expected,
} = fixtures;

function queryFor(name, args) {
  return { name, arguments: { language: 'en', ...args } };
}

function windowFor(zone, from, until) {
  const local = instant => new Intl.DateTimeFormat('sv-SE', { timeZone: zone, dateStyle: 'short' }).format(new Date(instant));
  return { zone, localDate: local(from), endLocalDate: local(Date.parse(until) - 1), from, until };
}

function nowWindow(when, zone) {
  return windowFor(zone, when, new Date(Date.parse(when) + 1).toISOString());
}

function koreaRequest(query, from, until, requestAt = krAt) {
  const window = from && until ? windowFor(krSite.zone, from, until) : nowWindow(requestAt, krSite.zone);
  return { query, requestAt, target: krTarget, site: { ...krSite, window } };
}

function scopedReader(clock, wire, approvals, route = () => ({ available: false })) {
  const calls = [];
  const read = createWeatherReader({
    approvals, clock: typeof clock === 'string' ? () => clock : clock,
    fetch: async (url, init) => {
      const parsed = new URL(url);
      calls.push({ parsed, init });
      const path = parsed.pathname;
      const value = path.includes('/air-forecast') || path.includes('/pollen-forecast') || path.includes('/warnings')
        ? route(path) : wire;
      return value instanceof Response ? value : new Response(JSON.stringify(value));
    },
  });
  return { calls, read };
}

const { createWeatherAssistant } = await import('../dist/service.js');
const { parseResult, validateFact } = await import('../dist/validation.js');

function asAssistant(readWeather, input) {
  const { window, ...resolved } = input.site;
  return createWeatherAssistant({
    clock: () => input.requestAt,
    authorizePoint: () => true,
    resolve: () => ({ status: 'ok', site: resolved, target: input.target }),
    resolveTime: () => ({ status: 'ok', window }),
    readWeather,
  });
}

function fromAdapter(readWeather, input) {
  return asAssistant(readWeather, input).execute({
    name: input.query.name,
    arguments: { ...input.query.arguments, place: { name: 'Synthetic catalog point' } },
  });
}

const precipitationFrom = '2026-12-31T06:00:00Z';
const precipitationUntil = '2026-12-31T08:00:00Z';
const krPrecipitation = koreaRequest(queryFor('get_precipitation', {
  time: { kind: 'interval', from: precipitationFrom, until: precipitationUntil },
}), precipitationFrom, precipitationUntil);

test('Korea reads one-cycle PTY and bounded accumulation; a matching dry predecessor supports onset', async () => {
  const { calls, read } = scopedReader(krAt, korea, { KMA: approved });
  const result = await fromAdapter(read, krPrecipitation);
  assert.equal(calls.length, 1);
  assert.equal(result.precipitation.onsetAt, expected.koreaOnset);
  assert.ok(result.facts.some(fact => fact.metric === 'precipitation_amount' && fact.value === 1.2 &&
    fact.unit === 'mm' && fact.from === precipitationFrom && fact.until === '2026-12-31T07:00:00Z'));
  assert.ok(result.facts.every(fact => fact.credit === 'Korea Meteorological Administration'));
  assert.ok(!JSON.stringify(result).includes('private-weather-test'));
  assert.ok(!JSON.stringify(result).includes('"lat"'));
  assert.ok(!JSON.stringify(result).includes('"lon"'));
});

test('missing predecessor leaves first wet period and prevents an onset claim', async () => {
  const wire = { ...korea, shortest: korea.shortest.slice(1) };
  const { read } = scopedReader(krAt, wire, { KMA: approved });
  const answer = await fromAdapter(read, krPrecipitation);
  assert.deepEqual(answer.precipitation, { state: 'wet', firstWetAt: expected.koreaOnset });
});

test('explicit zero probability retains its hourly period and partial dry coverage never clears a day', async () => {
  const wire = { ...korea, shortest: korea.shortest.slice(0, 1) };
  const { read } = scopedReader(krAt, wire, { KMA: approved });
  const [from, dryUntil] = expected.koreaZeroProbabilityPeriod;
  const until = '2026-12-31T15:00:00Z';
  const input = koreaRequest(queryFor('get_precipitation', { time: { kind: 'interval', from, until } }), from, until);
  const answer = await fromAdapter(read, input);
  const zero = answer.facts.find(fact => fact.metric === 'precipitation_probability');
  assert.deepEqual([zero.value, zero.unit, zero.from, zero.until], [0, '%', from, dryUntil]);
  assert.equal(answer.precipitation.state, 'unknown');
  assert.ok(answer.gaps.some(gap => gap.reason === 'gap' && gap.from === dryUntil));
});

test('legacy three-hour chart and malformed one-hour amounts never yield one-hour facts', async () => {
  const wire = { ...korea, shortest: [{ ...korea.shortest[2], pty: undefined, rn1Hours: 3 }] };
  const { read } = scopedReader(krAt, wire, { KMA: approved });
  const result = await fromAdapter(read, krPrecipitation);
  assert.equal(result.status, 'unavailable');
  assert.equal(result.precipitation, undefined);
});

test('expiry at equality drops forecasts and keeps independent current temperature', async () => {
  const equality = '2026-12-31T06:00:00Z';
  const wire = {
    ...korea, shortestPubDate: '202612311200',
    shortest: korea.shortest.map(row => ({ ...row, pubDate: '202612311200' })),
  };
  const { read } = scopedReader(equality, wire, { KMA: approved });
  const result = await read({ ...krPrecipitation, requestAt: equality });
  assert.ok(!result.facts.some(fact => fact.metric === 'precipitation_type'));
  assert.ok(result.gaps.some(gap => gap.reason === 'expired' && gap.field === 'precipitation_type'));
  const now = koreaRequest(queryFor('get_weather', { time: { kind: 'now' }, view: 'briefing', metrics: ['temperature'] }),
    undefined, undefined, equality);
  const independent = await read(now);
  assert.equal(independent.facts.find(fact => fact.metric === 'temperature').value, 2.5);
});

test('weather units are requested and mislabeled temperature does not suppress valid wind', async () => {
  const { read, calls } = scopedReader(krAt, korea, { KMA: approved });
  const input = koreaRequest(queryFor('get_weather', {
    time: { kind: 'now' }, view: 'briefing', metrics: ['temperature', 'wind'], units: { temperature: 'F' },
  }));
  const result = await read(input);
  assert.equal(calls[0].parsed.searchParams.get('temperatureUnit'), 'F');
  assert.ok(result.gaps.some(gap => gap.reason === 'coverage_mismatch' && gap.field === 'temperature'));
  assert.deepEqual(result.facts.map(fact => [fact.metric, fact.value, fact.unit]), [['wind', 2, 'm/s']]);
});

test('yesterday temperature delta converts after subtraction and rejects an unmatched predecessor', async () => {
  const input = koreaRequest(queryFor('get_weather', {
    time: { kind: 'now' }, view: 'briefing', metrics: ['yesterday_delta'], units: { temperature: 'F' },
  }));
  const supported = scopedReader(krAt, korea, { KMA: approved });
  const first = await fromAdapter(supported.read, input);
  assert.equal(supported.calls[0].parsed.searchParams.get('temperatureUnit'), 'C');
  const difference = first.facts.find(fact => fact.metric === 'yesterday_delta');
  assert.deepEqual([difference.value, difference.unit], [expected.koreaDeltaF, 'F']);
  const wire = { ...korea, current: { ...korea.current, yesterday: { missing: true } } };
  const missing = scopedReader(krAt, wire, { KMA: approved });
  const result = await fromAdapter(missing.read, input);
  assert.ok(result.gaps.some(gap => gap.field === 'yesterday_delta'));
  assert.ok(result.facts.some(fact => fact.metric === 'temperature' && fact.value === 36.5));
});

test('weekly Korea retains ranges, independent life values, and the dates of omissions', async () => {
  const from = '2026-12-30T15:00:00Z';
  const until = '2027-01-04T15:00:00Z';
  const query = queryFor('get_weather', {
    time: { kind: 'interval', from, until }, view: 'daily', metrics: ['temperature', 'food_safety', 'uv', 'pollen'],
  });
  const input = koreaRequest(query, from, until);
  const modified = structuredClone(korea);
  modified.midData.dailyData[1].tmx = -2;
  modified.midData.dailyData[2].tmx = null;
  const { read } = scopedReader(krAt, modified, { KMA: approved, MFDS: approved });
  const result = await fromAdapter(read, input);
  assert.deepEqual(result.facts.filter(fact => fact.metric === 'temperature' && fact.from === from)
    .map(fact => fact.value), expected.koreaLowHighC);
  assert.ok(result.facts.some(fact => fact.metric === 'food_safety' && fact.value === 0 && fact.source === 'MFDS'));
  assert.ok(result.facts.some(fact => fact.metric === 'uv' && fact.from === '2026-12-31T15:00:00Z'));
  assert.ok(result.facts.some(fact => fact.metric === 'pollen' && fact.value === 'kma_pine_grade_0'));
  assert.ok(result.gaps.some(gap => gap.field === 'temperature' && gap.reason === 'coverage_mismatch'));
  assert.ok(result.gaps.some(gap => gap.field === 'temperature' && gap.reason === 'missing_field'));
  assert.ok(result.gaps.some(gap => gap.field === 'temperature' && gap.reason === 'gap'));
});

test('W1 qualified, invalid, legacy and fractional-offset wires retain the independent parity measurements', async t => {
  for (const [name, expectedAmount, expectedProbability] of [
    ['qualified', [3.175, 0], [35, 0]],
    ['mixedInvalid', [0], []],
    ['legacy', [], []],
    ['fractionalOffset', [0, 0, 0, 0, 0, 0], []],
  ]) await t.test(name, async () => {
    const body = w1[name];
    const target = { ...request.target, ...body.location };
    const zone = body.timezone.timezoneId;
    const evaluationAt = name === 'fractionalOffset' ? '2026-11-01T04:01:00Z' : at;
    const from = '2026-11-01T03:00:00Z';
    const until = '2026-11-01T13:00:00Z';
    const { read } = scopedReader(evaluationAt, body, { VC: approved });
    const result = await read({
      ...request, target, requestAt: evaluationAt,
      site: { ...site, zone, window: windowFor(zone, from, until) },
    });
    assert.deepEqual(result.facts.filter(fact => fact.metric === 'precipitation_amount').map(fact => fact.value), expectedAmount);
    assert.deepEqual(result.facts.filter(fact => fact.metric === 'precipitation_probability').map(fact => fact.value), expectedProbability);
    if (name === 'fractionalOffset') {
      assert.equal(result.facts.find(fact => fact.metric === 'temperature').from, '2026-11-01T04:15:00Z');
    }
    if (name === 'mixedInvalid') {
      assert.ok(result.gaps.some(gap => gap.reason === 'coverage_mismatch' && gap.field === 'precipitation_amount'));
      assert.deepEqual(result.facts.filter(fact => fact.metric === 'uv').map(fact => fact.value), [0]);
    }
    if (name === 'legacy') assert.equal(result.facts.length, 0);
  });
});

function overseasAir() {
  return {
    ...w1.default,
    airForecastAvailable: true,
    airInfo: {
      source: 'google', attribution: 'Google Air Quality',
      last: { dataTime: '2026-11-01 00:00', pm25Value: 0, pm25Grade: 1, aqiValue: 40, aqiGrade: 1 },
    },
  };
}

const airRequest = {
  ...request,
  query: queryFor('get_air_quality', {
    time: { kind: 'interval', from: site.window.from, until: site.window.until }, pollutant: 'pm25',
  }),
};

test('air forecast is fetched once only when advertised and relevant; loss preserves the current zero', async () => {
  const body = overseasAir();
  const approvals = { VC: approved, google_air: approved };
  const { read, calls } = scopedReader(at, body, approvals);
  const result = await fromAdapter(read, airRequest);
  assert.deepEqual(result.facts.filter(fact => fact.metric === 'pm25').map(fact => [fact.basis, fact.value, fact.unit]),
    [['observed', 0, 'µg/m³']]);
  assert.ok(result.gaps.some(gap => gap.reason === 'provider_unavailable' && gap.field === 'pm25'));
  assert.equal(calls.length, 2);
  assert.ok(calls.every(call => call.init.cache === 'no-store' && call.init.headers['Cache-Control'] === 'no-store'));

  const unadvertised = scopedReader(at, { ...body, airForecastAvailable: false }, approvals);
  await unadvertised.read(airRequest);
  assert.equal(unadvertised.calls.length, 1);

  const current = scopedReader(at, body, approvals);
  await current.read({ ...airRequest, query: queryFor('get_air_quality', { time: { kind: 'now' }, pollutant: 'pm25' }) });
  assert.equal(current.calls.length, 1);

  const unrelated = scopedReader(at, body, approvals);
  await unrelated.read(request);
  assert.equal(unrelated.calls.length, 1);
});

test('PM2.5 and AQI do not substitute for each other and grades preserve the requested standard', async () => {
  const body = overseasAir();
  const approvals = { VC: approved, google_air: approved };
  const reading = scopedReader(at, body, approvals, () => airForecast);
  const result = await fromAdapter(reading.read, airRequest);
  assert.deepEqual(result.facts.filter(fact => fact.metric === 'pm25').map(fact => [fact.basis, fact.value, fact.credit]), [
    ['observed', 0, 'Google Air Quality'],
    ['forecast', 0, airForecast.attribution],
  ]);
  assert.ok(result.facts.filter(fact => fact.metric === 'air_grade')
    .every(fact => fact.standard === 'airkorea' && fact.pollutant === 'pm25'));
  assert.ok(result.gaps.some(gap => gap.reason === 'unknown_issue' && gap.field === 'pm25'));

  delete body.airInfo.last.pm25Value;
  const missing = scopedReader(at, body, approvals, () => ({
    ...airForecast, rows: [{ ...airForecast.rows[0], pollutants: { pm10: 15 } }],
  }));
  const answer = await fromAdapter(missing.read, airRequest);
  assert.equal(answer.status, 'unavailable');
  assert.equal(answer.facts, undefined);
  assert.ok(answer.gaps.some(gap => gap.field === 'pm25'));

  const aqi = scopedReader(at, overseasAir(), approvals, () => airForecast);
  const ownScale = await fromAdapter(aqi.read, {
    ...airRequest, query: queryFor('get_air_quality', { ...airRequest.query.arguments, pollutant: 'aqi' }),
  });
  assert.deepEqual(ownScale.facts.filter(fact => fact.metric === 'aqi').map(fact => fact.basis), ['observed']);
  assert.ok(ownScale.gaps.some(gap => gap.reason === 'coverage_mismatch' && gap.field === 'aqi'));
});

test('stored Korean AirKorea timings, station grades and observation expiry are independent', async () => {
  const from = '2026-12-31T07:00:00Z';
  const until = '2026-12-31T08:00:00Z';
  const input = koreaRequest(queryFor('get_air_quality', {
    time: { kind: 'interval', from, until }, pollutant: 'pm25',
  }), from, until);
  const { calls, read } = scopedReader(krAt, korea, { KMA: approved, airkorea: approved });
  const answer = await fromAdapter(read, input);
  assert.equal(calls.length, 1);
  assert.deepEqual(answer.facts.filter(fact => fact.metric === 'pm25').map(fact =>
    [fact.value, fact.basis, fact.issuedAt, fact.observedAt],
  ), [
    [0, 'observed', undefined, krAt],
    [12, 'forecast', '2026-12-31T00:00:00Z', undefined],
  ]);

  const end = '2026-12-31T12:00:00Z';
  const expired = scopedReader(end, korea, { KMA: approved, airkorea: approved });
  const bundle = await expired.read(input);
  assert.ok(bundle.gaps.some(gap => gap.reason === 'expired' && gap.field === 'pm25'));
  assert.ok(!bundle.facts.some(fact => fact.metric === 'pm25'));
});

test('pollen uses its UTC date, source-specific scale and credit; CAMS concentration is not a grade', async () => {
  const withCapability = { ...w1.default, pollenForecastAvailable: true };
  const input = {
    ...request, query: queryFor('get_weather', {
      view: 'life', metrics: ['pollen'], time: { kind: 'interval', from: site.window.from, until: site.window.until },
    }),
  };
  const approvedSources = { VC: approved, google_pollen: approved, cams_europe: approved };
  const { read, calls } = scopedReader(at, withCapability, approvedSources, () => pollenForecast);
  const result = await fromAdapter(read, input);
  const [fact] = result.facts;
  assert.deepEqual([fact.value, fact.unit, fact.credit, fact.from, fact.until], [
    'type_TREE_index_0', 'category', 'Google Maps', ...expected.googlePollenDay,
  ]);
  assert.equal(calls.length, 2);

  const otherRegion = scopedReader(at, withCapability, approvedSources, () => ({ ...pollenForecast, region: 'FR' }));
  assert.ok((await otherRegion.read(input)).gaps.some(gap => gap.reason === 'coverage_mismatch' && gap.field === 'pollen'));
  const cam = scopedReader(at, withCapability, approvedSources, () => ({
    ...pollenForecast, source: 'cams_europe', unit: 'grains/m3',
    attribution: 'Copernicus Atmosphere Monitoring Service', days: [{ dateLocal: '2026-11-01' }],
  }));
  const concentration = await cam.read(input);
  assert.equal(concentration.facts.length, 0);
  assert.ok(concentration.gaps.some(gap => gap.reason === 'coverage_mismatch' && gap.field === 'pollen'));
});

test('warning coverage is scoped, expires at equality and survives independent primary failure', async () => {
  const fr = {
    ...site, zone: 'Europe/Paris', window: nowWindow(at, 'Europe/Paris'),
  };
  const input = {
    ...request, target: { ...warnings.location, private: true }, site: fr,
    query: queryFor('get_weather', { view: 'briefing', metrics: ['temperature', 'warning'], time: { kind: 'now' } }),
  };
  const approvals = { VC: approved, 'meteo-france': approved };
  const { read, calls } = scopedReader(at, new Response('{}', { status: 404 }), approvals, () => warnings);
  const answer = await fromAdapter(read, input);
  assert.equal(answer.status, 'partial');
  const [alert] = answer.facts;
  assert.deepEqual([alert.value, alert.credit, alert.expiresAt], ['Vent', 'Météo-France', expected.warningExpiry]);
  assert.equal(calls.length, 2);
  assert.equal(calls.find(call => call.parsed.pathname.endsWith('/warnings')).parsed.pathname,
    '/weather/v000903/coord/48.8584,2.2945/warnings');

  const expiry = expected.warningExpiry;
  const expired = scopedReader(expiry, new Response('{}', { status: 404 }), approvals, () => warnings);
  const expiredBundle = await expired.read({
    ...input, requestAt: expiry, site: { ...fr, window: nowWindow(expiry, fr.zone) },
  });
  assert.ok(expiredBundle.gaps.some(gap => gap.reason === 'expired' && gap.field === 'warning'));

  const unsupported = scopedReader(krAt, korea, { KMA: approved });
  const noCoverage = await unsupported.read(koreaRequest(queryFor('get_weather', {
    view: 'briefing', metrics: ['warning'], time: { kind: 'now' },
  })));
  assert.ok(!noCoverage.facts.some(fact => fact.metric === 'warning'));
  assert.ok(noCoverage.gaps.some(gap => gap.field === 'warning' && gap.reason === 'missing_field'));
});

test('ranked text is bounded by local midnight while underlying fresh measurements remain usable', async () => {
  const requestAt = '2026-12-31T15:00:00Z';
  const publication = Date.parse('2026-12-31T14:55:00Z') / 1_000;
  const wire = {
    ...korea, currentPubDate: '202612312400',
    current: {
      date: '20261231', time: 24, t1h: 1,
      summary1st: 'Expired ranked text', summary1stMeta: { id: 'old-ranked', validFrom: publication, expiresAt: publication + 600 },
    },
  };
  const { read } = scopedReader(requestAt, wire, { KMA: approved });
  const answer = await fromAdapter(read,
    koreaRequest(queryFor('get_weather', { view: 'briefing', time: { kind: 'now' } }), undefined, undefined, requestAt));
  assert.ok(answer.gaps.some(gap => gap.reason === 'expired' && gap.field === 'ranked_summary'));
  assert.ok(answer.facts.some(fact => fact.metric === 'temperature' && fact.observedAt === requestAt));
  assert.ok(!JSON.stringify(answer).includes('Expired ranked text'));
});

test('source and transport gates deny an unresolved point and unapproved data use before I/O', async () => {
  const denied = scopedReader(at, w1.default, { VC: { dataUse: true, attribution: false } });
  assert.equal((await denied.read(request)).gaps[0].reason, 'approval_missing');
  assert.equal(denied.calls.length, 0);
  const missing = scopedReader(at, w1.default, { VC: approved });
  const { target: ignored, ...unresolved } = request;
  assert.equal((await missing.read(unresolved)).gaps[0].reason, 'unavailable_position');
  assert.equal(missing.calls.length, 0);
  const wrong = scopedReader(at, { ...w1.default, location: { lat: 40, lon: -74 } }, { VC: approved });
  assert.equal((await wrong.read(request)).gaps[0].reason, 'coverage_mismatch');
  assert.equal(wrong.calls.length, 1);

  const separate = scopedReader(at, overseasAir(), { VC: approved, google_air: { dataUse: false, attribution: true } });
  const bundle = await separate.read(airRequest);
  assert.equal(separate.calls.length, 1);
  assert.ok(bundle.gaps.some(gap => gap.reason === 'approval_missing' && gap.field === 'pm25'));
});

test('concurrent identical reads share an in-flight request and later reads fetch again', async () => {
  let unblock;
  const gate = new Promise(resolve => { unblock = resolve; });
  let calls = 0;
  const read = createWeatherReader({
    clock: () => at, approvals: { VC: approved },
    fetch: async () => {
      calls += 1;
      await gate;
      return new Response(JSON.stringify(w1.default), { headers: { 'Cache-Control': 'no-store' } });
    },
  });
  const pending = [read(request), read({ ...request, site: { ...site, id: 'second_site' } })];
  assert.equal(calls, 1);
  unblock();
  const [first, second] = await Promise.all(pending);
  assert.ok(first.facts.length);
  assert.ok(second.facts.every(fact => fact.site === 'second_site'));
  assert.notEqual(first.facts[0].id, second.facts[0].id);
  await read(request);
  assert.equal(calls, 2);
});

test('only transient primary failures retry, and redirect responses fail closed', async () => {
  const calls = [];
  const results = [new Response('{}', { status: 503 }), new Response(JSON.stringify(w1.default))];
  const read = createWeatherReader({
    clock: () => at, approvals: { VC: approved },
    fetch: async (url, init) => {
      calls.push([url, init]);
      return results.shift();
    },
  });
  assert.ok((await read(request)).facts.length);
  assert.equal(calls.length, 2);
  assert.ok(calls.every(([url, init]) => new URL(url).origin === 'https://todayweather.wizardfactory.net' &&
    init.credentials === 'omit' && init.redirect === 'error'));
  const redirected = scopedReader(at, Response.redirect('https://redirect.invalid/'), { VC: approved });
  assert.equal((await redirected.read(request)).gaps[0].reason, 'provider_unavailable');
  assert.equal(redirected.calls.length, 1);
});

test('a hung optional fetch is canceled and does not trigger a retry or remove observations', async () => {
  let attempts = 0;
  let optionalSignal;
  const read = createWeatherReader({
    clock: () => at, approvals: { VC: approved, google_air: approved }, timeoutMs: 50,
    fetch: async (url, init) => {
      attempts += 1;
      if (url.endsWith('/air-forecast')) {
        optionalSignal = init.signal;
        return new Promise(() => {});
      }
      return new Response(JSON.stringify(overseasAir()));
    },
  });
  const bundle = await read(airRequest);
  assert.equal(attempts, 2);
  assert.equal(optionalSignal.aborted, true);
  assert.ok(bundle.facts.some(fact => fact.metric === 'pm25' && fact.basis === 'observed'));
  assert.ok(bundle.gaps.some(gap => gap.field === 'pm25' && gap.reason === 'offline'));
});

test('temperature statistic is constrained to aggregates and comparisons must use one statistic', () => {
  const first = { ...krSite, id: 'compare_first', ref: 'compare_ref1' };
  const second = { ...krSite, id: 'compare_second', ref: 'compare_ref2' };
  const from = '2026-12-31T15:00:00Z';
  const until = '2027-01-01T15:00:00Z';
  const example = {
    id: 'fact_first', site: first.id, metric: 'temperature', statistic: 'min', value: 3, unit: 'C',
    source: 'KMA', coverage: 'aggregate', basis: 'forecast', from, until,
    issuedAt: '2026-12-31T03:00:00Z', retrievedAt: krAt, expiresAt: '2027-01-01T03:00:00Z',
  };
  assert.doesNotThrow(() => validateFact(example));
  assert.throws(() => validateFact({ ...example, coverage: 'instant', until: from }));
  assert.throws(() => validateFact({ ...example, coverage: 'period' }));
  assert.throws(() => validateFact({ ...example, metric: 'feels_like' }));
  const call = {
    name: 'compare_locations', arguments: {
      language: 'en', places: [{ name: 'first' }, { name: 'second' }],
      time: { kind: 'interval', from, until }, criterion: 'temperature', direction: 'higher',
    },
  };
  const higher = { ...example, site: second.id, id: 'fact_second', value: 7 };
  const window = windowFor(krSite.zone, from, until);
  const base = {
    status: 'ok', contractVersion: '1.0', policyVersion: 'test', summary: 'Daily forecast', language: 'en',
    places: [{ ...first, window, inputIndex: 0 }, { ...second, window, inputIndex: 1 }],
    decision: { kind: 'recommend', site: second.id, facts: [example.id, higher.id], reasons: ['higher_value'] },
  };
  assert.doesNotThrow(() => parseResult({ ...base, facts: [example, higher] }, { call, at: krAt }));
  assert.throws(() => parseResult({ ...base, facts: [example, { ...higher, statistic: 'max' }] }, { call, at: krAt }),
    /cannot mix temperature statistics/);
});

test('a verified empty warning response only confirms its covered place at the request instant', async () => {
  const fr = { ...site, zone: 'Europe/Paris', window: nowWindow(at, 'Europe/Paris') };
  const input = {
    ...request, target: { ...warnings.location, private: false }, site: fr,
    query: queryFor('get_weather', { view: 'briefing', metrics: ['warning'], time: { kind: 'now' } }),
  };
  const approvals = { 'meteo-france': approved };
  const current = scopedReader(at, {}, approvals, () => ({ ...warnings, warnings: [] }));
  const good = await current.read(input);
  assert.deepEqual(good.facts.map(fact => [fact.value, fact.coverage, fact.from]), [['none', 'instant', at]]);
  assert.equal(current.calls.length, 1);
  const bad = scopedReader(at, {}, approvals, () => ({
    ...warnings, warnings: [], sources: [{ ...warnings.sources[0], state: 'unavailable' }],
  }));
  assert.equal((await bad.read(input)).facts.length, 0);
});

test('umbrella policy receives sufficient precipitation facts without unrelated missing metrics', async () => {
  const { read, calls } = scopedReader(krAt, korea, { KMA: approved });
  const { window, ...resolved } = krPrecipitation.site;
  let policyCalls = 0;
  const service = createWeatherAssistant({
    clock: () => krAt,
    resolve: () => ({ status: 'ok', site: resolved, target: krTarget }),
    resolveTime: () => ({ status: 'ok', window }),
    readWeather: read,
    decide: ({ facts }) => {
      policyCalls += 1;
      assert.ok(facts.every(fact => fact.metric === 'precipitation_type' && fact.issuedAt));
      return {
        policyVersion: 'fixture-1',
        decision: {
          kind: 'recommend', action: 'bring_umbrella', site: resolved.id,
          facts: [facts.find(fact => fact.value === 'rain').id], reasons: ['rain_in_window'],
        },
      };
    },
  });
  const result = await service.get_activity_advice({
    ...krPrecipitation.query.arguments, activity: 'umbrella', place: { name: 'Synthetic catalog point' },
  });
  assert.equal(result.decision.action, 'bring_umbrella');
  assert.equal(policyCalls, 1);
  assert.equal(calls.length, 1);
});

test('the resolved tomorrow date stays pinned when the transport crosses Korean midnight', async () => {
  const requestAt = '2026-12-31T14:59:59Z';
  const from = '2026-12-31T15:00:00Z';
  const until = '2026-12-31T16:00:00Z';
  let ticks = 0;
  const { read } = scopedReader(() => ticks++ ? from : requestAt, {
    ...korea, shortestPubDate: '202612312330',
    shortest: [{ date: '20261231', time: '2400', pubDate: '202612312330', pty: 1 }],
  }, { KMA: approved });
  const input = koreaRequest(queryFor('get_precipitation', {
    time: { kind: 'civil', day: 'tomorrow', clock: '00:00' },
  }), from, until, requestAt);
  const answer = await fromAdapter(read, input);
  assert.equal(answer.places[0].window.localDate, '2027-01-01');
  assert.deepEqual(answer.precipitation, { state: 'wet', firstWetAt: from });
});

test('overseas current temperature and sky use the current sample time', async () => {
  const currentAt = '2026-11-01T04:36:00Z';
  const input = {
    ...request, requestAt: currentAt, site: { ...site, window: nowWindow(currentAt, site.zone) },
    query: queryFor('get_weather', { view: 'briefing', metrics: ['temperature', 'sky'], time: { kind: 'now' } }),
  };
  const { read } = scopedReader(currentAt, w1.default, { VC: approved });
  const result = await fromAdapter(read, input);
  assert.deepEqual(result.facts.map(fact => [fact.metric, fact.value, fact.observedAt]), [
    ['temperature', 10, at], ['sky', 'partly_cloudy', at],
  ]);
  assert.ok(result.facts.every(fact => fact.retrievedAt === currentAt));
});

test('VC zone validation distinguishes matching, absent, malformed and conflicting identifiers', async () => {
  const payload = structuredClone(w1.default);
  const reader = createWeatherReader({
    approvals: { VC: approved },
    clock: () => at,
    fetch: async () => Response.json(payload),
  });
  const hourly = { ...request, query: { ...request.query, arguments: {
    ...request.query.arguments, metrics: ['temperature'],
  } } };
  const matching = await reader(hourly);
  assert.ok(matching.facts.some(fact => fact.metric === 'temperature'));

  delete payload.timezone.timezoneId;
  const absent = await reader(hourly);
  assert.deepEqual(absent.facts, matching.facts);

  for (const [zone, reason] of [[null, 'unknown_zone'], ['', 'unknown_zone'],
    ['Not/A_Zone', 'unknown_zone'], ['Europe/Paris', 'coverage_mismatch']]) {
    payload.timezone.timezoneId = zone;
    const rejected = await reader(hourly);
    assert.deepEqual(rejected.facts, [], String(zone));
    assert.ok(rejected.gaps.some(gap => gap.reason === reason), String(zone));
  }
});

test('VC with no zone keeps offset observations and declines naive and daily evidence', async () => {
  const payload = structuredClone(w1.default);
  delete payload.timezone.timezoneId;
  const current = payload.thisTime.at(-1);
  const reader = createWeatherReader({
    approvals: { VC: approved },
    clock: () => at,
    fetch: async () => Response.json(payload),
  });
  const weather = (view, time) => reader({
    ...request,
    site: { ...site, window: time.kind === 'now' ? nowWindow(at, site.zone) : site.window },
    query: { name: 'get_weather', arguments: { language: 'en', time, view, metrics: ['temperature'] } },
  });
  const naive = await weather('briefing', { kind: 'now' });
  assert.deepEqual(naive.facts, []);
  assert.ok(naive.gaps.some(gap => gap.field === 'temperature' && gap.reason === 'unknown_zone'));
  current.stnDateTime = '2026-11-01T00:31:00-04:00';
  const offset = await weather('briefing', { kind: 'now' });
  assert.deepEqual(offset.facts.map(({ observedAt, value }) => [observedAt, value]), [[at, 10]]);

  delete current.stnDateTime;
  delete current.dateObj;
  const missing = await weather('briefing', { kind: 'now' });
  assert.deepEqual(missing.facts, []);
  assert.ok(missing.gaps.some(gap => gap.field === 'temperature' && gap.reason === 'unknown_observation'));

  const daily = await weather('daily', request.query.arguments.time);
  assert.deepEqual(daily.facts, []);
  assert.ok(daily.gaps.some(gap => gap.field === 'temperature' && gap.reason === 'unknown_zone'));
});

test('KMA today and tomorrow require an independent forecast for each requested air metric', async t => {
  const noForecast = structuredClone(korea);
  delete noForecast.airInfoList[0].forecastSource;
  const periods = {
    today: ['2026-12-30T15:00:00Z', '2026-12-31T15:00:00Z'],
    tomorrow: ['2026-12-31T15:00:00Z', '2027-01-01T15:00:00Z'],
  };
  for (const [day, [from, until]] of Object.entries(periods)) {
    for (const pollutant of ['pm25', 'pm10', 'aqi']) {
      await t.test(day + ' ' + pollutant, async () => {
        const { calls, read } = scopedReader(krAt, noForecast, { KMA: approved, airkorea: approved });
        const request = koreaRequest(queryFor('get_air_quality', { time: { kind: 'civil', day }, pollutant }), from, until);
        const answer = await fromAdapter(read, request);
        assert.equal(answer.status, 'partial');
        assert.deepEqual(answer.gaps, [{ site: answer.places[0].id, reason: 'missing_field', field: pollutant }]);
        assert.deepEqual(answer.facts.filter(fact => fact.metric === pollutant).map(fact => [fact.basis, fact.observedAt]),
          [['observed', krAt]]);
        assert.equal(calls.length, 1);
      });
    }
  }

  const sameHour = structuredClone(korea);
  sameHour.airInfoList[0].pollutants.pm25.hourly[0].date = '2026-12-31 13:00';
  const { calls, read } = scopedReader(krAt, sameHour, { KMA: approved, airkorea: approved });
  const requestAt = time => koreaRequest(queryFor('get_air_quality', { time, pollutant: 'pm25' }));
  const current = await fromAdapter(read, requestAt({ kind: 'now' }));
  assert.equal(current.status, 'ok');
  assert.ok(current.facts.every(fact => fact.basis === 'observed'));
  assert.equal(calls.length, 1);
  const explicit = await fromAdapter(read, requestAt({ kind: 'instant', at: krAt }));
  assert.equal(explicit.status, 'ok');
  assert.ok(explicit.facts.some(fact => fact.metric === 'pm25' && fact.basis === 'forecast' && fact.from === krAt));
});

test('KMA air distinguishes missing rows, grade-only rows, expiry, station mismatch and a qualifying zero', async t => {
  const { airInfoList: [sample] } = korea;
  for (const [label, update, gaps, expectZero] of [
    ['missing or outside request', station => { station.pollutants.pm25.hourly[0].date = '2026-12-31 14:00'; }, ['missing_field']],
    ['grade only', station => { station.pollutants.pm25.hourly[0].val = null; }, ['missing_field']],
    ['expired at request time', station => { station.pollutants.pm25.hourly[0].pubDate = '2026-12-31 04:00'; }, ['expired']],
    ['station missing', station => { delete station.forecastStationName; }, ['coverage_mismatch']],
    ['zero', station => { station.pollutants.pm25.hourly[0].val = 0; }, [], true],
  ]) {
    await t.test(label, async () => {
      const station = structuredClone(sample);
      update(station);
      const { read } = scopedReader(krAt, { ...korea, airInfoList: [station] }, { KMA: approved, airkorea: approved });
      const from = '2026-12-31T07:00:00Z';
      const until = '2026-12-31T08:00:00Z';
      const input = koreaRequest(queryFor('get_air_quality', { time: { kind: 'interval', from, until }, pollutant: 'pm25' }), from, until);
      const result = await fromAdapter(read, input);
      assert.equal(result.status, expectZero ? 'ok' : 'partial');
      assert.deepEqual((result.gaps ?? []).filter(gap => gap.field === 'pm25').map(gap => gap.reason), gaps);
      assert.deepEqual(result.facts.filter(fact => fact.metric === 'pm25' && fact.basis === 'forecast')
        .map(({ value }) => value), expectZero ? [0] : []);
      assert.ok(result.facts.some(fact => fact.metric === 'pm25' && fact.basis === 'observed'));
    });
  }
});

test('VC air forecasts are scoped independently and the optional call is shared across metrics', async () => {
  const body = overseasAir();
  const from = '2026-11-01T04:00:00Z';
  const until = '2026-11-01T06:00:00Z';
  const input = {
    ...airRequest, site: { ...site, window: windowFor(site.zone, from, until) },
    query: queryFor('get_weather', { time: { kind: 'interval', from, until }, view: 'hourly', metrics: ['pm25', 'pm10', 'aqi', 'o3'] }),
  };
  const { read, calls } = scopedReader(at, body, { VC: approved, google_air: approved }, () => ({
    ...airForecast,
    rows: [
      { at: '2026-11-01T04:00:00Z', pollutants: { pm10: 3 } },
      { at, pollutants: { pm25: 0 } },
      { at: until, pollutants: { o3: 1 } },
    ],
  }));
  const result = await read(input);
  assert.deepEqual(result.facts.filter(fact => fact.basis === 'forecast').map(fact => [fact.metric, fact.value]), [['pm25', 0]]);
  assert.deepEqual(result.gaps.filter(({ reason }) => reason !== 'unknown_issue').map(({ field, reason }) => [field, reason]).sort(),
    [['aqi', 'coverage_mismatch'], ['o3', 'missing_field'], ['pm10', 'missing_field']]);
  assert.equal(calls.length, 2);

  for (const [capability, sourceApprovals, route, reason] of [
    [false, { VC: approved, google_air: approved }, () => airForecast, 'unsupported_region'],
    [true, { VC: approved }, () => airForecast, 'approval_missing'],
    [true, { VC: approved, google_air: approved }, () => ({
      ...airForecast, retrievedAt: '2026-11-01T03:31:00Z',
      rows: [{ at: '2026-11-01T05:00:00Z', pollutants: { pm25: 0, pm10: 0, o3: 0 } }],
    }), 'expired'],
  ]) {
    const fixture = scopedReader(at, { ...body, airForecastAvailable: capability }, sourceApprovals, route);
    const result = await fixture.read(input);
    assert.ok(!result.facts.some(fact => fact.basis === 'forecast'));
    for (const field of ['pm25', 'pm10', 'o3']) {
      assert.deepEqual(result.gaps.filter(gap => gap.field === field).map(gap => gap.reason), [reason], field);
    }
    assert.equal(fixture.calls.length, reason === 'expired' ? 2 : 1);
  }
});

test('a wholly past air window cannot use a current observation outside the window', async () => {
  const [from, until] = ['2026-12-31T01:00:00Z', '2026-12-31T04:00:00Z'];
  const { read } = scopedReader(krAt, korea, { KMA: approved, airkorea: approved });
  const query = queryFor('get_air_quality', { time: { kind: 'interval', from, until }, pollutant: 'pm25' });
  const answer = await fromAdapter(read, koreaRequest(query, from, until));
  assert.equal(answer.status, 'unavailable');
  assert.equal(answer.facts, undefined);
});

test('future air comparisons retain only in-window observation context and give the policy forecasts only', async t => {
  const from = krAt;
  const until = '2026-12-31T05:00:00Z';
  const window = windowFor(krSite.zone, from, until);
  const args = { language: 'en', places: [{ name: 'Seoul' }, { name: 'Busan' }],
    time: { kind: 'interval', from, until }, criterion: 'air_quality', direction: 'lower' };
  for (const withForecasts of [false, true]) {
    await t.test(withForecasts ? 'forecast-only decision evidence' : 'missing essential forecasts', async () => {
      let decisions = 0;
      const assistant = createWeatherAssistant({
        clock: () => krAt,
        resolve: place => ({
          status: 'ok', site: { ...krSite, id: 'site_' + place.name, label: place.name, ref: place.name + '_ref' },
        }),
        resolveTime: () => ({ status: 'ok', window }),
        readWeather: ({ site }) => {
          const outside = '2026-12-31T03:50:00Z';
          const observedAt = site.label === 'Seoul' ? outside : krAt;
          const observed = { id: site.id + '_observed', site: site.id, metric: 'aqi', unit: 'index', value: 40,
            standard: 'airkorea', source: 'Synthetic air service', credit: 'Synthetic air service',
            basis: 'observed', coverage: 'instant', from: observedAt, until: observedAt, observedAt,
            expiresAt: until, retrievedAt: krAt };
          const forecast = { ...observed, id: site.id + '_forecast', basis: 'forecast', value: site.label === 'Seoul' ? 20 : 21,
            observedAt: undefined, issuedAt: outside, from, until: from };
          return {
            facts: withForecasts ? [observed, forecast] : [observed],
            gaps: withForecasts ? [] : [{ reason: 'missing_field', field: 'aqi', site: site.id, essential: false }],
          };
        },
        decide: ({ facts }) => {
          decisions++;
          assert.ok(facts.every(fact => fact.basis === 'forecast'));
          return { policyVersion: 'test', decision: {
            kind: 'recommend', site: 'site_Seoul', facts: facts.map(fact => fact.id), reasons: ['lower_value'],
          } };
        },
      });
      const result = await assistant.compare_locations(args);
      assert.deepEqual(result.facts.filter(fact => fact.basis === 'observed').map(fact => fact.site), ['site_Busan']);
      if (withForecasts) {
        assert.equal(result.decision.kind, 'recommend');
        assert.equal(result.status, 'ok');
        assert.equal(decisions, 1);
        const forged = { ...result, decision: { ...result.decision, facts: ['site_Busan_observed', 'site_Seoul_forecast'] } };
        assert.throws(() => parseResult(forged, { call: { name: 'compare_locations', arguments: args }, at: krAt }));
      } else {
        assert.equal(result.status, 'partial');
        assert.equal(result.decision.kind, 'abstain');
        assert.equal(decisions, 0);
        assert.equal(result.gaps.filter(gap => gap.field === 'aqi' && gap.essential !== false).length, 2);
      }
    });
  }
});

test('result validation rejects future observation-only air success or partial with an unrelated optional gap', async () => {
  const from = '2026-12-31T15:00:00Z';
  const until = '2027-01-01T15:00:00Z';
  const query = queryFor('get_air_quality', { time: { kind: 'civil', day: 'tomorrow' }, pollutant: 'pm25' });
  const { read } = scopedReader(krAt, korea, { KMA: approved, airkorea: approved });
  const answer = await fromAdapter(read, koreaRequest(query, from, until));
  const { gaps, ...draft } = answer;
  const call = { ...query, arguments: { ...query.arguments, place: { name: 'Seoul' } } };
  assert.throws(() => parseResult({ ...draft, status: 'ok' }, { call, at: krAt }), /forecast/i);
  assert.throws(() => parseResult({ ...draft, status: 'partial', gaps: [
    { site: draft.places[0].id, reason: 'missing_field', field: 'warning', essential: false },
    { site: draft.places[0].id, reason: 'expired', field: 'pm25', from: krAt, until: krAt },
  ] }, { call, at: krAt }), /forecast/i);
});

test('future period forecasts may straddle the cutoff but cannot end at it', async t => {
  const from = '2026-12-31T03:00:00Z';
  const until = '2026-12-31T05:00:00Z';
  const query = queryFor('get_air_quality', { time: { kind: 'interval', from, until }, pollutant: 'pm25' });
  for (const [end, expected] of [[krAt, 'unavailable'], [until, 'ok']]) {
    await t.test('ends at ' + end, async () => {
      const input = koreaRequest(query, from, until);
      const result = await fromAdapter(({ site }) => ({ facts: [{
        id: 'fixture_period', site: site.id, metric: 'pm25', unit: 'µg/m³', value: 0, source: 'Fixture air',
        basis: 'forecast', coverage: 'period', from, until: end, issuedAt: from,
        retrievedAt: krAt, expiresAt: until,
      }] }), input);
      assert.equal(result.status, expected);
      if (expected === 'ok') assert.equal(result.facts[0].value, 0);
      else assert.deepEqual(result.gaps.map(({ reason, field }) => [reason, field]), [['missing_field', 'pm25']]);
    });
  }
});

test('VC tomorrow keeps verified observations with expired forecasts and declines when neither is usable', async () => {
  const from = '2026-11-02T05:00:00Z';
  const until = '2026-11-03T05:00:00Z';
  const input = {
    ...airRequest, site: { ...site, window: windowFor(site.zone, from, until) },
    query: queryFor('get_air_quality', { time: { kind: 'civil', day: 'tomorrow' }, pollutant: 'pm25' }),
  };
  const body = overseasAir();
  const approvals = { VC: approved, google_air: approved };
  const forecastAt = '2026-11-02T06:00:00Z';
  const stale = scopedReader(at, body, approvals, () => ({
    ...airForecast, retrievedAt: '2026-11-01T03:31:00Z',
    rows: [{ at: forecastAt, pollutants: { pm25: 0 } }],
  }));
  const partial = await fromAdapter(stale.read, input);
  assert.equal(partial.status, 'partial');
  assert.deepEqual(partial.facts.filter(fact => fact.metric === 'pm25').map(({ basis, observedAt }) => [basis, observedAt]),
    [['observed', '2026-11-01T04:00:00Z']]);
  assert.deepEqual(partial.gaps.filter(gap => gap.field === 'pm25').map(gap => gap.reason), ['expired']);
  assert.equal(stale.calls.length, 2);

  delete body.airInfo.last.pm25Value;
  const missing = scopedReader(at, body, approvals, () => ({ ...airForecast, rows: [] }));
  const unavailable = await fromAdapter(missing.read, input);
  assert.equal(unavailable.status, 'unavailable');
  assert.equal(unavailable.facts, undefined);
  assert.equal(unavailable.detailUrl, undefined);
  assert.deepEqual(unavailable.gaps.map(({ field, reason }) => [field, reason]), [['pm25', 'missing_field']]);
  assert.equal(missing.calls.length, 2);
});

const midnight = JSON.parse(await readFile(new URL('../fixtures/domestic-midnight.json', import.meta.url)));

test('domestic midnight rows carry next-day onset and preserve half-open windows', async () => {
  for (const episode of [midnight, midnight.skippedMidnight]) {
    const { requestAt, issue, dryAt, wetAt, until, wetLocalDate, dryLocalDate, rows } = episode;
    for (const shortest of rows) {
      const { read } = scopedReader(requestAt, { ...korea, shortestPubDate: issue, shortest }, { KMA: approved });
      for (const [from, end, state] of [[dryAt, until, 'wet'], [wetAt, until, 'wet'], [dryAt, wetAt, 'dry']]) {
        const query = queryFor('get_precipitation', { time: { kind: 'interval', from, until: end } });
        const answer = await fromAdapter(read, koreaRequest(query, from, end, requestAt));
        assert.equal(answer.precipitation?.state, state, JSON.stringify({ shortest, from, end, answer }));
        assert.equal(answer.precipitation.onsetAt, state === 'wet' ? wetAt : undefined, JSON.stringify(shortest));
        assert.equal(answer.places[0].window.endLocalDate, state === 'wet' ? wetLocalDate : dryLocalDate);
      }
    }
  }
});

test('domestic observation slots keep minutes and start at the first valid instant after a midnight gap', async () => {
  for (const { row, published, at } of midnight.observations) {
    const requestAt = at ?? midnight.until;
    const wire = { ...korea, currentPubDate: published, current: { ...row, t1h: 2 } };
    const { read } = scopedReader(requestAt, wire, { KMA: approved });
    const answer = await fromAdapter(read, koreaRequest(queryFor('get_weather', {
      time: { kind: 'now' }, view: 'briefing', metrics: ['temperature'],
    }), undefined, undefined, requestAt));
    const observed = answer.facts?.find(fact => fact.metric === 'temperature' && fact.basis === 'observed');
    assert.equal(observed?.observedAt ?? null, at, JSON.stringify(row));
  }
  await assert.rejects(() => asAssistant(() => {}, koreaRequest(krPrecipitation.query)).execute({
    ...krPrecipitation.query, arguments: {
      place: { name: 'Seoul' }, language: 'en', time: { kind: 'civil', day: '2026-12-31', clock: '24:00' },
    },
  }));
});
