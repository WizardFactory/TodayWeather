'use strict';

var bundle = require('./warningBundle');
var mapLimit = require('./storage').mapLimit;
var prefix = 'warning-feed/translations/';
var head = prefix + 'head.json';
var capacity = 6000;
var headBytes = 2 * 1024 * 1024;
var objectBytes = 8192;

function path(id) { return prefix + 'bundles/' + id + '.json'; }
function key(entry) { return entry.eventId + '/' + entry.target; }
function binding(entry) { return entry.target + '/' + entry.sourceHash; }
function validEntry(entry) {
    return entry && typeof entry.eventId === 'string' && bundle.hex.test(entry.eventId) &&
        typeof entry.bundleId === 'string' && bundle.hex.test(entry.bundleId) &&
        typeof entry.sourceHash === 'string' && bundle.hex.test(entry.sourceHash) && bundle.targets.indexOf(entry.target) >= 0 &&
        Number.isSafeInteger(entry.expiresAt);
}
function entries(value) {
    if (!value) return [];
    if (value.schemaVersion !== 1 || !Array.isArray(value.entries) || value.entries.length > capacity)
        throw new Error('Invalid warning readiness manifest');
    return value.entries.filter(validEntry);
}
function copy(value) {
    return {state: 'ready', bundleId: value.bundleId, sourceHash: value.sourceHash, target: value.target,
        title: value.title, body: value.body};
}
function publisher(storage) {
    // The existing raw-feed writer owns this head too. The collector serializes publication.
    var confirmed = new Map();
    return async function (ready, retained) {
        var previous = entries(await storage.get(head, {maxBytes: headBytes, timeoutMs: 2000}));
        var next = new Map();
        previous.forEach(function (entry) { if (retained.has(entry.eventId)) next.set(key(entry), entry); });
        var liveIds = new Set(ready.map(function (item) { return item.entry.bundleId; }));
        var now = Date.now();
        confirmed.forEach(function (until, id) { if (!liveIds.has(id) || until <= now) confirmed.delete(id); });
        var objects = new Map();
        ready.forEach(function (item) { objects.set(item.entry.bundleId, copy(item.value)); });
        await mapLimit(Array.from(objects.keys()), 8, async function (id) {
            if (confirmed.has(id)) return;
            var value = objects.get(id);
            try {
                await storage.put(path(id), value, {immutable: true});
                confirmed.set(id, now + 30000);
            } catch (error) {
                try {
                    var existing = await storage.get(path(id), {maxBytes: objectBytes, timeoutMs: 2000});
                    if (existing && existing.state === 'ready' && JSON.stringify(copy(existing)) === JSON.stringify(value))
                        confirmed.set(id, now + 30000);
                } catch (ignored) { /* A later cycle retries this bundle independently. */ }
            }
        });
        ready.forEach(function (item) { if (confirmed.has(item.entry.bundleId)) next.set(key(item.entry), item.entry); });
        var result = Array.from(next.values()).sort(function (a, b) { return b.expiresAt - a.expiresAt; }).slice(0, capacity);
        if (JSON.stringify(previous) !== JSON.stringify(result)) await storage.put(head, {schemaVersion: 1, entries: result});
    };
}

function reader(storage, now) {
    now = now || Date.now;
    var pending;
    var cursor = 0;
    var associations = new Map();
    var objects = new Map();
    var validated = new Set();
    function poll() {
        if (pending) return pending;
        var until = Date.now() + 2000;
        var timer;
        var active = true;
        function get(name, maxBytes) { return storage.get(name, {maxBytes: maxBytes, timeoutMs: until - Date.now()}); }
        var operation = (async function () {
            var manifest = entries(await get(head, headBytes)).filter(function (entry) { return now() < entry.expiresAt; });
            if (!active) return;
            var wanted = new Map();
            manifest.forEach(function (entry) { wanted.set(key(entry), entry); });
            var bindings = new Map();
            wanted.forEach(function (entry) {
                if (!bindings.has(entry.bundleId)) bindings.set(entry.bundleId, new Set());
                bindings.get(entry.bundleId).add(binding(entry));
            });
            function matches(value, id) {
                var expected = bindings.get(id);
                return expected && typeof value.target === 'string' && typeof value.sourceHash === 'string' &&
                    expected.has(binding(value));
            }
            objects.forEach(function (value, id) {
                if (!matches(value, id)) {
                    objects.delete(id);
                    validated.delete(id);
                }
            });
            associations = wanted;
            var missing = Array.from(bindings.keys()).filter(function (id) { return !objects.has(id); });
            if (!missing.length) return;
            var start = cursor % missing.length;
            var batch = missing.slice(start).concat(missing.slice(0, start)).slice(0, 64);
            cursor = start + batch.length;
            await mapLimit(batch, 8, async function (id) {
                if (!active || until <= Date.now()) return;
                try {
                    var value = await get(path(id), objectBytes);
                    if (active && value && value.bundleId === id && value.state === 'ready' && matches(value, id) &&
                        typeof value.title === 'string' && typeof value.body === 'string') objects.set(id, value);
                } catch (error) { /* Other languages keep progressing. */ }
            });
        })();
        var timeout = new Promise(function (resolve, reject) {
            timer = setTimeout(function () { active = false; reject(new Error('Warning readiness poll timeout')); }, 2000);
        });
        function finish() { clearTimeout(timer); active = false; pending = null; }
        pending = Promise.race([operation, timeout]).then(finish, function (error) { finish(); throw error; });
        return pending;
    }
    function read(sourceHash, target, eventId, source) {
        var entry = associations.get(eventId + '/' + target);
        if (!entry || entry.sourceHash !== sourceHash || now() >= entry.expiresAt) return null;
        var value = objects.get(entry.bundleId);
        if (!value || value.target !== target || value.sourceHash !== sourceHash) return null;
        if (!validated.has(entry.bundleId)) {
            if (!bundle.valid(value, source, target)) { objects.delete(entry.bundleId); return null; }
            validated.add(entry.bundleId);
        }
        return value;
    }
    return {poll: poll, read: read};
}

module.exports = {publisher: publisher, reader: reader};
