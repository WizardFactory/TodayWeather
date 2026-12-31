/* Gateway route regressions (#2606), scenarios RT-1 to RT-16 of
 * specs/issue-2606-test-scenarios.md.
 *   NODE_PATH=<isolated deps incl. express@4.13.4, cors, express-session> \
 *     node server/test/offline/gateway-route.test.js
 * The app is composed in app.js order: cors() → gateway router → express-session →
 * a stub backend serving per-version /{v}/kma/addr and /{v}/dsf/coord fixtures. The
 * router's loopback reaches that backend over 127.0.0.1. Providers are scripted
 * (fixtures/gateway/providers.json). No network beyond loopback, no Mongo.
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const cors = require('cors');
const session = require('express-session');

const root = path.resolve(__dirname, '../..');
const {createGatewayRouter} = require(path.join(root, 'routes/gateway'));
const geocoderModule = require(path.join(root, 'lib/geocoder'));
const transport = require(path.join(root, 'lib/geocoder/transport'));
const providers = require('./fixtures/gateway/providers.json');
const backendFixtures = require('./fixtures/gateway/backend.json');
const cases = require('./fixtures/gateway/cases.json');
const goldens = require('./fixtures/gateway/goldens.json');

const clone = v => JSON.parse(JSON.stringify(v));
const noKeepAlive = new http.Agent({keepAlive: false});
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---------- scripted providers ----------
function scriptedTransport(script) {
    const queues = {kakao: (script.kakao || []).slice(), google: (script.google || []).slice()};
    return {
        getJson(url) {
            const provider = url.startsWith('http://kakao.test') ? 'kakao' : 'google';
            const item = queues[provider].shift();
            if (item === undefined) { return Promise.reject(Object.assign(new Error('unexpected ' + provider), {code: 'EUNEXPECTED'})); }
            if (item.startsWith('http:')) { return Promise.resolve({status: Number(item.slice(5)), json: false, body: ''}); }
            return Promise.resolve({status: 200, json: true, body: clone(providers[item])});
        }
    };
}
function realGeocoder(script) {
    return geocoderModule.createGeocoder({
        kakaoKeys: ['kakao-key'], googleKey: 'google-key',
        kakaoBaseUrl: 'http://kakao.test', googleBaseUrl: 'http://google.test',
        transport: scriptedTransport(script), random: () => 0, log: quietLog
    });
}
const logLines = [];
const quietLog = {info: m => logLines.push(m), warn: m => logLines.push(m), error: m => logLines.push(m), debug() {}};

// ---------- composed app ----------
const state = {
    geocoder: null,
    backendHits: [],
    backendScript: [],       // per-hit behaviors, consumed in order
    backendDelayMs: 0,       // delay for every default response (RT-13)
    geocoderCalls: 0
};

function backendHandler(req, res) {
    state.backendHits.push({url: req.originalUrl, acceptLanguage: req.headers['accept-language']});
    const behavior = state.backendScript.shift();
    if (behavior) { return behavior(req, res); }
    const version = req.params[0];
    const kind = req.params[1] === 'kma/addr' ? 'kma' : 'dsf';
    const body = clone(backendFixtures[version][kind]);
    if (state.backendDelayMs) { return setTimeout(() => res.json(body), state.backendDelayMs); }
    res.json(body);
}

async function startApp(options) {
    const app = express();
    app.use(cors());
    let port;
    const router = createGatewayRouter(Object.assign({
        geocoder: () => { state.geocoderCalls++; return state.geocoder; },
        // No keep-alive: a reused socket closed by the server would add a retry and
        // make the backend hit counts nondeterministic (RT-11 (d) covers resets).
        loopback: (p, headers, timeoutMs, signal) => transport.getJson('http://127.0.0.1:' + port + p, {headers, timeoutMs, signal, agent: noKeepAlive}),
        log: quietLog
    }, options || {}));
    app.use(router);
    app.use(session({secret: 'test', resave: false, saveUninitialized: true, cookie: {maxAge: 60000}}));
    app.get(/^\/(v000901|v000902|v000903)\/(kma\/addr|dsf\/coord)\/.+/, backendHandler);
    const server = http.createServer(app);
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    port = server.address().port;
    return {
        port,
        close() { server.closeAllConnections && server.closeAllConnections(); return new Promise(r => server.close(r)); }
    };
}

function request(port, method, urlPath, headers, abortAfterMs) {
    return new Promise((resolve, reject) => {
        const req = http.request({host: '127.0.0.1', port, method, path: urlPath, headers: headers || {}}, res => {
            const chunks = [];
            res.on('data', c => chunks.push(c));
            res.on('end', () => {
                const text = Buffer.concat(chunks).toString('utf8');
                let json;
                try { json = JSON.parse(text); } catch (e) { json = undefined; }
                resolve({status: res.statusCode, headers: res.headers, text, json});
            });
        });
        req.on('error', err => abortAfterMs ? resolve({aborted: true}) : reject(err));
        if (abortAfterMs) { setTimeout(() => req.destroy(), abortAfterMs); }
        req.end();
    });
}

test('French Vigilance applies department membership, snapshot freshness and exact published intervals', async () => {
    const {createVigilanceService} = require('../../lib/warnings/franceVigilance');
    const at = time => '2026-11-20T' + time + ':00Z';
    let now = Date.parse(at('15:05'));
    const metadata = {product_datetime: at('15:00'), snapshot_id: 'snapshot-one'};
    const wind = {phenomenon_id: '1', phenomenon_max_color_id: 2, timelaps_items: [
        {begin_time: at('15:00'), end_time: at('16:00'), color_id: 2},
        {begin_time: at('16:00'), end_time: at('23:00'), color_id: 1}
    ]};
    const map = {meta: metadata, product: {
        domain_id: 'FRA', warning_type: 'vigilance', type_cdp: 'cdp_carte_externe',
        update_time: at('15:01'), periods: [{
            echeance: 'J', begin_validity_time: at('15:00'), end_validity_time: at('23:00'),
            timelaps: {domain_ids: [
                {domain_id: '75', max_color_id: 2, phenomenon_items: [wind]},
                {domain_id: '69', max_color_id: 1, phenomenon_items: []},
                {domain_id: '92', max_color_id: 3, phenomenon_items: [
                    {phenomenon_id: '4', phenomenon_max_color_id: 3, timelaps_items: []}
                ]}
            ]}
        }]
    }};
    const texts = {meta: metadata, product: {
        domain_id: 'FRA', warning_type: 'vigilance', type_cdp: 'cdp_textes', text_bloc_items: [
            {domain_id: '75', bloc_id: 'BULLETIN_DEPARTEMENTAL', bloc_items: [{
                text_items: [{hazard_code: '1', term_items: [{
                    start_time: at('15:01'), end_time: at('16:00'), risk_code: '2',
                    subdivision_text: [{text: ['Consignes locales.']}]
                }]}]
            }]}
        ]
    }};
    const calls = [];
    let publishedMap = map;
    let publishedTexts = texts;
    const service = createVigilanceService({
        apiKey: 'test-provider-key',
        now: () => now,
        getJson: async (url, options) => {
            const target = new URL(url);
            calls.push(target);
            if (target.hostname === 'geo.api.gouv.fr') {
                assert.equal(options.headers.apikey, undefined);
                const paris = target.searchParams.get('lat') === '48.85661';
                const department = paris ? '75' : ({
                    '45.764': '69', '48.8397': '92', '48.80001': '77'
                })[target.searchParams.get('lat')];
                return {status: 200, json: true, body: department ? [{codeDepartement: department}] : []};
            }
            assert.equal(options.headers.apikey, 'test-provider-key');
            if (target.pathname.includes('/cartevigilance/')) {
                return {status: publishedMap ? 200 : 503, json: Boolean(publishedMap), body: publishedMap};
            }
            return {status: publishedTexts ? 200 : 404, json: Boolean(publishedTexts), body: publishedTexts};
        }
    });
    const app = await startApp({vigilance: service});
    const get = coordinates => request(app.port, 'GET', '/weather/v000903/coord/' + coordinates + '/warnings');
    try {
        const [paris, lyon, flood] = await Promise.all([get('48.85661,2.3522'),
            get('45.764,4.8357'), get('48.8397,2.2397')]);
        assert.equal(paris.status, 200);
        assert.equal(paris.headers['cache-control'], 'no-store');
        assert.equal(paris.headers['access-control-allow-origin'], '*');
        assert.equal(paris.json.location.lat, 48.85661);
        assert.equal(paris.json.sources[0].state, 'current');
        assert.deepEqual(paris.json.warnings.map(w => [w.eventCode, w.severity, w.onsetAt, w.endsAt, w.description]),
            [['1', 'Jaune', at('15:00').replace('Z', '.000Z'), at('16:00').replace('Z', '.000Z'), 'Consignes locales.']]);
        assert.equal(lyon.json.sources[0].state, 'current');
        assert.deepEqual(lyon.json.warnings, []);
        assert.equal(flood.json.warnings[0].timing, 'period-maximum');
        assert.equal(flood.json.warnings[0].onsetAt, undefined);
        assert.equal(calls.filter(url => url.hostname === 'public-api.meteofrance.fr').length, 2);
        assert.equal((await get('48.80001,2.301')).json.sources[0].state, 'unavailable');
        assert.equal((await get('46.2044,6.1432')).json.sources[0].state, 'unsupported');
        assert.equal((await get('4.9224,-52.3135')).json.sources[0].state, 'unsupported');

        now = Date.parse(at('15:11'));
        publishedMap = clone(map);
        publishedMap.meta = {product_datetime: at('15:10'), snapshot_id: 'snapshot-two'};
        publishedMap.product.update_time = at('15:10');
        const updated = await get('48.85661,2.3522');
        assert.equal(updated.json.warnings[0].description, undefined);

        now = Date.parse(at('15:17'));
        publishedMap = clone(publishedMap);
        publishedMap.meta.snapshot_id = 'ambiguous-clear';
        Object.assign(publishedMap.product.periods[0].timelaps.domain_ids[0], {max_color_id: 1, phenomenon_items: []});
        const conflictingClear = await get('48.85661,2.3522');
        assert.equal(conflictingClear.json.sources[0].state, 'unavailable');
        assert.deepEqual(conflictingClear.json.warnings, []);

        now = Date.parse(at('15:19'));
        publishedMap = map;
        assert.equal((await get('48.85661,2.3522')).json.sources[0].state, 'unavailable');
        now = Date.parse(at('16:00'));
        publishedMap = clone(map);
        publishedMap.meta = {product_datetime: at('15:58'), snapshot_id: 'snapshot-three'};
        publishedMap.product.update_time = at('15:58');
        publishedTexts = undefined;
        const expiredInterval = await get('48.85661,2.3522');
        assert.equal(expiredInterval.json.sources[0].state, 'current');
        assert.deepEqual(expiredInterval.json.warnings, []);
        now = Date.parse(at('16:06'));
        const verifiedClear = publishedMap;
        publishedMap = clone(verifiedClear);
        publishedMap.meta.snapshot_id = 'ambiguous-alert';
        const ambiguous = publishedMap.product.periods[0].timelaps.domain_ids[0].phenomenon_items[0].timelaps_items;
        ambiguous[0].end_time = at('17:00');
        ambiguous[1].begin_time = at('17:00');
        const conflictingAlert = await get('48.85661,2.3522');
        assert.equal(conflictingAlert.json.sources[0].state, 'unavailable');
        assert.deepEqual(conflictingAlert.json.warnings, []);

        now = Date.parse(at('16:08'));
        publishedMap = verifiedClear;
        assert.equal((await get('48.85661,2.3522')).json.sources[0].state, 'current');

        now = Date.parse(at('16:14'));
        publishedMap = clone(publishedMap);
        publishedMap.meta = {product_datetime: at('16:13'), snapshot_id: 'snapshot-four'};
        publishedMap.product.update_time = at('16:13');
        publishedMap.product.periods[0].timelaps.domain_ids[0].phenomenon_items[0].timelaps_items = [];
        const incomplete = await get('48.85661,2.3522');
        assert.equal(incomplete.json.sources[0].state, 'unavailable');
        assert.deepEqual(incomplete.json.warnings, []);
        now = Date.parse(at('16:20'));
        publishedMap = clone(publishedMap);
        publishedMap.meta = {product_datetime: at('16:19'), snapshot_id: 'snapshot-five'};
        publishedMap.product.update_time = at('16:19');
        publishedMap.product.periods[0].timelaps.domain_ids[1].max_color_id = [1];
        const malformedColor = await get('45.764,4.8357');
        assert.equal(malformedColor.json.sources[0].state, 'unavailable');
        assert.deepEqual(malformedColor.json.warnings, []);

        now = Date.parse(at('16:26'));
        publishedMap = clone(publishedMap);
        publishedMap.meta = {product_datetime: at('16:25'), snapshot_id: 'snapshot-six'};
        publishedMap.product.update_time = at('16:25');
        const corruptFlood = publishedMap.product.periods[0].timelaps.domain_ids[2].phenomenon_items[0];
        corruptFlood.phenomenon_id = ['4'];
        corruptFlood.phenomenon_max_color_id = [3];
        const malformedHazard = await get('48.8397,2.2397');
        assert.equal(malformedHazard.json.sources[0].state, 'unavailable');
        assert.deepEqual(malformedHazard.json.warnings, []);

        now = Date.parse(at('16:32'));
        publishedMap = undefined;
        assert.equal((await get('48.85661,2.3522')).json.sources[0].state, 'unavailable');
        assert.equal((await get('48.8,')).status, 400);
        assert.equal((await request(app.port, 'GET', '/weather/v000902/coord/48.8,2.1/warnings')).status, 404);
    } finally {
        await app.close();
    }
});

function reset(geocoder) {
    state.geocoder = geocoder;
    state.backendHits = [];
    state.backendScript = [];
    state.backendDelayMs = 0;
    state.geocoderCalls = 0;
}

function assertErrorResponse(res, status) {
    assert.equal(res.status, status);
    assert.match(res.headers['content-type'], /^text\/plain/);
    assert.equal(res.headers['cache-control'], 'no-store');
    assert.equal(res.headers['access-control-allow-origin'], '*');
    assert.equal(res.headers['set-cookie'], undefined);
    assert.doesNotMatch(res.text, /<html|http|\.net|\.com|key/i);
}

test('coordinate air forecast is separately requested, never stored by HTTP caches, and skips Korea', async () => {
    const calls = [];
    const forecast = {source: 'openweather', attribution: 'OpenWeather',
        retrievedAt: '2026-11-20T14:50:00.000Z', rows: [{
        at: '2026-11-20T15:00:00.000Z', pollutants: {pm25: 9, pm10: 12, o3: 0.02}, indexes: {owm: 2}
    }]};
    const app = await startApp({
        geocoder: () => ({
            coord: async loc => ({
                country: loc[0] > 0 ? 'KR' : 'UY', location: {lat: loc[0], long: loc[1]},
                kmaAddress: {name1: 'Seoul', name2: 'Jung-gu'}
            })
        }),
        loopback: async () => ({status: 200, json: true, body: {}}),
        airForecast: (location, country, now, callback) => {
            calls.push({location, country});
            callback(location.lon === -56.165 ? forecast : undefined);
        }
    });
    try {
        const weather = await request(app.port, 'GET', '/weather/v000903/coord/-34.901,-56.165');
        assert.equal(weather.json.airForecastAvailable, true);
        assert.equal(weather.json.rows, undefined);
        assert.equal(weather.headers['cache-control'], 'max-age=300');
        assert.deepEqual(calls, []);

        const response = await request(app.port, 'GET', '/weather/v000903/coord/-34.901,-56.165/air-forecast');
        assert.equal(response.status, 200);
        assert.equal(response.headers['cache-control'], 'no-store');
        assert.equal(response.headers['access-control-allow-origin'], '*');
        assert.deepEqual(response.json, forecast);
        if (process.env.TW_AIR_FORECAST_CAPTURE) {
            fs.writeFileSync(process.env.TW_AIR_FORECAST_CAPTURE, JSON.stringify({
                path: '/weather/v000903/coord/-34.901,-56.165/air-forecast',
                status: response.status,
                cacheControl: response.headers['cache-control'],
                body: response.json
            }, null, 2) + '\n');
        }
        assert.deepEqual(calls, [{location: {lat: -34.901, lon: -56.165}, country: 'UY'}]);

        const unavailable = await request(app.port, 'GET', '/weather/v000903/coord/-34.901,-56.166/air-forecast');
        assert.deepEqual(unavailable.json, {available: false});
        assert.equal(unavailable.headers['cache-control'], 'no-store');
        assert.equal(calls.length, 2);

        const korea = await request(app.port, 'GET', '/weather/v000903/coord/37.567,126.978');
        assert.equal(korea.json.airForecastAvailable, undefined);
        const koreanForecast = await request(app.port, 'GET', '/weather/v000903/coord/37.567,126.978/air-forecast');
        assert.deepEqual(koreanForecast.json, {available: false});
        assert.equal(calls.length, 2);
    } finally {
        await app.close();
    }
});

test('pollen forecast uses viewed ISO country, leaving Korea and unsupported ordinary weather intact', async () => {
    const fetched = [];
    const app = await startApp({
        geocoder: () => ({
            coord: async loc => ({
                country: loc[0] > 36 ? 'KR' : loc[0] > 0 ? 'JP' : 'UY',
                location: {lat: loc[0], long: loc[1]}, kmaAddress: {name1: 'Seoul'}
            })
        }),
        loopback: async () => ({status: 200, json: true, body: {current: {pollenGrade: 1}}}),
        pollenForecast: {
            supports: country => country === 'KR' || country === 'JP',
            fetch: (coordinate, country, now, callback) => {
                fetched.push({coordinate, country});
                callback(country === 'JP' ? {source: 'google', attribution: 'Google Maps', region: 'JP',
                    retrievedAt: '2026-11-20T15:56:10.000Z',
                    days: [{dateUtc: '2026-11-20', plants: [{code: 'JAPANESE_CEDAR'}], types: []}]} : undefined);
            }
        }
    });
    try {
        const weather = await request(app.port, 'GET', '/weather/v000903/coord/35.681,139.767', {'Accept-Language': 'ko-KR'});
        assert.equal(weather.json.pollenForecastAvailable, true);
        assert.equal(weather.json.days, undefined);
        assert.equal(weather.headers['cache-control'], 'max-age=300');
        assert.deepEqual(fetched, []);
        const forecast = await request(app.port, 'GET', '/weather/v000903/coord/35.681,139.767/pollen-forecast', {'Accept-Language': 'ko-KR'});
        assert.equal(forecast.status, 200);
        assert.equal(forecast.headers['cache-control'], 'no-store');
        assert.equal(forecast.json.region, 'JP');
        assert.equal(forecast.json.days[0].dateUtc, '2026-11-20');
        if (process.env.TW_POLLEN_FORECAST_CAPTURE) {
            fs.writeFileSync(process.env.TW_POLLEN_FORECAST_CAPTURE, JSON.stringify({
                path: '/weather/v000903/coord/35.681,139.767/pollen-forecast',
                status: forecast.status, cacheControl: forecast.headers['cache-control'], body: forecast.json
            }, null, 2) + '\n');
        }
        assert.deepEqual(fetched, [{coordinate: {lat: 35.681, lon: 139.767}, country: 'JP'}]);
        const korea = await request(app.port, 'GET', '/weather/v000903/coord/37.567,126.978');
        assert.equal(korea.json.current.pollenGrade, 1);
        const uy = await request(app.port, 'GET', '/weather/v000903/coord/-34.901,-56.165');
        assert.equal(uy.json.pollenForecastAvailable, undefined);
        assert.equal(uy.status, 200);
    } finally {
        await app.close();
    }
});

test('coordinate pollen route serves CAMS Europe local civil days and respects coordinate-scoped support', async () => {
    const app = await startApp({
        geocoder: () => ({
            coord: async loc => ({
                country: loc[0] > 45 ? 'FR' : 'ES',
                location: {lat: loc[0], long: loc[1]}
            })
        }),
        loopback: async () => ({status: 200, json: true, body: {current: {temp: 14}}}),
        pollenForecast: {
            supports: (country, location) => country === 'FR' || (country === 'ES' && Boolean(location && location.lat >= 30)),
            fetch: (coordinate, country, now, callback) => {
                callback({
                    source: 'cams_europe',
                    attribution: 'Copernicus Atmosphere Monitoring Service (CAMS) via Open-Meteo (CC BY 4.0)',
                    region: country,
                    timeZone: 'Europe/Paris',
                    unit: 'grains/m3',
                    aggregation: 'daily-max',
                    referenceTime: '2026-06-15T00:00:00.000Z',
                    retrievedAt: '2026-06-15T12:00:00.000Z',
                    days: [{dateLocal: '2026-06-15', hours: 24, plants: [{code: 'GRASS', concentration: 4.2}], types: []}]
                });
            }
        }
    });
    try {
        const paris = await request(app.port, 'GET', '/weather/v000903/coord/48.8566,2.3522');
        assert.equal(paris.json.pollenForecastAvailable, true);
        const forecast = await request(app.port, 'GET', '/weather/v000903/coord/48.8566,2.3522/pollen-forecast');
        assert.equal(forecast.status, 200);
        assert.equal(forecast.headers['cache-control'], 'no-store');
        assert.equal(forecast.json.source, 'cams_europe');
        assert.equal(forecast.json.unit, 'grains/m3');
        assert.equal(forecast.json.days[0].dateLocal, '2026-06-15');
        assert.equal(forecast.json.days[0].plants[0].concentration, 4.2);

        const tenerife = await request(app.port, 'GET', '/weather/v000903/coord/28.46,-16.25');
        assert.equal(tenerife.json.pollenForecastAvailable, undefined);
        const tenerifePollen = await request(app.port, 'GET', '/weather/v000903/coord/28.46,-16.25/pollen-forecast');
        assert.deepEqual(tenerifePollen.json, {available: false});
    } finally {
        await app.close();
    }
});

function queryPairs(url) {
    const q = url.indexOf('?') < 0 ? '' : url.slice(url.indexOf('?') + 1);
    return q ? q.split('&').map(p => p.split('=').map(decodeURIComponent)) : [];
}

// ---------- RT-1 / RT-2 / RT-3: every weather golden (versions × queries × languages) ----------
test('RT-1/RT-2 weather responses equal the Lambda goldens for every version, query and language', async () => {
    const app = await startApp();
    try {
        let checked = 0;
        for (const [key, golden] of Object.entries(goldens.weather)) {
            const [id, version, qname] = key.split('|');
            const c = cases.coord.find(x => x.id === id);
            reset(realGeocoder({kakao: c.kakao, google: c.google}));
            const query = cases.queries[qname] ? '?' + cases.queries[qname] : '';
            const p = (version === 'unversioned' ? '/weather/coord/' : '/weather/' + version + '/coord/') + c.loc + query;
            const res = await request(app.port, 'GET', p, c.acceptLanguage === null ? {} : {'Accept-Language': c.acceptLanguage});
            assert.equal(res.status, golden.status, key);
            if (golden.status !== 200) {
                assertErrorResponse(res, golden.status);
                continue;
            }
            assert.equal(res.text, JSON.stringify(golden.body), key + ' body incl. key order');
            assert.equal(res.headers['cache-control'], 'max-age=300');
            assert.equal(res.headers['content-type'], 'application/json; charset=utf-8');
            assert.equal(res.headers['access-control-allow-origin'], '*');
            assert.equal(res.headers['set-cookie'], undefined);
            assert.equal(state.backendHits.length, 1, key);
            const hit = state.backendHits[0];
            const lambda = golden.backend[0];
            assert.equal(hit.url.split('?')[0], lambda.url.split('?')[0], key + ' backend path');
            assert.deepEqual(queryPairs(hit.url), queryPairs(lambda.url), key + ' backend query pairs');
            const expected = require('../../lib/i18n/locale').resolve(c.acceptLanguage).tag;
            assert.equal(hit.acceptLanguage, expected, key + ' backend Accept-Language');
            checked++;
        }
        assert.ok(checked >= 90, 'checked ' + checked);
    }
    finally { await app.close(); }
});

test('RT-3 backend failures give 501 for every version', async () => {
    const app = await startApp({attemptMs: 500});
    try {
        for (const v of ['coord', 'v000901/coord', 'v000902/coord', 'v000903/coord']) {
            for (const behaviors of [
                [(q, r) => r.status(500).end(), (q, r) => r.status(500).end(), (q, r) => r.status(500).end()],
                [(q, r) => r.status(404).send('no')],
                [(q, r) => r.type('html').send('<html>oops</html>')]
            ]) {
                reset(realGeocoder({kakao: ['kakao.coord.seoul']}));
                state.backendScript = behaviors.slice();
                const res = await request(app.port, 'GET', '/weather/' + v + '/37.5665,126.9780', {'Accept-Language': 'ko-KR'});
                assertErrorResponse(res, 501);
                assert.equal(state.backendHits.length, behaviors.length, v);
            }
        }
    }
    finally { await app.close(); }
});

test('RT-4 query forwarding', async () => {
    const app = await startApp();
    try {
        reset(realGeocoder({kakao: ['kakao.coord.seoul']}));
        const res = await request(app.port, 'GET', '/weather/coord/37.5665,126.9780?temperatureUnit=F&a=1&a=2&x=%ED%95%9C&p=a+b&flag&bad=%E0%A4', {'Accept-Language': 'ko'});
        assert.equal(res.status, 200);
        assert.equal(state.backendHits[0].url.split('?')[1], 'temperatureUnit=F&a=2&x=%ED%95%9C&p=a%20b&flag=');
        const query = 'temperatureUnit=F&temperatureUnit=C&constructor=one&toString=two&__proto__=three';
        const legacyKeys = 'constructor=one&toString=two&__proto__=three';
        reset(realGeocoder({kakao: ['kakao.coord.seoul']}));
        const domestic = await request(app.port, 'GET', '/weather/coord/37.5665,126.9780?' + query, {'Accept-Language': 'ko'});
        assert.equal(domestic.status, 200);
        assert.equal(state.backendHits[0].url.split('?')[1], 'temperatureUnit=F&temperatureUnit=C&' + legacyKeys);
        reset({coord: () => Promise.resolve({name: 'n', country: 'US', address: 'a', location: {lat: 40.713, long: -74.006}})});
        const overseas = await request(app.port, 'GET', '/weather/coord/40.713,-74.006?' + query);
        assert.equal(overseas.status, 200);
        assert.equal(state.backendHits[0].url.split('?')[1], 'temperatureUnit=C&' + legacyKeys);
    }
    finally { await app.close(); }
});

test('RT-5 D5 preserves the geocoder input and canonicalizes the backend tag', async () => {
    const app = await startApp();
    try {
        const forms = [
            [undefined, 'en', 'en'], ['ko-KR,ko;q=0.9', 'ko', 'ko-KR'],
            ['ko,en-US;q=0.9,en;q=0.8', 'ko,en', 'ko'], ['KO-KR', 'KO', 'ko-KR'],
            ['ko&key=x', 'ko&key=x', 'en'], ['y'.repeat(70), 'en', 'en'],
            ['es-MX,es;q=0.9', 'es', 'es-MX'], ['es-ES', 'es', 'es-ES'],
            ['fr-CA', 'fr', 'fr-CA'], ['pt-BR', 'pt', 'pt-BR'],
            ['ja-JP', 'ja', 'ja-JP'], ['de-CH', 'de', 'de-CH'], ['zh-TW', 'zh', 'en']
        ];
        for (const [header, lang, backendLang] of forms) {
            let seen;
            reset({coord: (loc, l) => { seen = l; return Promise.resolve({name: 'n', country: 'US', address: 'a', location: {lat: loc[0], long: loc[1]}}); }});
            const res = await request(app.port, 'GET', '/weather/coord/40.7128,-74.0060', header === undefined ? {} : {'Accept-Language': header});
            assert.equal(res.status, 200, String(header));
            assert.equal(seen, lang);
            assert.equal(state.backendHits[0].acceptLanguage, backendLang);
            assert.equal(state.backendHits[0].url, '/v000901/dsf/coord/40.713,-74.006');
        }
    }
    finally { await app.close(); }
});

test('RT-6 coordinate geoinfo', async () => {
    const app = await startApp();
    try {
        reset(realGeocoder({kakao: ['kakao.coord.seoul']}));
        const res = await request(app.port, 'GET', '/geocode/v000903/coord/37.5665,126.9780', {'Accept-Language': 'ko-KR,ko;q=0.9'});
        assert.equal(res.status, 200);
        assert.equal(res.text, JSON.stringify(goldens.coord['seoul-ko'].body));
        assert.deepEqual(Object.keys(res.json), ['name', 'country', 'address', 'location', 'kmaAddress']);
        assert.equal(res.headers['cache-control'], 'max-age=2592000');
        assert.equal(res.headers['set-cookie'], undefined);
        assert.equal(state.backendHits.length, 0);
    }
    finally { await app.close(); }
});

test('RT-7 address geoinfo is the same for v000901 and v000903; the address is the rest of the path', async () => {
    const app = await startApp();
    try {
        const bodies = [];
        for (const v of ['v000903', 'v000901']) {
            reset(realGeocoder({google: ['google.addr.jamsil']}));
            const res = await request(app.port, 'GET', '/geocode/' + v + '/addr/' + encodeURIComponent('서울특별시 송파구 잠실동'));
            assert.equal(res.status, 200);
            assert.equal(res.headers['cache-control'], 'max-age=2592000');
            bodies.push(res.text);
        }
        assert.equal(bodies[0], bodies[1]);
        assert.equal(bodies[0], JSON.stringify(goldens.addr['jamsil-google'].body));
        let seen;
        reset({addr: a => { seen = a; return Promise.resolve({country: 'KR', address: a, location: {lat: 1, long: 2}}); }});
        const res = await request(app.port, 'GET', '/geocode/v000903/addr/a/b');
        assert.equal(res.status, 200);
        assert.equal(seen, 'a/b');
        assert.equal(res.json.address, 'a/b');
    }
    finally { await app.close(); }
});

test('RT-8 excluded shapes return 404 without any call', async () => {
    const app = await startApp();
    try {
        reset({coord() { throw new Error('called'); }, addr() { throw new Error('called'); }});
        const paths = ['/weather', '/weather/', '/geocode', '/weather/addr/x', '/weather/v000903/addr/x', '/geocode/coord/1,2',
            '/geocode/addr/x', '/geocode/v000901/coord/1,2', '/geocode/v000902/addr/x', '/weather/v000803/coord/1,2', '/weather/v000903/coord'];
        for (const p of paths) {
            const res = await request(app.port, 'GET', p);
            assertErrorResponse(res, 404);
            assert.equal(res.text, 'Not Found', p);
        }
        const post = await request(app.port, 'POST', '/weather/coord/1,2');
        assertErrorResponse(post, 404);
        // Other spellings are not gateway paths (CloudFront patterns are case-sensitive).
        for (const p of ['/WEATHER/coord/40.7128,-74.0060', '/Geocode/v000903/coord/1,2']) {
            const res = await request(app.port, 'GET', p);
            assert.equal(res.status, 404, p);
            assert.match(res.headers['content-type'], /html/, p + ' reaches the legacy handlers');
        }
        // An unknown version spelling under /weather/ is an excluded shape.
        assertErrorResponse(await request(app.port, 'GET', '/weather/V000903/coord/40.7128,-74.0060'), 404);
        assert.equal(state.geocoderCalls, 0);
        assert.equal(state.backendHits.length, 0);
    }
    finally { await app.close(); }
});

test('RT-9 input rules', async () => {
    const app = await startApp();
    try {
        reset({coord: () => Promise.resolve({name: 'n', country: 'US', address: 'a', location: {lat: 1, long: 2}}),
               addr: () => Promise.resolve({country: 'KR', address: 'a', location: {lat: 1, long: 2}})});
        for (const loc of ['abc,1', '1', '91,0', '0,181', 'NaN,1']) {
            assertErrorResponse(await request(app.port, 'GET', '/weather/coord/' + loc), 400);
            assertErrorResponse(await request(app.port, 'GET', '/geocode/v000903/coord/' + loc), 400);
        }
        for (const loc of ['0,0', ',', '0.0004,-0.0004']) {
            assertErrorResponse(await request(app.port, 'GET', '/weather/coord/' + loc), 404);
        }
        const three = await request(app.port, 'GET', '/weather/coord/40.7128,-74.0060,5');
        assert.equal(three.status, 200, 'extra parts are ignored like the Lambda');
        assert.equal(state.backendHits.pop().url, '/v000901/dsf/coord/1,2');
        assertErrorResponse(await request(app.port, 'GET', '/geocode/v000903/addr/' + 'a'.repeat(201)), 400);
        assert.equal((await request(app.port, 'GET', '/geocode/v000903/addr/' + 'a'.repeat(200))).status, 200);
        assertErrorResponse(await request(app.port, 'GET', '/weather/coord/%ZZ'), 400);
        assertErrorResponse(await request(app.port, 'GET', '/geocode/v000903/addr/%E0%A4%A'), 400);
    }
    finally { await app.close(); }
});

test('RT-10 error bodies leak nothing', async () => {
    const app = await startApp({attemptMs: 500});
    try {
        reset({coord: () => Promise.reject(new Error('url=https://maps.googleapis.com/x?key=SECRET-KEY-VALUE failed'))});
        assertErrorResponse(await request(app.port, 'GET', '/geocode/v000903/coord/40.7128,-74.0060'), 501);
        reset(realGeocoder({kakao: ['kakao.coord.seoul']}));
        state.backendScript = [0, 1, 2].map(() => (q, r) => r.status(500).send('Error: url=http://internal.example.net/v000901 key=abc'));
        const res = await request(app.port, 'GET', '/weather/coord/37.5665,126.9780');
        assertErrorResponse(res, 501);
        assert.equal(res.text, 'Not Implemented');
    }
    finally { await app.close(); }
});

test('RT-11 backend retries and redirects', async () => {
    const app = await startApp({attemptMs: 200, deadlineMs: 2000});
    const ok = (q, r) => backendHandler.call(null, q, r);
    const scenarios = [
        {name: 'a 503,503,200', script: [(q, r) => r.status(503).end(), (q, r) => r.status(503).end()], status: 200, hits: 3},
        {name: 'b 404', script: [(q, r) => r.status(404).end()], status: 501, hits: 1},
        {name: 'c slow then 200', script: [(q, r) => setTimeout(() => r.json({late: true}), 400)], status: 200, hits: 2},
        {name: 'd reset then 200', script: [(q, r) => q.socket.destroy()], status: 200, hits: 2},
        {name: 'e redirect', script: [(q, r) => r.redirect('/weather/coord/1,2')], status: 501, hits: 1},
        {name: 'f all time out', script: [0, 1, 2].map(() => (q, r) => setTimeout(() => r.json({}), 1500)), status: 501, hits: 3}
    ];
    try {
        for (const s of scenarios) {
            reset(realGeocoder({kakao: ['kakao.coord.seoul']}));
            state.backendScript = s.script.slice();
            const started = Date.now();
            const res = await request(app.port, 'GET', '/weather/v000903/coord/37.5665,126.9780', {'Accept-Language': 'ko'});
            assert.equal(res.status, s.status, s.name);
            // Hits are recorded when the stub receives the request; wait for stragglers.
            await sleep(50);
            assert.equal(state.backendHits.filter(h => h.url.startsWith('/v000903/kma/addr/')).length, s.hits, s.name);
            assert.ok(Date.now() - started < 2100, s.name + ' within the deadline');
            if (s.status === 200) { assert.equal(res.json.name, '명동'); }
        }
        void ok;
    }
    finally { await app.close(); }
});

test('RT-12 the request deadline ends a stuck request with 501', async () => {
    const app = await startApp({deadlineMs: 300, attemptMs: 3000});
    try {
        reset(realGeocoder({kakao: ['kakao.coord.seoul']}));
        state.backendScript = [() => {}];
        const started = Date.now();
        const res = await request(app.port, 'GET', '/weather/coord/37.5665,126.9780', {'Accept-Language': 'ko'});
        const elapsed = Date.now() - started;
        assertErrorResponse(res, 501);
        assert.ok(elapsed >= 280 && elapsed < 800, 'elapsed ' + elapsed);
    }
    finally { await app.close(); }
});

test('RT-13 in-flight limit, and aborted clients release their slots', async () => {
    const app = await startApp({maxInflight: 2});
    try {
        const usGeo = {coord: loc => Promise.resolve({name: 'n', country: 'US', address: 'a', location: {lat: loc[0], long: loc[1]}})};
        reset(usGeo);
        state.backendDelayMs = 1000;
        const first = await Promise.all([0, 1, 2, 3, 4].map(() => request(app.port, 'GET', '/weather/coord/40.7128,-74.0060')));
        assert.deepEqual(first.map(r => r.status).sort(), [200, 200, 503, 503, 503]);
        first.filter(r => r.status === 503).forEach(r => {
            assert.equal(r.headers['retry-after'], '5');
            assertErrorResponse(r, 503);
        });
        // Two clients abort at 100 ms while their handlers wait for the 1 s backend.
        const aborted = await Promise.all([0, 1].map(() => request(app.port, 'GET', '/weather/coord/40.7128,-74.0060', {}, 100)));
        assert.ok(aborted.every(r => r.aborted), JSON.stringify(aborted.map(r => r.aborted ? 'aborted' : r.status)));
        await sleep(1300);          // the aborted handlers finish when the backend answers
        state.backendDelayMs = 0;
        const after = await Promise.all([0, 1].map(() => request(app.port, 'GET', '/weather/coord/40.7128,-74.0060')));
        assert.deepEqual(after.map(r => r.status), [200, 200], 'both slots were released');
    }
    finally { await app.close(); }
});

test('RT-14 OPTIONS, HEAD, no cookies, and the mount order in app.js', async () => {
    const app = await startApp();
    try {
        reset({coord() { throw new Error('called'); }});
        const options = await request(app.port, 'OPTIONS', '/weather/v000903/coord/1,2', {'Origin': 'https://example.test', 'Access-Control-Request-Method': 'GET'});
        assert.equal(options.status, 204);
        assert.equal(options.headers['access-control-allow-origin'], '*');
        assert.equal(state.geocoderCalls, 0);
        reset(realGeocoder({kakao: ['kakao.coord.seoul']}));
        const head = await request(app.port, 'HEAD', '/weather/coord/37.5665,126.9780', {'Accept-Language': 'ko'});
        assert.equal(head.status, 200);
        assert.equal(head.text, '');
        assert.equal(head.headers['cache-control'], 'max-age=300');
        assert.equal(head.headers['set-cookie'], undefined);
    }
    finally { await app.close(); }
    const source = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
    const corsAt = source.indexOf('app.use(cors());');
    const gatewayAt = source.indexOf("app.use(require('./routes/gateway'));");
    const sessionAt = source.indexOf('app.use(session(');
    assert.ok(corsAt >= 0 && gatewayAt > corsAt && sessionAt > gatewayAt, 'cors → gateway → session');
});

test('RT-15 handler exceptions become text/plain 501', async () => {
    const app = await startApp();
    try {
        reset({coord() { throw new Error('sync failure'); }});
        assertErrorResponse(await request(app.port, 'GET', '/geocode/v000903/coord/40.7128,-74.0060'), 501);
        reset({coord: () => Promise.reject(new TypeError('async failure'))});
        assertErrorResponse(await request(app.port, 'GET', '/weather/v000902/coord/40.7128,-74.0060'), 501);
    }
    finally { await app.close(); }
});

test('RT-16 one log line per request with the spec fields and no raw location or key', async () => {
    const app = await startApp();
    try {
        logLines.length = 0;
        reset(realGeocoder({kakao: ['kakao.coord.seoul']}));
        await request(app.port, 'GET', '/weather/v000903/coord/37.5665,126.9780?x=1', {'Accept-Language': 'ko'});
        const line = logLines.find(l => l.startsWith('gateway {'));
        assert.ok(line, logLines.join('\n'));
        const info = JSON.parse(line.slice('gateway '.length));
        assert.deepEqual(Object.keys(info), ['route', 'version', 'cache', 'provider', 'backend', 'ms', 'status']);
        assert.equal(info.version, 'v000903');
        assert.equal(info.cache, 'miss');
        assert.equal(info.provider, 'kakao');
        assert.equal(info.backend, 200);
        assert.equal(info.status, 200);
        assert.doesNotMatch(line, /37\.5665|126\.978|kakao-key/);
    }
    finally { await app.close(); }
});

test('#2635 typed backend outages preserve deadline, CORS and no-store without retry', async () => {
    const app = await startApp();
    try {
        for (const seconds of [37, 8000]) {
            for (const version of ['v000901', 'v000902', 'v000903']) {
                reset(null);
                // Bypass only geocoding; use the production HTTP loopback and gateway.
                state.geocoder = {coord: () => Promise.resolve({country: 'JP', location: {lat: 35.68, long: 139.76}})};
                const retryAt = Date.now() + seconds * 1000;
                state.backendScript = [(q, r) => r.status(503).json({code: 'EWEATHERUNAVAILABLE', retryAt})];
                const res = await request(app.port, 'GET', '/weather/' + version + '/coord/35.68,139.76');
                assertErrorResponse(res, 503);
                assert.equal(res.text, 'Service Unavailable');
                assert.match(res.headers['retry-after'], /^[1-9]\d*$/);
                assert(Number(res.headers['retry-after']) <= Math.min(3600, seconds));
                assert.equal(state.backendHits.length, 1);
            }
        }
        for (const body of [{code: 'OTHER', retryAt: Date.now() + 5000}, {code: 'EWEATHERUNAVAILABLE', retryAt: 'bad'}]) {
            reset({coord: () => Promise.resolve({country: 'JP', location: {lat: 35.68, long: 139.76}})});
            state.backendScript = Array.from({length: 3}, () => (q, r) => r.status(503).json(body));
            assertErrorResponse(await request(app.port, 'GET', '/weather/v000903/coord/35.68,139.76'), 501);
            assert.equal(state.backendHits.length, 3);
        }
    } finally { await app.close(); }
});

test('marked v000903 forecast strips its date and revalidates the final JSON', async () => {
    const app = await startApp();
    const path = '/weather/v000903/coord/37.5665,126.9780?temperatureUnit=C';
    try {
        reset(realGeocoder({kakao:Array(3).fill('kakao.coord.seoul')}));
        const term = '최저 0℃, 춘분';
        const corrected = '최저 0℃, 맑음';
        for (const summary of [term,term,corrected]) {
            state.backendScript.push((req,res) => res.json({current:{summary,summaryForDate:'2001-03-20'}}));
        }
        const headers = {'Accept-Language':'ko'};
        const first = await request(app.port,'GET',path,headers);
        assert.equal(first.status,200);
        assert.deepEqual(first.json.current, {summary: term});
        assert.equal(first.headers['cache-control'],'max-age=0, must-revalidate');
        assert.match(first.headers.vary,/Accept-Language/i);
        assert.ok(first.headers.etag);
        headers['If-None-Match'] = first.headers.etag;
        assert.equal((await request(app.port,'GET',path,headers)).status,304);
        const refreshed = await request(app.port,'GET',path,headers);
        assert.equal(refreshed.status,200);
        assert.equal(refreshed.json.current.summary,corrected);
        assert.notEqual(refreshed.headers.etag,first.headers.etag);
    } finally {
        await app.close();
    }
});


test('weather gateway caps Korean summary freshness at KST midnight and keeps control headers', async () => {
    const app = await startApp();
    const realNow = Date.now;
    const nearMidnight = Date.parse('2026-09-24T14:59:00Z');
    let now = nearMidnight;
    Date.now = () => now;
    const summary = '어제와 비슷, 맑음';
    async function forecast(country, version, current, finishAt = nearMidnight, language = 'en', query = '', forecastNarrative) {
        now = nearMidnight;
        const kmaAddress = country === 'KR' ? {name1: '서울특별시', name2: '종로구', name3: '청운효자동'} : undefined;
        reset({coord: () => Promise.resolve({country, kmaAddress, location: {lat: 37.5665, long: 126.978}})});
        state.backendScript.push((req, res) => {
            now = finishAt;
            res.json({current, forecastNarrative});
        });
        const path = '/weather/' + version + '/coord/37.5665,126.9780' + query;
        const response = await request(app.port, 'GET', path, {'Accept-Language': language});
        assert.equal(response.status, 200);
        assert.match(response.headers.vary, /Accept-Language/i);
        assert.equal(state.backendHits[0].acceptLanguage, language);
        return response;
    }
    try {
        const unmarked = await forecast('KR', 'v000903', {summary});
        assert.equal(unmarked.headers['cache-control'], 'max-age=60, must-revalidate');
        assert.deepEqual(unmarked.json.current, {summary});

        const crossedMidnight = await forecast('KR', 'v000903', {summary}, Date.parse('2026-09-24T15:00:00Z'));
        assert.equal(crossedMidnight.headers['cache-control'], 'max-age=0, must-revalidate');

        for (const [date, ttl] of [['2026-09-24', 60], ['2026-02-30', 0], ['', 0], [null, 0]]) {
            const marked = await forecast('KR', 'v000903', {summary, summaryForDate: date});
            assert.equal(marked.headers['cache-control'], 'max-age=' + ttl + ', must-revalidate');
            assert.deepEqual(marked.json.current, {summary});
        }
        const validFrom = nearMidnight / 1000 - 30;
        const first = {summary, summary1st: '비', summary1stMeta: {
            kind: 'weather', id: 'kr:20260924:rain:ongoing', validFrom, expiresAt: validFrom + 55
        }};
        const second = {summary2nd: '최고 27℃, 최저 18℃', summary2ndMeta: {
            ...first.summary1stMeta, kind: 'range', id: 'kr:20260924:range'
        }};
        const ranked = {...first, ...second};
        const shortLived = await forecast('KR', 'v000903', ranked, nearMidnight + 1100, 'ko');
        assert.equal(shortLived.headers['cache-control'], 'max-age=23, must-revalidate');
        assert.ok(shortLived.headers.etag);
        assert.deepEqual(shortLived.json.current, ranked);
        const expired = await forecast('KR', 'v000903', ranked, nearMidnight + 25000, 'ko');
        assert.equal(expired.headers['cache-control'], 'max-age=0, must-revalidate');
        assert.equal(expired.headers.etag, shortLived.headers.etag);
        const throughMidnight = {...first, summary1stMeta: {...first.summary1stMeta, expiresAt: validFrom + 600}};
        assert.equal((await forecast('KR', 'v000903', throughMidnight, nearMidnight, 'ko'))
            .headers['cache-control'], 'max-age=60, must-revalidate');
        // Prose rewritten for one caller's units stays private even when ranked rows carry their own lifetime.
        const narrative = {text: 'Pluie de 0,2 in', translation: {language: 'fr'}};
        const personal = await forecast('KR', 'v000903', ranked, nearMidnight, 'ko', '?precipitationUnit=in', narrative);
        assert.equal(personal.headers['cache-control'], 'private, no-store');
        assert.deepEqual(personal.json.current, ranked);
        assert.deepEqual(personal.json.forecastNarrative, narrative);
        const shared = await forecast('KR', 'v000903', ranked, nearMidnight, 'ko', '', narrative);
        assert.equal(shared.headers['cache-control'], 'max-age=25, must-revalidate');
        const malformed = [
            {summary, ...second},
            {...first, summary1stMeta: undefined},
            {...first, summary1stMeta: {...first.summary1stMeta, kind: 'future'}},
            {...first, summary1stMeta: {...first.summary1stMeta, validFrom: nearMidnight / 1000 + 1}},
            {...ranked, summary2ndMeta: {...second.summary2ndMeta, expiresAt: validFrom + 56}}
        ];
        for (const invalid of malformed) {
            assert.equal((await forecast('KR', 'v000903', invalid, nearMidnight, 'ko'))
                .headers['cache-control'], 'max-age=0, must-revalidate');
        }
        for (const [country, version, current] of [
            ['KR', 'v000903', {}], ['KR', 'v000903', {summary: ''}],
            ['KR', 'v000902', {summary}], ['JP', 'v000903', {summary}]
        ]) {
            const control = await forecast(country, version, current);
            assert.equal(control.headers['cache-control'], 'max-age=300');
            assert.deepEqual(control.json.current, current);
        }
    } finally {
        Date.now = realNow;
        await app.close();
    }
});
