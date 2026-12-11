/* Node 10.15.3 compatibility check for the KMA warning path (#2609).
 * The service host runs Node 10.15.3 (docs/architecture/ec2-internals.md) and serves /v000903/kma/special
 * and current.specialInfo; node:test is not available there. This plain script loads the real model,
 * zone, requester, collector and controller modules in a VM with in-memory models and the recorded
 * responses, runs one collection cycle and both readers.
 * Run: TZ=UTC NODE_PATH=<async> node server/test/offline/kma-warning-node10-check.js
 * Keep this file to Node 10 syntax and APIs (no Object.fromEntries, Array#flat, ?. or ??).
 */
'use strict';
var fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert'), crypto = require('crypto');
var async = require('async');
var kmaWarning = require('../../lib/i18n/kmaWarning');
var root = path.resolve(__dirname, '../..');
var lines = [];
var log = {};
['info', 'warn', 'error', 'debug', 'verbose', 'silly'].forEach(function (k) { log[k] = function (m) { lines.push(k + ' ' + m); }; });
function fixture(name) { return JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/kma-warning', name + '.json'), 'utf8')); }
function items(body) { return body.response.body.items.item; }
function page(list) { return {response: {header: {resultCode: '00', resultMsg: 'NORMAL_SERVICE'}, body: {items: {item: list}, numOfRows: 1000}}}; }
function load(relative, deps) {
    var module = {exports: {}};
    var sandbox = {process: {env: {}}, module: module, exports: module.exports, console: console, log: log, Date: Date,
        Buffer: Buffer, setTimeout: setTimeout, clearTimeout: clearTimeout, setImmediate: setImmediate,
        __dirname: path.dirname(path.join(root, relative)),
        require: function (name) {
            if (/(?:^|\/)dataGoKrKeys$/.test(name)) return require('../../lib/dataGoKrKeys');
            if (/(?:^|\/)dataGoKrRejection$/.test(name)) return require('../../lib/dataGoKrRejection'); if (!(name in deps)) { throw new Error('Unstubbed ' + name); } return deps[name]; }};
    vm.runInNewContext(fs.readFileSync(path.join(root, relative), 'utf8'), sandbox, {filename: relative});
    return module.exports;
}
var plain = function (v) { return JSON.parse(JSON.stringify(v)); };
var fakeMongoose = {
    Schema: function (definition) { this.definition = definition; this.statics = {}; this.index = function () {}; },
    model: function (name, schema) { var M = function () {}; Object.keys(schema.statics).forEach(function (k) { M[k] = schema.statics[k]; }); return M; }
};
function memoryModel(statics) {
    var docs = [];
    function matches(doc, query) {
        return Object.keys(query).every(function (key) {
            var cond = query[key], value = doc[key];
            if (cond && typeof cond === 'object' && !(cond instanceof Date)) {
                if ('$in' in cond) { return cond.$in.indexOf(value) !== -1; }
                if ('$gt' in cond) { return value > cond.$gt; }
            }
            if (cond instanceof Date || value instanceof Date) { return new Date(cond).getTime() === new Date(value).getTime(); }
            return value === cond;
        });
    }
    var model = {
        docs: docs,
        find: function (query) {
            var result = docs.filter(function (d) { return matches(d, query); });
            var chain = {
                sort: function (spec) { var k = Object.keys(spec)[0]; result = result.slice().sort(function (a, b) { return (a[k] > b[k] ? 1 : -1) * spec[k]; }); return chain; },
                limit: function (n) { result = result.slice(0, n); return chain; },
                lean: function () { return chain; },
                exec: function (cb) { var out = result.map(function (d) { var c = plain(d); if (d.announcement) { c.announcement = new Date(d.announcement); } return c; }); setImmediate(function () { cb(null, out); }); }
            };
            return chain;
        },
        update: function (query, doc, options, cb) {
            var existing = docs.filter(function (d) { return matches(d, query); })[0];
            if (doc.$setOnInsert) {
                if (!existing) { docs.push(Object.assign(plain(query), plain(doc.$setOnInsert))); }
            } else if (existing) { Object.assign(existing, plain(doc)); } else { docs.push(Object.assign(plain(query), plain(doc))); }
            setImmediate(function () { cb(null, {upserted: existing ? [] : [{_id: query._id}]}); });
        }
    };
    Object.keys(statics || {}).forEach(function (k) { model[k] = statics[k]; });
    return model;
}

var Situation = load('models/modelKmaSpecialWeatherSituation.js', {mongoose: fakeMongoose});
load('models/modelKmaSpecialWeatherZone.js', {mongoose: fakeMongoose});
var zones = load('lib/kmaWarningZones.js', {fs: fs, path: path,
    './gwangjuJeonnam': require('../../lib/gwangjuJeonnam')});
var keyBox = {dongnae_forecast_keys: JSON.stringify(['NODE10%2BKEYxxxxxxxxxxxxxxxxxxxx'])};
var Requester = load('lib/kmaWarningRequester.js', {request: function () {}, '../config/config': {keyString: keyBox}, './dataGoKrRejection': require('../../lib/dataGoKrRejection')});

// Parsers and codes.
assert.deepEqual(plain(Situation.parseSpecialText('o 폭풍해일주의보 : 부산\r\no 폭염중대경보 : 대구')).map(function (s) { return [s.weather, s.level]; }), [[7, 1], [12, 4]]);
assert.equal(Situation.parsePreliminaryText('o 없음')[0].weatherStr, '없음');

// Replay: recorded rows end with no active zone, as t6 "o 없 음".
var rows = items(fixture('pwn-cd-daily-excerpt')).concat(items(fixture('pwn-cd-0921-0927')));
var state = {};
zones.applyEvents(state, zones.prepareEvents(rows));
assert.equal(Object.keys(state).filter(function (k) { return state[k].active && state[k].warnVar > 0; }).length, 0);
assert.ok(zones.zonesForTown({first: '제주특별자치도', second: '서귀포시', third: '성산읍'}).indexOf('L1091430') !== -1);
assert.equal(zones.zonesForTown({first: '제주특별자치도', second: '서귀포시', third: '성산읍'}).indexOf('L1091420'), -1);
assert.deepEqual(zones.zonesForTown({first: '서울특별시', second: '노원구', third: '상계1동'}).map(zones.zoneName).sort(),
    ['서울동북권', '서울특별시', '전국']);
assert.deepEqual(zones.zonesForTown({first: '서울특별시', second: '강남구', third: '역삼동'}).map(zones.zoneName).sort(),
    ['서울동남권', '서울특별시', '전국']);
assert.deepEqual(zones.zonesForTown({first: '강원특별자치도', second: '강릉시', third: '왕산면'}).map(zones.zoneName).sort(),
    ['강릉시', '강릉시산지', '강원도', '전국']);

// Controller order on Node 10's unstable sort (independent verification F3): 경보 first, then zone name.
(function () {
    var ControllerForSort = load('controllers/kma.specialweather.controller.js', {async: async, '../models/modelKmaSpecialWeatherSituation': {},
        '../models/modelKmaSpecialWeatherZone': {}, '../lib/kmaWarningZones': zones,
        '../lib/i18n/kmaWarning': kmaWarning});
    var list = [];
    for (var i = 0; i < 40; i++) { list.push({weather: 3, level: i % 5 === 0 ? 2 : 1, locationName: 'Z' + (100 - i)}); }
    var sorted = new ControllerForSort()._sort(list);
    for (var j = 1; j < sorted.length; j++) {
        var a = sorted[j - 1], b = sorted[j];
        assert.ok(a.level > b.level || (a.level === b.level && a.locationName <= b.locationName), 'order at ' + j);
    }
})();
assert.deepEqual(zones.zonesForTown({first: '경상북도', second: '군위군', third: ''}).map(zones.zoneName).sort(), ['군위군', '대구광역시', '전국']);

// One collection cycle at 2026-09-26 11:30 KST and both readers.
var wrnMsgDay = items(fixture('wrn-msg-0926'));
var at1130 = wrnMsgDay.filter(function (i) { return i.tmSeq === 128; })[0];
var narrativeTime = Math.floor(Date.now()/60000)*60000;
var bodies = {
    getWthrSituation: page([{stnId: 108, tmFc: new Date(narrativeTime+9*3600*1000).toISOString().slice(0,16).replace(/\D/g,''), wfSv1: '전국 예보\n<script>unsafe()</script>'}]),
    getPwnStatus: page([{other: at1130.other, t6: at1130.t6, t7: at1130.t7, tmFc: at1130.tmFc, tmSeq: at1130.tmSeq}]),
    getWthrWrnMsg: page(wrnMsgDay),
    getPwnCd: page(items(fixture('pwn-cd-0921-0927')).filter(function (r) { return r.tmFc < 202609261140; })),
    getWthrPwn: fixture('wthr-pwn'), getWthrInfo: fixture('wthr-info'), getWthrBrkNews: fixture('brk-news')
};
var request = function (url, opts, cb) {
    var op = url.split('?')[0].split('/').pop();
    var body = plain(bodies[op]);
    if (op === 'getWthrSituation') { body.response.body.items.item[0].stnId = Number(/stnId=(\d+)/.exec(url)[1]); }
    setImmediate(function () { cb(null, {statusCode: 200}, body); });
};
var situationStatics = {parseSpecialText: Situation.parseSpecialText, parsePreliminaryText: Situation.parsePreliminaryText, TYPE_WEATHER_FLASH: 4};
var situations = memoryModel(situationStatics), zoneStore = memoryModel();
var narrativeStore = memoryModel();
load('models/modelKmaForecastNarrative.js', {mongoose: fakeMongoose});
var regions = require('../../lib/kmaForecastRegions');
var Narrative = load('lib/kmaForecastNarrative.js', {'./kmaWarningRequester': Requester, './kmaForecastRegions': regions,
    '../models/modelKmaForecastNarrative': narrativeStore});
var narrativeCollector = new Narrative({requester: new Requester({request: request, strict: true}), model: narrativeStore});
var Response = load('lib/kmaForecastNarrativeResponse.js', {'./kmaForecastNarrative': Narrative});
var Collector = load('lib/kmaWarningCollector.js', {async: async, './kmaWarningRequester': Requester, './kmaWarningZones': zones,
    '../models/modelKmaSpecialWeatherSituation': situations, '../models/modelKmaSpecialWeatherZone': zoneStore});
var Controller = load('controllers/kma.specialweather.controller.js', {async: async, '../models/modelKmaSpecialWeatherSituation': situations,
    '../models/modelKmaSpecialWeatherZone': zoneStore, '../lib/kmaWarningZones': zones, '../lib/kmaForecastNarrative': Narrative,
    '../lib/i18n/kmaWarning': kmaWarning});
var collector = new Collector({requester: new Requester({request: request})});
collector.narrative = {gather: function (cb) { cb(null, false); }};
narrativeCollector.gather(function (err) {
    assert.ifError(err);
    assert.equal(narrativeStore.docs.length, 10);
    var weather = {regionName: '서울특별시', current: {t1h: 12}};
    Response.attach(weather, 109, {setHeader: function () {}}, function () {
        assert.equal(weather.forecastNarrative.stationId, 109);
        assert.equal(weather.forecastNarrative.text, '전국 예보\n<script>unsafe()</script>');
        assert.equal(weather.forecastNarrative.textFormat, 'plain');
        assert.equal(new Date(weather.forecastNarrative.announcement).getTime(), narrativeTime);
        checkWarnings();
    }, narrativeCollector);
});
function checkWarnings() {
collector.gather(function (err) {
    assert.equal(err, undefined, String(err && err.message));
    assert.deepEqual(situations.docs.map(function (d) { return d.type; }).sort(), [1, 2, 3, 4]);
    var controller = new Controller();
    controller.getCurrent({__: function (s) { return s; }}, function (err, list) {
        assert.ifError(err);
        assert.equal(list.filter(function (entry) { return entry.type === 5; }).length, 0);
        var t1 = list.filter(function (s) { return s.type === 1; })[0];
        assert.equal(new Date(t1.announcement).toISOString(), '2026-09-26T02:30:00.000Z');
        assert.equal(t1.bulletin.title, at1130.t1);
        controller.getSpecialInfo({first: '제주특별자치도', second: '서귀포시', third: '성산읍'}, '', function (err, info) {
            assert.ifError(err);
            assert.deepEqual(info.map(function (s) { return s.weatherStr + s.levelStr + '@' + s.locationName; }).slice(0, 2),
                ['호우경보@제주도산지', '호우주의보@서귀포시동부']);
            controller.getSpecialInfo({first: '제주특별자치도', second: '서귀포시', third: '안덕면'}, '', function (err, southInfo) {
                assert.ifError(err);
                assert.deepEqual(southInfo.map(function (s) { return s.weatherStr + s.levelStr + '@' + s.locationName; }).slice(0, 2),
                    ['호우경보@제주도산지', '호우주의보@서귀포시남부']);
                collector.gather(function (err) {
                    assert.equal(err, 'skip');
                    checkTranslationModules();
                });
            });
        });
    });
});

}

// #2612 warning-translation runtime modules on Node 10.15.3.
function checkTranslationModules() {
    var openai = load('lib/openaiTranslator.js', {https: {request: function () {}}});
    assert.deepEqual(openai.settings({}), {model: 'gpt-6-luna', effort: 'none', error: null});
    assert.strictEqual(openai.create({}), null);
    var client = openai.create({OPENAI_SECRET_KEY: 'node10-check-key'});
    assert.strictEqual(typeof client.translate, 'function');
    assert.strictEqual(typeof client.translateWithUsage, 'function');

    var cacheStore = load('lib/translation/warningCacheStore.js', {crypto: crypto});
    assert.strictEqual(cacheStore.segmentId('fr', ' \u1112\u1169\u110b\u116e '), cacheStore.segmentId('fr', '호우'));

    var warningTranslations = load('lib/translation/warningTranslations.js', {
        './warningCacheStore': cacheStore,
        '../i18n/kmaWarning': kmaWarning,
        '../openaiTranslator': openai,
        mongoose: {connection: {readyState: 0}}
    });
    assert.strictEqual(warningTranslations.validate('15시 이후 30mm', 'From 15:00, 30 mm'), null);
    assert.strictEqual(warningTranslations.validate('호우', 'Heavy 호우'), 'hangul');
    assert.strictEqual(warningTranslations.escapeHtml('<script>1</script>'), '&lt;script&gt;1&lt;/script&gt;');
    var doc = {comment: '<참고> 서울에\n호우경보가 발표되었습니다.', situationList: []};
    assert.strictEqual(warningTranslations.segmentsOf(doc).length, 2);
    var readDone = false;
    warningTranslations.reader()([doc], 'fr', function (translated) {
        readDone = true;
        assert.strictEqual(translated.size, 0);
    });
    assert.strictEqual(readDone, true);

    var specialHandler = null;
    var fakeRouter = {
        use: function () {},
        get: function (routePath, handler) {
            if (routePath === '/special') specialHandler = handler;
        }
    };
    load('routes/v000903/route.kma.v000903.js', {
        express: {Router: function () { return fakeRouter; }},
        '../../controllers/controllerTown24h': function () {
            this.getSummary = this.getShort = this.getShortest = this.getCurrent = this.getMid =
                this.getMidRss = this.getShortRss = this.getPast = this.getKmaStnMinuteWeather =
                this.getKmaStnHourlyWeather = this.getKmaStnDailyWeather = this.getKmaLifeIndex =
                this.getHealthDay = this.getRiseSet = this.getSpecialInfo = this.mergeCurrentByStnHourly =
                this.mergeByShortest = this.mergeShortWithCurrentList = this.mergeShortWithMid =
                this.mergeMidWithShort = this.adjustShort = this.convert0Hto24H = this.convertUnits =
                this.insertIndex = this.insertStrForData = this.insertSkyIconLowCase = this.setYesterday =
                this.getSummaryAfterUnitConverter = this.makeResult = this.sendResult =
                this.checkQueryValidation = this.checkParamValidation = this.checkTownValidation =
                function (req, res, next) { next(); };
        },
        '../../controllers/kma.specialweather.controller': function () {
            this.getCurrent = function (res, cb) { cb(null, []); };
        }
    });
    assert.strictEqual(typeof specialHandler, 'function', '/special handler registered');
    var headers = {};
    var varied = [];
    var sentJson = null;
    specialHandler({}, {
        setHeader: function (k, v) { headers[k] = v; },
        vary: function (v) { varied.push(v); },
        json: function (body) { sentJson = body; },
        status: function () { return {send: function () {}}; }
    });
    assert.strictEqual(headers['Cache-Control'], 'max-age=300');
    assert.ok(varied.indexOf('Accept-Language') !== -1, 'Vary includes Accept-Language');
    assert.deepEqual(sentJson, []);
    console.log('kma warning Node ' + process.version + ' check passed');
}
