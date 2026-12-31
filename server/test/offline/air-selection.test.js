/* Run with Node >=16.20.2: TZ=UTC NODE_PATH=<async, express> node server/test/offline/air-selection.test.js
 * One explicit air source (#3534): reading the parameter, the server-owned policy, the choice of one AirKorea
 * station record, and the isolated single-source path through the shared cache, budgets and joins. Real modules
 * run in isolated VMs; axios, provider adapters and Mongo models are synthetic. The external sources are enabled
 * here through an injected policy only: production has no way to enable them. No network, Mongo or app startup.
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {createLoader, memoryModel, fakeAxios, logger} = require('./air-harness');
const {stationStore, station, row, cachedObservation, SEOUL, KMA_NOW, kstTime} = require('./air-selection-harness');

const plain = v => JSON.parse(JSON.stringify(v));
const lines = [];
const log = logger(lines);
const settle = async () => { for (let i = 0; i < 12; i++) { await new Promise(r => setImmediate(r)); } };
class Clock extends Date {
    constructor(...args) { super(...(args.length ? args : [KMA_NOW])); }
    static now() { return KMA_NOW; }
}
function modules(overrides, packages) {
    return createLoader({log, globals: {Date: Clock}, allowNodeModules: packages || ['async'], overrides: Object.assign({'config/config.js': {keyString: {}, vc: {}}}, overrides)});
}

// ---- parameter ---------------------------------------------------------------------------------
const selection = () => modules().load('lib/air/airSelection.js');
const url = query => '/v000903/kma/addr/x' + (query === undefined ? '' : '?' + query);

test('requests without the parameter are automatic, whatever else the query holds', () => {
    const {fromUrl} = selection();
    for (const query of [undefined, '', 'airUnit=airkorea', 'clientNote=%ZZ', 'airProvider%ZZ=none', '%ZZairProvider=none', 'airprovider=none',
        'AirProvider=none', 'airProviders=none', 'xairProvider=none', '[airProvider]=none', 'a=airProvider=none', 'air+Provider=none', 'airProvider.x=none']) {
        assert.equal(fromUrl(url(query)).kind, 'auto', String(query));
    }
});

test('each known name is read once, exactly, in any percent-encoding, and cannot be changed afterwards', () => {
    const {fromUrl} = selection();
    for (const name of ['none', 'airkorea', 'openweather', 'visualcrossing']) {
        for (const query of ['airProvider=' + name, 'airUnit=airkorea&airProvider=' + name + '&x=1', '%61irProvider=' + name,
            'airProvider=%' + name.charCodeAt(0).toString(16) + name.slice(1), 'clientNote=%ZZ&airProvider=' + name, 'airProvider%ZZ=other&airProvider=' + name]) {
            const read = fromUrl(url(query));
            assert.deepEqual(plain(read), {kind: 'explicit', requested: name}, query);
            assert.ok(Object.isFrozen(read));
        }
    }
});

test('a repeated, structured, empty, unknown or undecodable selector is invalid', () => {
    const {fromUrl} = selection();
    for (const query of ['airProvider', 'airProvider=', 'airProvider=None', 'airProvider=AIRKOREA', 'airProvider=+none', 'airProvider=none+', 'airProvider=none%20',
        'airProvider=google', 'airProvider=aqicn', 'airProvider=none,airkorea', 'airProvider=__proto__', 'airProvider=constructor', 'airProvider=%ZZ', 'airProvider=%',
        'airProvider=none&airProvider=none', 'airProvider=none&airProvider=airkorea', 'airProvider=none&%61irProvider=none', 'airProvider=none&airProvider=%ZZ',
        'airProvider[]=none', 'airProvider[0]=none', 'airProvider%5B%5D=none', 'airProvider[a]=none', 'airProvider[=none', 'airProvider=none&airProvider[x]=1',
        'airProvider=none?airProvider=none', 'airProvider=none%00']) {
        assert.equal(fromUrl(url(query)).kind, 'invalid', query);
    }
});

test('a redirect keeps every unrelated pair, whatever its name, beside one selector', () => {
    const {redirectQuery} = selection();
    const names = ['hasOwnProperty', '__proto__', 'constructor', 'toString', 'valueOf', 'note', 'o[k]', '한글', 'a&b=c'];
    const query = names.map((name, i) => encodeURIComponent(name) + '=v' + i).join('&');
    const read = suffix => [...new URLSearchParams(redirectQuery({originalUrl: url(query + suffix), airSelection: {requested: 'none'}},
        {airUnit: 'airkorea', temperatureUnit: 'C'}))];
    const kept = names.map((name, i) => [name, 'v' + i]);
    assert.deepEqual(plain(read('&airProvider=none')), kept.concat([['airUnit', 'airkorea'], ['temperatureUnit', 'C'], ['airProvider', 'none']]));
    assert.deepEqual(plain(read('&airUnit=aqicn&airUnit=airnow&temperatureUnit=(null)&%61irProvider=none')),
        kept.concat([['airUnit', 'aqicn'], ['airUnit', 'airnow'], ['temperatureUnit', 'C'], ['airProvider', 'none']]));
});

test('an observation without a time, a known source or a measured PM is not shown', () => {
    const {respond} = selection();
    const valid = {provider: 'airkorea', observedAt: '2026-09-24T00:00:00.000Z', pollutants: {pm10: 31}};
    const answer = changes => plain(respond({airSelection: {requested: 'airkorea'}, selectedAir: Object.assign({}, valid, changes)}, {}));
    assert.equal(answer({}).currentAir.observedAt, valid.observedAt);
    for (const changes of [{observedAt: null}, {observedAt: undefined}, {observedAt: ''}, {observedAt: 0}, {observedAt: false}, {observedAt: 'soon'},
        {provider: 'hasOwnProperty'}, {provider: null}, {pollutants: null}, {pollutants: {pm10: null, pm25: -1}}]) {
        assert.deepEqual(answer(changes), {airSelection: {requested: 'airkorea', source: null}}, JSON.stringify(changes));
    }
});

test('air fields, prose and summaries already in the assembled answer never survive; only this request\'s own are added', () => {
    const {respond} = selection();
    const stored = {currentAir: {source: 'google', pm10: {value: 1}}, airSelection: {requested: 'airkorea', source: 'google'}, forecastNarrative: {text: 'clear'}, summaryWeather: 'stored'};
    const build = () => Object.assign({current: Object.assign({t1h: 20, weather: '황사', yesterday: Object.assign({t1h: 19}, stored)}, stored), pollenForecastAvailable: true,
        midData: {forecast: {date: '20260924', wfsv: 'Synthetic clear weather'}, dailyData: [Object.assign({wfAm: '맑음'}, stored)]}}, stored);
    const weather = {t1h: 20, weather: '황사', yesterday: {t1h: 19}};
    const rest = {pollenForecastAvailable: true, midData: {forecast: {date: '20260924'}, dailyData: [{wfAm: '맑음'}]}};
    const input = build();
    assert.deepEqual(plain(respond({airSelection: {requested: 'none'}}, input)), Object.assign({current: weather, airSelection: {requested: 'none', source: null}}, rest));
    assert.deepEqual(plain(input), plain(build()), 'the assembled and stored objects are not changed');
    const observed = {provider: 'airkorea', observedAt: '2026-09-24T00:00:00.000Z', pollutants: {pm10: 31}};
    const hit = plain(respond({airSelection: {requested: 'airkorea'}, selectedAir: observed, weatherSummary: 'LOC_CLEAR'}, build()));
    assert.deepEqual([hit.currentAir.source, hit.currentAir.pm10.value, hit.airSelection.source], ['airkorea', 31, 'airkorea']);
    assert.deepEqual(hit.current, Object.assign({summaryWeather: 'LOC_CLEAR'}, weather));
    const world = plain(respond({airSelection: {requested: 'none'}, weatherSummary: 'LOC_FOG'}, {thisTime: [Object.assign({t1h: 1}, stored), Object.assign({t1h: 2}, stored)]}));
    assert.deepEqual(world.thisTime, [{t1h: 1}, {t1h: 2, summaryWeather: 'LOC_FOG'}]);
    assert.deepEqual(plain(respond({airSelection: {requested: 'none'}, weatherSummary: 'LOC_FOG'}, {})), {airSelection: {requested: 'none', source: null}}, 'no weather row, no summary');
});

test('the notices of one answer are its own copy', () => {
    const {respond} = selection();
    const answer = () => respond({airSelection: {requested: 'airkorea'}, selectedAir: {provider: 'airkorea', observedAt: '2026-09-24T00:00:00.000Z', pollutants: {pm10: 31}}}, {});
    const first = answer(), before = plain(first.currentAir);
    first.currentAir.notices.push('changed');
    first.currentAir.credit = 'changed';
    assert.deepEqual(plain(answer().currentAir), before);
    assert.deepEqual(before.notices, ['Real-time measurements are unverified and may change.']);
});

// ---- weather terms of the summary --------------------------------------------------------------
const termModules = overrides => modules(overrides, ['fs', 'path']);   // the zone table module names its data files
test('every observed phenomenon but haze and yellow dust has its own label; an unreviewed code has none', () => {
    const terms = termModules().load('lib/air/weatherTerms.js'), Desc = termModules().load('controllers/controller.weather.desc.js');
    const ts = {__: key => key}, labels = [];
    for (let type = 0; Desc.getWeatherStr(type, ts); type++) { labels.push(Desc.getWeatherStr(type, ts)); }
    assert.equal(labels.length, 67, 'a new code needs a review of weatherTerms.js');
    assert.deepEqual(labels.filter((label, type) => /HAZE|DUST/.test(label) || type === 5 || type === 12), ['LOC_HAZE', 'LOC_YELLOW_DUST']);
    labels.forEach((label, type) => assert.equal(terms.phenomenon(type, ts), type === 5 || type === 12 ? '' : label, String(type)));
    const longer = termModules({'controllers/controller.weather.desc.js': {getWeatherStr: () => 'LOC_NEW'}}).load('lib/air/weatherTerms.js');
    for (const type of [67, -1, 1.5, '6', null, undefined, NaN]) { assert.equal(longer.phenomenon(type, ts), '', String(type)); }
});

test('the first warning about weather is named from its codes; yellow dust, unknown codes and stored text are passed over', () => {
    const terms = termModules().load('lib/air/weatherTerms.js'), zones = termModules().load('lib/kmaWarningZones.js');
    const known = {};
    for (let warnVar = 0; warnVar < 100; warnVar++) { const w = zones.weatherOf(warnVar); if (w.weather) { known[w.weather] = w.weatherStr; } }
    assert.deepEqual(Object.keys(known).map(Number), [1, 2, 3, 4, 5, 7, 9, 10, 11, 12, 13], 'a new code needs a review of weatherTerms.js');
    for (const code of Object.keys(known).map(Number)) {
        for (const [level, levelStr] of [[1, '주의보'], [2, '경보'], [4, '중대경보']]) {
            const found = terms.warning([{weather: code, weatherStr: 'stored prose', level, levelStr: 'stored prose'}]);
            assert.deepEqual(found && plain(found), code === 11 ? undefined : {weather: code, text: known[code] + levelStr}, code + '/' + level);
        }
    }
    const list = [{weather: 99, level: 1}, {weather: 11, level: 2}, {weather: 3, level: 9}, null, {weather: 3, level: 2}, {weather: 1, level: 1}];
    assert.deepEqual(plain(terms.warning(list)), {weather: 3, text: '호우경보'});
    for (const none of [undefined, null, [], [{weather: 11, level: 1}], [{weather: 'constructor', level: 1}]]) { assert.equal(terms.warning(none), undefined); }
});

// ---- policy ------------------------------------------------------------------------------------
test('the policy is frozen: only the local AirKorea reader, only in Korea', () => {
    const {policy, createPolicy} = modules().load('lib/air/selectionPolicy.js');
    assert.ok(Object.isFrozen(policy));
    assert.equal(policy.allows('airkorea', 'KR'), true);
    for (const [name, area] of [['airkorea', 'world'], ['none', 'KR'], ['openweather', 'KR'], ['openweather', 'world'], ['visualcrossing', 'KR'],
        ['visualcrossing', 'world'], ['google', 'world'], ['constructor', 'KR'], [undefined, 'KR']]) {
        assert.equal(policy.allows(name, area), false, name + ' ' + area);
    }
    const off = createPolicy({airkorea: false, openweather: false, visualcrossing: false});
    assert.equal(off.allows('airkorea', 'KR'), false);
    for (const config of [undefined, {}, {airkorea: true}, {airkorea: 'true', openweather: false, visualcrossing: false},
        {airkorea: true, openweather: false, visualcrossing: false, google: true}, {airkorea: true, openweather: false, visualcrossing: 1}]) {
        assert.throws(() => createPolicy(config), /air selection policy/, JSON.stringify(config));
    }
    // Only own values count: an inherited name must not stand in for a missing one, alone or beside an unknown key.
    const inherited = own => Object.assign(Object.create({visualcrossing: true}), {airkorea: true, openweather: false}, own);
    for (const own of [{}, {google: true}, {google: true, visualcrossing: false}]) {
        assert.throws(() => createPolicy(inherited(own)), /air selection policy/, JSON.stringify(own));
    }
    const nullProto = Object.assign(Object.create(null), {airkorea: true, openweather: false, visualcrossing: false});
    assert.equal(createPolicy(nullProto).allows('airkorea', 'KR'), true);
});

test('automatic-chain settings cannot enable an external selection', () => {
    const env = createLoader({log, globals: {process: {env: {AIR_PAID_PROVIDERS_ENABLED: 'true', AIR_COORDINATE_FORECAST_ENABLED: 'true', AIR_OWM_MONTHLY_CAP: '999999'}}}, overrides: {}});
    assert.equal(env.load('config/air.js').paidProvidersEnabled, true);
    const {policy} = env.load('lib/air/selectionPolicy.js');
    assert.equal(policy.allows('openweather', 'world'), false);
    assert.equal(policy.allows('visualcrossing', 'world'), false);
});

// ---- one AirKorea station record ---------------------------------------------------------------
function readStation(stations, rows, setup) {
    const store = stationStore(stations, rows);
    if (setup) { setup(store); }
    const keco = modules({'models/modelMsrStnInfo.js': store.models.modelMsrStnInfo, 'models/arpltnKeco.js': store.models.arpltnKeco,
        'models/sido.arpltn.keco.model.js': {}, 'models/arpltnTownKeco.js': {}, 'models/modelMinuDustFrcst.js': {}, 'lib/kecoRequester.js': function () {},
        'utils/convertGeocode.js': {}, 'lib/kmaTimeLib.js': {}}).load('controllers/kecoController.js');
    return new Promise((resolve, reject) => keco.getSelectedObservation(SEOUL.gCoord, new Clock(), (err, value) => err ? reject(err) :
        resolve({value: value && plain(value), store}), () => false));
}
const near = station('synthetic-near', 0.01), second = station('synthetic-second', 0.05);

test('the nearest eligible station supplies its latest record alone', async () => {
    const {value, store} = await readStation([second, near], [row('synthetic-near', 1, {pm10Value: 99}), row('synthetic-near', 0), row('synthetic-second', 0, {pm10Value: 70})]);
    assert.deepEqual(value.pollutants, {pm10: 31, pm25: 14});
    assert.equal(value.provider, 'airkorea');
    assert.equal(value.observedAt, '2026-09-24T00:00:00.000Z');
    assert.deepEqual(store.queries.map(q => q.model), ['stations', 'observations'], 'no read beyond the chosen station');
});

test('one PM is enough, zero is a value, and the other station never fills a gap', async () => {
    const only = async values => (await readStation([near, second], [row('synthetic-near', 0, values), row('synthetic-second', 0, {pm10Value: 70, pm25Value: 60})])).value.pollutants;
    assert.deepEqual(await only({pm25Value: -1}), {pm10: 31});
    assert.deepEqual(await only({pm10Value: undefined}), {pm25: 14});
    assert.deepEqual(await only({pm10Value: 0, pm25Value: 0}), {pm10: 0, pm25: 0});
});

test('an ineligible latest record passes over the whole station, not to an older record of it', async () => {
    const other = row('synthetic-second', 0, {pm10Value: 70, pm25Value: 60});
    const bad = {
        sentinel: row('synthetic-near', 0, {pm10Value: -1, pm25Value: -1}),
        text: row('synthetic-near', 0, {pm10Value: '31', pm25Value: '14'}),
        negative: row('synthetic-near', 0, {pm10Value: -5, pm25Value: NaN}),
        noPm: row('synthetic-near', 0, {pm10Value: null, pm25Value: undefined}),
        noTime: row('synthetic-near', 0, {dataTime: undefined}),
        badTime: row('synthetic-near', 0, {dataTime: '2026-02-30 09:00'}),
        future: row('synthetic-near', 0, {dataTime: kstTime(KMA_NOW + 60000)}),
        boundary: row('synthetic-near', 0, {dataTime: kstTime(KMA_NOW - 8 * 3600000)}),
        stale: row('synthetic-near', 0, {dataTime: kstTime(KMA_NOW - 20 * 3600000)}),
        otherSource: row('synthetic-near', 0, {source: 'google'})
    };
    for (const name of Object.keys(bad)) {
        const {value} = await readStation([near, second], [row('synthetic-near', 2), bad[name], other]);
        assert.deepEqual(value.pollutants, {pm10: 70, pm25: 60}, name);
        assert.equal((await readStation([near], [bad[name]])).value, undefined, name + ' alone');
    }
    const accepted = await readStation([near], [row('synthetic-near', 0, {dataTime: kstTime(KMA_NOW - 8 * 3600000 + 60000)})]);
    assert.ok(accepted.value, 'just inside the eight hours');
});

test('24:00 is the following midnight in Korea', async () => {
    // 00:00 KST on the 24th is 9 h 10 min before the clock; use the evening record of the same rule instead of a stale one
    const store = stationStore([near], [row('synthetic-near', 0, {dataTime: '2026-09-23 24:00', date: new Date('2026-09-23T15:00:00Z')})]);
    const {value} = await readStation([near], store.rows);
    assert.equal(value, undefined, 'older than eight hours');
    const keco = modules({'models/modelMsrStnInfo.js': store.models.modelMsrStnInfo, 'models/arpltnKeco.js': store.models.arpltnKeco, 'models/sido.arpltn.keco.model.js': {},
        'models/arpltnTownKeco.js': {}, 'models/modelMinuDustFrcst.js': {}, 'lib/kecoRequester.js': function () {}, 'utils/convertGeocode.js': {}, 'lib/kmaTimeLib.js': {}}).load('controllers/kecoController.js');
    const early = await new Promise((resolve, reject) => keco.getSelectedObservation(SEOUL.gCoord, new Date('2026-09-23T16:00:00Z'), (e, v) => e ? reject(e) : resolve(v), () => false));
    assert.equal(early.observedAt, '2026-09-23T15:00:00.000Z');
});

test('no station, no record and a store failure give no observation; an expired request stops reading', async () => {
    assert.equal((await readStation([], [])).value, undefined);
    assert.equal((await readStation([station('synthetic-far', 1.5)], [row('synthetic-far', 0)])).value, undefined, 'outside the existing search window');
    await assert.rejects(readStation([near], [], s => { s.fail = true; }), /synthetic store failure/);
    const store = stationStore([near, second], []);
    const keco = modules({'models/modelMsrStnInfo.js': store.models.modelMsrStnInfo, 'models/arpltnKeco.js': store.models.arpltnKeco, 'models/sido.arpltn.keco.model.js': {},
        'models/arpltnTownKeco.js': {}, 'models/modelMinuDustFrcst.js': {}, 'lib/kecoRequester.js': function () {}, 'utils/convertGeocode.js': {}, 'lib/kmaTimeLib.js': {}}).load('controllers/kecoController.js');
    let expired = false;
    store.hold = true;
    const answer = new Promise(resolve => keco.getSelectedObservation(SEOUL.gCoord, new Clock(), (e, v) => resolve(v), () => expired));
    expired = true;
    store.hold = false;
    store.release();
    assert.equal(await answer, undefined);
    assert.deepEqual(store.queries.map(q => q.model), ['stations']);
});

// ---- deadline ----------------------------------------------------------------------------------
test('the deadline answers once without air and ignores a late, failed or thrown result', async () => {
    const {within} = selection();
    const run = (ms, work) => { const seen = []; within(ms, work, v => seen.push(v)); return seen; };
    let late, expired;
    const seen = run(5, (done, isExpired) => { late = done; expired = isExpired; });
    assert.equal(expired(), false);
    await new Promise(r => setTimeout(r, 25));
    assert.deepEqual(seen, [undefined]);
    assert.equal(expired(), true);
    late(null, {provider: 'airkorea'});
    assert.deepEqual(seen, [undefined], 'late result ignored');
    assert.deepEqual(run(50, done => { done(null, 1); done(null, 2); }), [1]);
    assert.deepEqual(run(50, done => done(new Error('synthetic'))), [undefined]);
    assert.deepEqual(run(50, () => { throw new Error('synthetic'); }), [undefined]);
    assert.throws(() => within(50, done => done(null, 1), () => { throw new Error('downstream'); }), /downstream/);
    const reader = modules().load('lib/air/selectionPolicy.js');
    assert.ok(reader.DEADLINE_MS > 0 && reader.DEADLINE_MS < 3000, 'shorter than one gateway attempt');
});

// ---- single-source path ------------------------------------------------------------------------
const CELL = '37.57,126.98';
const OBSERVED = KMA_NOW - 10 * 60000;
/** Synthetic adapters answer through the shared fake axios, so every call is counted and can be held. */
function adapter(id) {
    return {id, label: id, stationBased: false, isConfigured: keys => !!(keys && keys[id]), fetchCurrent(gCoord, deps, callback) {
        deps.axios.get('http://' + id + '.invalid').then(r => callback(r.data), () => callback({outcome: 'failed', kind: 'transport', reason: 'transport'}));
    }};
}
function world(options) {
    options = options || {};
    const cache = options.cache || memoryModel(), usage = options.usage || memoryModel();
    const http = fakeAxios(config => ({status: 200, data: options.respond(config.url.match(/\/\/(\w+)\./)[1])}));
    const providers = {};
    ['google', 'openweather', 'visualcrossing', 'aqicn'].forEach(id => { providers[id] = adapter(id); });
    const {createPolicy} = modules().load('lib/air/selectionPolicy.js');
    const policy = options.allows ? {allows: options.allows} : createPolicy(options.policy || {airkorea: true, openweather: true, visualcrossing: true});
    const budget = modules({'config/config.js': {vc: {}}, 'models/air.provider.usage.model.js': usage, 'models/worldWeather/vc.usage.model.js': memoryModel(),
        'models/worldWeather/vc.fetch.lock.model.js': memoryModel()}).load('lib/air/providerBudget.js');
    // freeAlias counts a synthetic second free source as WAQI, because the real budget rightly refuses Visual Crossing a free phase.
    const as = id => id === options.freeAlias ? 'aqicn' : id;
    const loader = modules({'lib/air/providerBudget.js': {createBudget: o => { const b = budget.createBudget(o); return {check: (id, ...a) => b.check(as(id), ...a),
        record: (id, ...a) => b.record(as(id), ...a), markDown: (id, ...a) => b.markDown(as(id), ...a)}; }}, 'config/config.js': {keyString: options.keys || {google: 1, openweather: 1, visualcrossing: 1, aqicn: 1}, vc: {}}, axios: http.axios,
        'lib/air/providers/index.js': {byId: providers}, 'lib/air/selectionPolicy.js': Object.assign({}, modules().load('lib/air/selectionPolicy.js'), {policy}),
        'models/air.observation.cache.model.js': cache, 'models/air.provider.usage.model.js': usage,
        'models/worldWeather/vc.usage.model.js': memoryModel(), 'models/worldWeather/vc.fetch.lock.model.js': memoryModel()});
    const service = loader.load('lib/AQI/airFallback.js');
    return {cache, usage, http, service, urls: () => http.calls.map(c => c.url.match(/\/\/(\w+)\./)[1]),
        selected: (source, area) => new Promise((resolve, reject) => service.getSelected(source, area || 'KR', SEOUL.gCoord, new Clock(), (err, value, reason) => err ? reject(err) : resolve({value: value && plain(value), reason}))),
        auto: () => new Promise((resolve, reject) => service.getArpltn(SEOUL.gCoord, new Clock(), (err, arpltn, reason, obs) => err ? reject(err) : resolve({arpltn, reason, obs}))) };
}
const ok = id => ({outcome: 'ok', cost: 1, observation: cachedObservation(id, OBSERVED)});
const failed = (kind) => ({outcome: 'failed', kind: kind || 'http', reason: kind || 'http-500'});

test('a disabled source touches neither cache nor budget nor provider', async () => {
    const w = world({respond: ok, policy: {airkorea: true, openweather: false, visualcrossing: false}});
    for (const source of ['openweather', 'visualcrossing', 'airkorea', 'none', 'google', 'aqicn']) {
        assert.equal((await w.selected(source)).value, undefined, source);
    }
    assert.deepEqual([w.http.calls.length, w.cache.reads, w.cache.writes, w.usage.reads, w.usage.writes], [0, 0, 0, 0, 0]);
});

test('the policy is asked for the area of the request; without one nothing is read', async () => {
    const w = world({respond: ok, allows: (name, area) => name === 'openweather' && area === 'KR'});
    for (const area of ['world', 'constructor']) {
        const refused = await w.selected('openweather', area);
        assert.deepEqual([refused.value, refused.reason], [undefined, 'disabled'], area);
    }
    const missing = await new Promise((resolve, reject) => w.service.getSelected('openweather', undefined, SEOUL.gCoord, new Clock(), (e, value, reason) => e ? reject(e) : resolve([value, reason])));
    assert.deepEqual(missing, [undefined, 'disabled']);
    assert.deepEqual([w.http.calls.length, w.cache.reads, w.cache.writes, w.usage.reads, w.usage.writes], [0, 0, 0, 0, 0]);
    assert.equal((await w.selected('openweather', 'KR')).value.provider, 'openweather');
    assert.deepEqual(Object.keys(w.cache.rows), ['selected:openweather:' + CELL], 'the row belongs to the cell, not to the area');
});

test('an enabled source uses the free phase of the shared budget and its own cache key', async () => {
    const w = world({respond: ok});
    assert.equal((await w.selected('openweather')).value.provider, 'openweather');
    assert.deepEqual(Object.keys(w.cache.rows), ['selected:openweather:' + CELL]);
    assert.equal(w.usage.rows['openweather:m:2026-09'].calls, 1, 'counted in the shared month');
    assert.equal(w.usage.rows['openweather:min:2026-09-24T00:10'].calls, 1, 'and in the shared minute');
    assert.equal((await w.selected('openweather')).value.provider, 'openweather');
    assert.deepEqual(w.urls(), ['openweather'], 'second request from the cache');
});

test('no other provider and no paid phase follows a failure, a denial or a down marker', async () => {
    const failing = world({respond: () => failed()});
    assert.equal((await failing.selected('openweather')).value, undefined);
    assert.deepEqual(failing.urls(), ['openweather']);
    assert.equal(failing.cache.rows['selected:openweather:' + CELL].outcome, 'failed');
    assert.equal((await failing.selected('openweather')).value, undefined);
    assert.deepEqual(failing.urls(), ['openweather'], 'negative hit');
    const auth = world({respond: () => failed('auth')});
    await auth.selected('openweather');
    assert.ok(auth.usage.rows['openweather:down'], 'shared down marker');
    for (const [name, id, usageRow] of [['month', 'openweather:m:2026-09', {calls: 950000}], ['minute', 'openweather:min:2026-09-24T00:10', {calls: 60}],
        ['down', 'openweather:down', {expireAt: new Date(KMA_NOW + 60000)}]]) {
        const usage = memoryModel();
        usage.rows[id] = Object.assign({_id: id}, usageRow);
        const w = world({respond: ok, usage});
        assert.equal((await w.selected('openweather')).value, undefined, name);
        assert.deepEqual(w.urls(), [], name + ': no call');
    }
});

test('a paid-only adapter is refused, even with paid automatic traffic allowed', async () => {
    const w = world({respond: ok});
    assert.equal((await w.selected('visualcrossing')).value, undefined);
    assert.deepEqual(w.urls(), []);
    assert.equal(Object.keys(w.usage.rows).length, 0, 'nothing reserved');
});

test('an observation or cached row of another source is never used', async () => {
    const wrong = world({respond: () => ok('google')});
    assert.equal((await wrong.selected('openweather')).value, undefined);
    assert.equal(wrong.cache.rows['selected:openweather:' + CELL].observation, null, 'not stored either');
    const cache = memoryModel();
    cache.rows['selected:openweather:' + CELL] = {_id: 'x', outcome: 'ok', provider: 'google', observation: cachedObservation('google', OBSERVED), expireAt: new Date(KMA_NOW + 60000)};
    const w = world({respond: ok, cache});
    assert.equal((await w.selected('openweather')).value.provider, 'openweather');
    assert.deepEqual(w.urls(), ['openweather']);
});

test('one cell, two successful sources and automatic traffic: every request gets its own source, late answers included', async () => {
    const w = world({respond: ok, freeAlias: 'visualcrossing'});
    w.http.hold = true;
    const requests = ['openweather', 'auto', 'visualcrossing', 'openweather', 'visualcrossing', 'auto'];
    const answers = Promise.all(requests.map(r => r === 'auto' ? w.auto() : w.selected(r)));
    await settle();
    assert.deepEqual(w.urls().sort(), ['google', 'openweather', 'visualcrossing'], 'joined by source, never across');
    w.http.pending.reverse();
    for (let i = 0; i < 4; i++) { w.http.release(); await settle(); }
    assert.deepEqual((await answers).map(a => a.arpltn ? a.arpltn.source : a.value.provider), ['openweather', 'google', 'visualcrossing', 'openweather', 'visualcrossing', 'google']);
    for (const [key, provider] of [[CELL, 'google'], ['selected:openweather:' + CELL, 'openweather'], ['selected:visualcrossing:' + CELL, 'visualcrossing']]) {
        assert.equal(w.cache.rows[key].provider, provider);
        assert.equal(w.cache.rows[key].observation.provider, provider);
    }
});

test('one cell, interleaved: automatic traffic and two sources keep their own calls, keys and results', async () => {
    const w = world({respond: id => id === 'openweather' ? failed() : ok(id)});
    w.http.hold = true;
    const seen = {auto: 0, openweather: 0, visualcrossing: 0};
    const track = (name, p) => p.then(v => { seen[name]++; return v; });
    const all = [track('auto', w.auto()), track('openweather', w.selected('openweather')), track('visualcrossing', w.selected('visualcrossing')),
        track('auto', w.auto()), track('openweather', w.selected('openweather'))];
    for (let i = 0; i < 6; i++) { await settle(); w.http.release(); }
    const [auto1, own1, paid, auto2, own2] = await Promise.all(all);
    assert.deepEqual([auto1.arpltn.source, auto2.arpltn.source], ['google', 'google']);
    assert.deepEqual([own1.value, own2.value, paid.value], [undefined, undefined, undefined]);
    assert.deepEqual(w.urls().sort(), ['google', 'openweather'], 'one automatic and one selected call');
    assert.deepEqual(seen, {auto: 2, openweather: 2, visualcrossing: 1}, 'one completion each');
    assert.deepEqual(Object.keys(w.cache.rows).sort(), [CELL, 'selected:openweather:' + CELL, 'selected:visualcrossing:' + CELL].sort());
    assert.equal(w.cache.rows[CELL].provider, 'google');
});

test('the automatic row stays as it was: same key, fields and joins', async () => {
    const w = world({respond: ok});
    await w.auto();
    assert.deepEqual(plain(w.cache.rows[CELL]), {_id: CELL, outcome: 'ok', provider: 'google', reason: null, observation: cachedObservation('google', OBSERVED),
        fetchedAt: new Date(KMA_NOW).toISOString(), expireAt: new Date(KMA_NOW + 30 * 60000).toISOString()});
    const f = world({respond: () => failed()});
    await f.auto();
    assert.equal(f.cache.rows[CELL].provider, null);
});
