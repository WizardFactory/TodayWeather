'use strict';

var crypto = require('crypto');
var feedPolicy = require('../pushCoordinator/warningFeed');
var sourceFor = require('../pushCoordinator/warningContent').source;
var bundle = require('../pushCoordinator/warningBundle');
var readiness = require('../pushCoordinator/warningReadiness');
var mapLimit = require('../pushCoordinator/storage').mapLimit;

function create(feed, options) {
    options = options || {};
    var now = options.now || feed.now || Date.now;
    var env = options.env || process.env;
    var provider = options.provider === undefined ? require('../openaiTranslator').create(env) : options.provider;
    var rawLimit = env.TRANSLATION_LLM_DAILY_LIMIT;
    var limit = rawLimit === undefined || rawLimit === '' ? 100000 : Number(rawLimit);
    var invalidLimit = (rawLimit !== undefined && rawLimit !== '' && !/^\d+$/.test(String(rawLimit).trim())) ||
        !Number.isInteger(limit) || limit < 0 || limit > 1000000;
    if (invalidLimit) limit = 0;
    var publish = readiness.publisher(feed.storage);
    var memory = new Map();
    var ready = new Map();
    var active, exporting, dirty, timer;
    var rerun = false;
    var stopped = false;
    var rotate = 0;
    var store = options.store;
    var report = options.report || function (event) {
        if (typeof log !== 'undefined') log.warn('warning push translation: ' + event);
    };
    if (invalidLimit) report('invalid-daily-limit-generation-disabled');
    function database() {
        if (!store) {
            var db = options.db || require('mongoose').connection.db;
            if (!db) throw new Error('Warning database unavailable');
            store = require('./warningPushStore').create(db);
        }
        return store;
    }
    function eventSource(item) {
        var source = sourceFor(item.event);
        // Pre-upgrade retained events have no envelope. The same canonical source can be rebuilt.
        if (item.sourceHash !== undefined && (item.sourceHash !== source.sourceHash || item.title !== source.title ||
            item.body !== source.text || item.sourceLanguage !== 'ko')) return null;
        return source.text ? source : null;
    }
    function queuePublication() {
        dirty = true;
        if (!exporting) exporting = Promise.resolve().then(async function () {
            while (dirty) {
                dirty = false;
                var items = (await feed.read()).filter(Boolean);
                var retained = new Set(items.map(function (item) { return item.id; }));
                var copies = [];
                feedPolicy.live(items, now()).forEach(function (item) {
                    var original = eventSource(item);
                    if (!original) return;
                    bundle.targets.forEach(function (target) {
                        var id = bundle.id(original, target);
                        var saved = ready.get(id);
                        if (saved) copies.push({value: saved, entry: {eventId: item.id, sourceHash: original.sourceHash,
                            target: target, bundleId: id, expiresAt: feedPolicy.deadline(item.event, item.observedAt + 300000)}});
                    });
                });
                await publish(copies, retained);
            }
        }).catch(function () { report('readiness-publication-failed'); }).then(function () {
            exporting = null;
            if (dirty) return queuePublication();
        });
        return exporting;
    }
    function remember(task, saved) {
        if (!bundle.valid(saved, task.source, task.target)) return false;
        ready.set(task.id, saved);
        memory.delete(task.id);
        queuePublication();
        return true;
    }
    async function prepare(task, budget) {
        var db = database();
        var original = task.source;
        var id = task.id;
        var target = task.target;
        var saved;
        var value = memory.get(id);
        if (!value && (!provider || limit === 0 || budget.closed || budget.calls >= 12)) return;
        var timeRemaining = Math.min(budget.until, task.until) - now();
        if (timeRemaining <= 2000) return;
        var owner = crypto.randomBytes(16).toString('hex');
        var claim = await db.claim(id, {sourceHash: original.sourceHash, sourceLanguage: original.sourceLanguage,
            sourceTitle: original.title, sourceBody: original.text, hazard: original.hazard, level: original.level,
            target: target}, owner, now());
        if (!claim) return;
        if (!value) {
            var day = new Date(now()).toISOString().slice(0, 10);
            if (!await budget.live(original.sourceHash) || budget.closed || budget.calls >= 12 ||
                Math.min(budget.until, task.until) - now() <= 2000) {
                await db.release(claim, owner, now(), false, 5000);
                return;
            }
            // Count reservations before awaiting so concurrent tasks cannot use the same local slot.
            budget.calls++;
            if (!await db.reserve(day, limit)) {
                budget.closed = true;
                await db.release(claim, owner, now(), false, 10000);
                return;
            }
            var live = await budget.live(original.sourceHash);
            timeRemaining = Math.min(budget.until, task.until) - now();
            if (!live || timeRemaining <= 2000) {
                await db.release(claim, owner, now(), false, 5000);
                return;
            }
            try {
                var result = await provider.translate({target: target, issuedTitle: bundle.issuedTitle(original, target),
                    segments: [original.title, bundle.area]}, Math.min(30000, timeRemaining - 2000));
                value = bundle.fromResult(original, target, result);
            } catch (error) {
                if (error.message === 'translation-quota') budget.closed = true;
                await db.release(claim, owner, now(), false, 15000);
                await db.failure(day).catch(function () {});
                report('provider-failed');
                return;
            }
            if (!value) {
                await db.release(claim, owner, now(), true, 10000);
                await db.failure(day).catch(function () {});
                report('bundle-rejected');
                return;
            }
            memory.set(id, value);
        }
        // Reconcile ambiguous acknowledgements with a majority read before retrying the same bytes.
        for (var attempt = 0; attempt < 2; attempt++) {
            try {
                var metadata = {instructionsRev: 2};
                if (!value.migratedFrom) {
                    metadata.model = provider && provider.model || '';
                    metadata.effort = provider && provider.effort || '';
                }
                if (await db.save(id, owner, value, metadata, now())) {
                    saved = value;
                    break;
                }
            } catch (error) { report('database-save-failed'); }
            try { saved = await db.read(id); } catch (error) { report('database-read-failed'); }
            if (bundle.valid(saved, original, target)) break;
        }
        if (!remember(task, saved)) await db.release(claim, owner, now(), false, 5000);
    }
    async function runOnce() {
        var knownVersion = feed.version;
        var items = feedPolicy.live(await feed.read(), now());
        var sources = new Set(items.map(eventSource).filter(Boolean).map(function (source) { return source.sourceHash; }));
        var budget = {until: now() + 60000, calls: 0, closed: false, live: async function (sourceHash) {
            while (knownVersion !== feed.version && now() < budget.until) {
                var version = feed.version;
                var current = feedPolicy.live(await feed.read(), now());
                sources = new Set(current.map(eventSource).filter(Boolean).map(function (source) { return source.sourceHash; }));
                knownVersion = version;
            }
            return knownVersion === feed.version && sources.has(sourceHash);
        }};
        var tasks = new Map();
        var targets = bundle.targets.slice(rotate).concat(bundle.targets.slice(0, rotate));
        rotate = (rotate + 1) % targets.length;
        items.reverse().forEach(function (item) {
            var original = eventSource(item);
            if (!original) return;
            var until = feedPolicy.deadline(item.event, item.observedAt + 300000);
            targets.forEach(function (target) {
                var id = bundle.id(original, target);
                if (tasks.has(id)) tasks.get(id).until = Math.max(tasks.get(id).until, until);
                else tasks.set(id, {id: id, target: target, source: original, until: until});
            });
        });
        [ready, memory].forEach(function (cache) {
            cache.forEach(function (value, id) { if (!tasks.has(id)) cache.delete(id); });
        });
        var candidates = await mapLimit(Array.from(tasks.values()), 8, async function (task) {
            if (now() >= budget.until || stopped) return null;
            try {
                var existing = ready.get(task.id) || await database().read(task.id);
                if (remember(task, existing)) return null;
                if (existing && existing.state === 'ready') { report('invalid-stored-bundle'); return null; }
                if (!memory.has(task.id)) {
                    // Copy only an old DB result that already meets the stricter
                    // issued-title contract. Never update a legacy ready row.
                    var old = await database().read(bundle.legacyId(task.source, task.target));
                    var approved = bundle.fromLegacy(task.source, task.target, old);
                    if (approved) memory.set(task.id, approved);
                }
                return task;
            } catch (error) {
                report('database-read-failed');
                return null;
            }
        });
        await mapLimit(candidates.filter(Boolean), 2, async function (task) {
            if (now() >= budget.until || stopped) return;
            try { await prepare(task, budget); } catch (error) { report('database-or-budget-failed'); }
        });
        if (!exporting) queuePublication();
        await exporting;
        return items.some(function (item) { return now() < feedPolicy.deadline(item.event, item.observedAt + 300000); });
    }
    function run() {
        if (active) return active;
        if (stopped) return Promise.resolve();
        clearTimeout(timer);
        active = runOnce().catch(function () { report('raw-reconciliation-failed'); return true; }).then(function (retry) {
            active = null;
            if (!stopped && (retry || rerun) && options.retry !== false) {
                timer = setTimeout(run, rerun ? 0 : 10000);
                timer.unref();
            }
            rerun = false;
        });
        return active;
    }
    function kick() { if (active) rerun = true; else run(); }
    function close() { stopped = true; clearTimeout(timer); }
    return {kick: kick, run: run, close: close};
}

module.exports = {create: create};
