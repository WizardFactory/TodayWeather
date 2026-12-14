'use strict';

// translation.cache (HTTP warning prose lines) and the shared translation.usage counter (#2612).
// Separate from warning.push.translations. The usage document of a UTC day is shared with
// warningPushStore.js, so both stores reserve from one daily limit.
var crypto = require('crypto');

var writeConcern = {w: 'majority', j: true, wtimeout: 2000};
var DEFAULT_TIMEOUT_MS = 2000;
var VALIDATION_REVISION = 2;
var INVALID_ATTEMPTS = 3;

function normalizeSegment(segment) {
    return String(segment === undefined || segment === null ? '' : segment).normalize('NFC').trim();
}

/** Legacy demand receipt key: source language (default 'ko'), target language and the normalized source text. */
function segmentId(target, segment, sourceLanguage) {
    var src = sourceLanguage || 'ko';
    return crypto.createHash('sha256').update(src + '|' + target + '|' + normalizeSegment(segment), 'utf8').digest('hex');
}

function validatedId(target, segment, sourceLanguage) {
    return crypto.createHash('sha256').update(JSON.stringify([
        'translation.cache', VALIDATION_REVISION, sourceLanguage || 'ko', target, normalizeSegment(segment)
    ]), 'utf8').digest('hex');
}

function writeRevision(id, fields) {
    return id === validatedId(fields.target, fields.source, fields.sourceLanguage) ? VALIDATION_REVISION : undefined;
}

function verifiedRow(row, id, source, target, sourceLanguage) {
    if (row && row._id === id && row.validationRevision === VALIDATION_REVISION &&
        row.source === source && row.target === target && row.sourceLanguage === sourceLanguage) return row;
    return null;
}

function hasText(row) {
    return !!(row && typeof row.text === 'string' && row.text);
}

function sourceOnly(env) {
    return (env || process.env).TRANSLATION_SOURCE_ONLY === 'true';
}

function activeAge(now, windowDays) {
    return {$gt: new Date(now - windowDays * 86400000), $lte: new Date(now)};
}

/** Active-language tracking key: scope, scopeKey and requested target language (#2612 Option B). */
function activeId(scope, scopeKey, target) {
    return String(scope) + '|' + String(scopeKey) + '|' + String(target);
}

/**
 * Settle with the operation or reject after ms. Mongoose and the driver can hold an operation indefinitely
 * while disconnected, so every store call has its own timer and settles once.
 * @param operation function returning a promise (a synchronous throw rejects)
 */
function withTimeout(operation, ms) {
    return new Promise(function (resolve, reject) {
        var settled = false;
        var timer = setTimeout(function () {
            if (settled) return;
            settled = true;
            reject(new Error('translation-store-timeout'));
        }, ms);
        Promise.resolve().then(operation).then(function (value) {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            resolve(value);
        }, function (error) {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            reject(error);
        });
    });
}

function ignoreDuplicate(error) {
    if (error && error.code === 11000) return null;
    throw error;
}

/**
 * @param db native driver Db (mongoose.connection.db)
 * @param options {{timeoutMs?: number}}
 */
function create(db, options) {
    options = options || {};
    var timeoutMs = options.timeoutMs || DEFAULT_TIMEOUT_MS;
    var cache = db.collection('translation.cache');
    var usage = db.collection('translation.usage');
    var demand = db.collection('translation.demand');
    var active = db.collection('translation.active');
    var writes = Object.assign({writeConcern: writeConcern}, writeConcern);
    var upsert = Object.assign({upsert: true}, writes);
    function bounded(operation) { return withTimeout(operation, timeoutMs); }
    return {
        /** One $in read. @returns {Promise<Map<string, Object>>} id -> stored document */
        readMany: function (ids, readTimeoutMs) {
            var ms = readTimeoutMs || timeoutMs;
            return withTimeout(function () {
                return cache.find({_id: {$in: ids}}, {maxTimeMS: ms}).toArray();
            }, ms).then(function (docs) {
                var found = new Map();
                docs.forEach(function (doc) { found.set(doc._id, doc); });
                return found;
            });
        },
        /** Insert-only: an existing text is never overwritten and text is never written as null. */
        saveTranslation: function (id, fields, now) {
            return bounded(function () {
                return cache.updateOne({_id: id, text: {$exists: false}}, {
                    $set: {sourceLanguage: fields.sourceLanguage || 'ko', target: fields.target, source: fields.source,
                        text: fields.text, model: fields.model, effort: fields.effort,
                        instructionsRev: fields.instructionsRev, validationRevision: writeRevision(id, fields), updatedAt: new Date(now)},
                    $unset: {lastError: ''},
                    $setOnInsert: {createdAt: new Date(now), attempts: 0}
                }, upsert);
            }).catch(ignoreDuplicate);
        },
        /** A rejected line: count the attempt unless a translation already exists. */
        recordInvalid: function (id, fields, now) {
            return bounded(function () {
                return cache.updateOne({_id: id, text: {$exists: false}, attempts: {$lt: INVALID_ATTEMPTS}}, {
                    $set: {sourceLanguage: fields.sourceLanguage || 'ko', target: fields.target, source: fields.source,
                        validationRevision: writeRevision(id, fields), lastError: fields.error, updatedAt: new Date(now)},
                    $inc: {attempts: 1},
                    $setOnInsert: {createdAt: new Date(now)}
                }, upsert);
            }).catch(ignoreDuplicate);
        },
        /** Atomic UTC-day reservation shared with warning push. @returns {Promise<boolean>} */
        reserve: function (day, limit) {
            if (!(limit > 0)) return Promise.resolve(false);
            return bounded(function () {
                return usage.findOneAndUpdate({_id: day, calls: {$lt: limit}}, {$inc: {calls: 1},
                    $setOnInsert: {failures: 0, inputTokens: 0, outputTokens: 0}},
                    Object.assign({upsert: true, maxTimeMS: timeoutMs}, writes));
            }).then(function () { return true; }, function (error) {
                if (error && error.code === 11000) return false;
                throw error;
            });
        },
        /** Best-effort counters for an already reserved day. */
        recordUsage: function (day, counts) {
            var inc = {};
            ['failures', 'inputTokens', 'outputTokens'].forEach(function (key) {
                if (counts[key] > 0) inc[key] = counts[key];
            });
            if (!Object.keys(inc).length) return Promise.resolve();
            return bounded(function () { return usage.updateOne({_id: day}, {$inc: inc}, writes); });
        },
        /**
         * Last run outcome. An idle run can be the first write of a day, so the insert must start calls at 0:
         * without it, reserve's {calls: {$lt: limit}} filter never matches that day again.
         */
        recordRun: function (day, outcome, now) {
            return bounded(function () {
                return usage.updateOne({_id: day}, {
                    $set: {lastRunAt: new Date(now), lastRunOutcome: outcome},
                    $setOnInsert: {calls: 0, failures: 0, inputTokens: 0, outputTokens: 0}
                }, upsert);
            });
        },
        /**
         * Demand-driven translation queue (#2612). Fire-and-forget from service workers with a short 200ms timer.
         * Never overwrites translation.cache; refreshes requestedAt/expiresAt on repeated demand.
         */
        enqueueDemand: function (items, now, enqueueTimeoutMs) {
            if (!Array.isArray(items) || !items.length) return Promise.resolve();
            var ms = enqueueTimeoutMs || 200;
            var requestedAt = new Date(now);
            var expiresAt = new Date(now + 24 * 3600 * 1000);
            return withTimeout(function () {
                return Promise.all(items.map(function (item) {
                    return demand.updateOne({_id: item._id}, {
                        $setOnInsert: {sourceLanguage: item.sourceLanguage, target: item.target,
                            source: item.source, scope: item.scope, createdAt: requestedAt},
                        $set: {requestedAt: requestedAt, expiresAt: expiresAt}
                    }, upsert).catch(ignoreDuplicate);
                }));
            }, ms);
        },
        /** Pending non-expired demand rows ordered oldest-requested first. */
        listPendingDemand: function (now, limit) {
            return bounded(function () {
                return demand.find({expiresAt: {$gt: new Date(now)}}, {maxTimeMS: timeoutMs})
                    .sort({requestedAt: 1}).limit(limit || 240).toArray();
            });
        },
        /** Remove fulfilled or permanently failed demand rows. */
        removeDemand: function (ids) {
            if (!Array.isArray(ids) || !ids.length) return Promise.resolve();
            return bounded(function () { return demand.deleteMany({_id: {$in: ids}}, writes); });
        },
        /** Best-effort cleanup of expired demand rows. */
        pruneExpiredDemand: function (now) {
            return bounded(function () { return demand.deleteMany({expiresAt: {$lte: new Date(now)}}, writes); });
        },
        /**
         * Active-language sliding-window touch (#2612 Option B). Fire-and-forget from service workers
         * behind an in-process debounce with a short 200ms timer. No-op when windowDays <= 0.
         */
        touchActiveLanguage: function (entry, now, windowDays, touchTimeoutMs) {
            if (!(windowDays > 0) || !entry || !entry.scope || !entry.scopeKey || !entry.target) {
                return Promise.resolve();
            }
            var ms = touchTimeoutMs || 200;
            var id = activeId(entry.scope, entry.scopeKey, entry.target);
            var lastSeenAt = new Date(now);
            var expiresAt = new Date(now + windowDays * 86400000);
            return withTimeout(function () {
                return active.updateOne({_id: id}, {
                    $set: {
                        scope: String(entry.scope),
                        scopeKey: String(entry.scopeKey),
                        sourceLanguage: entry.sourceLanguage || 'ko',
                        target: String(entry.target),
                        lastSeenAt: lastSeenAt,
                        expiresAt: expiresAt
                    },
                    $setOnInsert: {createdAt: lastSeenAt}
                }, upsert).catch(ignoreDuplicate);
            }, ms);
        },
        /** Distinct non-expired target languages active for one (scope, scopeKey). */
        listActiveTargets: function (scope, scopeKey, now, windowDays, readTimeoutMs) {
            if (!(windowDays > 0)) return Promise.resolve([]);
            var ms = readTimeoutMs || timeoutMs;
            return withTimeout(function () {
                return active.find({scope: String(scope), scopeKey: String(scopeKey), expiresAt: {$gt: new Date(now)},
                    lastSeenAt: activeAge(now, windowDays)},
                    {maxTimeMS: ms}).toArray();
            }, ms).then(function (docs) {
                var seen = Object.create(null);
                var targets = [];
                (docs || []).forEach(function (doc) {
                    if (doc && doc.target && !seen[doc.target]) {
                        seen[doc.target] = true;
                        targets.push(doc.target);
                    }
                });
                return targets;
            });
        },
        /** All non-expired active-language rows for one scope (e.g. 'forecast-narrative'). */
        listActiveForScope: function (scope, now, windowDays) {
            if (!(windowDays > 0)) return Promise.resolve([]);
            return bounded(function () {
                return active.find({scope: String(scope), expiresAt: {$gt: new Date(now)},
                    lastSeenAt: activeAge(now, windowDays)},
                    {maxTimeMS: timeoutMs}).toArray();
            });
        },
        /** Best-effort cleanup of expired active-language rows. */
        pruneExpiredActive: function (now) {
            return bounded(function () { return active.deleteMany({expiresAt: {$lte: new Date(now)}}, writes); });
        }
    };
}

module.exports = {
    create: create,
    segmentId: segmentId,
    validatedId: validatedId,
    verifiedRow: verifiedRow,
    hasText: hasText,
    sourceOnly: sourceOnly,
    VALIDATION_REVISION: VALIDATION_REVISION,
    INVALID_ATTEMPTS: INVALID_ATTEMPTS,
    activeId: activeId,
    normalizeSegment: normalizeSegment,
    withTimeout: withTimeout
};
