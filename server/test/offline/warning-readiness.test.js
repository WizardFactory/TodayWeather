'use strict';

var assert = require('assert');
var runner = require('./push-harness').runner();
var policy = require('../../lib/pushCoordinator/warningFeed');
var sourceFor = require('../../lib/pushCoordinator/warningContent').source;
var bundle = require('../../lib/pushCoordinator/warningBundle');
var readiness = require('../../lib/pushCoordinator/warningReadiness');
var Feed = require('../../lib/pushCoordinator/warningFeed').Feed;
var Collector = require('../../lib/kmaWarningCollector');
var clock = Date.parse('2026-10-01T08:01:00Z');
var issue = {areaCode: 'L1091430', areaName: '서귀포시동부', warnVar: 2, warnStress: 1,
    command: '1', tmFc: 202610011700, tmSeq: 20};

runner.test('collector publishes the raw source envelope before building translated readiness', async function () {
    var data = new Map();
    var storage = {
        get: async function (key) { return data.get(key); },
        put: async function (key, value) { data.set(key, JSON.parse(JSON.stringify(value))); }
    };
    var collector = new Collector({requester: {}});
    collector.pushFeed = new Feed({storage: storage, now: function () { return clock; }});
    async function publish(rows) {
        await new Promise(function (resolve, reject) {
            collector._publishPushFeed(rows, false, function (error) { if (error) reject(error); else resolve(); });
        });
    }
    await publish([]);
    await publish([issue]);
    var items = await collector.pushFeed.read();
    assert.strictEqual(items.length, 1);
    assert.strictEqual(items[0].notify, true);
    assert.strictEqual(items[0].sourceLanguage, 'ko');
    assert.strictEqual(items[0].title, '호우 경보');
    assert(items[0].sourceHash);
});

runner.test('readiness polls independently, rejects partial and wrong-event copies, and retries a corrected transport read', async function () {
    var originals = sourceFor(issue);
    var id = policy.eventId(issue);
    var value = bundle.fromResult(originals, 'es', ['Alerta: Lluvia intensa', bundle.area]);
    var now = clock;
    var association = {eventId: id, bundleId: value.bundleId, target: 'es', sourceHash: originals.sourceHash, expiresAt: clock + 1};
    var response = {state: 'ready', bundleId: value.bundleId, title: value.title};
    var reads = 0;
    var reader = readiness.reader({get: async function (name) {
        reads++;
        if (name.endsWith('head.json')) return {schemaVersion: 1, entries: [association]};
        return response;
    }}, function () { return now; });
    await reader.poll();
    assert.strictEqual(reader.read(originals.sourceHash, 'es', id, originals), null);
    response = value;
    await reader.poll();
    assert.strictEqual(reader.read(originals.sourceHash, 'es', id, originals), value);
    assert.strictEqual(reader.read(originals.sourceHash, 'es', 'other-event', originals), null);
    assert.strictEqual(reader.read(originals.sourceHash, 'fr', id, originals), null);
    assert.strictEqual(reader.read('other-source', 'es', id, originals), null);
    assert.strictEqual(reads, 4);
    for (var i = 0; i < 10000; i++) assert.strictEqual(reader.read(originals.sourceHash, 'es', id, originals), value);
    assert.strictEqual(reads, 4, 'fan-out must not fetch objects per recipient');
    now++;
    assert.strictEqual(reader.read(originals.sourceHash, 'es', id, originals), null);
});

runner.test('all six targets validate the specified hazard and severity while keeping the official area intact', function () {
    var original = sourceFor(issue);
    var titles = {en: 'Warning: Heavy rain', es: 'Alerta: Lluvia intensa', ja: '大雨警報',
        de: 'Warnung: Starkregen', pt: 'Alerta: Chuva forte', fr: 'Alerte : Fortes pluies'};
    bundle.targets.forEach(function (target) {
        var title = titles[target];
        var saved = bundle.fromResult(original, target, [title, bundle.area]);
        assert(saved && saved.body === original.text, target);
        assert.strictEqual(bundle.fromResult(original, target, [title]), null);
        assert.strictEqual(bundle.fromResult(original, target, [title, original.text]), null);
        assert.strictEqual(bundle.fromResult(original, target, [title + ' 주의', bundle.area]), null);
    });
    assert.strictEqual(bundle.fromResult(original, 'en', ['Severe warning: Heavy rain', bundle.area]), null);
});

runner.test('an active warning never accepts cancellation wording for any target catalog', function () {
    var original = sourceFor(issue);
    var cancelled = {
        en: 'Heavy rain warning has been cancelled',
        es: 'Se ha cancelado la alerta de lluvia intensa',
        ja: '大雨警報は解除されました',
        de: 'Die Starkregenwarnung wurde aufgehoben',
        pt: 'O alerta de chuva intensa foi cancelado',
        fr: 'L’alerte de fortes pluies a été levée'
    };
    bundle.targets.forEach(function (target) {
        assert.strictEqual(bundle.fromResult(original, target, [cancelled[target], bundle.area]), null, target);
    });
});

runner.test('readiness retries an immutable key after an object with a mismatched catalog or source', async function () {
    var original = sourceFor(issue);
    var value = bundle.fromResult(original, 'en', ['Warning: Heavy rain', bundle.area]);
    var association = {eventId: policy.eventId(issue), bundleId: value.bundleId, target: 'en',
        sourceHash: original.sourceHash, expiresAt: clock + 1};
    var responses = [
        Object.assign({}, value, {target: 'fr'}),
        Object.assign({}, value, {sourceHash: 'a'.repeat(64)}),
        Object.assign({}, value, {target: ['en']}),
        value
    ];
    var fetched = 0;
    var reader = readiness.reader({get: async function (name) {
        if (name.endsWith('head.json')) return {schemaVersion: 1, entries: [association]};
        return responses[fetched++];
    }}, function () { return clock; });
    for (var i = 0; i < responses.length - 1; i++) {
        await reader.poll();
        assert.strictEqual(reader.read(original.sourceHash, 'en', association.eventId, original), null);
    }
    await reader.poll();
    for (var j = 0; j < 10000; j++)
        assert.strictEqual(reader.read(original.sourceHash, 'en', association.eventId, original), value);
    assert.strictEqual(fetched, responses.length);
});

runner.test('a newly released or superseded source cannot produce a live bundle association', function () {
    var observed = {event: Object.assign({rank: 1}, issue), notify: true, observedAt: clock};
    var correction = {event: Object.assign({}, observed.event, {warnStress: 2, command: '6', tmSeq: 21}),
        notify: true, observedAt: clock};
    assert.deepStrictEqual(policy.live([observed, correction], clock), [correction]);
    var release = {event: Object.assign({}, correction.event, {rank: 0, command: '2', tmSeq: 22}),
        notify: false, observedAt: clock};
    assert.deepStrictEqual(policy.live([release, correction, observed], clock), []);
    assert.deepStrictEqual(policy.live([observed], Date.parse('2026-10-01T08:05:00Z')), []);
});

runner.test('a stored language publishes while the two provider slots are blocked', async function () {
    var objects = new Map();
    var storage = {
        get: async function (name) { return objects.get(name); },
        put: async function (name, value) { objects.set(name, value); }
    };
    var feed = new Feed({storage: storage, now: function () { return clock; }});
    await feed.publish([]);
    await feed.publish([issue]);
    var original = sourceFor(issue);
    var saved = bundle.fromResult(original, 'fr', ['Alerte : Fortes pluies', bundle.area]);
    var release;
    var waiting = new Promise(function (resolve) { release = resolve; });
    var calls = 0;
    var store = {
        read: async function (id) { return id === saved.bundleId ? saved : null; },
        claim: async function (id) { return {_id: id, attempts: 0}; },
        reserve: async function () { return true; },
        release: async function () {},
        failure: async function () {}
    };
    var worker = require('../../lib/translation/warningPush').create(feed, {store: store, retry: false, provider: {
        translate: function () { calls++; return waiting; }
    }});
    var working = worker.run();
    try {
        for (var turn = 0; turn < 10; turn++) await new Promise(setImmediate);
        assert.strictEqual(calls, 2);
        var head = objects.get('warning-feed/translations/head.json');
        assert(head && head.entries.some(function (entry) { return entry.target === 'fr'; }),
            'a ready DB hit must not wait for generation capacity');
    } finally {
        release([]);
        await working;
        worker.close();
    }
});

runner.test('legacy ready rows get a new immutable key, reusing only an already approved title', async function () {
    var objects = new Map();
    var data = new Map();
    var storage = {
        get: async function (name) { return objects.get(name); },
        put: async function (name, value, options) {
            if (options && options.immutable && objects.has(name)) throw new Error('Already committed');
            objects.set(name, value);
        }
    };
    var feed = new Feed({storage: storage, now: function () { return clock; }});
    await feed.publish([]);
    await feed.publish([issue]);
    var original = sourceFor(issue);
    var item = (await feed.read())[0];
    var hash = require('../../lib/pushCoordinator/registry').hash;
    var reviewed = {en: 'Warning: Heavy rain', es: 'Alerta: Lluvia intensa', ja: '大雨警報',
        de: 'Warnung: Starkregen', pt: 'Alerta: Chuva forte', fr: 'Alerte : Fortes pluies'};
    var old = [];
    var manifest = [];
    bundle.targets.forEach(function (target) {
        var id = hash(['warning-push', 'ko', target, original.hazard, original.level, original.title, original.text]);
        var value = {state: 'ready', bundleId: id, target: target, sourceHash: original.sourceHash,
            title: target === 'ja' ? reviewed.ja : reviewed[target] + ' (legacy wording)', body: original.text};
        data.set(id, value);
        objects.set('warning-feed/translations/bundles/' + id + '.json', value);
        old.push(value);
        manifest.push({eventId: item.id, bundleId: id, target: target,
            sourceHash: original.sourceHash, expiresAt: clock + 1});
    });
    objects.set('warning-feed/translations/head.json', {schemaVersion: 1, entries: manifest});
    var reader = readiness.reader(storage, function () { return clock; });
    await reader.poll();
    assert.strictEqual(reader.read(original.sourceHash, 'en', item.id, original), null);
    var paid = [];
    var worker = require('../../lib/translation/warningPush').create(feed, {
        retry: false,
        store: {
            read: async function (id) { return data.get(id); },
            claim: async function (id) { assert(!data.has(id)); return {_id: id, attempts: 0}; },
            reserve: async function () { return true; },
            save: async function (id, owner, value) { data.set(id, value); return true; }
        },
        provider: {translate: async function (job) {
            paid.push(job.target);
            return [reviewed[job.target], bundle.area];
        }}
    });
    await worker.run();
    worker.close();
    assert.deepStrictEqual(paid.sort(), ['de', 'en', 'es', 'fr', 'pt']);
    await reader.poll();
    old.forEach(function (value) {
        var ready = reader.read(original.sourceHash, value.target, item.id, original);
        assert(ready, value.target);
        assert.notStrictEqual(ready.bundleId, value.bundleId);
        assert.strictEqual(ready.title, reviewed[value.target]);
        assert.strictEqual(data.get(value.bundleId), value);
        assert.strictEqual(objects.get('warning-feed/translations/bundles/' + value.bundleId + '.json'), value);
    });
});

if (require.main === module)
    runner.run().then(function (failed) { process.exitCode = failed ? 1 : 0; });
