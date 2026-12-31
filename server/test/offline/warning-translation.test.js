'use strict';
// #2612 persisted warning translation: OpenAI Responses REST module, translation.cache/translation.usage
// store, collector run and the read-only /v000903/kma/special request path. The OpenAI endpoint is a
// loopback stub and Mongo is the in-memory boundary from warning-translation-harness.js.
// Node 10 compatible: no node:test, optional chaining, nullish coalescing or replaceAll.
var assert = require('assert');
var express = require('express');
var h = require('./warning-translation-harness');

var SECRET = 'sk-test-2612-SECRET-value';
var lines = [];
global.log = h.logger(lines);
var boundary = h.install();
var db = boundary.db;
var mongoose = boundary.mongoose;
var runner = h.runner();

var openai = require('../../lib/openaiTranslator');
var cacheStore = require('../../lib/translation/warningCacheStore');
var pushStore = require('../../lib/translation/warningPushStore');
var translations = require('../../lib/translation/warningTranslations');
var Situation = require('../../models/modelKmaSpecialWeatherSituation');
var Collector = require('../../lib/kmaWarningCollector');

var stub = h.openaiStub();
var app, listener, port;
var DAY = '2026-12-11';
var NOW = Date.parse(DAY + 'T05:00:00Z');
var KST = function (iso) { return new Date(Date.parse(iso) + 9 * 3600 * 1000); };

function reset() {
    stub.requests.length = 0;
    stub.handler = null;
    db.ops.length = 0;
    db.gate = null;
    db.fail = null;
    ['translation.cache', 'translation.usage', 'warning.push.translations'].forEach(function (name) {
        db.collection(name).docs.length = 0;
    });
    Situation.docs.length = 0;
    mongoose.connection.readyState = 1;
}
function cache() { return db.collection('translation.cache').docs; }
function usage(day) { return db.collection('translation.usage').docs.filter(function (d) { return d._id === (day || DAY); })[0]; }
function env(extra) { return Object.assign({OPENAI_API_KEY: SECRET}, extra || {}); }
function provider(extra) { return openai.create(env(extra), stub.request); }
function seed(docs) { docs.forEach(function (doc) { Situation.docs.push(h.clone(doc)); }); }
function create(options) {
    return translations.create(Object.assign({env: env(), provider: provider(), now: function () { return NOW; }},
        options || {}));
}
function old(type) { return {type: type, announcement: KST('2026-01-01T00:00:00Z'), situationList: [], comment: ''}; }
function single(comment, announcement) {
    return [{type: 1, announcement: KST(announcement || '2026-12-11T04:00:00Z'), comment: comment,
        situationList: [{weather: 3, weatherStr: '호우', level: 2, levelStr: '경보', info: [{location: '서울'}]}]},
        old(2), old(3), old(4)];
}

// Rich document: multi-line comment, an unparsed hazard and a free-form time.
var RICH_COMMENT = '<참고> 서울에 호우경보가 발표되었습니다.* 15시 이후 시간당 30mm 이상의 강한 비가 내리겠습니다.' +
    '- 하천 주변 산책로 이용을 자제하기 바랍니다.';
function rich() {
    return [{type: 1, announcement: KST('2026-12-11T04:00:00Z'), comment: RICH_COMMENT, situationList: [
        {weather: 3, weatherStr: '호우', level: 2, levelStr: '경보', info: [{location: '서울'}]},
        {weather: -1, weatherStr: '산사태경보', level: -1, levelStr: '', info: [{location: '강원'}]}]},
    {type: 2, announcement: KST('2026-12-11T03:00:00Z'), comment: '', situationList: [
        {weather: 3, weatherStr: '호우', level: 3, levelStr: '예비특보', info: [
            {timeStr: '12월 11일 오후', location: '제주도'}, {timeStr: '곧 해제', location: '인천'}]}]},
    old(3), old(4)];
}
var FORMATTED = '<참고> 서울에 \n호우경보가 발표되었습니다.\n\n* 15시 이후 시간당 30mm 이상의 강한 비가 내리겠습니다.\n\n' +
    '- 하천 주변 산책로 이용을 자제하기 바랍니다.';

async function special(language, query) {
    return h.get(port, '/v000903/kma/special' + (query || ''), language);
}
function typeOf(body, type) { return JSON.parse(body).filter(function (s) { return s.type === type; })[0]; }
function wait(ms) { return new Promise(function (resolve) { setTimeout(resolve, ms); }); }

// ------------------------------------------------------------------------------------------------
runner.test('translator defaults to gpt-6-luna with effort none and keeps the warning-push contract', async function () {
    reset();
    var push = provider();
    assert.strictEqual(push.model, 'gpt-6-luna');
    assert.strictEqual(push.effort, 'none');
    var result = await push.translate({target: 'es', issuedTitle: 'Alerta: Lluvia intensa', segments: ['호우 경보', '{area}']}, 2000);
    assert(Array.isArray(result) && result.length === 2, 'translate() still returns the string array');
    var body = stub.requests[0].body;
    assert.strictEqual(body.model, 'gpt-6-luna');
    assert.deepStrictEqual(body.reasoning, {effort: 'none'});
    assert.strictEqual(body.store, false);
    assert.strictEqual(body.instructions, openai.DEFAULT_INSTRUCTIONS);
    assert(/issuedTitle verbatim/.test(body.instructions), 'warning-push instructions unchanged');
    assert.strictEqual(stub.requests[0].headers.authorization, 'Bearer ' + SECRET);
});

runner.test('model and effort come from the environment; empty effort omits reasoning; invalid model disables', async function () {
    reset();
    var nano = provider({TRANSLATION_LLM_MODEL: 'gpt-5-nano', TRANSLATION_LLM_REASONING_EFFORT: ''});
    await nano.translate({target: 'fr', segments: ['호우']}, 2000);
    assert.strictEqual(stub.requests[0].body.model, 'gpt-5-nano');
    assert(!('reasoning' in stub.requests[0].body), 'empty effort omits reasoning');
    var low = provider({TRANSLATION_LLM_REASONING_EFFORT: 'low'});
    await low.translate({target: 'fr', segments: ['호우']}, 2000);
    assert.deepStrictEqual(stub.requests[1].body.reasoning, {effort: 'low'});
    assert.strictEqual(openai.create({}, stub.request), null, 'no key, no provider');
    ['gpt 6', 'x'.repeat(65), 'gpt-6;rm', '../model'].forEach(function (model) {
        assert.strictEqual(openai.settings(env({TRANSLATION_LLM_MODEL: model})).error, 'invalid-model', model);
        assert.strictEqual(openai.create(env({TRANSLATION_LLM_MODEL: model}), stub.request), null, model);
    });
    assert.strictEqual(openai.settings(env({TRANSLATION_LLM_REASONING_EFFORT: 'very high'})).error, 'invalid-reasoning-effort');
    assert.strictEqual(openai.settings(env({TRANSLATION_LLM_MODEL: ''})).model, 'gpt-6-luna');
    assert.strictEqual(openai.settings(env({TRANSLATION_LLM_MODEL: 'x'.repeat(64)})).error, null);
});

runner.test('prose options pass custom instructions, report token usage and bound the response size', async function () {
    reset();
    var p = provider();
    var result = await p.translateWithUsage({target: 'de', segments: ['호우', '강풍']}, 2000,
        {instructions: 'custom prose', maxBytes: 262144, maxOutputTokens: 8000});
    assert.strictEqual(result.translations.length, 2);
    assert.deepStrictEqual(result.usage, {inputTokens: 102, outputTokens: 40});
    assert.strictEqual(stub.requests[0].body.instructions, 'custom prose');
    assert.strictEqual(stub.requests[0].body.max_output_tokens, 8000);
    stub.handler = function () { return {raw: JSON.stringify({status: 'completed', pad: 'x'.repeat(70000), output: []})}; };
    await assert.rejects(p.translate({target: 'de', segments: ['호우']}, 2000), /translation-response-size/);
    await assert.rejects(p.translateWithUsage({target: 'de', segments: ['호우']}, 2000, {maxBytes: 1000}), /translation-response-size/);
    stub.handler = function () { return ['eins']; };
    await assert.rejects(p.translate({target: 'de', segments: ['호우', '강풍']}, 2000), /invalid-translation-response/);
});

runner.test('cache ids, immutable saves and per-line invalid attempts', async function () {
    reset();
    var store = cacheStore.create(db);
    var decomposed = '\u1112\u1169\u110b\u116e'; // 호우 in NFD
    assert.strictEqual(cacheStore.segmentId('fr', ' ' + decomposed + ' '), cacheStore.segmentId('fr', '호우'));
    assert.notStrictEqual(cacheStore.segmentId('fr', '호우'), cacheStore.segmentId('es', '호우'));
    assert(/^[0-9a-f]{64}$/.test(cacheStore.segmentId('fr', '호우')));
    var id = cacheStore.segmentId('fr', '호우');
    await store.recordInvalid(id, {target: 'fr', source: '호우', error: 'hangul'}, NOW);
    await store.recordInvalid(id, {target: 'fr', source: '호우', error: 'too-long'}, NOW);
    assert.strictEqual(cache()[0].attempts, 2);
    assert.strictEqual(cache()[0].lastError, 'too-long');
    assert(!('text' in cache()[0]), 'never writes text: null');
    await store.saveTranslation(id, {target: 'fr', source: '호우', text: 'Fortes pluies', model: 'm', effort: 'none',
        instructionsRev: 1}, NOW);
    await store.saveTranslation(id, {target: 'fr', source: '호우', text: 'Autre', model: 'm2', effort: 'low',
        instructionsRev: 1}, NOW + 1000);
    await store.recordInvalid(id, {target: 'fr', source: '호우', error: 'hangul'}, NOW + 2000);
    assert.strictEqual(cache().length, 1);
    assert.strictEqual(cache()[0].text, 'Fortes pluies', 'existing text is never overwritten');
    assert.strictEqual(cache()[0].model, 'm');
    assert.strictEqual(cache()[0].attempts, 2);
    assert(!('lastError' in cache()[0]));
    var read = await store.readMany([id, cacheStore.segmentId('fr', 'absent')], 300);
    assert.strictEqual(read.get(id).text, 'Fortes pluies');
    assert.strictEqual(read.size, 1);
    assert.strictEqual(db.collection('translation.cache').lastFindOptions.maxTimeMS, 300);
});

runner.test('usage counter is shared with warning push and an idle run keeps reservations working (M2)', async function () {
    reset();
    var store = cacheStore.create(db);
    var push = pushStore.create(db);
    await store.recordRun(DAY, 'idle', NOW);
    assert.strictEqual(usage().calls, 0, 'idle run initializes calls');
    assert(await push.reserve(DAY, 2), 'push reservation still matches calls < limit');
    assert(await store.reserve(DAY, 2));
    assert.strictEqual(await store.reserve(DAY, 2), false, 'shared limit reached');
    assert.strictEqual(await push.reserve(DAY, 2), false);
    await store.recordUsage(DAY, {failures: 1, inputTokens: 10, outputTokens: 5});
    await store.recordRun(DAY, 'daily-limit', NOW + 1000);
    var row = usage();
    assert.strictEqual(row.calls, 2);
    assert.strictEqual(row.failures, 1);
    assert.strictEqual(row.inputTokens, 10);
    assert.strictEqual(row.outputTokens, 5);
    assert.strictEqual(row.lastRunOutcome, 'daily-limit');
    assert.strictEqual(new Date(row.lastRunAt).getTime(), NOW + 1000);
    assert.strictEqual(await store.reserve('2026-12-12', 0), false, 'limit 0 never reserves');
});

runner.test('#3440 concurrent invalid writes cap attempts on the validated key', async function () {
    reset();
    var store = cacheStore.create(db);
    var fields = {source: '강수량 5 mm', target: 'en', error: 'number-mismatch'};
    var key = cacheStore.validatedId(fields.target, fields.source);
    await Promise.all([1, 2, 3, 4, 5].map(function () { return store.recordInvalid(key, fields, NOW); }));
    var invalid = (await store.readMany([key])).get(key);
    assert.strictEqual(invalid.attempts, 3);
    assert.strictEqual(invalid.validationRevision, cacheStore.VALIDATION_REVISION);
    assert.strictEqual(invalid.text, undefined);
});

runner.test('store operations end at the app-level timeout even when the driver never answers', async function () {
    reset();
    db.gate = function () { return new Promise(function () {}); };
    var store = cacheStore.create(db, {timeoutMs: 50});
    var started = Date.now();
    await assert.rejects(store.reserve(DAY, 5), /translation-store-timeout/);
    await assert.rejects(store.readMany(['a'], 40), /translation-store-timeout/);
    assert(Date.now() - started < 1000);
});

runner.test('line validator: newline, empty, length, Hangul, thousands, dot-dates, lists and negative signs', function () {
    var v = translations.validate;
    assert.strictEqual(v('15시 이후 30mm', 'From 15:00, 30 mm'), null);
    assert.strictEqual(v('09시', '9:00'), null, '09 == 9');
    assert.strictEqual(v('강수량 0.5mm', 'Niederschlag 0,5 mm', {targetLanguage: 'de'}), null, 'decimal comma keeps the value');
    assert.strictEqual(v('강수량 0.5mm', 'Rainfall 5.0 mm'), 'number-mismatch');
    assert.strictEqual(v('10~20mm, 20mm', '10–20 mm'), 'number-mismatch', 'multiplicity');
    assert.strictEqual(v('15시', 'afternoon'), 'number-mismatch');
    // R1-1: thousands grouping, KMA dot-dates, and comma-separated Korean date lists.
    assert.strictEqual(v('해발고도 1,000m 이상', 'Above 1 m elevation'), 'number-mismatch', '1,000 must never match 1');
    assert.strictEqual(v('해발고도 1,000m 이상', 'At least 1000 m elevation'), null);
    assert.strictEqual(v('해발고도 1000m 이상', 'At least 1,000 m elevation'), null);
    assert.strictEqual(v('해발고도 1000m 이상', 'Mindestens 1.000 m Höhe über dem Meeresspiegel', {targetLanguage: 'de'}), null);
    assert.strictEqual(v('해발고도 1000m 이상', 'Altitude : au moins 1 000 m'), null);
    assert.strictEqual(v('해발고도 1000m 이상', 'Altitude : au moins 1\u00A0000 m'), null);
    assert.strictEqual(v('해발고도 1000m 이상', 'Altitude : au moins 1\u202F000 m'), null);
    assert.strictEqual(v('2026.09.26. 15시 발표', 'Issued on 2026-09-26 at 15:00'), null);
    assert.strictEqual(v('2026.09.26. 15시 발표', 'Ausgegeben am 26.09.2026 um 15:00', {targetLanguage: 'de'}), null);
    assert.strictEqual(v('9.26.~9.27. 강수량', 'Rainfall on 9/26-9/27'), null);
    assert.strictEqual(v('9.26.~9.27. 강수량', 'Niederschlag am 26.09.–27.09.', {targetLanguage: 'de'}), null);
    assert.strictEqual(v('25,26일 전국 비', 'Rain nationwide on the 25th and 26th'), null);
    // R1-3: negative signs preserved; bullets and hyphen ranges stay positive.
    assert.strictEqual(v('최저기온 -5℃', 'Low temperature 5°C'), 'number-mismatch', 'dropped negative sign');
    assert.strictEqual(v('최저기온 -5℃', 'Low temperature -5°C'), null);
    assert.strictEqual(v('최저기온 -5℃', 'Low temperature −5°C'), null);
    assert.strictEqual(v('기온 -5~-2℃', 'Temperatures -5 to -2°C'), null);
    assert.strictEqual(v('기온 -5~-2℃', 'Temperatures -5 to 2°C'), 'number-mismatch');
    assert.strictEqual(v('- 15시 이후', '- After 15:00'), null, 'bullet hyphen stays positive');
    assert.strictEqual(v('강수량 2-5mm', 'Rainfall 2-5 mm'), null, 'hyphen range stays positive');
    assert.strictEqual(v('강수량 2-5mm', 'Rainfall 2 to 5 mm'), null, 'hyphen range rewritten with "to"');
    // Literal pairs from the retired Node 10 check: leading dot, spaced sign, non-ASCII digits, squared and per-day units.
    [
        ['강수량 5 mm', 'Rain .5 mm'], ['기온 5°C', 'Temperature − 5°C'],
        ['강풍 10m/s', 'Wind 10m/s, gust ９０ m/s'], ['강풍 10m/s', 'Wind 10m/s, gust ٩٠ m/s'],
        ['비 5mm', 'Rain 5 mm²'], ['강풍 10m/s', 'Wind 10m/s²'], ['강풍 10m/s', 'Wind 10m/s/day']
    ].forEach(function (pair) { assert(v(pair[0], pair[1]), pair[0] + ' must reject ' + pair[1]); });
    assert.strictEqual(v('호우', 'Heavy\nrain'), 'line-break');
    assert.strictEqual(v('호우', 'Heavy\rrain'), 'line-break');
    assert.strictEqual(v('호우', '   '), 'empty');
    assert.strictEqual(v('호우', 'x'.repeat(4 * 2 + 41)), 'too-long');
    assert.strictEqual(v('호우', 'x'.repeat(4 * 2 + 40)), null);
    assert.strictEqual(v('호우', 'Heavy rain 호우'), 'hangul');
    assert.strictEqual(v('호우', 'ㅎ'), 'hangul');
    assert.strictEqual(v('호우', 17), 'not-text');
});

runner.test('#3440 S1/S5 eager rejects unsafe lines, keeps siblings and stops after three attempts', async function () {
    reset();
    seed(single('강수량 5mm\n강풍 10m/s\n내일 비가 옵니다.'));
    stub.handler = function (job) {
        return job.segments.map(function (line) {
            if (line.indexOf('5mm') !== -1) return 'Rain 5 cm';
            if (line.indexOf('10m/s') !== -1) return 'Wind 10 m/s, gusts 90 m/s';
            return 'Rain tomorrow.';
        });
    };
    var worker = create({env: env({TRANSLATION_LLM_DAILY_LIMIT: '6'})});
    var first = await worker.kick();
    assert.strictEqual(first.invalid, 12);
    assert.strictEqual(first.saved, 6);
    // A provider timeout is retryable without increasing any line attempt.
    stub.handler = function () { throw new Error('test timeout'); };
    var retry = create({now: function () { return NOW + 86400000; }, provider: {
        translateWithUsage: async function () { throw new Error('translation-timeout'); }
    }});
    assert.strictEqual((await retry.kick()).failed, 6);
    assert(cache().filter(function (row) { return !row.text; }).every(function (row) { return row.attempts === 1; }));
    var invalid = create({provider: {translateWithUsage: async function (job) {
        return {translations: job.segments.map(function () { return 'Wind 90 km/h'; }), usage: {}};
    }}});
    await invalid.kick();
    await invalid.kick();
    assert.strictEqual((await invalid.kick()).calls, 0);
    var result = typeOf((await special('en')).body, 1);
    assert(result.comment.includes('5mm') && result.comment.includes('10m/s') && result.comment.includes('Rain tomorrow.'));
    assert.strictEqual(result.translation, undefined);
    var prior = process.env.TRANSLATION_SOURCE_ONLY;
    try {
        process.env.TRANSLATION_SOURCE_ONLY = 'true';
        var reads = db.count('translation.cache', 'find');
        var rollback = typeOf((await special('en')).body, 1);
        assert(rollback.comment.includes('내일 비가 옵니다.'));
        assert.strictEqual(rollback.translation, undefined);
        assert.strictEqual(db.count('translation.cache', 'find'), reads);
    } finally {
        if (prior === undefined) delete process.env.TRANSLATION_SOURCE_ONLY;
        else process.env.TRANSLATION_SOURCE_ONLY = prior;
    }
});

runner.test('#3440 rejects changes to quantity associations, ratios, bounds and unexplained digits', function () {
    var validate = translations.validate;
    [
        ['강수량 5mm', 'Rain 5 cm'],
        ['강풍 10m/s', 'Wind 10 m/s, gusts 90 m/s'],
        ['강수량 5mm, 풍속 10m/s', 'Rain 10 mm, wind 5 m/s'],
        ['강수량 2-5mm', 'Rain 5 to 2 mm'],
        ['강수량 5mm', 'Rain 5 mm and 5 mm'],
        ['강수량 5mm, 5mm', 'Rain 5 mm'],
        ['강수량 5mm/h', 'Rain 5 mm/day'],
        ['강수량 5mm 이상', 'Rain over 5 mm'],
        ['강수량 5mm 미만', 'Rain at most 5 mm'],
        ['강수량 5mm', 'Rain at 5:00'],
        ['호우', 'Rain 5 mm'],
        ['강수량 5 mm', 'Rain .5 mm'],
        ['기온 5°C', 'Temperature − 5°C'],
        ['기온 5°C', 'Temperature - 5°C'],
        ['기온 5°C', 'Temperature –5°C'],
        ['기온 5°C', 'Temperature －5°C'],
        ['강풍 10m/s', 'Wind 10m/s, gust ９０ m/s'],
        ['강풍 10m/s', 'Wind 10m/s, gust ٩٠ m/s'],
        ['비 5mm', 'Rain 5 mm²'],
        ['강풍 10m/s', 'Wind 10m/s²'],
        ['강풍 10m/s', 'Wind 10m/s^2'],
        ['강풍 10m/s', 'Wind 10m/s/day'],
        ['강풍 10m/s', 'Wind 10m/2s'],
        ['시간당 5mm', 'Rain 5 mm/24h'],
        ['강수량 5mm', 'About 5 mm of rain'],
        ['강수량 5 mm', 'Rain 5 mm every hour'],
        ['강수량 5 mm', 'Rain 5 mm an hour'],
        ['강수량 5 mm', 'Rain 5 mm of rain per day'],
        ['강수량 5 mm', 'Rain 5 mm per fortnight'],
        ['강수량 5 mm', 'Rain 5 mm por fortnight'],
        ['강수량 5 mm', 'Rain 5 mm+'],
        ['Niveau 5 quux', 'Level 5 baz'],
        ['강수량 5 mm 이상', 'Rain 5 mm or more per hour'],
        ['강수량 5 mm', 'Rain 5 mm / minute-equivalent']
    ].forEach(function (pair) {
        assert(validate(pair[0], pair[1]), JSON.stringify(pair));
    });
    assert.strictEqual(validate('시간당 5mm 이상', 'At least 5 mm per hour'), null);
    assert.strictEqual(validate('시간당 5 mm', 'Rain 5 mm every hour'), null);
    assert.strictEqual(validate('강수량 2-5mm', 'Rain between 2 and 5 mm'), null);
    assert.strictEqual(validate('강수량 2~5mm', '降水量2から5mm', {targetLanguage: 'ja'}), null);
    assert(validate('강수량 2-5mm', 'Rain between 5 and 2 mm'));
    assert.strictEqual(validate('시간당 5 mm 이상', 'Rain 5 mm or more per hour'), null);
    assert.strictEqual(validate('15시 이후 강수', 'Lluvia desde las 15:00', {targetLanguage: 'es'}), null);
    assert.strictEqual(validate('15시 이후 강수', 'Chuva após as 15:00', {targetLanguage: 'pt'}), null);
    assert.strictEqual(validate('15~18시 강수', 'Rain from 15:00 to 18:00'), null);
    assert.strictEqual(validate('2026년 9월 26일', '26/09/2026', {targetLanguage: 'fr'}), null);
    assert.strictEqual(validate('2026년 9월 26일', '9/26/2026', {targetLanguage: 'en-US'}), null);
    assert(validate('15시 이후 강수', 'Rain before 15:00'));
    assert(validate('15~18시 강수', 'Rain from 18:00 to 15:00'));
    assert(validate('호우 15시간', 'Heavy rain at 15:00'));
    assert.strictEqual(validate('호우 15시간', 'Heavy rain for 15 hours'), null);
    assert(validate('기압 1000 hPa', 'Pressure 1000 h'));
    assert.strictEqual(validate('기압 1000 hPa', 'Pressure 1000 hPa'), null);
    assert(validate('풍향 90도', 'Wind direction 90°C'));
    assert.strictEqual(validate('시간당 5 mm', 'Rain 5 mm an hour'), null);
    assert.strictEqual(validate('시간당 강수량 5 mm', 'Rain 5 mm/h'), null);
    assert.strictEqual(validate('시간당 30 mm', '30 mm pro Stunde', {targetLanguage: 'de'}), null);
    assert(validate('시간당 30 mm', '30 mm pro Sekunde', {targetLanguage: 'de'}));
    assert.strictEqual(validate('강수량 0.5 mm', 'Niederschlag 0,5 mm', {targetLanguage: 'de'}), null);
    assert.strictEqual(validate('강수량 0.5 mm/h', 'Niederschlag 0,5 mm/h', {targetLanguage: 'de'}), null);
});

runner.test('#3446 eager worker rejects a swap and the special HTTP reader rejects a poisoned current row', async function () {
    reset();
    var source = '최저 -5°C, 최고 15°C';
    seed(single(source));
    stub.handler = function (job) {
        return job.segments.map(function () { return 'Low 15°C, high -5°C'; });
    };
    var worker = create({env: env({TRANSLATION_LLM_DAILY_LIMIT: '1'})});
    var result = await worker.kick();
    assert.strictEqual(result.saved, 0);
    assert.strictEqual(result.invalid, 1);
    var store = cacheStore.create(db);
    var old = require('crypto').createHash('sha256').update(JSON.stringify(['translation.cache', 1, 'ko', 'en', source])).digest('hex');
    cache().push({_id: old, validationRevision: 1, sourceLanguage: 'ko', source: source, target: 'en', text: 'Low 15°C, high -5°C'});
    assert.strictEqual(typeOf((await special('en')).body, 1).comment, '최저 \n\n-5°C, 최고 15°C');
    await store.saveTranslation(cacheStore.validatedId('en', source), {
        source: source, target: 'en', text: 'Low 15°C, high -5°C'
    }, NOW);
    assert.strictEqual(typeOf((await special('en')).body, 1).comment, '최저 \n\n-5°C, 최고 15°C');
    var id = cacheStore.validatedId('en', source);
    cache().find(function (row) { return row._id === id; }).text = 'Low -5°C, high 15°C';
    assert.strictEqual(typeOf((await special('en', '?temperatureUnit=F')).body, 1).comment, 'Low 23°F, high 59°F');
    assert.strictEqual(typeOf((await special('en', '?temperatureUnit=F&temperatureUnit=C')).body, 1).comment,
        'Low -5°C, high 15°C');
    assert.strictEqual((await special('en', '?temperatureUnit=F')).headers['cache-control'], 'private, no-store');
    assert.strictEqual(await special('ko', '?temperatureUnit=F').then(function (response) { return response.body; }),
        await special('ko').then(function (response) { return response.body; }));
});

runner.test('#3446 review 01 and 05 require a reading or a proved change before conversion', function () {
    function render(source, output, from, to) {
        return translations.renderTranslation(source, output, from || 'ko', to || 'en', {temperatureUnit: 'F'});
    }
    assert.strictEqual(render('기온 1°C', 'Temperature 1°C'), 'Temperature 33.8°F');
    assert.strictEqual(render('최저 1°C', 'Low 1°C'), 'Low 33.8°F');
    assert.strictEqual(render('최고 1°C', 'High 1°C'), 'High 33.8°F');
    assert.strictEqual(render('기온이 5°C까지 상승', 'Temperature climbs to 5°C or less'), 'Temperature climbs to 41°F or less');
    assert.strictEqual(render('기온이 5°C 상승', 'Temperature climbs by 5°C'), 'Temperature climbs by 9°F');
    assert.strictEqual(render('기온이 최대 5°C 상승', 'Temperature climbs up to 5°C'), null);
    assert.strictEqual(render('기온이 최대 5°C 상승', 'Temperature rises by up to 5°C'), 'Temperature rises by up to 9°F');
    assert.strictEqual(render('기온이 5°C까지 상승', 'Temperature climbs up to 5°C'), 'Temperature climbs up to 41°F');
    assert.strictEqual(render('기온이 5°C까지 내려감', 'Temperature drops down to 5°C or less'), 'Temperature drops down to 41°F or less');
    assert.strictEqual(render('기온이 최대 5°C 하락', 'Temperature drops down to 5°C or less'), null);
    assert.strictEqual(render('기온이 최대 5°C 상승', 'La temperatura asciende hasta 5 °C', 'ko', 'es'), null);
    assert.strictEqual(render('기온이 5°C까지 상승', 'La temperatura asciende hasta 5 °C', 'ko', 'es'),
        'La temperatura asciende hasta 41 °F');
    assert.strictEqual(render('기온이 최대 5°C 하락', 'Temperature drop of up to 5°C'), 'Temperature drop of up to 9°F');
    assert.strictEqual(render('평년보다 5°C 높겠음', '5°C por encima de lo habitual', 'ko', 'es'), '9°F por encima de lo habitual');
    assert.strictEqual(render('5℃ 더 따뜻', '5°C warmer'), '9°F warmer');
    assert.strictEqual(render('기온 차가 10℃ 이상', 'will be 10°C or more'), null);
    assert.strictEqual(render('기온 변화폭 12℃', '12°C'), null);
    assert.strictEqual(render('Oscilación térmica de 15 °C', '15 °C', 'es', 'en'), null);
    assert.strictEqual(render('Les températures gagneront 6 °C', '6 °C', 'fr', 'en'), null);
    assert.strictEqual(render("Températures plus chaudes de 5 °C qu’hier", 'Temperatures 5°C warmer than yesterday', 'fr', 'en'),
        'Temperatures 9°F warmer than yesterday');
    assert.strictEqual(render('흐림 5°C', 'Cloudy 5°C'), 'Cloudy 5°C');
    assert.strictEqual(render('기온이 5°C 더', 'Temperature 5°C more'), null);
    assert.strictEqual(render('기온 5°C', 'Temperature 5°C de plus', 'ko', 'fr'), null);
    assert.strictEqual(render('최고 5°C', 'High of 5°C after a drop in temperature'), null);
    assert.strictEqual(render('기온 5°C', 'Temperature 5°C with increasing rain'), null);
    assert.strictEqual(render('부산 최고 1°C', 'Busan high 1°C'), 'Busan high 33.8°F');
    assert.strictEqual(render('서울 최저 2°C, 부산 최고 1°C', 'Busan low 2°C, Seoul high 1°C'), null);
    assert.strictEqual(render('수원 최고 1°C', 'Suwon high 1°C'), null);
    assert.strictEqual(render('기온 5°C 미만', 'Temperature under 5°C'), 'Temperature under 41°F');
    assert.strictEqual(render('기온 5°C 상승', 'Temperature climbs to 5°C'), null);
    assert.strictEqual(render('순간풍속 10m/s', 'Gust 10 m/s'), 'Gust 10 m/s');
    assert.strictEqual(render('순간풍속 10m/s', 'Sustained wind 10 m/s'), null);
});

runner.test('#3446 review 02 validates verbal negatives without changing their meaning in seven languages', function () {
    var source = '최저기온 영하 10℃';
    [
        ['ko', '최저기온', '영하 10°C'], ['en', 'Low', 'minus 10°C'], ['fr', 'Minimale', 'moins 10 °C'],
        ['de', 'Tiefsttemperatur', 'minus 10 °C'], ['es', 'Mínima', 'menos 10 °C'],
        ['pt', 'Mínima', 'menos 10 °C'], ['ja', '最低気温', '氷点下10°C']
    ].forEach(function (item) {
        var language = item[0], label = item[1];
        var verbal = label + ' ' + item[2];
        var options = {sourceLanguage: 'ko', targetLanguage: language};
        assert.strictEqual(translations.validate(source, verbal, options), null, verbal);
        assert.strictEqual(translations.renderTranslation(source, verbal, 'ko', language, {temperatureUnit: 'F'}), verbal);
        assert.strictEqual(translations.renderTranslation(source, label + ' -10°C', 'ko', language, {temperatureUnit: 'F'}),
            label + ' 14°F');
        assert(translations.validate(source, label + ' 10°C', options), language + ' drops negative sign');
        assert(translations.validate('최저기온 10℃', verbal, options), language + ' invents negative sign');
    });
    assert.strictEqual(translations.validate('최저기온 영하 10℃', 'Low 10°C below zero'), null);
    assert(translations.validate('최저기온 영하 10℃', 'Low of minus -10°C'));
    assert(translations.validate('최저기온 10℃', 'Low below zero, reaching 10°C'));
    assert.strictEqual(translations.validate('최저기온 10℃ 이상', 'Minimale au moins 10 °C', {targetLanguage: 'fr'}), null);
});

runner.test('#3446 review 03 and 04 bind rate idioms, time windows and AEMET degree variants', function () {
    [
        ['en', 'Rain 30 mm each hour'], ['en', 'Rain 30 mm hourly'], ['en', 'Hourly rain 30 mm'],
        ['fr', "30 mm de pluie à l’heure"], ['de', '30 mm Regen stündlich'],
        ['es', '30 mm de lluvia cada hora'], ['pt', 'Chuva de 30 mm a cada hora'], ['ja', '毎時降水量30mm']
    ].forEach(function (item) {
        var options = {targetLanguage: item[0]};
        assert(translations.validate('강수량 30mm', item[1], options), item[1]);
        assert.strictEqual(translations.validate('시간당 강수량 30mm', item[1], options), null, item[1]);
    });
    ['Rain 30 mm in one hour', 'Rain 30 mm today, falling hourly', 'Rain 30 mm each fortnight',
        'Rain 30 mm/h each hour', 'Rain 30 mm for an hour', 'Rain 30 mm over the course of an hour',
        'Rain 30 mm in the next hour', 'Rain 30 mm,in one hour', 'Rain 30 mm in two hours'].forEach(function (item) {
        assert(translations.validate('강수량 30mm', item), item);
    });
    assert(translations.validate('시간당 강수량 30mm', 'Rain 30 mm/h each hour'));
    assert(translations.validate('시간당 강수량 30mm', 'Rain 30 mm in one hour'));
    assert.strictEqual(translations.validate('한 시간 동안 강수량 30mm', 'Rain 30 mm in one hour'), null);
    assert(translations.validate('한 시간 동안 강수량 30mm', 'Rain 30 mm/h'));
    assert.strictEqual(translations.validate('시간당 강수량 30mm', 'Hourly rainfall: 30 mm'), null);
    assert.strictEqual(translations.validate('서울 강수량 30mm', 'Rain 30 mm in Seoul'), null);
    var degrees = {sourceLanguage: 'es', targetLanguage: 'en'};
    assert(translations.validate('máximas: 40 ºC; mínimas: 25 ºC', 'High 25°C; low 40°C', degrees));
    assert(translations.validate('máximas: 40 ºC; mínimas: 25 ºC', 'High 25 ºC; low 40 ºC', degrees));
    assert.strictEqual(translations.validate('máximas: 40 ºC; mínimas: 25 ºC', 'Low 25˚C; high 40°C', degrees), null);
    assert(translations.validate('máximas: 40 ºC; mínimas: 25 ºC', 'High 40; low 25', degrees));
});

runner.test('R-3446-06 rejects unbound time nouns in seven languages and preserves parsed periods', function () {
    [
        ['ko', 'en', '강수량 30mm', '30 mm of rain within the hour'],
        ['ko', 'en', '강수량 30mm', '30 mm of rain in under an hour'],
        ['ko', 'fr', '강수량 30mm', "30 mm de pluie dans l’heure"],
        ['ko', 'de', '강수량 30mm', '30 mm Regen binnen einer Stunde'],
        ['ko', 'es', '강수량 30mm', 'Lluvia de 30 mm dentro de la hora'],
        ['ko', 'pt', '강수량 30mm', 'Chuva de 30 mm dentro da hora'],
        ['ko', 'ja', '강수량 30mm', '一時間以内に降水量30mm'],
        ['es', 'ko', 'Lluvia 30 mm', '강수량 30mm 한 시간 안에'],
        ['es', 'ko', 'Lluvia 30 mm', '강수량 30mm 한시간 안에'],
        ['ko', 'en', '강풍 10m/s', 'Wind 10 m/s within the hour'],
        ['ko', 'en', '기온 5°C', 'Temperature 5°C in under an hour'],
        ['ko', 'en', '강수량 30mm 2시간 동안', 'Rain 30 mm for 2 hours within the hour']
    ].forEach(function (item) {
        assert(translations.validate(item[2], item[3], {sourceLanguage: item[0], targetLanguage: item[1]}), item[3]);
    });
    [
        ['강수량 30mm 2시간 동안', 'Rain 30 mm for 2 hours'],
        ['3시간 동안 기온 5°C', 'Temperature 5°C for 3 hours'],
        ['시간당 강수량 30mm', 'Rain 30 mm/h'],
        ['한 시간 동안 강수량 30mm', 'Rain 30 mm in one hour'],
        ['15시 이후 강수량 30mm', 'After 15:00, rain 30 mm'],
        ['강수량 30mm', 'Rain 30 mm in an hourglass-shaped region']
    ].forEach(function (item) {
        assert.strictEqual(translations.validate(item[0], item[1]), null, item[1]);
    });
});

runner.test('REC-3446-07 rejects residual hour abbreviations in time context', function () {
    [
        ['ko', 'en', '강수량 30mm', '30 mm of rain in an hr'],
        ['ko', 'en', '강수량 30mm', '30 mm of rain in two hrs.'],
        ['ko', 'en', '강수량 30mm', '30 mm of rain hrly'],
        ['ko', 'en', '강수량 30mm', '30 mm of rain hrly.'],
        ['ko', 'en', '강수량 30mm', '30 mm of rain HRLY'],
        ['ko', 'en', '강수량 30mm', '30 mm of rain HRLY.'],
        ['ko', 'en', '강수량 30mm', '30 mm of rain in HRS'],
        ['ko', 'en', '강수량 30mm', '30 mm of rain in HRS.'],
        ['ko', 'fr', '강수량 30mm', '30 mm de pluie en HRS'],
        ['ko', 'en', '강수량 30mm', '30 mm of rain within approximately an hr'],
        ['ko', 'en', '강수량 30mm', '30 mm of rain within the next hrs'],
        ['ko', 'de', '강수량 30mm', '30 mm Regen innerhalb einer Std.'],
        ['ko', 'fr', '강수량 30mm', '30 mm de pluie dans l’h'],
        ['ko', 'fr', '강수량 30mm', '30 mm de pluie d’ici une h.'],
        ['ko', 'es', '강수량 30mm', 'Lluvia 30 mm en menos de una h.'],
        ['ko', 'pt', '강수량 30mm', 'Chuva 30 mm em uma h'],
        ['ko', 'ja', '강수량 30mm', '降水量30mm、次の h. 以内'],
        ['es', 'ko', 'Lluvia 30 mm', '강수량 30mm 한 hr 안에'],
        ['ko', 'en', '돌풍 90 km/h', 'Gust 90 km/h in under an hr'],
        ['ko', 'en', '강수량 30mm 2시간 동안', 'Rain 30 mm for 2 h within an hr.']
    ].forEach(function (item) {
        assert(translations.validate(item[2], item[3], {sourceLanguage: item[0], targetLanguage: item[1]}), item[3]);
    });
    [
        ['강수량 30mm 2시간 동안', 'Rain 30 mm for 2 h', 'en'],
        ['15시 이후 강수량 30mm', 'Après 15 h 00, pluie 30 mm', 'fr'],
        ['15~18시 강수량 30mm', 'Pluie 30 mm de 15 h 00 à 18 h 00', 'fr'],
        ['시간당 강수량 30mm', 'Rain 30 mm/h', 'en'],
        ['시간당 강수량 30mm', 'Rain 30 mm/hr', 'en'],
        ['돌풍 90 km/h', 'Gust 90 km/h', 'en'],
        ['서울 강수량 30mm', 'Rain 30 mm in Seoul, sector H.', 'en'],
        ['강수량 30mm', 'Rain 30 mm near plot HR.', 'en'],
        ['강수량 30mm', 'Rain 30 mm in HR.', 'en'],
        ['강수량 30mm', 'Rain 30 mm in region H after sunset', 'en'],
        ['강수량 30mm', 'Rain 30 mm; see Std. bulletin', 'en'],
        ['강수량 30mm', 'Rain 30 mm; see Std. before departure', 'en'],
        ['강수량 30mm', 'Rain 30 mm on an h-index grid', 'en']
    ].forEach(function (item) {
        assert.strictEqual(translations.validate(item[0], item[1], {targetLanguage: item[2]}), null, item[1]);
    });
});

runner.test('#3446 review regressions on eager writes and Special cache hits', async function () {
    reset();
    var sources = ['기온 변화폭 12℃', '최저기온 영하 10℃', '강수량 30mm', '최고 40 ºC; 최저 25 ºC',
        '기온이 최대 5°C 상승', '오늘 강수량 30mm', '내일 강수량 30mm', '흐림 5°C'];
    var invalid = ['12°C', 'Low 10°C', 'Rain 30 mm hourly', 'High 25 ºC; low 40 ºC',
        'Temperature climbs up to 5°C', 'Today 30 mm of rain within the hour',
        'Tomorrow 30 mm of rain in an hr', 'Cloudy 5°C'];
    seed(single(sources.join('\n')));
    stub.handler = function (job) {
        return job.segments.map(function (line) { return invalid[sources.indexOf(line)]; });
    };
    var worker = create({env: env({TRANSLATION_LLM_DAILY_LIMIT: '1'})});
    var result = await worker.kick();
    var store = cacheStore.create(db);
    await Promise.all(sources.slice(0, -1).map(function (source, index) {
        return store.saveTranslation(cacheStore.validatedId('en', source), {source: source, target: 'en', text: invalid[index]}, NOW);
    }));
    var rendered = typeOf((await special('en', '?temperatureUnit=F&precipitationUnit=in')).body, 1).comment;
    assert.deepStrictEqual({
        invalid: result.invalid, saved: result.saved, comment: rendered.split('\n').filter(Boolean)
    }, {invalid: 7, saved: 1, comment: sources.slice(0, -1).concat('Cloudy 5°C')});
    var temperatureRow = cache().find(function (row) { return row._id === cacheStore.validatedId('en', sources[1]); });
    temperatureRow.text = 'Low minus 10°C';
    rendered = typeOf((await special('en', '?temperatureUnit=F')).body, 1).comment;
    assert(rendered.split('\n').includes('Low minus 10°C'));
    temperatureRow.text = 'Low -10°C';
    rendered = typeOf((await special('en', '?temperatureUnit=F')).body, 1).comment;
    assert(rendered.split('\n').includes('Low 14°F'));
});

runner.test('#3446 Special rejects a hit when the database exhausts the full read budget', async function () {
    var source = '최저 -5°C';
    var id = cacheStore.validatedId('en', source);
    var time = 0;
    var read = translations.reader({readClock: function () { return time; }, store: {
        readMany: function () {
            time = 301;
            return Promise.resolve(new Map([[id, {_id: id, validationRevision: cacheStore.VALIDATION_REVISION,
                sourceLanguage: 'ko', source: source, target: 'en', text: 'Low -5°C'}]]));
        }
    }});
    var result = await new Promise(function (resolve) {
        read([{comment: source}], 'en', resolve, {temperatureUnit: 'F'}, 'en');
    });
    assert.strictEqual(result.size, 0);
});

runner.test('#3446 context binds anchors and roles in seven languages', function () {
    var validate = translations.validate;
    var source = '최저 -5°C, 최고 15°C';
    var lowHigh = [
        ['en', 'Low', 'high'], ['de', 'Tiefsttemperatur', 'Höchsttemperatur'],
        ['es', 'Mínima', 'máxima'], ['fr', 'Minimale', 'maximale'],
        ['pt', 'Mínima', 'máxima'], ['ja', '最低気温', '最高気温'], ['ko', '최저', '최고']
    ];
    lowHigh.forEach(function (row) {
        var options = {sourceLanguage: 'ko', targetLanguage: row[0]};
        assert(validate(source, row[1] + ' 15°C, ' + row[2] + ' -5°C', options), row[0]);
        assert.strictEqual(validate(source, row[2] + ' 15°C, ' + row[1] + ' -5°C', options), null, row[0]);
    });
    [
        ['내일 강수량 5mm, 오늘 강수량 30mm', 'Today 5 mm of rain, tomorrow 30 mm'],
        ['오늘 오전 5mm, 오늘 오후 30mm', 'Today afternoon 5 mm, today morning 30 mm'],
        ['(인천) 5mm, (광주) 30mm', '(인천) 30 mm, (광주) 5 mm'],
        ['(강원영동) 10~30cm, (경북북동산지) 5~10cm', '(경북북동산지) 10 to 30 cm, (강원영동) 5 to 10 cm'],
        ['오늘 09:00~12:00 강수량 5mm', 'Today 12:00 to 09:00 rain 5 mm'],
        ['2026.09.26. 5mm, 2026.09.27. 10mm', '2026-09-27 rain 5 mm, 2026-09-26 rain 10 mm'],
        ['기온이 5°C 상승', 'Temperature rises to 5°C'],
        ['기온이 5°C 상승', 'Temperature falls by 5°C']
    ].forEach(function (pair) { assert(validate(pair[0], pair[1], {targetLanguage: 'en'}), JSON.stringify(pair)); });
    assert.strictEqual(validate('내일 강수량 5mm, 오늘 강수량 30mm', 'Today 30 mm of rain, tomorrow 5 mm'), null);
    assert.strictEqual(validate('2026.09.26. 5mm, 2026.09.27. 10mm', '2026-09-27 rain 10 mm, 2026-09-26 rain 5 mm'), null);
    assert.strictEqual(validate('기온이 5°C 상승', 'Temperature rises by 5°C'), null);
    assert.strictEqual(validate('최고기온이 5℃ 상승', 'High temperatures rise by 5°C'), null);
    assert(validate('최고기온이 5℃ 상승', 'High temperatures rise to 5°C'));
    assert(validate('수원 최저 -5°C, 대전 최고 15°C', 'Daejeon low -5°C, Suwon high 15°C'));
    assert(validate('수원: -5°C', 'Daejeon: -5°C'));
    assert.strictEqual(validate('Suwon: -5°C', 'Suwon: -5°C'), null);
    assert.strictEqual(validate('가시거리 1000m', 'Visibility 1,000 m'), null);
    assert.strictEqual(validate('최저 5°C', 'The low was 5°C'), null);
    assert(validate('해발고도 1000m 이상', 'At least 1,000 m'), 'dropping the elevation label leaves the distance role unknown');
    assert(validate('기온이 5°C 상승', 'The temperature increases to 5°C'));
    assert(validate('강원 최저 2°C, 오늘 09:00~12:00 부산 최고 7°C',
        'Today from 09:00 to 12:00 Busan low 2°C, Gangwon high 7°C'));
});

runner.test('#3446 exact rounding and original-unit retention for all five quantities', function () {
    var guard = require('../../lib/translation/measurementGuard');
    function render(source, english, units, locale) {
        var binding = guard.match(source, english, 'ko', 'en');
        assert.ifError(binding.error, source);
        return translations.renderTranslation(source, english, 'ko', 'en', units, locale);
    }
    var fahrenheit = {temperatureUnit: 'F'};
    assert.strictEqual(render('최고기온이 5℃ 상승', 'High temperatures rise by 5°C', fahrenheit), 'High temperatures rise by 9°F');
    assert.strictEqual(render('기온 0.25°C', 'Temperature 0.25°C', fahrenheit), 'Temperature 32.5°F');
    assert.strictEqual(render('최저 23°F, 최고 59°F', 'Low 23°F, high 59°F', {temperatureUnit: 'C'}), 'Low -5°C, high 15°C');
    assert.strictEqual(render('기온 5°C 이상', 'Temperature at least 5°C', fahrenheit), 'Temperature at least 41°F');
    assert.strictEqual(render('돌풍 1.49m/s', 'Gust 1.49 m/s', {windSpeedUnit: 'bft'}), 'Gust 1 Bft');
    assert.strictEqual(render('돌풍 1.5m/s', 'Gust 1.5 m/s', {windSpeedUnit: 'bft'}), 'Gust 2 Bft');
    assert.strictEqual(render('돌풍 2kt', 'Gust 2 kt', {windSpeedUnit: 'km/h'}), 'Gust 3.7 km/h');
    assert.strictEqual(render('강풍 5Bft', 'Wind 5 Bft', {windSpeedUnit: 'm/s'}), 'Wind 5 Bft');
    assert.strictEqual(render('돌풍 5m/s 이상', 'Gust at least 5 m/s', {windSpeedUnit: 'bft'}), 'Gust at least 5 m/s');
    assert.strictEqual(render('기압 1013.25hPa', 'Pressure 1013.25 hPa', {pressureUnit: 'inHg'}), 'Pressure 29.92 inHg');
    assert.strictEqual(render('기압 1013.25hPa', 'Pressure 1013.25 hPa', {pressureUnit: 'mb'}), 'Pressure 1013.25 mb');
    assert.strictEqual(render('기압 1013.25mb', 'Pressure 1013.25 mbar', {pressureUnit: 'hPa'}), 'Pressure 1013.25 hPa');
    assert.strictEqual(render('기압 760mmHg', 'Pressure 760 mmHg', {pressureUnit: 'inHg'}), 'Pressure 29.92 inHg');
    assert.strictEqual(render('기압 29.92 inHg', 'Pressure 29.92 inHg', {pressureUnit: 'mmHg'}), 'Pressure 760 mmHg');
    assert.strictEqual(render('가시거리 1000m', 'Visibility 1,000 m', {distanceUnit: 'mi'}), 'Visibility 0.6 mi');
    assert.strictEqual(render('가시거리 1000m', 'Visibility 1,000 m', {distanceUnit: 'km'}), 'Visibility 1,000 m');
    assert.strictEqual(render('거리 2mi', 'Distance 2 mi', {distanceUnit: 'km'}), 'Distance 3.2 km');
    assert.strictEqual(render('해발 1000m', 'Elevation 1,000 m', {distanceUnit: 'mi'}), 'Elevation 1,000 m');
    assert.strictEqual(render('파고 5m', 'Waves of 5 m', {distanceUnit: 'mi'}), 'Waves of 5 m');
    assert.strictEqual(render('강수량 25.4mm/h', 'Rain 25.4 mm per hour', {precipitationUnit: 'in'}), 'Rain 1 in per hour');
    assert.strictEqual(render('강수량 1 in', 'Rain 1 inch', {precipitationUnit: 'mm'}), 'Rain 25.4 mm');
    assert.strictEqual(render('적설 5cm', 'Snow depth 5 cm', {precipitationUnit: 'mm'}), 'Snow depth 5 cm');
    assert.strictEqual(render('적설 5cm', 'Snow depth 5 cm', {precipitationUnit: 'in'}), 'Snow depth 1.97 in');
    assert.strictEqual(render('강수량 30mm 이상', 'Rain at least 30 mm', {precipitationUnit: 'in'}), 'Rain at least 30 mm');
    assert.strictEqual(render('강수량 0.01mm', 'Rain 0.01 mm', {precipitationUnit: 'in'}), 'Rain 0.01 mm');
    assert.strictEqual(render('강수량 1~1.01mm', 'Rain 1 to 1.01 mm', {precipitationUnit: 'in'}), 'Rain 1 to 1.01 mm');
    assert.strictEqual(render('강수량 5mm', 'Rain 5 mm', {precipitationUnit: 'in'}, {language: 'pt', tag: 'pt-PT'}), 'Rain 0,2 in');
    assert.strictEqual(render('강수량 5mm', 'Rain 5 mm', {precipitationUnit: 'in'}, {language: 'es', tag: 'es-MX'}), 'Rain 0.2 in');
});

runner.test('QA-2612-04 eager reserves and records each call on its own UTC day', async function () {
    for (var failureFirst of [true, false]) {
        reset();
        seed(single('서울에 비가 옵니다.'));
        var clock = Date.parse(DAY + 'T23:59:59Z');
        var calls = 0;
        var worker = create({now: function () { return clock; }, env: env({TRANSLATION_LLM_DAILY_LIMIT: '1'}),
            provider: {translateWithUsage: async function () {
                calls++;
                clock = Date.parse('2026-12-12T00:00:02Z');
                if ((calls === 1) === failureFirst) throw new Error('translation-timeout');
                return {translations: ['Rain in Seoul.'], usage: {inputTokens: 7, outputTokens: 3}};
            }}});
        var result = await worker.kick();
        assert.strictEqual(result.calls, 2);
        assert.strictEqual(result.outcome, 'daily-limit');
        [DAY, '2026-12-12'].forEach(function (day, index) {
            var failed = (index === 0) === failureFirst;
            assert.strictEqual(usage(day).calls, 1);
            assert.strictEqual(usage(day).failures, failed ? 1 : 0);
            assert.strictEqual(usage(day).inputTokens, failed ? 0 : 7);
            assert.strictEqual(usage(day).outputTokens, failed ? 0 : 3);
        });
    }
});

runner.test('QA-2612-04 default 100000 is shared by eager and demand workers', async function () {
    reset();
    var demandTranslations = require('../../lib/translation/demandTranslations');
    var store = cacheStore.create(db);
    db.collection('translation.usage').docs.push({_id: DAY, calls: 99999, failures: 0, inputTokens: 0, outputTokens: 0});
    seed(single('서울에 비가 옵니다.'));
    assert.strictEqual((await create().kick()).calls, 1);
    var queued = '내일 비가 옵니다.';
    await store.enqueueDemand([{_id: cacheStore.segmentId('en', queued), target: 'en', source: queued}], NOW);
    var clock = NOW;
    var worker = demandTranslations.createWorker({env: env(), provider: provider(), store: store,
        now: function () { return clock; }});
    var stopped = await worker.kick();
    assert.strictEqual(stopped.outcome, 'daily-limit');
    assert.strictEqual(stopped.calls, 0);
    assert.strictEqual(usage().calls, 100000);
    clock = Date.parse(DAY + 'T23:59:59Z') + 3000;
    assert.strictEqual((await worker.kick()).calls, 1);
    assert.strictEqual(usage('2026-12-12').calls, 1);
    assert.strictEqual(usage().calls, 100000);
});

runner.test('one new comment sends exactly six requests and writes six entries; the same comment again sends none', async function () {
    reset();
    seed(single('서울에 강한 비가 내리고 있습니다.'));
    var run = create();
    var summary = await run.kick();
    assert.strictEqual(stub.requests.length, 6);
    assert.deepStrictEqual(stub.requests.map(function (r) { return r.job.target; }).sort(), ['de', 'en', 'es', 'fr', 'ja', 'pt']);
    assert.strictEqual(cache().length, 6);
    cache().forEach(function (doc) {
        assert.strictEqual(doc.source, '서울에 강한 비가 내리고 있습니다.');
        assert.strictEqual(doc.model, 'gpt-6-luna');
        assert.strictEqual(doc.effort, 'none');
        assert.strictEqual(doc.instructionsRev, translations.INSTRUCTIONS_REV);
        assert.strictEqual(doc._id, cacheStore.validatedId(doc.target, doc.source));
        assert(doc.createdAt instanceof Date && doc.attempts === 0);
    });
    assert.strictEqual(summary.saved, 6);
    var body = stub.requests[0].body;
    assert.strictEqual(body.instructions, translations.INSTRUCTIONS);
    assert.strictEqual(stub.requests[0].job.segments.length, 1);
    assert(stub.requests[0].job.glossary.length >= 17, 'catalog warning terms are supplied');
    assert.strictEqual(usage().calls, 6);
    assert.strictEqual(usage().inputTokens, 6 * 101);
    seed([single('서울에 강한 비가 내리고 있습니다.', '2026-12-11T04:30:00Z')[0]]);
    await run.kick();
    assert.strictEqual(stub.requests.length, 6, 'repeated text is never translated twice');
    assert.strictEqual(cache().length, 6);
    assert.strictEqual(usage().calls, 6);
    assert.strictEqual(usage().lastRunOutcome, 'idle');
});

runner.test('outbound body follows TRANSLATION_LLM_MODEL and TRANSLATION_LLM_REASONING_EFFORT', async function () {
    reset();
    seed(single('강풍주의보가 발표되었습니다.'));
    var configured = env({TRANSLATION_LLM_MODEL: 'gpt-5-nano', TRANSLATION_LLM_REASONING_EFFORT: ''});
    await create({env: configured, provider: openai.create(configured, stub.request)}).kick();
    assert.strictEqual(stub.requests.length, 6);
    stub.requests.forEach(function (r) {
        assert.strictEqual(r.body.model, 'gpt-5-nano');
        assert(!('reasoning' in r.body));
    });
    assert.strictEqual(cache()[0].model, 'gpt-5-nano');
    assert.strictEqual(cache()[0].effort, '');
});

runner.test('429 stops the run without cache entries or attempts; the next cycle retries', async function () {
    reset();
    seed(single('서울에 강한 비가 내리고 있습니다.'));
    stub.handler = function () { return {status: 429}; };
    var run = create();
    var summary = await run.kick();
    assert.strictEqual(stub.requests.length, 1, 'quota rejection ends the run');
    assert.strictEqual(cache().length, 0);
    assert.strictEqual(summary.outcome, 'quota');
    assert.strictEqual(usage().failures, 1);
    assert.strictEqual(usage().lastRunOutcome, 'quota');
    stub.handler = null;
    await run.kick();
    assert.strictEqual(stub.requests.length, 7);
    assert.strictEqual(cache().length, 6);
    assert(cache().every(function (doc) { return doc.attempts === 0; }), 'response failures never count as line attempts');
});

runner.test('5xx, timeout, incomplete and malformed responses write nothing and retry next cycle', async function () {
    reset();
    seed(single('서울에 강한 비가 내리고 있습니다.'));
    var calls = 0;
    stub.handler = function (job) {
        calls++;
        if (job.target === 'en') return {status: 503};
        if (job.target === 'es') return {delay: 400, next: null};
        if (job.target === 'ja') return {raw: JSON.stringify({status: 'incomplete', output: []})};
        if (job.target === 'de') return {raw: 'not json'};
        if (job.target === 'pt') return ['one', 'two'];
        return {status: 500};
    };
    var summary = await create({timeoutMs: 150}).kick();
    assert.strictEqual(calls, 6, 'other targets continue after a failed response');
    assert.strictEqual(cache().length, 0);
    assert.strictEqual(summary.failed, 6);
    assert.strictEqual(summary.outcome, 'failed', 'all-failed run reports failed outcome (R1-4)');
    assert.strictEqual(usage().failures, 6);
    assert.strictEqual(usage().lastRunOutcome, 'failed');
    stub.handler = null;
    await create().kick();
    assert.strictEqual(cache().length, 6);
});

runner.test('the shared daily limit stops new requests and writes no cache entry', async function () {
    reset();
    seed(single('서울에 강한 비가 내리고 있습니다.'));
    await db.collection('translation.usage').insertOne({_id: DAY, calls: 99998, failures: 0, inputTokens: 0, outputTokens: 0});
    var summary = await create().kick();
    assert.strictEqual(stub.requests.length, 2, 'default limit 100000 includes earlier push reservations');
    assert.strictEqual(summary.outcome, 'daily-limit');
    assert.strictEqual(cache().length, 2);
    reset();
    seed(single('서울에 강한 비가 내리고 있습니다.'));
    var limited = env({TRANSLATION_LLM_DAILY_LIMIT: '0'});
    var off = create({env: limited, provider: openai.create(limited, stub.request)});
    assert.strictEqual(off.enabled, false);
    assert.strictEqual(await off.kick(), null);
    ['-1', '1.5', 'abc', '1000001'].forEach(function (value) {
        var invalid = env({TRANSLATION_LLM_DAILY_LIMIT: value});
        assert.strictEqual(create({env: invalid, provider: openai.create(invalid, stub.request)}).enabled, false, value);
    });
    assert(lines.some(function (l) { return /warn .*invalid-daily-limit/.test(l); }));
    assert.strictEqual(stub.requests.length, 0);
    assert.strictEqual(cache().length, 0);
});

runner.test('valid lines are saved, invalid lines count attempts and stop at three', async function () {
    reset();
    var docs = single('첫째 줄입니다.* 둘째 줄 15시입니다.* 셋째 줄입니다.* 넷째 줄 0.5mm입니다.* 다섯째 줄입니다.');
    seed(docs);
    stub.handler = function (job) {
        if (job.target !== 'fr') return job.segments.map(function (source) {
            if (/둘째/.test(source)) return 'Second line 15:00.';
            if (/넷째/.test(source)) return 'Fourth line ' + (/^(es|de|pt)$/.test(job.target) ? '0,5' : '0.5') + ' mm.';
            return h.fakeTranslation(job.target, source);
        });
        return job.segments.map(function (source) {
            if (/첫째/.test(source)) return 'Première ligne.';
            if (/둘째/.test(source)) return '* Deuxième ligne 호우.';
            if (/셋째/.test(source)) return 'Troisième\nligne.';
            if (/넷째/.test(source)) return '* Quatrième ligne 5,0 mm.';
            return 'x'.repeat(200);
        });
    };
    var run = create();
    var summary = await run.kick();
    assert.strictEqual(stub.requests.length, 6, 'all five lines travel in one request per target');
    assert.strictEqual(stub.requests[0].job.segments.length, 5);
    var fr = cache().filter(function (doc) { return doc.target === 'fr'; });
    assert.strictEqual(fr.length, 5);
    var byError = {};
    fr.forEach(function (doc) { byError[doc.lastError || 'saved'] = doc; });
    assert.strictEqual(byError.saved.text, 'Première ligne.');
    assert.deepStrictEqual(Object.keys(byError).sort(), ['hangul', 'line-break', 'number-mismatch', 'saved', 'too-long']);
    assert.strictEqual(summary.invalid, 4);
    await run.kick();
    await run.kick();
    var before = stub.requests.length;
    fr = cache().filter(function (doc) { return doc.target === 'fr' && !doc.text; });
    assert(fr.every(function (doc) { return doc.attempts === 3; }), 'three attempts');
    await run.kick();
    assert.strictEqual(stub.requests.length, before, 'lines at three attempts are not requested again');
    assert.strictEqual(cache().filter(function (doc) { return doc.target === 'fr' && doc.text; }).length, 1);
});

runner.test('batches stop at 40 segments, 6,000 characters and 12 calls; an oversized segment is skipped', async function () {
    reset();
    var comment = [];
    for (var i = 0; i < 90; i++) comment.push('* ' + i + '번째 안내 문장입니다');
    comment.push('* ' + '가'.repeat(6001));
    seed(single(comment.join('')));
    var summary = await create().kick();
    assert.strictEqual(stub.requests.length, 12, 'at most 12 calls per run');
    stub.requests.forEach(function (r) {
        assert(r.job.segments.length <= 40);
        assert(r.job.segments.join('').length <= 6000);
        assert(r.job.segments.every(function (s) { return s.length <= 6000; }));
    });
    assert.strictEqual(summary.outcome, 'call-limit');
    assert(lines.some(function (l) { return /oversized/.test(l); }), 'oversized segment is logged');
    assert.strictEqual(usage().calls, 12);
    // R1-5: 6,000-char batch split (three 2,500-char segments = 7,500 chars -> 2 batches per target).
    reset();
    var longLines = [
        '* ' + '가'.repeat(2498),
        '* ' + '나'.repeat(2498),
        '* ' + '다'.repeat(2498)
    ];
    seed(single(longLines.join('')));
    var charSummary = await create().kick();
    assert.strictEqual(charSummary.outcome, 'completed');
    assert.strictEqual(stub.requests.length, 12, 'three 2,500-char segments split into 2 batches x 6 targets');
    ['en', 'es', 'ja', 'de', 'pt', 'fr'].forEach(function (target) {
        var forTarget = stub.requests.filter(function (r) { return r.job.target === target; });
        assert.deepStrictEqual(forTarget.map(function (r) { return r.job.segments.length; }), [2, 1], target + ' split');
        forTarget.forEach(function (r) { assert(r.job.segments.join('').length <= 6000); });
    });
});

runner.test('one run at a time, a deadline before new calls and an expired run never writes', async function () {
    reset();
    seed(single('서울에 강한 비가 내리고 있습니다.'));
    var release;
    var gate = new Promise(function (resolve) { release = resolve; });
    stub.handler = function () { return gate.then(function () { return null; }); };
    var run = create({runMs: 200, minStartMs: 50, watchdogMs: 100, timeoutMs: 5000, now: Date.now});
    var first = run.kick();
    var second = run.kick();
    assert.strictEqual(first, second, 'an overlapping kick joins the current run');
    await wait(450);
    assert.strictEqual(stub.requests.length, 1, 'no new call after the deadline window');
    release();
    var summary = await first;
    assert.strictEqual(summary, null, 'the expired run reports nothing');
    assert.strictEqual(cache().length, 0, 'an expired run never writes translations');
    assert(lines.some(function (l) { return /run expired/.test(l); }));
    var clock = NOW;
    var late = create({runMs: 60000, now: function () { var t = clock; clock += 55000; return t; }});
    await late.kick();
    assert.strictEqual(stub.requests.length, 1, 'less than 10 s left: no new call');
});

runner.test('request path: French cached comment keeps every Korean line break and escapes model HTML', async function () {
    reset();
    seed(rich());
    stub.handler = function (job) {
        return job.segments.map(function (source) {
            if (job.target !== 'fr') return h.fakeTranslation(job.target, source);
            if (/참고/.test(source)) return '<Heavy rain> À Séoul,';
            if (/발표/.test(source)) return '<script>alert()</script> une alerte "fortes pluies" a été émise.';
            if (/15시/.test(source)) return "* Après 15:00, au moins 30 mm de pluie par heure.";
            if (/산사태/.test(source)) return 'Alerte glissement de terrain';
            if (/곧 해제/.test(source)) return 'Levée imminente';
            return h.fakeTranslation(job.target, source);
        });
    };
    var korean = await special('ko');
    var readsBefore = db.count('translation.cache', 'find');
    assert.strictEqual(readsBefore, 0, 'ko never reads the cache');
    await create().kick();
    var outbound = stub.requests.length;
    var ko = await special('ko');
    assert.strictEqual(ko.body, korean.body, 'Korean response is byte-identical');
    assert.strictEqual(db.count('translation.cache', 'find'), 1, 'only the collector read the cache');
    assert(/Accept-Language/.test(ko.headers.vary));
    var fr = await special('fr-FR');
    assert.strictEqual(fr.status, 200);
    assert(/Accept-Language/.test(fr.headers.vary));
    assert.strictEqual(fr.headers['cache-control'], 'max-age=300');
    var t1 = typeOf(fr.body, 1);
    var source = typeOf(korean.body, 1);
    assert.strictEqual(source.comment, FORMATTED);
    assert.strictEqual(t1.comment.split('\n').length, FORMATTED.split('\n').length, 'same line breaks');
    assert.strictEqual(t1.comment, '&lt;Heavy rain&gt; À Séoul, \n' +
        '&lt;script&gt;alert()&lt;/script&gt; une alerte &quot;fortes pluies&quot; a été émise.\n\n' +
        '* Après 15:00, au moins 30 mm de pluie par heure.\n\n' +
        h.fakeTranslation('fr', '- 하천 주변 산책로 이용을 자제하기 바랍니다.'));
    assert(!/<script>/.test(fr.body));
    assert.strictEqual(t1.situationList[1].weatherStr, 'Alerte glissement de terrain', 'unparsed hazard localized');
    assert.strictEqual(t1.situationList[1].title, 'Alerte glissement de terrain');
    assert.strictEqual(t1.situationList[0].title, 'Alerte : Fortes pluies');
    var t2 = typeOf(fr.body, 2);
    assert.strictEqual(t2.situationList[0].info[1].timeStr, 'Levée imminente', 'free-form time localized');
    assert.strictEqual(t2.situationList[0].info[0].timeStr, typeOf((await special('fr')).body, 2).situationList[0].info[0].timeStr);
    assert(!/[\uAC00-\uD7AF]/.test(t1.comment), 'no Hangul left in the translated comment');
    assert.strictEqual(stub.requests.length, outbound, 'the request path never calls the provider');
});

runner.test('request path: regional tags, English fallback and partial misses keep Korean lines', async function () {
    reset();
    seed(rich());
    await create().kick();
    var outbound = stub.requests.length;
    var es = typeOf((await special('es-MX,es;q=0.9')).body, 1);
    assert.strictEqual(es.comment.split('\n')[1], h.fakeTranslation('es', '호우경보가 발표되었습니다.'));
    var zh = typeOf((await special('zh-TW')).body, 1);
    assert.strictEqual(zh.comment.split('\n')[1], h.fakeTranslation('en', '호우경보가 발표되었습니다.'), 'zh-TW falls back to en');
    db.collection('translation.cache').docs = cache().filter(function (doc) {
        return !(doc.target === 'de' && /15시/.test(doc.source));
    });
    var de = typeOf((await special('de')).body, 1);
    var parts = de.comment.split('\n');
    assert.strictEqual(parts.length, FORMATTED.split('\n').length);
    assert.strictEqual(parts[3], FORMATTED.split('\n')[3], 'a missing line stays Korean');
    assert.strictEqual(parts[1], h.fakeTranslation('de', '호우경보가 발표되었습니다.'));
    assert.strictEqual(stub.requests.length, outbound);
});

runner.test('request path: an empty warning list keeps the cache time and varies by language', async function () {
    reset();
    var Controller = require('../../controllers/kma.specialweather.controller');
    var real = Controller.prototype.getCurrent;
    Controller.prototype.getCurrent = function (res, callback) { callback(null, []); };
    try {
        for (var language of ['ko', 'fr']) {
            var empty = await special(language);
            assert.strictEqual(empty.status, 200);
            assert.deepStrictEqual(JSON.parse(empty.body), []);
            assert.strictEqual(empty.headers['cache-control'], 'max-age=300');
            assert(/Accept-Language/.test(empty.headers.vary));
        }
    }
    finally { Controller.prototype.getCurrent = real; }
});

runner.test('request path: cache miss, 300 ms DB timeout, closed connection and no key return Korean normally', async function () {
    reset();
    seed(rich());
    var savedKey = process.env.OPENAI_API_KEY;
    delete process.env.OPENAI_API_KEY;
    try {
        var miss = typeOf((await special('fr')).body, 1);
        assert.strictEqual(miss.comment, FORMATTED, 'cache miss returns Korean');
        db.gate = function (name) { return name === 'translation.cache' ? new Promise(function () {}) : null; };
        var started = Date.now();
        var slow = await special('fr');
        var elapsed = Date.now() - started;
        assert.strictEqual(slow.status, 200);
        assert.strictEqual(typeOf(slow.body, 1).comment, FORMATTED);
        assert(elapsed >= 250 && elapsed < 1500, 'bounded by the 300 ms read timer: ' + elapsed);
        db.gate = null;
        mongoose.connection.readyState = 0;
        var reads = db.count('translation.cache');
        var closed = await special('fr');
        assert.strictEqual(typeOf(closed.body, 1).comment, FORMATTED);
        assert.strictEqual(db.count('translation.cache'), reads, 'no read while disconnected');
        mongoose.connection.readyState = 1;
        db.fail = function (name) { return name === 'translation.cache'; };
        assert.strictEqual(typeOf((await special('fr')).body, 1).comment, FORMATTED, 'read error returns Korean');
        assert.strictEqual(stub.requests.length, 0, 'no outbound request on the request path');
    } finally {
        if (savedKey !== undefined) process.env.OPENAI_API_KEY = savedKey;
    }
});

runner.test('stored translations are served without OPENAI_API_KEY', async function () {
    reset();
    seed(rich());
    await create().kick();
    var outbound = stub.requests.length;
    delete process.env.OPENAI_API_KEY;
    var ja = typeOf((await special('ja')).body, 1);
    assert.strictEqual(ja.comment.split('\n')[1], h.fakeTranslation('ja', '호우경보가 발표되었습니다.'));
    assert.strictEqual(stub.requests.length, outbound);
});

runner.test('collector kicks the translation run after stored, skip and failed cycles without the push feed', async function () {
    reset();
    seed(single('서울에 강한 비가 내리고 있습니다.'));
    delete process.env.PUSH_WARNING_FEED_ENABLED;
    var down = function () { arguments[arguments.length - 1](new Error('provider down')); };
    var collector = new Collector({requester: {get: down, getAll: down},
        warningTranslations: {env: env(), provider: provider(), now: function () { return NOW; }}});
    collector.narrative = {gather: function (callback) { callback(null, false); }};
    var result = await new Promise(function (resolve) { collector.gather(function (err) { resolve(err); }); });
    assert(result instanceof Error, 'the warning cycle failed');
    assert.strictEqual(stub.requests.length, 0, 'gather does not wait for translation');
    await new Promise(setImmediate);
    await collector.httpTranslations.idle();
    assert.strictEqual(stub.requests.length, 6);
    assert.strictEqual(cache().length, 6);
    assert(lines.some(function (l) { return /translation hook armed targets=en,es,ja,de,pt,fr model=gpt-6-luna/.test(l); }));
    var quiet = new Collector({requester: {get: down, getAll: down}});
    quiet.narrative = collector.narrative;
    var savedKey = process.env.OPENAI_API_KEY;
    delete process.env.OPENAI_API_KEY;
    await new Promise(function (resolve) { quiet.gather(function () { resolve(); }); });
    await new Promise(setImmediate);
    assert.strictEqual(quiet.httpTranslations, undefined, 'no key: no run is created');
    assert(lines.some(function (l) { return /translation disabled/.test(l); }));
    if (savedKey !== undefined) process.env.OPENAI_API_KEY = savedKey;
});

runner.test('the key never appears in logs, errors, responses or stored documents', async function () {
    var everything = lines.join('\n') + JSON.stringify(db.collection('translation.cache').docs) +
        JSON.stringify(db.collection('translation.usage').docs);
    assert(everything.indexOf(SECRET) === -1);
    var fr = await special('fr');
    assert(fr.body.indexOf(SECRET) === -1);
    stub.handler = function () { return {status: 401, raw: JSON.stringify({error: {message: 'Incorrect API key ' + SECRET}})}; };
    await assert.rejects(provider().translate({target: 'fr', segments: ['호우']}, 2000), function (error) {
        return error.message === 'translation-provider' && String(error.stack).indexOf(SECRET) === -1;
    });
});

// #2613 DR-10. A client may recognize one notice across responses only by fields that no language changes.
function sourceIdentity(body) {
    return JSON.parse(body).map(function (bulletin) {
        return {type: bulletin.type, announcement: bulletin.announcement,
            sections: (bulletin.situationList || []).map(function (section) {
                return {weather: section.weather, level: section.level,
                    locations: (section.info || []).map(function (row) { return row.location; })};
            })};
    });
}
runner.test('#2613 DR-10: type, announcement, hazard and level codes and locations are the same in every language', async function () {
    var fs = require('fs'), path = require('path');
    var copies = ['ios/Core/Tests/TWDomainTests/Corpus/inputs/special.json',
        'android/core-domain/src/test/resources/corpus/inputs/special.json'].map(function (file) {
        return fs.readFileSync(path.resolve(__dirname, '../../..', file), 'utf8');
    });
    assert.strictEqual(copies[0], copies[1], 'the iOS and Android corpus inputs are one input');
    // The corpus is the Korean response. A stored document has no type name and holds KST wall-clock time as UTC.
    var corpus = JSON.parse(copies[0]).map(function (bulletin) {
        var doc = Object.assign({}, bulletin, {announcement: KST(bulletin.announcement)});
        delete doc.name;
        return doc;
    });
    // rich(): an unparsed hazard (weather -1), a free-form time and a catalog time, which translation rewrites.
    var inputs = {corpus: corpus.concat([old(4)]), rich: rich()};
    for (var name of Object.keys(inputs)) {
        reset();
        seed(inputs[name]);
        await create().kick();
        var korean = await special('ko');
        var expected = sourceIdentity(korean.body);
        assert(expected.length >= 2 && expected.every(function (bulletin) {
            return Number.isInteger(bulletin.type) && !isNaN(Date.parse(bulletin.announcement));
        }), name);
        if (name === 'corpus') assert.deepStrictEqual(expected, sourceIdentity(copies[0]), 'the route serves the corpus identity');
        for (var language of ['en', 'de', 'ja', 'es', 'fr', 'pt', 'zh-TW']) {
            var translated = await special(language);
            assert.strictEqual(translated.status, 200, name + ' ' + language);
            assert.deepStrictEqual(sourceIdentity(translated.body), expected, name + ' ' + language);
            // The comparison is against a response that was in fact localized.
            var words = function (body) {
                return JSON.parse(body).map(function (bulletin) {
                    return [bulletin.name].concat((bulletin.situationList || []).map(function (section) {
                        return [section.weatherStr, section.levelStr, (section.info || []).map(function (row) {
                            return row.timeStr;
                        })];
                    }));
                });
            };
            assert.notDeepStrictEqual(words(translated.body), words(korean.body), name + ' ' + language);
        }
    }
});

async function main() {
    await stub.start();
    app = express();
    app.use(require('../../lib/i18n/translation').middleware);
    app.use('/v000903/kma', require('../../routes/v000903/route.kma.v000903'));
    listener = app.listen(0, '127.0.0.1');
    await new Promise(function (resolve) { listener.on('listening', resolve); });
    port = listener.address().port;
    var failed = await runner.run();
    await new Promise(function (resolve) { listener.close(resolve); });
    await stub.close();
    if (failed) process.exitCode = 1;
    else console.log('warning translation checks passed');
}
main().catch(function (error) { console.error(error.stack); process.exitCode = 1; });
