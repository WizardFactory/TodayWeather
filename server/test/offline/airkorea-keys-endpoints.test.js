'use strict';
// #2636 follow-up: usable key selection and supported station-list/forecast/nearby operations.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {EventEmitter} = require('node:events');
const {harness, invoke} = require('./airkorea-harness');
const Api = require('../../lib/airkoreaObservation');

function fixture(name) { return JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/airkorea', name + '.json'))); }
// Values created inside the loader's VM realm compare structurally after a JSON round trip.
function plain(value) { return JSON.parse(JSON.stringify(value)); }
function keyOf(url) { return new URL(url).searchParams.get('serviceKey'); }
function transport(responder) {
    const state = {calls: [], keys: []};
    state.get = (url, options, cb) => {
        state.calls.push(String(url)); state.keys.push(keyOf(url));
        const request = new EventEmitter(); request.destroy = () => {};
        setImmediate(async () => {
            const answer = await responder(String(url), state.calls.length);
            if (answer.hang) return;
            const response = new EventEmitter(); response.statusCode = answer.status || 200; response.destroy = () => {};
            cb(response);
            setTimeout(() => {
                response.emit('data', Buffer.from(typeof answer.body === 'string' ? answer.body : JSON.stringify(answer.body || {})));
                response.emit('end');
            }, answer.delay || 0);
        });
        return request;
    };
    return state;
}
// Gateway bodies as returned by apis.data.go.kr on 2026-10-13 for expired and unregistered keys.
function gateway(errMsg, code) {
    return {OpenAPI_ServiceResponse: {cmmMsgHeader: {errMsg: 'SERVICE ERROR', returnAuthMsg: errMsg, returnReasonCode: code}}};
}
const EXPIRED = {status: 401, body: gateway('DEADLINE_HAS_EXPIRED_ERROR', '31')};
const UNREGISTERED = {status: 403, body: gateway('SERVICE_KEY_IS_NOT_REGISTERED_ERROR', '30')};
const KEYS = ['synthetic-k0', 'synthetic-k1', 'synthetic-k2'];

test('invalid credentials are skipped from the last key downward; the working key is reused', async () => {
    const rejected = [];
    const t = transport(url => ({'synthetic-k2': EXPIRED, 'synthetic-k1': UNREGISTERED}[keyOf(url)] || {body: fixture('stations')}));
    const api = Api.create({transport: t, onKeyRejected: (op, index, code) => rejected.push([op, index, code])});
    const first = await invoke(api, 'fetchWithKeys', KEYS, '서울', Api.STATION);
    assert.equal(first.list.length, 4);
    assert.deepEqual(t.keys, ['synthetic-k2', 'synthetic-k1', 'synthetic-k0']);
    assert.deepEqual(rejected, [[Api.STATION, 2, 'PROVIDER_31'], [Api.STATION, 1, 'PROVIDER_30']]);
    await invoke(api, 'fetchWithKeys', KEYS, '부산', Api.STATION).catch(() => {});
    assert.equal(t.keys[3], 'synthetic-k0', 'remembered working key is tried first');
});

test('a remembered key that later expires wraps around to the remaining keys', async () => {
    let expiredK0 = false;
    const t = transport(url => {
        const key = keyOf(url);
        if (key === 'synthetic-k0' && expiredK0) return EXPIRED;
        if (key === 'synthetic-k0' || key === 'synthetic-k2') return {body: fixture('stations')};
        return UNREGISTERED;
    });
    const api = Api.create({transport: t});
    await invoke(api, 'fetchWithKeys', ['synthetic-k0', 'synthetic-k1'], '서울', Api.STATION);
    expiredK0 = true;
    await invoke(api, 'fetchWithKeys', KEYS, '서울', Api.STATION);
    assert.deepEqual(t.keys.slice(-2), ['synthetic-k0', 'synthetic-k2']);
});

// Quota moves to the next key since #2745 (see the quota tests below).
test('timeout, server and payload failures never move to another key', async () => {
    const cases = [
        [{status: 503}, /HTTP_503/, 2],
        [{body: {response: {header: {resultCode: '00'}, body: {items: 'bad'}}}}, /INVALID_ITEMS/, 1],
        [{hang: true}, /TIMEOUT/, 2]
    ];
    for (const [answer, pattern, calls] of cases) {
        const t = transport(() => answer);
        // Only the hanging case needs a short timeout; a cold start must not turn an answer into a retry.
        const timeoutMs = answer.hang ? 10 : 1000;
        await assert.rejects(invoke(Api.create({transport: t, timeoutMs}), 'fetchWithKeys', KEYS, '서울', Api.STATION), pattern);
        assert.equal(t.calls.length, calls);
        assert.deepEqual([...new Set(t.keys)], ['synthetic-k2']);
    }
});

test('all invalid keys end with NO_VALID_KEY without key text; placeholders cost no HTTP call', async () => {
    const t = transport(url => keyOf(url) === 'synthetic-k1' ? EXPIRED : UNREGISTERED);
    const err = await invoke(Api.create({transport: t}), 'fetchWithKeys', KEYS, '서울', Api.STATION).catch(e => e);
    assert.equal(err.code, 'NO_VALID_KEY'); assert.equal(t.calls.length, 3);
    assert(!JSON.stringify({m: err.message, s: err.stack, e: err}).includes('synthetic'));
    const none = transport(() => assert.fail('network forbidden'));
    await assert.rejects(invoke(Api.create({transport: none}), 'fetchWithKeys', ['key1', 'key2', '', '%zz'], '서울', Api.STATION), /NO_VALID_KEY/);
    await assert.rejects(invoke(Api.create({transport: none}), 'fetchWithKeys', [], '서울', Api.STATION), /NO_KEY/);
    assert.equal(none.calls.length, 0);
});

test('keco station collection uses every configured key and logs only index and code', async () => {
    const h = harness();
    const t = transport(url => keyOf(url) === 'synthetic-k2' ? EXPIRED : {body: fixture('stations')});
    h.keco._observationApi = Api.create({transport: t, onKeyRejected: h.keco._onKeyRejected});
    h.keco.setServiceKeys(KEYS); h.keco._sidoList = ['서울'];
    await invoke(h.keco, 'cbKecoProcess', h.keco);
    assert.equal(h.stationWrites.length, 3);
    const logs = JSON.stringify(h.logs);
    assert(logs.includes('KEY_REJECTED') && logs.includes('PROVIDER_31'));
    assert(!logs.includes('synthetic'));
});

test('station list uses the supported service, pages completely and keeps geo [lon, lat]', async () => {
    const writes = [];
    const h = harness({overrides: {'models/modelMsrStnInfo.js': {update(q, row, opts, cb) { writes.push(row); cb(null, {ok: 1}); }}}});
    const t = transport(url => {
        const page = Number(new URL(url).searchParams.get('pageNo'));
        const data = fixture('msrstn'); data.response.body.numOfRows = 2; data.response.body.pageNo = page;
        data.response.body.items = data.response.body.items.slice((page - 1) * 2, page * 2);
        return {body: data};
    });
    h.keco._observationApi = Api.create({transport: t, pageSize: 2}); h.keco.setServiceKeys(['synthetic+key/=']);
    await invoke(h.keco, 'getAllMsrStnInfo');
    const u = new URL(t.calls[0]);
    assert.equal(u.origin + u.pathname, 'https://apis.data.go.kr/B552584/MsrstnInfoInqireSvc/getMsrstnList');
    assert.equal(u.searchParams.get('serviceKey'), 'synthetic+key/=');
    assert.equal(u.searchParams.get('returnType'), 'json');
    assert.equal(u.searchParams.get('ver'), null);
    assert.equal(t.calls.length, 2); assert.equal(writes.length, 3);
    const gangnam = writes.find(w => w.stationName === '강남구');
    assert.deepEqual(plain(gangnam.geo), [127.049357, 37.515336]);
    assert.equal(gangnam.item.length, 6); assert.equal(gangnam.mangName, '도시대기');
});

test('dust forecast uses the supported service with searchDate and keeps the stored document shape', async () => {
    const saved = [];
    function Frcst(doc) { this.doc = doc; }
    Frcst.prototype.save = function (cb) { saved.push(this.doc); cb(null); };
    Frcst.find = () => ({lean: () => ({exec: cb => cb(null, [])}), exec: cb => cb(null, [])});
    Frcst.remove = (q, cb) => cb && cb(null);
    const ran = [];
    const h = harness({overrides: {
        'models/modelMinuDustFrcst.js': Frcst,
        'controllers/airkorea.hourly.forecast.controller.js': function () { this.do = time => ran.push(time); },
        'lib/kmaTimeLib.js': {toTimeZone: () => new Date(2026, 9, 13, 23, 30), convertDateToYYYY_MM_DD: () => '2026-10-13'}
    }});
    const t = transport(() => ({body: fixture('frcst')}));
    h.keco._observationApi = Api.create({transport: t}); h.keco.setServiceKeys(['synthetic']);
    await invoke(h.keco, 'getMinuDustFrcstDspth');
    const u = new URL(t.calls[0]);
    assert.equal(u.origin + u.pathname, 'https://apis.data.go.kr/B552584/ArpltnInforInqireSvc/getMinuDustFrcstDspth');
    assert.equal(u.searchParams.get('searchDate'), '2026-10-13'); assert.equal(u.searchParams.get('ver'), '1.1');
    assert.equal(saved.length, 4);
    assert.equal(saved[0].dataTime, '2026-10-13 23시 발표'); assert.equal(saved[0].informCode, 'PM10');
    assert.deepEqual(plain(saved[0].informGrade[0]), {region: '서울', grade: '좋음'});
    assert.equal(saved[0].imageUrl.length, 9);
    assert.deepEqual(ran, ['2026-10-13 23시 발표']);
});

test('nearby station uses the supported service with TM coordinates and returns the nearest name', async () => {
    const h = harness();
    const t = transport(() => ({body: fixture('nearby')}));
    h.keco._observationApi = Api.create({transport: t}); h.keco.setServiceKeys(['synthetic']);
    const body = await invoke(h.keco, 'getNearbyMsrstn', '453586.837449', '198245.053183');
    const u = new URL(t.calls[0]);
    assert.equal(u.origin + u.pathname, 'https://apis.data.go.kr/B552584/MsrstnInfoInqireSvc/getNearbyMsrstnList');
    assert.equal(u.searchParams.get('tmX'), '198245.053183'); assert.equal(u.searchParams.get('tmY'), '453586.837449');
    assert.equal(await invoke(h.keco, 'getStationNameFromMsrstn', body), '종로');
});

// The provider pages forecast and nearby results like the others (default 10 rows), although the
// forecast document says date searches ignore paging; observed on 2026-10-13 as totalCount 28 with 10 items.
test('forecast and nearby request pages and assemble every page; partial or empty results are rejected', async () => {
    for (const [op, name, params] of [[Api.FORECAST, 'frcst', {searchDate: '2026-10-13'}], [Api.NEARBY, 'nearby', {tmX: '1', tmY: '2'}]]) {
        const t = transport(url => {
            const u = new URL(url), page = Number(u.searchParams.get('pageNo')), size = Number(u.searchParams.get('numOfRows'));
            const data = fixture(name), items = data.response.body.items;
            Object.assign(data.response.body, {pageNo: page, numOfRows: size, totalCount: items.length, items: items.slice((page - 1) * size, page * size)});
            return {body: data};
        });
        const result = await invoke(Api.create({transport: t, pageSize: 2}), 'query', op, 'synthetic', params);
        assert.equal(result.list.length, fixture(name).response.body.items.length, op);
        assert.equal(t.calls.length, 2, op);
        assert.equal(new URL(t.calls[0]).searchParams.get('numOfRows'), '2');
    }
    function answer(change) { const data = fixture('frcst'); change(data); return () => ({body: data}); }
    const query = t => invoke(Api.create({transport: t}), 'query', Api.FORECAST, 'synthetic', {searchDate: '2026-10-13'});
    // Default provider paging: 10 of 28 items.
    await assert.rejects(query(transport(answer(d => { Object.assign(d.response.body, {numOfRows: 10, totalCount: 28}); }))), /INCOMPLETE_PAGE/);
    await assert.rejects(query(transport(answer(d => { d.response.header.resultCode = '03'; }))), /PROVIDER_03/);
    await assert.rejects(query(transport(answer(d => { Object.assign(d.response.body, {items: [], totalCount: 0}); }))), /EMPTY_ITEMS/);
    await assert.rejects(invoke(Api.create({transport: transport(() => assert.fail('network'))}), 'query', 'getTMStdrCrdnt', 'synthetic', {}), /INVALID_OPERATION/);
});

test('provider serviceKey echoes are removed from returned items', async () => {
    const data = fixture('sido'); data.response.body.items.forEach(item => { item.serviceKey = 'synthetic-echo'; });
    const result = await invoke(Api.create({transport: transport(() => ({body: data}))}), 'fetch', '서울', 'synthetic', Api.SIDO);
    assert(!JSON.stringify(result).includes('synthetic-echo'));
});

test('no runtime request to the retired openapi.airkorea.or.kr host remains', () => {
    for (const file of ['lib/kecoRequester.js', 'lib/airkoreaObservation.js']) {
        const source = fs.readFileSync(path.join(__dirname, '../..', file), 'utf8');
        assert(!source.includes('openapi.airkorea.or.kr'), file);
        assert(!/require\(['"]request['"]\)/.test(source), file);
    }
});

// Review round 1 (PR #2737).
// #2745: quota inside a 401/403 body is still quota, so every key is tried once and the result is QUOTA_EXHAUSTED.
test('R1: a 401/403 with a regular JSON or XML envelope keeps its provider code; quota is not a credential rejection', async () => {
    const envelope = code => ({response: {header: {resultCode: code, resultMsg: 'synthetic'}}});
    for (const [answer, pattern, calls] of [
        [{status: 401, body: envelope('22')}, /QUOTA_EXHAUSTED/, 3],
        [{status: 403, body: envelope('22')}, /QUOTA_EXHAUSTED/, 3],
        [{status: 401, body: '<response><header><resultCode>22</resultCode></header></response>'}, /QUOTA_EXHAUSTED/, 3],
        [{status: 403, body: gateway('LIMITED_NUMBER_OF_SERVICE_REQUESTS_EXCEEDS_ERROR', '22')}, /QUOTA_EXHAUSTED/, 3],
        [{status: 403, body: envelope('30')}, /NO_VALID_KEY/, 3],
        [{status: 401, body: envelope('99')}, /PROVIDER_99/, 1],
        // Review round 2: XML and gateway-JSON bodies keep non-credential codes too.
        [{status: 403, body: '<response><header><resultCode>99</resultCode></header></response>'}, /PROVIDER_99/, 1],
        [{status: 403, body: gateway('SERVICE ERROR', '99')}, /PROVIDER_99/, 1],
        [{status: 403, body: gateway('SERVICE ERROR', '77')}, /PROVIDER_ERROR/, 1],
        [{status: 401, body: '<OpenAPI_ServiceResponse><returnReasonCode>31</returnReasonCode></OpenAPI_ServiceResponse>'}, /NO_VALID_KEY/, 3]
    ]) {
        const t = transport(() => answer);
        await assert.rejects(invoke(Api.create({transport: t}), 'fetchWithKeys', KEYS, '서울', Api.STATION), pattern);
        assert.equal(t.calls.length, calls, JSON.stringify(answer.body));
    }
});

test('R2: malformed station-list, forecast and nearby items fail with INVALID_ITEM before any consumer', async () => {
    const cases = [
        [Api.STATION_LIST, 'msrstn', [null], [{}], [{stationName: '', dmX: '37', dmY: '127'}], [{stationName: 'x', dmX: {}, dmY: '127'}],
            [{stationName: 'x', dmX: '', dmY: '', addr: 123}]],
        [Api.FORECAST, 'frcst', [null], [{dataTime: '2026-10-13 23시 발표', informCode: 'PM10', informData: '2026-10-13'}]],
        [Api.NEARBY, 'nearby', [null], [{}], [{stationName: 7}]]
    ];
    for (const [op, name, ...variants] of cases) {
        for (const items of variants) {
            const data = fixture(name); Object.assign(data.response.body, {items, totalCount: items.length, numOfRows: 100, pageNo: 1});
            await assert.rejects(invoke(Api.create({transport: transport(() => ({body: data}))}), 'query', op, 'synthetic', {}), /INVALID_ITEM/, op);
        }
    }
});

test('R2: an invalid item stops station-list and forecast collection once, without writes', async () => {
    const writes = [], saved = [];
    function Frcst(doc) { this.doc = doc; }
    Frcst.prototype.save = function (cb) { saved.push(this.doc); cb(null); };
    Frcst.find = () => ({lean: () => ({exec: cb => cb(null, [])}), exec: cb => cb(null, [])});
    Frcst.remove = (q, cb) => cb && cb(null);
    const h = harness({overrides: {
        'models/modelMsrStnInfo.js': {update(q, row, opts, cb) { writes.push(row); cb(null, {ok: 1}); }},
        'models/modelMinuDustFrcst.js': Frcst,
        'controllers/airkorea.hourly.forecast.controller.js': function () { this.do = () => {}; },
        'lib/kmaTimeLib.js': {toTimeZone: () => new Date(2026, 9, 13, 23, 30), convertDateToYYYY_MM_DD: () => '2026-10-13'}
    }});
    const t = transport(url => {
        const data = fixture(url.includes('getMsrstnList') ? 'msrstn' : 'frcst');
        Object.assign(data.response.body, {numOfRows: 100, pageNo: 1});
        data.response.body.items[1] = null;
        return {body: data};
    });
    // Review round 2: an empty-coordinate station with a non-string address used to throw in the geocoding step.
    const addressCase = transport(() => {
        const data = fixture('msrstn'); Object.assign(data.response.body, {numOfRows: 100, pageNo: 1});
        Object.assign(data.response.body.items[0], {dmX: '', dmY: '', addr: 123});
        return {body: data};
    });
    h.keco._observationApi = Api.create({transport: addressCase}); h.keco.setServiceKeys(['synthetic']);
    {
        let calls = 0, error;
        await new Promise(resolve => { h.keco.getAllMsrStnInfo(err => { calls++; error = err; resolve(); }); });
        await new Promise(resolve => setTimeout(resolve, 10));
        assert.equal(calls, 1); assert.equal(error && error.code, 'INVALID_ITEM');
    }
    h.keco._observationApi = Api.create({transport: t}); h.keco.setServiceKeys(['synthetic']);
    for (const method of ['getAllMsrStnInfo', 'getMinuDustFrcstDspth']) {
        let calls = 0, error;
        await new Promise(resolve => { h.keco[method]((err) => { calls++; error = err; resolve(); }); });
        await new Promise(resolve => setTimeout(resolve, 10));
        assert.equal(calls, 1, method); assert.match(String(error && error.code), /INVALID_ITEM/, method);
    }
    assert.equal(writes.length, 0); assert.equal(saved.length, 0);
});

test('R3: key failover shares one budget across keys, pages and retries', async () => {
    const t = transport(() => ({status: 401, body: gateway('DEADLINE_HAS_EXPIRED_ERROR', '31'), delay: 40}));
    const start = Date.now();
    await assert.rejects(invoke(Api.create({transport: t, budgetMs: 60}), 'fetchWithKeys', KEYS, '서울', Api.STATION), /COLLECTION_LIMIT|TIMEOUT/);
    assert(Date.now() - start < 100, 'elapsed ' + (Date.now() - start));
    // Key failover must not restart the budget: at most two keys start. The second key may still use its
    // one transient retry when its deadline-bounded timer fires a moment before Date.now() reaches it.
    assert(new Set(t.keys).size <= 2, 'keys ' + new Set(t.keys).size);
    assert(t.calls.length <= 3, 'calls ' + t.calls.length);
});

// #2745 (AK, 2026-10-14): a key at its daily quota is skipped until the end of its KST day and the
// same request continues with the next key in the #2737 order.
const QUOTA = {body: {response: {header: {resultCode: '22', resultMsg: 'LIMITED_NUMBER_OF_SERVICE_REQUESTS_EXCEEDS_ERROR'}}}};
// 2026-10-14 22:00 KST.
const EVENING = Date.parse('2026-10-14T13:00:00Z');
function clock(ms) { const c = () => c.ms; c.ms = ms; return c; }

for (const first of [Api.STATION, Api.SIDO]) {
    test('#3448 opposite service quotas allow both feeds, starting with ' + first, async () => {
        const keys = KEYS.slice(0, 2);
        const t = transport(url => {
            const station = new URL(url).pathname.endsWith(Api.STATION);
            if (station && keyOf(url) === keys[1]) return {status: 429};
            if (!station && keyOf(url) === keys[0]) return QUOTA;
            return {body: fixture(station ? 'stations' : 'sido')};
        });
        const api = Api.create({transport: t, now: clock(EVENING)});
        const second = first === Api.STATION ? Api.SIDO : Api.STATION;
        for (const op of [first, second, first, second]) {
            const result = await invoke(api, 'fetchWithKeys', keys, '서울', op);
            assert.ok(result.list.length);
        }
        const attempts = op => t.calls.filter(url => new URL(url).pathname.endsWith(op)).map(keyOf);
        assert.deepEqual(attempts(Api.STATION), [keys[1], keys[0], keys[0]]);
        assert.deepEqual(attempts(Api.SIDO), [keys[1], keys[1]]);
    });
}

test('#3448 preferences are service-local even when all keys become usable', async () => {
    const t = transport((url, call) => call === 1 ? EXPIRED :
        {body: fixture(url.includes(Api.SIDO) ? 'sido' : 'stations')});
    const api = Api.create({transport: t});
    for (const op of [Api.STATION, Api.SIDO, Api.STATION]) {
        await invoke(api, 'fetchWithKeys', KEYS, '서울', op);
    }
    assert.deepEqual(t.keys, [KEYS[2], KEYS[1], KEYS[2], KEYS[1]]);
});

test('#3448 invalid keyed operations fail without dispatch', async () => {
    const api = Api.create({transport: transport(() => assert.fail('network forbidden'))});
    await assert.rejects(invoke(api, 'queryWithKeys', [], 'unknown', {}), /NO_KEY/);
    await assert.rejects(invoke(api, 'queryWithKeys', KEYS, '__proto__', {}), /INVALID_OPERATION/);
});

test('#3448 quota expires at KST midnight for both rejection forms', async () => {
    const midnight = Date.parse('2026-12-12T15:00:00Z');
    for (const answer of [{status: 429}, QUOTA]) {
        const now = clock(midnight - 1);
        const t = transport(url => url.includes(Api.SIDO) ? {body: fixture('sido')} :
            now.ms < midnight ? answer : {body: fixture('stations')});
        const api = Api.create({transport: t, now});
        const fetch = op => invoke(api, 'fetchWithKeys', [KEYS[0]], '서울', op);
        await assert.rejects(fetch(Api.STATION), /QUOTA_EXHAUSTED/);
        await fetch(Api.SIDO);
        await assert.rejects(invoke(api, 'queryWithKeys', [KEYS[0]], Api.FORECAST, {}), /QUOTA_EXHAUSTED/);
        assert.equal(t.calls.length, 2);
        now.ms = midnight;
        await fetch(Api.STATION);
        assert.equal(t.calls.length, 3);
    }
});

test('#2745 quota on the last key continues with the previous key, which is remembered', async () => {
    const exhausted = [], rejected = [];
    const t = transport(url => keyOf(url) === 'synthetic-k2' ? QUOTA : {body: fixture('stations')});
    const api = Api.create({transport: t, now: clock(EVENING),
        onKeyRejected: (...a) => rejected.push(a), onKeyExhausted: (op, index, code, until) => exhausted.push([op, index, code, until])});
    const first = await invoke(api, 'fetchWithKeys', KEYS, '서울', Api.STATION);
    assert.equal(first.list.length, 4);
    assert.deepEqual(t.keys, ['synthetic-k2', 'synthetic-k1']);
    // The key stays exhausted until 2026-10-15 00:00 KST.
    assert.deepEqual(exhausted, [[Api.STATION, 2, 'PROVIDER_22', Date.parse('2026-10-14T15:00:00Z')]]);
    assert.deepEqual(rejected, []);
    await invoke(api, 'fetchWithKeys', KEYS, '부산', Api.STATION);
    assert.deepEqual(t.keys.slice(2), ['synthetic-k1'], 'the remembered working key is tried first');
});

test('#2745 every quota form moves to the next key', async () => {
    for (const answer of [
        QUOTA,
        {status: 429},
        {status: 429, body: gateway('LIMITED_NUMBER_OF_SERVICE_REQUESTS_EXCEEDS_ERROR', '22')},
        {status: 401, body: {response: {header: {resultCode: '22'}}}},
        {status: 403, body: gateway('LIMITED_NUMBER_OF_SERVICE_REQUESTS_EXCEEDS_ERROR', '22')},
        {body: gateway('LIMITED_NUMBER_OF_SERVICE_REQUESTS_EXCEEDS_ERROR', '22')},
        {body: '<OpenAPI_ServiceResponse><cmmMsgHeader><returnAuthMsg>LIMITED_NUMBER_OF_SERVICE_REQUESTS_EXCEEDS_ERROR</returnAuthMsg></cmmMsgHeader></OpenAPI_ServiceResponse>'}
    ]) {
        const t = transport(url => keyOf(url) === 'synthetic-k2' ? answer : {body: fixture('stations')});
        await invoke(Api.create({transport: t, now: clock(EVENING)}), 'fetchWithKeys', KEYS, '서울', Api.STATION);
        assert.deepEqual(t.keys, ['synthetic-k2', 'synthetic-k1'], JSON.stringify(answer));
    }
});

test('#2745 every key exhausted fails as quota, costs no HTTP for the rest of the KST day, then probes again', async () => {
    const now = clock(EVENING);
    const t = transport(() => QUOTA);
    const api = Api.create({transport: t, now});
    const err = await invoke(api, 'fetchWithKeys', KEYS, '서울', Api.STATION).catch(e => e);
    assert.equal(err.code, 'QUOTA_EXHAUSTED');
    assert.deepEqual(t.keys, ['synthetic-k2', 'synthetic-k1', 'synthetic-k0'], 'one call per key');
    assert(!JSON.stringify({m: err.message, s: err.stack, e: err}).includes('synthetic'));
    // Station and forecast share a service: 23:59:59 KST still costs nothing.
    now.ms = Date.parse('2026-10-14T14:59:59Z');
    await assert.rejects(invoke(api, 'queryWithKeys', KEYS, Api.FORECAST, {searchDate: '2026-10-14'}), /QUOTA_EXHAUSTED/);
    assert.equal(t.calls.length, 3);
    // The next KST day starts at 15:00 UTC: each key is probed once again.
    now.ms = Date.parse('2026-10-14T15:00:00Z');
    await assert.rejects(invoke(api, 'fetchWithKeys', KEYS, '서울', Api.STATION), /QUOTA_EXHAUSTED/);
    assert.equal(t.calls.length, 6);
});

test('#2745 an exhausted key is skipped by later credential failover; mixed failures report quota', async () => {
    let k1Expired = false;
    const t = transport(url => {
        const key = keyOf(url);
        if (key === 'synthetic-k2') return QUOTA;
        if (key === 'synthetic-k1') return k1Expired ? EXPIRED : {body: fixture('stations')};
        return UNREGISTERED;
    });
    const api = Api.create({transport: t, now: clock(EVENING)});
    await invoke(api, 'fetchWithKeys', KEYS, '서울', Api.STATION);
    k1Expired = true;
    const err = await invoke(api, 'fetchWithKeys', KEYS, '서울', Api.STATION).catch(e => e);
    // k1 (remembered) is expired, k0 is unregistered, k2 is skipped without a call.
    assert.deepEqual(t.keys.slice(2), ['synthetic-k1', 'synthetic-k0']);
    assert.equal(err.code, 'QUOTA_EXHAUSTED');
    // Without any quota the #2737 result is unchanged.
    const auth = transport(url => keyOf(url) === 'synthetic-k1' ? EXPIRED : UNREGISTERED);
    await assert.rejects(invoke(Api.create({transport: auth}), 'fetchWithKeys', KEYS, '서울', Api.STATION), /NO_VALID_KEY/);
    assert.equal(auth.calls.length, 3);
});

test('#2745 quota on a later page restarts the operation with the next key; no key repeats a page', async () => {
    const t = transport(url => {
        const page = Number(new URL(url).searchParams.get('pageNo'));
        if (keyOf(url) === 'synthetic-k2' && page === 2) return QUOTA;
        const data = fixture('msrstn'); data.response.body.numOfRows = 2; data.response.body.pageNo = page;
        data.response.body.items = data.response.body.items.slice((page - 1) * 2, page * 2);
        return {body: data};
    });
    const result = await invoke(Api.create({transport: t, pageSize: 2, now: clock(EVENING)}), 'queryWithKeys', KEYS, Api.STATION_LIST, {});
    assert.equal(result.list.length, 3);
    const calls = t.calls.map(url => keyOf(url) + '@' + new URL(url).searchParams.get('pageNo'));
    assert.deepEqual(calls, ['synthetic-k2@1', 'synthetic-k2@2', 'synthetic-k1@1', 'synthetic-k1@2']);
});

for (const parallel of [Api.NEARBY, Api.FORECAST]) {
    test('#3448 station list paging respects the service of a parallel rejection from ' + parallel, async () => {
        let rejection;
        const t = transport(async url => {
            const u = new URL(url), page = Number(u.searchParams.get('pageNo'));
            if (u.pathname.endsWith(parallel)) return QUOTA;
            // Finish page one only after the concurrent request has recorded quota.
            await rejection;
            const data = fixture('msrstn');
            const items = data.response.body.items.slice((page - 1) * 2, page * 2);
            Object.assign(data.response.body, {items, numOfRows: 2, pageNo: page});
            return {body: data};
        });
        const api = Api.create({transport: t, pageSize: 2, now: clock(EVENING)});
        const pending = invoke(api, 'queryWithKeys', KEYS, Api.STATION_LIST, {});
        rejection = assert.rejects(invoke(api, 'queryWithKeys', [KEYS[2]], parallel, {}), /QUOTA_EXHAUSTED/);
        const stations = await pending;
        assert.equal(stations.list.length, 3);
        const list = t.calls.filter(url => url.includes(Api.STATION_LIST))
            .map(url => keyOf(url) + '@' + new URL(url).searchParams.get('pageNo'));
        assert.deepEqual(list, parallel === Api.NEARBY
            ? ['synthetic-k2@1', 'synthetic-k1@1', 'synthetic-k1@2']
            : ['synthetic-k2@1', 'synthetic-k2@2']);
    });
}

test('#2745 quota on the remembered first key wraps to the last key; code 23 does not rotate', async () => {
    let quotaK0 = false;
    const t = transport(url => keyOf(url) === 'synthetic-k0' && quotaK0 ? QUOTA :
        keyOf(url) === 'synthetic-k0' ? {body: fixture('stations')} : keyOf(url) === 'synthetic-k2' ? {body: fixture('stations')} : UNREGISTERED);
    const api = Api.create({transport: t, now: clock(EVENING)});
    await invoke(api, 'fetchWithKeys', ['synthetic-k0'], '서울', Api.STATION);
    quotaK0 = true;
    await invoke(api, 'fetchWithKeys', KEYS, '서울', Api.STATION);
    assert.deepEqual(t.keys.slice(1), ['synthetic-k0', 'synthetic-k2']);
    const perSecond = transport(() => ({body: {response: {header: {resultCode: '23'}}}}));
    await assert.rejects(invoke(Api.create({transport: perSecond, now: clock(EVENING)}), 'fetchWithKeys', KEYS, '서울', Api.STATION), /PROVIDER_23/);
    assert.deepEqual(perSecond.keys, ['synthetic-k2']);
});

// Review round 2 C-1: quota failover shares the one 30-second budget like credential failover (R3).
test('#2745 quota failover shares one budget across keys', async () => {
    const t = transport(() => Object.assign({delay: 40}, QUOTA));
    const start = Date.now();
    await assert.rejects(invoke(Api.create({transport: t, budgetMs: 60, now: clock(EVENING)}), 'fetchWithKeys', KEYS, '서울', Api.STATION), /COLLECTION_LIMIT|TIMEOUT/);
    assert(Date.now() - start < 100, 'elapsed ' + (Date.now() - start));
    assert(new Set(t.keys).size <= 2, 'keys ' + new Set(t.keys).size);
});

for (const parallel of [Api.FORECAST, Api.SIDO]) {
    test('#3448 transient retry respects the service of a parallel rejection from ' + parallel, async () => {
        let rejection, first = true;
        const t = transport(async url => {
            if (new URL(url).pathname.endsWith(parallel)) return QUOTA;
            if (!first) return {body: fixture('stations')};
            first = false;
            await rejection;
            return {status: 503};
        });
        const api = Api.create({transport: t, now: clock(EVENING)});
        const pending = invoke(api, 'fetchWithKeys', KEYS, '서울', Api.STATION);
        rejection = assert.rejects(invoke(api, 'queryWithKeys', [KEYS[2]], parallel, {}), /QUOTA_EXHAUSTED/);
        const stations = await pending;
        assert.equal(stations.list.length, 4);
        const station = t.calls.filter(url => url.includes(Api.STATION)).map(keyOf);
        assert.deepEqual(station, [KEYS[2], parallel === Api.FORECAST ? KEYS[1] : KEYS[2]]);
    });
}

test('#2745 keco logs quota rotation by key position only', async () => {
    const h = harness();
    // The production constructor wires both callbacks.
    assert.equal(typeof h.keco._onKeyExhausted, 'function');
    const t = transport(url => keyOf(url) === 'synthetic-k2' ? QUOTA : {body: fixture('stations')});
    h.keco._observationApi = Api.create({transport: t, onKeyRejected: h.keco._onKeyRejected, onKeyExhausted: h.keco._onKeyExhausted});
    h.keco.setServiceKeys(KEYS); h.keco._sidoList = ['서울'];
    await invoke(h.keco, 'cbKecoProcess', h.keco);
    assert.equal(h.stationWrites.length, 3);
    const logs = JSON.stringify(h.logs);
    assert(logs.includes('KEY_QUOTA') && logs.includes('keyIndex=2') && logs.includes('PROVIDER_22'), logs);
    assert(!logs.includes('synthetic'));
});
