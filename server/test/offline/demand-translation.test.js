'use strict';
// #2612 demand-driven prose translation (forecastNarrative, overseas official warnings),
// overseas daily[].desc 7-language catalog localization, and TRANSLATION_LLM_DAILY_LIMIT=100000.
// Node 10.15.3 compatible: no node:test, optional chaining, nullish coalescing or replaceAll.
var assert = require('assert');
var express = require('express');
var h = require('./warning-translation-harness');

var SECRET = 'sk-demand-2612-SECRET-value';
var lines = [];
global.log = h.logger(lines);
var boundary = h.install({
    stubs: {
        'controllers/worldWeather/controllerRequester.js': function () {},
        'controllers/worldWeather/controllerCollector.js': function () {},
        'controllers/worldWeather/controllerAqi.js': function () {}
    }
});
var db = boundary.db;
var runner = h.runner();

var openai = require('../../lib/openaiTranslator');
var cacheStore = require('../../lib/translation/warningCacheStore');
var warningTranslations = require('../../lib/translation/warningTranslations');
var warningPush = require('../../lib/translation/warningPush');
var demandTranslations = require('../../lib/translation/demandTranslations');
var narrativeResponse = require('../../lib/kmaForecastNarrativeResponse');
var Collector = require('../../lib/kmaWarningCollector');
var locale = require('../../lib/i18n/locale');
var translation = require('../../lib/i18n/translation');
var gateway = require('../../routes/gateway');
var ControllerWorldWeather = require('../../controllers/worldWeather/controllerWorldWeather');

var stub = h.openaiStub();
var NOW = Date.now();
var DAY = new Date(NOW).toISOString().slice(0, 10);

function reset() {
    stub.requests.length = 0;
    stub.handler = null;
    db.ops.length = 0;
    db.gate = null;
    db.fail = null;
    ['translation.cache', 'translation.usage', 'translation.demand', 'translation.active', 'warning.push.translations'].forEach(function (name) {
        db.collection(name).docs.length = 0;
    });
}
function cache() { return db.collection('translation.cache').docs; }
function demand() { return db.collection('translation.demand').docs; }
function active() { return db.collection('translation.active').docs; }
function usage(day) { return db.collection('translation.usage').docs.filter(function (d) { return d._id === (day || DAY); })[0]; }
function env(extra) { return Object.assign({OPENAI_API_KEY: SECRET}, extra || {}); }
function provider(extra) { return openai.create(env(extra), stub.request); }
function wait(ms) { return new Promise(function (resolve) { setTimeout(resolve, ms); }); }

function makeRes(lang) {
    var headers = {};
    var varyList = [];
    return {
        localeInfo: lang ? locale.resolve(lang) : undefined,
        headers: headers,
        varyList: varyList,
        getHeader: function (name) { return headers[name.toLowerCase()]; },
        setHeader: function (name, value) { headers[name.toLowerCase()] = value; },
        vary: function (field) {
            if (varyList.indexOf(field) === -1) varyList.push(field);
            headers.vary = varyList.join(', ');
        }
    };
}

// ------------------------------------------------------------------------------------------------
runner.test('TRANSLATION_LLM_DAILY_LIMIT defaults to 100000 and allows up to 1000000 in both translators', function () {
    assert.deepStrictEqual(warningTranslations.dailyLimit({}), {value: 100000, valid: true});
    assert.deepStrictEqual(warningTranslations.dailyLimit({TRANSLATION_LLM_DAILY_LIMIT: ''}), {value: 100000, valid: true});
    assert.deepStrictEqual(warningTranslations.dailyLimit({TRANSLATION_LLM_DAILY_LIMIT: '1000000'}), {value: 1000000, valid: true});
    assert.deepStrictEqual(warningTranslations.dailyLimit({TRANSLATION_LLM_DAILY_LIMIT: '1000001'}), {value: 0, valid: false});
    assert.deepStrictEqual(warningTranslations.dailyLimit({TRANSLATION_LLM_DAILY_LIMIT: '-1'}), {value: 0, valid: false});

    // warningPush accepts default 100000 and 1000000 without logging invalid-daily-limit, and rejects 1000001.
    var events = [];
    var fakeFeed = {storage: {}, read: function () { return Promise.resolve([]); }, now: function () { return NOW; }};
    warningPush.create(fakeFeed, {env: env(), provider: null, report: function (e) { events.push(e); }});
    warningPush.create(fakeFeed, {env: env({TRANSLATION_LLM_DAILY_LIMIT: '1000000'}), provider: null,
        report: function (e) { events.push(e); }});
    assert.strictEqual(events.indexOf('invalid-daily-limit-generation-disabled'), -1);
    warningPush.create(fakeFeed, {env: env({TRANSLATION_LLM_DAILY_LIMIT: '1000001'}), provider: null,
        report: function (e) { events.push(e); }});
    assert.notStrictEqual(events.indexOf('invalid-daily-limit-generation-disabled'), -1);
});

runner.test('overseas daily[].desc is localized across all 7 languages, zh-TW falls back to en, unknown keeps source', function () {
    var world = new ControllerWorldWeather();
    var expected = {
        en: 'Rain',
        es: 'Lluvia',
        ja: '雨',
        de: 'Regen',
        pt: 'Chuva',
        fr: 'Pluie',
        ko: '비',
        'zh-TW': 'Rain'
    };
    Object.keys(expected).forEach(function (header) {
        var ts = translation.translator(locale.resolve(header));
        var day = world._makeDailyDataFromDSF({dateObj: '2026.12.12 00:00', summary: 'Rain', cloud: 0.8}, ts);
        assert.strictEqual(day.desc, expected[header], header + ' daily.desc');
        assert(Number.isInteger(day.weatherType) && day.weatherType >= 0, header + ' weatherType');
    });
    var frTs = translation.translator(locale.resolve('fr'));
    var unmapped = world._makeDailyDataFromDSF({dateObj: '2026.12.12 00:00', summary: 'Unusual Atmospheric Event'}, frTs);
    assert.strictEqual(unmapped.desc, 'Unusual Atmospheric Event', 'unmapped condition falls back to summary.summary');
    assert.strictEqual(unmapped.weatherType, undefined, 'unmapped condition omits negative weatherType');
});

runner.test('validate() supports non-Korean sources, allows Hangul for target=ko, and rejects numeric corruption', function () {
    var v = warningTranslations.validate;
    // fr -> ko: European decimal comma & space thousands -> Korean Hangul + standard digits allowed.
    assert.strictEqual(v('Vagues de 2,5 m et visibilité jusqu’à 1 000 m', '파고 2.5m, 가시거리 1,000m까지',
        {sourceLanguage: 'fr', targetLanguage: 'ko'}), null);
    assert.strictEqual(v('Vagues de 2,5 m et visibilité jusqu’à 1 000 m', '파고 25m, 해발 1m까지 돌풍',
        {sourceLanguage: 'fr', targetLanguage: 'ko'}), 'number-mismatch');
    assert.strictEqual(v('Vagues de 2,5 m et rafales jusqu’à 1 000 m', '파고 2.5m, 해발 1,000m까지 돌풍',
        {sourceLanguage: 'fr', targetLanguage: 'ko'}), 'context-mismatch', 'translation invented an elevation role');
    // es -> ko: European dot thousands & negative temperature.
    assert.strictEqual(v('Cota de nieve en 1.000 m, mínimas de -5 °C', '적설 고도 1,000m, 최저기온 -5℃',
        {sourceLanguage: 'es', targetLanguage: 'ko'}), null);
    assert.strictEqual(v('Cota de nieve en 1.000 m, mínimas de -5 °C', '적설 고도 1,000m, 최저기온 5℃',
        {sourceLanguage: 'es', targetLanguage: 'ko'}), 'number-mismatch');
    // en -> fr: English thousands & decimal -> French space thousands & decimal comma.
    assert.strictEqual(v('Snow above 1,000 m with 0.5 in rain', 'Neige au-dessus de 1 000 m avec 0,5 po de pluie',
        {sourceLanguage: 'en', targetLanguage: 'fr'}), null);
    // R1-2: combined thousands + decimal (1.000,5 <-> 1,000.5 <-> 1 000,5) while rejecting 1,000->1 and 0.5->5.0.
    assert.strictEqual(v('Altitud de 1.000,5 m', '고도 1,000.5m',
        {sourceLanguage: 'es', targetLanguage: 'ko'}), null);
    assert.strictEqual(v('Altitude of 1,000.5 m', '고도 1,000.5m',
        {sourceLanguage: 'en', targetLanguage: 'ko'}), null);
    assert.strictEqual(v('Altitude of 1,000.5 m', 'Altitud de 1.000,5 m',
        {sourceLanguage: 'en', targetLanguage: 'es'}), null);
    assert.strictEqual(v('Altitude of 1,000.5 m', 'Altitude de 1 000,5 m',
        {sourceLanguage: 'en', targetLanguage: 'fr'}), null);
    assert.strictEqual(v('Altitud de 1.000,5 m', '고도 1.5m',
        {sourceLanguage: 'es', targetLanguage: 'ko'}), 'number-mismatch');
    assert.strictEqual(v('해발고도 1,000m 이상', 'Above 1 m elevation',
        {sourceLanguage: 'ko', targetLanguage: 'en'}), 'number-mismatch');
    assert.strictEqual(v('강수량 0.5mm', 'Rainfall 5.0 mm',
        {sourceLanguage: 'ko', targetLanguage: 'en'}), 'number-mismatch');
    // ko -> fr still rejects Hangul.
    assert.strictEqual(v('서울에 비가 내립니다.', 'Pluie à 서울.',
        {sourceLanguage: 'ko', targetLanguage: 'fr'}), 'hangul');
});

runner.test('forecastNarrative: ko is byte-identical with 0 cache reads; non-ko enqueues demand ONLY for requested language', async function () {
    reset();
    var store = cacheStore.create(db);
    var tReader = demandTranslations.createReader({store: store, now: function () { return NOW; }});
    var narrativeValue = {
        stationId: 109,
        stationName: '수도권기상청',
        announcement: '2026-12-12T02:00:00.000Z',
        expiresAt: new Date(Date.now() + 3600 * 1000).toISOString(),
        text: '<개황> 오늘(12일) 서울에 비가 내리겠습니다.\n내일 기온은 -5℃까지 떨어지겠습니다.',
        textFormat: 'plain'
    };
    var narrativeStub = {read: function (stationId, cb) { cb(null, narrativeValue); }};

    // 1. Korean request: 0 cache/demand ops, byte-identical text, Vary: Accept-Language set.
    var koRes = makeRes('ko');
    var koResult = {};
    await new Promise(function (resolve) {
        narrativeResponse.attach(koResult, 109, koRes, resolve, narrativeStub, tReader);
    });
    assert.strictEqual(koResult.forecastNarrative.text, narrativeValue.text);
    assert(/Accept-Language/.test(koRes.headers.vary || ''), 'Vary header set on ko');
    assert.strictEqual(db.count('translation.cache'), 0, 'ko never reads translation.cache');
    assert.strictEqual(db.count('translation.demand'), 0, 'ko never enqueues demand');

    // 2. French request on cold cache: returns Korean immediately and enqueues ONLY fr demand (2 lines).
    var frRes1 = makeRes('fr-FR');
    var frResult1 = {};
    await new Promise(function (resolve) {
        narrativeResponse.attach(frResult1, 109, frRes1, resolve, narrativeStub, tReader);
    });
    assert.strictEqual(frResult1.forecastNarrative.text, narrativeValue.text, 'miss returns Korean immediately');
    assert.deepStrictEqual(frResult1.forecastNarrative.translation, {
        sourceLanguage: 'ko', targetLanguage: 'fr', fields: {text: {status: 'fallback', renderLanguage: 'ko'}}
    });
    assert(/Accept-Language/.test(frRes1.headers.vary || ''), 'Vary header set on fr');
    await wait(20); // allow fire-and-forget enqueue to settle
    assert.strictEqual(demand().length, 2, 'only 2 lines for fr enqueued');
    assert(demand().every(function (d) { return d.target === 'fr' && d.sourceLanguage === 'ko' && d.scope === 'forecast-narrative'; }));

    // 3. Burst misses within debounce window do NOT write duplicate demand upserts.
    var demandWritesBefore = db.count('translation.demand', 'updateOne');
    await new Promise(function (resolve) {
        narrativeResponse.attach({}, 109, makeRes('fr'), resolve, narrativeStub, tReader);
    });
    await wait(20);
    assert.strictEqual(db.count('translation.demand', 'updateOne'), demandWritesBefore, 'debounce suppresses burst upserts');

    // 4. Gather-side demand drain translates ONLY fr (1 OpenAI call, 0 calls for en/es/ja/de/pt) and clears demand.
    stub.handler = function (job) {
        assert.strictEqual(job.sourceLanguage, 'ko');
        assert.strictEqual(job.target, 'fr');
        return [
            '<Overview> Aujourd’hui (12), pluie à Séoul.',
            'Demain la température descendra jusqu’à -5°C.'
        ];
    };
    var worker = demandTranslations.createWorker({env: env(), provider: provider(), store: store, now: function () { return NOW; }});
    var summary = await worker.kick();
    assert.strictEqual(summary.outcome, 'completed');
    assert.strictEqual(summary.calls, 1, 'only 1 OpenAI call for the single requested language (fr)');
    assert.strictEqual(summary.saved, 2);
    assert.strictEqual(demand().length, 0, 'fulfilled demand rows removed');
    assert.strictEqual(usage().calls, 1);

    // 5. Next French request hits cache, returns plain text (NO HTML escaping!) preserving line breaks & original object untouched.
    var frRes2 = makeRes('fr');
    var frResult2 = {};
    await new Promise(function (resolve) {
        narrativeResponse.attach(frResult2, 109, frRes2, resolve, narrativeStub, tReader);
    });
    assert.strictEqual(frResult2.forecastNarrative.text,
        '<Overview> Aujourd’hui (12), pluie à Séoul.\nDemain la température descendra jusqu’à -5°C.',
        'plain text preserved without HTML escaping');
    assert.strictEqual(narrativeValue.text.indexOf('<개황>'), 0, 'source narrative object was not mutated');

    // 6. 300ms DB timeout degrades gracefully to Korean without delaying or failing attach.
    db.gate = function (name) { return name === 'translation.cache' ? new Promise(function () {}) : null; };
    var started = Date.now();
    var slowResult = {};
    var slowReader = demandTranslations.createReader({store: store, readTimeoutMs: 60, now: function () { return NOW; }});
    await new Promise(function (resolve) {
        narrativeResponse.attach(slowResult, 109, makeRes('ja'), resolve, narrativeStub, slowReader);
    });
    assert.strictEqual(slowResult.forecastNarrative.text, narrativeValue.text, 'timeout falls back to Korean');
    assert(Date.now() - started < 500, 'bounded by read timeout');
});

runner.test('gateway /weather/v000903/coord/:loc/warnings: France Vigilance (fr->ko) and AEMET (es->ko/ja) demand-driven', async function () {
    reset();
    var store = cacheStore.create(db);
    var tReader = demandTranslations.createReader({store: store, now: function () { return NOW; }});
    var frWarning = {
        id: 'meteo-france:75:1:3', issuer: 'meteo-france', issuerLabel: 'Météo-France', language: 'fr',
        event: 'Vent', severity: 'Orange',
        headline: 'Vigilance orange — Vent',
        description: 'Vagues de 2,5 m attendues.\nRafales jusqu’à 1 000 m d’altitude.'
    };
    var esWarning = {
        id: 'aemet:1', issuer: 'AEMET', issuerLabel: 'Agencia Estatal de Meteorología', language: 'es-ES',
        event: 'Nieve', severity: 'Severe',
        headline: 'Aviso naranja por nieve',
        description: 'Cota de nieve en 1.000 m, mínimas de -5 °C.',
        instruction: 'Evite desplazamientos innecesarios.'
    };
if (typeof global.AbortController === 'undefined') {
    global.AbortController = function () {
        this.signal = {aborted: false};
        this.abort = function () { this.signal.aborted = true; };
    };
}
var app = express();
app.use(gateway.createGatewayRouter({
        warningTranslationReader: tReader,
        vigilance: async function (point) {
            return {location: point, checkedAt: '2026-12-12T05:00:00Z', sources: [], warnings: [frWarning]};
        },
        aemet: {
            locate: function (point) { return point.lat < 43 ? {code: '612801', name: 'Madrid'} : null; },
            evaluate: async function (point, zone, loc) {
                if (/^en/i.test(loc)) {
                    return {location: point, checkedAt: '2026-12-12T05:00:00Z', sources: [],
                        warnings: [Object.assign({}, esWarning, {language: 'en-GB', headline: 'Orange snow warning'})]};
                }
                return {location: point, checkedAt: '2026-12-12T05:00:00Z', sources: [], warnings: [esWarning]};
            }
        },
        log: h.logger([])
    }));
    var listener = app.listen(0, '127.0.0.1');
    await new Promise(function (resolve) { listener.on('listening', resolve); });
    var port = listener.address().port;
    try {
        // 1. French user requesting Paris -> native fr, 0 cache/demand ops, Vary: Accept-Language present.
        var parisFr = await h.get(port, '/weather/v000903/coord/48.85,2.35/warnings', 'fr-FR');
        assert.strictEqual(parisFr.status, 200);
        assert(/Accept-Language/.test(parisFr.headers.vary || ''), 'Vary header on /warnings');
        assert.strictEqual(JSON.parse(parisFr.body).warnings[0].headline, frWarning.headline);
        assert.strictEqual(db.count('translation.cache'), 0, 'native fr performs 0 cache reads');

        // 2. Korean user requesting Paris -> misses cache, returns French immediately, enqueues fr->ko demand.
        var parisKo1 = await h.get(port, '/weather/v000903/coord/48.85,2.35/warnings', 'ko-KR');
        assert.strictEqual(parisKo1.status, 200);
        assert.strictEqual(JSON.parse(parisKo1.body).warnings[0].headline, frWarning.headline);

        // 3. Spanish & English users requesting Madrid -> AEMET native variant matches, 0 cache reads!
        var madridEs = await h.get(port, '/weather/v000903/coord/40.41,-3.70/warnings', 'es-ES');
        var madridEn = await h.get(port, '/weather/v000903/coord/40.41,-3.70/warnings', 'en-US');
        assert.strictEqual(JSON.parse(madridEs.body).warnings[0].headline, esWarning.headline);
        assert.strictEqual(JSON.parse(madridEn.body).warnings[0].headline, 'Orange snow warning');

        // 4. Korean user requesting Madrid -> enqueues es->ko demand (headline, description, instruction).
        var madridKo1 = await h.get(port, '/weather/v000903/coord/40.41,-3.70/warnings', 'ko');
        assert.strictEqual(madridKo1.status, 200);
        await wait(25);
        assert.strictEqual(demand().length, 6, '3 fr->ko lines + 3 es->ko lines enqueued');

        // 5. Gather-side worker drains fr->ko and es->ko into Korean Hangul (2 OpenAI calls total).
        stub.handler = function (job) {
            if (job.sourceLanguage === 'fr' && job.target === 'ko') {
                return [
                    '주황 경보 — 강풍',
                    '파고 2.5m가 예상됩니다.',
                    '해발 1,000m까지 돌풍이 불겠습니다.'
                ];
            }
            if (job.sourceLanguage === 'es' && job.target === 'ko') {
                return [
                    '대설 주황 경보',
                    '적설 고도 1,000m, 최저기온 -5℃.',
                    '불필요한 이동을 자제하세요.'
                ];
            }
            throw new Error('unexpected pair ' + job.sourceLanguage + '->' + job.target);
        };
        var worker = demandTranslations.createWorker({env: env(), provider: provider(), store: store, now: function () { return NOW; }});
        var summary = await worker.kick();
        assert.strictEqual(summary.outcome, 'completed');
        assert.strictEqual(summary.calls, 2);
        assert.strictEqual(summary.saved, 6);
        assert.strictEqual(summary.invalid, 0, 'Korean Hangul output accepted for target=ko');
        assert.strictEqual(demand().length, 0);

        // 6. Second Korean requests for Paris and Madrid return cached Korean translations preserving line breaks.
        var parisKo2 = JSON.parse((await h.get(port, '/weather/v000903/coord/48.85,2.35/warnings', 'ko')).body).warnings[0];
        assert.strictEqual(parisKo2.headline, '주황 경보 — 강풍');
        assert.strictEqual(parisKo2.description, '파고 2.5m가 예상됩니다.\n해발 1,000m까지 돌풍이 불겠습니다.');
        assert.strictEqual(frWarning.headline, 'Vigilance orange — Vent', 'original snapshot warning unmutated');

        var madridKo2 = JSON.parse((await h.get(port, '/weather/v000903/coord/40.41,-3.70/warnings', 'ko')).body).warnings[0];
        assert.strictEqual(madridKo2.headline, '대설 주황 경보');
        assert.strictEqual(madridKo2.description, '적설 고도 1,000m, 최저기온 -5℃.');
        assert.strictEqual(madridKo2.instruction, '불필요한 이동을 자제하세요.');
    } finally {
        await new Promise(function (resolve) { listener.close(resolve); });
    }
});

runner.test('KmaWarningCollector.gather() kicks detached demandTranslations worker and drains pending demand', async function () {
    reset();
    var store = cacheStore.create(db);
    var id = cacheStore.segmentId('ja', '오늘 전국이 대체로 맑겠습니다.', 'ko');
    await store.enqueueDemand([{_id: id, sourceLanguage: 'ko', target: 'ja',
        source: '오늘 전국이 대체로 맑겠습니다.', scope: 'forecast-narrative'}], NOW);
    stub.handler = function () { return ['本日は全国的におおむね晴れでしょう。']; };
    var down = function () { arguments[arguments.length - 1](new Error('provider down')); };
    var collector = new Collector({
        requester: {get: down, getAll: down},
        warningTranslations: {env: {}, provider: null},
        demandTranslations: {env: env(), provider: provider(), store: store, now: function () { return NOW; }}
    });
    collector.narrative = {gather: function (cb) { cb(null, false); }};
    await new Promise(function (resolve) { collector.gather(function () { resolve(); }); });
    await new Promise(setImmediate);
    assert(collector.demandTranslations, 'collector initialized demandTranslations worker');
    var summary = await collector.demandTranslations.idle();
    assert.strictEqual(summary.saved, 1);
    assert.strictEqual(demand().length, 0);
    assert.strictEqual(cache().length, 1);
    assert.strictEqual(cache()[0].text, '本日は全国的におおむね晴れでしょう。');
});

runner.test('TRANSLATION_ACTIVE_WINDOW_DAYS parsing: default 28, 0 disables, custom 7/365 valid, invalid warns & falls back to 28', function () {
    assert.deepStrictEqual(demandTranslations.activeWindowDays({}), {value: 28, valid: true});
    assert.deepStrictEqual(demandTranslations.activeWindowDays({TRANSLATION_ACTIVE_WINDOW_DAYS: ''}), {value: 28, valid: true});
    assert.deepStrictEqual(demandTranslations.activeWindowDays({TRANSLATION_ACTIVE_WINDOW_DAYS: '0'}), {value: 0, valid: true});
    assert.deepStrictEqual(demandTranslations.activeWindowDays({TRANSLATION_ACTIVE_WINDOW_DAYS: '7'}), {value: 7, valid: true});
    assert.deepStrictEqual(demandTranslations.activeWindowDays({TRANSLATION_ACTIVE_WINDOW_DAYS: '365'}), {value: 365, valid: true});
    assert.deepStrictEqual(demandTranslations.activeWindowDays({TRANSLATION_ACTIVE_WINDOW_DAYS: '366'}), {value: 28, valid: false});
    assert.deepStrictEqual(demandTranslations.activeWindowDays({TRANSLATION_ACTIVE_WINDOW_DAYS: '-5'}), {value: 28, valid: false});
    assert.deepStrictEqual(demandTranslations.activeWindowDays({TRANSLATION_ACTIVE_WINDOW_DAYS: 'abc'}), {value: 28, valid: false});

    var warnings = [];
    var reader = demandTranslations.createReader({
        store: cacheStore.create(db),
        env: {TRANSLATION_ACTIVE_WINDOW_DAYS: '999'},
        report: function (level, msg) { if (level === 'warn') warnings.push(msg); }
    });
    assert.strictEqual(reader.activeWindowDays, 28);
    assert(warnings.some(function (m) { return /invalid-active-window-days/.test(m); }), 'invalid env warns');
});

runner.test('Option B active-language sliding window pre-warms ONLY active (stationId, target), expires after window, supports 0 and 7 days', async function () {
    reset();
    var DAY_MS = 86400000;
    var clock = NOW;
    var store = cacheStore.create(db);
    var tReader = demandTranslations.createReader({
        store: store,
        env: {},
        now: function () { return clock; },
        touchDebounceMs: 0
    });
    var station109V1 = {
        stationId: 109, announcement: new Date(clock).toISOString(),
        expiresAt: new Date(Math.max(clock, Date.now()) + DAY_MS).toISOString(),
        text: '수도권 오늘 오후 비가 내리겠습니다.', language: 'ko', source: 'KMA', textFormat: 'plain'
    };
    var station109V2 = {
        stationId: 109, announcement: new Date(clock + 3600000).toISOString(),
        expiresAt: new Date(Math.max(clock, Date.now()) + 20 * DAY_MS).toISOString(),
        text: '수도권 내일 아침 눈이 내리겠습니다.', language: 'ko', source: 'KMA', textFormat: 'plain'
    };
    var station108 = {
        stationId: 108, announcement: new Date(clock + 3600000).toISOString(),
        expiresAt: new Date(Math.max(clock, Date.now()) + 20 * DAY_MS).toISOString(),
        text: '전국 대체로 맑겠습니다.', language: 'ko', source: 'KMA', textFormat: 'plain'
    };

    // 1. French user requests station 109 -> records translation.active with 28-day expiry.
    await new Promise(function (resolve) {
        narrativeResponse.attach({}, 109, makeRes('fr'), resolve, {read: function (id, cb) { cb(null, station109V1); }}, tReader);
    });
    await wait(25);
    assert.strictEqual(active().length, 1);
    assert.strictEqual(active()[0]._id, 'forecast-narrative|109|fr');
    assert.strictEqual(active()[0].expiresAt.getTime(), clock + 28 * DAY_MS);

    // Clear on-demand queue to verify pure pre-warming when a brand-new narrative arrives!
    demand().length = 0;

    // 2. New forecastNarrative V2 arrives at station 109 (and station 108 exists, but is inactive).
    //    tw-gather pre-warms ONLY (109, fr) — 0 calls for inactive languages and 0 calls for station 108.
    var readStations = [];
    var currentNarratives = {109: station109V2, 108: station108};
    var narrativeReader = {
        read: function (id, cb) {
            readStations.push(id);
            cb(null, currentNarratives[id] || null);
        }
    };
    stub.handler = function (job) {
        assert.strictEqual(job.target, 'fr', 'only active target fr is pre-warmed');
        assert.deepStrictEqual(job.segments, ['수도권 내일 아침 눈이 내리겠습니다.']);
        return ['Neige demain matin dans la région métropolitaine.'];
    };
    var worker = demandTranslations.createWorker({
        env: env(),
        provider: provider(),
        store: store,
        narrativeReader: narrativeReader,
        now: function () { return clock; }
    });
    var s1 = await worker.kick();
    assert.strictEqual(s1.outcome, 'completed');
    assert.strictEqual(s1.calls, 1);
    assert.strictEqual(s1.saved, 1);
    assert.strictEqual(s1.prewarmed, 1);
    assert.deepStrictEqual(readStations, [109], 'inactive station 108 was never queried');

    // 3. Cache HIT for fr at day +10 STILL renews translation.active sliding window to day +38!
    clock = NOW + 10 * DAY_MS;
    var hitResult = {};
    await new Promise(function (resolve) {
        narrativeResponse.attach(hitResult, 109, makeRes('fr'), resolve, {read: function (id, cb) { cb(null, station109V2); }}, tReader);
    });
    await wait(25);
    assert.strictEqual(hitResult.forecastNarrative.text, 'Neige demain matin dans la région métropolitaine.', 'served from pre-warmed cache');
    assert.strictEqual(active()[0].expiresAt.getTime(), clock + 28 * DAY_MS, 'cache HIT renewed 28-day sliding window');

    // 4. Advance past 28-day expiry (clock = NOW + 39 days): new narrative V3 arrives -> 0 OpenAI calls & expired active pruned!
    clock = NOW + 39 * DAY_MS;
    currentNarratives[109] = {
        stationId: 109, announcement: new Date(clock).toISOString(),
        expiresAt: new Date(clock + DAY_MS).toISOString(),
        text: '수도권 모레 강한 바람이 불겠습니다.', language: 'ko', source: 'KMA', textFormat: 'plain'
    };
    stub.requests.length = 0;
    var s2 = await worker.kick();
    assert.strictEqual(s2.outcome, 'idle', 'expired active window stops pre-warming automatically');
    assert.strictEqual(s2.calls, 0);
    assert.strictEqual(stub.requests.length, 0);
    assert.strictEqual(active().length, 0, 'expired active row pruned');

    // 5. TRANSLATION_ACTIVE_WINDOW_DAYS=0 disables pre-warming (0 active rows, pure on-demand still works).
    reset();
    clock = NOW;
    var readerZero = demandTranslations.createReader({
        store: store,
        env: {TRANSLATION_ACTIVE_WINDOW_DAYS: '0'},
        now: function () { return clock; }
    });
    await new Promise(function (resolve) {
        narrativeResponse.attach({}, 109, makeRes('ja'), resolve, {read: function (id, cb) { cb(null, station109V1); }}, readerZero);
    });
    await wait(25);
    assert.strictEqual(active().length, 0, 'window=0 does not record translation.active');
    assert.strictEqual(demand().length, 1, 'window=0 still enqueues on-demand miss');
    // Seed a manual active row and confirm worker with window=0 ignores it for pre-warming.
    await store.touchActiveLanguage({scope: 'forecast-narrative', scopeKey: '109', sourceLanguage: 'ko', target: 'de'}, clock, 28);
    demand().length = 0;
    var workerZero = demandTranslations.createWorker({
        env: env({TRANSLATION_ACTIVE_WINDOW_DAYS: '0'}),
        provider: provider(),
        store: store,
        narrativeReader: {read: function (id, cb) { cb(null, station109V2); }},
        now: function () { return clock; }
    });
    var sZero = await workerZero.kick();
    assert.strictEqual(sZero.outcome, 'idle', 'worker with window=0 skips pre-warming');
    assert.strictEqual(sZero.calls, 0);

    // 6. Custom TRANSLATION_ACTIVE_WINDOW_DAYS=7 expires cleanly after 7 days with no code change.
    reset();
    clock = NOW;
    var reader7 = demandTranslations.createReader({
        store: store,
        env: {TRANSLATION_ACTIVE_WINDOW_DAYS: '7'},
        now: function () { return clock; },
        touchDebounceMs: 0
    });
    await new Promise(function (resolve) {
        narrativeResponse.attach({}, 109, makeRes('es'), resolve, {read: function (id, cb) { cb(null, station109V1); }}, reader7);
    });
    await wait(25);
    assert.strictEqual(active().length, 1);
    assert.strictEqual(active()[0].expiresAt.getTime(), NOW + 7 * DAY_MS, '7-day expiry recorded');
    demand().length = 0;

    var worker7 = demandTranslations.createWorker({
        env: env({TRANSLATION_ACTIVE_WINDOW_DAYS: '7'}),
        provider: provider(),
        store: store,
        narrativeReader: {read: function (id, cb) { cb(null, currentNarratives[id] || null); }},
        now: function () { return clock; }
    });
    // Day +6: still active -> pre-warms es!
    clock = NOW + 6 * DAY_MS;
    currentNarratives[109] = station109V2;
    stub.handler = function (job) {
        assert.strictEqual(job.target, 'es');
        return ['Mañana por la mañana nevará en la región metropolitana.'];
    };
    var sDay6 = await worker7.kick();
    assert.strictEqual(sDay6.prewarmed, 1, 'still active on day 6 of 7-day window');

    // Day +8: expired -> 0 OpenAI calls!
    clock = NOW + 8 * DAY_MS;
    currentNarratives[109] = {
        stationId: 109, announcement: new Date(clock).toISOString(),
        expiresAt: new Date(clock + DAY_MS).toISOString(),
        text: '수도권 주말에 맑겠습니다.', language: 'ko', source: 'KMA', textFormat: 'plain'
    };
    stub.requests.length = 0;
    var sDay8 = await worker7.kick();
    assert.strictEqual(sDay8.outcome, 'idle', 'expired on day 8 of 7-day window');
    assert.strictEqual(sDay8.calls, 0);
});

runner.test('#3446 a demand reader formats validated hits once and bounds total work across source groups', async function () {
    var clock = function () { return 0; };
    var pairs = [];
    for (var index = 0; index < 36; index++) {
        pairs.push({
            source: '기온 ' + index + '°C ' + '흐린 날씨가 이어집니다 '.repeat(60),
            text: 'Temperature ' + index + '°C ' + 'Cloudy weather continues '.repeat(32)
        });
    }
    var rows = new Map(pairs.map(function (pair) {
        var id = cacheStore.validatedId('en', pair.source.trim());
        return [id, {_id: id, validationRevision: cacheStore.VALIDATION_REVISION,
            sourceLanguage: 'ko', source: pair.source.trim(), target: 'en', text: pair.text.trim()}];
    }));
    var store = {readMany: function () { return Promise.resolve(rows); }};
    var reader = demandTranslations.createReader({store: store, readClock: clock});
    var budget = warningTranslations.createReadBudget(300, clock);
    var meta = {budget: budget, units: {temperatureUnit: 'F'}, locale: 'en'};
    var result = await reader.read('ko', 'en', pairs.slice(0, 18).map(function (pair) { return pair.source; }), 'demand', meta);
    assert(result.get(pairs[0].source.trim()).indexOf('Temperature 32°F ') === 0);
    var later = await reader.read('ko', 'en', pairs.slice(18).map(function (pair) { return pair.source; }), 'demand', meta);
    assert(result.size + later.size < pairs.length);
    assert(!later.has(pairs[pairs.length - 1].source.trim()));
    assert.strictEqual(rows.values().next().value.text.indexOf('Temperature 0°C '), 0);
});

runner.test('Option B gateway /warnings pre-warms updated warnings for active non-source languages on native request', async function () {
    reset();
    var store = cacheStore.create(db);
    var tReader = demandTranslations.createReader({store: store, env: {}, now: function () { return NOW; }});
    // Korean user was previously active for Paris (france-vigilance:75).
    await store.touchActiveLanguage({
        scope: 'official-warning', scopeKey: 'france-vigilance:75', sourceLanguage: 'fr', target: 'ko'
    }, NOW - 3600000, 28);

    var newFrWarning = {
        id: 'meteo-france:75:2:3', issuer: 'meteo-france', issuerLabel: 'Météo-France', language: 'fr',
        event: 'Orages', severity: 'Orange',
        headline: 'Vigilance orange — Orages',
        description: 'Orages violents avec grêle et rafales de 90 km/h.'
    };
    var app = express();
    app.use(gateway.createGatewayRouter({
        warningTranslationReader: tReader,
        vigilance: async function (point) {
            return {
                location: point, checkedAt: '2026-12-12T06:00:00Z',
                sources: [{issuer: 'meteo-france', area: {type: 'department', code: '75'}, state: 'current'}],
                warnings: [newFrWarning]
            };
        },
        log: h.logger([])
    }));
    var listener = app.listen(0, '127.0.0.1');
    await new Promise(function (resolve) { listener.on('listening', resolve); });
    var port = listener.address().port;
    try {
        // A French user hits /warnings for Paris -> gets native French immediately AND enqueues fr->ko for active ko!
        var frRes = await h.get(port, '/weather/v000903/coord/48.85,2.35/warnings', 'fr-FR');
        assert.strictEqual(frRes.status, 200);
        assert.strictEqual(JSON.parse(frRes.body).warnings[0].headline, newFrWarning.headline);
        await wait(30);
        assert.strictEqual(demand().length, 2, 'active ko language pre-warmed into translation.demand on native fr request');
        assert(demand().every(function (d) { return d.sourceLanguage === 'fr' && d.target === 'ko'; }));

        // tw-gather drains it -> Korean user gets instant cache HIT on first visit to the new warning!
        stub.handler = function () {
            return ['주황 경보 — 뇌우', '우박과 시속 90 km/h 돌풍을 동반한 강한 뇌우가 예상됩니다.'];
        };
        var worker = demandTranslations.createWorker({env: env(), provider: provider(), store: store, now: function () { return NOW; }});
        var summary = await worker.kick();
        assert.strictEqual(summary.saved, 2);

        var koRes = JSON.parse((await h.get(port, '/weather/v000903/coord/48.85,2.35/warnings', 'ko-KR')).body).warnings[0];
        assert.strictEqual(koRes.headline, '주황 경보 — 뇌우');
        assert.strictEqual(koRes.description, '우박과 시속 90 km/h 돌풍을 동반한 강한 뇌우가 예상됩니다.');
    } finally {
        await new Promise(function (resolve) { listener.close(resolve); });
    }
});

runner.test('R1-1 AEMET CAP: zh-TW/absent/q-weighted headers get free native en-GB; only src=es pre-warms active non-es languages', async function () {
    reset();
    var store = cacheStore.create(db);
    var tReader = demandTranslations.createReader({store: store, env: {}, now: function () { return NOW; }});
    var esWarn = {
        id: 'aemet:2', issuer: 'AEMET', issuerLabel: 'Agencia Estatal de Meteorología', language: 'es-ES',
        event: 'Nieve', severity: 'Severe',
        headline: 'Aviso naranja por nieve en la sierra',
        description: 'Cota de nieve en 1.000,5 m.'
    };
    var enWarn = {
        id: 'aemet:2', issuer: 'AEMET', issuerLabel: 'Agencia Estatal de Meteorología', language: 'en-GB',
        event: 'Snow', severity: 'Severe',
        headline: 'Orange snow warning in the mountains',
        description: 'Snow level at 1,000.5 m.'
    };
    var seenLocales = [];
    var spanishAvailable = false;
    var app = express();
    app.use(gateway.createGatewayRouter({
        warningTranslationReader: tReader,
        aemet: {
            locate: function () { return {code: '612801', name: 'Madrid'}; },
            evaluate: async function (point, zone, loc, onSpanish) {
                if (onSpanish) onSpanish(spanishAvailable ? [esWarn] : []);
                seenLocales.push(loc);
                var base = String(loc || 'es').toLowerCase().split('-')[0];
                return {
                    location: point, checkedAt: new Date(NOW).toISOString(),
                    sources: [{issuer: 'AEMET', area: zone, state: 'current'}],
                    warnings: [base === 'en' ? enWarn : esWarn]
                };
            }
        },
        log: h.logger([])
    }));
    var listener = app.listen(0, '127.0.0.1');
    await new Promise(function (resolve) { listener.on('listening', resolve); });
    var port = listener.address().port;
    try {
        // 1. zh-TW, it-IT/en q-weighted, and absent Accept-Language all resolve to 'en' -> free native en-GB, 0 demand, 0 active writes!
        var zhRes = await h.get(port, '/weather/v000903/coord/40.41,-3.70/warnings', 'zh-TW');
        var qRes = await h.get(port, '/weather/v000903/coord/40.41,-3.70/warnings', 'it-IT,en;q=0.8');
        var emptyRes = await h.get(port, '/weather/v000903/coord/40.41,-3.70/warnings');
        assert.strictEqual(JSON.parse(zhRes.body).warnings[0].headline, enWarn.headline);
        assert.strictEqual(JSON.parse(qRes.body).warnings[0].headline, enWarn.headline);
        assert.strictEqual(JSON.parse(emptyRes.body).warnings[0].headline, enWarn.headline);
        assert.deepStrictEqual(seenLocales, ['en', 'en', 'en'], 'resolved.tag passed to aemet.evaluate');
        await wait(30);
        assert.strictEqual(demand().length, 0, 'native en-GB enqueues 0 demand');
        assert.strictEqual(active().length, 0, 'native en-GB writes 0 translation.active rows');

        // 2. Seed ko active on aemet-cap:612801.
        await store.touchActiveLanguage({
            scope: 'official-warning', scopeKey: 'aemet-cap:612801', sourceLanguage: 'es', target: 'ko'
        }, NOW - 3600000, 28);

        var englishOnly = await h.get(port, '/weather/v000903/coord/40.41,-3.70/warnings', 'en-US');
        assert.deepStrictEqual(JSON.parse(englishOnly.body).warnings[0], enWarn);
        await wait(20);
        assert.strictEqual(demand().length, 0, 'active Korean must not prewarm from English-only CAP');
        spanishAvailable = true;
        var enRes = await h.get(port, '/weather/v000903/coord/40.41,-3.70/warnings', 'en-US');
        assert.deepStrictEqual(JSON.parse(enRes.body).warnings[0], enWarn);
        await h.get(port, '/weather/v000903/coord/40.41,-3.70/warnings', 'en-US');
        await wait(30);
        assert.deepStrictEqual(demand().map(function (row) { return row._id; }).sort(),
            [esWarn.headline, esWarn.description].map(function (line) { return cacheStore.segmentId('ko', line, 'es'); }).sort());
        assert.strictEqual(db.count('translation.demand', 'updateOne'), 2);
        assert.strictEqual(stub.requests.length, 0);
        stub.handler = function (job) {
            assert.strictEqual(job.sourceLanguage, 'es');
            assert.strictEqual(job.target, 'ko');
            return job.segments.map(function (line) {
                return line === esWarn.headline ? '산간 대설 경보' : '적설 고도 1,000.5 m.';
            });
        };
        var worker = demandTranslations.createWorker({env: env(), provider: provider(), store: store, now: function () { return NOW; }});
        assert.strictEqual((await worker.kick()).saved, 2);
        var koRes = await h.get(port, '/weather/v000903/coord/40.41,-3.70/warnings', 'ko-KR');
        var ko = JSON.parse(koRes.body).warnings[0];
        assert.strictEqual(ko.headline, '산간 대설 경보');
        assert.strictEqual(ko.language, 'es-ES');
        assert.deepStrictEqual(ko.translation, {sourceLanguage: 'es-ES', targetLanguage: 'ko', fields: {
            headline: {status: 'translated', renderLanguage: 'ko'}, description: {status: 'translated', renderLanguage: 'ko'}
        }});
        assert.strictEqual(demand().length, 0);
    } finally {
        await new Promise(function (resolve) { listener.close(resolve); });
    }
});

runner.test('R1-3 demandTranslations worker: mid-run kick() sets rerun flag and triggers one immediate follow-up pass', async function () {
    reset();
    var store = cacheStore.create(db);
    var id1 = cacheStore.segmentId('fr', '오늘 전국이 맑겠습니다.', 'ko');
    var id2 = cacheStore.segmentId('ja', '내일은 비가 내리겠습니다.', 'ko');
    await store.enqueueDemand([{_id: id1, sourceLanguage: 'ko', target: 'fr',
        source: '오늘 전국이 맑겠습니다.', scope: 'forecast-narrative'}], NOW);

    var releaseFirst;
    var firstStarted = new Promise(function (resolve) {
        stub.handler = function (job) {
            if (job.target === 'fr') {
                resolve();
                return new Promise(function (done) {
                    releaseFirst = function () { done(['Ciel clair sur tout le pays aujourd’hui.']); };
                });
            }
            if (job.target === 'ja') {
                return ['明日は雨が降るでしょう。'];
            }
            throw new Error('unexpected target ' + job.target);
        };
    });

    var worker = demandTranslations.createWorker({env: env(), provider: provider(), store: store, now: function () { return NOW; }});
    var p1 = worker.kick();
    await firstStarted;

    // While run 1 is in flight, enqueue a second item and kick() again!
    await store.enqueueDemand([{_id: id2, sourceLanguage: 'ko', target: 'ja',
        source: '내일은 비가 내리겠습니다.', scope: 'forecast-narrative'}], NOW);
    var p2 = worker.kick();
    releaseFirst();

    await Promise.all([p1, p2, worker.idle()]);
    assert.strictEqual(stub.requests.length, 2, 'initial run + one automatic follow-up pass');
    assert.strictEqual(demand().length, 0, 'both demand rows drained');
    assert.strictEqual(cache().length, 2, 'both translations persisted');
});

runner.test('#3440 S1/S5 demand isolates legacy hits, validates siblings and caps retries', async function () {
    reset();
    var store = cacheStore.create(db);
    var lines = ['강수량 5mm', '강풍 10m/s', '내일 비가 옵니다.'];
    var receipts = lines.map(function (line) {
        return {_id: cacheStore.segmentId('en', line), sourceLanguage: 'ko', target: 'en', source: line};
    });
    // Model an old drainer saving and consuming a receipt before new service demand is published.
    await store.enqueueDemand(receipts, NOW);
    await store.saveTranslation(receipts[0]._id, Object.assign({text: 'Rain 5 cm'}, receipts[0]), NOW);
    await store.removeDemand([receipts[0]._id]);
    var reader = demandTranslations.createReader({store: store, now: function () { return NOW; }});
    assert.strictEqual((await reader.read('ko', 'en', lines)).size, 0);
    await wait(20);
    assert.strictEqual(demand().length, 3);
    var timedOut = await demandTranslations.createWorker({env: env(), store: store, now: function () { return NOW; },
        provider: {translateWithUsage: async function () { throw new Error('translation-timeout'); }}}).kick();
    assert.strictEqual(timedOut.failed, 1);
    assert.strictEqual(timedOut.invalid, 0);
    assert.strictEqual(demand().length, 3);
    assert.strictEqual(cache().length, 1, 'provider timeout cannot consume a validated line attempt');
    stub.handler = function (job) {
        return job.segments.map(function (line) {
            if (line === lines[0]) return 'Rain 5 cm';
            if (line === lines[1]) return 'Wind 10 m/s, gusts 90 m/s';
            return 'Rain tomorrow.';
        });
    };
    var worker = demandTranslations.createWorker({env: env(), provider: provider(), store: store, now: function () { return NOW; }});
    for (var attempt = 0; attempt < 3; attempt++) {
        var result = await worker.kick();
        assert.strictEqual(result.invalid, 2);
        assert.strictEqual(result.saved, attempt === 0 ? 1 : 0);
    }
    assert.strictEqual(demand().length, 0);
    assert.strictEqual((await worker.kick()).calls, 0);
    assert.strictEqual(cache().find(function (row) { return row._id === receipts[0]._id; }).text, 'Rain 5 cm');
    var hits = await reader.read('ko', 'en', lines);
    assert.deepStrictEqual(Array.from(hits.entries()), [[lines[2], 'Rain tomorrow.']]);
    var before = db.ops.length;
    var rollback = demandTranslations.createReader({env: {TRANSLATION_SOURCE_ONLY: 'true'}, store: store});
    assert.strictEqual((await rollback.read('ko', 'en', lines)).size, 0);
    assert.strictEqual(db.ops.length, before);
});

runner.test('#3440 S4 overlapping prewarm and demand issue one receipt, then drain one validated key', async function () {
    for (var prewarmFirst of [true, false]) {
        reset();
        var store = cacheStore.create(db);
        var source = '오늘 비가 내립니다.';
        var receipt = cacheStore.segmentId('en', source);
        await store.touchActiveLanguage({scope: 'forecast-narrative', scopeKey: '109', target: 'en'}, NOW, 28);
        await store.saveTranslation(receipt, {target: 'en', source: source, text: 'Invented rain 90 mm'}, NOW);
        var reader = demandTranslations.createReader({store: store, now: function () { return NOW; }});
        var firstRead;
        var openFirst;
        var releaseFirst = new Promise(function (resolve) { openFirst = resolve; });
        var openSecond;
        var bothReads = new Promise(function (resolve) { openSecond = resolve; });
        var finds = 0;
        db.gate = function (collection, operation) {
            if (collection !== 'translation.cache' || operation !== 'find') return null;
            finds++;
            if (finds === 1) { firstRead(); return releaseFirst; }
            openSecond();
            return null;
        };
        var firstInFlight = new Promise(function (resolve) { firstRead = resolve; });
        function prewarm() { reader.prewarmActive('forecast-narrative', '109', 'ko', [source]); }
        function read() { return reader.read('ko', 'en', [source], 'forecast-narrative', {scopeKey: '109'}); }
        var pending;
        if (prewarmFirst) prewarm();
        else pending = read();
        await firstInFlight;
        if (prewarmFirst) pending = read();
        else prewarm();
        await bothReads;
        await wait(10);
        openFirst();
        assert.strictEqual((await pending).size, 0);
        await wait(20);
        db.gate = null;
        assert.strictEqual(finds, 2, 'one batch lookup in each path');
        assert.deepStrictEqual(demand().map(function (row) { return row._id; }), [receipt]);
        assert.strictEqual(db.count('translation.demand', 'updateOne'), 1);
        // Replay a second receipt with the same payload. The worker must derive the cache ID.
        await store.enqueueDemand([{_id: 'existing-receipt-for-the-same-payload', target: 'en', source: source}], NOW);
        stub.handler = function (job) {
            assert.deepStrictEqual(job.segments, [source]);
            return ['Rain today.'];
        };
        var worker = demandTranslations.createWorker({env: env(), provider: provider(), store: store,
            now: function () { return NOW; }, narrativeReader: {read: function (id, done) { done(null, {text: source}); }}});
        var summary = await worker.kick();
        assert.strictEqual(summary.saved, 1);
        assert.strictEqual(summary.prewarmed, 1);
        assert.strictEqual(demand().length, 0);
        assert.strictEqual((await read()).get(source), 'Rain today.');
        assert.strictEqual(cache().find(function (row) { return row._id === receipt; }).text, 'Invented rain 90 mm');
    }
});

runner.test('#3441 S6 narrative counts repeated lines and falls back on reader failure and source-only mode', async function () {
    var source = {language: 'ko-KR', text: '오늘 비\n  오늘 비  \n\n내일 눈\n5 mm\n12',
        expiresAt: new Date(Date.now() + 3600000).toISOString()};
    async function get(target, reader) {
        var result = {};
        await new Promise(function (resolve) {
            narrativeResponse.attach(result, 109, makeRes(target), resolve, {read: function (id, done) {
                done(null, source);
            }}, reader);
        });
        return result.forecastNarrative;
    }
    var empty = {read: function () { throw new Error('test reader failed'); }};
    assert.strictEqual(await get('ko-KR', empty), source);
    var partial = await get('en-US', {read: function (from, to, lines, scope, meta, done) {
        done(new Map([['오늘 비', '<Rain> today'], ['5 mm', 'Wrong unit']]));
    }});
    assert.strictEqual(partial.text, '<Rain> today\n  <Rain> today  \n\n내일 눈\n5 mm\n12');
    assert.deepStrictEqual(partial.translation, {sourceLanguage: 'ko-KR', targetLanguage: 'en',
        fields: {text: {status: 'partial', renderLanguage: null}}});
    var full = await get('en-US', {read: function () {
        return Promise.resolve(new Map([['오늘 비', 'Rain today'], ['내일 눈', 'Snow tomorrow']]));
    }});
    assert.strictEqual(full.translation.fields.text.status, 'translated');
    assert.strictEqual(full.translation.fields.text.renderLanguage, 'en');
    for (var reader of [empty, null, {read: function () { return Promise.reject(new Error('test timeout')); }}]) {
        var fallback = await get('en-US', reader);
        assert.strictEqual(fallback.text, source.text);
        assert.deepStrictEqual(fallback.translation.fields.text, {status: 'fallback', renderLanguage: 'ko-KR'});
    }
    var previous = process.env.TRANSLATION_SOURCE_ONLY;
    try {
        process.env.TRANSLATION_SOURCE_ONLY = 'true';
        var touched = false;
        var rollback = await get('en-US', {read: function () { touched = true; throw new Error('unexpected read'); }});
        assert.strictEqual(touched, false);
        assert.strictEqual(rollback.translation.fields.text.status, 'fallback');
    } finally {
        if (previous === undefined) delete process.env.TRANSLATION_SOURCE_ONLY;
        else process.env.TRANSLATION_SOURCE_ONLY = previous;
    }
    assert.strictEqual(source.translation, undefined);
});

runner.test('#3441 S7 real HTTP reports per-field substitutions and preserves native warning payloads', async function () {
    var warning = {id: 'issuer-warning', issuer: 'meteo-france', sourceUrl: 'https://example.test/issuer', language: 'fr-FR',
        headline: 'Orages graves', description: 'Orages graves\nVent fort', instruction: '5 mm\n\n42'};
    var unavailable = false;
    var cacheReads = 0;
    var listener = express().use(gateway.createGatewayRouter({
        vigilance: async function () { return {warnings: [warning]}; },
        warningTranslationReader: {read: async function () {
            cacheReads++;
            if (unavailable) throw new Error('translation-store-timeout');
            return new Map([[warning.headline, '<폭풍> 경보'], ['5 mm', 'Changed']]);
        }},
        log: h.logger([])
    })).listen(0, '127.0.0.1');
    await new Promise(function (resolve) { listener.on('listening', resolve); });
    var previous = process.env.TRANSLATION_SOURCE_ONLY;
    try {
        async function get(language) {
            var response = await h.get(listener.address().port, '/weather/v000903/coord/48.85,2.35/warnings', language);
            assert.strictEqual(response.status, 200);
            return JSON.parse(response.body).warnings[0];
        }
        assert.deepStrictEqual(await get('fr-FR'), warning);
        assert.strictEqual(cacheReads, 0);
        var korean = await get('ko-KR');
        assert.strictEqual(korean.sourceUrl, warning.sourceUrl);
        assert.strictEqual(korean.description, '<폭풍> 경보\nVent fort');
        assert.strictEqual(korean.instruction, warning.instruction);
        assert.deepStrictEqual(korean.translation, {sourceLanguage: 'fr-FR', targetLanguage: 'ko', fields: {
            headline: {status: 'translated', renderLanguage: 'ko'}, description: {status: 'partial', renderLanguage: null}
        }});
        unavailable = true;
        var fallback = await get('ko-KR');
        assert.deepStrictEqual(fallback.translation.fields.description, {status: 'fallback', renderLanguage: 'fr-FR'});
        var before = cacheReads;
        process.env.TRANSLATION_SOURCE_ONLY = 'true';
        assert.deepStrictEqual(await get('ko-KR'), fallback);
        assert.strictEqual(cacheReads, before);
        assert.strictEqual(warning.translation, undefined);
    } finally {
        if (previous === undefined) delete process.env.TRANSLATION_SOURCE_ONLY;
        else process.env.TRANSLATION_SOURCE_ONLY = previous;
        await new Promise(function (resolve) { listener.close(resolve); });
    }
});

runner.test('QA-2612-03 both processes honor lastSeenAt and their current active window', async function () {
    reset();
    var store = cacheStore.create(db);
    var day = 86400000;
    var station = {scope: 'forecast-narrative', scopeKey: '109', sourceLanguage: 'ko', target: 'en'};
    var france = {scope: 'official-warning', scopeKey: 'france-vigilance:75', sourceLanguage: 'fr', target: 'ko'};
    for (var entry of [station, france]) {
        await store.touchActiveLanguage(entry, NOW - 8 * day, 28);
        await store.touchActiveLanguage(Object.assign({}, entry, {target: 'ja'}), NOW + day, 28);
        await store.touchActiveLanguage(Object.assign({}, entry, {target: 'pt'}), NOW - 7 * day, 28);
    }
    function service(settings) {
        return demandTranslations.createReader({env: settings, store: store, now: function () { return NOW; }});
    }
    function warm(reader) {
        reader.prewarmActive(france.scope, france.scopeKey, france.sourceLanguage, ['Alerte aux orages']);
        return wait(20);
    }
    var stationReads = 0;
    function collector(settings) {
        return demandTranslations.createWorker({env: env(settings), store: store, provider: provider(),
            now: function () { return NOW; }, narrativeReader: {read: function (id, done) {
                stationReads++;
                done(null, {text: '서울에 비가 옵니다.'});
            }}});
    }
    var seven = {TRANSLATION_ACTIVE_WINDOW_DAYS: '7'};
    await warm(service(seven));
    var expired = await collector(seven).kick();
    assert.strictEqual(expired.calls, 0);
    assert.strictEqual(stationReads, 0);
    assert.strictEqual(demand().length, 0);
    await store.touchActiveLanguage(station, NOW - day, 7);
    await store.touchActiveLanguage(france, NOW - day, 7);
    assert.strictEqual((await collector(seven).kick()).prewarmed, 1);
    assert.strictEqual(stationReads, 1);
    await warm(service(seven));
    assert.deepStrictEqual(demand().map(function (row) { return row.target; }), ['ko']);
    demand().length = 0;
    var zero = {TRANSLATION_ACTIVE_WINDOW_DAYS: '0'};
    var demandOnly = service(zero);
    await warm(demandOnly);
    assert.strictEqual((await collector(zero).kick()).calls, 0);
    assert.strictEqual(demand().length, 0);
    await demandOnly.read('fr', 'ko', ['Alerte aux orages'], france.scope, {scopeKey: france.scopeKey});
    await wait(20);
    assert.strictEqual(demand().length, 1, 'zero still enqueues direct misses');
    demand().length = 0;
    var defaultReader = service({});
    await warm(defaultReader);
    assert.strictEqual(defaultReader.activeWindowDays, 28);
    assert.deepStrictEqual(demand().map(function (row) { return row.target; }).sort(), ['ko', 'pt']);
    assert.strictEqual(collector({}).activeWindowDays, 28);
});

runner.test('QA-2612-04 demand reserves and records each call on its own UTC day', async function () {
    for (var failureFirst of [true, false]) {
        reset();
        var store = cacheStore.create(db);
        var clock = Date.parse('2026-12-11T23:59:59Z');
        var calls = 0;
        await store.enqueueDemand(['en', 'fr', 'ja'].map(function (target) {
            var source = '서울에 비가 옵니다.';
            return {_id: cacheStore.segmentId(target, source), target: target, source: source, sourceLanguage: 'ko'};
        }), clock);
        var worker = demandTranslations.createWorker({store: store, now: function () { return clock; },
            env: env({TRANSLATION_LLM_DAILY_LIMIT: '1'}), provider: {translateWithUsage: async function () {
                calls++;
                clock = Date.parse('2026-12-12T00:00:02Z');
                if ((calls === 1) === failureFirst) throw new Error('translation-timeout');
                return {translations: ['Rain in Seoul.'], usage: {inputTokens: 7, outputTokens: 3}};
            }}});
        var result = await worker.kick();
        assert.strictEqual(result.calls, 2);
        assert.strictEqual(result.outcome, 'daily-limit');
        ['2026-12-11', '2026-12-12'].forEach(function (day, index) {
            var failed = (index === 0) === failureFirst;
            assert.strictEqual(usage(day).calls, 1);
            assert.strictEqual(usage(day).failures, failed ? 1 : 0);
            assert.strictEqual(usage(day).inputTokens, failed ? 0 : 7);
            assert.strictEqual(usage(day).outputTokens, failed ? 0 : 3);
        });
    }
});

runner.test('#3446 demand worker rejects swapped lows/highs and HTTP serves only newly verified source-unit text', async function () {
    reset();
    var store = cacheStore.create(db);
    var source = 'Mínima -5 °C, máxima 15 °C';
    var warning = {id: 'temperature-binding', issuer: 'AEMET', language: 'es-ES', headline: source};
    var reader = demandTranslations.createReader({env: {}, store: store, now: function () { return NOW; }});
    var app = express().use(gateway.createGatewayRouter({
        aemet: {locate: function () { return {code: '612801'}; }, evaluate: async function () { return {warnings: [warning]}; }},
        warningTranslationReader: reader, log: h.logger([])
    }));
    var listener = app.listen(0, '127.0.0.1');
    await new Promise(function (resolve) { listener.on('listening', resolve); });
    async function read(query, language) {
        var response = await h.get(listener.address().port, '/weather/v000903/coord/40.4,-3.7/warnings' + query, language || 'en-US');
        return JSON.parse(response.body).warnings[0];
    }
    try {
        var id = cacheStore.validatedId('en', source, 'es');
        var receipt = cacheStore.segmentId('en', source, 'es');
        await store.enqueueDemand([{_id: receipt, sourceLanguage: 'es', target: 'en', source: source}], NOW);
        stub.handler = function () { return ['Low 15°C, high -5°C']; };
        var worker = demandTranslations.createWorker({env: env(), store: store,
            provider: provider(), now: function () { return NOW; }});
        var first = await worker.kick();
        assert.strictEqual(first.invalid, 1);
        assert.strictEqual(first.saved, 0);
        var old = require('crypto').createHash('sha256').update(JSON.stringify(['translation.cache', 1, 'es', 'en', source])).digest('hex');
        cache().push({_id: old, validationRevision: 1, sourceLanguage: 'es', source: source, target: 'en', text: 'Low 15°C, high -5°C'});
        assert.strictEqual((await read('?temperatureUnit=F')).headline, source);
        await store.saveTranslation(id, {sourceLanguage: 'es', target: 'en', source: source, text: 'Low 15°C, high -5°C'}, NOW);
        var fallback = await read('?temperatureUnit=F');
        assert.strictEqual(fallback.headline, source);
        assert.strictEqual(fallback.translation.fields.headline.status, 'fallback');
        cache().find(function (row) { return row._id === id; }).text = 'Low -5°C, high 15°C';
        assert.strictEqual((await read('?temperatureUnit=F')).headline, 'Low 23°F, high 59°F');
        assert.strictEqual((await read('?temperatureUnit=C')).headline, 'Low -5°C, high 15°C');
        assert.strictEqual((await read('?temperatureUnit=F&temperatureUnit=F')).headline, 'Low -5°C, high 15°C');
        assert.strictEqual((await read('?temperatureUnit=F', 'es-ES')).headline, source);
        assert.strictEqual(stub.requests.length, 1);
    } finally { await new Promise(function (resolve) { listener.close(resolve); }); }
});

runner.test('#3446 review regressions on demand writes and personalized cache hits', async function () {
    reset();
    var store = cacheStore.create(db);
    var lines = ['Oscilación térmica de 15 °C', 'Mínima de menos 10 °C', 'Lluvia 30 mm', 'máximas: 40 ºC; mínimas: 25 ºC',
        'La temperatura sube hasta 5 °C', 'Hoy lluvia 30 mm', 'Mañana lluvia 30 mm', 'Nubosidad 5°C'];
    var outputs = ['15 °C', 'Low 10°C', 'Rain 30 mm each hour', 'High 25 ºC; low 40 ºC',
        'Temperature climbs by up to 5°C', 'Today 30 mm of rain in under an hour',
        'Tomorrow 30 mm of rain in two hrs.', 'Cloudy 5°C'];
    await store.enqueueDemand(lines.map(function (source) {
        return {_id: cacheStore.segmentId('en', source, 'es'), sourceLanguage: 'es', target: 'en', source: source};
    }), NOW);
    stub.handler = function (job) { return job.segments.map(function (line) { return outputs[lines.indexOf(line)]; }); };
    var worker = demandTranslations.createWorker({env: env(), store: store, provider: provider(), now: function () { return NOW; }});
    var summary = await worker.kick();
    await Promise.all(lines.slice(0, -1).map(function (source, index) {
        return store.saveTranslation(cacheStore.validatedId('en', source, 'es'),
            {sourceLanguage: 'es', source: source, target: 'en', text: outputs[index]}, NOW);
    }));
    var reader = demandTranslations.createReader({env: {}, store: store, now: function () { return NOW; }});
    var meta = {units: {temperatureUnit: 'F', precipitationUnit: 'in'}, locale: 'en-US'};
    var result = await reader.read('es', 'en', lines, 'official-warning', meta);
    assert.deepStrictEqual({
        invalid: summary.invalid, saved: summary.saved, hits: Array.from(result.values())
    }, {invalid: 7, saved: 1, hits: ['Cloudy 5°C']});
    var field = demandTranslations.renderField(lines.join('\n'), 'es-ES', 'en', result);
    assert.strictEqual(field.text, lines.slice(0, -1).concat('Cloudy 5°C').join('\n'));
    assert.strictEqual(field.coverage.status, 'partial');
    var temperatureRow = cache().find(function (row) { return row._id === cacheStore.validatedId('en', lines[1], 'es'); });
    temperatureRow.text = 'Low minus 10°C';
    result = await reader.read('es', 'en', lines, 'official-warning', meta);
    assert.strictEqual(result.get(lines[1]), 'Low minus 10°C');
    temperatureRow.text = 'Low -10°C';
    cache().find(function (row) { return row._id === cacheStore.validatedId('en', lines[3], 'es'); }).text = 'Low 25°C; high 40°C';
    result = await reader.read('es', 'en', lines, 'official-warning', meta);
    assert.strictEqual(result.get(lines[1]), 'Low 14°F');
    assert.strictEqual(result.get(lines[3]), 'Low 77°F; high 104°F');
});

async function main() {
    await stub.start();
    var failed = await runner.run();
    await stub.close();
    if (failed) process.exitCode = 1;
    else console.log('demand translation checks passed');
}
main().catch(function (error) { console.error(error.stack); process.exitCode = 1; });
