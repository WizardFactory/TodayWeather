/* Run with Node >=16.20.2: TZ=UTC NODE_PATH=<async, express, xml2js> node server/test/offline/air-selection-routes.test.js
 * One explicit air source (#3534) through the mounted routes: the real gateway, v000901-v000903 index, KMA and DSF
 * routers over loopback HTTP with synthetic weather, stations and stores (air-selection-harness). Any provider call throws.
 * TW_WRITE_AIR_SELECTION_FIXTURES=1 rewrites the synthetic answers handed to the site generator (#3454).
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const h = require('./air-selection-harness');
const {start, paths, UNITS, row, airStores, KMA_NOW, VC_NOW} = h;
const baseline = require('./fixtures/air-selection/omitted-baseline.json').answers;
const VERSIONS = ['1.0', '2.0'];
const fixtures = path.join(__dirname, 'fixtures/air-selection');

const forbidden = /^(arpltn|airInfo|airInfoList|airStatus|airForecastAvailable|dustForecast|dailySummary|summary|summaryAir|summary1st|summary1stMeta|summary2nd|summary2ndMeta|summaryForDate|airSource|airAttribution|mTime|mCity|aqi|oz|(pm10|pm25|o3|no2|so2|co|aqi|khai)(Value|Grade|Str|Index|StationName|ActionGuide).*)$/;
function airKeys(value, at) {
    if (!value || typeof value !== 'object') { return []; }
    return Object.keys(value).reduce((found, key) => found.concat(forbidden.test(key) ? [at + '.' + key] : [], airKeys(value[key], at + '.' + key)), []);
}
async function withApp(options, run) {
    const app = await start(options);
    try { return await run(app); } finally { await app.close(); }
}
const errors = app => app.kmaHarness.logs.concat(app.vcHarness.logs).filter(l => /TypeError|ReferenceError|AssertionError/.test(JSON.stringify(l.args)));
const airReads = app => app.keco.queries.length + ['kmaStores', 'vcStores'].reduce((n, k) => n + ['air.observation.cache.model', 'air.provider.usage.model']
    .reduce((m, name) => m + app[k][name].reads + app[k][name].writes, 0), app.provider.calls.length);
const enabled = {airForecast: () => {}, pollenForecast: {supports: () => true, fetch: () => {}}, narrative: h.narrativeRows()};

function assertSelected(res, requested, source, label) {
    assert.equal(res.status, 200, label);
    assert.equal(res.headers['cache-control'], 'no-store', label);
    assert.deepEqual(res.body.airSelection, {requested, source}, label);
    assert.equal('currentAir' in res.body, source !== null, label);
    const weather = Object.assign({}, res.body);
    delete weather.currentAir;
    assert.deepEqual(airKeys(weather, ''), [], label);
}
/** What must survive a selection: the automatic answer without its air and air-bearing text. */
function weatherOf(body) {
    const strip = value => Array.isArray(value) ? value.map(strip) : value && typeof value === 'object' ?
        Object.keys(value).filter(k => !forbidden.test(k)).reduce((o, k) => { o[k] = strip(value[k]); return o; }, {}) : value;
    const copy = strip(body);
    delete copy.airSelection; delete copy.currentAir;
    return copy;
}

test('requests without the parameter, older versions, widgets and warnings answer as recorded before it existed', async () => {
    for (const key of Object.keys(baseline)) {
        const answers = await h.omittedAnswers(...key.split('/'));
        for (const name of Object.keys(baseline[key])) {
            delete answers[name].body;
            assert.deepEqual(answers[name], baseline[key][name], key + ' ' + name);
        }
    }
});

const invalid = ['airProvider=%ZZ', 'airProvider=', 'airProvider', 'airProvider=None', 'airProvider=google', 'airProvider=none&airProvider=none',
    'airProvider=none&%61irProvider=airkorea', 'airProvider=airkorea&airProvider=%ZZ', 'airProvider[]=none', 'airProvider%5B0%5D=none', 'airProvider=none&airProvider[x]=1'];
test('an invalid selector gets 400 and no-store before any work, directly and at the gateway', async () => {
    await withApp(enabled, async app => {
        const [, , , , region, city, town] = paths.kmaAddr.split('/');
        const targets = [paths.kmaAddr, '/v000903/kma/addr/' + region, '/v000903/kma/addr/' + region + '/' + city, paths.kmaCoord, paths.dsf, paths.gatewayKr, paths.gatewayJp,
            paths.kmaAddr + '/', '/V000903/KMA/ADDR/' + region + '/' + city + '/' + town, '/v000903/Dsf/Coord/' + paths.tokyo, '/weather/v000903/coord/not-a-place'];
        for (const target of targets) {
            for (const query of invalid) {
                const res = await app.request(target + '?' + UNITS + '&' + query + '&clientNote=%ZZ');
                assert.deepEqual([res.status, res.headers['cache-control'], res.text], [400, 'no-store', 'Bad Request'], target + ' ' + query);
            }
        }
        const head = await app.request(paths.dsf + '?airProvider=%ZZ', {}, 'HEAD');
        assert.deepEqual([head.status, head.headers['cache-control']], [400, 'no-store']);
        assert.deepEqual([app.hits.geocoder, app.hits.loopback.length, airReads(app), app.vcHarness.providerCalls.length], [0, 0, 0, 0]);
    });
});

test('an unrelated malformed pair keeps its present result beside a valid selector', async () => {
    await withApp(enabled, async app => {
        for (const target of [paths.kmaAddr, paths.kmaCoord, paths.dsf]) {
            for (const pair of ['clientNote=%ZZ', 'airProvider%ZZ=other']) {
                const res = await app.request(target + '?' + pair + '&airProvider=none');
                assert.equal(res.status, 500, target + ': the request log fails as before');
                assert.equal(res.headers['cache-control'], 'no-store');
            }
        }
        for (const pair of ['clientNote=%ZZ', 'airProvider%ZZ=other']) {
            const res = await app.request(paths.gatewayJp + '?' + pair + '&airProvider=none');
            assertSelected(res, 'none', null, pair);
        }
        assert.deepEqual(app.hits.loopback, [paths.dsf + '?airProvider=none', paths.dsf + '?airProvider=none'], 'the gateway drops the pair as before');
    });
});

test('a selector on other paths and methods is ignored', async () => {
    await withApp({}, async app => {
        const special = await app.request('/v000903/kma/special?airProvider=%5B');
        assert.deepEqual([special.status, special.headers['cache-control']], [200, 'max-age=300']);
        const usage = await app.request('/v000903/kma/?airProvider=other');
        assert.deepEqual([usage.status, 'cache-control' in usage.headers], [200, false]);
        const post = await app.request(paths.dsf + '?airProvider=other', {}, 'POST');
        assert.equal(post.status, 404);
    });
});

for (const version of VERSIONS) {
    test('DB ' + version + ': none keeps the weather, reads no air and is not cached', async () => {
        for (const target of ['kmaAddr', 'kmaCoord', 'dsf', 'gatewayKr', 'gatewayJp']) {
            const auto = await withApp(Object.assign({version}, enabled), app => app.request(paths[target] + '?' + UNITS));
            await withApp(Object.assign({version}, enabled), async app => {
                const res = await app.request(paths[target] + '?' + UNITS + '&airProvider=none');
                assertSelected(res, 'none', null, target);
                assert.equal(airReads(app), 0, target + ': no station, cache, budget or provider access');
                assert.deepEqual(errors(app), []);
                assert.deepEqual(weatherOf(res.body), weatherOf(auto.body), target + ': same weather');
                if (/kma|Kr/.test(target)) {
                    assert.equal(res.body.forecastNarrative.source, 'KMA');
                    assert.ok(res.body.current.summaryWeather, 'weather-only summary');
                } else {
                    assert.equal('forecastNarrative' in res.body, false);
                }
                if (/gateway/.test(target)) {
                    assert.equal(res.body.pollenForecastAvailable, true, 'unrelated flag kept');
                    assert.equal(auto.body.airForecastAvailable, target === 'gatewayJp' ? true : undefined);
                }
            });
        }
    });

    test('DB ' + version + ': airkorea adds one attributed station record on the Korean path only', async () => {
        for (const target of ['kmaAddr', 'kmaCoord', 'gatewayKr']) {
            await withApp(Object.assign({version}, enabled), async app => {
                const res = await app.request(paths[target] + '?' + UNITS.replace('airUnit=airkorea', 'airUnit=aqicn') + '&airProvider=airkorea');
                assertSelected(res, 'airkorea', 'airkorea', target);
                assert.deepEqual(res.body.currentAir, {source: 'airkorea', observedAt: '2026-09-24T00:00:00.000Z',
                    pm10: {value: 31, unit: 'µg/m³', source: 'airkorea'}, pm25: {value: 14, unit: 'µg/m³', source: 'airkorea'},
                    credit: 'Ministry of Environment / Korea Environment Corporation (AirKorea)', sourceUrl: 'https://www.airkorea.or.kr/',
                    notices: ['Real-time measurements are unverified and may change.']});
                assert.equal(app.keco.queries.length, 2, 'station list and one station');
                assert.equal(airReads(app), 2, 'no fallback cache, budget or provider');
                assert.deepEqual(errors(app), []);
            });
        }
        await withApp(Object.assign({version}, enabled), async app => {
            assertSelected(await app.request(paths.dsf + '?airProvider=airkorea'), 'airkorea', null, 'overseas');
            assertSelected(await app.request(paths.gatewayJp + '?airProvider=airkorea'), 'airkorea', null, 'overseas gateway');
            assert.equal(airReads(app), 0);
        });
    });

    test('DB ' + version + ': a miss or a disabled source keeps weather without a substitute, although the automatic cache has one', async () => {
        const stale = [row('synthetic-near', 9), row('synthetic-second', 12)];
        const kmaStores = () => airStores('37.57,126.98', KMA_NOW - 10 * 60000);
        await withApp(Object.assign({version, rows: stale, kmaStores: kmaStores()}, enabled), async app => {
            assert.equal((await app.request(paths.kmaAddr + '?' + UNITS)).body.current.arpltn.source, 'google', 'automatic traffic uses the cache');
        });
        await withApp(Object.assign({version, rows: stale, kmaStores: kmaStores()}, enabled), async app => {
            assertSelected(await app.request(paths.kmaAddr + '?' + UNITS + '&airProvider=airkorea'), 'airkorea', null, 'stale stations');
            assert.equal(airReads(app), app.keco.queries.length, 'stations only');
            const before = airReads(app);
            for (const name of ['openweather', 'visualcrossing']) {
                for (const target of ['kmaAddr', 'kmaCoord', 'dsf', 'gatewayKr', 'gatewayJp']) {
                    assertSelected(await app.request(paths[target] + '?airProvider=' + name), name, null, target);
                }
            }
            assert.equal(airReads(app), before, 'disabled names cause no air work');
        });
        await withApp(Object.assign({version}, enabled), async app => {
            app.keco.fail = true;
            assertSelected(await app.request(paths.kmaAddr + '?airProvider=airkorea'), 'airkorea', null, 'store failure');
        });
    });

    test('DB ' + version + ': a slow station read is cut off; its late result reaches no answer', async () => {
        await withApp(Object.assign({version}, enabled), async app => {
            app.keco.hold = true;
            const started = Date.now();
            const slow = app.request(paths.gatewayKr + '?airProvider=airkorea');
            assertSelected(await slow, 'airkorea', null, 'deadline');
            assert.ok(Date.now() - started < 3000, 'within one gateway attempt');
            assert.equal(app.hits.loopback.length, 1, 'no gateway retry');
            const reads = app.keco.queries.length;
            app.keco.hold = false;
            app.keco.release();
            await new Promise(r => setTimeout(r, 20));
            assert.equal(app.keco.queries.length, reads, 'the late station list starts no further read');
            assertSelected(await app.request(paths.kmaAddr + '?airProvider=airkorea'), 'airkorea', 'airkorea', 'the next request reads again');
        });
    });

    test('DB ' + version + ': parallel selections and automatic requests for one place do not mix', async () => {
        const kmaStores = airStores('37.57,126.98', KMA_NOW - 10 * 60000);
        await withApp(Object.assign({version, kmaStores}, enabled), async app => {
            const queries = ['', '&airProvider=none', '&airProvider=airkorea', '&airProvider=openweather', '', '&airProvider=airkorea', '&airProvider=none', '&airProvider=visualcrossing'];
            const alone = await app.request(paths.kmaAddr + '?' + UNITS);
            const all = await Promise.all(queries.map(q => app.request(paths.kmaAddr + '?' + UNITS + q)));
            all.forEach((res, i) => {
                const requested = queries[i].split('=')[1];
                if (!requested) {
                    assert.equal(res.text, alone.text, 'automatic answer unchanged');
                    assert.equal(res.headers['cache-control'], alone.headers['cache-control']);
                } else {
                    assertSelected(res, requested, requested === 'airkorea' ? 'airkorea' : null, queries[i]);
                }
            });
            const world = await Promise.all(['', '&airProvider=none', '&airProvider=openweather', ''].map(q => app.request(paths.dsf + '?' + UNITS + q)));
            assert.equal(world[0].text, world[3].text);
            assert.equal(world[0].body.airInfo.source, 'google');
            assertSelected(world[1], 'none', null, 'dsf none');
            assertSelected(world[2], 'openweather', null, 'dsf disabled');
            assert.equal(app.provider.calls.length, 0);
        });
    });

    test('DB ' + version + ': air already present in stored weather, or in the narrative, is left out and the stored rows are not touched', async () => {
        const polluted = fixture => fixture.current.concat(fixture.short).forEach(r => { r.arpltn = {pm10Value: 5}; r.pm10Value = 5; r.summary = 'air text'; });
        await withApp(Object.assign({version, fixture: polluted}, enabled, {narrative: h.narrativeRows('○ 전국 미세먼지 농도 나쁨')}), async app => {
            const before = JSON.stringify([app.fixture.current, app.fixture.short, [...app.vcHarness.dsfRows]]);
            const res = await app.request(paths.kmaAddr + '?' + UNITS + '&airProvider=none');
            assertSelected(res, 'none', null, 'polluted rows');
            assert.equal('forecastNarrative' in res.body, false, 'prose about air is not weather');
            assert.equal(JSON.stringify([app.fixture.current, app.fixture.short, [...app.vcHarness.dsfRows]]), before);
            const auto = await app.request(paths.kmaAddr + '?' + UNITS);
            assert.ok(auto.body.forecastNarrative, 'automatic answers keep it');
        });
    });

    test('DB ' + version + ': a missing current observation is initialized as for automatic requests', async () => {
        const noCurrent = fixture => { fixture.current = []; };
        const auto = await withApp({version, fixture: noCurrent}, app => app.request(paths.kmaAddr + '?' + UNITS));
        const none = await withApp({version, fixture: noCurrent}, app => app.request(paths.kmaAddr + '?' + UNITS + '&airProvider=none'));
        assert.equal(none.status, auto.status);
        assert.deepEqual(weatherOf(none.body), weatherOf(auto.body));
        assertSelected(none, 'none', null, 'no current row');
    });
}

test('a separately enabled external source (test policy only) answers with its own observation, one call per cell', async () => {
    const observed = {dsf: VC_NOW - 10 * 60000, kmaAddr: KMA_NOW - 10 * 60000};
    for (const target of ['dsf', 'kmaAddr']) {
        const held = [];
        const answer = {outcome: 'ok', cost: 1, observation: h.cachedObservation('openweather', observed[target])};
        const external = {openweather: callback => held.push(() => callback(answer)), google: () => assert.fail('no substitute')};
        // The automatic cache of the same cell holds another source.
        const kmaStores = airStores('37.57,126.98', KMA_NOW - 10 * 60000);
        await withApp(Object.assign({external, kmaStores}, enabled), async app => {
            const ask = () => app.request(paths[target] + '?airProvider=openweather');
            assertSelected(await ask(), 'openweather', null, 'deadline');
            held.splice(0).forEach(release => release());
            await new Promise(r => setTimeout(r, 20));
            const answers = await Promise.all([ask(), ask(), app.request(paths[target] + '?airProvider=none'), app.request(paths[target] + '?airProvider=visualcrossing')]);
            answers.slice(0, 2).forEach(res => {
                assertSelected(res, 'openweather', 'openweather', target);
                assert.deepEqual(res.body.currentAir, {source: 'openweather', observedAt: new Date(observed[target]).toISOString(),
                    pm10: {value: 44, unit: 'µg/m³', source: 'openweather'}, pm25: {value: 22, unit: 'µg/m³', source: 'openweather'},
                    credit: 'OpenWeather', sourceUrl: 'https://openweathermap.org/', notices: []});
            });
            assertSelected(answers[2], 'none', null, target);
            assertSelected(answers[3], 'visualcrossing', null, target + ': unconfigured');
            assert.deepEqual(app.provider.calls, ['openweather'], 'the late result served the next requests from its own key');
            assert.equal(app.keco.queries.length, 0);
        });
    }
});

test('a Korean address outside Korea redirects an explicit request to v000903 with one selector', async () => {
    const abroad = {fixture: f => { f.townRows = [{town: h.SEOUL.town, mCoord: h.SEOUL.mCoord, gCoord: {lat: 35.68, lon: 139.76}}]; }};
    await withApp(abroad, async app => {
        const auto = await app.request(paths.kmaAddr + '?airUnit=airnow&note=a%26airProvider%3Dgoogle&windSpeedUnit=(null)');
        assert.equal(auto.status, 302);
        assert.equal(auto.headers.location, 'https://synthetic.invalid/weather/coord/35.68,139.76?airUnit=airnow&note=a&airProvider=google&windSpeedUnit=m/s' +
            '&temperatureUnit=C&pressureUnit=hPa&distanceUnit=km&precipitationUnit=mm&airForecastSource=airkorea', 'automatic redirect as before');
        const res = await app.request(paths.kmaAddr + '?airUnit=airnow&note=a%26airProvider%3Dgoogle%23x&%61irProvider=none&tag=1&tag=2+3&bare&windSpeedUnit=(null)&o[k]=v');
        assert.deepEqual([res.status, res.headers['cache-control']], [302, 'no-store']);
        const target = new URL(res.headers.location);
        assert.equal(target.origin + target.pathname, 'https://synthetic.invalid/weather/v000903/coord/35.68,139.76');
        assert.equal(target.hash, '');
        assert.equal((res.headers.location.match(/airProvider=/g) || []).length, 1);
        assert.deepEqual(target.searchParams.getAll('airProvider'), ['none']);
        assert.equal(target.searchParams.get('note'), 'a&airProvider=google#x');
        assert.deepEqual(target.searchParams.getAll('tag'), ['1', '2 3']);
        assert.equal(target.searchParams.get('bare'), '');
        assert.equal(target.searchParams.get('o[k]'), 'v');
        assert.equal(target.searchParams.get('windSpeedUnit'), 'm/s', 'defaults as in the automatic redirect');
        assert.equal(target.searchParams.get('temperatureUnit'), 'C');
        // The existing query check cannot fill unit defaults beside this name; the redirect still keeps the pair and one selector.
        const own = await app.request(paths.kmaAddr + '?hasOwnProperty=own&airProvider=airkorea&note=1');
        assert.deepEqual([own.status, own.headers.location], [302, 'https://synthetic.invalid/weather/v000903/coord/35.68,139.76?hasOwnProperty=own&note=1&airProvider=airkorea']);
        // Followed on this server, the redirect stays explicit.
        const followed = await app.request(target.pathname + target.search);
        assertSelected(followed, 'none', null, 'followed redirect');
    });
});

test('a weather outage stays the error it is', async () => {
    await withApp(enabled, async app => {
        const res = await app.request('/v000903/dsf/coord/1.01,1.01?airProvider=none');
        const auto = await app.request('/v000903/dsf/coord/1.01,1.01');
        assert.equal(res.status, auto.status);
        assert.notEqual(res.status, 200);
        assert.equal(res.headers['cache-control'], 'no-store');
        assert.equal(res.text.includes('airSelection'), false);
    });
});

test('the synthetic answers for the site generator match the routes', async () => {
    const cases = {
        'kma-none': ['kmaAddr', 'none'], 'kma-airkorea-hit': ['kmaAddr', 'airkorea'], 'kma-airkorea-miss': ['kmaAddr', 'airkorea', {rows: [row('synthetic-near', 9)]}],
        'kma-openweather-disabled': ['kmaAddr', 'openweather'], 'dsf-none': ['dsf', 'none'], 'dsf-airkorea-unavailable': ['dsf', 'airkorea'], 'dsf-visualcrossing-disabled': ['dsf', 'visualcrossing']
    };
    const gateway = {kmaAddr: 'gatewayKr', dsf: 'gatewayJp'};
    for (const name of Object.keys(cases)) {
        const [target, requested, options] = cases[name];
        await withApp(Object.assign({}, enabled, options), async app => {
            const request = paths[gateway[target]] + '?' + UNITS + '&airProvider=' + requested;
            const res = await app.request(request, {'accept-language': 'ko-KR'});
            assert.equal(res.status, 200);
            const sample = {provenance: 'Synthetic answer of the offline route test for #3534. Weather, stations and places are test data, not observations; it grants no display right.',
                request, cacheControl: res.headers['cache-control'], body: res.body};
            const file = path.join(fixtures, name + '.json');
            if (process.env.TW_WRITE_AIR_SELECTION_FIXTURES === '1') { fs.writeFileSync(file, JSON.stringify(sample) + '\n'); }
            assert.deepEqual(sample, JSON.parse(fs.readFileSync(file, 'utf8')), name);
        });
    }
    const wrong = JSON.parse(fs.readFileSync(path.join(fixtures, 'kma-wrong-source.invalid.json'), 'utf8'));
    assert.notEqual(wrong.body.currentAir.source, wrong.body.airSelection.requested, 'a negative sample a consumer has to refuse');
});
