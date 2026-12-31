'use strict';
var assert = require('assert');
var runner = require('./push-harness').runner();
function feature(name) {
    try {
        return require('../../lib/pushCoordinator/' + name);
    } catch (err) {
        if (err.code === 'MODULE_NOT_FOUND' && err.message.indexOf(name) !== -1) {
            return {};
        }
        throw err;
    }
}
function memory() {
    var data = new Map();
    return {
        data: data,
        writes: 0,
        get: async function (key) {
            return data.has(key) ? JSON.parse(data.get(key)) : null;
        },
        put: async function (key, value) {
            this.writes++;
            data.set(key, JSON.stringify(value));
        },
        list: async function (prefix) {
            return Array.from(data.keys()).filter(function (k) {
                return k.indexOf(prefix) === 0;
            });
        }
    };
}
function record(overrides) {
    return Object.assign(
        {
            uuid: 'device1',
            package: 'todayWeather',
            type: 'ios',
            fcmToken: 'token1',
            cityIndex: 0,
            id: 1,
            category: 'alert',
            enable: true,
            location: { lat: 37, long: 127 },
            source: 'KMA',
            lang: 'ko',
            startTime: 0,
            endTime: 86399,
            timezoneOffset: 540,
            dayOfWeek: [true, true, true, true, true, true, true]
        },
        overrides || {}
    );
}
async function registry(storage, resolve) {
    var Registry = feature('registry').Registry;
    assert.equal(typeof Registry, 'function', 'S3 registry feature must exist');
    var r = new Registry({
        storage: storage || memory(),
        resolve:
            resolve ||
            async function (loc) {
                return { weatherKey: String(loc.lat), zones: [String(loc.lat)], town: loc.town };
            }
    });
    await r.init();
    return r;
}
runner.test(
    'partial city POST preserves other settings and zero identifiers delete narrowly',
    async function () {
        var r = await registry();
        await r.upsert([record(), record({ cityIndex: 1, id: 0 })]);
        await r.settled();
        await r.upsert([record({ name: 'changed' })]);
        assert.equal(r.records.size, 2);
        await r.remove({ fcmToken: 'token1', cityIndex: 0, id: 1 });
        assert.equal(r.records.size, 1);
        assert.equal(Array.from(r.records.values())[0].cityIndex, 1);
    }
);
runner.test(
    'latest location has no age expiry and reverse-order geocoding cannot overwrite it',
    async function () {
        var pending = [];
        var r = await registry(null, function (loc) {
            return new Promise(function (resolve) {
                pending.push({ loc: loc, resolve: resolve });
            });
        });
        await r.upsert([record()]);
        await r.upsert([record({ location: { lat: 38, long: 128 } })]);
        pending[1].resolve({ weatherKey: 'B', zones: ['B'] });
        await new Promise(setImmediate);
        pending[0].resolve({ weatherKey: 'A', zones: ['A'] });
        await r.settled();
        assert.equal(r.warningRefs(['A']).length, 0);
        assert.equal(r.warningRefs(['B']).length, 1);
        assert.equal(r.get(r.warningRefs(['B'])[0]).location.lat, 38);
    }
);
runner.test(
    'durable put failure does not publish new position and restart rebuilds indexes',
    async function () {
        var s = memory(),
            r = await registry(s);
        await r.upsert([record()]);
        await r.settled();
        var put = s.put;
        s.put = async function () {
            throw new Error('unavailable');
        };
        await assert.rejects(r.upsert([record({ location: { lat: 38, long: 128 } })]));
        assert.equal(r.warningRefs(['37']).length, 0, 'uncertain device is fenced');
        s.put = put;
        var restored = await registry(s);
        assert.equal(restored.warningRefs(['37']).length, 1);
    }
);
runner.test('token collision merge retains other cities and highest accepted settings', async function () {
    var s = memory(),
        r = await registry(s);
    await r.upsert([record({ uuid: 'one', cityIndex: 1, name: 'old' })]);
    await r.upsert([
        record({ uuid: 'two', fcmToken: 'token2', cityIndex: 1, name: 'new' }),
        record({ uuid: 'two', fcmToken: 'token2', cityIndex: 2 })
    ]);
    await r.rotate('token1', 'token2');
    await r.settled();
    assert.equal(r.records.size, 2);
    assert(
        Array.from(r.records.values()).every(function (x) {
            return x.fcmToken === 'token2';
        })
    );
    assert.equal(
        Array.from(r.records.values()).find(function (x) {
            return x.cityIndex === 1;
        }).name,
        'new'
    );
    var restored = await registry(s);
    assert.equal(restored.records.size, 2);
});
runner.test('registration validation rejects unknown category and impossible coordinates', async function () {
    var r = await registry();
    await assert.rejects(r.upsert([record({ category: 'unknown' })]));
    await assert.rejects(r.upsert([record({ location: { lat: 91, long: 127 } })]));
});
runner.test('scheduled slots retain UTC and local weekday semantics', async function () {
    var r = await registry();
    await r.upsert([
        record({
            category: 'alarm',
            pushTime: 79200,
            dayOfWeek: [false, true, false, false, false, false, false]
        })
    ]);
    await r.settled();
    assert.equal(r.alarmRefs(new Date('2026-09-27T22:00:00Z')).length, 1);
    assert.equal(r.alarmRefs(new Date('2026-09-28T22:00:00Z')).length, 0);
});
runner.test('warning audience respects enabled regional alerts and their time windows', async function () {
    var r = await registry();
    await r.upsert([
        record({ category: 'alarm', id: 2, pushTime: 0 }),
        record({ id: 3, enable: false }),
        record({ startTime: 3600, endTime: 7200 })
    ]);
    await r.settled();
    assert.equal(r.warningRefs(['37'], new Date('2026-09-28T01:30:00Z')).length, 1);
    assert.equal(r.warningRefs(['37'], new Date('2026-09-28T03:00:00Z')).length, 0);
});
runner.test('S3 IPC preserves registration locale and units across token rotation', async function () {
    var fs = require('fs');
    var path = require('path');
    var h = require('./push-harness');
    var ipc = feature('ipc');
    var storage = memory();
    var r = await registry(storage, async function () {
        return { country: 'KR', weatherKey: 'Seoul', zones: ['37'] };
    });
    var directory = fs.mkdtempSync(path.join(require('os').tmpdir(), 'tw-locale-'));
    var socket = path.join(directory, 'push.sock');
    var previousStore = process.env.PUSH_STORE;
    var previousSocket = process.env.PUSH_SOCKET_PATH;
    process.env.PUSH_STORE = 's3';
    process.env.PUSH_SOCKET_PATH = socket;
    var server = await ipc.listen(socket, r);
    var app = require('express')();
    app.use(require('body-parser').json());
    app.use('/push-list', ipc.middleware(true));
    app.use('/push', ipc.middleware(false));
    var http = app.listen(0, '127.0.0.1');
    try {
        await new Promise((resolve, reject) => http.on('listening', resolve).on('error', reject));
        var units = {temperatureUnit: 'F', windSpeedUnit: 'mph', precipitationUnit: 'in', airUnit: 'airnow'};
        var payload = record({units: units, lang: 'ko', region: 'KR'});
        function send(method, url, body, lang) {
            var headers = lang ? {'Accept-Language': lang, Cookie: 'twcookie=ko'} : {};
            return h.send(http.address().port, method, url, body, headers);
        }
        assert.equal((await send('POST', '/push-list', [payload], 'es-MX')).status, 200);
        await r.settled();
        var saved = () => Array.from(r.records.values())[0];
        assert.deepEqual([saved().lang, saved().region, saved().country, saved().units], ['es', 'MX', 'KR', units]);
        assert.equal((await send('PUT', '/push', {oldToken: 'token1', newToken: 'renewed'})).status, 200);
        assert.deepEqual([saved().lang, saved().region, saved().fcmToken], ['es', 'MX', 'renewed']);
        payload.fcmToken = 'renewed';
        delete payload.units;
        assert.equal((await send('POST', '/push-list', [payload], 'es-MX')).status, 200);
        assert.deepEqual(saved().units, units, 'S1-003 same-key POST preserves units');
        var fresh = record({cityIndex: 2, id: 2, fcmToken: 'renewed'});
        assert.equal((await send('POST', '/push-list', [fresh], 'es-MX')).status, 200);
        var created = Array.from(r.records.values()).find(row => row.id === 2);
        assert.deepEqual(created.units, require('../../lib/unitConverter').initUnits(), 'S1-003 create defaults');
        var restored = await registry(storage);
        var persisted = Array.from(restored.records.values())[0];
        assert.equal(require('../../lib/i18n/locale').fromPush(persisted).tag, 'es-MX');
        assert.deepEqual(persisted.units, units);
        payload.fcmToken = 'renewed';
        assert.equal((await send('POST', '/push', payload, 'pt')).status, 200);
        assert.deepEqual([saved().lang, saved().region], ['pt', null]);
    } finally {
        await new Promise(resolve => http.close(resolve));
        await new Promise(resolve => server.close(resolve));
        fs.rmdirSync(directory);
        for (var pair of [['PUSH_STORE', previousStore], ['PUSH_SOCKET_PATH', previousSocket]]) {
            if (pair[1] === undefined) delete process.env[pair[0]];
            else process.env[pair[0]] = pair[1];
        }
    }
});

runner.test(
    'priority sender admits warnings before normal queue drains, with bounded concurrency',
    async function () {
        var Dispatcher = feature('dispatcher').Dispatcher;
        assert.equal(typeof Dispatcher, 'function');
        var order = [],
            active = 0,
            peak = 0;
        var d = new Dispatcher({
            concurrency: 10,
            rate: 10000,
            send: async function (job) {
                active++;
                peak = Math.max(peak, active);
                order.push(job.id);
                await new Promise(function (r) {
                    setTimeout(r, 5);
                });
                active--;
            }
        });
        var jobs = [];
        for (var i = 0; i < 100; i++) jobs.push(d.enqueue({ id: 'n' + i, priority: 'normal', project: 'p' }));
        jobs.push(d.enqueue({ id: 'urgent', priority: 'warning', project: 'p' }));
        await Promise.all(jobs);
        d.close();
        assert(order.indexOf('urgent') < 20);
        assert(peak <= 10);
    }
);
runner.test(
    'final guard is checked after async preparation and stale jobs never reach transport',
    async function () {
        var Dispatcher = feature('dispatcher').Dispatcher;
        assert.equal(typeof Dispatcher, 'function');
        var valid = true,
            sent = 0;
        var d = new Dispatcher({
            send: async function () {
                sent++;
            },
            concurrency: 2,
            rate: 1000
        });
        var result = await d.enqueue({
            id: 'a',
            guard: function () {
                return valid;
            },
            prepare: async function () {
                valid = false;
                return {};
            }
        });
        d.close();
        assert.equal(result.status, 'superseded');
        assert.equal(sent, 0);
    }
);
runner.test('429 retry respects delay and expired work is not submitted', async function () {
    var Dispatcher = feature('dispatcher').Dispatcher;
    assert.equal(typeof Dispatcher, 'function');
    var n = 0,
        times = [];
    var d = new Dispatcher({
        concurrency: 2,
        rate: 1000,
        retryFloorMs: 20,
        send: async function () {
            times.push(Date.now());
            if (n++ === 0) {
                var e = new Error('rate');
                e.statusCode = 429;
                e.retryAfterMs = 40;
                throw e;
            }
        }
    });
    assert.equal((await d.enqueue({ deadline: Date.now() + 2000 })).status, 'accepted');
    assert(times[1] - times[0] >= 40);
    assert.equal((await d.enqueue({ deadline: Date.now() - 1 })).status, 'expired');
    d.close();
});
runner.test('warning feed deduplicates replay and applies release over earlier issue', async function () {
    var Feed = feature('warningFeed').Feed;
    assert.equal(typeof Feed, 'function');
    var s = memory();
    var f = new Feed({ storage: s });
    var row = { areaCode: 'A', warnVar: 2, warnStress: 0, command: '1', tmFc: 202609280700, tmSeq: 1 };
    await f.publish([row], { bootstrap: true });
    var head = await s.get('warning-feed/head.json');
    assert.equal(head.events.length, 0);
    row.tmSeq = 2;
    await f.publish([row], { bootstrap: false });
    await f.publish([row], { bootstrap: false });
    head = await s.get('warning-feed/head.json');
    assert.equal(head.events.length, 1);
    await f.publish([Object.assign({}, row, { command: '2', tmSeq: 3 })], { bootstrap: false });
    head = await s.get('warning-feed/head.json');
    assert.equal(head.events.length, 2);
});
runner.test('merged UUID remains a usable alias when it re-registers with a new token', async function () {
    var r = await registry();
    await r.upsert([record({ uuid: 'one' })]);
    await r.upsert([record({ uuid: 'two', fcmToken: 'two' })]);
    await r.rotate('token1', 'two');
    var loser = Array.from(r.devices.values()).find(function (d) {
        return d.supersededBy;
    });
    var uuid = loser.key === feature('registry').hash(['todayWeather', 'ios', 'uuid', 'one']) ? 'one' : 'two';
    await r.upsert([record({ uuid: uuid, fcmToken: 'three' })]);
    await r.settled();
    assert.equal(r.find('three').length, 1);
    assert(r.warningRefs(['37']).length > 0);
});
runner.test('physical transport concurrency remains bounded after watchdog timeout', async function () {
    var active = 0,
        peak = 0,
        releases = [],
        d = new (feature('dispatcher').Dispatcher)({
            concurrency: 2,
            timeoutMs: 10,
            rate: 10000,
            send: function () {
                active++;
                peak = Math.max(peak, active);
                return new Promise(function (resolve) {
                    releases.push(function () {
                        active--;
                        resolve();
                    });
                });
            }
        });
    var jobs = [];
    for (var i = 0; i < 8; i++) jobs.push(d.enqueue({ priority: 'warning' }));
    await new Promise(function (r) {
        setTimeout(r, 60);
    });
    assert(peak <= 2);
    d.close();
    await Promise.all(jobs);
    releases.forEach(function (f) {
        f();
    });
});
runner.test('rate is charged after a simultaneous preparation gate opens', async function () {
    var open,
        gate = new Promise(function (r) {
            open = r;
        }),
        times = [],
        d = new (feature('dispatcher').Dispatcher)({
            rate: 100,
            concurrency: 128,
            send: async function () {
                times.push(Date.now());
            }
        });
    var jobs = [];
    for (var i = 0; i < 40; i++)
        jobs.push(
            d.enqueue({
                priority: 'warning',
                prepare: async function () {
                    await gate;
                    return {};
                }
            })
        );
    await new Promise(function (r) {
        setTimeout(r, 260);
    });
    open();
    await Promise.all(jobs);
    d.close();
    assert(
        times.filter(function (t) {
            return t - times[0] < 5;
        }).length <= 11,
        '100/s allows a burst of 10 plus accrued time'
    );
});
runner.test('close settles delayed retries and warning queue capacity is reserved', async function () {
    var retry = new (feature('dispatcher').Dispatcher)({
        retryFloorMs: 100,
        send: async function () {
            var e = new Error();
            e.statusCode = 503;
            throw e;
        }
    });
    var waiting = retry.enqueue({});
    await new Promise(function (r) {
        setTimeout(r, 25);
    });
    retry.close();
    assert.equal((await waiting).status, 'failed');
    assert.equal(retry.total, 0);
    var d = new (feature('dispatcher').Dispatcher)({ maxQueue: 10, send: async function () {} }),
        jobs = [];
    for (var i = 0; i < 8; i++) jobs.push(d.enqueue({ priority: 'normal' }));
    await assert.rejects(d.enqueue({ priority: 'normal' }));
    jobs.push(d.enqueue({ priority: 'warning' }));
    await Promise.all(jobs);
    d.close();
});
runner.test(
    'late historical warning is state-only and feed bodies are cached between polls',
    async function () {
        var s = memory(),
            now = Date.parse('2026-09-28T08:01:00Z'),
            f = new (feature('warningFeed').Feed)({
                storage: s,
                now: function () {
                    return now;
                }
            });
        await f.publish([], { bootstrap: true });
        await f.publish(
            [{ areaCode: 'A', warnVar: 2, warnStress: 0, command: 1, tmFc: 202609270700, tmSeq: 1 }],
            {}
        );
        var items = await f.read();
        assert.equal(items[0].notify, false);
        var get = s.get,
            n = 0;
        s.get = async function (k) {
            n++;
            return get.call(s, k);
        };
        await f.read();
        assert.equal(n, 1);
    }
);
runner.test('S1-001 legacy warning manifest cannot send after original issue time plus five minutes', async function () {
    var storage = memory();
    var now = Date.parse('2026-09-28T08:04:00Z'); // 17:04 KST observation
    var r = await registry(storage);
    await r.upsert([record()]);
    await r.settled();
    var recipient = Array.from(r.records.values())[0];
    var warnings = feature('warningFeed');
    var feed = new warnings.Feed({storage: storage, now: () => now});
    await feed.publish([], {bootstrap: true});
    await feed.publish([{areaCode: '37', warnVar: 2, warnStress: 1, command: 1, tmFc: 202609281700, tmSeq: 1}], {});
    var source = (await feed.read())[0];
    var event = Object.assign({}, source.event, {zones: ['37']});
    var id = feature('registry').hash([event.tmFc, event.tmSeq, event.warnVar, event.warnStress, event.command, event.endTime]);
    var path = 'campaigns/2026-09-28/' + id;
    await storage.put(path + '/manifest.json', {schemaVersion: 1, id: id, path: path, kind: 'warning',
        event: event, createdAt: now, deadline: Date.parse('2026-09-28T08:09:00Z'), parts: 1});
    await storage.put(path + '/parts/0.json', [{ref: recipient.ref, status: 'pending'}]);
    now = Date.parse('2026-09-28T08:06:00Z'); // 17:06 KST restart
    var sent = [];
    var dispatcher = new (feature('dispatcher').Dispatcher)({
        now: () => now, send: async payload => { sent.push(payload.notification); }
    });
    try {
        var engine = new (feature('engine').Engine)({registry: r, storage: storage, feed: feed,
            dispatcher: dispatcher, warnings: true, now: () => now,
            runtime: {warning: feature('warningContent').create()}});
        await engine.init();
        await engine.tick();
        await dispatcher.idle();
        assert.deepEqual(sent, [], '17:06 restart never sends the 17:00 event');
        assert.equal(engine.campaigns.has(id), false, 'expired legacy checkpoint was not restored');
    } finally { dispatcher.close(); }
});

runner.test('warning readiness admits source and matching saved bundles, expires and cancels pending', async function () {
    var content = feature('warningContent');
    var storage = memory();
    var now = Date.parse('2026-09-28T08:01:00Z');
    var r = await registry(storage);
    var bundle;
    var sent = [];
    var dispatcher = new (feature('dispatcher').Dispatcher)({
        now: () => now,
        send: async function (payload) {
            sent.push([payload.record.lang, payload.notification, payload.urgent]);
        }
    });
    var feed = new (feature('warningFeed').Feed)({storage: storage, now: () => now});
    var engine = new (feature('engine').Engine)({
        registry: r, storage: storage, dispatcher: dispatcher, warnings: true, feed: feed, now: () => now,
        runtime: {
            warning: content.create((sourceHash, target) => bundle),
            authorize: async function () { return {projectId: 'fixture', token: 'fixture'}; }
        }
    });
    var event = {areaCode: '37', warnVar: 2, warnStress: 1, command: 1, tmFc: 202609281701, tmSeq: 1};
    var source = content.source(event);
    // Every language gets the tap target of the zone that its text describes.
    var tap = {navKind: 'warning', issuer: 'KMA', areaCode: '37', tmFc: '202609281701', tmSeq: '1',
        warnVar: '2', warnStress: '1', command: '1'};
    try {
        await r.upsert([
            record({uuid: 'ko', fcmToken: 'ko', lang: 'ko-KR'}),
            record({uuid: 'es', fcmToken: 'es', lang: 'es', region: 'MX'}),
            record({uuid: 'fr', fcmToken: 'fr', lang: 'fr-CA'}),
            record({uuid: 'en', fcmToken: 'en', lang: 'en'})
        ]);
        await r.settled();
        await feed.publish([], {bootstrap: true});
        await engine.init();
        await feed.publish([event], {});
        await engine.pollWarnings();
        await engine.tick();
        await dispatcher.idle();
        var campaign = Array.from(engine.campaigns.values()).find(c => c.kind === 'warning');
        assert.equal(campaign.jobs.filter(j => j.reason === 'waiting-translation').length, 3);
        assert.deepEqual(sent, [['ko-KR', {title: source.title, text: source.text, navigation: tap}, true]]);
        assert.equal(source.title, '호우 경보');

        // Incorrect source, wrong-language and partial records cannot unblock the send.
        bundle = {state: 'ready', target: 'es', sourceHash: 'wrong', title: 'Alerta por lluvia intensa', body: 'Zona afectada'};
        await engine.tick();
        await dispatcher.idle();
        assert.equal(sent.length, 1);
        bundle.sourceHash = source.sourceHash;
        delete bundle.body;
        await engine.tick();
        await dispatcher.idle();
        assert.equal(sent.length, 1);

        bundle.body = source.text || 'Zona afectada';
        await engine.tick();
        await dispatcher.idle();
        assert.deepEqual(sent[1], ['es', {title: bundle.title, text: bundle.body, navigation: tap}, true]);
        assert.equal(sent.length, 2, 'the Spanish bundle did not authorize French or English');
        var expiresAt = campaign.deadline;
        now = expiresAt;
        await engine.tick();
        assert.equal(campaign.jobs.filter(j => j.status === 'expired' && j.reason === 'waiting-translation').length, 2);

        // A later warning can be released while waiting. A matching bundle after the release
        // does not reopen that campaign.
        now += 60000;
        var next = Object.assign({}, event, {tmFc: 202609281707, tmSeq: 2, warnStress: 0});
        bundle = null;
        await feed.publish([next], {});
        await engine.pollWarnings();
        await engine.tick();
        await dispatcher.idle();
        var second = Array.from(engine.campaigns.values()).find(c => c.kind === 'warning' && c !== campaign);
        assert(second.jobs.some(j => j.reason === 'waiting-translation'));
        await feed.publish([Object.assign({}, next, {command: 2, tmSeq: 3})], {});
        await engine.pollWarnings();
        var afterRelease = sent.length;
        bundle = {state: 'ready', target: 'es', sourceHash: content.source(next).sourceHash, title: 'Aviso', body: 'Zona'};
        await engine.tick();
        await dispatcher.idle();
        assert.equal(sent.length, afterRelease);
        assert(second.jobs.some(j => j.status === 'cancelled'));
    } finally {
        dispatcher.close();
    }
});

runner.test(
    'warning campaign uses latest matching city, persists completion, and honors release on recovery',
    async function () {
        var s = memory(),
            r = await registry(s),
            now = Date.parse('2026-09-28T08:01:00Z');
        await r.upsert([record(), record({ cityIndex: 1, id: 2 })]);
        await r.settled();
        var sent = [];
        var d = new (feature('dispatcher').Dispatcher)({
            now: function () {
                return now;
            },
            send: async function (p) {
                sent.push(p.record.cityIndex);
            }
        });
        var f = new (feature('warningFeed').Feed)({
            storage: s,
            now: function () {
                return now;
            }
        });
        await f.publish([], { bootstrap: true });
        var E = feature('engine').Engine,
            engine = new E({
                registry: r,
                storage: s,
                dispatcher: d,
                feed: f,
                warnings: true,
                now: function () {
                    return now;
                },
                runtime: {
                    warning: function () {
                        return {};
                    }
                }
            });
        await engine.init();
        var event = { areaCode: '37', warnVar: 2, warnStress: 0, command: 1, tmFc: 202609281701, tmSeq: 1 };
        await f.publish([event], {});
        await engine.pollWarnings();
        await r.upsert([record({ location: { lat: 38, long: 128 } })]);
        await r.settled();
        await engine.tick();
        await d.idle();
        assert.deepEqual(sent, [1]);
        await engine.flush();
        await f.publish([Object.assign({}, event, { command: 2, tmSeq: 2 })], {});
        var recovered = new E({
            registry: r,
            storage: s,
            dispatcher: d,
            feed: f,
            warnings: true,
            now: function () {
                return now;
            },
            runtime: {
                warning: function () {
                    return {};
                }
            }
        });
        await recovered.init();
        await recovered.tick();
        await d.idle();
        assert.equal(sent.length, 1);
        d.close();
    }
);
runner.test('POST collision merges UUID settings even if the token PUT was missed', async function () {
    var r = await registry();
    await r.upsert([record({ uuid: 'a', cityIndex: 1, fcmToken: 'a' })]);
    await r.upsert([record({ uuid: 'b', cityIndex: 2, fcmToken: 'b' })]);
    await r.upsert([record({ uuid: 'a', cityIndex: 0, fcmToken: 'b' })]);
    await r.settled();
    assert.equal(r.find('a').length, 0);
    assert.equal(r.records.size, 3);
    assert(
        Array.from(r.records.values()).every(function (x) {
            return x.fcmToken === 'b';
        })
    );
});
runner.test('cold restore bounds geocoding and fails readiness when resolution fails', async function () {
    var s = memory(),
        r = await registry(s),
        active = 0,
        peak = 0;
    for (var i = 0; i < 24; i++)
        await r.upsert([record({ uuid: 'r' + i, fcmToken: 'r' + i, location: { lat: i, long: 127 } })]);
    await r.settled();
    var restored = await registry(s, async function (loc) {
        active++;
        peak = Math.max(peak, active);
        await new Promise(function (r) {
            setTimeout(r, 5);
        });
        active--;
        return { zones: [String(loc.lat)] };
    });
    assert(restored.ready);
    assert(peak <= 8);
    await assert.rejects(
        registry(s, async function () {
            throw new Error('geocoder down');
        })
    );
});
runner.test('restore retries failed regions without resealing or reopening writes', async function () {
    var store = memory(), initial = await registry(store);
    await initial.upsert([record(), record({ uuid: 'device2', fcmToken: 'token2', location: { lat: 38, long: 127 } })]);
    await initial.settled();
    var retries = 0, healthyCalls = 0;
    var candidate = new (feature('registry').Registry)({
        storage: store,
        resolve: async function (location) {
            if (location.lat === 37) healthyCalls++;
            else if (retries < 3) throw new (feature('errors').RegionError)('unavailable', true);
            return { zones: ['37'] };
        }
    });
    var before = store.writes;
    await candidate.init(async function (unresolved) {
        assert.equal(unresolved, 1);
        assert.equal(candidate.ready, false);
        await assert.rejects(candidate.upsert([record()]), /not ready/);
        retries++;
    });
    assert.equal(retries, 3);
    assert.equal(healthyCalls, 1);
    assert.equal(store.writes - before, 2);
    assert.equal(candidate.ready, true);
    assert.equal(candidate.records.size, 2);
});
runner.test(
    'late region row expands an existing warning without resending old recipients',
    async function () {
        var s = memory(),
            r = await registry(s),
            now = Date.parse('2026-09-28T08:01:00Z'),
            sent = [];
        await r.upsert([
            record({ uuid: 'a', fcmToken: 'a' }),
            record({ uuid: 'b', fcmToken: 'b', location: { lat: 38, long: 128 } })
        ]);
        await r.settled();
        var d = new (feature('dispatcher').Dispatcher)({
            now: function () {
                return now;
            },
            send: async function (p) {
                sent.push(p.record.fcmToken);
            }
        });
        var f = new (feature('warningFeed').Feed)({
            storage: s,
            now: function () {
                return now;
            }
        });
        await f.publish([], { bootstrap: true });
        var e = new (feature('engine').Engine)({
            registry: r,
            storage: s,
            dispatcher: d,
            feed: f,
            warnings: true,
            now: function () {
                return now;
            },
            runtime: {
                warning: function () {
                    return {};
                }
            }
        });
        await e.init();
        var row = { areaCode: '37', warnVar: 2, warnStress: 1, command: 1, tmFc: 202609281701, tmSeq: 1 };
        await f.publish([row], {});
        await e.pollWarnings();
        await e.tick();
        await d.idle();
        await f.publish([Object.assign({}, row, { areaCode: '38' })], {});
        await e.pollWarnings();
        await e.tick();
        await d.idle();
        d.close();
        assert.deepEqual(sent, ['a', 'b']);
    }
);
runner.test('grouped warning waiting jobs honor each zone end in either feed order and after restart', async function () {
    for (var reverse of [false, true]) {
        var storage = memory();
        var r = await registry(storage, async function (loc) {
            var zoneIds = loc.lat === 39 ? ['37', '38'] : [String(loc.lat)];
            return {weatherKey: String(loc.lat), zones: zoneIds};
        });
        await r.upsert([37, 38, 39].map(function (lat) {
            return record({uuid: String(lat), fcmToken: String(lat), lang: 'en', location: {lat: lat, long: 127}});
        }));
        await r.settled();
        var now = Date.parse('2026-09-28T08:00:00Z');
        var ready = false;
        var sent = [];
        var dispatch = new (feature('dispatcher').Dispatcher)({now: () => now,
            send: async function (payload) { sent.push([payload.record.fcmToken, payload.notification.text]); }});
        function boot() {
            return new (feature('engine').Engine)({registry: r, storage: storage, dispatcher: dispatch, warnings: true,
                feed: new (feature('warningFeed').Feed)({storage: storage, now: () => now}), now: () => now,
                runtime: {warning: function (event) { return ready ? {title: 'fixture', text: event.areaCode} : null; }}});
        }
        try {
            var engine = boot();
            await engine.feed.publish([]);
            var a = {areaCode: '37', warnVar: 2, warnStress: 1, command: 1, tmFc: 202609281700, tmSeq: 20,
                allEndTime: 202609281701};
            var b = Object.assign({}, a, {areaCode: '38', allEndTime: 202609281710});
            await engine.feed.publish(reverse ? [b, a] : [a, b]);
            await engine.init();
            await engine.tick();
            await engine.flush();
            assert.deepStrictEqual(sent, []);
            if (!reverse) {
                var previousCampaign = Array.from(engine.campaigns.values()).find(c => c.kind === 'warning');
                var checkpointPath = previousCampaign.path + '/manifest.json';
                var checkpoint = await storage.get(checkpointPath);
                // Emulate an earlier grouped manifest that inherited A's end.
                checkpoint.deadline = Date.parse('2026-09-28T08:01:00Z');
                await storage.put(checkpointPath, checkpoint);
            }
            now += 120000;
            ready = true;
            engine = boot();
            await engine.init();
            await engine.tick();
            await dispatch.idle();
            assert.deepStrictEqual(sent.sort(), [['38', '38'], ['39', '38']], 'feed order ' + reverse);
            assert.strictEqual(Array.from(engine.campaigns.values()).find(c => c.kind === 'warning').deadline,
                Date.parse('2026-09-28T08:05:00Z'));
            now += 180000;
            await r.upsert([record({uuid: 'late', fcmToken: 'late', lang: 'en', location: {lat: 38, long: 127}})]);
            await r.settled();
            await engine.tick();
            await dispatch.idle();
            assert.strictEqual(sent.length, 2);
        } finally { dispatch.close(); }
    }
});
runner.test('overlapping recipients use a ready matching zone in either order and send once', async function () {
    var bundles = feature('warningBundle');
    var source = feature('warningContent').source;
    for (var reverse of [false, true]) {
        var storage = memory();
        var now = Date.parse('2026-09-28T08:01:00Z');
        var feed = new (feature('warningFeed').Feed)({storage: storage, now: () => now});
        var runtime = feature('runtime').createWarning({warningStorage: storage, now: () => now});
        var r = await registry(storage, async function (loc) {
            return {weatherKey: String(loc.lat), zones: loc.lat === 39 ? ['37', '38'] : [String(loc.lat)]};
        });
        await r.upsert([
            record({uuid: 'a', fcmToken: 'a', lang: 'en', location: {lat: 37, long: 127}}),
            record({uuid: 'b', fcmToken: 'b', lang: 'en', location: {lat: 38, long: 127}}),
            record({uuid: 'both', fcmToken: 'both', lang: 'en', location: {lat: 39, long: 127}}),
            record({uuid: 'split', fcmToken: 'split', lang: 'en', location: {lat: 37, long: 127}}),
            record({uuid: 'split', fcmToken: 'split', cityIndex: 1, lang: 'en', location: {lat: 38, long: 127}}),
            record({uuid: 'other-language', fcmToken: 'other-language', lang: 'fr', location: {lat: 39, long: 127}})
        ]);
        await r.settled();
        var sent = [];
        var dispatch = new (feature('dispatcher').Dispatcher)({now: () => now,
            send: async function (payload) { sent.push([payload.record.fcmToken, payload.notification.text]); }});
        var engine = new (feature('engine').Engine)({registry: r, storage: storage, dispatcher: dispatch, warnings: true,
            feed: feed, runtime: runtime, now: () => now});
        try {
            await feed.publish([]);
            var a = {areaCode: '37', areaName: '구역 가', warnVar: 2, warnStress: 1, command: 1,
                tmFc: 202609281700, tmSeq: 20};
            var b = Object.assign({}, a, {areaCode: '38', areaName: '구역 나'});
            await feed.publish(reverse ? [b, a] : [a, b]);
            await engine.init();
            await engine.tick();
            assert.deepStrictEqual(sent, []);

            var items = await feed.read();
            var associations = [];
            for (var area of ['38', '37']) {
                var item = items.find(row => row.event.areaCode === area);
                var original = source(item.event);
                var saved = bundles.fromResult(original, 'en', ['Warning: Heavy rain', bundles.area]);
                await storage.put('warning-feed/translations/bundles/' + saved.bundleId + '.json', saved);
                associations.push({eventId: item.id, sourceHash: original.sourceHash, target: 'en',
                    bundleId: saved.bundleId, expiresAt: now + 60000});
                await storage.put('warning-feed/translations/head.json', {schemaVersion: 1, entries: associations});
                await runtime.pollWarningReadiness();
                await engine.tick();
                await dispatch.idle();
                var expected = [['b', '구역 나'], ['both', '구역 나'], ['split', '구역 나']];
                if (area === '37') expected.unshift(['a', '구역 가']);
                assert.deepStrictEqual(sent.slice().sort(), expected, 'feed reversed ' + reverse + ', ready zone ' + area);
            }
        } finally { dispatch.close(); }
    }
});
async function preparedZoneRecovery(options) {
    var bundles = feature('warningBundle');
    var source = feature('warningContent').source;
    var storage = memory();
    var now = Date.parse('2026-09-28T08:00:10Z');
    var r = await registry(storage);
    await r.upsert([
        record({uuid: 'split', fcmToken: 'split', lang: 'en', location: {lat: 37, long: 127}}),
        record({uuid: 'split', fcmToken: 'split', cityIndex: 1, lang: 'en', location: {lat: 38, long: 127}}),
        record({uuid: 'split', fcmToken: 'split', cityIndex: 2, lang: 'fr', location: {lat: 37, long: 127}}),
        record({uuid: 'control', fcmToken: 'control', lang: 'fr', location: {lat: 37, long: 127}})
    ]);
    await r.settled();
    var feed = new (feature('warningFeed').Feed)({storage: storage, now: () => now});
    await feed.publish([]);
    var a = {areaCode: '37', areaName: '구역 가', warnVar: 2, warnStress: 1, command: 1,
        tmFc: 202609281700, tmSeq: 21, allEndTime: 202609281704};
    var b = Object.assign({}, a, {areaCode: '38', areaName: '구역 나', allEndTime: 202609281701});
    await feed.publish(options.reverse ? [b, a] : [a, b]);
    var items = await feed.read();
    var entries = [];
    var titles = {en: 'Warning: Heavy rain', fr: 'Alerte : Fortes pluies'};
    async function ready(area, target) {
        var item = items.find(row => row.event.areaCode === area);
        var original = source(item.event);
        var saved = bundles.fromResult(original, target, [titles[target], bundles.area]);
        entries.push({eventId: item.id, bundleId: saved.bundleId, sourceHash: original.sourceHash,
            target: target, expiresAt: now + 120000});
        await storage.put('warning-feed/translations/bundles/' + saved.bundleId + '.json', saved);
        await storage.put('warning-feed/translations/head.json', {schemaVersion: 1, entries: entries});
    }
    await ready('38', 'en');
    var targets = [];
    var tapEnds = [];
    var sent = [];
    var entered;
    var release;
    var started = new Promise(resolve => { entered = resolve; });
    var heldAuth = new Promise(resolve => { release = resolve; });
    var d;
    async function boot(block) {
        var runtime = feature('runtime').createWarning({warningStorage: storage, now: () => now});
        runtime.authorize = async function () {
            if (block) { entered(); await heldAuth; }
            return {projectId: 'fixture', token: 'fixture'};
        };
        d = new (feature('dispatcher').Dispatcher)({now: () => now, send: async function (payload) {
            sent.push([payload.record.fcmToken, payload.record.cityIndex, payload.notification.title, payload.notification.text]);
            targets.push(payload.notification.navigation && payload.notification.navigation.areaCode);
            tapEnds.push(payload.notification.navigation && payload.notification.navigation.endTime);
        }});
        var engine = new (feature('engine').Engine)({registry: r, storage: storage, dispatcher: d,
            warnings: true, feed: new (feature('warningFeed').Feed)({storage: storage, now: () => now}),
            runtime: runtime, now: () => now});
        await engine.init();
        await runtime.pollWarningReadiness();
        return engine;
    }
    var endpoint = feature('registry').hash(['todayWeather', 'split']);
    function campaign(engine) { return Array.from(engine.campaigns.values()).find(c => c.kind === 'warning'); }
    function job(engine) { return campaign(engine).jobs.find(entry => entry.endpoint === endpoint); }
    try {
        var engine = await boot(true);
        await engine.tick();
        await started;
        if (options.inflight) {
            await engine.flush();
            var partPath = campaign(engine).path + '/parts/0.json';
            var part = await storage.get(partPath);
            assert.strictEqual(part.find(entry => entry.endpoint === endpoint).status, 'sending');
            assert.strictEqual(part.find(entry => entry.endpoint === endpoint).warningCatalog, 'en');
            if (options.legacy) {
                var legacy = require('./fixtures/warning-legacy-sending-checkpoints.json').snapshots.find(entry =>
                    entry.reverse === options.reverse);
                assert.strictEqual(legacy.manifest.path, campaign(engine).path);
                await storage.put(legacy.manifest.path + '/manifest.json', legacy.manifest);
                await storage.put(partPath, legacy.part);
            }
            if (options.snapshots) {
                // server1 0.10.x wrote the same per-zone events as `zoneSnapshots`.
                var saved = await storage.get(campaign(engine).path + '/manifest.json');
                saved.event.zoneSnapshots = saved.event.zoneEvents;
                delete saved.event.zoneEvents;
                await storage.put(saved.path + '/manifest.json', saved);
            }
            d.close();
            release();
            if (options.removePreferred || options.removeEnglish) {
                await r.remove({fcmToken: 'split', cityIndex: 1, id: 1});
                if (options.removeEnglish) await r.remove({fcmToken: 'split', cityIndex: 0, id: 1});
                await r.settled();
            }
        }
        now = Date.parse('2026-09-28T08:01:05Z');
        await ready('37', 'fr');
        if (options.englishReady) await ready('37', 'en');
        if (!options.inflight) {
            await engine.runtime.pollWarningReadiness();
            release();
            await d.idle();
            await engine.flush();
            d.close();
        }
        // DR-7: the live job spans the endpoint's same-catalog places, so a ready zone of another saved place is
        // delivered in the running process. A checkpointed in-flight job still waits for the restart.
        var live = !options.inflight && options.englishReady ? [['split', 0, titles.en, '구역 가']] : [];
        assert.deepStrictEqual(sent, live, 'expired B never reaches transport');
        assert.deepStrictEqual(targets, live.map(function () { return '37'; }), 'no tap opens area 38');

        var expected = [['control', 0, titles.fr, '구역 가']];
        var sendsEnglish = options.englishReady && !options.removeEnglish;
        if (sendsEnglish) expected.push(['split', 0, titles.en, '구역 가']);
        for (var restart = 0; restart < 2; restart++) {
            engine = await boot(false);
            await engine.tick();
            await d.idle();
            assert.deepStrictEqual(sent.slice().sort(), expected, JSON.stringify(options));
            assert.strictEqual(job(engine).status, sendsEnglish ? 'accepted' : 'pending');
            assert(targets.length > 0 && targets.every(code => code === '37'), 'each tap opens the zone whose text was sent');
            assert(tapEnds.every(end => end === '202609281704'), 'each tap carries that zone\'s own end');
            assert.strictEqual(sent.filter(entry => entry[0] === 'split').length, sendsEnglish ? 1 : 0,
                'the split endpoint is submitted at most once across restarts');
            assert.strictEqual(campaign(engine).event.zoneSnapshots, undefined);
            await engine.flush();
            if (restart === 0) d.close();
        }
        if (!sendsEnglish) {
            now = Date.parse('2026-09-28T08:04:59Z');
            await engine.tick();
            assert.strictEqual(job(engine).status, 'pending', 'English waits until the original cutoff');
            if (options.removeEnglish && options.legacy) assert.strictEqual(job(engine).reason, 'waiting-catalog');
            else if (!options.removeEnglish) assert.strictEqual(job(engine).reason, 'waiting-translation');
            now += 1000;
            await engine.tick();
            assert.strictEqual(job(engine).status, 'expired');
            assert.deepStrictEqual(sent, expected);
        }
    } finally { release(); if (d) d.close(); }
}
runner.test('prepared zone expiry reselects an eligible same-token place across checkpoint recovery', async function () {
    for (var reverse of [false, true]) await preparedZoneRecovery({reverse: reverse, englishReady: true});
});
runner.test('in-flight warning checkpoints preserve the selected catalog through repeated restarts', async function () {
    for (var reverse of [false, true]) {
        for (var englishReady of [true, false]) {
            for (var legacy of [false, true]) {
                await preparedZoneRecovery({reverse: reverse, inflight: true, englishReady: englishReady, legacy: legacy});
            }
            await preparedZoneRecovery({reverse: reverse, inflight: true, englishReady: englishReady, removePreferred: true});
            await preparedZoneRecovery({reverse: reverse, inflight: true, englishReady: englishReady, snapshots: true});
        }
    }
});
runner.test('a surviving French place alone does not determine the lost catalog of a legacy job', async function () {
    for (var reverse of [false, true]) {
        for (var legacy of [true, false]) {
            await preparedZoneRecovery({reverse: reverse, inflight: true, englishReady: true, legacy: legacy, removeEnglish: true});
        }
    }
});
runner.test('review R2: continuing backfill does not reset the durable feed baseline', async function () {
    var f = new (feature('warningFeed').Feed)({
        storage: memory(),
        now: function () {
            return Date.parse('2026-09-28T08:01:00Z');
        }
    });
    await f.publish([], { bootstrap: true });
    await f.publish(
        [{ areaCode: '37', warnVar: 2, warnStress: 1, command: 1, tmFc: 202609281701, tmSeq: 1 }],
        { bootstrap: true }
    );
    assert.equal(
        (await f.read()).filter(function (x) {
            return x.notify;
        }).length,
        1
    );
});
runner.test(
    'review R3: project cooldown also holds fresh queued work and other projects proceed',
    async function () {
        var now = 0,
            calls = [];
        var d = new (feature('dispatcher').Dispatcher)({
            concurrency: 1,
            rate: 100,
            retryFloorMs: 0,
            now: function () {
                return now;
            },
            send: async function (p) {
                calls.push(p.project);
                if (p.project === 'limited') {
                    var e = new Error('quota');
                    e.statusCode = 429;
                    e.retryAfterMs = 500;
                    throw e;
                }
            }
        });
        try {
            d.enqueue({ project: 'limited', deadline: 100 }); // expires instead of retry; still cool down project
            await new Promise(function (r) {
                setTimeout(r, 25);
            });
            d.enqueue({ project: 'limited' });
            d.enqueue({ project: 'other' });
            await new Promise(function (r) {
                setTimeout(r, 30);
            });
            assert.deepEqual(calls, ['limited', 'other']);
            now = 501;
            await new Promise(function (r) {
                setTimeout(r, 30);
            });
            assert.equal(
                calls.filter(function (x) {
                    return x === 'limited';
                }).length,
                2
            );
        } finally {
            d.close();
        }
    }
);
runner.test('review R5: sustained warnings cannot consume normal project token reserve', async function () {
    var now = 0,
        d = new (feature('dispatcher').Dispatcher)({
            rate: 100,
            now: function () {
                return now;
            }
        });
    try {
        for (var step = 0; step < 10; step++) {
            now += 100;
            var warnings = 0;
            while (d.budget('project', 'warning') === true) warnings++;
            assert(warnings > 0);
            assert.equal(d.budget('project', 'normal'), true, 'normal rate share survives warning pressure');
        }
    } finally {
        d.close();
    }
});
runner.test(
    'review R1: uncertain registration remains fenced even when immediate GET reads old data',
    async function () {
        var s = memory(),
            r = await registry(s);
        await r.upsert([record()]);
        await r.settled();
        var ref = Array.from(r.records.keys())[0];
        s.put = async function () {
            throw new Error('timeout');
        };
        await assert.rejects(r.upsert([record({ location: { lat: 38, long: 128 } })]));
        assert.equal(r.get(ref), null, 'old read is not proof that the timed-out write cannot arrive later');
    }
);

runner.test(
    'review R5: warning backlog leaves normal admission even with one physical slot',
    async function () {
        var sent = [],
            d = new (feature('dispatcher').Dispatcher)({
                concurrency: 1,
                rate: 100,
                send: async function (p) {
                    sent.push(p.priority);
                }
            });
        try {
            for (var i = 0; i < 30; i++) d.enqueue({ priority: 'warning' });
            var normal = d.enqueue({ priority: 'normal' });
            var result = await Promise.race([
                normal,
                new Promise(function (r) {
                    setTimeout(function () {
                        r({ status: 'timeout' });
                    }, 150);
                })
            ]);
            assert.equal(result.status, 'accepted');
            assert(sent.indexOf('normal') < 10, 'normal is admitted while warnings remain queued');
        } finally {
            d.close();
        }
    }
);
async function reviewConditional(runtime) {
    var s = memory(),
        r = await registry(s);
    await r.upsert([record()]);
    await r.settled();
    var e = new (feature('engine').Engine)({
        storage: s,
        registry: r,
        runtime: runtime,
        now: function () {
            return Date.parse('2026-09-28T08:01:00Z');
        }
    });
    return { r: r, e: e, ref: Array.from(r.records.keys())[0] };
}
runner.test(
    'review R4: no-send conditional result cannot write state after position changes',
    async function () {
        var release,
            x = await reviewConditional({
                conditional: function () {
                    return new Promise(function (r) {
                        release = r;
                    });
                }
            });
        var work = x.e.prepare({ kind: 'conditional' }, {}, x.r.get(x.ref));
        await x.r.upsert([record({ location: { lat: 38, long: 128 } })]);
        await x.r.settled();
        release({ state: { precipAlerts: { lastState: 1, pushTime: new Date() } }, notification: null });
        await work;
        assert.equal(x.e.state[x.ref], undefined);
    }
);
runner.test(
    'review R4: accepted old-generation send cannot checkpoint onto rotated token',
    async function () {
        var release,
            handed = false;
        var x = await reviewConditional({
            conditional: async function () {
                return {
                    state: { precipAlerts: { lastState: 1, pushTime: new Date() } },
                    notification: { title: 'old' }
                };
            }
        });
        var d = new (feature('dispatcher').Dispatcher)({
            now: x.e.now,
            send: function () {
                handed = true;
                return new Promise(function (r) {
                    release = r;
                });
            }
        });
        x.e.dispatcher = d;
        var c = {
            kind: 'conditional',
            id: 'review',
            deadline: x.e.now() + 300000,
            jobs: [{ ref: x.ref, status: 'pending' }],
            inflight: new Set()
        };
        try {
            await x.e.admit(c);
            for (var i = 0; i < 100 && !handed; i++)
                await new Promise(function (r) {
                    setTimeout(r, 5);
                });
            assert(handed, 'send must reach the transport');
            await x.r.rotate('token1', 'new-token');
            await x.r.settled();
            release();
            await d.idle();
            assert.equal(x.e.state[x.ref], undefined);
        } finally {
            if (release) release();
            d.close();
        }
    }
);

// #2613 A1 correction (S10, S11). The real Engine, Dispatcher, Feed and Registry run on virtual time: the
// dispatcher's timers fire in step with the test clock and the retry jitter is zero (DR-9). Times are milliseconds
// from 08:00:00Z, the instant zone 37 ("A") ends 60 s later. Zone 38 is "B".
var LIVE_ORIGIN = Date.parse('2026-09-28T08:00:00Z');
function virtualClock(lead) {
    var now = LIVE_ORIGIN + (lead || 0), order = 0, pending = [], random = Math.random, owners = [];
    Math.random = function () { return 0; };
    function settle() { return new Promise(function (resolve) { setImmediate(resolve); }); }
    return {
        now: function () { return now; },
        elapsed: function () { return now - LIVE_ORIGIN; },
        settle: settle,
        dispatcher: function (options) {
            var d = new (feature('dispatcher').Dispatcher)(Object.assign({now: function () { return now; }}, options));
            d.later = function (fn, ms) {
                var timer = {at: now + ms, order: order++, fn: fn, owner: d};
                pending.push(timer);
                d.timers.add(timer);
                return timer;
            };
            owners.push(d);
            return d;
        },
        // Fires every due timer in order up to `elapsed`; promise work settles after each one.
        to: async function (elapsed) {
            var target = LIVE_ORIGIN + elapsed;
            for (;;) {
                await settle();
                pending = pending.filter(function (t) { return t.owner.timers.has(t); });
                var next = null;
                pending.forEach(function (t) {
                    if (t.at <= target && (!next || t.at < next.at || (t.at === next.at && t.order < next.order))) next = t;
                });
                if (!next) break;
                now = Math.max(now, next.at);
                pending.splice(pending.indexOf(next), 1);
                next.owner.timers.delete(next);
                next.fn();
            }
            now = Math.max(now, target);
            await settle();
        },
        restore: function () {
            Math.random = random;
            owners.forEach(function (d) { d.close(); });
        }
    };
}
function splitPlaces(lang, extra) {
    return [record({uuid: 'split', fcmToken: 'split', lang: lang || 'en', location: {lat: 37, long: 127}}),
        record({uuid: 'split', fcmToken: 'split', cityIndex: 1, lang: lang || 'en', location: {lat: 38, long: 127}})]
        .concat(extra || []);
}
async function liveWarning(options) {
    options = options || {};
    var clock = virtualClock(options.observed);
    var storage = memory();
    var r = await registry(storage, async function (loc) {
        return {weatherKey: String(loc.lat), zones: loc.lat === 39 ? ['37', '38'] : [String(loc.lat)]};
    });
    await r.upsert(options.records ||
        [record({uuid: '39', fcmToken: '39', lang: options.lang || 'en', location: {lat: 39, long: 127}})]);
    await r.settled();
    var language = require('../../lib/i18n/locale').fromPush;
    var ready = new Set(options.ready || ['en/37', 'en/38']);
    var titles = new Map();
    var counts = {warning: 0, refs: 0};
    var open, held = options.hold && new Promise(function (resolve) { open = resolve; });
    // Readiness is an in-memory answer for one catalog and zone, as in production.
    var runtime = {warning: function (event, row) {
        counts.warning++;
        var key = language(row).language + '/' + event.areaCode;
        return ready.has(key) ? {title: titles.get(key) || 'fixture', text: key} : null;
    }};
    if (held) runtime.authorize = async function () { await held; return {projectId: 'todayWeather', token: 'fixture'}; };
    var sent = [];
    var d = clock.dispatcher({retryFloorMs: 11000, send: async function (payload) {
        var target = payload.notification.navigation || {};
        sent.push({at: clock.elapsed(), token: payload.record.fcmToken, city: payload.record.cityIndex,
            title: payload.notification.title, text: payload.notification.text, area: target.areaCode,
            end: target.endTime});
        var error = options.fail && options.fail(sent.length, payload);
        if (error) throw Object.assign(new Error('fixture transport'), error);
    }});
    var feed = new (feature('warningFeed').Feed)({storage: storage, now: clock.now});
    var engine = new (feature('engine').Engine)({registry: r, storage: storage, dispatcher: d, warnings: true,
        feed: feed, runtime: runtime, now: clock.now});
    var warningRefs = r.warningRefs;
    r.warningRefs = function () { counts.refs++; return warningRefs.apply(r, arguments); };
    var ends = Object.assign({37: 202609281701, 38: 202609281710}, options.ends);
    function row(area, extra) {
        return Object.assign({areaCode: area, warnVar: 2, warnStress: 1, command: 1,
            tmFc: options.tmFc || 202609281700, tmSeq: 20, allEndTime: ends[area]}, extra);
    }
    await feed.publish([]);
    var rows = (options.zones || ['37', '38']).map(function (area) { return row(area, options.rows && options.rows[area]); });
    await feed.publish(options.reverse ? rows.reverse() : rows);
    await engine.init();
    if (options.cooldown) {
        d.budget('todayWeather', 'warning');
        d.projects.get('todayWeather').cooldownUntil = LIVE_ORIGIN + options.cooldown;
    }
    var x = {
        clock: clock, engine: engine, d: d, r: r, storage: storage, sent: sent, ready: ready, titles: titles,
        counts: counts, row: row,
        release: function () { if (open) open(); },
        publish: async function (list) { await feed.publish(list); await engine.pollWarnings(); },
        cancel: function (area) { return x.publish([row(area, {command: 2, tmSeq: 21})]); },
        campaign: function () { return Array.from(engine.campaigns.values()).find(function (c) { return c.kind === 'warning'; }); },
        job: function () { return x.campaign().jobs[0]; },
        place: function (cityIndex) {
            return Array.from(r.records.values()).find(function (entry) { return entry.cityIndex === cityIndex; });
        },
        // Production cadence: the dispatcher's own timers and an engine tick every half second.
        to: async function (elapsed) {
            for (var t = Math.min(elapsed, Math.ceil((clock.elapsed() + 1) / 500) * 500); ; t = Math.min(elapsed, t + 500)) {
                await clock.to(t);
                await engine.tick();
                await clock.settle();
                if (t >= elapsed) break;
            }
        },
        close: function () { x.release(); clock.restore(); }
    };
    return x;
}
// B's end below one minute resolution comes from its observation cutoff: published at 16:57 KST and observed
// `end - 300 s` before the origin, within the feed's one minute tolerance.
function endingAt(end, options) {
    return Object.assign({tmFc: 202609281657, observed: end - 300000, hold: true}, options);
}
function zoneB(entry) { return {text: entry.text, area: entry.area, end: entry.end}; }
var liveB = {text: 'en/38', area: '38', end: '202609281710'};
function assertZoneEnds(x, endA) {
    x.sent.forEach(function (entry) {
        assert(entry.area === entry.text.split('/')[1], 'the tap opens the zone whose text was sent');
        assert(entry.area !== '37' || entry.at < (endA || 60000), 'zone A is never submitted at or after its end');
    });
}
runner.test('S10: a zone released in the queue hands the job to a live zone beyond the first end', async function () {
    assert.strictEqual(new (feature('dispatcher').Dispatcher)({}).retryFloor, 10000, 'production retry floor');
    var random = Math.random;
    for (var reverse of [false, true]) {
        var x = await liveWarning({reverse: reverse, cooldown: 75000});
        try {
            await x.to(15000);
            await x.cancel('37');
            await x.to(60000);
            assert.deepStrictEqual(x.sent, [], 'the project cooldown holds the queue');
            assert.strictEqual(x.job().status, 'sending', 'A\'s end leaves a job with a live zone queued, order ' + reverse);
            await x.to(76000);
            assert.strictEqual(x.sent.length, 1, 'B is delivered after the cooldown, order ' + reverse);
            assert.deepStrictEqual(zoneB(x.sent[0]), liveB);
            assert(x.sent[0].at >= 75000, 'not before the cooldown ends');
            assert.strictEqual(x.job().status, 'accepted');
            await x.to(300000);
            assert.strictEqual(x.sent.length, 1, 'one acceptance in the campaign');
        } finally { x.close(); }
    }
    assert.strictEqual(Math.random, random, 'the jitter override is restored');
});
runner.test('S10: authorization finishing after the first end sends the zone the guard chose', async function () {
    // `early`: A is released before the worker's first guard, so the guard is on B while authorization is pending.
    for (var early of [false, true]) {
        for (var reverse of [false, true]) {
            var x = await liveWarning({reverse: reverse, hold: true});
            try {
                await x.engine.tick();
                if (early) await x.cancel('37');
                await x.to(55000);
                if (!early) await x.cancel('37');
                await x.clock.to(60030);
                x.release();
                await x.to(61000);
                assert.strictEqual(x.sent.length, 1, 'B is delivered, released early ' + early + ', order ' + reverse);
                assert.deepStrictEqual(zoneB(x.sent[0]), liveB);
                assert(x.sent[0].at >= 60030);
                await x.to(300000);
                assert.strictEqual(x.sent.length, 1);
                assert.strictEqual(x.job().status, 'accepted');
            } finally { x.close(); }
        }
    }
});
function retryCases(ends, check) {
    return async function () {
        for (var end of ends) {
            for (var places of [false, true]) {
                for (var reverse of [false, true]) {
                    var x = await liveWarning(endingAt(end, {reverse: reverse, records: places ? splitPlaces() : undefined,
                        fail: check.fail}));
                    var label = JSON.stringify({end: end, places: places, reverse: reverse});
                    try {
                        await x.engine.tick();
                        await x.to(55000);
                        x.release();
                        await x.to(120000);
                        assert.strictEqual(x.sent[0].at, 55000, label);
                        assertZoneEnds(x);
                        check.verify(x, end, places, label);
                    } finally { x.close(); }
                }
            }
        }
    };
}
runner.test('S11: a 503 at 55 s is retried no earlier than 66 s and only while a zone or place is live',
    retryCases([65000, 66000, 90000], {
        fail: function (n) { return n === 1 ? {statusCode: 503} : null; },
        verify: function (x, end, places, label) {
            if (end <= 66000) {
                assert.strictEqual(x.sent.length, 1, 'a retry at or after the last end is not made ' + label);
                assert.strictEqual(x.job().status, 'expired', label);
                return;
            }
            assert.strictEqual(x.sent.length, 2, 'attempt two reaches the live zone ' + label);
            assert(x.sent[1].at >= 66000 && x.sent[1].at < end, 'at or after the earliest retry ' + label);
            assert.deepStrictEqual(zoneB(x.sent[1]), liveB, label);
            if (places) assert.strictEqual(x.sent[1].city, 1, 'the saved place of the live zone ' + label);
            assert.strictEqual(x.job().status, 'accepted', label);
        }
    }));
runner.test('S11: a 429 honors Retry-After across zones and places', retryCases([85000, 90000], {
    fail: function (n) { return n === 1 ? {statusCode: 429, retryAfterMs: 30000} : null; },
    verify: function (x, end, places, label) {
        if (end === 85000) {
            assert.strictEqual(x.sent.length, 1, 'Retry-After ends at the cutoff ' + label);
            assert.strictEqual(x.job().status, 'expired', label);
            return;
        }
        assert.strictEqual(x.sent.length, 2, label);
        assert(x.sent[1].at >= 85000 && x.sent[1].at < end, 'not before Retry-After ' + label);
        assert.deepStrictEqual(zoneB(x.sent[1]), liveB, label);
        assert.strictEqual(x.job().status, 'accepted', label);
    }
}));
runner.test('S11: zone and place switches share five submissions and one backoff', async function () {
    var nominal = [55000, 66000, 88000, 132000, 220000];
    for (var places of [false, true]) {
        for (var reverse of [false, true]) {
            var x = await liveWarning({reverse: reverse, hold: true, records: places ? splitPlaces() : undefined,
                ends: places ? {37: 202609281710} : undefined,
                fail: function (n, payload) {
                    // Each failed submission revokes the place just used, so every retry has to change place.
                    if (places) [0, 1].forEach(function (cityIndex) {
                        var entry = x.place(cityIndex);
                        x.engine.setState(entry.ref, cityIndex === payload.record.cityIndex
                            ? {disabled: true, generation: entry.generation} : {});
                    });
                    return {statusCode: 503};
                }});
            var label = JSON.stringify({places: places, reverse: reverse});
            try {
                await x.engine.tick();
                await x.to(55000);
                x.release();
                await x.to(300000);
                assert.strictEqual(x.sent.length, 5, 'five submissions for the endpoint ' + label);
                x.sent.forEach(function (entry, index) {
                    assert(entry.at >= nominal[index] && entry.at < nominal[index] + 100,
                        'submission ' + (index + 1) + ' at ' + entry.at + ' ' + label);
                    if (places && index) assert.notStrictEqual(entry.city, x.sent[index - 1].city, 'changed place ' + label);
                });
                assertZoneEnds(x, places ? 300000 : 60000);
                assert.strictEqual(x.job().status, 'failed', label);
            } finally { x.close(); }
        }
    }
});
runner.test('S11: saved places with the same end do not take turns after a 503', async function () {
    for (var reverse of [false, true]) {
        var x = await liveWarning({reverse: reverse, hold: true, records: splitPlaces(), ends: {38: 202609281701},
            fail: function () { return {statusCode: 503}; }});
        try {
            await x.engine.tick();
            await x.to(55000);
            x.release();
            await x.to(300000);
            assert.strictEqual(x.sent.length, 1, 'one submission, order ' + reverse);
            assert.strictEqual(x.job().status, 'expired');
        } finally { x.close(); }
    }
});
runner.test('S11: waiting for a translation keeps the attempt count and never borrows another catalog', async function () {
    for (var places of [false, true]) {
        for (var late of [false, true]) {
            var x = await liveWarning({hold: true, lang: 'fr', ready: ['fr/37', 'en/38', 'ko/38'],
                records: places ? splitPlaces('fr') : undefined,
                fail: function (n) { return n <= 2 ? {statusCode: 503} : null; }});
            var label = JSON.stringify({places: places, late: late});
            try {
                await x.engine.tick();
                await x.to(55000);
                x.release();
                await x.to(late ? 300000 : 100000);
                assert.deepStrictEqual(x.sent.map(function (entry) { return entry.text; }), ['fr/37'],
                    'no submission while B has no French bundle ' + label);
                if (!late) assert.strictEqual(x.job().reason, 'waiting-translation', label);
                x.ready.add('fr/38');
                await x.to(late ? 310000 : 300000);
                assertZoneEnds(x);
                if (late) {
                    assert.strictEqual(x.sent.length, 1, 'a bundle at the campaign cutoff is too late ' + label);
                    assert.strictEqual(x.job().status, 'expired', label);
                    continue;
                }
                assert.deepStrictEqual(x.sent.map(function (entry) { return entry.text; }), ['fr/37', 'fr/38', 'fr/38'], label);
                assert(x.sent[1].at >= 100000 && x.sent[1].at <= 101000, label);
                assert(x.sent[2].at >= x.sent[1].at + 22000, 'the second backoff follows the second attempt ' + label);
                assert.strictEqual(x.job().status, 'accepted', label);
            } finally { x.close(); }
        }
    }
});
runner.test('S10, S11: no live authorized zone means no submission', async function () {
    var x = await liveWarning({cooldown: 75000});
    try {
        await x.to(15000);
        await x.cancel('37');
        await x.to(20000);
        await x.cancel('38');
        await x.to(300000);
        assert.deepStrictEqual(x.sent, [], 'both zones released during the cooldown');
        assert.notStrictEqual(x.job().status, 'accepted');
    } finally { x.close(); }

    x = await liveWarning({hold: true});
    try {
        await x.engine.tick();
        await x.cancel('37');
        await x.to(30000);
        await x.cancel('38');
        x.release();
        await x.to(300000);
        assert.deepStrictEqual(x.sent, [], 'B released after authorization began and before the final guard');
    } finally { x.close(); }

    // The selected zone is released and the replacement ends before the queue opens.
    x = await liveWarning({reverse: true, cooldown: 76000});
    try {
        await x.to(15000);
        await x.cancel('38');
        await x.to(300000);
        assert.deepStrictEqual(x.sent, [], 'a later queue time does not extend the shorter zone');
    } finally { x.close(); }

    x = await liveWarning({hold: true, fail: function () { return {code: 'transport-timeout-ambiguous'}; }});
    try {
        await x.engine.tick();
        await x.to(55000);
        x.release();
        await x.to(300000);
        assert.strictEqual(x.sent.length, 1, 'an ambiguous outcome is not sent again to another zone');
        assert.strictEqual(x.job().status, 'failed');
    } finally { x.close(); }

    // A place and both zones outlive the first place's zone, and the queue opens only when all have ended.
    x = await liveWarning({cooldown: 120000, zones: ['37', '38', '40'], ends: {38: 202609281702, 40: 202609281702},
        records: [record({uuid: 'multi', fcmToken: 'multi', lang: 'en', location: {lat: 39, long: 127}}),
            record({uuid: 'multi', fcmToken: 'multi', cityIndex: 1, lang: 'en', location: {lat: 40, long: 127}})],
        ready: ['en/37', 'en/38', 'en/40']});
    try {
        await x.to(300000);
        assert.deepStrictEqual(x.sent, [], 'every zone ended with the cooldown');
        assert.strictEqual(x.job().status, 'expired');
    } finally { x.close(); }
});
runner.test('S11: a revoked, removed or other-language place is not a fallback', async function () {
    for (var removed of [false, true]) {
        var x = await liveWarning({hold: true, ready: ['en/37', 'en/38', 'fr/38'],
            records: splitPlaces('en', [record({uuid: 'split', fcmToken: 'split', cityIndex: 2, lang: 'fr',
                location: {lat: 38, long: 127}})]),
            fail: function (n) { return n === 1 ? {statusCode: 503} : null; }});
        try {
            var other = x.place(1);
            if (!removed) x.engine.setState(other.ref, {disabled: true, generation: other.generation});
            await x.engine.tick();
            await x.to(30000);
            if (removed) {
                await x.r.remove({fcmToken: 'split', cityIndex: 1, id: 1});
                await x.r.settled();
            }
            await x.to(55000);
            x.release();
            await x.to(300000);
            assert.deepStrictEqual(x.sent.map(function (entry) { return entry.text; }), ['en/37'], 'removed ' + removed);
            assert.strictEqual(x.job().status, 'expired');
        } finally { x.close(); }
    }
});
runner.test('S11: the queue deadline reads no readiness and scans no registrations', async function () {
    var x = await liveWarning({cooldown: 75000});
    try {
        await x.to(1000);
        var queued = Array.from(x.d.items)[0].job;
        var before = Object.assign({}, x.counts);
        for (var i = 0; i < 1000; i++) assert.strictEqual(queued.deadline, LIVE_ORIGIN + 300000);
        assert.deepStrictEqual(x.counts, before, 'reading the deadline');
        await x.clock.to(59000);
        assert.deepStrictEqual(x.counts, before, 'a rate-limited queue repeats no readiness read or registration scan');
        await x.clock.to(61000);
        assert.deepStrictEqual(x.counts, {refs: before.refs, warning: before.warning + 1},
            'A ended at 60 s: one read chooses its replacement');
        await x.clock.to(74000);
        assert.deepStrictEqual(x.counts, {refs: before.refs, warning: before.warning + 1},
            'the queue keeps polling without further reads');
        assert.strictEqual(x.job().status, 'sending');
        await x.clock.to(76000);
        assert.deepStrictEqual(x.sent.map(function (entry) { return [entry.at, entry.area]; }), [[75000, '38']]);
        assert.deepStrictEqual(x.counts, {refs: before.refs, warning: before.warning + 2},
            'one more readiness read, at the submission');
    } finally { x.close(); }
});
runner.test('S10: a bundle withdrawn or replaced during a sub-second authorization is not sent as it was', async function () {
    for (var change of ['withdrawn', 'replaced']) {
        var x = await liveWarning({hold: true, zones: ['37']});
        try {
            await x.engine.tick();
            await x.clock.to(200);
            if (change === 'withdrawn') x.ready.delete('en/37');
            else x.titles.set('en/37', 'revised');
            await x.clock.to(500);
            x.release();
            await x.clock.to(600);
            if (change === 'withdrawn') {
                assert.deepStrictEqual(x.sent, [], 'the admitted notice is not sent after its bundle is gone');
                await x.to(1000);
                assert.strictEqual(x.job().status, 'pending');
                assert.strictEqual(x.job().reason, 'waiting-translation');
                continue;
            }
            assert.deepStrictEqual(x.sent.map(function (entry) { return [entry.at, entry.title, entry.text, entry.area]; }),
                [[500, 'revised', 'en/37', '37']], 'the submission carries the bundle of that instant');
            await x.to(300000);
            assert.strictEqual(x.sent.length, 1, 'one dispatch');
        } finally { x.close(); }
    }
});
runner.test('S10: a notice that lapses before submission is not sent', async function () {
    for (var cooldown of [0, 75000]) {
        var x = await liveWarning({hold: !cooldown, cooldown: cooldown});
        try {
            await x.engine.tick();
            await x.to(15000);
            x.ready.clear();
            await x.to(60000);
            x.release();
            await x.to(80000);
            assert.deepStrictEqual(x.sent, [], 'neither zone has a notice, cooldown ' + cooldown);
            assert.strictEqual(x.job().reason, 'waiting-translation');
            x.ready.add('en/38');
            await x.to(300000);
            assert.deepStrictEqual(x.sent.map(zoneB), [liveB], 'B is sent once its notice returns');
        } finally { x.close(); }
    }
});
runner.test('S10: a zone first published after the job expired does not revive it (DR-8)', async function () {
    var x = await liveWarning({cooldown: 76000, zones: ['37']});
    try {
        await x.to(60500);
        assert.strictEqual(x.job().status, 'expired', 'the only published zone ended in the queue');
        await x.to(70000);
        await x.publish([x.row('38')]);
        assert.deepStrictEqual(x.campaign().event.zones, ['37', '38'], 'B joined the same campaign');
        await x.to(120000);
        assert.deepStrictEqual(x.sent, [], 'the terminal job stays terminal');
        assert.strictEqual(x.job().status, 'expired');
        // A new revision is a separate campaign and is delivered once.
        await x.publish([x.row('38', {tmSeq: 22})]);
        await x.to(300000);
        assert.deepStrictEqual(x.sent.map(zoneB), [liveB]);
        assert.strictEqual(x.job().status, 'expired');
    } finally { x.close(); }
});
runner.test('S11: the checkpoint records the place that was sent and no dispatch budget', async function () {
    var x = await liveWarning(endingAt(90000, {records: splitPlaces(),
        fail: function (n) { return n === 1 ? {statusCode: 503} : null; }}));
    try {
        await x.engine.tick();
        await x.to(55000);
        x.release();
        await x.to(70000);
        assert.strictEqual(x.sent.length, 2);
        await x.engine.flush();
        var saved = (await x.storage.get(x.campaign().path + '/parts/0.json'))[0];
        assert.strictEqual(saved.ref, x.place(1).ref, 'the winning saved place');
        assert.strictEqual(saved.status, 'accepted');
        assert.strictEqual(saved.warningCatalog, 'en');
        assert.strictEqual(saved.attempts, 2);
        assert.deepStrictEqual(Object.keys(saved).sort(), ['attempts', 'deviceKey', 'endpoint', 'preparationAttempts',
            'preparationFailures', 'ref', 'status', 'warningCatalog']);
    } finally { x.close(); }
});

// #2613 A1 correction 3 (S16). The scenario's own times: issued at 09:29 KST on 2026-12-31 and observed 30 s later.
// One zone row carries two different ends. Times below are milliseconds after the issue.
var S16_ISSUE = feature('warningFeed').publishedAt(202612310929) - LIVE_ORIGIN;
async function twoEnds(rows, options) {
    var zones = Object.keys(rows);
    var x = await liveWarning(Object.assign({tmFc: 202612310929, observed: S16_ISSUE + 30000, zones: zones, rows: rows,
        records: zones.length > 1 ? undefined
            : [record({uuid: '37', fcmToken: '37', lang: 'en', location: {lat: 37, long: 127}})]}, options));
    x.after = function (ms) { return x.to(S16_ISSUE + ms); };
    return x;
}
runner.test('S16: the delivered tap target carries the earlier of two ends in either field', async function () {
    // [row fields, expected end, hold the submission until this time after the issue]
    var pairs = [
        [{endTime: 202612311100, allEndTime: 202612310932}, '202612310932'],
        [{endTime: 202612310932, allEndTime: 202612311100}, '202612310932'],
        [{endTime: 202612311100, allEndTime: 202612310932}, '202612310932', 179000],
        // Both ends are later than the 09:34 delivery cutoff: the tap target keeps the real end.
        [{endTime: 202612310940, allEndTime: 202612310935}, '202612310935'],
        [{endTime: 202612310940, allEndTime: 202612310935}, '202612310935', 299000]
    ];
    var wrong = [];
    for (var pair of pairs) {
        var x = await twoEnds({37: pair[0]}, {hold: pair[2] !== undefined});
        var label = JSON.stringify(pair);
        try {
            if (pair[2]) {
                await x.engine.tick();
                await x.after(pair[2]);
                x.release();
            }
            await x.after(400000);
            assert.strictEqual(x.sent.length, 1, 'one acceptance ' + label);
            assert.strictEqual(x.job().status, 'accepted', label);
            var at = x.sent[0].at - S16_ISSUE;
            assert(pair[2] ? at >= pair[2] && at < pair[2] + 1000 : at < 60000, 'submitted at ' + at + ' ' + label);
            if (x.sent[0].end !== pair[1]) wrong.push([pair[0], pair[2], x.sent[0].end]);
        } finally { x.close(); }
    }
    // Two zones of one campaign, each with its own pair, in both feed orders.
    for (var reverse of [false, true]) {
        x = await twoEnds({37: {endTime: 202612311100, allEndTime: 202612310932},
            38: {endTime: 202612311100, allEndTime: 202612310933}}, {reverse: reverse});
        try {
            await x.after(60000);
            assert.deepStrictEqual(x.sent.map(function (entry) { return entry.area; }), [reverse ? '38' : '37']);
            if (x.sent[0].end !== (reverse ? '202612310933' : '202612310932')) wrong.push(['order ' + reverse, x.sent[0].end]);
        } finally { x.close(); }
    }
    assert.strictEqual(wrong.length, 0, JSON.stringify(wrong));
});
runner.test('S16: the earlier end and the publication cutoff still close delivery, and a bad end still prevents it', async function () {
    // [row fields, release time after the issue, campaign identity, feed identity]. The identities were recorded
    // on 32f62a318 and do not move with the tap target.
    var cases = [
        [{endTime: 202612311100, allEndTime: 202612310932}, 180000,
            '3dc6d1ad7008ec07df689418cd019fd2b3c2b03052077decc0c481af84d76823',
            '6dd116524871c525cf7a93fc24eabf014525b762e307e0f956fab1fc2c465a31'],
        [{endTime: 202612310932, allEndTime: 202612311100}, 180000,
            '50c8880e589fb18edcdf1ef202394bb9bf82b10fb0c30e4e02f6924845afb42c',
            '5d7bd1467ff9542934d27aa68a1bbac2bf007a711bd807580dc367a72ce06d16'],
        [{endTime: 202612310940, allEndTime: 202612310935}, 300000,
            '49b0aaa0e7431be185f8543702c211809bf74000f1777be9ba1950e95d513a16',
            '019854c6334c297fff5e27b9cffdf154af0f9e9e88b8a5320bbba53899681b46'],
        // An end before the issue closed delivery before this change and still does, whatever the other field says.
        [{endTime: 202612310928, allEndTime: 202612311100}, 31000,
            '6d9b417206aee469401ebc0b51f20a649883a766e90610b8c15d28856a243c60',
            '6bfab351f3c60727421b3926d5747b4d13490ba8efd50406d8db7e99051aaf7b'],
        [{endTime: 202612311100, allEndTime: 202612310928}, 31000,
            '3dc6d1ad7008ec07df689418cd019fd2b3c2b03052077decc0c481af84d76823']
    ];
    for (var entry of cases) {
        var x = await twoEnds({37: entry[0]}, {hold: true});
        var label = JSON.stringify(entry.slice(0, 2));
        try {
            await x.engine.tick();
            assert.strictEqual(x.campaign().id, entry[2], 'campaign identity ' + label);
            if (entry[3]) assert.strictEqual(x.engine.zoneContext(x.campaign().event, '37').id, entry[3], 'feed identity ' + label);
            await x.after(entry[1]);
            x.release();
            await x.after(400000);
            assert.deepStrictEqual(x.sent, [], 'nothing is submitted at or after the cutoff ' + label);
            assert.strictEqual(x.job().status, 'expired', label);
        } finally { x.close(); }
    }
});

if (require.main === module)
    runner.run().then(function (failed) {
        process.exitCode = failed ? 1 : 0;
    });
module.exports = { memory: memory, record: record, registry: registry };
