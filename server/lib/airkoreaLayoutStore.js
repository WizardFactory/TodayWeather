/**
 * Durable profile store for AirKorea GIF decoding layouts (local atomic disk cache + optional S3).
 * Lazily requires aws-sdk only when AIRKOREA_LAYOUT_S3_BUCKET is configured without an injected client,
 * caches reads in memory by TTL, mirrors S3 profiles to local cache, and invokes callbacks outside try/catch.
 */
'use strict';

var fs = require('fs');
var path = require('path');
var refiner = require('./airkoreaLayoutRefiner');

var DEFAULT_CACHE_PATH = path.join(__dirname, '../data/airkorea-layout-cache.json');
var DEFAULT_S3_PREFIX = 'airkorea-layouts/v1';
var DEFAULT_S3_REGION = 'ap-northeast-2';
var DEFAULT_CACHE_TTL_MS = 300000;
var DEFAULT_TIMEOUT_MS = 5000;

var memCache = {};
var s3ClientCache = {};
var tmpWriteSeq = 0;
var localWriteSeq = 0;
var s3OpEpoch = 0;
var s3KeyNotFoundEpoch = {};
var s3KeyPutEpoch = {};
var s3KeyHitEpoch = {};
var putQueueByS3Key = {};

function nextWriteSeq() {
    localWriteSeq += 1;
    return localWriteSeq;
}

function getEnv(name) {
    return (typeof process !== 'undefined' && process && process.env && process.env[name])
        ? String(process.env[name]).trim()
        : '';
}

function redactSecrets(text, extraSecrets) {
    var s = String(text || '');
    var keys = ['GEMINI_API_KEY', 'OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'AWS_SESSION_TOKEN', 'AWS_ACCESS_KEY', 'AWS_SECRET_KEY'];
    for (var i = 0; i < keys.length; i++) {
        var val = getEnv(keys[i]);
        if (val && val.length >= 6) {
            s = s.split(val).join('[REDACTED:' + keys[i] + ']');
        }
    }
    if (Array.isArray(extraSecrets)) {
        for (var j = 0; j < extraSecrets.length; j++) {
            var ex = extraSecrets[j];
            if (ex && ex.length >= 6) s = s.split(ex).join('[REDACTED]');
        }
    }
    s = s.replace(/\bAKIA[0-9A-Z]{12,}\b/g, '[REDACTED_AWS_KEY]');
    s = s.replace(/\bASIA[0-9A-Z]{12,}\b/g, '[REDACTED_AWS_KEY]');
    return s;
}

function normalizePrefix(raw) {
    var trimmed = String(raw !== undefined && raw !== null ? raw : DEFAULT_S3_PREFIX).trim().replace(/^\/+|\/+$/g, '');
    if (trimmed.indexOf('..') !== -1 || trimmed.indexOf('\\') !== -1) {
        throw new Error('Invalid AIRKOREA_LAYOUT_S3_PREFIX');
    }
    return trimmed;
}

function resolveS3Config(config) {
    var s3Cfg = (config && config.s3) || {};
    var rawBucket = s3Cfg.bucket !== undefined ? s3Cfg.bucket : getEnv('AIRKOREA_LAYOUT_S3_BUCKET');
    var bucket = String(rawBucket || '').trim();
    var rawPrefix = s3Cfg.prefix !== undefined ? s3Cfg.prefix : (getEnv('AIRKOREA_LAYOUT_S3_PREFIX') || DEFAULT_S3_PREFIX);
    var prefix = normalizePrefix(rawPrefix);
    var rawRegion = s3Cfg.region !== undefined ? s3Cfg.region : (getEnv('AIRKOREA_LAYOUT_S3_REGION') || getEnv('AWS_REGION') || DEFAULT_S3_REGION);
    var region = String(rawRegion || DEFAULT_S3_REGION).trim() || DEFAULT_S3_REGION;
    var rawTtl = s3Cfg.cacheTtlMs !== undefined ? s3Cfg.cacheTtlMs : (getEnv('AIRKOREA_LAYOUT_S3_CACHE_TTL_MS') || DEFAULT_CACHE_TTL_MS);
    var cacheTtlMs = Number.isFinite(Number(rawTtl)) && Number(rawTtl) >= 0 ? Number(rawTtl) : DEFAULT_CACHE_TTL_MS;
    var rawTimeout = s3Cfg.timeoutMs !== undefined ? s3Cfg.timeoutMs : (getEnv('AIRKOREA_LAYOUT_S3_TIMEOUT_MS') || DEFAULT_TIMEOUT_MS);
    var timeoutMs = Number.isFinite(Number(rawTimeout)) && Number(rawTimeout) > 0 ? Number(rawTimeout) : DEFAULT_TIMEOUT_MS;
    return {
        bucket: bucket,
        prefix: prefix,
        region: region,
        cacheTtlMs: cacheTtlMs,
        timeoutMs: timeoutMs
    };
}

function isS3Configured(config) {
    return Boolean(resolveS3Config(config).bucket);
}

function normalizeStreamTag(streamType) {
    if (streamType === 'PM10' || streamType === 'PM25') return streamType;
    return 'ANY';
}

function cacheKey(width, height, streamType) {
    return width + 'x' + height + ':' + normalizeStreamTag(streamType);
}

function objectKey(width, height, streamType, configOrPrefix) {
    if (!Number.isInteger(width) || width < 150 || !Number.isInteger(height) || height < 150) {
        throw new Error('Invalid canvas dimensions for layout S3 key');
    }
    var prefix;
    if (typeof configOrPrefix === 'string') {
        prefix = normalizePrefix(configOrPrefix);
    } else if (configOrPrefix && typeof configOrPrefix === 'object' &&
        !configOrPrefix.s3 && configOrPrefix.prefix !== undefined) {
        prefix = normalizePrefix(configOrPrefix.prefix);
    } else {
        prefix = resolveS3Config(configOrPrefix).prefix;
    }
    var name = width + 'x' + height + '-' + normalizeStreamTag(streamType) + '.json';
    var full = prefix ? (prefix + '/' + name) : name;
    if (full.indexOf('..') !== -1 || full.charAt(0) === '/') {
        throw new Error('Invalid layout S3 key');
    }
    return full;
}

function resolveCachePath(config) {
    var p = config && config.llm && config.llm.cachePath
        ? String(config.llm.cachePath).trim()
        : getEnv('AIRKOREA_LAYOUT_CACHE_PATH');
    return p ? path.resolve(p) : DEFAULT_CACHE_PATH;
}

function makeStoreError(reason, cause) {
    var err = new Error('INVALID_IMAGE');
    err.reason = reason || 'invalid-dynamic-profile';
    if (cause) err.cause = cause;
    return err;
}

function readCacheFileStrict(cachePath) {
    if (!cachePath || !fs.existsSync(cachePath)) {
        return { exists: false, data: { schemaVersion: 1, profiles: {}, mirrors: {}, meta: {}, mirrorMeta: {} } };
    }
    var parsed;
    try {
        parsed = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
    } catch (parseErr) {
        throw makeStoreError('invalid-local-cache', parseErr);
    }
    if (!parsed || typeof parsed !== 'object' || !parsed.profiles || typeof parsed.profiles !== 'object' ||
        Array.isArray(parsed.profiles)) {
        throw makeStoreError('invalid-local-cache');
    }
    if (parsed.mirrors !== undefined &&
        (!parsed.mirrors || typeof parsed.mirrors !== 'object' || Array.isArray(parsed.mirrors))) {
        throw makeStoreError('invalid-local-cache');
    }
    if (!parsed.mirrors) parsed.mirrors = {};
    if (!parsed.meta || typeof parsed.meta !== 'object' || Array.isArray(parsed.meta)) {
        parsed.meta = {};
    }
    if (!parsed.mirrorMeta || typeof parsed.mirrorMeta !== 'object' || Array.isArray(parsed.mirrorMeta)) {
        parsed.mirrorMeta = {};
    }
    return { exists: true, data: parsed };
}

function readCacheFileWritable(cachePath) {
    try {
        if (!cachePath || !fs.existsSync(cachePath)) {
            return { schemaVersion: 1, profiles: {}, mirrors: {}, meta: {}, mirrorMeta: {} };
        }
        var parsed = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
        if (!parsed || typeof parsed !== 'object' || !parsed.profiles || typeof parsed.profiles !== 'object' ||
            Array.isArray(parsed.profiles)) {
            return { schemaVersion: 1, profiles: {}, mirrors: {}, meta: {}, mirrorMeta: {} };
        }
        if (!parsed.mirrors || typeof parsed.mirrors !== 'object' || Array.isArray(parsed.mirrors)) {
            parsed.mirrors = {};
        }
        if (!parsed.meta || typeof parsed.meta !== 'object' || Array.isArray(parsed.meta)) {
            parsed.meta = {};
        }
        if (!parsed.mirrorMeta || typeof parsed.mirrorMeta !== 'object' || Array.isArray(parsed.mirrorMeta)) {
            parsed.mirrorMeta = {};
        }
        return parsed;
    } catch (_e) {
        return { schemaVersion: 1, profiles: {}, mirrors: {}, meta: {}, mirrorMeta: {} };
    }
}

function writeCacheDataAtomic(cachePath, data) {
    var dir = path.dirname(cachePath);
    fs.mkdirSync(dir, { recursive: true });
    tmpWriteSeq += 1;
    var pidPart = (typeof process !== 'undefined' && process && process.pid) ? process.pid : 0;
    var tmpPath = cachePath + '.' + pidPart + '.' + tmpWriteSeq + '.tmp';
    fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmpPath, cachePath);
}

function validateCacheEntry(entry, width, height) {
    try {
        refiner.validateProfileStructure(entry);
        if (entry.canvas.width !== width || entry.canvas.height !== height) {
            throw makeStoreError('dynamic-canvas-mismatch');
        }
    } catch (entryErr) {
        if (!entryErr.reason) entryErr.reason = 'invalid-dynamic-profile';
        throw entryErr;
    }
}

function lookupLocalCachedProfile(width, height, streamType, config, opts) {
    var o = opts || {};
    var allowS3Mirror = o.allowS3Mirror !== false;
    var preferMirror = Boolean(o.preferMirror);
    var excludeMirrorKeys = o.excludeMirrorKeys || {};
    var cachePath = resolveCachePath(config);
    var res = readCacheFileStrict(cachePath);
    if (!res.exists) {
        return { profile: null, key: null, origin: null, skippedMirrorKeys: [] };
    }
    var data = res.data;
    var keys = [cacheKey(width, height, streamType)];
    if (normalizeStreamTag(streamType) !== 'ANY') {
        keys.push(cacheKey(width, height, 'ANY'));
    }
    var skippedMirrorKeys = [];
    for (var i = 0; i < keys.length; i++) {
        var key = keys[i];
        var localCandidate = null;
        var mirrorCandidate = null;

        if (Object.prototype.hasOwnProperty.call(data.profiles, key) && data.profiles[key] !== undefined) {
            validateCacheEntry(data.profiles[key], width, height);
            var legacyOrigin = (data.meta[key] && data.meta[key].origin) ? data.meta[key].origin : 'local';
            if (legacyOrigin === 's3-mirror') {
                if (!allowS3Mirror) {
                    skippedMirrorKeys.push(key);
                } else if (!excludeMirrorKeys[key]) {
                    mirrorCandidate = data.profiles[key];
                }
            } else {
                localCandidate = data.profiles[key];
            }
        }

        if (Object.prototype.hasOwnProperty.call(data.mirrors, key) && data.mirrors[key] !== undefined) {
            validateCacheEntry(data.mirrors[key], width, height);
            if (!allowS3Mirror) {
                skippedMirrorKeys.push(key);
            } else if (!excludeMirrorKeys[key]) {
                mirrorCandidate = data.mirrors[key];
            }
        }

        if (preferMirror && mirrorCandidate) {
            return { profile: mirrorCandidate, key: key, origin: 's3-mirror', skippedMirrorKeys: skippedMirrorKeys };
        }
        if (localCandidate) {
            return { profile: localCandidate, key: key, origin: 'local', skippedMirrorKeys: skippedMirrorKeys };
        }
        if (mirrorCandidate) {
            return { profile: mirrorCandidate, key: key, origin: 's3-mirror', skippedMirrorKeys: skippedMirrorKeys };
        }
    }
    return { profile: null, key: null, origin: null, skippedMirrorKeys: skippedMirrorKeys };
}

function evictLocalMirrorKeys(keys, config) {
    if (!Array.isArray(keys) || keys.length === 0) return false;
    try {
        var cachePath = resolveCachePath(config);
        var state = readCacheFileStrict(cachePath);
        if (!state.exists) return false;
        var changed = false;
        keys.forEach(function (key) {
            // Corrupt non-object mirrors values remain in place so lookups continue to fail closed until cleared.
            if (Object.prototype.hasOwnProperty.call(state.data.mirrors, key) &&
                state.data.mirrors[key] !== null && typeof state.data.mirrors[key] === 'object') {
                delete state.data.mirrors[key];
                changed = true;
            }
            if (Object.prototype.hasOwnProperty.call(state.data.mirrorMeta, key) &&
                !Object.prototype.hasOwnProperty.call(state.data.mirrors, key)) {
                delete state.data.mirrorMeta[key];
                changed = true;
            }
            var origin = (state.data.meta[key] && state.data.meta[key].origin) ? state.data.meta[key].origin : 'local';
            if (origin === 's3-mirror' && Object.prototype.hasOwnProperty.call(state.data.profiles, key)) {
                delete state.data.profiles[key];
                delete state.data.meta[key];
                changed = true;
            }
        });
        if (changed) {
            state.data.updatedAt = new Date().toISOString();
            writeCacheDataAtomic(cachePath, state.data);
        }
        return changed;
    } catch (_evictErr) {
        return false;
    }
}

function getLocalCachedProfile(width, height, streamType, config) {
    return lookupLocalCachedProfile(width, height, streamType, config, { allowS3Mirror: true, preferMirror: false }).profile;
}

function saveLocalEntry(profile, streamType, config, opts) {
    refiner.validateProfileStructure(profile);
    var origin = (opts && opts.origin === 's3-mirror') ? 's3-mirror' : 'local';
    var cachePath = resolveCachePath(config);
    var data = readCacheFileWritable(cachePath);
    var key = cacheKey(profile.canvas.width, profile.canvas.height, streamType || profile.pollutant || 'ANY');
    var writeSeq = nextWriteSeq();
    var nowIso = new Date().toISOString();
    var writeToken = nowIso + ':' + process.pid + ':' + writeSeq;
    data.schemaVersion = 1;
    data.updatedAt = nowIso;
    if (origin === 's3-mirror') {
        data.mirrors[key] = profile;
        data.mirrorMeta[key] = { writeSeq: writeSeq, writeToken: writeToken, updatedAt: nowIso };
    } else {
        data.profiles[key] = profile;
        data.meta[key] = { origin: 'local', writeSeq: writeSeq, writeToken: writeToken, updatedAt: nowIso };
    }
    writeCacheDataAtomic(cachePath, data);
    return { key: key, writeSeq: writeSeq, writeToken: writeToken };
}

function saveLocalCachedProfile(profile, streamType, config, opts) {
    saveLocalEntry(profile, streamType, config, opts);
    return true;
}

function promoteLocalToMirrorIfCurrent(profile, streamTag, config, writeToken, bodyStr) {
    var cachePath = resolveCachePath(config);
    var data = readCacheFileWritable(cachePath);
    var key = cacheKey(profile.canvas.width, profile.canvas.height, streamTag || profile.pollutant || 'ANY');
    var currentMeta = data.meta[key];
    var currentMatches = Boolean(
        currentMeta &&
        currentMeta.writeToken === writeToken &&
        Object.prototype.hasOwnProperty.call(data.profiles, key) &&
        JSON.stringify(data.profiles[key], null, 2) === bodyStr
    );
    if (!currentMatches) {
        return { promoted: false, superseded: true };
    }
    var nowIso = new Date().toISOString();
    data.schemaVersion = 1;
    data.updatedAt = nowIso;
    data.mirrors[key] = profile;
    data.mirrorMeta[key] = { writeSeq: currentMeta.writeSeq || 0, writeToken: writeToken, updatedAt: nowIso };
    delete data.profiles[key];
    delete data.meta[key];
    writeCacheDataAtomic(cachePath, data);
    return { promoted: true, superseded: false };
}

function getS3Client(s3cfg, opts) {
    if (opts && opts.s3Client) return opts.s3Client;
    var cacheId = s3cfg.region + ':' + s3cfg.timeoutMs;
    if (!s3ClientCache[cacheId]) {
        var AWS = require('aws-sdk');
        s3ClientCache[cacheId] = new AWS.S3({
            region: s3cfg.region,
            maxRetries: 2,
            httpOptions: { connectTimeout: Math.min(2000, s3cfg.timeoutMs), timeout: s3cfg.timeoutMs }
        });
    }
    return s3ClientCache[cacheId];
}

function callS3Op(client, method, params, cb) {
    var mode = 'pending';
    var syncArgs = null;
    var asyncReady = false;

    function finish(err, data) {
        if (mode !== 'pending') return;
        if (!asyncReady) {
            mode = 'sync';
            syncArgs = [err, data];
            return;
        }
        mode = 'done';
        cb(err, data);
    }

    var ret;
    var callErr = null;
    var usedCallback = false;
    try {
        if (client[method].length >= 2) {
            usedCallback = true;
            ret = client[method](params, finish);
        } else {
            ret = client[method](params);
        }
    } catch (err) {
        callErr = err;
    }
    asyncReady = true;

    if (mode === 'sync') {
        mode = 'done';
        cb(syncArgs[0], syncArgs[1]);
        return;
    }
    if (callErr) {
        finish(callErr);
        return;
    }
    if (usedCallback) {
        return;
    }
    if (ret && typeof ret.promise === 'function') {
        ret.promise().then(
            function (data) { finish(null, data); },
            function (err) { finish(err); }
        );
        return;
    }
    if (ret && typeof ret.then === 'function') {
        ret.then(
            function (data) { finish(null, data); },
            function (err) { finish(err); }
        );
        return;
    }
    if (client[method].length < 2) {
        finish(new Error('Unsupported S3 client response for ' + method));
    }
}

function isNotFoundS3Error(err) {
    return Boolean(err && (err.code === 'NoSuchKey' || err.code === 'NotFound' || err.statusCode === 404));
}

function isAccessDeniedS3Error(err) {
    return Boolean(err && (err.code === 'AccessDenied' || err.statusCode === 403));
}

function memKey(s3cfg, width, height, streamTag) {
    return s3cfg.bucket + '|' + s3cfg.prefix + '|' + width + 'x' + height + '|' + streamTag;
}

function getMemCached(key) {
    var entry = memCache[key];
    if (!entry) return { hit: false };
    if (Date.now() < entry.expiresAt) return { hit: true, value: entry.value };
    delete memCache[key];
    return { hit: false };
}

function setMemCached(key, value, ttlMs, sourceS3ObjId, epoch) {
    if (ttlMs > 0) {
        memCache[key] = {
            expiresAt: Date.now() + ttlMs,
            value: value,
            sourceS3ObjId: sourceS3ObjId || null,
            epoch: Number.isFinite(epoch) ? epoch : 0
        };
    }
}

function s3ObjectId(bucket, key) {
    return bucket + '|' + key;
}

function invalidateMemCacheForS3Key(s3cfg, width, height, keyStreamTag, s3ObjId, reqEpoch) {
    var primaryKey = memKey(s3cfg, width, height, keyStreamTag);
    var primaryEntry = memCache[primaryKey];
    if (primaryEntry &&
        (primaryEntry.sourceS3ObjId === s3ObjId || primaryEntry.sourceS3ObjId === null) &&
        (primaryEntry.epoch || 0) <= reqEpoch) {
        delete memCache[primaryKey];
    }
    if (keyStreamTag === 'ANY') {
        ['PM10', 'PM25'].forEach(function (st) {
            var sk = memKey(s3cfg, width, height, st);
            var entry = memCache[sk];
            if (entry && entry.sourceS3ObjId === s3ObjId && (entry.epoch || 0) <= reqEpoch) {
                delete memCache[sk];
            }
        });
    }
}

function decodeS3Body(data) {
    if (!data || data.Body === undefined || data.Body === null) {
        throw new Error('Empty S3 profile object');
    }
    if (typeof Buffer !== 'undefined' && Buffer.isBuffer(data.Body)) {
        return data.Body.toString('utf8');
    }
    if (data.Body instanceof Uint8Array) {
        return Buffer.from(data.Body).toString('utf8');
    }
    return String(data.Body);
}

function safeLogWarn(msg) {
    if (typeof log !== 'undefined' && log && typeof log.warn === 'function') {
        log.warn(redactSecrets(msg));
    }
}

/**
 * Look up a validated AirKoreaLayoutProfile from S3 (with memory TTL cache + local mirror/fallback),
 * falling back cleanly to local disk cache when S3 is unconfigured or transiently unavailable.
 */
function getProfileAsync(width, height, streamType, config, opts, cb) {
    if (typeof opts === 'function') {
        cb = opts;
        opts = {};
    }
    opts = opts || {};

    if (!Number.isInteger(width) || width < 150 || !Number.isInteger(height) || height < 150) {
        if (cb) cb(makeStoreError('invalid-shape'));
        return;
    }

    var streamTag = normalizeStreamTag(streamType);
    var s3cfg;
    try {
        s3cfg = resolveS3Config(config);
    } catch (cfgErr) {
        if (cb) cb(makeStoreError('invalid-s3-config', cfgErr));
        return;
    }
    if (!s3cfg.bucket) {
        var localOnly = null;
        var localErr = null;
        try {
            localOnly = getLocalCachedProfile(width, height, streamTag, config);
        } catch (err) {
            localErr = err;
        }
        if (cb) cb(localErr, localErr ? undefined : localOnly);
        return;
    }

    var mKey = memKey(s3cfg, width, height, streamTag);
    var mem = getMemCached(mKey);
    if (mem.hit) {
        if (mem.value === null) {
            var negLocalRes = null;
            var negLocalErr = null;
            try {
                negLocalRes = lookupLocalCachedProfile(width, height, streamTag, config, { allowS3Mirror: false });
            } catch (leNeg) {
                negLocalErr = leNeg;
            }
            if (negLocalErr) {
                if (cb) cb(negLocalErr);
                return;
            }
            if (negLocalRes && negLocalRes.profile) {
                delete memCache[mKey];
                setMemCached(mKey, negLocalRes.profile, s3cfg.cacheTtlMs, null, s3OpEpoch);
                if (cb) cb(null, negLocalRes.profile);
                return;
            }
            if (cb) cb(null, null);
            return;
        }
        if (cb) cb(null, mem.value);
        return;
    }

    var client;
    try {
        client = getS3Client(s3cfg, opts);
    } catch (clientErr) {
        safeLogWarn('LayoutStore> Failed to initialize S3 client, using local cache: ' +
            (clientErr && clientErr.message ? clientErr.message : clientErr));
        var fbClientErr = null;
        var fbProfile = null;
        try {
            fbProfile = lookupLocalCachedProfile(width, height, streamTag, config, { allowS3Mirror: true, preferMirror: true }).profile;
        } catch (le) {
            fbClientErr = le;
        }
        if (cb) cb(fbClientErr, fbClientErr ? undefined : fbProfile);
        return;
    }

    var keysToTry = [];
    try {
        keysToTry.push(objectKey(width, height, streamTag, s3cfg.prefix));
        if (streamTag !== 'ANY') {
            keysToTry.push(objectKey(width, height, 'ANY', s3cfg.prefix));
        }
    } catch (keyErr) {
        if (cb) cb(makeStoreError('invalid-shape', keyErr));
        return;
    }
    var accessDeniedErr = null;
    var notFoundCacheKeys = {};
    var getStartEpoch = s3OpEpoch;
    var keyReqEpochs = [];
    var sawSupersededNotFound = false;

    function fallbackLocalWithMirrors(warnPrefix, errObj) {
        if (warnPrefix && errObj) {
            safeLogWarn(warnPrefix + ': ' + (errObj.message || errObj));
        }
        var localFb = null;
        var localFbErr = null;
        try {
            localFb = lookupLocalCachedProfile(width, height, streamTag, config, {
                allowS3Mirror: true,
                preferMirror: true,
                excludeMirrorKeys: notFoundCacheKeys
            }).profile;
        } catch (le2) {
            localFbErr = le2;
        }
        if (cb) cb(localFbErr, localFbErr ? undefined : localFb);
    }

    function tryKey(idx) {
        if (idx >= keysToTry.length) {
            if (accessDeniedErr) {
                fallbackLocalWithMirrors('LayoutStore> S3 getObject returned 403/AccessDenied on stream key for s3://' +
                    s3cfg.bucket + '/' + keysToTry[0] + ', falling back to local cache', accessDeniedErr);
                return;
            }
            var localMissRes = null;
            var localMissErr = null;
            try {
                localMissRes = lookupLocalCachedProfile(width, height, streamTag, config, { allowS3Mirror: false });
            } catch (leMiss) {
                localMissErr = leMiss;
            }
            if (localMissErr) {
                if (cb) cb(localMissErr);
                return;
            }
            var newerRemoteEvent = keysToTry.some(function (k, ki) {
                var id = s3ObjectId(s3cfg.bucket, k);
                var cmpEpoch = Number.isFinite(keyReqEpochs[ki]) ? keyReqEpochs[ki] : getStartEpoch;
                return (s3KeyPutEpoch[id] || 0) > cmpEpoch || (s3KeyHitEpoch[id] || 0) > cmpEpoch;
            });
            var lastReqEpoch = keyReqEpochs.length > 0 ? keyReqEpochs[keyReqEpochs.length - 1] : getStartEpoch;
            var curMem = memCache[mKey];
            var memIsNewer = Boolean(curMem && Date.now() < curMem.expiresAt && (curMem.epoch || 0) > lastReqEpoch);
            if (!sawSupersededNotFound && !newerRemoteEvent &&
                localMissRes && localMissRes.skippedMirrorKeys.length > 0) {
                evictLocalMirrorKeys(localMissRes.skippedMirrorKeys, config);
            }
            if (localMissRes && localMissRes.profile) {
                if (!sawSupersededNotFound && !newerRemoteEvent && !memIsNewer) {
                    setMemCached(mKey, localMissRes.profile, s3cfg.cacheTtlMs, null, lastReqEpoch);
                }
                if (cb) cb(null, localMissRes.profile);
                return;
            }
            if (!sawSupersededNotFound && !newerRemoteEvent && !memIsNewer) {
                setMemCached(mKey, null, s3cfg.cacheTtlMs, null, lastReqEpoch);
            }
            if (cb) cb(null, null);
            return;
        }
        var key = keysToTry[idx];
        var keyStreamTag = (idx === 0) ? streamTag : 'ANY';
        var keyCacheId = cacheKey(width, height, keyStreamTag);
        var s3ObjId = s3ObjectId(s3cfg.bucket, key);
        var reqEpoch = ++s3OpEpoch;
        keyReqEpochs[idx] = reqEpoch;
        callS3Op(client, 'getObject', { Bucket: s3cfg.bucket, Key: key }, function (err, data) {
            if (err) {
                if (isNotFoundS3Error(err)) {
                    if ((s3KeyPutEpoch[s3ObjId] || 0) > reqEpoch || (s3KeyHitEpoch[s3ObjId] || 0) > reqEpoch) {
                        sawSupersededNotFound = true;
                        tryKey(idx + 1);
                        return;
                    }
                    s3KeyNotFoundEpoch[s3ObjId] = Math.max(s3KeyNotFoundEpoch[s3ObjId] || 0, reqEpoch);
                    notFoundCacheKeys[keyCacheId] = true;
                    invalidateMemCacheForS3Key(s3cfg, width, height, keyStreamTag, s3ObjId, reqEpoch);
                    evictLocalMirrorKeys([keyCacheId], config);
                    tryKey(idx + 1);
                    return;
                }
                if (isAccessDeniedS3Error(err) && idx + 1 < keysToTry.length) {
                    accessDeniedErr = err;
                    tryKey(idx + 1);
                    return;
                }
                fallbackLocalWithMirrors('LayoutStore> S3 getObject failed for s3://' + s3cfg.bucket + '/' + key +
                    ', falling back to local cache', err);
                return;
            }

            var latestNotFound = s3KeyNotFoundEpoch[s3ObjId] || 0;
            var latestPut = s3KeyPutEpoch[s3ObjId] || 0;
            var latestHit = s3KeyHitEpoch[s3ObjId] || 0;
            if (latestNotFound > reqEpoch && latestNotFound >= latestPut && latestNotFound >= latestHit) {
                notFoundCacheKeys[keyCacheId] = true;
                tryKey(idx + 1);
                return;
            }

            var parsedProfile = null;
            var validateErr = null;
            try {
                var parsed = JSON.parse(decodeS3Body(data));
                refiner.validateProfileStructure(parsed);
                if (parsed.canvas.width !== width || parsed.canvas.height !== height) {
                    var cErr = new Error('INVALID_IMAGE');
                    cErr.reason = 'dynamic-canvas-mismatch';
                    throw cErr;
                }
                parsedProfile = parsed;
                var sameKeySuperseded = (latestPut > reqEpoch || latestHit > reqEpoch);
                var higherKeyUpdated = sawSupersededNotFound;
                if (!higherKeyUpdated) {
                    for (var hj = 0; hj < idx; hj++) {
                        var hId = s3ObjectId(s3cfg.bucket, keysToTry[hj]);
                        var hEpoch = Number.isFinite(keyReqEpochs[hj]) ? keyReqEpochs[hj] : getStartEpoch;
                        if ((s3KeyPutEpoch[hId] || 0) > hEpoch || (s3KeyHitEpoch[hId] || 0) > hEpoch) {
                            higherKeyUpdated = true;
                            break;
                        }
                    }
                }
                if (!sameKeySuperseded) {
                    s3KeyHitEpoch[s3ObjId] = reqEpoch;
                    try {
                        saveLocalCachedProfile(parsedProfile, keyStreamTag, config, { origin: 's3-mirror' });
                    } catch (_mirrorErr) {
                        // Best-effort local disk mirror
                    }
                    var existingMem = memCache[mKey];
                    var existingFromHigherKey = Boolean(idx > 0 && existingMem && Date.now() < existingMem.expiresAt &&
                        existingMem.sourceS3ObjId && existingMem.sourceS3ObjId !== s3ObjId);
                    var existingSameKeyNewer = Boolean(existingMem && Date.now() < existingMem.expiresAt &&
                        existingMem.sourceS3ObjId === s3ObjId && (existingMem.epoch || 0) > reqEpoch);
                    if (!higherKeyUpdated && !existingFromHigherKey && !existingSameKeyNewer) {
                        setMemCached(mKey, parsedProfile, s3cfg.cacheTtlMs, s3ObjId, reqEpoch);
                    }
                }
            } catch (parseOrSchemaErr) {
                if (!parseOrSchemaErr.reason) parseOrSchemaErr.reason = 'invalid-dynamic-profile';
                validateErr = parseOrSchemaErr;
            }
            if (validateErr) {
                if (cb) cb(validateErr);
                return;
            }
            if (cb) cb(null, parsedProfile);
        });
    }

    tryKey(0);
}

function clearNegativeMemEntriesForSave(s3cfg, width, height, streamTag) {
    var skPrimary = memKey(s3cfg, width, height, streamTag);
    if (memCache[skPrimary] && memCache[skPrimary].value === null) {
        delete memCache[skPrimary];
    }
    if (streamTag === 'ANY') {
        ['PM10', 'PM25'].forEach(function (st) {
            var sk = memKey(s3cfg, width, height, st);
            if (memCache[sk] && memCache[sk].value === null) {
                delete memCache[sk];
            }
        });
    }
}

function invalidateStaleMemEntriesForPut(s3cfg, width, height, streamTag, s3ObjId, putEpoch) {
    if (streamTag === 'ANY') {
        ['PM10', 'PM25'].forEach(function (st) {
            var sk = memKey(s3cfg, width, height, st);
            var entry = memCache[sk];
            if (entry &&
                (entry.value === null || entry.sourceS3ObjId === null || entry.sourceS3ObjId === s3ObjId) &&
                (entry.epoch || 0) < putEpoch) {
                delete memCache[sk];
            }
        });
    }
}

function drainS3PutQueue(s3ObjId) {
    var q = putQueueByS3Key[s3ObjId];
    if (!q || q.active || q.items.length === 0) return;
    q.active = true;
    var task = q.items.shift();
    var settled = false;

    function onPutDone(err) {
        if (settled) return;
        settled = true;
        var cbErr = null;
        var cbRes = null;
        if (err) {
            var redacted = redactSecrets(err.message || err);
            if (task.opts.strictS3) {
                cbErr = err;
            } else {
                if (task.localSaved) {
                    clearNegativeMemEntriesForSave(task.s3cfg, task.profile.canvas.width, task.profile.canvas.height, task.streamTag);
                }
                safeLogWarn('LayoutStore> S3 putObject failed for s3://' + task.s3cfg.bucket + '/' + task.key + ': ' + redacted);
                cbRes = {
                    localSaved: task.localSaved,
                    s3Uploaded: false,
                    bucket: task.s3cfg.bucket,
                    key: task.key,
                    s3Error: redacted
                };
            }
        } else {
            var putEpoch = ++s3OpEpoch;
            s3KeyPutEpoch[task.s3ObjId] = putEpoch;
            var promo = null;
            try {
                promo = promoteLocalToMirrorIfCurrent(task.profile, task.streamTag, task.config, task.savedEntry.writeToken, task.bodyStr);
            } catch (_mirrorMarkErr) {
                promo = null;
            }
            if (promo && promo.superseded) {
                delete memCache[task.mKeyPut];
            } else {
                setMemCached(task.mKeyPut, task.profile, task.s3cfg.cacheTtlMs, task.s3ObjId, putEpoch);
            }
            invalidateStaleMemEntriesForPut(
                task.s3cfg,
                task.profile.canvas.width,
                task.profile.canvas.height,
                task.streamTag,
                task.s3ObjId,
                putEpoch
            );
            cbRes = {
                localSaved: task.localSaved,
                s3Uploaded: true,
                bucket: task.s3cfg.bucket,
                key: task.key
            };
        }

        var caughtCbErr = null;
        var threwCb = false;
        try {
            if (task.cb) {
                if (cbErr) task.cb(cbErr);
                else task.cb(null, cbRes);
            }
        } catch (userCbErr) {
            caughtCbErr = userCbErr;
            threwCb = true;
        }
        if (putQueueByS3Key[task.s3ObjId] === q) {
            q.active = false;
            if (q.items.length === 0) {
                delete putQueueByS3Key[task.s3ObjId];
            } else {
                drainS3PutQueue(task.s3ObjId);
            }
        }
        if (threwCb) {
            throw caughtCbErr;
        }
    }

    try {
        callS3Op(task.client, 'putObject', {
            Bucket: task.s3cfg.bucket,
            Key: task.key,
            Body: task.bodyStr,
            ContentType: 'application/json',
            ServerSideEncryption: 'AES256'
        }, onPutDone);
    } catch (dispatchErr) {
        if (!settled) {
            onPutDone(dispatchErr);
        } else {
            throw dispatchErr;
        }
    }
}

function enqueueS3Put(s3ObjId, task) {
    if (!putQueueByS3Key[s3ObjId]) {
        putQueueByS3Key[s3ObjId] = { active: false, items: [] };
    }
    putQueueByS3Key[s3ObjId].items.push(task);
    drainS3PutQueue(s3ObjId);
}

/**
 * Validate and persist a layout profile atomically to local cache and (when configured) upload to S3
 * with ServerSideEncryption AES256 and private bucket defaults (no ACL).
 */
function saveProfileAsync(profile, streamType, config, opts, cb) {
    if (typeof opts === 'function') {
        cb = opts;
        opts = {};
    }
    opts = opts || {};

    var streamTag = normalizeStreamTag(streamType || (profile && profile.pollutant));
    var localSaved = false;
    var savedEntry = null;
    var prepErr = null;
    var s3cfg = null;
    var key = null;
    try {
        refiner.validateProfileStructure(profile);
        savedEntry = saveLocalEntry(profile, streamTag, config, { origin: 'local' });
        localSaved = Boolean(savedEntry);
        s3cfg = resolveS3Config(config);
        if (s3cfg.bucket) {
            key = objectKey(profile.canvas.width, profile.canvas.height, streamTag, s3cfg.prefix);
        }
    } catch (err) {
        prepErr = err;
    }
    if (prepErr) {
        if (cb) cb(prepErr);
        return;
    }

    if (!s3cfg.bucket) {
        if (cb) cb(null, { localSaved: localSaved, s3Uploaded: false, bucket: '', key: null });
        return;
    }

    var client;
    try {
        client = getS3Client(s3cfg, opts);
    } catch (clientErr) {
        var msg = redactSecrets(clientErr && clientErr.message ? clientErr.message : clientErr);
        if (opts.strictS3) {
            if (cb) cb(clientErr);
            return;
        }
        if (localSaved) {
            clearNegativeMemEntriesForSave(s3cfg, profile.canvas.width, profile.canvas.height, streamTag);
        }
        safeLogWarn('LayoutStore> S3 client init failed during save: ' + msg);
        if (cb) {
            cb(null, {
                localSaved: localSaved,
                s3Uploaded: false,
                bucket: s3cfg.bucket,
                key: key,
                s3Error: msg
            });
        }
        return;
    }

    var bodyStr = JSON.stringify(profile, null, 2);
    var s3ObjId = s3ObjectId(s3cfg.bucket, key);
    enqueueS3Put(s3ObjId, {
        s3ObjId: s3ObjId,
        client: client,
        s3cfg: s3cfg,
        profile: profile,
        streamTag: streamTag,
        config: config,
        opts: opts,
        key: key,
        bodyStr: bodyStr,
        localSaved: localSaved,
        savedEntry: savedEntry,
        mKeyPut: memKey(s3cfg, profile.canvas.width, profile.canvas.height, streamTag),
        cb: cb
    });
}

function resetRuntimeState() {
    memCache = {};
    s3ClientCache = {};
    s3OpEpoch = 0;
    s3KeyNotFoundEpoch = {};
    s3KeyPutEpoch = {};
    s3KeyHitEpoch = {};
    putQueueByS3Key = {};
}

module.exports = {
    DEFAULT_S3_PREFIX: DEFAULT_S3_PREFIX,
    DEFAULT_S3_REGION: DEFAULT_S3_REGION,
    redactSecrets: redactSecrets,
    resolveS3Config: resolveS3Config,
    isS3Configured: isS3Configured,
    objectKey: objectKey,
    resolveCachePath: resolveCachePath,
    getLocalCachedProfile: getLocalCachedProfile,
    saveLocalCachedProfile: saveLocalCachedProfile,
    getProfileAsync: getProfileAsync,
    saveProfileAsync: saveProfileAsync,
    resetRuntimeState: resetRuntimeState
};
