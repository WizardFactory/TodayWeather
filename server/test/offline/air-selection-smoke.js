/* Functional smoke of explicit air selection (#3534), one scenario per run, over loopback HTTP
 * (air-selection-harness: synthetic weather and stores, no provider, no Mongo). Prints what a client sees.
 * TZ=UTC NODE_PATH=<async, express, xml2js> node server/test/offline/air-selection-smoke.js SC-Air-1 <base server directory>
 * TZ=UTC NODE_PATH=... node server/test/offline/air-selection-smoke.js SC-Air-2|SC-Air-3
 * SC-Air-1 compares status, headers, body hash and air work of every request without a selection with another
 * revision of server/ (for example `git archive <revision> server`).
 */
'use strict';
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const h = require('./air-selection-harness');
const {paths, UNITS, start, row, airStores, KMA_NOW, VC_NOW} = h;
const say = (...text) => console.log(text.join(' '));
const show = target => decodeURIComponent(target).replace(UNITS, '<units>');
const airWork = app => ({stationReads: app.keco.queries.length, cacheAndBudget: ['kmaStores', 'vcStores'].reduce((n, k) => n +
    Object.keys(app[k]).reduce((m, name) => m + app[k][name].reads + app[k][name].writes, 0), 0), providerCalls: app.provider.calls.length});
const hasAir = body => /"(arpltn|airInfo|airInfoList|airStatus|airForecastAvailable|summary|summaryAir|summary1st|pm10Value|pm25Value|pm10Grade|aqiValue|dustForecast)":/.test(JSON.stringify(body));

async function omitted() {
    const read = server => JSON.parse(execFileSync(process.execPath, [__filename, 'omitted-answers'],
        {env: Object.assign({}, process.env, {TW_SELECTION_SERVER: server}), maxBuffer: 1 << 26, stdio: ['ignore', 'pipe', 'ignore']}).toString().split('\n').find(l => l.startsWith('ANSWERS ')).slice(8));
    assert.ok(process.argv[3], 'SC-Air-1 needs the server directory of the base revision');
    const [base, current] = [read(process.argv[3]), read(h.serverRoot)];
    let compared = 0;
    for (const key of Object.keys(base)) {
        for (const name of Object.keys(base[key])) {
            const a = base[key][name], b = current[key][name];
            assert.deepEqual(b, a, key + ' ' + name);
            if (key === '2.0/fallback' || key === '2.0/dust') { say(String(b.status), (b.cacheControl || '-').padEnd(29), 'sha256', b.body ? b.body.slice(0, 12) : '(error)     ', '= base ', key.split('/')[1].padEnd(8), name); }
            compared++;
        }
    }
    say(compared, 'answers without a selection equal the base revision (DB 1.0 and 2.0; fresh stations, stale stations, dust in every weather text): status, headers, body bytes, keys, air reads');
}

async function selected() {
    for (const version of ['1.0', '2.0']) {
        say('--- DB ' + version);
        // The automatic cache of both places holds a usable observation of another source.
        const app = await start({version, kmaStores: airStores('37.57,126.98', KMA_NOW - 600000), airForecast: () => {}, pollenForecast: {supports: () => true, fetch: () => {}}, narrative: h.narrativeRows()});
        const stale = await start({version, rows: [row('synthetic-near', 9)], kmaStores: airStores('37.57,126.98', KMA_NOW - 600000)});
        try {
            const cases = [[app, 'kmaAddr', 'none', null], [app, 'gatewayKr', 'none', null], [app, 'dsf', 'none', null], [app, 'gatewayJp', 'none', null],
                [app, 'gatewayKr', 'airkorea', 'airkorea'], [stale, 'gatewayKr', 'airkorea', null], [app, 'gatewayJp', 'airkorea', null],
                [app, 'gatewayKr', 'openweather', null], [app, 'gatewayJp', 'visualcrossing', null]];
            for (const [server, target, name, source] of cases) {
                const before = airWork(server);
                const res = await server.request(paths[target] + '?' + UNITS + '&airProvider=' + name);
                const after = airWork(server);
                assert.equal(res.status, 200);
                assert.equal(res.headers['cache-control'], 'no-store');
                assert.deepEqual(res.body.airSelection, {requested: name, source});
                assert.equal('currentAir' in res.body, source !== null);
                assert.equal(hasAir(res.body), false);
                assert.ok(res.body.current ? res.body.current.t1h !== undefined && res.body.midData : res.body.thisTime && res.body.daily, 'weather present');
                if (name !== 'airkorea' || target === 'gatewayJp') { assert.deepEqual(after, before, 'no air work'); }
                assert.equal(after.cacheAndBudget + after.providerCalls, 0, 'no cache, budget or provider');
                say(res.status, res.headers['cache-control'], show(paths[target]), 'airProvider=' + name + (server === stale ? ' (stale station)' : ''));
                say('    airSelection', JSON.stringify(res.body.airSelection), 'station reads', after.stationReads - before.stationReads);
                if (source) { say('    currentAir', JSON.stringify(res.body.currentAir)); }
            }
            const before = [airWork(app), app.hits.geocoder, app.hits.loopback.length, app.vcHarness.providerCalls.length];
            for (const target of ['kmaAddr', 'kmaCoord', 'dsf', 'gatewayKr', 'gatewayJp']) {
                for (const query of ['airProvider=%ZZ', 'airProvider=', 'airProvider=google', 'airProvider=none&airProvider=none', 'airProvider[]=none']) {
                    const res = await app.request(paths[target] + '?' + query);
                    assert.deepEqual([res.status, res.headers['cache-control']], [400, 'no-store']);
                    if (target === 'gatewayKr') { say(res.status, res.headers['cache-control'], '/weather/v000903/coord/<place>?' + query); }
                }
            }
            assert.deepEqual([airWork(app), app.hits.geocoder, app.hits.loopback.length, app.vcHarness.providerCalls.length], before);
            say('    25 invalid requests on five entries: no geocoding, weather or air work');
        } finally { await app.close(); await stale.close(); }
        await dust(version);
    }
}

/** Dust in the observation, the warnings and the prose: raw weather stays, the summary and the prose do not carry it. */
async function dust(version) {
    const app = await start({version, fixture: h.dusty, airForecast: () => {}, pollenForecast: {supports: () => true, fetch: () => {}}, narrative: h.narrativeRows('Elevated particulate pollution expected.')});
    try {
        await app.request(paths.dsf + '?' + UNITS);
        assert.ok(h.hazeRows(app) > 0);
        for (const target of ['kmaAddr', 'kmaCoord', 'gatewayKr', 'dsf', 'gatewayJp']) {
            const reads = app.narrative.reads;
            const res = await app.request(paths[target] + '?' + UNITS + '&airProvider=none');
            const body = res.body, current = body.current || body.thisTime[1];
            assert.equal(res.status, 200);
            assert.equal(app.narrative.reads, reads, 'no prose read');
            assert.equal(/particulate|forecastNarrative|wfsv/.test(res.text), false);
            assert.ok(current.summaryWeather);
            assert.equal(/황사|DUST|HAZE/.test(current.summaryWeather), false);
            if (body.current) {
                assert.equal(current.weather, '황사');
                assert.deepEqual(current.specialInfo.map(w => w.weather), [11, 3]);
                assert.match(current.summaryWeather, /^호우주의보/);
            } else { assert.equal(current.weather, 'LOC_HAZE'); }
            if (/gateway/.test(target)) { assert.equal(body.pollenForecastAvailable, true); }
            say('    dust', target.padEnd(9), 'observed', current.weather, '| warnings', (current.specialInfo || []).map(w => w.weatherStr + w.levelStr).join(', ') || '-', '| summaryWeather', current.summaryWeather, '| prose: none');
        }
        const auto = (await app.request(paths.kmaAddr + '?' + UNITS)).body;
        assert.ok(auto.forecastNarrative && /particulate/.test(auto.midData.forecast.wfsv) && /황사/.test(auto.current.summaryWeather));
        say('    dust automatic: narrative and mid-term prose kept | summaryWeather', auto.current.summaryWeather);
    } finally { await app.close(); }
}

async function parallel() {
    const calls = [];
    const observation = h.cachedObservation('openweather', VC_NOW - 600000);
    const external = {openweather: cb => { calls.push('openweather'); setTimeout(() => cb({outcome: 'ok', cost: 1, observation}), 100); }};
    // OpenWeather is enabled by a policy only a test can inject; production keeps it disabled.
    const app = await start({external});
    try {
        const queries = ['airProvider=openweather', '', 'airProvider=none', 'airProvider=openweather', 'airProvider=visualcrossing', '', 'airProvider=airkorea', 'airProvider=openweather'];
        const answers = await Promise.all(queries.map(q => app.request(paths.gatewayJp + '?' + UNITS + (q && '&' + q))));
        answers.forEach((res, i) => {
            assert.equal(res.status, 200);
            const name = queries[i].split('=')[1];
            const source = name === 'openweather' ? 'openweather' : null;
            if (name) {
                assert.deepEqual(res.body.airSelection, {requested: name, source});
                assert.equal(res.body.currentAir ? res.body.currentAir.source : null, source);
                assert.equal(hasAir(res.body), false);
            } else { assert.equal(res.body.airInfo.source, 'google'); }
            say(res.status, res.headers['cache-control'].padEnd(11), (queries[i] || '(automatic)').padEnd(27), name ? 'source ' + source : 'automatic air: ' + res.body.airInfo.source);
        });
        assert.deepEqual(calls, ['openweather'], 'one call for three selections of one cell');
        const cache = app.vcStores['air.observation.cache.model'].rows, usage = app.vcStores['air.provider.usage.model'].rows;
        assert.deepEqual(Object.keys(cache).sort(), ['35.68,139.76', 'selected:openweather:35.68,139.76']);
        assert.equal(usage['openweather:m:2026-09'].calls, 1);
        assert.ok(Object.keys(usage).every(k => k.startsWith('openweather:')));
        say('provider calls', JSON.stringify(calls), '| cache keys', JSON.stringify(Object.keys(cache)), '| shared budget', JSON.stringify(Object.keys(usage).map(k => k + '=' + usage[k].calls)));
    } finally { await app.close(); }
}

(async () => {
    const scenario = process.argv[2];
    if (scenario === 'omitted-answers') {
        const out = {};
        for (const version of ['1.0', '2.0']) { for (const store of ['fresh', 'fallback', 'dust']) { out[version + '/' + store] = await h.omittedAnswers(version, store); } }
        return say('ANSWERS ' + JSON.stringify(out));
    }
    const run = {'SC-Air-1': omitted, 'SC-Air-2': selected, 'SC-Air-3': parallel}[scenario];
    assert.ok(run, 'usage: air-selection-smoke.js SC-Air-1 <base server directory> | SC-Air-2 | SC-Air-3');
    await run();
    say('PASS', scenario, 'Node', process.version);
})().catch(err => { console.error(err); process.exit(1); });
