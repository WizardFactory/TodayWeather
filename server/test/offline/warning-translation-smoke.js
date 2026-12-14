'use strict';
// Integrated local functional smoke for #2612 persisted warning translation:
// real Express + translation.middleware + route.kma.v000903.js (/special) + KmaWarningCollector
// -> loopback OpenAI Responses stub. Runs in-memory by default (no Mongo needed), or against a
// disposable local Mongo when TW_MONGO_URL / MONGOLAB_MONGODB_URL is set.
// Node 10.15.3 compatible: no optional chaining, nullish coalescing or replaceAll.
var assert = require('assert');
var express = require('express');
var fs = require('fs');
var path = require('path');
var pushHarness = require('./push-harness');
var h = require('./warning-translation-harness');

var SECRET = 'sk-smoke-2612-SECRET-value';
var DAY = '2026-12-11';
var NOW = Date.parse(DAY + 'T05:00:00Z');
var LOCALES_DIR = path.resolve(__dirname, '../../locales');
var EXPECTED_LOCALES = ['de.json', 'en.json', 'es.json', 'fr.json', 'ja.json', 'ko.json', 'pt.json'];

function snapshotLocales() {
    var names = fs.readdirSync(LOCALES_DIR).sort();
    assert.deepStrictEqual(names, EXPECTED_LOCALES, 'server/locales must hold exactly the 7 catalogs');
    var before = names.map(function (name) { return fs.readFileSync(path.join(LOCALES_DIR, name), 'utf8'); });
    return function verifyUnchanged() {
        assert.deepStrictEqual(fs.readdirSync(LOCALES_DIR).sort(), EXPECTED_LOCALES);
        var after = names.map(function (name) { return fs.readFileSync(path.join(LOCALES_DIR, name), 'utf8'); });
        assert.deepStrictEqual(after, before, 'server/locales must not be modified at runtime');
    };
}

function kstTmFc(date) {
    var kst = new Date(date.getTime() + 9 * 3600 * 1000);
    return kst.toISOString().replace(/[-:T]/g, '').slice(0, 12);
}

function typeOf(body, type) {
    return JSON.parse(body).filter(function (item) { return item.type === type; })[0];
}

function gatherOnce(collector) {
    return new Promise(function (resolve, reject) {
        collector.gather(function (err) {
            if (err && err !== 'skip') return reject(err);
            resolve(err || 'stored');
        });
    });
}

async function main() {
    var verifyLocalesUnchanged = snapshotLocales();
    var lines = [];
    global.log = h.logger(lines);

    var mongoUrl = process.env.TW_MONGO_URL || process.env.MONGOLAB_MONGODB_URL || '';
    var realMongo = Boolean(mongoUrl);
    var memoryDb = null;
    var mongoose;
    var db;

    if (realMongo) {
        assert(/^mongodb:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/[A-Za-z0-9_-]+(\?.*)?$/.test(mongoUrl),
            'Refusing non-loopback Mongo URL for smoke: ' + mongoUrl);
        // Only stub controllerTown24h so route.kma.v000903 loads without town dependencies.
        pushHarness.stubModules({
            'controllers/controllerTown24h.js': function ControllerTown24h() {
                return new Proxy({}, {get: function () { return function (req, res, next) { next(); }; }});
            }
        });
        mongoose = require('mongoose');
        await mongoose.connect(mongoUrl, {connectTimeoutMS: 3000, socketTimeoutMS: 10000});
        db = mongoose.connection.db;
    } else {
        var boundary = h.install();
        memoryDb = boundary.db;
        mongoose = boundary.mongoose;
        db = boundary.db;
    }

    var openai = require('../../lib/openaiTranslator');
    var translation = require('../../lib/i18n/translation');
    var locale = require('../../lib/i18n/locale');
    var KmaSpecialWeatherController = require('../../controllers/kma.specialweather.controller');
    var Situation = require('../../models/modelKmaSpecialWeatherSituation');
    var Zone = require('../../models/modelKmaSpecialWeatherZone');
    var Collector = require('../../lib/kmaWarningCollector');
    var kmaRouter = require('../../routes/v000903/route.kma.v000903');

    if (realMongo) {
        await db.collection('translation.cache').deleteMany({});
        await db.collection('translation.usage').deleteMany({});
        await db.collection(Situation.collection.name).deleteMany({});
        await db.collection(Zone.collection.name).deleteMany({});
    }

    var rainRates = {
        de: '* Nach 15:00 mindestens 30 mm pro Stunde.',
        en: '* From 15:00, at least 30 mm per hour.',
        es: '* Desde las 15:00, al menos 30 mm por hora.',
        fr: '* Après 15:00, au moins 30 mm de pluie par heure.',
        ja: '* 15時以降、30 mm/h以上。',
        pt: '* Após as 15:00, pelo menos 30 mm por hora.'
    };
    var stub = h.openaiStub(function (job) {
        return job.segments.map(function (source) {
            if (/15시/.test(source)) return rainRates[job.target];
            if (job.target === 'fr') {
                if (/참고/.test(source)) return '<Avis> À Séoul,';
                if (/발표/.test(source)) return '<script>alert()</script> une alerte fortes pluies a été émise.';
                if (/산사태/.test(source)) return 'Alerte glissement de terrain';
                if (/곧 해제/.test(source)) return 'Levée imminente';
            }
            return h.fakeTranslation(job.target, source);
        });
    });

    var savedFeed = process.env.PUSH_WARNING_FEED_ENABLED;
    delete process.env.PUSH_WARNING_FEED_ENABLED;

    var listener = null;
    try {
        await stub.start();

        var app = express();
        app.use(translation.middleware);
        app.use('/v000903/kma', kmaRouter);
        listener = app.listen(0, '127.0.0.1');
        await new Promise(function (resolve, reject) {
            listener.on('listening', resolve);
            listener.on('error', reject);
        });
        var port = listener.address().port;

        // Build synthetic KMA payloads collected through the real KmaWarningCollector.
        var tmFc = kstTmFc(new Date());
        var tmDay = tmFc.slice(0, 8);
        var commentRaw = '<참고> 서울에 호우경보가 발표되었습니다.* 15시 이후 시간당 30mm 이상의 강한 비가 내리겠습니다.' +
            '- 하천 주변 산책로 이용을 자제하기 바랍니다.';
        var t6 = 'o 호우경보 : 서울\r\no 산사태특보 : 강원';
        var pwn = '(1) 호우 예비특보\r\no 12월 11일 오후 : 제주도(제주도산지)\r\no 곧 해제 : 인천';

        var requester = {
            get: function (operation, query, callback) {
                if (operation === 'getPwnStatus') {
                    return setImmediate(function () {
                        callback(null, {items: [{tmFc: tmFc, tmSeq: 10, t6: t6, other: commentRaw}]});
                    });
                }
                setImmediate(function () { callback(null, {noData: true, items: []}); });
            },
            getAll: function (operation, query, pageOrCallback, maybeCallback) {
                var cb = maybeCallback || pageOrCallback;
                setImmediate(function () {
                    if (operation === 'getWthrWrnMsg') {
                        return cb(null, [{tmFc: tmFc, tmSeq: 10, t1: '호우경보', t2: '서울', t3: '즉시', t4: '미정'}]);
                    }
                    if (operation === 'getPwnCd') {
                        if (query.fromTmFc === tmDay) {
                            return cb(null, [{areaCode: 'L1010100', areaName: '서울동남권', warnVar: 2,
                                warnStress: 1, command: '1', tmFc: tmFc, tmSeq: 10}]);
                        }
                        return cb(null, []);
                    }
                    if (operation === 'getWthrPwn') {
                        return cb(null, [{tmFc: tmFc, pwn: pwn, rem: ''}]);
                    }
                    if (operation === 'getWthrInfo') {
                        return cb(null, [{tmFc: tmFc, t1: ''}]);
                    }
                    if (operation === 'getWthrBrkNews') {
                        return cb(null, [{tmFc: tmFc, ann: ''}]);
                    }
                    cb(null, []);
                });
            }
        };

        var env = {OPENAI_API_KEY: SECRET};
        var collector = new Collector({
            requester: requester,
            warningTranslations: {
                env: env,
                provider: openai.create(env, stub.request),
                now: function () { return NOW; }
            }
        });
        collector.narrative = {gather: function (done) { done(null, false); }};

        // 1. First gather() stores warnings and kicks detached translation -> 6 OpenAI requests.
        var firstGather = await gatherOnce(collector);
        assert.strictEqual(firstGather, 'stored', 'first gather should store warnings');
        await new Promise(setImmediate);
        assert(collector.httpTranslations, 'collector must initialize httpTranslations hook');
        var firstSummary = await collector.httpTranslations.idle();
        assert(firstSummary && firstSummary.outcome === 'completed', 'translation run completed');
        assert.strictEqual(stub.requests.length, 6, 'exactly 6 OpenAI requests for en,es,ja,de,pt,fr');
        assert.deepStrictEqual(
            stub.requests.map(function (r) { return r.job.target; }).sort(),
            ['de', 'en', 'es', 'fr', 'ja', 'pt']
        );

        var cacheDocs = await db.collection('translation.cache').find({}).toArray();
        // 4 comment lines + 1 unparsed weatherStr ('산사태특보') + 1 free-form timeStr ('곧 해제') = 6 segments x 6 targets = 36 rows.
        assert.strictEqual(cacheDocs.length, 36, 'expected 36 cached segment rows (6 segments x 6 targets), got ' + cacheDocs.length);
        var usageDoc = await db.collection('translation.usage').findOne({_id: DAY});
        assert(usageDoc, 'translation.usage document exists for ' + DAY);
        assert.strictEqual(usageDoc.calls, 6, 'translation.usage.calls === 6');

        // 2. Second gather() with same warning -> 0 new OpenAI requests.
        var secondGather = await gatherOnce(collector);
        assert.strictEqual(secondGather, 'skip', 'second gather should skip unchanged warnings');
        await new Promise(setImmediate);
        var secondSummary = await collector.httpTranslations.idle();
        assert(secondSummary && secondSummary.outcome === 'idle', 'second translation run is idle');
        assert.strictEqual(stub.requests.length, 6, '0 new OpenAI requests on duplicate warning');

        // 3. Real HTTP GET /v000903/kma/special with Accept-Language: ko -> byte-identical Korean, Vary header, 0 cache reads.
        var koReadsBefore = memoryDb ? memoryDb.count('translation.cache', 'find') : null;
        var koRes = await h.get(port, '/v000903/kma/special', 'ko');
        assert.strictEqual(koRes.status, 200);
        assert(/Accept-Language/.test(koRes.headers.vary || ''), 'Vary header includes Accept-Language on ko');
        if (memoryDb) {
            assert.strictEqual(memoryDb.count('translation.cache', 'find'), koReadsBefore, 'ko request performs 0 cache reads');
        }
        var baselineKo = await new Promise(function (resolve, reject) {
            new KmaSpecialWeatherController({translationReader: null}).getCurrent(
                translation.translator(locale.resolve('ko')),
                function (err, list) { err ? reject(err) : resolve(JSON.stringify(list)); }
            );
        });
        assert.strictEqual(koRes.body, baselineKo, 'ko HTTP response is byte-identical to uncached Korean output');
        var koType1 = typeOf(koRes.body, 1);

        // 4. Real HTTP GET /v000903/kma/special with Accept-Language: fr -> cached French comment, exact newlines, HTML-escaped <script>, localized situationList.
        var frRes = await h.get(port, '/v000903/kma/special', 'fr');
        assert.strictEqual(frRes.status, 200);
        assert(/Accept-Language/.test(frRes.headers.vary || ''), 'Vary header includes Accept-Language on fr');
        var frType1 = typeOf(frRes.body, 1);
        var frType2 = typeOf(frRes.body, 2);
        assert.strictEqual(frType1.comment.split('\n').length, koType1.comment.split('\n').length,
            'French comment preserves exact Korean newline count');
        assert(frType1.comment.indexOf('&lt;script&gt;alert()&lt;/script&gt;') !== -1,
            'French comment HTML-escapes <script>');
        assert(frRes.body.indexOf('<script>') === -1, 'no raw <script> tag in HTTP response');
        assert.strictEqual(frType1.situationList[0].title, 'Alerte : Fortes pluies');
        assert.strictEqual(frType1.situationList[1].weatherStr, 'Alerte glissement de terrain',
            'unparsed weatherStr localized from cache');
        assert.strictEqual(frType1.situationList[1].title, 'Alerte glissement de terrain');
        assert.strictEqual(frType2.situationList[0].info[1].timeStr, 'Levée imminente',
            'non-regex timeStr localized from cache');
        assert(!/[\uAC00-\uD7AF]/.test(frType1.comment), 'no Hangul left in French comment');

        // 5. Real HTTP GET /v000903/kma/special with es-MX and zh-TW (fallback to en).
        var esRes = await h.get(port, '/v000903/kma/special', 'es-MX');
        assert.strictEqual(esRes.status, 200);
        assert(/Accept-Language/.test(esRes.headers.vary || ''));
        var esType1 = typeOf(esRes.body, 1);
        assert.strictEqual(esType1.comment.split('\n')[1], h.fakeTranslation('es', '호우경보가 발표되었습니다.'));

        var zhRes = await h.get(port, '/v000903/kma/special', 'zh-TW');
        assert.strictEqual(zhRes.status, 200);
        assert(/Accept-Language/.test(zhRes.headers.vary || ''));
        var zhType1 = typeOf(zhRes.body, 1);
        assert.strictEqual(zhType1.comment.split('\n')[1], h.fakeTranslation('en', '호우경보가 발표되었습니다.'),
            'zh-TW falls back to cached en');

        assert.strictEqual(stub.requests.length, 6, 'HTTP requests never trigger outbound OpenAI calls');
        assert(lines.join('\n').indexOf(SECRET) === -1, 'API secret never appears in logs');
        verifyLocalesUnchanged();

        console.log('PASS warning-translation-smoke (' + (realMongo ? 'real-mongo' : 'in-memory') + ')');
    } finally {
        if (savedFeed !== undefined) process.env.PUSH_WARNING_FEED_ENABLED = savedFeed;
        if (listener && listener.listening) {
            await new Promise(function (resolve) { listener.close(resolve); });
        }
        if (stub.server && stub.server.listening) {
            await stub.close();
        }
        if (realMongo) {
            await mongoose.disconnect();
        }
    }
}

main().catch(function (error) {
    console.error(error && error.stack ? error.stack : error);
    process.exitCode = 1;
});
