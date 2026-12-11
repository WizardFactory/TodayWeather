/**
 * Runtime & offline Vision LLM calibrator for unknown AirKorea GIF layouts.
 * Tries configured providers (default: gemini -> openai -> anthropic), enforces
 * deterministic pixel/frame/coastline verification before admitting any profile,
 * deduplicates concurrent attempts, applies failure cooldowns, and redacts secrets.
 */
'use strict';

var fs = require('fs');
var path = require('path');
var https = require('https');
var pngEncoder = require('./airkoreaPngEncoder');
var refiner = require('./airkoreaLayoutRefiner');
var layout = require('./airkoreaImageLayout');
var layoutStore = require('./airkoreaLayoutStore');

var DEFAULT_PROVIDERS = ['gemini', 'openai', 'anthropic'];
var DEFAULT_MODELS = {
    gemini: 'gemini-4-neon',
    openai: 'gpt-6.2-astra',
    anthropic: 'claude-fable-5-2'
};
var DEFAULT_TIMEOUT_MS = 60000;
var DEFAULT_COOLDOWN_MS = 1800000;

// Worker-process runtime state (shared across parser instances in the same gather worker)
var inFlightByKey = {};
var cooldownUntilByKey = {};

function redactSecrets(text, extraSecrets) {
    var s = String(text || '');
    var keys = ['GEMINI_API_KEY', 'OPENAI_API_KEY', 'ANTHROPIC_API_KEY'];
    for (var i = 0; i < keys.length; i++) {
        var val = process && process.env && process.env[keys[i]];
        if (val && val.length >= 6) {
            s = s.split(val).join('[REDACTED:' + keys[i] + ']');
        }
    }
    if (Array.isArray(extraSecrets)) {
        for (var j = 0; j < extraSecrets.length; j++) {
            var ex = extraSecrets[j];
            if (ex && ex.length >= 6) {
                s = s.split(ex).join('[REDACTED]');
            }
        }
    }
    s = s.replace(/\bAIza[0-9A-Za-z_-]{16,}\b/g, '[REDACTED_KEY]');
    s = s.replace(/\bAQ\.[0-9A-Za-z._-]{12,}\b/g, '[REDACTED_KEY]');
    s = s.replace(/\bsk-[A-Za-z0-9_-]{12,}\b/g, '[REDACTED_KEY]');
    return s;
}

function getEnv(name) {
    return (typeof process !== 'undefined' && process.env && process.env[name]) ? String(process.env[name]).trim() : '';
}

function getProviderKey(providerName) {
    if (providerName === 'gemini') return getEnv('GEMINI_API_KEY');
    if (providerName === 'openai') return getEnv('OPENAI_API_KEY');
    if (providerName === 'anthropic') return getEnv('ANTHROPIC_API_KEY');
    return '';
}

function parseProviderList(config) {
    var raw = config && config.llm && config.llm.providers !== undefined
        ? config.llm.providers
        : (getEnv('AIRKOREA_LLM_PROVIDERS') || DEFAULT_PROVIDERS.join(','));
    var parts = Array.isArray(raw) ? raw : String(raw).split(',');
    var out = [];
    for (var i = 0; i < parts.length; i++) {
        var name = String(parts[i] || '').trim().toLowerCase();
        if (name === 'gemini' || name === 'openai' || name === 'anthropic') {
            if (out.indexOf(name) === -1) out.push(name);
        }
    }
    return out.length > 0 ? out : DEFAULT_PROVIDERS.slice();
}

function getModelName(providerName, config) {
    var models = (config && config.llm && config.llm.models) || {};
    if (models[providerName]) return String(models[providerName]);
    if (providerName === 'gemini') return getEnv('AIRKOREA_LLM_GEMINI_MODEL') || DEFAULT_MODELS.gemini;
    if (providerName === 'openai') return getEnv('AIRKOREA_LLM_OPENAI_MODEL') || DEFAULT_MODELS.openai;
    if (providerName === 'anthropic') return getEnv('AIRKOREA_LLM_ANTHROPIC_MODEL') || DEFAULT_MODELS.anthropic;
    return '';
}

function isAutoCalibrateEnabled(config) {
    var flag = config && config.llm && config.llm.autoCalibrate !== undefined
        ? config.llm.autoCalibrate
        : (getEnv('AIRKOREA_LLM_AUTO_CALIBRATE') || 'auto');
    if (flag === false || flag === 'false' || flag === '0') return false;
    if (flag === true || flag === 'true' || flag === '1') return true;
    var providers = parseProviderList(config);
    for (var i = 0; i < providers.length; i++) {
        if (getProviderKey(providers[i])) return true;
    }
    return false;
}

function resolveCachePath(config) {
    return layoutStore.resolveCachePath(config);
}

function cacheKey(width, height, streamType) {
    return width + 'x' + height + ':' + (streamType || 'ANY');
}

function getCachedProfile(width, height, streamType, config) {
    return layoutStore.getLocalCachedProfile(width, height, streamType, config);
}

function saveCachedProfile(profile, streamType, config) {
    return layoutStore.saveLocalCachedProfile(profile, streamType, config);
}

function buildCalibrationPrompt(width, height, frameCount) {
    var hasLast = frameCount > 1;
    return [
        'Analyze ' + (hasLast ? 'these two AirKorea fine-dust forecast animation frames' : 'this AirKorea fine-dust forecast image') +
            ' (canvas ' + width + 'x' + height + ' pixels, top-left origin (0,0)).',
        hasLast ? 'Image 1 is the first frame (index 0). Image 2 is the last frame (index ' + (frameCount - 1) + ').' : 'Image 1 is frame 0.',
        'Return ONLY valid JSON with these exact keys:',
        '- canvas_width (integer, must equal ' + width + ')',
        '- canvas_height (integer, must equal ' + height + ')',
        '- pollutant ("PM10" or "PM2.5")',
        '- first_frame_timestamp_kst (exact timestamp string in Image 1 header, or null if absent)',
        '- last_frame_timestamp_kst (exact timestamp string in ' + (hasLast ? 'Image 2' : 'Image 1') + ' header, or null if absent)',
        '- legend_orientation ("horizontal" or "vertical")',
        '- legend_direction ("low_to_high" when blue/0 is left or top and red/max is right or bottom; "high_to_low" when red/max is left or top and blue/0 is right or bottom)',
        '- legend_style ("continuous" or "discrete")',
        '- legend_tick_numbers (array of printed numeric scale labels sorted strictly ascending from lowest 0 to highest value)',
        '- legend_bar_bbox_px ([x1, y1, x2, y2] tight bounding box of the colored legend bar ONLY, excluding tick text labels)',
        '- legend_box_bbox_px ([x1, y1, x2, y2] of the legend panel container if drawn INSIDE map_bbox_px, otherwise null)',
        '- map_bbox_px ([x1, y1, x2, y2] of the interior map plotting region inside any outer border)',
        '- has_overlays (boolean: true if wind arrows, coastlines, or labels are drawn over concentration colors)'
    ].join('\n');
}

function stripJsonFence(text) {
    var s = String(text || '').trim();
    var m = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(s);
    if (m) return m[1].trim();
    var first = s.indexOf('{');
    var last = s.lastIndexOf('}');
    if (first !== -1 && last > first) return s.slice(first, last + 1);
    return s;
}

function defaultHttpJson(opts, bodyStr, timeoutMs, apiKey, cb) {
    var done = false;
    function finish(err, res) {
        if (done) return;
        done = true;
        cb(err, res);
    }

    var req = https.request({
        hostname: opts.hostname,
        path: opts.path,
        method: 'POST',
        headers: Object.assign({}, opts.headers, {
            'Content-Length': Buffer.byteLength(bodyStr, 'utf8')
        })
    }, function (res) {
        var chunks = [];
        res.on('data', function (chunk) { chunks.push(chunk); });
        res.on('end', function () {
            var raw = Buffer.concat(chunks).toString('utf8');
            if (res.statusCode >= 200 && res.statusCode < 300) {
                var parsedData;
                try {
                    parsedData = JSON.parse(raw);
                } catch (parseErr) {
                    finish(new Error('Invalid JSON response (' + parseErr.message + ')'));
                    return;
                }
                finish(null, { statusCode: res.statusCode, data: parsedData });
                return;
            }
            var err = new Error('HTTP_' + res.statusCode + ': ' + redactSecrets(raw.slice(0, 240), [apiKey]));
            err.statusCode = res.statusCode;
            finish(err);
        });
    });

    req.setTimeout(timeoutMs, function () {
        req.destroy(new Error('LLM_TIMEOUT'));
    });
    req.on('error', function (err) {
        var safe = new Error(redactSecrets(err && err.message ? err.message : String(err), [apiKey]));
        if (err && err.statusCode) safe.statusCode = err.statusCode;
        finish(safe);
    });
    req.write(bodyStr);
    req.end();
}

function buildProviderRequest(providerName, model, apiKey, prompt, imagesB64, config) {
    if (providerName === 'gemini') {
        var llmCfg = (config && config.llm) ? config.llm : {};
        var thinkingBudget = (llmCfg.geminiThinkingBudget !== undefined &&
            Number.isFinite(Number(llmCfg.geminiThinkingBudget)))
            ? Number(llmCfg.geminiThinkingBudget)
            : 512;
        var genConfig = {
            responseMimeType: 'application/json',
            temperature: 0
        };
        if (thinkingBudget >= 0) {
            genConfig.thinkingConfig = { thinkingBudget: thinkingBudget };
        }
        var gParts = imagesB64.map(function (b64) {
            return { inline_data: { mime_type: 'image/png', data: b64 } };
        });
        gParts.push({ text: prompt });
        return {
            hostname: 'generativelanguage.googleapis.com',
            path: '/v1beta/models/' + encodeURIComponent(model) + ':generateContent',
            headers: {
                'Content-Type': 'application/json',
                'x-goog-api-key': apiKey
            },
            body: {
                contents: [{ parts: gParts }],
                generationConfig: genConfig
            },
            extract(data) {
                var txt = data && data.candidates && data.candidates[0] &&
                    data.candidates[0].content && data.candidates[0].content.parts &&
                    data.candidates[0].content.parts[0] && data.candidates[0].content.parts[0].text;
                if (!txt) throw new Error('EMPTY_GEMINI_RESPONSE');
                return JSON.parse(stripJsonFence(txt));
            }
        };
    }

    if (providerName === 'openai') {
        var oContent = [{ type: 'text', text: prompt }];
        for (var i = 0; i < imagesB64.length; i++) {
            oContent.push({ type: 'image_url', image_url: { url: 'data:image/png;base64,' + imagesB64[i] } });
        }
        return {
            hostname: 'api.openai.com',
            path: '/v1/chat/completions',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': 'Bearer ' + apiKey
            },
            body: {
                model: model,
                response_format: { type: 'json_object' },
                messages: [{ role: 'user', content: oContent }]
            },
            extract(data) {
                var txt = data && data.choices && data.choices[0] &&
                    data.choices[0].message && data.choices[0].message.content;
                if (!txt) throw new Error('EMPTY_OPENAI_RESPONSE');
                return JSON.parse(stripJsonFence(txt));
            }
        };
    }

    if (providerName === 'anthropic') {
        var aContent = [];
        for (var j = 0; j < imagesB64.length; j++) {
            aContent.push({
                type: 'image',
                source: { type: 'base64', media_type: 'image/png', data: imagesB64[j] }
            });
        }
        aContent.push({ type: 'text', text: prompt });
        return {
            hostname: 'api.anthropic.com',
            path: '/v1/messages',
            headers: {
                'Content-Type': 'application/json',
                'x-api-key': apiKey,
                'anthropic-version': '2023-06-01'
            },
            body: {
                model: model,
                max_tokens: 1024,
                messages: [{ role: 'user', content: aContent }]
            },
            extract(data) {
                var blocks = data && data.content;
                var txt = '';
                if (Array.isArray(blocks)) {
                    for (var b = 0; b < blocks.length; b++) {
                        if (blocks[b] && blocks[b].type === 'text' && blocks[b].text) {
                            txt += blocks[b].text;
                        }
                    }
                }
                if (!txt) throw new Error('EMPTY_ANTHROPIC_RESPONSE');
                return JSON.parse(stripJsonFence(txt));
            }
        };
    }

    throw new Error('UNSUPPORTED_PROVIDER:' + providerName);
}

/**
 * Invoke a single Vision LLM provider and verify its proposal deterministically against GIF pixels.
 */
function calibrateWithProvider(pixels, providerName, options, callback) {
    var opts = options || {};
    var config = opts.config || {};
    var apiKey = opts.apiKey || getProviderKey(providerName);
    if (!apiKey) {
        return callback(null, { ok: false, provider: providerName, reason: 'provider-missing-key' });
    }
    var model = opts.model || getModelName(providerName, config);
    var timeoutMs = Number(opts.timeoutMs || (config.llm && config.llm.timeoutMs) || DEFAULT_TIMEOUT_MS);
    var transport = opts.transport || defaultHttpJson;

    var frameCount = pixels.shape[0];
    var width = pixels.shape[1];
    var height = pixels.shape[2];

    var imagesB64;
    try {
        var p0 = pngEncoder.encodeFramePng(pixels, 0).toString('base64');
        imagesB64 = [p0];
        if (frameCount > 1) {
            imagesB64.push(pngEncoder.encodeFramePng(pixels, frameCount - 1).toString('base64'));
        }
    } catch (encErr) {
        return callback(null, { ok: false, provider: providerName, model: model, reason: 'png-encode-failed' });
    }

    var prompt = buildCalibrationPrompt(width, height, frameCount);
    var reqSpec = buildProviderRequest(providerName, model, apiKey, prompt, imagesB64, config);
    var bodyStr = JSON.stringify(reqSpec.body);
    var startedAt = Date.now();

    transport(reqSpec, bodyStr, timeoutMs, apiKey, function (err, resp) {
        var latencyMs = Date.now() - startedAt;
        if (err) {
            return callback(null, {
                ok: false,
                provider: providerName,
                model: model,
                latencyMs: latencyMs,
                reason: err.statusCode === 429 ? 'provider-rate-limited' : 'provider-http-error',
                error: redactSecrets(err.message || String(err), [apiKey])
            });
        }

        var proposal;
        try {
            proposal = reqSpec.extract(resp && resp.data !== undefined ? resp.data : resp);
        } catch (parseErr) {
            return callback(null, {
                ok: false,
                provider: providerName,
                model: model,
                latencyMs: latencyMs,
                reason: 'llm-json-parse-failed',
                error: redactSecrets(parseErr.message || String(parseErr), [apiKey])
            });
        }

        var verified;
        try {
            verified = refiner.refineAndVerify(pixels, proposal, {
                streamType: opts.streamType,
                expectedStartMs: opts.expectedStartMs,
                requireTimestamps: opts.requireTimestamps,
                skipCoastline: opts.skipCoastline,
                provider: {
                    name: providerName,
                    model: model,
                    calibratedAt: new Date().toISOString()
                }
            });
        } catch (verifyErr) {
            return callback(null, {
                ok: false,
                provider: providerName,
                model: model,
                latencyMs: latencyMs,
                proposal: proposal,
                reason: (verifyErr && verifyErr.reason) ? verifyErr.reason : 'llm-verification-failed',
                usage: resp && resp.data ? (resp.data.usageMetadata || resp.data.usage || null) : null
            });
        }
        return callback(null, {
            ok: true,
            provider: providerName,
            model: model,
            latencyMs: latencyMs,
            proposal: proposal,
            profile: verified.profile,
            firstFrameMs: Number.isFinite(verified.firstFrameMs) ? verified.firstFrameMs : null,
            usage: resp && resp.data ? (resp.data.usageMetadata || resp.data.usage || null) : null
        });
    });
}

/**
 * Calibrate an unknown AirKorea GIF layout through the fallback chain, enforcing
 * single-flight deduplication and per-canvas failure cooldowns.
 */
function calibrateAsync(pixels, options, callback) {
    var opts = options || {};
    var config = opts.config || {};
    var shape = pixels && pixels.shape;
    if (!shape || shape.length !== 4 || !Number.isInteger(shape[0]) || shape[0] <= 0 || shape[3] !== 4) {
        return callback(null, { ok: false, reason: 'invalid-shape' });
    }
    var width = shape[1];
    var height = shape[2];
    if (!Number.isInteger(width) || width < 150 || !Number.isInteger(height) || height < 150) {
        return callback(null, { ok: false, reason: 'invalid-shape', attempts: [] });
    }
    if (config && config.size) {
        try {
            layout.assertConfigCompatibleWithCanvas(width, height, config);
        } catch (cfgErr) {
            return callback(null, {
                ok: false,
                reason: (cfgErr && cfgErr.reason) ? cfgErr.reason : 'size-config-mismatch',
                attempts: []
            });
        }
    }

    var providers = Array.isArray(opts.providers) && opts.providers.length > 0
        ? opts.providers.slice()
        : parseProviderList(config);
    var cooldownKey = cacheKey(width, height, opts.streamType || 'ANY');
    var startKey = Number.isFinite(opts.expectedStartMs) ? String(opts.expectedStartMs) : 'nostart';
    var reqTsKey = opts.requireTimestamps === false ? 'nots' : 'reqts';
    var skipCoastKey = opts.skipCoastline ? 'nocoast' : 'coast';
    var flightKey = cooldownKey + ':' + startKey + ':' + reqTsKey + ':' + skipCoastKey + ':' + providers.join(',');

    var now = Date.now();
    var cooldownMs = Number(opts.cooldownMs !== undefined
        ? opts.cooldownMs
        : ((config.llm && config.llm.cooldownMs !== undefined) ? config.llm.cooldownMs : DEFAULT_COOLDOWN_MS));
    if (cooldownUntilByKey[cooldownKey] && now < cooldownUntilByKey[cooldownKey]) {
        return callback(null, { ok: false, reason: 'llm-cooldown-active', attempts: [] });
    }

    if (inFlightByKey[flightKey]) {
        inFlightByKey[flightKey].push({ pixels: pixels, opts: opts, callback: callback });
        return;
    }
    inFlightByKey[flightKey] = [{ pixels: pixels, opts: opts, callback: callback }];

    function settle(result) {
        var waiters = inFlightByKey[flightKey] || [];
        delete inFlightByKey[flightKey];
        var firstCallbackErr = null;
        for (var i = 0; i < waiters.length; i++) {
            var w = waiters[i];
            if (i > 0 && result && result.ok && result.profile &&
                (w.pixels !== pixels || (w.opts && w.opts.config !== config))) {
                try {
                    var wCfg = w.opts && w.opts.config;
                    if (wCfg && wCfg.size) {
                        layout.validate(w.pixels, wCfg, {
                            dynamicProfile: result.profile,
                            streamType: w.opts.streamType,
                            skipCoastline: w.opts.skipCoastline,
                            expectedStartMs: w.opts.expectedStartMs
                        });
                    } else {
                        refiner.validateDynamicProfile(w.pixels, result.profile, {
                            streamType: w.opts && w.opts.streamType,
                            skipCoastline: w.opts && w.opts.skipCoastline,
                            expectedStartMs: w.opts && w.opts.expectedStartMs
                        });
                    }
                } catch (waiterErr) {
                    try {
                        w.callback(null, {
                            ok: false,
                            reason: (waiterErr && waiterErr.reason) ? waiterErr.reason : 'llm-revalidation-failed',
                            attempts: result.attempts
                        });
                    } catch (cbErr1) {
                        if (!firstCallbackErr) firstCallbackErr = cbErr1;
                    }
                    continue;
                }
            }
            try {
                w.callback(null, result);
            } catch (cbErr2) {
                if (!firstCallbackErr) firstCallbackErr = cbErr2;
            }
        }
        if (firstCallbackErr) {
            throw firstCallbackErr;
        }
    }

    var attempts = [];

    function next(idx) {
        if (idx >= providers.length) {
            if (cooldownMs > 0) {
                cooldownUntilByKey[cooldownKey] = Date.now() + cooldownMs;
            }
            var finalReason = attempts.length > 0 ? attempts[attempts.length - 1].reason : 'llm-all-providers-failed';
            return settle({ ok: false, reason: finalReason, attempts: attempts });
        }

        var providerName = providers[idx];
        calibrateWithProvider(pixels, providerName, opts, function (_err, res) {
            if (res.ok && res.profile && config && config.size) {
                var effectiveStartMs = Number.isFinite(opts.expectedStartMs)
                    ? opts.expectedStartMs
                    : (Number.isFinite(res.firstFrameMs) ? res.firstFrameMs : undefined);
                try {
                    layout.validate(pixels, config, {
                        dynamicProfile: res.profile,
                        streamType: opts.streamType,
                        skipCoastline: opts.skipCoastline,
                        expectedStartMs: effectiveStartMs
                    });
                } catch (cfgValErr) {
                    var cfgReason = (cfgValErr && cfgValErr.reason) ? cfgValErr.reason : 'llm-revalidation-failed';
                    attempts.push({
                        provider: res.provider,
                        model: res.model || getModelName(providerName, config),
                        ok: false,
                        reason: cfgReason,
                        latencyMs: res.latencyMs || 0
                    });
                    if (cfgReason === 'size-config-mismatch' ||
                        cfgReason === 'geometry-override-size-mismatch' ||
                        cfgReason === 'invalid-geometry' ||
                        cfgReason === 'missing-geometry') {
                        return settle({ ok: false, reason: cfgReason, attempts: attempts });
                    }
                    return next(idx + 1);
                }
            }

            attempts.push({
                provider: res.provider,
                model: res.model || getModelName(providerName, config),
                ok: !!res.ok,
                reason: res.ok ? 'verified' : res.reason,
                latencyMs: res.latencyMs || 0
            });
            if (res.ok) {
                delete cooldownUntilByKey[cooldownKey];
                if (opts.saveCache !== false) {
                    layoutStore.saveProfileAsync(res.profile, opts.streamType, config, { s3Client: opts.s3Client }, function (_saveErr, saveInfo) {
                        settle({
                            ok: true,
                            provider: res.provider,
                            model: res.model,
                            profile: res.profile,
                            firstFrameMs: Number.isFinite(res.firstFrameMs) ? res.firstFrameMs : null,
                            attempts: attempts,
                            s3Uploaded: Boolean(saveInfo && saveInfo.s3Uploaded),
                            s3Key: (saveInfo && saveInfo.key) ? saveInfo.key : null
                        });
                    });
                    return;
                }
                return settle({
                    ok: true,
                    provider: res.provider,
                    model: res.model,
                    profile: res.profile,
                    firstFrameMs: Number.isFinite(res.firstFrameMs) ? res.firstFrameMs : null,
                    attempts: attempts,
                    s3Uploaded: false,
                    s3Key: null
                });
            }
            next(idx + 1);
        });
    }

    next(0);
}

function resetRuntimeState() {
    inFlightByKey = {};
    cooldownUntilByKey = {};
    layoutStore.resetRuntimeState();
}

module.exports = {
    DEFAULT_PROVIDERS: DEFAULT_PROVIDERS,
    DEFAULT_MODELS: DEFAULT_MODELS,
    redactSecrets: redactSecrets,
    isAutoCalibrateEnabled: isAutoCalibrateEnabled,
    parseProviderList: parseProviderList,
    resolveCachePath: resolveCachePath,
    getCachedProfile: getCachedProfile,
    saveCachedProfile: saveCachedProfile,
    buildCalibrationPrompt: buildCalibrationPrompt,
    calibrateWithProvider: calibrateWithProvider,
    calibrateAsync: calibrateAsync,
    resetRuntimeState: resetRuntimeState
};
