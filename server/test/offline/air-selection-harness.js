/* Loopback application for the explicit air selection tests (#3534).
 * Mounts the real gateway, the real v000901-v000903 index routers, their KMA and DSF routers with the
 * complete middleware, and the widgets' /ww router in one Express app, as app.js orders them.
 * Weather comes from the synthetic KMA fixture (rss-response-smoke) and a synthetic overseas timeline
 * (vc-synthetic). AirKorea stations, the observation cache, budgets and the narrative are in-memory
 * models with synthetic rows. Collection, push and nation routes are empty routers. Any provider call
 * that a test does not script throws. No Mongo and no socket outside 127.0.0.1.
 * TW_SELECTION_SERVER selects another server/ tree (the smoke compares the base revision with it).
 */
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const path = require('path');
const express = require('express');
const serverRoot = path.resolve(process.env.TW_SELECTION_SERVER || path.join(__dirname, '../..'));
process.env.TW_REPO = path.dirname(serverRoot);
if (!process.env.TW_SMOKE_OUTPUT_DIR) {
    process.env.TW_SMOKE_OUTPUT_DIR = fs.mkdtempSync(path.join(require('os').tmpdir(), 'air-selection-'));
}
const kma = require('./rss-response-smoke');
const vc = require(path.join(serverRoot, 'test/offline/vc-weather-smoke'));
const {syntheticTimeline} = require('./vc-synthetic');
const {memoryModel} = require('./air-harness');

const KMA_NOW = Date.parse('2026-09-24T00:10:00Z');     // 09:10 KST, the fixed clock of the KMA harness
const VC_NOW = Date.parse('2026-09-26T07:04:30Z');      // the fixed clock of the overseas harness
const SEOUL = kma.locations[0];
const TOKYO = {name: 'Tokyo', lat: 35.68, lon: 139.76};
const KEYS = {google_key: 'synthetic-google-key-0001', owm_keys: [{key: 'synthetic-owm-key-00001'}], aqi_keys: [{key: 'synthetic-waqi-token-01'}]};
const UNITS = 'temperatureUnit=C&windSpeedUnit=m%2Fs&pressureUnit=hPa&distanceUnit=km&precipitationUnit=mm&airUnit=airkorea&airForecastSource=kaq';

const pad = n => String(n).padStart(2, '0');
/** Overseas weather: Tokyo from the day before yesterday through the forecast; any other place is a provider failure. */
const tokyoWeather = params => Math.abs(params.lat - TOKYO.lat) < 0.02 && Math.abs(params.lon - TOKYO.lon) < 0.02 ?
    syntheticTimeline('Asia/Tokyo', '2026-09-24', 10, {now: VC_NOW}) : new Error('synthetic weather failure');
/** AirKorea wall time (KST) of an instant. */
function kstTime(ms) {
    const d = new Date(ms + 9 * 3600000);
    return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()) + ' ' + pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes());
}
/** Synthetic AirKorea row observed `hours` before the KMA clock's 09:00. */
function row(stationName, hours, values) {
    const at = Date.parse('2026-09-24T00:00:00Z') - hours * 3600000;
    return Object.assign({stationName, mangName: '도시대기', date: new Date(at), dataTime: kstTime(at),
        pm10Value: 31, pm25Value: 14, o3Value: 0.03, no2Value: 0.01, so2Value: 0.003, coValue: 0.4,
        pm10Grade: 2, pm25Grade: 1, khaiValue: 55, khaiGrade: 2}, values);
}
const station = (stationName, offset) => ({stationName, geo: [SEOUL.gCoord.lon + offset, SEOUL.gCoord.lat]});

/** In-memory AirKorea station list and observations, answering the reader's queries like Mongo. */
function stationStore(stations, rows) {
    const store = {stations, rows, queries: [], hold: false, held: [], fail: false};
    function query(name, filter, select) {
        store.queries.push({model: name, filter});
        let list = select(filter);
        const q = {sort(order) { const [key] = Object.keys(order); list = list.slice().sort((a, b) => order[key] * (+a[key] - +b[key])); return q; },
            limit(n) { list = list.slice(0, n); return q; }, lean() { return q; }, maxTimeMS() { return q; },
            exec(callback) {
                const answer = () => store.fail ? callback(new Error('synthetic store failure')) : callback(null, list.map(r => Object.assign({}, r)));
                if (store.hold) { store.held.push(answer); } else { setImmediate(answer); }
            }};
        return q;
    }
    store.models = {
        modelMsrStnInfo: {find: filter => query('stations', filter, f => {
            const [lon, lat] = f.geo.$near;
            const far = s => Math.hypot(s.geo[0] - lon, s.geo[1] - lat);
            return store.stations.filter(s => far(s) <= f.geo.$maxDistance).sort((a, b) => far(a) - far(b));
        })},
        arpltnKeco: {find: filter => query('observations', filter, f =>
            store.rows.filter(r => r.stationName === f.stationName && r.date > f.date.$gt))}
    };
    store.release = () => store.held.splice(0).forEach(fn => fn());
    return store;
}
function narrativeModel(rows) {
    const model = {reads: 0, find: () => { model.reads++; const q = {sort: () => q, limit: () => q, lean: () => q, maxTimeMS: () => q, exec: cb => setImmediate(() => cb(null, rows))}; return q; }};
    return model;
}
/** Dust in every text the weather sources can carry: an observed yellow dust, a yellow dust warning above a heavy rain one, and mid-term prose. */
function dusty(fixture) {
    const zone = (areaCode, warnVar) => ({active: true, areaCode, warnVar, warnStress: 0});
    fixture.stnWeather = {weather: '황사'};
    fixture.zoneRows = [zone('L1100000', 9), zone('L1100000', 2)];
    fixture.forecast.wfsv = 'Synthetic outlook: elevated particulate pollution expected.';
}
/** Rewrites the stored overseas observations of an app to a haze report, as an older stored row could hold. */
function hazeRows(app) {
    const haze = value => { Object.keys(value || {}).forEach(key => {
        if (key === 'summary' && typeof value[key] === 'string') { value[key] = 'haze'; } else if (value[key] && typeof value[key] === 'object') { haze(value[key]); }
    }); };
    app.vcHarness.dsfRows.forEach(haze);
    return app.vcHarness.dsfRows.size;
}
const cachedObservation = (provider, at) => ({provider, stationBased: false, observedAt: new Date(at).toISOString(),
    pollutants: {pm10: 44, pm25: 22, o3: 0.04, no2: 0.01, so2: 0.004, co: 0.3}, indexes: {}, attribution: 'Synthetic ' + provider});
/** Shared provider stores, optionally with a cached automatic observation for a cell. */
function airStores(cell, at) {
    const cache = memoryModel();
    if (cell) {
        cache.rows[cell] = {_id: cell, outcome: 'ok', provider: 'google', observation: cachedObservation('google', at),
            fetchedAt: new Date(at), expireAt: new Date(at + 25 * 60000)};
    }
    return {'air.observation.cache.model': cache, 'air.provider.usage.model': memoryModel()};
}
/** The one package the KMA controllers need beyond the gateway dependency set; only %02d-style patterns are used. */
function sprintf() {
    const args = Array.from(arguments);
    return args.shift().replace(/%(0?)(\d*)[ds]/g, (m, zero, width) => String(args.shift()).padStart(Number(width || 0), zero ? '0' : ' '));
}
sprintf.sprintf = sprintf;

/**
 * @param options {version: '1.0'|'2.0', stations, rows, kmaStores, vcStores, narrative, country, axios, airForecast, pollenForecast,
 *   gatewayDeps, dustForecast, locale, fixture(fixture),
 *   external: {provider id: function answering fetchCurrent}} — external enables those sources through a test-only policy
 */
async function start(options) {
    options = Object.assign({version: '2.0', locale: 'ko'}, options);
    const log = {lines: []};
    ['info', 'warn', 'error', 'debug', 'verbose', 'silly'].forEach(level => { log[level] = (...args) => log.lines.push({level, text: args.map(a => a && a.message || String(a)).join(' ')}); });
    const keco = stationStore(options.stations || [station('synthetic-near', 0.01), station('synthetic-second', 0.05)],
        options.rows || [row('synthetic-near', 0), row('synthetic-near', 1, {pm10Value: 90}), row('synthetic-second', 0, {pm10Value: 70, pm25Value: 60})]);
    const kmaStores = options.kmaStores || airStores();
    const vcStores = options.vcStores || airStores(TOKYO.lat.toFixed(2) + ',' + TOKYO.lon.toFixed(2), VC_NOW - 10 * 60000);
    const provider = {calls: []};
    const refuse = {get(url) { provider.calls.push(url); throw new Error('Unexpected air provider HTTP'); }, post(url) { provider.calls.push(url); throw new Error('Unexpected air provider HTTP'); }};
    const axios = options.axios || refuse;
    const modules = {axios};
    try { require.resolve('sprintf'); } catch (e) { modules.sprintf = sprintf; }
    if (options.external) {
        const {createPolicy, DEADLINE_MS} = require(path.join(serverRoot, 'lib/air/selectionPolicy'));
        const injected = {policy: createPolicy({airkorea: true, openweather: true, visualcrossing: true}), createPolicy, DEADLINE_MS};
        const byId = {};
        Object.keys(options.external).forEach(id => { byId[id] = {id, label: id, stationBased: false, isConfigured: () => true,
            fetchCurrent(gCoord, deps, callback) { provider.calls.push(id); options.external[id](callback); }}; });
        Object.assign(modules, {'./selectionPolicy': injected, '../air/selectionPolicy': injected, '../air/providers/index': {byId}});
    }
    const fixture = kma.makeFixture(SEOUL, 'equal');
    fixture.country = options.country;
    if (options.fixture) { options.fixture(fixture); }
    const narrative = narrativeModel(options.narrative || []);
    const kmaHarness = kma.createHarness(options.version, fixture, {realAirKorea: true, keyString: KEYS, modules,
        airModels: Object.assign({}, kmaStores, keco.models, {modelMinuDustFrcst: options.dustForecast || {find: () => { const q = {lean: () => q, exec: cb => setImmediate(() => cb(null, []))}; return q; }},
            modelKmaForecastNarrative: narrative})});
    const vcHarness = vc.createHarness(tokyoWeather, {keyString: KEYS, models: vcStores, packages: modules});
    function indexRouter(version) {
        const file = path.join(serverRoot, 'routes', version, 'index.js');
        const mod = {exports: {}};
        const localRequire = id => {
            if (/route\.kma\./.test(id)) {
                return id.includes('v000903') ? kmaHarness.router : kmaHarness.load(path.resolve(path.dirname(file), id) + '.js');
            }
            if (/route\.dsf\.coord/.test(id)) { return vcHarness.load(path.resolve(path.dirname(file), id) + '.js'); }
            if (/\/lib\//.test(id)) { return require(path.resolve(path.dirname(file), id)); }
            return id.startsWith('.') ? express.Router() : require(id);
        };
        new Function('require', 'module', 'exports', 'log', fs.readFileSync(file, 'utf8'))(localRequire, mod, mod.exports, log);
        return mod.exports;
    }
    const app = express();
    app.set('env', 'test');
    let port;
    const hits = {geocoder: 0, loopback: []};
    const transport = require(path.join(serverRoot, 'lib/geocoder/transport'));
    const agent = new http.Agent({keepAlive: false});
    const geocoder = {coord: async loc => {
        hits.geocoder++;
        const korea = loc[0] < 39 && loc[1] < 132;
        return Object.assign({name: korea ? '청운효자동' : 'Tokyo', country: korea ? 'KR' : 'JP', address: korea ? 'Synthetic Seoul' : 'Synthetic Tokyo',
            location: {lat: loc[0], long: loc[1]}}, korea ? {kmaAddress: {name1: SEOUL.town.first, name2: SEOUL.town.second, name3: SEOUL.town.third}} : {});
    }};
    app.use(require(path.join(serverRoot, 'routes/gateway')).createGatewayRouter(Object.assign({
        geocoder: () => geocoder, log,
        loopback: (p, headers, timeoutMs, signal) => { hits.loopback.push(p); return transport.getJson('http://127.0.0.1:' + port + p, {headers, timeoutMs, signal, agent}); },
        airForecast: options.airForecast, pollenForecast: options.pollenForecast
    }, options.gatewayDeps)));
    app.use((req, res, next) => { res.__ = key => key; res.getLocale = () => options.locale; next(); });
    for (const version of ['v000901', 'v000902', 'v000903']) { app.use('/' + version, indexRouter(version)); }
    app.use('/ww', vcHarness.load(path.join(serverRoot, 'routes/worldweather/routeWeather.js')));
    const server = http.createServer(app);
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    port = server.address().port;
    function request(target, headers, method) {
        return new Promise((resolve, reject) => {
            const req = http.request({host: '127.0.0.1', port, method: method || 'GET', path: target, headers: headers || {}, agent}, res => {
                const chunks = [];
                res.on('data', c => chunks.push(c));
                res.on('end', () => {
                    const text = Buffer.concat(chunks).toString('utf8');
                    let body;
                    try { body = JSON.parse(text); } catch (e) { body = undefined; }
                    resolve({status: res.statusCode, headers: res.headers, text, body});
                });
            });
            req.setTimeout(15000, () => req.destroy(new Error('No response within 15 s: ' + target)));
            req.on('error', reject);
            req.end();
        });
    }
    return {request, keco, narrative, kmaStores, vcStores, provider, hits, log, kmaHarness, vcHarness, fixture, port,
        close: () => new Promise(resolve => server.close(resolve))};
}

const seoulAddress = '/' + [SEOUL.town.first, SEOUL.town.second, SEOUL.town.third].map(encodeURIComponent).join('/');
const paths = {
    kmaAddr: '/v000903/kma/addr' + seoulAddress,
    kmaCoord: '/v000903/kma/coord/' + SEOUL.gCoord.lat + ',' + SEOUL.gCoord.lon,
    dsf: '/v000903/dsf/coord/' + TOKYO.lat + ',' + TOKYO.lon,
    gatewayKr: '/weather/v000903/coord/' + SEOUL.gCoord.lat + ',' + SEOUL.gCoord.lon,
    gatewayJp: '/weather/v000903/coord/' + TOKYO.lat + ',' + TOKYO.lon,
    seoulAddress, tokyo: TOKYO.lat + ',' + TOKYO.lon, seoul: SEOUL.gCoord.lat + ',' + SEOUL.gCoord.lon
};

/** Requests without the parameter, and callers that do not know it: their answers must not change. */
const omitted = {
    store: {
        fresh: {},
        fallback: {rows: [row('synthetic-near', 9), row('synthetic-second', 12)], kma: true},
        dust: {fixture: dusty, haze: true, narrative: '○ 전국 황사, 미세먼지 농도 나쁨'}
    },
    targets: {
        'kma-addr': paths.kmaAddr + '?' + UNITS,
        'kma-coord': paths.kmaCoord + '?' + UNITS,
        'kma-dust-forecast': paths.kmaAddr + '?airForecastSource=airkorea&airUnit=airnow',
        'dsf': paths.dsf + '?' + UNITS,
        'gateway-kr': paths.gatewayKr + '?' + UNITS,
        'gateway-jp': paths.gatewayJp + '?' + UNITS,
        'gateway-jp-malformed-pair': paths.gatewayJp + '?' + UNITS + '&clientNote=%ZZ&airProvider%ZZ=none',
        'kma-malformed-pair': paths.kmaAddr + '?' + UNITS + '&clientNote=%ZZ',
        'dsf-malformed-key': paths.dsf + '?' + UNITS + '&airProvider%ZZ=none',
        'v000902-kma': '/v000902/kma/coord/' + paths.seoul + '?' + UNITS + '&airProvider=none',
        'v000901-kma': '/v000901/kma/addr' + seoulAddress + '?' + UNITS + '&airProvider=none&airProvider=other',
        'v000902-dsf': '/v000902/dsf/coord/' + paths.tokyo + '?' + UNITS + '&airProvider=none',
        'v000901-dsf': '/v000901/dsf/coord/' + paths.tokyo + '?' + UNITS + '&airProvider=other',
        'gateway-v000902': '/weather/v000902/coord/' + paths.tokyo + '?' + UNITS + '&airProvider=none',
        'gateway-v000901': '/weather/v000901/coord/' + paths.seoul + '?' + UNITS + '&airProvider=none&airProvider=none',
        'gateway-unversioned': '/weather/coord/' + paths.tokyo + '?' + UNITS + '&airProvider=',
        'widget': '/ww/010000/current/2?gcode=' + paths.tokyo + '&' + UNITS + '&airProvider=none',
        'kma-special': '/v000903/kma/special?airProvider=other'
    }
};
/** What a client can observe, with the air work the request caused. Error pages carry stack traces and are not read. */
async function omittedAnswers(version, store) {
    const answers = {};
    for (const name of Object.keys(omitted.targets)) {
        const config = omitted.store[store];
        const app = await start({version, rows: config.rows, fixture: config.fixture, narrative: narrativeRows(config.narrative),
            kmaStores: config.kma ? airStores('37.57,126.98', KMA_NOW - 10 * 60000) : undefined, airForecast: () => {}, pollenForecast: {supports: () => true, fetch: () => {}}});
        try {
            if (config.haze) { await app.request(paths.dsf + '?' + UNITS); hazeRows(app); }
            const res = await app.request(omitted.targets[name], {'accept-language': 'ko-KR'});
            answers[name] = {status: res.status, cacheControl: res.headers['cache-control'] || null, vary: res.headers.vary || null,
                body: res.status === 200 ? crypto.createHash('sha256').update(res.text).digest('hex') : null,
                topLevel: res.body && !Array.isArray(res.body) ? Object.keys(res.body) : null,
                selection: res.status === 200 && (res.text.includes('airSelection') || res.text.includes('currentAir')),
                stationReads: app.keco.queries.length, cacheReads: app.kmaStores['air.observation.cache.model'].reads + app.vcStores['air.observation.cache.model'].reads,
                cacheKeys: Object.keys(app.kmaStores['air.observation.cache.model'].rows).concat(Object.keys(app.vcStores['air.observation.cache.model'].rows)),
                providerCalls: app.provider.calls.length};
        } finally { await app.close(); }
    }
    return answers;
}
const narrativeRows = text => [{stationId: 109, announcement: '2026-09-23T20:00:00Z', text: text || '○ 합성 예보 개황: 대체로 맑음'}];
module.exports = {dusty, hazeRows, omitted, omittedAnswers, narrativeRows, start, row, station, stationStore, airStores, cachedObservation, narrativeModel, kstTime, paths, UNITS, KEYS, KMA_NOW, VC_NOW, SEOUL, TOKYO, serverRoot};
