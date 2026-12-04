'use strict';
// Opt-in smoke. The only external peers are a disposable loopback Mongo and one fixture HTTP server.
var assert = require('assert');
var http = require('http');
var mongoose = require('mongoose');
var AWS = require('aws-sdk');
var Collector = require('../../lib/kmaWarningCollector');
var Feed = require('../../lib/pushCoordinator/warningFeed').Feed;
var Engine = require('../../lib/pushCoordinator/engine').Engine;
var Dispatcher = require('../../lib/pushCoordinator/dispatcher').Dispatcher;
var transport = require('../../lib/pushCoordinator/transport');
var runtime = require('../../lib/pushCoordinator/runtime');
var sourceFor = require('../../lib/pushCoordinator/warningContent').source;
var bundle = require('../../lib/pushCoordinator/warningBundle');
var storeFor = require('../../lib/translation/warningPushStore').create;
var fixture = require('./push-s3.test');
var openai = require('../../lib/openaiTranslator');
var trace = [];
var clock = Date.parse('2026-10-01T08:01:00Z');
var calls = new Map();
var arrivals = new Map();
var sends = [];
var objects = new Map();
var failHead = true;
var legacyPhase = false;
var blockedReadiness;
var issue = {areaCode: 'L1091430', areaName: '서귀포시동부', warnVar: 2, warnStress: 1,
    command: '1', tmFc: 202610011700, tmSeq: 20};
var rows = [];
var collector;
var engine;
var sender;
var dispatcher;
var db;
var reports = [];
var rawHead = 'push/v2/warning-feed/head.json';
var readyHead = 'push/v2/warning-feed/translations/head.json';
var requested = function () { return trace.filter(function (entry) { return entry[0] === 'provider'; }).length; };
var peer = http.createServer(function (req, res) {
    var url = new URL(req.url, 'http://127.0.0.1');
    var key = decodeURIComponent(url.pathname).replace(/^\/bucket\//, '');
    var input = '';
    res.on('error', function () {});
    if (req.method === 'GET') {
        if (url.searchParams.has('list-type')) {
            var prefix = url.searchParams.get('prefix') || '';
            var keys = Array.from(objects.keys()).filter(function (name) { return name.indexOf(prefix) === 0; });
            res.setHeader('content-type', 'application/xml');
            return res.end('<ListBucketResult><IsTruncated>false</IsTruncated>' + keys.map(function (name) {
                return '<Contents><Key>' + name + '</Key></Contents>';
            }).join('') + '</ListBucketResult>');
        }
        if (key === readyHead && blockedReadiness) {
            blockedReadiness.then(function () {
                if (res.destroyed) return;
                if (!objects.has(key)) { res.statusCode = 404; return res.end('<Error><Code>NoSuchKey</Code></Error>'); }
                res.end(objects.get(key));
            });
            return;
        }
        if (!objects.has(key)) { res.statusCode = 404; return res.end('<Error><Code>NoSuchKey</Code></Error>'); }
        res.setHeader('ETag', '"fixture"');
        return res.end(objects.get(key));
    }
    req.on('data', function (chunk) { input += chunk; });
    req.on('end', function () {
        Promise.resolve().then(async function () {
            if (req.method === 'PUT') {
                if (key === readyHead && failHead) { res.statusCode = 503; return res.end('<Error><Code>ServiceUnavailable</Code></Error>'); }
                if (key.indexOf('/translations/bundles/') >= 0) {
                    assert.strictEqual(req.headers['if-none-match'], '*');
                    var copy = JSON.parse(input);
                    var stored = await db.collection('warning.push.translations').findOne({_id: copy.bundleId});
                    assert(stored && stored.state === 'ready' && stored.title === copy.title && stored.body === copy.body,
                        'object upload must see the acknowledged complete row');
                    if (objects.has(key)) { res.statusCode = 412; return res.end('<Error><Code>PreconditionFailed</Code></Error>'); }
                    trace.push(['bundle', copy.target]);
                }
                if (key === readyHead) trace.push(['readiness', JSON.parse(input).entries.map(function (v) { return v.target; })]);
                objects.set(key, input);
                res.setHeader('ETag', '"fixture"');
                return res.end();
            }
            var body = JSON.parse(input);
            if (url.pathname === '/responses') {
                var job = JSON.parse(body.input);
                assert.strictEqual(body.reasoning.effort, 'none');
                assert.strictEqual(body.store, false);
                assert.strictEqual(job.segments[1], bundle.area);
                assert(!body.input.includes(issue.areaName), 'only the placeholder may reach the translator');
                assert(objects.has(rawHead) && JSON.parse(objects.get(rawHead)).events.length > 0);
                var day = new Date(clock).toISOString().slice(0, 10);
                var ordinal = (arrivals.get(day) || 0) + 1;
                arrivals.set(day, ordinal);
                var usage = await db.collection('translation.usage').findOne({_id: day});
                assert(usage.calls >= ordinal, 'reserve a durable slot before every provider request');
                trace.push(['provider', job.target, day]);
                calls.set(job.target, (calls.get(job.target) || 0) + 1);
                if (!legacyPhase && job.target === 'fr') { res.statusCode = 503; return res.end('{}'); }
                var translations = [!legacyPhase && job.target === 'en' ? 'Heavy rain warning has been cancelled' :
                    job.issuedTitle, job.segments[1]];
                return res.end(JSON.stringify({status: 'completed', output: [{content: [
                    {type: 'output_text', text: JSON.stringify({translations: translations})}
                ]}]}));
            }
            var message = body.message;
            assert(message && url.pathname === '/v1/projects/fixture/messages:send');
            trace.push(['send', message.token]);
            sends.push(message);
            return res.end('{"name":"fixture-accepted"}');
        }).catch(function (error) { reports.push(error); res.statusCode = 500; res.end('{}'); });
    });
});

function waitTurn() { return new Promise(setImmediate); }
async function waitForSend(count) {
    var until = Date.now() + 3000;
    while (sends.length < count && Date.now() < until)
        await new Promise(function (resolve) { setTimeout(resolve, 10); });
    assert.strictEqual(sends.length, count);
}
function now() { return clock; }
function gather() {
    return new Promise(function (resolve, reject) {
        collector.gather(function (error) { if (error && error !== 'skip') reject(error); else resolve(); });
    });
}
function makeCollector(feed, store, provider, limit) {
    var requester = {
        get: function (operation, query, callback) { callback(null, {noData: true}); },
        getAll: function (operation, query, pageOrCallback, callback) {
            (callback || pageOrCallback)(null, operation === 'getPwnCd' ? rows : []);
        }
    };
    var instance = new Collector({requester: requester, warningPush: {db: db, store: store, provider: provider,
        retry: false, env: {TRANSLATION_LLM_DAILY_LIMIT: String(limit)}, report: function (event) { trace.push(['worker', event]); }}});
    instance.pushFeed = feed;
    instance.narrative = {gather: function (done) { done(); }};
    return instance;
}
function makeEngine(registry, storage, feed, endpoint) {
    var warning = runtime.createWarning({warningStorage: storage, now: now});
    warning.authorize = async function () { return {projectId: 'fixture', token: 'fixture'}; };
    sender = transport.create({endpoint: endpoint});
    dispatcher = new Dispatcher({now: now, send: sender.send});
    return new Engine({registry: registry, storage: storage, feed: feed, dispatcher: dispatcher, warnings: true,
        runtime: warning, now: now});
}
async function tick() { await engine.tick(); await dispatcher.idle(); }
async function legacyRecovery(registry, storage, endpoint, store, provider) {
    legacyPhase = true;
    clock = Date.parse('2026-10-02T08:01:00Z');
    var event = Object.assign({}, issue, {warnVar: 8, tmFc: 202610021700, tmSeq: 30});
    var original = sourceFor(event);
    var feed = new Feed({storage: storage, now: now});
    await feed.publish([event]);
    var item = (await feed.read()).find(function (entry) { return entry.event.tmFc === event.tmFc; });
    var old = [];
    var entries = [];
    var hash = require('../../lib/pushCoordinator/registry').hash;
    for (var target of bundle.targets) {
        var catalog = require('../../locales/' + target + '.json');
        var title = catalog.LOC_WARN_HAZARD_4 + ' ' + catalog.LOC_WARN_LEVEL_2;
        var id = hash(['warning-push', 'ko', target, original.hazard, original.level, original.title, original.text]);
        var value = {state: 'ready', bundleId: id, sourceHash: original.sourceHash, target: target, title: title, body: original.text};
        await db.collection('warning.push.translations').insertOne(Object.assign({_id: id}, value), {w: 'majority', j: true});
        await storage.put('warning-feed/translations/bundles/' + id + '.json', value, {immutable: true});
        old.push(value);
        entries.push({eventId: item.id, sourceHash: original.sourceHash, target: target, bundleId: id, expiresAt: clock + 60000});
    }
    await storage.put('warning-feed/translations/head.json', {schemaVersion: 1, entries: entries});
    await registry.upsert(bundle.targets.map(function (target) {
        return fixture.record({uuid: 'legacy-' + target, fcmToken: 'legacy-' + target, lang: target});
    }));
    await registry.settled();
    dispatcher.close();
    sender.close();
    engine = makeEngine(registry, storage, feed, endpoint);
    await engine.init();
    await engine.runtime.pollWarningReadiness();
    await tick();
    function migratedSends() { return sends.filter(function (message) { return message.token.indexOf('legacy-') === 0; }); }
    assert.strictEqual(migratedSends().length, 0, 'old readiness cannot admit rejected titles');
    var before = requested();
    collector.pushTranslations.close();
    var lostClaim;
    var storeWithLostClaim = Object.assign({}, store, {claim: async function (id, fields, owner, at) {
        var claim = await store.claim(id, fields, owner, at);
        if (claim && fields.target === 'fr' && !lostClaim) {
            lostClaim = id;
            throw new Error('injected socket loss after committing claim');
        }
        return claim;
    }});
    collector = makeCollector(feed, storeWithLostClaim, provider, 12);
    rows = [event];
    await gather();
    await waitTurn();
    await collector.pushTranslations.run();
    assert.strictEqual(requested() - before, 5, 'the unacknowledged claim cannot reserve or call the provider');
    assert.strictEqual((await store.read(lostClaim)).state, 'working');
    clock += 90000;
    await collector.pushTranslations.run();
    assert.strictEqual(requested() - before, 6, 'all mismatched ready rows use the new key and reserve a fresh result');
    await engine.runtime.pollWarningReadiness();
    await tick();
    assert.strictEqual(migratedSends().length, 6);
    for (var value of old) {
        var stored = await store.read(value.bundleId);
        assert.strictEqual(stored.title, value.title);
        var object = objects.get('push/v2/warning-feed/translations/bundles/' + value.bundleId + '.json');
        assert.deepStrictEqual(JSON.parse(object), value);
        var ready = await store.read(bundle.id(original, value.target));
        assert.notStrictEqual(ready.bundleId, value.bundleId);
        assert.strictEqual(ready.title, bundle.issuedTitle(original, value.target));
        assert.deepStrictEqual(migratedSends().find(function (message) {
            return message.token === 'legacy-' + value.target;
        }).notification, {title: ready.title, body: original.text});
    }
}
async function main() {
    var mongo = /^mongodb:\/\/127\.0\.0\.1:(\d+)\/warning_readiness_fixture$/.exec(process.env.WARNING_FIXTURE_MONGO || '');
    assert(mongo, 'Start a disposable local Mongo and pass WARNING_FIXTURE_MONGO with the fixture database');
    global.log = require('./push-harness').logger();
    process.env.PUSH_WARNING_FEED_ENABLED = 'true';
    // Keep host journal contention distinct from the injected claim/save failures.
    await mongoose.connect(mongo[0], {connectTimeoutMS: 2000, socketTimeoutMS: 15000});
    db = mongoose.connection.db;
    assert.strictEqual(await db.collection('warning.push.translations').count({}), 0, 'use only a clean disposable database');
    await new Promise(function (resolve) { peer.listen(0, '127.0.0.1', resolve); });
    var endpoint = 'http://127.0.0.1:' + peer.address().port;
    var storage = require('../../lib/pushCoordinator/storage').create({bucket: 'bucket', client: new AWS.S3({
        endpoint: endpoint, region: 'us-east-1', credentials: new AWS.Credentials('fixture', 'fixture'),
        s3ForcePathStyle: true, maxRetries: 0
    })});
    var feed = new Feed({storage: storage, now: now});
    var registry = await fixture.registry(storage, async function () {
        return {zones: [issue.areaCode], weatherKey: issue.areaCode};
    });
    await registry.upsert(['ko', 'es', 'fr'].map(function (lang) { return fixture.record({uuid: lang, fcmToken: lang, lang: lang}); }));
    await registry.settled();
    var realStore = storeFor(db);
    await db.collection('translation.usage').insertOne({_id: '2026-10-01', calls: 0, failures: 0}, {w: 'majority', j: true});
    var competing = await Promise.all([realStore.reserve('2026-10-02', 1), realStore.reserve('2026-10-02', 1)]);
    assert.strictEqual(competing.filter(Boolean).length, 1, 'atomic UTC usage counter cannot overspend');
    var leaseId = 'isolated-lease-fixture';
    assert(await realStore.claim(leaseId, {}, 'former-worker', now()));
    assert.strictEqual(await realStore.claim(leaseId, {}, 'second-worker', now()), null);
    assert(await realStore.claim(leaseId, {}, 'second-worker', now() + 90000));
    var leaseResult = {state: 'ready', title: 'fixture', body: 'fixture'};
    assert.strictEqual(await realStore.save(leaseId, 'former-worker', leaseResult, {}, now() + 90000), false);
    assert.strictEqual(await realStore.save(leaseId, 'second-worker', leaseResult, {}, now() + 90000), true);
    var blockDb;
    var dbGate = new Promise(function (resolve) { blockDb = resolve; });
    var failSpanish = true;
    var store = Object.assign({}, realStore, {
        read: async function (id) { await dbGate; return realStore.read(id); },
        save: async function (id, owner, value, metadata, at) {
            if (value.target === 'es' && failSpanish) throw new Error('injected save rejection');
            var saved = await realStore.save(id, owner, value, metadata, at);
            if (saved) trace.push(['db-ready', value.target]);
            if (value.target === 'de' && saved) throw new Error('injected lost acknowledgement');
            return saved;
        }
    });
    var provider = openai.create({OPENAI_SECRET_KEY: 'fixture'}, function (url, options, callback) {
        assert.strictEqual(url, 'https://api.openai.com/v1/responses');
        return http.request(endpoint + '/responses', options, callback);
    });
    collector = makeCollector(feed, store, provider, 6);
    await gather();
    await waitTurn();
    await collector.pushTranslations.run();
    rows = [issue];
    await gather();
    await waitTurn();
    engine = makeEngine(registry, storage, new Feed({storage: storage, now: now}), endpoint);
    await engine.init();
    var releaseReadiness;
    blockedReadiness = new Promise(function (resolve) { releaseReadiness = resolve; });
    var waitingPoll = engine.runtime.pollWarningReadiness().then(function () { return false; }, function () { return true; });
    await tick();
    assert.deepStrictEqual(sends.map(function (m) { return m.token; }), ['ko']);
    assert.strictEqual(sends[0].notification.title, '호우 경보');
    assert.strictEqual(requested(), 0);
    assert.strictEqual(await waitingPoll, true, 'readiness reaches its own bounded timeout');
    releaseReadiness();
    blockedReadiness = null;
    blockDb();
    await collector.pushTranslations.run();
    assert.strictEqual(calls.get('es'), 1);
    assert.strictEqual(calls.get('fr'), 1);
    assert.strictEqual(objects.has(readyHead), false);
    var original = sourceFor(issue);
    assert.notStrictEqual((await realStore.read(bundle.id(original, 'es'))).state, 'ready');
    assert.notStrictEqual((await realStore.read(bundle.id(original, 'en'))).state, 'ready');
    assert.strictEqual((await realStore.read(bundle.id(original, 'de'))).state, 'ready');
    assert(!trace.some(function (entry) { return entry[0] === 'bundle' && entry[1] === 'es'; }));
    await engine.flush();
    dispatcher.close();
    sender.close();
    engine = makeEngine(registry, storage, new Feed({storage: storage, now: now}), endpoint);
    await engine.init();
    await tick();
    assert.strictEqual(sends.length, 1, 'restart preserves accepted Korean and parked foreign jobs');
    failSpanish = false;
    failHead = false;
    clock += 6000;
    await collector.pushTranslations.run();
    assert.strictEqual(calls.get('es'), 1, 'DB retry reuses validated in-memory result');
    assert.strictEqual(calls.get('de'), 1, 'ambiguous DB acknowledgement reconciles by majority read');
    engine.start();
    try { await waitForSend(2); }
    finally { engine.timers.forEach(clearInterval); }
    assert.deepStrictEqual(sends.map(function (m) { return m.token; }), ['ko', 'es']);
    assert.strictEqual(sends[1].notification.body, original.text);
    assert.strictEqual(sends[1].notification.title, 'Alerta: Lluvia intensa');
    var before = requested();
    collector.pushTranslations.close();
    collector = makeCollector(new Feed({storage: storage, now: now}), realStore, null, 0);
    objects.delete(readyHead);
    await gather();
    await waitTurn();
    await collector.pushTranslations.run();
    assert.strictEqual(requested(), before, 'restart publication uses DB and immutable objects with no provider key');
    assert(objects.has(readyHead));
    rows = [issue, Object.assign({}, issue, {command: '2', tmSeq: 21})];
    await gather();
    await engine.pollWarnings();
    await engine.runtime.pollWarningReadiness();
    await tick();
    assert.strictEqual(sends.length, 2);
    assert(Array.from(engine.campaigns.values()).some(function (campaign) {
        return campaign.kind === 'warning' && campaign.jobs.some(function (job) { return job.status === 'cancelled'; });
    }));
    var correction = Object.assign({}, issue, {command: '6', tmSeq: 22, warnStress: 2, tmFc: 202610011702});
    clock = Date.parse('2026-10-01T08:02:00Z');
    rows = rows.concat(correction);
    await gather();
    await engine.pollWarnings();
    await engine.runtime.pollWarningReadiness();
    await tick();
    assert.deepStrictEqual(sends.map(function (m) { return m.token; }), ['ko', 'es', 'ko']);
    assert.strictEqual(sends[2].notification.title, '호우 중대경보');
    clock = Date.parse('2026-10-01T08:07:00Z');
    await tick();
    assert(Array.from(engine.campaigns.values()).some(function (campaign) {
        return campaign.kind === 'warning' && campaign.event.tmSeq === correction.tmSeq &&
            campaign.jobs.filter(function (job) { return job.status === 'expired' && job.reason === 'waiting-translation'; }).length === 2;
    }));
    assert.strictEqual(sends.length, 3);
    await legacyRecovery(registry, storage, endpoint, realStore, provider);
    assert.deepStrictEqual(reports, []);
    trace.forEach(function (event) { console.log(JSON.stringify(event)); });
    console.log('warning readiness smoke passed');
}
main().catch(function (error) {
    console.error(error.stack);
    if ('actual' in error) console.error(JSON.stringify({actual: error.actual, expected: error.expected}));
    trace.forEach(function (event) { console.error(JSON.stringify(event)); });
    process.exitCode = 1;
}).then(async function () {
    if (collector && collector.pushTranslations) collector.pushTranslations.close();
    if (dispatcher) dispatcher.close();
    if (sender) sender.close();
    if (peer.listening) await new Promise(function (resolve) { peer.close(resolve); });
    await mongoose.disconnect();
});
