'use strict';

var assert = require('assert');
var h = require('./push-harness');
var tests = h.runner();
global.log = h.logger();
var weatherRequest;
h.stubModules(h.controllerStubs({request: function (options, cb) {
    assert(weatherRequest, 'Unexpected weather request');
    return weatherRequest(options, cb);
}, i18n: {configure: function () {}, __: function (options) { return options.phrase; }}}));
global.manager = {leadingZeros: function (value, count) { return String(value).padStart(count, '0'); }};

var key = '0123456789abcdef0123456789abcdef';
var version = 'fedcba9876543210fedcba9876543210';
var fixed = {cityIndex: 2, navVersion: '1', placeKey: key};

tests.test('existing legacy FCM sender carries the keyed registration to the device', async function () {
    var messages = [];
    var providers = require('../../lib/pushProviders');
    providers.firebase = function () { return {messaging: function () { return {
        send: function (message) { messages.push(message); return Promise.resolve('fixture'); }
    }; }}; };
    var Controller = require('../../controllers/controllerPush');
    await new Promise(function (resolve, reject) {
        new Controller().sendFcmNotification(Object.assign({fcmToken: 'fixture-token'}, fixed),
            {title: 'Daegu', text: 'Fixture rain'}, function (error) { if (error) reject(error); else resolve(); });
    });
    assert.deepStrictEqual(messages[0].data,
        {cityIndex: '2', navVersion: '1', placeKey: key, navKind: 'weather'});
});

tests.test('keyed data follows the send decision and drops an oversized group', function () {
    var nav = require('../../lib/pushNavigation');
    var parsed = {air: {name: 'pm25', grade: 4}, weather: {pty: 1}};
    assert.deepStrictEqual(nav.data(fixed, nav.alert('weather', parsed), {title: 'Daegu', body: 'Rain'}, 'fixture-1'), {
        cityIndex: '2', eventId: 'fixture-1', navVersion: '1', placeKey: key, navKind: 'weather'
    });
    ['air', 'all'].forEach(function (cause) {
        assert.strictEqual(nav.data(fixed, nav.alert(cause, parsed), {title: 'Daegu', body: 'Rain'}).navMetric, 'pm25');
    });
    assert.deepStrictEqual(nav.data(fixed, nav.alert('air', parsed), {title: '', body: '가'.repeat(1300)}), {
        cityIndex: '2'
    });
    assert.deepStrictEqual(nav.data({cityIndex: 0, navVersion: '1', placeKey: key}, {}, {}), {cityIndex: '0'});
    assert.strictEqual(nav.data({cityIndex: 0, navVersion: '1', placeKey: key,
        currentLocationVersion: version}, {}, {}).currentLocationVersion, version);
});

tests.test('registration keeps a complete identity and clears fields as a group', function () {
    var nav = require('../../lib/pushNavigation');
    assert.deepStrictEqual(nav.registration(fixed), {navVersion: '1', placeKey: key});
    var row = Object.assign({unrelated: true}, fixed, {currentLocationVersion: version});
    nav.cleanRegistration(row);
    assert.deepStrictEqual(row, {cityIndex: 2, unrelated: true});
});

tests.test('grouped notice uses the matched zone snapshot and validated KST end time', function () {
    var event = {zones: ['A', 'B'], areaCode: 'A', tmFc: 202611072357, tmSeq: 4,
        warnVar: 2, warnStress: 0, command: '1', zoneEvents: {B: {areaCode: 'B', tmFc: 202611072357,
            tmSeq: 4, warnVar: 2, warnStress: 0, command: '1', endTime: 202611080030}}};
    // The engine picks the zone and its tap target; the runtime only supplies the text of that zone.
    var Engine = require('../../lib/pushCoordinator/engine').Engine;
    var asked = [];
    var engine = new Engine({registry: new (require('events').EventEmitter)(),
        now: function () { return Date.parse('2026-11-07T15:00:00Z'); },
        runtime: {warning: function (selected) { asked.push(selected.areaCode); return {title: 'Daegu', text: 'Rain'}; }}});
    require('../../lib/kmaWarningZones').applyEvents(engine.activeZones, [event.zoneEvents.B]);
    var notification = engine.readyWarning(event, Object.assign({zoneIds: ['B'], lang: 'en'}, fixed)).notification;
    assert.deepStrictEqual(asked, ['B']);
    var data = require('../../lib/pushNavigation').data(fixed, notification.navigation, {title: 'Daegu', body: 'Rain'});
    assert.strictEqual(data.areaCode, 'B');
    assert.strictEqual(data.tmFc, '202611072357');
    assert.strictEqual(data.endTime, '202611080030');
    event.zoneEvents.B = Object.assign({}, event.zoneEvents.B, {tmFc: 202602300100});
    assert.strictEqual(require('../../lib/pushNavigation').data(fixed, engine.zoneContext(event, 'B').navigation, {title: 'Daegu', body: 'Rain'}).navKind, undefined);
    // A zone without its own event keeps the group's issue but does not claim the first zone's end.
    event = Object.assign({}, event, {zoneEvents: {}, endTime: 202611080100});
    assert.strictEqual(engine.zoneContext(event, 'A').navigation.endTime, '202611080100');
    var other = engine.zoneContext(event, 'B').navigation;
    assert.deepStrictEqual([other.areaCode, other.tmFc, other.endTime], ['B', '202611072357', undefined]);
});

function call(object, method) {
    var args = Array.prototype.slice.call(arguments, 2);
    return new Promise(function (resolve, reject) {
        object[method].apply(object, args.concat(function (error, value) {
            if (error) reject(error);
            else resolve(value);
        }));
    });
}

function route(router, method, body) {
    return new Promise(function (resolve) {
        var response = {code: 200, status: function (code) { this.code = code; return this; },
            send: function (value) { resolve({code: this.code, value: value}); }};
        router.stack.find(function (layer) { return layer.route && layer.route.methods[method]; })
            .route.stack[0].handle({body: body, headers: {'accept-language': 'ko'}}, response);
    });
}

function enrollment(override) {
    return Object.assign({fcmToken: 'synthetic-token', type: 'ios', uuid: 'fake-install', package: 'todayWeather',
        cityIndex: 2, id: 1, category: 'alarm', pushTime: 3600, timezoneOffset: 540,
        location: {lat: 35.871, long: 128.601}, name: 'synthetic-place', source: 'KMA', enable: true}, override);
}

tests.test('single and list SQLite enrollments round-trip, rotate, replace and redact failures', async function () {
    var fs = require('fs'), path = require('path'), os = require('os');
    var dir = fs.mkdtempSync(path.join(process.env.PUSH_NAV_TEST_TMP || os.tmpdir(), 'push-nav-'));
    var file = path.join(dir, 'push.sqlite');
    var env = {store: process.env.PUSH_STORE, path: process.env.PUSH_DB_PATH};
    process.env.PUSH_STORE = 'sqlite';
    process.env.PUSH_DB_PATH = file;
    var logger = global.log, lines = [];
    global.log = h.logger(lines);
    try {
        var single = require('../../routes/v000705/routePushNotification');
        var batch = require('../../routes/v000902/route.push.update.list');
        var alarm = enrollment({navVersion: '1', placeKey: key});
        var alert = enrollment({category: 'alert', startTime: 0, endTime: 86399, navVersion: '1', placeKey: key});
        assert.strictEqual((await route(single, 'post', alarm)).code, 200);
        assert.strictEqual((await route(batch, 'post', [alert, enrollment({cityIndex: 3})])).code, 200);
        var sqlite = require('../../lib/pushStore/sqlite');
        var restored = sqlite.create(file);
        assert.strictEqual((await call(restored, 'getAlarmsByTime', 3600))[0].placeKey, key);
        assert.strictEqual((await call(restored, 'getAlertsByTime', 3600))[0].placeKey, key);
        assert.strictEqual((await route(single, 'put', {oldToken: alarm.fcmToken, newToken: 'rotated-sentinel'})).code, 200);
        var rotated = (await call(restored, 'getAlertsByTime', 3600))[0];
        assert.strictEqual(rotated.placeKey, key);
        assert.strictEqual(rotated.fcmToken, 'rotated-sentinel');
        var replacement = enrollment({fcmToken: 'rotated-sentinel'});
        assert.strictEqual((await route(single, 'post', replacement)).code, 200);
        assert.strictEqual((await route(batch, 'post', [Object.assign({}, alert, replacement, {
            category: 'alert', navVersion: '2', placeKey: 'malformed-sentinel'.repeat(50)
        })])).code, 200);
        assert.strictEqual((await call(restored, 'getAlertsByTime', 3600))[0].placeKey, undefined);
        var rows = await call(restored, 'getAlarmsByTime', 3600);
        assert.strictEqual(rows.length, 2);
        assert(rows.every(function (row) { return row.placeKey === undefined; }));

        var active = require('../../lib/pushStore').get();
        var original = active.upsertAlarm;
        active.upsertAlarm = function (_info, callback) { callback(new Error('synthetic-error-body ' + key)); };
        try {
            var failed = await route(single, 'post', alarm);
            assert.strictEqual(failed.code, 500);
            assert.strictEqual(failed.value, 'Push registration failed');
            var partial = await route(batch, 'post', [alarm]);
            assert.strictEqual(partial.code, 200);
            assert(!JSON.stringify(partial.value).includes(key));
        } finally { active.upsertAlarm = original; }
        assert.strictEqual((await route(single, 'delete', {fcmToken: 'rotated-sentinel', cityIndex: 2})).code, 200);
        var logs = lines.join('\n');
        [key, alarm.fcmToken, alarm.name, '35.871', 'rotated-sentinel', 'malformed-sentinel', 'synthetic-error-body'].forEach(function (secret) {
            assert(!logs.includes(secret), 'registration value leaked to worker log');
        });
    } finally {
        global.log = logger;
        if (env.store === undefined) delete process.env.PUSH_STORE; else process.env.PUSH_STORE = env.store;
        if (env.path === undefined) delete process.env.PUSH_DB_PATH; else process.env.PUSH_DB_PATH = env.path;
        fs.readdirSync(dir).forEach(function (name) { fs.unlinkSync(path.join(dir, name)); });
        fs.rmdirSync(dir);
    }
});

tests.test('Mongo schemas retain identities and full replacement issues explicit unsets', async function () {
    var Alarm = require('../../models/modelPush');
    var Alert = require('../../models/alert.push.model');
    [Alarm, Alert].forEach(function (model) {
        ['navVersion', 'placeKey', 'currentLocationVersion'].forEach(function (field) {
            assert.strictEqual(model.schema.path(field).instance, 'String');
        });
    });
    var docs = {alarm: {}, alert: {}};
    function update(doc) {
        return function (_selector, change, options, cb) {
            if (typeof options === 'function') cb = options;
            Object.assign(doc, change.$set);
            Object.keys(change.$unset || {}).forEach(function (field) { delete doc[field]; });
            cb(null, {n: 1});
        };
    }
    var original = [Alarm.update, Alert.update, Alert.find];
    Alarm.update = update(docs.alarm);
    Alert.update = update(docs.alert);
    Alert.find = function () { return {lean: function () { return this; }, exec: function (cb) { cb(null, [docs.alert]); }}; };
    try {
        var store = require('../../lib/pushStore/mongo');
        await call(store, 'upsertAlarm', enrollment(fixed));
        await call(store, 'upsertAlert', enrollment(fixed));
        assert.strictEqual(docs.alarm.placeKey, key);
        assert.strictEqual(docs.alert.placeKey, key);
        await call(store, 'updateAlarmToken', 'fcmToken', 'rotated', 'synthetic-token');
        assert.strictEqual(docs.alarm.placeKey, key);
        await call(store, 'upsertAlarm', enrollment());
        await call(store, 'upsertAlert', enrollment());
        assert.strictEqual(docs.alarm.placeKey, undefined);
        assert.strictEqual(docs.alert.placeKey, undefined);
    } finally {
        Alarm.update = original[0];
        Alert.update = original[1];
        Alert.find = original[2];
    }
});

tests.test('late group snapshots survive revalidation after the first zone is cancelled', async function () {
    var Engine = require('../../lib/pushCoordinator/engine').Engine;
    var Dispatcher = require('../../lib/pushCoordinator/dispatcher').Dispatcher;
    var runtime = require('../../lib/pushCoordinator/runtime').create();
    var now = require('../../lib/pushCoordinator/warningFeed').publishedAt(202612170930);
    var sent = [], release, cancelled, documents = new Map();
    var clock = function () { return now; };
    var row = enrollment(Object.assign({}, fixed, {zoneIds: ['KR1', 'KR2'], category: 'alert', startTime: 0, endTime: 86399,
        ref: 'fixture-ref', deviceKey: 'fixture-device', deviceRevision: 1, generation: 1, lang: 'ko'}));
    var registry = new (require('events').EventEmitter)();
    registry.get = function () { return row; };
    registry.warningRefs = function () { return [row.ref]; };
    registry.members = new Map([[row.deviceKey, [row.ref]]]);
    function item(code, end, id) {
        return {id: id, observedAt: now, sourceAt: now, notify: true, event: {command: '1', areaCode: code,
            areaName: code, tmFc: 202612170929, tmSeq: 7, warnVar: 2, warnStress: 0, allEndTime: end, rank: 1}};
    }
    var second = item('KR2', 202612171100, 'second');
    // `crossing`: KR1 is cancelled before the worker's first guard and authorization finishes after KR1's own end.
    for (var scenario of [[false, false], [true, false], [false, true], [true, true]]) {
        var late = scenario[0], crossing = scenario[1];
        now = require('../../lib/pushCoordinator/warningFeed').publishedAt(202612170930);
        var first = item('KR1', crossing ? 202612170931 : 202612170950, 'first');
        var queue = late ? [first] : [first, second];
        documents.clear();
        sent.length = 0;
        var dispatcher = new Dispatcher({now: clock, send: async function (payload) { sent.push(payload); }});
        var storage = {get: async function (key) { return documents.get(key); },
            put: async function (key, value) { documents.set(key, JSON.parse(JSON.stringify(value))); }};
        var waiting = new Promise(function (resolve) {
            runtime.authorize = function () { return new Promise(function (ready) { release = ready; resolve(); }); };
        });
        var engine = new Engine({storage: storage, registry: registry, now: clock, warnings: true, runtime: runtime, dispatcher: dispatcher,
            feed: {read: async function () { return queue; }}});
        try {
            await engine.pollWarnings();
            if (late) { queue = [first, second]; await engine.pollWarnings(); }
            var campaign = Array.from(engine.campaigns.values())[0];
            assert.strictEqual(campaign.event.zoneEvents.KR2.allEndTime, 202612171100);
            await engine.admit(campaign);
            cancelled = Object.assign({}, first.event, {command: '2', tmFc: 202612170930, tmSeq: 8});
            if (crossing) require('../../lib/kmaWarningZones').applyEvents(engine.activeZones, [cancelled]);
            var timer;
            try {
                await Promise.race([waiting, new Promise(function (_, reject) {
                    timer = setTimeout(function () { reject(new Error('Warning did not reach authorization')); }, 1000);
                })]);
            } finally { clearTimeout(timer); }
            if (crossing) now = require('../../lib/pushCoordinator/warningFeed').publishedAt(202612170931) + 30000;
            else require('../../lib/kmaWarningZones').applyEvents(engine.activeZones, [cancelled]);
            release({projectId: 'fixture-project'});
            await dispatcher.idle();
            assert.strictEqual(sent.length, 1, 'late ' + late + ', crossing ' + crossing);
            var data = require('../../lib/pushNavigation').data(row, sent[0].notification.navigation,
                {title: sent[0].notification.title, body: sent[0].notification.text}, 'fixture');
            assert.strictEqual(data.areaCode, 'KR2');
            assert.strictEqual(data.endTime, '202612171100');
            assert.strictEqual(data.notification_body, 'KR2');
        } finally {
            if (release) release({projectId: 'fixture-project'});
            dispatcher.close();
        }
    }
    runtime.close();
});

/** Synthetic HTTP boundary for IPC and FCM. No socket is opened. */
function fakeRequest(handler) {
    return function (options, response) {
        var req = new (require('events').EventEmitter)();
        req.setTimeout = function () {};
        req.destroy = function () {};
        req.end = function (body) {
            Promise.resolve().then(function () { return handler(options, JSON.parse(body)); }).then(function (reply) {
                var res = new (require('events').EventEmitter)();
                res.statusCode = reply.status;
                res.headers = {};
                response(res);
                res.emit('data', JSON.stringify(reply.body));
                res.emit('end');
            }).catch(function (error) { req.emit('error', error); });
        };
        return req;
    };
}

tests.test('S3 IPC accepts both enrollments and preserves only the latest moving binding after restart', async function () {
    var storage = new Map();
    var options = {storage: {get: async function (id) { return storage.has(id) ? JSON.parse(storage.get(id)) : null; },
        put: async function (id, object) { storage.set(id, JSON.stringify(object)); },
        list: async function (prefix) { return Array.from(storage.keys()).filter(function (id) { return id.startsWith(prefix); }); }},
        resolve: async function (point) { return {weatherKey: String(point.lat), zones: ['KR2']}; }};
    var Registry = require('../../lib/pushCoordinator/registry').Registry;
    var registry = new Registry(options);
    await registry.init();
    var ipc = require('../../lib/pushCoordinator/ipc');
    var http = require('http'), original = http.request, previous = process.env.PUSH_STORE;
    process.env.PUSH_STORE = 's3';
    http.request = fakeRequest(async function (options, command) {
        assert.strictEqual(options.path, '/command');
        var result;
        if (command.op === 'upsert') result = await registry.upsert(command.rows);
        else if (command.op === 'rotate') result = await registry.rotate(command.oldToken, command.newToken, command.kind);
        else if (command.op === 'remove') result = await registry.remove(command.selector);
        else assert.fail('Unknown IPC command');
        return {status: 200, body: result};
    });
    function submit(list, method, body) {
        return new Promise(function (resolve) {
            ipc.middleware(list)({method: method, body: body, headers: {'accept-language': 'ko'}},
                {send: resolve, status: function (code) { assert.fail('Unexpected IPC HTTP ' + code); }}, assert.fail);
        });
    }
    try {
        var alarm = enrollment({cityIndex: 0, navVersion: '1', placeKey: key, currentLocationVersion: version});
        var alert = Object.assign({}, alarm, {category: 'alert', startTime: 0, endTime: 86399});
        await submit(false, 'POST', alarm);
        await submit(true, 'POST', [alert, enrollment({cityIndex: 2, navVersion: '1', placeKey: key})]);
        await submit(false, 'PUT', {oldToken: alarm.fcmToken, newToken: 'rotated'});
        registry = new Registry(options);
        await registry.init();
        await registry.settled();
        var rows = Array.from(registry.records.values());
        assert.strictEqual(rows.length, 3);
        assert(rows.every(function (row) { return row.fcmToken === 'rotated' && row.placeKey === key; }));
        await submit(false, 'POST', Object.assign({}, alarm, {fcmToken: 'rotated',
            location: {lat: 37.5, long: 127}, currentLocationVersion: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'}));
        await registry.settled();
        rows = Array.from(registry.records.values());
        assert.strictEqual(rows.find(function (row) { return row.category === 'alert'; }).placeKey, undefined);
        await submit(true, 'POST', [enrollment({fcmToken: 'rotated', cityIndex: 2})]);
        await submit(false, 'DELETE', {fcmToken: 'rotated', cityIndex: 0});
        rows = Array.from(registry.records.values());
        assert.strictEqual(rows.length, 1);
        assert.strictEqual(rows[0].placeKey, undefined);
        // Units (#2613), the locale region and the tap identity (#3488) follow their own rules on the same record.
        var units = {temperatureUnit: 'F', windSpeedUnit: 'mph', precipitationUnit: 'in', airUnit: 'airnow'};
        var saved = function () { return Array.from(registry.records.values()).find(function (row) { return row.cityIndex === 5; }); };
        var keyed = enrollment({fcmToken: 'mixed', cityIndex: 5, navVersion: '1', placeKey: key, units: units});
        await submit(false, 'POST', keyed);
        var stored = Object.assign({}, saved().units);
        assert.strictEqual(stored.temperatureUnit, 'F');
        await submit(false, 'PUT', {oldToken: 'mixed', newToken: 'mixed-2'});
        registry = new Registry(options);
        await registry.init();
        assert.deepStrictEqual([saved().placeKey, saved().units, saved().lang], [key, stored, 'ko']);
        await submit(false, 'POST', enrollment({fcmToken: 'mixed-2', cityIndex: 5}));
        assert.deepStrictEqual([saved().placeKey, saved().navVersion, saved().units], [undefined, undefined, stored]);
    } finally {
        http.request = original;
        if (previous === undefined) delete process.env.PUSH_STORE; else process.env.PUSH_STORE = previous;
    }
});

tests.test('legacy and coordinator decisions agree at their final transport boundaries', async function () {
    var Alert = require('../../controllers/alert.push.controller');
    var providers = require('../../lib/pushProviders');
    var https = require('https'), original = https.request, legacy = [], modern = [], weather;
    var oldProvider = providers.firebase;
    providers.firebase = function () { return {messaging: function () { return {
        send: function (message) { legacy.push(message); return Promise.resolve('fixture'); }
    }; }}; };
    var source = require('../../lib/pushCoordinator/weatherSource');
    var oldCreate = source.create;
    source.create = function () { return {get: async function () { return weather; }}; };
    https.request = fakeRequest(async function (_options, payload) {
        modern.push(payload.message);
        return {status: 200, body: {name: 'fixture'}};
    });
    var runtime = require('../../lib/pushCoordinator/runtime').create();
    var now = new Date('2026-11-08T03:35:00Z');
    try {
        for (var example of [
            {rain: true, air: true, gated: true, kind: 'weather'},
            {rain: false, air: true, kind: 'air'},
            {rain: true, air: true, kind: 'air'},
            {rain: false, air: false, kind: null}
        ]) {
            var record = enrollment(Object.assign({}, fixed, {category: 'alert', airAlertsBreakPoint: 3,
                lang: 'ko', geo: [128.601, 35.871], country: 'KR', startTime: 0, endTime: 86399}));
            if (example.gated) record.airAlerts = {lastGrade: 4};
            var next = new Date(now.getTime() + 3600000);
            next.setMinutes(0);
            weather = {source: 'KMA', name: 'Daegu', current: {pty: example.rain ? 1 : 0, rns: example.rain, dateObj: now.toISOString()},
                airInfo: {last: {pm25Grade: example.air ? 4 : 1, pm25Value: 80, pm25Str: 'Poor', dataTime: now.toISOString()},
                    pollutants: {pm25: {hourly: [{date: require('../../lib/kmaTimeLib').convertDateToYYYY_MM_DD_HHoMM(next), grade: 4}]}}}};
            var alert = new Alert();
            alert.time = 3 * 3600 + 35 * 60;
            alert._getWeatherData = function (_row, cb) { cb(null, JSON.parse(JSON.stringify(weather))); };
            alert._updateDb = function (_row, cb) { cb(null, {n: 1}); };
            var coordinatorRecord = JSON.parse(JSON.stringify(record));
            await call(alert, '_sendAlertPush', record);
            var result = await runtime.conditional(coordinatorRecord, undefined, now);
            if (result.notification) await runtime.send({record: coordinatorRecord, notification: result.notification,
                eventId: 'fixture', authorization: {projectId: 'fixture-project', token: 'fixture-auth'}});
            assert.strictEqual(legacy.length, example.kind ? 1 : 0);
            assert.strictEqual(modern.length, example.kind ? 1 : 0);
            if (example.kind) {
                for (var message of [legacy.pop(), modern.pop()]) {
                    assert.strictEqual(message.data.navKind, example.kind);
                    assert.strictEqual(message.data.navMetric, example.kind === 'air' ? 'pm25' : undefined);
                }
            }
        }
    } finally {
        runtime.close();
        https.request = original;
        providers.firebase = oldProvider;
        source.create = oldCreate;
    }
});

tests.test('an urgent warning gives up its tap target before the notice and is rejected only on its own size', async function () {
    var https = require('https'), original = https.request, posted = [];
    https.request = fakeRequest(async function (_options, payload) {
        posted.push(payload.message);
        return {status: 200, body: {name: 'fixture'}};
    });
    var transport = require('../../lib/pushCoordinator/transport').create({});
    var record = enrollment(Object.assign({}, fixed, {category: 'alert'}));
    var target = require('../../lib/pushNavigation').warning({command: '1', tmFc: 202612170929, tmSeq: 7,
        warnVar: 2, warnStress: 0, endTime: 202612171100}, 'KR2');
    function visible(message) {
        return Buffer.byteLength(JSON.stringify({notification: message.notification, data: message.data,
            android: message.android, apns: message.apns}), 'utf8');
    }
    function send(text, navigation) {
        return transport.send({record: record, urgent: true, eventId: 'warning:1',
            notification: {title: 'Daegu', text: text, navigation: navigation},
            authorization: {projectId: 'fixture-project', token: 'fixture-auth'}});
    }
    try {
        await send('비', target);
        assert.strictEqual(posted[0].data.areaCode, 'KR2');
        // The notice also travels in the data of a keyed warning, so each filler byte counts twice there.
        var room = 3584 - visible(posted[0]);
        var filler = '가'.repeat(Math.floor(room / 6) - 1);
        filler += 'a'.repeat(Math.floor((room - filler.length * 6) / 2));
        await send('비' + filler, target);
        assert(visible(posted[1]) > 3581 && visible(posted[1]) <= 3584);
        assert.strictEqual(posted[1].data.endTime, '202612171100');
        await send('비' + filler + 'aa', target);
        assert.deepStrictEqual(posted[2].data, {cityIndex: '2', eventId: 'warning:1'}, 'the target leaves as a group');
        assert.strictEqual(posted[2].notification.body, '비' + filler + 'aa');
        var alone = 3584 - visible(posted[2]);
        var limit = '비' + filler + 'aa' + 'a'.repeat(alone);
        await send(limit, target);
        assert.strictEqual(visible(posted[3]), 3584);
        await assert.rejects(send(limit + 'a', target), function (error) { return error.statusCode === 400; });
        assert.strictEqual(posted.length, 4, 'nothing is submitted over the limit');
    } finally {
        transport.close();
        https.request = original;
    }
});

tests.test('scheduled send keeps registration, weather and provider details out of logs', async function () {
    var Controller = require('../../controllers/controllerPush');
    var providers = require('../../lib/pushProviders');
    var logger = global.log, previousProvider = providers.firebase, captured = [], urls = [], messages = [];
    var token = 'scheduled-privacy-token-a3d19';
    var opaque = 'a3d1901234567890a3d1901234567890';
    var moving = 'e891001234567890e891001234567890';
    var latitude = 35.873618627, longitude = 128.608164273;
    var place = 'Scheduled-privacy-town-f91c';
    var summary = 'Scheduled-privacy-summary-a919';
    var failure = 'Scheduled-private-request-error-73a1';
    var row = enrollment({cityIndex: 0, navVersion: '1', placeKey: opaque, currentLocationVersion: moving,
        fcmToken: token, geo: [longitude, latitude], name: place, updatedAt: new Date()});
    var worker = new Controller();
    worker._removeDuplicates = function (done) { done(); };
    worker.getPushByTime = function (_time, done) {
        done(null, [Object.assign({}, row, {geo: row.geo.slice()}),
            Object.assign({}, row, {cityIndex: 1, source: 'VC', geo: [longitude, 35.1]})]);
    };
    worker._makeKmaPushMessage = function (_record, body) { return {title: body.summary, text: place}; };
    global.log = h.logger(captured);
    providers.firebase = function () { return {messaging: function () { return {
        send: function (message) { messages.push(message); return Promise.resolve('synthetic-success'); }
    }; }}; };
    weatherRequest = function (options, done) {
        urls.push(options.url);
        if (options.url.indexOf('/geocode/') >= 0) {
            return done(null, {statusCode: 200}, {country: 'KR', kmaAddress: {name1: place}});
        }
        if (options.url.indexOf('/dsf/') >= 0) return done(new Error(failure + ' ' + options.url));
        done(null, {statusCode: 200}, {units: {}, summary: summary});
    };
    try {
        await call(worker, 'sendPush', 3600);
        assert.strictEqual(urls.length, 3, urls.join(', '));
        assert(urls.some(function (url) { return url.includes(String(latitude)); }));
        assert.strictEqual(messages.length, 1);
        assert.strictEqual(messages[0].token, token);
        assert.strictEqual(messages[0].data.placeKey, opaque);
        assert.strictEqual(messages[0].data.currentLocationVersion, moving);
        assert.strictEqual(messages[0].notification.title, summary);
        var output = captured.join('\n');
        [token, opaque, moving, latitude, longitude, place, summary, failure].forEach(function (secret) {
            assert(!output.includes(String(secret)), 'Scheduled send disclosed a private field');
        });
    } finally {
        global.log = logger;
        providers.firebase = previousProvider;
        weatherRequest = undefined;
    }
});

tests.test('conditional forecast and batch enroll failures keep private fields out of logs', async function () {
    var Alert = require('../../controllers/alert.push.controller');
    var Controller = require('../../controllers/controllerPush');
    var format = require('../../lib/kmaTimeLib').convertDateToYYYYoMMoDD_HHoZZ;
    var station = 'forecast-private-station-b304';
    var detail = 'forecast-private-description-b201';
    var writeFailure = 'enrollment-private-error-103b';
    var time = new Date('2026-11-07T03:00:00.000Z');
    var next = new Date(time.getTime() + 60 * 60 * 1000);
    var following = new Date(next.getTime() + 60 * 60 * 1000);
    var alert = new Alert();
    alert.time = 0;
    var controller = new Controller();
    controller.updatePushInfo = function (_info, callback) { callback(new Error(writeFailure)); };
    var originalLogger = global.log, captured = [];
    global.log = h.logger(captured);
    try {
        var parsed = alert._parseWeatherAirData({}, {
            source: 'KMA',
            current: {pty: 0, dateObj: time, stnName: station, weather: detail},
            shortest: [{pty: 1, dateObj: format(next)}, {pty: 1, dateObj: format(following)}]
        });
        assert.strictEqual(parsed.weather.stnName, station);
        assert.strictEqual(parsed.weather.forecast.pty, 1);
        await call(controller, 'updatePushInfoList', 'en', [enrollment()]);
        var output = captured.join('\n');
        [station, detail, writeFailure].forEach(function (secret) {
            assert(!output.includes(secret), 'Conditional forecast or enrollment disclosed a private field');
        });
    } finally {
        global.log = originalLogger;
    }
});

// #2613 A1 correction 3 (S16). One event can carry two different ends, in either field. Issue: 09:29 KST.
function twoEnds(endTime, allEndTime) {
    var event = {command: '1', tmFc: 202612310929, tmSeq: 7, warnVar: 2, warnStress: 0};
    if (endTime !== undefined) event.endTime = endTime;
    if (allEndTime !== undefined) event.allEndTime = allEndTime;
    return event;
}

tests.test('the tap target ends at the earliest valid end at or after the issue, whichever field holds it', function () {
    var nav = require('../../lib/pushNavigation');
    var malformed = ['202612312560', '202702300932', '202612320932', '20261231093', '2026123109320', '2026-12-31T09:32',
        '189912310932', 'soon', '', true, {}];
    // [endTime, allEndTime, expected end]. Four digits are a time on 2026-12-31.
    var rows = [
        ['1100', '0932', '0932'], ['0932', '1100', '0932'],
        ['0930', '0929', '0929'], ['0929', '0930', '0929'],
        ['1100', '1000', '1000'], ['1000', '1100', '1000'],
        // Both ends are later than the five minute delivery cutoff at 09:34: the real end is kept, not the cutoff.
        ['0940', '0935', '0935'], ['0935', '0940', '0935'],
        ['202701010000', '2359', '2359'], ['2359', '202701010000', '2359'],
        ['1100', '1100', '1100'], ['0929', '0929', '0929'],
        ['1100', undefined, '1100'], [undefined, '1100', '1100'], ['1100', null, '1100'], [null, '1100', '1100'],
        ['0928', '0932', '0932'], ['0932', '0928', '0932'],
        ['0928', undefined, undefined], [undefined, '0928', undefined], ['0928', '0927', undefined],
        [undefined, undefined, undefined], [null, null, undefined]
    ];
    malformed.forEach(function (value) {
        rows.push([value, '1100', '1100'], ['1100', value, '1100'], [value, undefined, undefined], [value, value, undefined]);
    });
    function full(value) { return typeof value === 'string' && /^[0-9]{4}$/.test(value) ? '20261231' + value : value; }
    var wrong = [], checked = 0;
    rows.forEach(function (row) {
        var want = full(row[2]);
        [String, Number].forEach(function (form) {
            var ends = row.slice(0, 2).map(function (value) {
                value = full(value);
                return typeof value === 'string' && /^[0-9]{12}$/.test(value) ? form(value) : value;
            });
            var target = nav.warning(twoEnds(ends[0], ends[1]), 'KR2');
            checked++;
            if (target.endTime !== want || ('endTime' in target) !== (want !== undefined)) {
                wrong.push({endTime: ends[0], allEndTime: ends[1], want: want, got: target.endTime});
            }
        });
    });
    assert.strictEqual(checked, (23 + malformed.length * 4) * 2);
    assert.strictEqual(wrong.length, 0, JSON.stringify(wrong));
});

tests.test('choosing the end leaves the event identity, the delivery cutoff and the payload shape as they were', function () {
    var nav = require('../../lib/pushNavigation');
    var feed = require('../../lib/pushCoordinator/warningFeed');
    var prepare = require('../../lib/kmaWarningZones').prepareEvents;
    // Recorded on 32f62a318, before the end selection changed.
    var recorded = [
        {ends: [202612311100, 202612310932], cutoff: '2026-12-31T00:32:00.000Z',
            id: '6dd116524871c525cf7a93fc24eabf014525b762e307e0f956fab1fc2c465a31'},
        {ends: [202612310932, 202612311100], cutoff: '2026-12-31T00:32:00.000Z',
            id: '5d7bd1467ff9542934d27aa68a1bbac2bf007a711bd807580dc367a72ce06d16'},
        {ends: [202612310940, 202612310935], cutoff: '2026-12-31T00:34:00.000Z',
            id: '019854c6334c297fff5e27b9cffdf154af0f9e9e88b8a5320bbba53899681b46'},
        // An end before the issue still closes delivery at once, as before.
        {ends: [202612310928, 202612311100], cutoff: '2026-12-31T00:28:00.000Z',
            id: '6bfab351f3c60727421b3926d5747b4d13490ba8efd50406d8db7e99051aaf7b'},
        {ends: [undefined, undefined], cutoff: '2026-12-31T00:34:00.000Z',
            id: 'adfec912ed77b91afd6f6bc3214e15eaa0c6ebcf70c45b18dc5e24674d3c8cfb'}
    ];
    var shape = ['navKind', 'issuer', 'areaCode', 'tmFc', 'tmSeq', 'warnVar', 'warnStress', 'command'];
    var carried = ['areaCode', 'cityIndex', 'command', 'eventId', 'issuer', 'navKind', 'navVersion', 'notification_body',
        'notification_title', 'placeKey', 'tmFc', 'tmSeq', 'warnStress', 'warnVar'];
    recorded.forEach(function (entry) {
        var event = prepare([{areaCode: '37', warnVar: 2, warnStress: 1, command: 1, tmFc: 202612310929, tmSeq: 20,
            endTime: entry.ends[0], allEndTime: entry.ends[1]}])[0];
        var label = JSON.stringify(entry.ends);
        assert.strictEqual(feed.eventId(event), entry.id, 'feed identity ' + label);
        assert.strictEqual(new Date(feed.deadline(event, Infinity)).toISOString(), entry.cutoff, 'delivery cutoff ' + label);
        var target = nav.warning(event, '37');
        var ended = entry.ends[0] !== undefined;
        assert.deepStrictEqual(Object.keys(target), ended ? shape.concat('endTime') : shape, 'target fields ' + label);
        Object.keys(target).forEach(function (field) { assert.strictEqual(typeof target[field], 'string', field + ' ' + label); });
        assert.deepStrictEqual(Object.keys(nav.data(fixed, target, {title: 'Daegu', body: 'Rain'}, 'fixture')).sort(),
            ended ? carried.concat('endTime').sort() : carried, 'payload fields ' + label);
    });
});

tests.test('a zone snapshot with two ends gives its own earlier end to the tap target and to nothing else', function () {
    var feed = require('../../lib/pushCoordinator/warningFeed');
    var Engine = require('../../lib/pushCoordinator/engine').Engine;
    var engine = new Engine({registry: new (require('events').EventEmitter)(),
        now: function () { return feed.publishedAt(202612310930); }, runtime: {}});
    var own = {areaCode: 'B', tmFc: 202612310929, tmSeq: 7, warnVar: 2, warnStress: 0, command: '1',
        endTime: 202612311100, allEndTime: 202612310932};
    var event = {zones: ['A', 'B'], areaCode: 'A', tmFc: 202612310929, tmSeq: 7, warnVar: 2, warnStress: 0, command: '1',
        endTime: 202612311100, allEndTime: 202612310940, zoneEvents: {B: own}};
    var b = engine.zoneContext(event, 'B');
    assert.strictEqual(b.id, feed.eventId(own));
    assert.strictEqual(new Date(b.deadline).toISOString(), '2026-12-31T00:32:00.000Z', 'the cutoff was already the earlier end');
    var bare = engine.zoneContext(Object.assign({}, event, {zoneEvents: {}}), 'B').navigation;
    assert.deepStrictEqual([bare.areaCode, bare.tmFc, bare.endTime], ['B', '202612310929', undefined]);
    var a = engine.zoneContext(event, 'A').navigation;
    assert.deepStrictEqual([[b.navigation.areaCode, b.navigation.endTime], [a.areaCode, a.endTime]],
        [['B', '202612310932'], ['A', '202612310940']]);
});

tests.run().then(function (failed) { process.exitCode = failed ? 1 : 0; });
