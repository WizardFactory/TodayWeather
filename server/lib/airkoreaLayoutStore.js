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

function readCacheFile(cachePath) {
    try {
        if (!cachePath || !fs.existsSync(cachePath)) {
            return { schemaVersion: 1, profiles: {} };
        }
        var parsed = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
        if (!parsed || typeof parsed !== 'object' || !parsed.profiles || typeof parsed.profiles !== 'object') {
            return { schemaVersion: 1, profiles: {} };
        }
        return parsed;
    } catch (_e) {
        return { schemaVersion: 1, profiles: {} };
    }
}

function isValidEntryForCanvas(entry, width, height) {
    if (!entry || typeof entry !== 'object') return false;
    try {
        refiner.validateProfileStructure(entry);
        return entry.canvas.width === width && entry.canvas.height === height;
    } catch (_err) {
        return false;
    }
}

function getLocalCachedProfile(width, height, streamType, config) {
    var cachePath = resolveCachePath(config);
    var data = readCacheFile(cachePath);
    var specific = data.profiles[cacheKey(width, height, streamType)];
    if (isValidEntryForCanvas(specific, width, height)) return specific;
    var anyEntry = data.profiles[cacheKey(width, height, 'ANY')];
    if (isValidEntryForCanvas(anyEntry, width, height)) return anyEntry;
    return null;
}

function saveLocalCachedProfile(profile, streamType, config) {
    refiner.validateProfileStructure(profile);
    var cachePath = resolveCachePath(config);
    var dir = path.dirname(cachePath);
    fs.mkdirSync(dir, { recursive: true });
    var data = readCacheFile(cachePath);
    var key = cacheKey(profile.canvas.width, profile.canvas.height, streamType || profile.pollutant || 'ANY');
    data.schemaVersion = 1;
    data.updatedAt = new Date().toISOString();
    data.profiles[key] = profile;
    tmpWriteSeq += 1;
    var pidPart = (typeof process !== 'undefined' && process && process.pid) ? process.pid : 0;
    var tmpPath = cachePath + '.' + pidPart + '.' + tmpWriteSeq + '.tmp';
    fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmpPath, cachePath);
    return true;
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

function setMemCached(key, value, ttlMs) {
    if (ttlMs > 0) {
        memCache[key] = { expiresAt: Date.now() + ttlMs, value: value };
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

    var streamTag = normalizeStreamTag(streamType);
    var s3cfg = resolveS3Config(config);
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
            fbProfile = getLocalCachedProfile(width, height, streamTag, config);
        } catch (le) {
            fbClientErr = le;
        }
        if (cb) cb(fbClientErr, fbClientErr ? undefined : fbProfile);
        return;
    }

    var keysToTry = [objectKey(width, height, streamTag, s3cfg.prefix)];
    if (streamTag !== 'ANY') {
        keysToTry.push(objectKey(width, height, 'ANY', s3cfg.prefix));
    }

    function tryKey(idx) {
        if (idx >= keysToTry.length) {
            var localMissFb = null;
            var localMissErr = null;
            try {
                localMissFb = getLocalCachedProfile(width, height, streamTag, config);
            } catch (leMiss) {
                localMissErr = leMiss;
            }
            if (localMissErr) {
                if (cb) cb(localMissErr);
                return;
            }
            if (localMissFb) {
                setMemCached(mKey, localMissFb, s3cfg.cacheTtlMs);
                if (cb) cb(null, localMissFb);
                return;
            }
            setMemCached(mKey, null, s3cfg.cacheTtlMs);
            if (cb) cb(null, null);
            return;
        }
        var key = keysToTry[idx];
        callS3Op(client, 'getObject', { Bucket: s3cfg.bucket, Key: key }, function (err, data) {
            if (err) {
                if (isNotFoundS3Error(err)) {
                    tryKey(idx + 1);
                    return;
                }
                safeLogWarn('LayoutStore> S3 getObject failed for s3://' + s3cfg.bucket + '/' + key +
                    ', falling back to local cache: ' + (err.message || err));
                var localFb = null;
                var localFbErr = null;
                try {
                    localFb = getLocalCachedProfile(width, height, streamTag, config);
                } catch (le2) {
                    localFbErr = le2;
                }
                if (cb) cb(localFbErr, localFbErr ? undefined : localFb);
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
                setMemCached(mKey, parsedProfile, s3cfg.cacheTtlMs);
                try {
                    saveLocalCachedProfile(parsedProfile, parsedProfile.pollutant || streamTag, config);
                } catch (_mirrorErr) {
                    // Best-effort local disk mirror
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
    var prepErr = null;
    var s3cfg = null;
    var key = null;
    try {
        refiner.validateProfileStructure(profile);
        localSaved = saveLocalCachedProfile(profile, streamTag, config);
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

    function clearNegativeMemEntries() {
        var skPrimary = memKey(s3cfg, profile.canvas.width, profile.canvas.height, streamTag);
        if (memCache[skPrimary] && memCache[skPrimary].value === null) {
            delete memCache[skPrimary];
        }
        if (streamTag === 'ANY') {
            ['PM10', 'PM25'].forEach(function (st) {
                var sk = memKey(s3cfg, profile.canvas.width, profile.canvas.height, st);
                if (memCache[sk] && memCache[sk].value === null) {
                    delete memCache[sk];
                }
            });
        }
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
        if (localSaved) clearNegativeMemEntries();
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
    callS3Op(client, 'putObject', {
        Bucket: s3cfg.bucket,
        Key: key,
        Body: bodyStr,
        ContentType: 'application/json',
        ServerSideEncryption: 'AES256'
    }, function (err) {
        if (err) {
            var redacted = redactSecrets(err.message || err);
            if (opts.strictS3) {
                if (cb) cb(err);
                return;
            }
            if (localSaved) clearNegativeMemEntries();
            safeLogWarn('LayoutStore> S3 putObject failed for s3://' + s3cfg.bucket + '/' + key + ': ' + redacted);
            if (cb) {
                cb(null, {
                    localSaved: localSaved,
                    s3Uploaded: false,
                    bucket: s3cfg.bucket,
                    key: key,
                    s3Error: redacted
                });
            }
            return;
        }
        setMemCached(memKey(s3cfg, profile.canvas.width, profile.canvas.height, streamTag), profile, s3cfg.cacheTtlMs);
        clearNegativeMemEntries();
        if (cb) {
            cb(null, {
                localSaved: localSaved,
                s3Uploaded: true,
                bucket: s3cfg.bucket,
                key: key
            });
        }
    });
}

function resetRuntimeState() {
    memCache = {};
    s3ClientCache = {};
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
