'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const {EventEmitter} = require('events');
const test = require('node:test');
const assert = require('node:assert/strict');

const pngEncoder = require('../../lib/airkoreaPngEncoder');
const coastlineData = require('../../lib/airkoreaCoastlineData');
const coastlineCalibrator = require('../../lib/airkoreaCoastlineCalibrator');
const refiner = require('../../lib/airkoreaLayoutRefiner');
const layout = require('../../lib/airkoreaImageLayout');
const layoutStore = require('../../lib/airkoreaLayoutStore');
const {pixels, pixelsUnseen740, imagePath, harness, invoke} = require('./airkorea-image-harness');

function makeCoastMask(width, height, mapArea) {
    const mw = mapArea.right - mapArea.left;
    const mh = mapArea.bottom - mapArea.top;
    const set = new Set();
    for (const [nx, ny] of coastlineData.MAINLAND_POINTS.concat(coastlineData.JEJU_POINTS)) {
        const cx = mapArea.left + Math.round(nx * mw);
        const cy = mapArea.top + Math.round(ny * mh);
        for (let dx = -1; dx <= 1; dx++) {
            for (let dy = -1; dy <= 1; dy++) {
                const px = cx + dx, py = cy + dy;
                if (px >= mapArea.left && px < mapArea.right && py >= mapArea.top && py < mapArea.bottom) {
                    set.add(py * width + px);
                }
            }
        }
    }
    return set;
}

function verticalBarColor608(tVal) {
    // Interpolate along inverse 354..567 coordinate using 608x772 seed colors
    const x = Math.round(tVal);
    if (x <= 383) {
        const u = (x - 354) / 29;
        return [Math.round(152 + (53 - 152) * u), Math.round(201 + (150 - 201) * u), Math.round(228 + (249 - 228) * u)];
    }
    if (x <= 398) {
        const u = (x - 384) / 14;
        return [Math.round(150 + (0 - 150) * u), Math.round(255 + (254 - 255) * u), Math.round(150 + (0 - 150) * u)];
    }
    if (x <= 444) {
        const u = (x - 398) / 46;
        return [0, Math.round(254 + (118 - 254) * u), 0];
    }
    if (x <= 505) {
        const u = (x - 445) / 60;
        return [Math.round(240 + (100 - 240) * u), Math.round(240 + (100 - 240) * u), 0];
    }
    if (x <= 534) {
        const u = (x - 506) / 28;
        return [255, Math.round(150 + (0 - 150) * u), Math.round(150 + (0 - 150) * u)];
    }
    const u = (x - 534) / 33;
    return [Math.round(255 + (80 - 255) * u), 0, 0];
}

function makeVerticalRedesignPixels(width, height, mapArea, barRect) {
    const coastSet = makeCoastMask(width, height, mapArea);
    const bg = [0, 212, 0]; // green ~52
    return {
        shape: [4, width, height, 4],
        get(f, x, y, c) {
            if (c === 3) return 255;
            if (x >= barRect.x1 && x <= barRect.x2 && y >= barRect.y1 && y <= barRect.y2) {
                const lx = 567 - (y - barRect.y1); // top=red(567), bottom=blue(354) -> high_to_low
                return verticalBarColor608(lx)[c];
            }
            if (x < mapArea.left || x >= mapArea.right || y < mapArea.top || y >= mapArea.bottom) {
                if (x >= mapArea.left - 1 && x <= mapArea.right && y >= mapArea.top - 1 && y <= mapArea.bottom) {
                    return [48, 48, 48][c];
                }
                if (y >= 14 && y <= 23 && ((x >= 60 && x <= 79) || (x >= 130 && x < 202 && (((f >> Math.floor((x - 130) / 6)) & 1) === 1)))) {
                    return 25;
                }
                return 255;
            }
            if (coastSet.has(y * width + x)) return [42, 42, 42][c];
            return bg[c];
        }
    };
}

function makeMockS3Client(initialObjects) {
    const objects = Object.assign({}, initialObjects || {});
    const ops = [];
    let getError = null;
    let putError = null;
    return {
        objects,
        ops,
        setGetError(err) { getError = err; },
        setPutError(err) { putError = err; },
        getObject(params, cb) {
            ops.push({op: 'getObject', Bucket: params.Bucket, Key: params.Key});
            process.nextTick(() => {
                if (getError) return cb(getError);
                if (!Object.prototype.hasOwnProperty.call(objects, params.Key)) {
                    const err = new Error('NoSuchKey');
                    err.code = 'NoSuchKey';
                    err.statusCode = 404;
                    return cb(err);
                }
                cb(null, {Body: Buffer.from(objects[params.Key], 'utf8')});
            });
        },
        putObject(params, cb) {
            ops.push({
                op: 'putObject',
                Bucket: params.Bucket,
                Key: params.Key,
                ContentType: params.ContentType,
                ServerSideEncryption: params.ServerSideEncryption,
                ACL: params.ACL,
                Body: params.Body
            });
            process.nextTick(() => {
                if (putError) return cb(putError);
                objects[params.Key] = params.Body;
                cb(null, {ETag: '"mock-etag"'});
            });
        }
    };
}

function makeTempCachePath(tag) {
    return path.join(os.tmpdir(), 'tw-llm-test-' + process.pid + '-' + Date.now() + '-' + tag + '.json');
}

function removeFileIfExists(p) {
    try { if (p && fs.existsSync(p)) fs.unlinkSync(p); } catch (_e) {}
}

function makeProposal740(pollutant = 'PM10', options = {}) {
    const isPm25 = pollutant === 'PM25' || pollutant === 'PM2.5';
    const ticks = options.ticks || (isPm25 ? [0, 16, 36, 76, 200] : [0, 31, 81, 151, 320]);
    const noise = options.noisePx || 0;
    return {
        canvas_width: options.canvasWidth || 740,
        canvas_height: options.canvasHeight || 890,
        pollutant: isPm25 ? 'PM2.5' : 'PM10',
        first_frame_timestamp_kst: options.firstKst !== undefined ? options.firstKst : '2026. 12. 09. 00:00 KST',
        last_frame_timestamp_kst: options.lastKst !== undefined ? options.lastKst : '2026. 12. 09. 03:00 KST',
        legend_orientation: options.orientation || 'horizontal',
        legend_direction: options.direction || 'low_to_high',
        legend_style: 'continuous',
        legend_tick_numbers: ticks,
        legend_bar_bbox_px: [430 + noise, 806 - noise, 643 - noise, 820 + noise],
        legend_box_bbox_px: [414 - noise, 774 - noise, 665 + noise, 846 + noise],
        map_bbox_px: [44 - noise, 68 - noise, 696 + noise, 856 + noise],
        has_overlays: true
    };
}

function makeMockHttps(handler) {
    const calls = [];
    const mock = {
        calls,
        request(opts, cb) {
            const req = new EventEmitter();
            let timeoutFn = null;
            let body = '';
            req.setTimeout = function (_ms, fn) { timeoutFn = fn; };
            req.write = function (chunk) { body += String(chunk); };
            req.destroy = function (err) { req.emit('error', err || new Error('DESTROYED')); };
            req.end = function () {
                const provider = opts.hostname.includes('googleapis')
                    ? 'gemini'
                    : (opts.hostname.includes('openai') ? 'openai' : 'anthropic');
                calls.push({provider, hostname: opts.hostname, path: opts.path, headers: opts.headers, body: JSON.parse(body)});
                process.nextTick(() => {
                    const outcome = handler(provider, opts, JSON.parse(body), timeoutFn);
                    if (outcome && outcome.triggerTimeout && timeoutFn) {
                        timeoutFn();
                        return;
                    }
                    if (outcome && outcome.networkError) {
                        req.emit('error', outcome.networkError);
                        return;
                    }
                    const res = new EventEmitter();
                    res.statusCode = (outcome && outcome.statusCode) || 200;
                    cb(res);
                    const payload = outcome && outcome.rawBody !== undefined
                        ? outcome.rawBody
                        : JSON.stringify(outcome && outcome.body ? outcome.body : {});
                    res.emit('data', Buffer.from(payload, 'utf8'));
                    res.emit('end');
                });
            };
            return req;
        }
    };
    return mock;
}

function wrapProviderResponse(provider, proposalObj) {
    const jsonText = JSON.stringify(proposalObj);
    if (provider === 'gemini') {
        return {statusCode: 200, body: {candidates: [{content: {parts: [{text: jsonText}]}}]}};
    }
    if (provider === 'openai') {
        return {statusCode: 200, body: {choices: [{message: {content: jsonText}}]}};
    }
    return {statusCode: 200, body: {content: [{type: 'text', text: jsonText}]}};
}

test('pure-JS PNG encoder writes valid RGBA PNG chunks and supports sub-rect crop', () => {
    const p = pixelsUnseen740({shape: [2, 740, 890, 4]});
    const fullPng = pngEncoder.encodeFramePng(p, 0);
    assert.deepEqual(Array.from(fullPng.subarray(0, 8)), [137, 80, 78, 71, 13, 10, 26, 10]);
    assert.equal(fullPng.subarray(12, 16).toString('ascii'), 'IHDR');
    assert.equal(fullPng.readUInt32BE(16), 740);
    assert.equal(fullPng.readUInt32BE(20), 890);
    assert.equal(fullPng[24], 8);
    assert.equal(fullPng[25], 6); // RGBA

    const cropPng = pngEncoder.encodeFramePng(p, 1, {x: 414, y: 774, width: 40, height: 20});
    assert.equal(cropPng.readUInt32BE(16), 40);
    assert.equal(cropPng.readUInt32BE(20), 20);
    const idatLen = cropPng.readUInt32BE(33);
    assert.equal(cropPng.subarray(37, 41).toString('ascii'), 'IDAT');
    const expectedCrc = pngEncoder.crc32(cropPng.subarray(37, 41 + idatLen));
    assert.equal(cropPng.readUInt32BE(41 + idatLen), expectedCrc);
    const inflated = zlib.inflateSync(cropPng.subarray(41, 41 + idatLen));
    assert.equal(inflated.length, 20 * (1 + 40 * 4));
});

test('coastline calibrator fits unseen 740x890 peninsula+Jeju and rejects blank, missing-Jeju, and black-noise maps', () => {
    const pGood = pixelsUnseen740({shape: [2, 740, 890, 4]});
    const calGood = coastlineCalibrator.calibrateCoastline(pGood, pGood.mapArea, pGood.box);
    assert.equal(calGood.ok, true, 'expected valid coastline calibration, got ' + calGood.reason);
    assert.ok(calGood.mainlandScore >= 0.8, 'mainland score expected >= 0.8, got ' + calGood.mainlandScore);
    assert.ok(calGood.jejuScore >= 0.8, 'jeju score expected >= 0.8, got ' + calGood.jejuScore);

    const pNoJeju = pixelsUnseen740({shape: [2, 740, 890, 4], omitJeju: true});
    const calNoJeju = coastlineCalibrator.calibrateCoastline(pNoJeju, pNoJeju.mapArea, pNoJeju.box);
    assert.equal(calNoJeju.ok, false);
    assert.equal(calNoJeju.reason, 'coastline-jeju-mismatch');

    const pBlank = pixelsUnseen740({shape: [2, 740, 890, 4], blankMap: true});
    const calBlank = coastlineCalibrator.calibrateCoastline(pBlank, pBlank.mapArea, pBlank.box);
    assert.equal(calBlank.ok, false);
    assert.equal(calBlank.reason, 'coastline-missing');

    const pBlack = pixelsUnseen740({shape: [2, 740, 890, 4], allBlack: true});
    const calBlack = coastlineCalibrator.calibrateCoastline(pBlack, pBlack.mapArea, pBlack.box);
    assert.equal(calBlack.ok, false);
    assert.equal(calBlack.reason, 'coastline-dense-noise');
});

test('layout refiner snaps +-8px noisy LLM proposal on unseen 740x890 and rejects semantic/pixel violations', () => {
    const p = pixelsUnseen740({shape: [4, 740, 890, 4]});
    const noisyProp = makeProposal740('PM10', {noisePx: 8});
    const verified = refiner.refineAndVerify(p, noisyProp, {
        streamType: 'PM10',
        expectedStartMs: Date.UTC(2026, 11, 9, 0, 0, 0, 0)
    });
    assert.equal(verified.ok, true);
    assert.equal(verified.profile.legend.style, 'continuous');
    assert.ok(verified.profile.legend.bar.xStart >= 430 && verified.profile.legend.bar.xStart <= 431);
    assert.ok(verified.profile.legend.bar.xEnd >= 642 && verified.profile.legend.bar.xEnd <= 643);
    assert.equal(refiner.validateDynamicProfile(p, verified.profile, {streamType: 'PM10'}), true);

    assert.throws(() => refiner.refineAndVerify(p, makeProposal740('PM25'), {streamType: 'PM10'}),
        err => err.reason === 'llm-pollutant-mismatch');
    assert.throws(() => refiner.refineAndVerify(p, makeProposal740('PM10', {lastKst: '2026. 12. 09. 02:00 KST'}), {streamType: 'PM10'}),
        err => err.reason === 'timestamp-span-mismatch');
    assert.throws(() => refiner.refineAndVerify(p, makeProposal740('PM10'), {
        streamType: 'PM10',
        expectedStartMs: Date.UTC(2026, 11, 9, 1, 0, 0, 0)
    }), err => err.reason === 'timestamp-start-mismatch');
    assert.throws(() => refiner.refineAndVerify(p, makeProposal740('PM10', {ticks: [0, 81, 31, 320]}), {streamType: 'PM10'}),
        err => err.reason === 'llm-invalid-ticks');

    const pSwapped = pixelsUnseen740({shape: [4, 740, 890, 4], swappedLegend: true});
    assert.throws(() => refiner.refineAndVerify(pSwapped, makeProposal740('PM10'), {streamType: 'PM10'}),
        err => err.reason === 'legend-hue-order-mismatch');

    const pBadLast = pixelsUnseen740({shape: [4, 740, 890, 4], badLastFrame: true});
    assert.throws(() => refiner.refineAndVerify(pBadLast, makeProposal740('PM10'), {streamType: 'PM10'}),
        err => err.reason === 'legend-flat-segment' || err.reason === 'legend-hue-mismatch' || err.reason === 'legend-frame-drift');

    const pBlankMap = pixelsUnseen740({
        shape: [4, 740, 890, 4],
        pixelFn: () => 255
    });
    assert.throws(() => refiner.refineAndVerify(pBlankMap, makeProposal740('PM10'), {streamType: 'PM10'}),
        err => err.reason === 'map-legend-coverage-low');
});

test('runtime fallback gemini (429) -> openai -> anthropic calibrates unseen 740x890, caches atomically, and redacts secrets', async () => {
    const cachePath = makeTempCachePath('fallback1');
    const mockSecrets = {
        GEMINI_API_KEY: 'AQ.TestMockGeminiKeySecret123456',
        OPENAI_API_KEY: 'sk-test-openai-secret-999999',
        ANTHROPIC_API_KEY: 'sk-ant-test-anthropic-999999'
    };

    try {
        const mockHttps = makeMockHttps((provider, _opts, body) => {
            const pText = JSON.stringify(body);
            if (provider === 'gemini') {
                return {
                    statusCode: 429,
                    rawBody: JSON.stringify({error: {message: 'Quota exceeded for key ' + mockSecrets.GEMINI_API_KEY}})
                };
            }
            const isPm10 = pText.includes('index 4');
            const code = isPm10 ? 'PM10' : 'PM25';
            const lastKst = isPm10 ? '2026. 12. 09. 04:00 KST' : '2026. 12. 09. 03:00 KST';
            if (provider === 'openai') {
                return wrapProviderResponse('openai', makeProposal740(code, {noisePx: 4, lastKst}));
            }
            return wrapProviderResponse('anthropic', makeProposal740(code, {lastKst}));
        });

        const h = harness({
            env: Object.assign({
                AIRKOREA_LLM_AUTO_CALIBRATE: 'auto',
                AIRKOREA_LAYOUT_CACHE_PATH: cachePath,
                AIRKOREA_LLM_COOLDOWN_MS: '60000'
            }, mockSecrets),
            https: mockHttps,
            original: [
                {dataTime: '2026-12-08 23시 발표', informCode: 'PM10', imageUrl: (a => { a[6] = imagePath('pm10', '2026/12/08', '23'); return a; })([])},
                {dataTime: '2026-12-08 23시 발표', informCode: 'PM25', imageUrl: (a => { a[7] = imagePath('pm25', '2026/12/08', '23'); return a; })([])},
                {dataTime: '2026-12-09 05시 발표', informCode: 'PM10', imageUrl: (a => { a[6] = imagePath('pm10', '2026/12/09', '05'); return a; })([])},
                {dataTime: '2026-12-09 05시 발표', informCode: 'PM25', imageUrl: (a => { a[7] = imagePath('pm25', '2026/12/09', '05'); return a; })([])}
            ],
            getPixels: (url, _type, cb) => cb(null, pixelsUnseen740({shape: [url.includes('PM10') ? 5 : 4, 740, 890, 4]}))
        });

        // Order check: default providers must be gemini -> openai -> anthropic (Array.from bridges VM realm array)
        assert.deepEqual(Array.from(h.Calibrator.parseProviderList(h.config.image.airkorea_korea_image)), ['gemini', 'openai', 'anthropic']);

        await invoke(new h.Hourly(), 'do', '2026-12-08 23시 발표');
        const rows = await invoke(new h.Hourly(), 'getForecast', 'synthetic-seoul');
        assert.equal(rows.length, 9);
        assert.ok(rows.every(r => Number.isFinite(r.val) && r.val >= 20 && r.val <= 100));

        // Check parallel PM10+PM25 runs both tried Gemini first (429) then fell back to OpenAI (verified & cached)
        const providersCalled = mockHttps.calls.map(c => c.provider);
        assert.equal(providersCalled.filter(p => p === 'gemini').length, 2);
        assert.equal(providersCalled.filter(p => p === 'openai').length, 2);
        assert.equal(providersCalled.filter(p => p === 'anthropic').length, 0);
        assert.ok(providersCalled.indexOf('gemini') < providersCalled.indexOf('openai'));
        assert.ok(fs.existsSync(cachePath), 'calibrated profiles must be persisted atomically');

        const cachedJson = fs.readFileSync(cachePath, 'utf8');
        const parsedCache = JSON.parse(cachedJson);
        assert.ok(parsedCache.profiles['740x890:PM10'], 'PM10 dynamic profile must be cached');
        assert.ok(parsedCache.profiles['740x890:PM25'], 'PM25 dynamic profile must be cached');
        assert.equal(parsedCache.profiles['740x890:PM10'].provider.name, 'openai');
        assert.equal(parsedCache.profiles['740x890:PM25'].provider.name, 'openai');
        for (const secretVal of Object.values(mockSecrets)) {
            assert.ok(!cachedJson.includes(secretVal), 'cache file must not contain secrets');
            assert.ok(!h.logs.some(l => l.text.includes(secretVal)), 'logs must not contain secrets');
        }

        // 2nd valid run hits disk cache with ZERO LLM calls
        const callsAfterFirst = mockHttps.calls.length;
        const h2 = harness({
            env: Object.assign({
                AIRKOREA_LLM_AUTO_CALIBRATE: 'auto',
                AIRKOREA_LAYOUT_CACHE_PATH: cachePath,
                AIRKOREA_LLM_COOLDOWN_MS: '60000'
            }, mockSecrets),
            https: mockHttps,
            original: [
                {dataTime: '2026-12-09 05시 발표', informCode: 'PM10', imageUrl: (a => { a[6] = imagePath('pm10', '2026/12/09', '05'); return a; })([])},
                {dataTime: '2026-12-09 05시 발표', informCode: 'PM25', imageUrl: (a => { a[7] = imagePath('pm25', '2026/12/09', '05'); return a; })([])}
            ],
            getPixels: (url, _type, cb) => cb(null, pixelsUnseen740({shape: [url.includes('PM10') ? 5 : 4, 740, 890, 4]}))
        });
        await invoke(new h2.Hourly(), 'do', '2026-12-09 05시 발표');
        assert.equal(mockHttps.calls.length, callsAfterFirst, 'cache hit must make zero LLM calls');

        // Corrupted 2nd GIF of same unseen size hits cached profile and STILL fails closed with ZERO LLM calls
        const hCorrupt = harness({
            env: Object.assign({
                AIRKOREA_LLM_AUTO_CALIBRATE: 'auto',
                AIRKOREA_LAYOUT_CACHE_PATH: cachePath
            }, mockSecrets),
            https: mockHttps,
            getPixels: (_url, _type, cb) => cb(null, pixelsUnseen740({shape: [4, 740, 890, 4], badLastFrame: true}))
        });
        await assert.rejects(invoke(hCorrupt.dust, 'getDustImage', {
            pubDate: '2026-12-09 11:00',
            pm10: imagePath('pm10', '2026/12/09', '05'),
            pm25: imagePath('pm25', '2026/12/09', '05')
        }), /INVALID_IMAGE/);
        assert.equal(mockHttps.calls.length, callsAfterFirst, 'cached size with corrupted frame must fail closed with zero LLM calls');
    } finally {
        removeFileIfExists(cachePath);
    }
});

test('hallucinated gemini + timed-out openai fall back to anthropic; known 608x772 corruptions never call LLM', async () => {
    const cachePath = makeTempCachePath('fallback2');
    try {
        const mockHttps = makeMockHttps((provider) => {
            if (provider === 'gemini') {
                return wrapProviderResponse('gemini', makeProposal740('PM10', {ticks: [0, 5, 10, 15]})); // invalid ticks
            }
            if (provider === 'openai') {
                return {triggerTimeout: true};
            }
            return wrapProviderResponse('anthropic', makeProposal740('PM10'));
        });

        const hCorrupt608 = harness({
            env: {AIRKOREA_LLM_AUTO_CALIBRATE: 'true', GEMINI_API_KEY: 'AQ.MockKey123456', AIRKOREA_LAYOUT_CACHE_PATH: cachePath},
            https: mockHttps,
            pixels: pixels({shape: [4, 608, 772, 4], badLegend: true})
        });
        await assert.rejects(invoke(hCorrupt608.parser, 'getPixelMap', imagePath('pm10'), 'image/gif', hCorrupt608.dust.coordinate), /INVALID_IMAGE/);
        assert.equal(mockHttps.calls.length, 0, 'known 608x772 bad legend must never invoke LLM');

        const h740 = harness({
            env: {
                AIRKOREA_LLM_AUTO_CALIBRATE: 'auto',
                GEMINI_API_KEY: 'AQ.MockKey123456',
                OPENAI_API_KEY: 'sk-mock-openai-123456',
                ANTHROPIC_API_KEY: 'sk-ant-mock-123456',
                AIRKOREA_LAYOUT_CACHE_PATH: cachePath
            },
            https: mockHttps,
            pixels: pixelsUnseen740({shape: [4, 740, 890, 4]})
        });
        const map = await invoke(h740.parser, 'getPixelMap', imagePath('pm10', '2026/12/08', '23'), 'image/gif', h740.dust.coordinate);
        assert.equal(map.image_width, 740);
        assert.equal(map.image_height, 890);
        assert.deepEqual(mockHttps.calls.map(c => c.provider), ['gemini', 'openai', 'anthropic']);
        for (const call of mockHttps.calls) {
            if (call.provider === 'gemini') {
                assert.equal(call.body.generationConfig && call.body.generationConfig.thinkingConfig && call.body.generationConfig.thinkingConfig.thinkingBudget, 512);
            }
            if (call.provider === 'openai' || call.provider === 'anthropic') {
                assert.equal(call.body.temperature, undefined, call.provider + ' must omit unsupported temperature parameter');
            }
        }

        // Explicit dynamicProfile must take precedence over built-in 608x772 validate() and station() paths
        const p608 = pixels({shape: [4, 608, 772, 4], headerTimestamp: true});
        const dyn608 = refiner.refineAndVerify(p608, {
            canvas_width: 608,
            canvas_height: 772,
            pollutant: 'PM10',
            first_frame_timestamp_kst: '2026. 12. 09. 00:00 KST',
            last_frame_timestamp_kst: '2026. 12. 09. 03:00 KST',
            legend_orientation: 'horizontal',
            legend_direction: 'low_to_high',
            legend_style: 'continuous',
            legend_tick_numbers: [0, 31, 81, 151, 320],
            legend_bar_bbox_px: [354, 714, 567, 726],
            legend_box_bbox_px: [339, 680, 588, 751],
            map_bbox_px: [11, 42, 597, 761],
            has_overlays: true
        }, {streamType: 'PM10', skipCoastline: true});
        dyn608.profile.profileId = '608x772';
        dyn608.profile.projection.kind = 'rect';
        dyn608.profile.projection.lcc = null;
        const dynLegends = layout.validate(p608, h740.config.image.airkorea_korea_image, {
            dynamicProfile: dyn608.profile,
            streamType: 'PM10',
            skipCoastline: true
        });
        assert.equal(dynLegends.dynamicProfile, dyn608.profile);
        assert.equal(dynLegends.projection, 'rect');
        const geo = dynLegends.geometry.geo;
        const pos = dynLegends.geometry.pos;
        const dynMap = {
            image_count: 4,
            image_width: 608,
            image_height: 772,
            map_area: pos,
            map_pixel_distance_width: (geo.right_lon - geo.left_lon) / (pos.right - pos.left),
            map_pixel_distance_height: (geo.top_lat - geo.bottom_lat) / (pos.bottom - pos.top),
            coordinate: {
                top_left: {lat: geo.top_lat, lon: geo.left_lon},
                top_right: {lat: geo.top_lat, lon: geo.right_lon},
                bottom_left: {lat: geo.bottom_lat, lon: geo.left_lon},
                bottom_right: {lat: geo.bottom_lat, lon: geo.right_lon}
            },
            pixels: p608,
            legends: dynLegends,
            sourcePath: imagePath('pm10', '2026/12/08', '23')
        };
        const dynRows = layout.station(dynMap, dynMap.coordinate, 37.5665, 126.978, 'PM10');
        assert.equal(dynRows.length, 4);
        assert.ok(dynRows.every(r => Number.isFinite(r.val) && r.val >= 0 && r.val <= 30),
            'station() must route through unified JSON stationFromProfile when dynamicProfile is attached');
    } finally {
        removeFileIfExists(cachePath);
    }
});

test('all-provider failure rejects fail-closed, enforces cooldown, emits ALERT on 2nd failure, and deduplicates in-flight', async () => {
    const cachePath = makeTempCachePath('allfail');
    try {
        const mockHttps = makeMockHttps(() => ({statusCode: 503, rawBody: 'service unavailable'}));
        const h = harness({
            env: {
                AIRKOREA_LLM_AUTO_CALIBRATE: 'auto',
                GEMINI_API_KEY: 'AQ.MockKey123456',
                OPENAI_API_KEY: 'sk-mock-openai-123456',
                ANTHROPIC_API_KEY: 'sk-ant-mock-123456',
                AIRKOREA_LAYOUT_CACHE_PATH: cachePath,
                AIRKOREA_LLM_COOLDOWN_MS: '60000'
            },
            https: mockHttps,
            getPixels: (_url, _type, cb) => setTimeout(() => cb(null, pixelsUnseen740({shape: [4, 740, 890, 4]})), 5)
        });

        await assert.rejects(invoke(h.parser, 'getPixelMap', imagePath('pm10', '2026/12/08', '23'), 'image/gif', h.dust.coordinate), /INVALID_IMAGE/);
        assert.equal(mockHttps.calls.length, 3);
        assert.equal(fs.existsSync(cachePath), false, 'failed calibration must not write cache');
        assert.equal(h.logs.filter(l => l.level === 'error' && l.text.includes('ALERT')).length, 0);

        // 2nd attempt hits cooldown (0 extra LLM calls) and still triggers worker ALERT
        await assert.rejects(invoke(h.parser, 'getPixelMap', imagePath('pm10', '2026/12/08', '23'), 'image/gif', h.dust.coordinate), /INVALID_IMAGE/);
        assert.equal(mockHttps.calls.length, 3, 'cooldown must block repeat LLM calls');
        assert.ok(h.logs.some(l => l.level === 'error' && l.text.includes('ALERT') && l.text.includes('observed=740x890')));

        // Single-flight deduplication across concurrent calls on fresh calibrator state
        h.Calibrator.resetRuntimeState();
        let slowCount = 0;
        const pSlow = new Promise((resolve) => {
            const p = pixelsUnseen740({shape: [4, 740, 890, 4]});
            const cfg = h.config.image.airkorea_korea_image;
            const opts = {
                streamType: 'PM10',
                expectedStartMs: Date.UTC(2026, 11, 9, 0, 0, 0, 0),
                config: cfg,
                providers: ['gemini'],
                apiKey: 'AQ.MockKey123456',
                transport(_req, _body, _t, _k, cb) {
                    slowCount += 1;
                    setTimeout(() => cb(null, {data: wrapProviderResponse('gemini', makeProposal740('PM10')).body}), 20);
                }
            };
            Promise.all([
                new Promise((res, rej) => h.Calibrator.calibrateAsync(p, opts, (e, v) => e ? rej(e) : res(v))),
                new Promise((res, rej) => h.Calibrator.calibrateAsync(p, opts, (e, v) => e ? rej(e) : res(v)))
            ]).then(([a, b]) => {
                assert.equal(a.ok, true);
                assert.equal(b.ok, true);
                assert.equal(slowCount, 1, 'concurrent calibration for same key must deduplicate to 1 call');
                resolve();
            });
        });
        await pSlow;

        // Corrupt cache file fails closed (R8-02) rather than returning null
        fs.writeFileSync(cachePath, '{not valid json', 'utf8');
        assert.throws(
            () => h.Calibrator.getCachedProfile(740, 890, 'PM10', h.config.image.airkorea_korea_image),
            err => err && err.message === 'INVALID_IMAGE' && err.reason === 'invalid-local-cache'
        );
    } finally {
        removeFileIfExists(cachePath);
    }
});

test('R5-CODEX-01 & R5-CLAUDE-1: cached profile rejects G-30 shifted LUT and shifted coastline transform', async () => {
    const cachePath = makeTempCachePath('r6-cache-guards');
    try {
        const mockHttps = makeMockHttps((provider, _opts, body) => {
            const code = JSON.stringify(body).includes('index 3') ? 'PM10' : 'PM25';
            return wrapProviderResponse(provider, makeProposal740(code));
        });
        const env = {
            AIRKOREA_LLM_AUTO_CALIBRATE: 'true',
            GEMINI_API_KEY: 'AQ.MockKey123456',
            AIRKOREA_LAYOUT_CACHE_PATH: cachePath
        };
        const pBase = pixelsUnseen740({shape: [4, 740, 890, 4]});
        const hInit = harness({env, https: mockHttps, pixels: pBase});
        await invoke(hInit.parser, 'getPixelMap', imagePath('pm10', '2026/12/08', '23'), 'image/gif', hInit.dust.coordinate);
        const callsAfterInit = mockHttps.calls.length;
        assert.equal(callsAfterInit, 1);

        // R5-CODEX-01: Shift green G-channel by -30 in BOTH legend bar and map pixels across all frames
        const pGreenShifted = {
            shape: pBase.shape,
            get(f, x, y, c) {
                const v = pBase.get(f, x, y, c);
                if (c === 1) {
                    const r = pBase.get(f, x, y, 0);
                    const b = pBase.get(f, x, y, 2);
                    if (v - Math.max(r, b) >= 35) return Math.max(0, v - 30);
                }
                return v;
            }
        };
        const hLut = harness({env, https: mockHttps, pixels: pGreenShifted});
        const lutErr = await invoke(hLut.parser, 'getPixelMap', imagePath('pm10', '2026/12/08', '23'), 'image/gif', hLut.dust.coordinate)
            .then(() => null, e => e);
        assert.ok(lutErr && lutErr.reason === 'legend-lut-mismatch', 'expected legend-lut-mismatch, got ' + (lutErr && lutErr.reason));
        assert.equal(mockHttps.calls.length, callsAfterInit);
        await assert.rejects(invoke(hLut.dust, 'getDustImage', {
            pubDate: '2026-12-09 05:00',
            pm10: imagePath('pm10', '2026/12/08', '23'),
            pm25: imagePath('pm25', '2026/12/08', '23')
        }), /INVALID_IMAGE/);
        assert.equal(hLut.rows.length, 0);
        const callsBeforeShift = mockHttps.calls.length;

        // R5-CLAUDE-1: Keep legend box fixed while shifting map interior by (12, 0), (30, 0), and (-30, -24)
        for (const [dx, dy] of [[12, 0], [30, 0], [-30, -24]]) {
            const pMapShift = {
                shape: pBase.shape,
                get(f, x, y, c) {
                    const inBox = x >= pBase.box.left && x <= pBase.box.right && y >= pBase.box.top && y <= pBase.box.bottom;
                    const inMap = x >= pBase.mapArea.left && x < pBase.mapArea.right && y >= pBase.mapArea.top && y < pBase.mapArea.bottom;
                    if (inMap && !inBox) {
                        const sx = x - dx;
                        const sy = y - dy;
                        if (sx >= pBase.mapArea.left && sx < pBase.mapArea.right && sy >= pBase.mapArea.top && sy < pBase.mapArea.bottom &&
                            !(sx >= pBase.box.left && sx <= pBase.box.right && sy >= pBase.box.top && sy <= pBase.box.bottom)) {
                            return pBase.get(f, sx, sy, c);
                        }
                        return pBase.get(f, pBase.mapArea.left + 2, pBase.mapArea.top + 2, c);
                    }
                    return pBase.get(f, x, y, c);
                }
            };
            const hShift = harness({env, https: mockHttps, pixels: pMapShift});
            const shiftErr = await invoke(hShift.parser, 'getPixelMap', imagePath('pm10', '2026/12/08', '23'), 'image/gif', hShift.dust.coordinate)
                .then(() => null, e => e);
            assert.ok(shiftErr && (shiftErr.reason === 'coastline-transform-mismatch' || shiftErr.reason === 'coastline-transform-drift'),
                'shift(' + dx + ',' + dy + ') expected coastline transform rejection, got ' + (shiftErr && shiftErr.reason));
            assert.equal(mockHttps.calls.length, callsBeforeShift);
        }
    } finally {
        removeFileIfExists(cachePath);
    }
});

test('R5-CODEX-02/03/04/05/06 & R5-CLAUDE-2: header ink, single-flight expectedStartMs, ticks, explicit size lock, coverage 0.15, single callback', async () => {
    const cachePath = makeTempCachePath('r6-core-checks');
    try {
        // R5-CODEX-02a: Headerless multi-frame image is rejected even when LLM echoes matching timestamps
        const pHeaderless = pixelsUnseen740({shape: [4, 740, 890, 4], omitHeader: true});
        assert.throws(() => refiner.refineAndVerify(pHeaderless, makeProposal740('PM10'), {
            streamType: 'PM10',
            expectedStartMs: Date.UTC(2026, 11, 9, 0, 0, 0, 0)
        }), err => err.reason === 'header-timestamp-pixels-missing');

        // R5-CODEX-02b: Concurrent calls with different expectedStartMs do not cross-admit
        const hSf = harness({env: {AIRKOREA_LAYOUT_CACHE_PATH: cachePath}});
        hSf.Calibrator.resetRuntimeState();
        let calls = 0;
        const pGood = pixelsUnseen740({shape: [4, 740, 890, 4]});
        const transport = (_req, _body, _t, _k, cb) => {
            calls += 1;
            setTimeout(() => cb(null, {data: wrapProviderResponse('gemini', makeProposal740('PM10')).body}), 15);
        };
        const baseCalOpts = {
            streamType: 'PM10',
            config: hSf.config.image.airkorea_korea_image,
            providers: ['gemini'],
            apiKey: 'AQ.MockKey123456',
            saveCache: false,
            transport
        };
        const [rMatch, rShifted] = await Promise.all([
            new Promise(res => hSf.Calibrator.calibrateAsync(pGood, Object.assign({expectedStartMs: Date.UTC(2026, 11, 9, 0, 0, 0, 0)}, baseCalOpts), (_e, v) => res(v))),
            new Promise(res => hSf.Calibrator.calibrateAsync(pGood, Object.assign({expectedStartMs: Date.UTC(2026, 11, 9, 6, 0, 0, 0)}, baseCalOpts), (_e, v) => res(v)))
        ]);
        assert.equal(rMatch.ok, true);
        assert.equal(rShifted.ok, false);
        assert.equal(rShifted.reason, 'timestamp-start-mismatch');
        assert.equal(calls, 2, 'distinct expectedStartMs must use distinct single-flight keys');

        // R5-CODEX-03: Reject inflated max ticks (>325 PM10, >205 PM2.5) and canonicalize open-ended upper bounds
        for (const badTicks of [[0, 31, 81, 151, 999], [0, 31, 81, 151, 350]]) {
            assert.throws(() => refiner.refineAndVerify(pGood, makeProposal740('PM10', {ticks: badTicks}), {streamType: 'PM10'}),
                err => err.reason === 'llm-invalid-ticks');
        }
        for (const badTicks25 of [[0, 16, 36, 76, 999], [0, 16, 36, 76, 250]]) {
            assert.throws(() => refiner.refineAndVerify(pGood, makeProposal740('PM25', {ticks: badTicks25}), {streamType: 'PM25'}),
                err => err.reason === 'llm-invalid-ticks');
        }
        const calOpenPm10 = refiner.refineAndVerify(pGood, makeProposal740('PM10', {ticks: [0, 31, 81, 151]}), {streamType: 'PM10'});
        assert.deepEqual(Array.from(calOpenPm10.profile.legend.bounds.PM10[3]), [151, 320]);
        const calOpenPm25 = refiner.refineAndVerify(pGood, makeProposal740('PM25', {ticks: [0, 16, 36, 76]}), {streamType: 'PM25'});
        assert.deepEqual(Array.from(calOpenPm25.profile.legend.bounds.PM25[3]), [76, 200]);

        // R5-CODEX-04b: Non-default hardcoded config.size={width:'740',height:'890'} enforces lock without env vars (0 LLM calls)
        const mockHttps = makeMockHttps((provider) => wrapProviderResponse(provider, makeProposal740('PM10')));
        const hHard740 = harness({
            env: {AIRKOREA_LLM_AUTO_CALIBRATE: 'true', GEMINI_API_KEY: 'AQ.MockKey123456', AIRKOREA_LAYOUT_CACHE_PATH: cachePath},
            https: mockHttps,
            pixels: pGood,
            config: {size: {width: '740', height: '890'}}
        });
        const hardErr = await invoke(hHard740.parser, 'getPixelMap', imagePath('pm10'), 'image/gif', hHard740.dust.coordinate)
            .then(() => null, e => e);
        assert.ok(hardErr && hardErr.reason === 'unsupported-canvas');
        assert.equal(mockHttps.calls.length, 0);

        // R5-CODEX-05: Direct calibrateAsync rejects locked config size mismatch BEFORE calling LLM or saving cache
        const hLocked = harness({
            env: {
                AIRKOREA_KOREA_IMAGE_SIZE_WIDTH: '608',
                AIRKOREA_KOREA_IMAGE_SIZE_HEIGHT: '772',
                AIRKOREA_LLM_AUTO_CALIBRATE: 'true',
                GEMINI_API_KEY: 'AQ.MockKey123456',
                AIRKOREA_LAYOUT_CACHE_PATH: cachePath
            },
            https: mockHttps
        });
        const directRes = await new Promise(res => hLocked.Calibrator.calibrateAsync(pGood, {
            streamType: 'PM10',
            expectedStartMs: Date.UTC(2026, 11, 9, 0, 0, 0, 0),
            config: hLocked.config.image.airkorea_korea_image
        }, (_e, v) => res(v)));
        assert.equal(directRes.ok, false);
        assert.equal(directRes.reason, 'size-config-mismatch');
        assert.equal(mockHttps.calls.length, 0);
        assert.equal(fs.existsSync(cachePath), false);

        // R5-CODEX-06: Partial coverage ~0.155 passes BOTH refineAndVerify and validateDynamicProfile; < 0.15 fails both
        const pMidCov = pixelsUnseen740({
            shape: [4, 740, 890, 4],
            pixelFn: (_f, _x, y, c, bg) => (y < 180 ? bg[c] : 255)
        });
        const midCal = refiner.refineAndVerify(pMidCov, makeProposal740('PM10'), {streamType: 'PM10'});
        assert.ok(midCal.profile.verification.mapLegendCoverage >= 0.15 && midCal.profile.verification.mapLegendCoverage < 0.20,
            'expected coverage in [0.15, 0.20), got ' + midCal.profile.verification.mapLegendCoverage);
        assert.equal(refiner.validateDynamicProfile(pMidCov, midCal.profile, {streamType: 'PM10'}), true);

        const pLowCov = pixelsUnseen740({
            shape: [4, 740, 890, 4],
            pixelFn: (_f, _x, y, c, bg) => (y < 140 ? bg[c] : 255)
        });
        assert.throws(() => refiner.refineAndVerify(pLowCov, makeProposal740('PM10'), {streamType: 'PM10'}),
            err => err.reason === 'map-legend-coverage-low');
        assert.throws(() => refiner.validateDynamicProfile(pLowCov, midCal.profile, {streamType: 'PM10'}),
            err => err.reason === 'map-legend-coverage-low');

        // snapMapArea idempotence on thick solid-black outer margins (820x820 / 820x830 border shape)
        const pBlackMargin = {
            shape: pGood.shape,
            get(f, x, y, c) {
                if (c === 3) return 255;
                if ((x < 30 || y >= 868) && !(y >= 14 && y <= 23)) return 0;
                return pGood.get(f, x, y, c);
            }
        };
        const snap1 = refiner.snapMapArea(pBlackMargin, [34, 60, 704, 862], 740, 890);
        assert.deepEqual(snap1, {left: 44, right: 696, top: 68, bottom: 856});
        const snap2 = refiner.snapMapArea(pBlackMargin, [snap1.left, snap1.top, snap1.right, snap1.bottom], 740, 890);
        assert.deepEqual(snap2, snap1);
        const calBlackMargin = refiner.refineAndVerify(pBlackMargin, makeProposal740('PM10', {noisePx: 8}), {streamType: 'PM10'});
        assert.deepEqual(calBlackMargin.profile.mapArea, {left: 44, right: 696, top: 68, bottom: 856});
        assert.equal(refiner.validateDynamicProfile(pBlackMargin, calBlackMargin.profile, {streamType: 'PM10'}), true);

        // R5-CLAUDE-2: Downstream throw on both LLM-calibrated path and cached dynamic path invokes cb once with 0 false ALERT/logs
        const makeSyncMockHttps = () => ({
            request(opts, cb) {
                const req = new EventEmitter();
                req.setTimeout = () => {};
                req.write = () => {};
                req.destroy = () => {};
                req.end = () => {
                    const provider = opts.hostname.includes('googleapis')
                        ? 'gemini'
                        : (opts.hostname.includes('openai') ? 'openai' : 'anthropic');
                    const res = new EventEmitter();
                    res.statusCode = 200;
                    cb(res);
                    const wrapped = wrapProviderResponse(provider, makeProposal740('PM10'));
                    res.emit('data', Buffer.from(JSON.stringify(wrapped.body), 'utf8'));
                    res.emit('end');
                };
                return req;
            }
        });
        for (const tag of ['llm', 'cached']) {
            const hCb = harness({
                env: {AIRKOREA_LLM_AUTO_CALIBRATE: 'true', GEMINI_API_KEY: 'AQ.MockKey123456', AIRKOREA_LAYOUT_CACHE_PATH: cachePath},
                https: makeSyncMockHttps(),
                pixels: pGood
            });
            const cbCalls = [];
            let escaped = null;
            try {
                hCb.parser.getPixelMap(imagePath('pm10', '2026/12/08', '23'), 'image/gif', hCb.dust.coordinate, function (err, map) {
                    cbCalls.push(err ? ('err:' + (err.reason || err.message)) : ('ok:' + map.layout));
                    if (!err) throw new Error('downstream ' + tag + ' throw');
                });
            } catch (e) {
                escaped = e;
            }
            assert.equal(cbCalls.length, 1, tag + ' path callback must fire once: ' + JSON.stringify(cbCalls));
            assert.ok(escaped && escaped.message === 'downstream ' + tag + ' throw');
            assert.equal(hCb.logs.filter(l => l.text.includes('Unsupported AirKorea image layout') || l.text.includes('ALERT')).length, 0);
        }
    } finally {
        removeFileIfExists(cachePath);
    }
});

test('vertical-legend unseen 780x860 layout, full mock-S3 lifecycle, same-size 608x772 redesign override, and tamper resistance', async () => {
    const cachePath = makeTempCachePath('s3-lifecycle');
    const extraCachePaths = [1, 2, 3, 4].map(i => makeTempCachePath('s3-empty-' + i));
    try {
        // 1. Unseen 780x860 vertical high_to_low layout calibrated by Vision LLM and decoded purely via JSON
        const vMap = {left: 44, right: 650, top: 68, bottom: 820};
        const vBar = {x1: 675, y1: 150, x2: 689, y2: 363};
        const pVert780 = makeVerticalRedesignPixels(780, 860, vMap, vBar);
        const proposalVert = {
            canvas_width: 780,
            canvas_height: 860,
            pollutant: 'PM10',
            first_frame_timestamp_kst: '2026. 12. 09. 00:00 KST',
            last_frame_timestamp_kst: '2026. 12. 09. 03:00 KST',
            legend_orientation: 'vertical',
            legend_direction: 'high_to_low',
            legend_style: 'continuous',
            legend_tick_numbers: [0, 31, 81, 151, 320],
            legend_bar_bbox_px: [vBar.x1, vBar.y1, vBar.x2, vBar.y2],
            legend_box_bbox_px: null,
            map_bbox_px: [vMap.left, vMap.top, vMap.right, vMap.bottom],
            has_overlays: true
        };

        const mockS3 = makeMockS3Client({});
        const mockHttpsVert = makeMockHttps(provider => wrapProviderResponse(provider, proposalVert));
        const h1 = harness({
            env: {
                AIRKOREA_LLM_AUTO_CALIBRATE: 'true',
                GEMINI_API_KEY: 'AQ.SecretS3TestKey',
                AIRKOREA_LAYOUT_CACHE_PATH: cachePath,
                AIRKOREA_LAYOUT_S3_BUCKET: 'mock-airkorea-bucket',
                AIRKOREA_LAYOUT_S3_PREFIX: 'airkorea-layouts/v1',
                AIRKOREA_LAYOUT_S3_CACHE_TTL_MS: '60000'
            },
            https: mockHttpsVert,
            s3Client: mockS3,
            pixels: pVert780
        });

        const map1 = await invoke(h1.parser, 'getPixelMap', imagePath('pm10', '2026/12/08', '23'), 'image/gif', h1.dust.coordinate);
        assert.equal(map1.legends.dynamicProfile.legend.orientation, 'vertical');
        assert.equal(map1.legends.dynamicProfile.legend.direction, 'high_to_low');
        const rows1 = layout.station(map1, map1.coordinate, 37.5665, 126.978, 'PM10');
        assert.equal(rows1.length, 4);
        assert.ok(rows1[0].val >= 40 && rows1[0].val <= 70, 'expected green PM10 ~54, got ' + rows1[0].val);
        assert.equal(mockHttpsVert.calls.length, 1);

        const putOps = mockS3.ops.filter(o => o.op === 'putObject');
        assert.equal(putOps.length, 1);
        assert.equal(putOps[0].Bucket, 'mock-airkorea-bucket');
        assert.equal(putOps[0].Key, 'airkorea-layouts/v1/780x860-PM10.json');
        assert.equal(putOps[0].ContentType, 'application/json');
        assert.equal(putOps[0].ServerSideEncryption, 'AES256');
        assert.equal(putOps[0].ACL, undefined);

        // 2. Fresh worker with empty local cache fetches from S3 with 0 LLM calls and hits memory TTL on 2nd call
        removeFileIfExists(cachePath);
        const mockHttpsZero = makeMockHttps(() => { throw new Error('LLM should not be called'); });
        const h2 = harness({
            env: {
                AIRKOREA_LLM_AUTO_CALIBRATE: 'true',
                GEMINI_API_KEY: 'AQ.SecretS3TestKey',
                AIRKOREA_LAYOUT_CACHE_PATH: cachePath,
                AIRKOREA_LAYOUT_S3_BUCKET: 'mock-airkorea-bucket',
                AIRKOREA_LAYOUT_S3_PREFIX: 'airkorea-layouts/v1',
                AIRKOREA_LAYOUT_S3_CACHE_TTL_MS: '60000'
            },
            https: mockHttpsZero,
            s3Client: mockS3,
            pixels: pVert780
        });
        const map2 = await invoke(h2.parser, 'getPixelMap', imagePath('pm10', '2026/12/08', '23'), 'image/gif', h2.dust.coordinate);
        assert.equal(map2.layout, '780x860-pm10');
        const getsBeforeTtl = mockS3.ops.filter(o => o.op === 'getObject').length;
        await invoke(h2.parser, 'getPixelMap', imagePath('pm10', '2026/12/08', '23'), 'image/gif', h2.dust.coordinate);
        assert.equal(mockS3.ops.filter(o => o.op === 'getObject').length, getsBeforeTtl, 'TTL memcache must avoid repeated S3 GETs');
        assert.equal(mockHttpsZero.calls.length, 0);

        // 3. Transient S3 GET error falls back to mirrored local disk cache without LLM calls
        mockS3.setGetError(new Error('ECONNRESET AWS_SECRET_ACCESS_KEY=secret123456'));
        const hFallback = harness({
            env: {
                AIRKOREA_LLM_AUTO_CALIBRATE: 'true',
                GEMINI_API_KEY: 'AQ.SecretS3TestKey',
                AIRKOREA_LAYOUT_CACHE_PATH: cachePath,
                AIRKOREA_LAYOUT_S3_BUCKET: 'mock-airkorea-bucket',
                AIRKOREA_LAYOUT_S3_PREFIX: 'airkorea-layouts/v1',
                AIRKOREA_LAYOUT_S3_CACHE_TTL_MS: '60000'
            },
            https: mockHttpsZero,
            s3Client: mockS3,
            pixels: pVert780
        });
        const mapFb = await invoke(hFallback.parser, 'getPixelMap', imagePath('pm10', '2026/12/08', '23'), 'image/gif', hFallback.dust.coordinate);
        assert.equal(mapFb.layout, '780x860-pm10');
        assert.equal(mockHttpsZero.calls.length, 0);
        mockS3.setGetError(null);

        // 4. Redacted non-fatal S3 PUT failure + downstream callback throw stays strictly outside try/catch
        removeFileIfExists(cachePath);
        const failPutS3 = makeMockS3Client({});
        failPutS3.setPutError(new Error('PutFailed AWS_SECRET_ACCESS_KEY=SuperSecretValue99'));
        const hPutErr = harness({
            env: {
                AIRKOREA_LLM_AUTO_CALIBRATE: 'true',
                GEMINI_API_KEY: 'AQ.SecretS3TestKey',
                AWS_SECRET_ACCESS_KEY: 'SuperSecretValue99',
                AIRKOREA_LAYOUT_CACHE_PATH: cachePath,
                AIRKOREA_LAYOUT_S3_BUCKET: 'mock-airkorea-bucket',
                AIRKOREA_LAYOUT_S3_PREFIX: 'airkorea-layouts/v1'
            },
            https: makeMockHttps(provider => wrapProviderResponse(provider, proposalVert)),
            s3Client: failPutS3,
            pixels: pVert780
        });
        const mapPutErr = await invoke(hPutErr.parser, 'getPixelMap', imagePath('pm10', '2026/12/08', '23'), 'image/gif', hPutErr.dust.coordinate);
        assert.equal(mapPutErr.layout, '780x860-pm10');
        assert.ok(!hPutErr.logs.some(l => l.text.includes('SuperSecretValue99')), 'S3 error warning must redact secrets');

        const s3SyncThrowCalls = [];
        let escapedS3 = null;
        const hS3Cb = harness({
            env: {
                AIRKOREA_LAYOUT_CACHE_PATH: cachePath,
                AIRKOREA_LAYOUT_S3_BUCKET: 'mock-airkorea-bucket',
                AIRKOREA_LAYOUT_S3_PREFIX: 'airkorea-layouts/v1'
            },
            s3Client: {
                getObject(_p, cb) { cb(null, {Body: Buffer.from(mockS3.objects['airkorea-layouts/v1/780x860-PM10.json'], 'utf8')}); }
            },
            pixels: pVert780
        });
        try {
            hS3Cb.parser.getPixelMap(imagePath('pm10', '2026/12/08', '23'), 'image/gif', hS3Cb.dust.coordinate, function (err, map) {
                s3SyncThrowCalls.push(err ? err.message : map.layout);
                if (!err) throw new Error('s3 sync consumer threw');
            });
        } catch (e) {
            escapedS3 = e;
        }
        assert.equal(s3SyncThrowCalls.length, 1);
        assert.ok(escapedS3 && escapedS3.message === 's3 sync consumer threw');

        // 5. Same-size 608x772 vertical redesign served via non-builtin S3 override with 0 LLM calls; corrupted 608x772 still fails closed
        const red608Map = {left: 11, right: 500, top: 42, bottom: 761};
        const red608Bar = {x1: 530, y1: 150, x2: 544, y2: 363};
        const pRedesign608 = makeVerticalRedesignPixels(608, 772, red608Map, red608Bar);
        const calRedesign608 = refiner.refineAndVerify(pRedesign608, {
            canvas_width: 608, canvas_height: 772, pollutant: 'PM10',
            first_frame_timestamp_kst: '2026. 12. 09. 00:00 KST',
            last_frame_timestamp_kst: '2026. 12. 09. 03:00 KST',
            legend_orientation: 'vertical', legend_direction: 'high_to_low', legend_style: 'continuous',
            legend_tick_numbers: [0, 31, 81, 151, 320],
            legend_bar_bbox_px: [red608Bar.x1, red608Bar.y1, red608Bar.x2, red608Bar.y2],
            legend_box_bbox_px: null,
            map_bbox_px: [red608Map.left, red608Map.top, red608Map.right, red608Map.bottom],
            has_overlays: true
        }, {streamType: 'PM10'});

        const s3Override = makeMockS3Client({
            'airkorea-layouts/v1/608x772-PM10.json': JSON.stringify(calRedesign608.profile)
        });
        const hSameSizeOverride = harness({
            env: {
                AIRKOREA_LLM_AUTO_CALIBRATE: 'true',
                GEMINI_API_KEY: 'AQ.SecretS3TestKey',
                AIRKOREA_LAYOUT_CACHE_PATH: extraCachePaths[0],
                AIRKOREA_LAYOUT_S3_BUCKET: 'mock-airkorea-bucket',
                AIRKOREA_LAYOUT_S3_PREFIX: 'airkorea-layouts/v1'
            },
            https: mockHttpsZero,
            s3Client: s3Override,
            pixels: pRedesign608
        });
        const mapSameSize = await invoke(hSameSizeOverride.parser, 'getPixelMap', imagePath('pm10', '2026/12/08', '23'), 'image/gif', hSameSizeOverride.dust.coordinate);
        const rowsSameSize = layout.station(mapSameSize, mapSameSize.coordinate, 37.5665, 126.978, 'PM10');
        assert.ok(rowsSameSize.length === 4 && rowsSameSize[0].val >= 40 && rowsSameSize[0].val <= 70);
        assert.equal(mockHttpsZero.calls.length, 0);

        const hCorrupt608WithOverride = harness({
            env: {
                AIRKOREA_LLM_AUTO_CALIBRATE: 'true',
                GEMINI_API_KEY: 'AQ.SecretS3TestKey',
                AIRKOREA_LAYOUT_CACHE_PATH: extraCachePaths[1],
                AIRKOREA_LAYOUT_S3_BUCKET: 'mock-airkorea-bucket',
                AIRKOREA_LAYOUT_S3_PREFIX: 'airkorea-layouts/v1'
            },
            https: mockHttpsZero,
            s3Client: s3Override,
            pixels: pixels({shape: [4, 608, 772, 4], badLegend: true})
        });
        await assert.rejects(invoke(hCorrupt608WithOverride.parser, 'getPixelMap', imagePath('pm10', '2026/12/08', '23'), 'image/gif', hCorrupt608WithOverride.dust.coordinate), /INVALID_IMAGE/);
        assert.equal(mockHttpsZero.calls.length, 0);

        // 6. Tampered S3 profile validation flags cannot disable coastline/border checks, and explicit size lock triggers 0 S3/LLM calls
        const tampered = JSON.parse(mockS3.objects['airkorea-layouts/v1/780x860-PM10.json']);
        tampered.validation = {verifyCoastline: false, verifyMapBorder: false, checkInterFrameDrift: false, minMapLegendCoverage: 0};
        const hTamper = harness({
            env: {
                AIRKOREA_LAYOUT_CACHE_PATH: extraCachePaths[2],
                AIRKOREA_LAYOUT_S3_BUCKET: 'mock-airkorea-bucket',
                AIRKOREA_LAYOUT_S3_PREFIX: 'airkorea-layouts/v1'
            },
            s3Client: makeMockS3Client({'airkorea-layouts/v1/780x860-PM10.json': JSON.stringify(tampered)}),
            pixels: makeVerticalRedesignPixels(780, 860, {left: 44, right: 650, top: 68, bottom: 820}, vBar)
        });
        // Normal vertical map passes, blank-coastline 780x860 MUST fail despite tampered validation flags!
        await invoke(hTamper.parser, 'getPixelMap', imagePath('pm10', '2026/12/08', '23'), 'image/gif', hTamper.dust.coordinate);
        const hTamperBlank = harness({
            env: {
                AIRKOREA_LAYOUT_CACHE_PATH: extraCachePaths[3],
                AIRKOREA_LAYOUT_S3_BUCKET: 'mock-airkorea-bucket',
                AIRKOREA_LAYOUT_S3_PREFIX: 'airkorea-layouts/v1'
            },
            s3Client: makeMockS3Client({'airkorea-layouts/v1/780x860-PM10.json': JSON.stringify(tampered)}),
            pixels: {
                shape: pVert780.shape,
                get(f, x, y, c) {
                    if (c === 3) return 255;
                    if (x >= vBar.x1 && x <= vBar.x2 && y >= vBar.y1 && y <= vBar.y2) return pVert780.get(f, x, y, c);
                    if (x >= vMap.left - 1 && x <= vMap.right && y >= vMap.top - 1 && y <= vMap.bottom &&
                        (x < vMap.left || x >= vMap.right || y < vMap.top || y >= vMap.bottom)) return 48;
                    return [0, 212, 0][c];
                }
            }
        });
        await assert.rejects(invoke(hTamperBlank.parser, 'getPixelMap', imagePath('pm10', '2026/12/08', '23'), 'image/gif', hTamperBlank.dust.coordinate),
            err => err && (err.reason === 'coastline-missing' || err.reason === 'coastline-transform-mismatch' || err.reason === 'coastline-transform-drift'));

        const lockS3 = makeMockS3Client({});
        const hSizeLock = harness({
            env: {
                AIRKOREA_KOREA_IMAGE_SIZE_WIDTH: '608',
                AIRKOREA_KOREA_IMAGE_SIZE_HEIGHT: '772',
                AIRKOREA_LLM_AUTO_CALIBRATE: 'true',
                GEMINI_API_KEY: 'AQ.SecretS3TestKey',
                AIRKOREA_LAYOUT_CACHE_PATH: cachePath,
                AIRKOREA_LAYOUT_S3_BUCKET: 'mock-airkorea-bucket',
                AIRKOREA_LAYOUT_S3_PREFIX: 'airkorea-layouts/v1'
            },
            https: mockHttpsZero,
            s3Client: lockS3,
            pixels: pVert780
        });
        const lockErr = await invoke(hSizeLock.parser, 'getPixelMap', imagePath('pm10', '2026/12/08', '23'), 'image/gif', hSizeLock.dust.coordinate)
            .then(() => null, e => e);
        assert.ok(lockErr && lockErr.reason === 'size-config-mismatch');
        assert.equal(lockS3.ops.length, 0);
        assert.equal(mockHttpsZero.calls.length, 0);
    } finally {
        removeFileIfExists(cachePath);
        extraCachePaths.forEach(removeFileIfExists);
    }
});

test('R7-01/R7-CLAUDE-1/R7-07: non-seed strict-bypass, semantic tampering, uncapped overlayFilter, and missing legend.bounds are all rejected fail-closed', async () => {
    const cachePath = makeTempCachePath('r7-invariants');
    try {
        const clone = obj => JSON.parse(JSON.stringify(obj));
        const p608 = pixels({shape: [4, 608, 772, 4], headerTimestamp: true});
        const h = harness({env: {AIRKOREA_LAYOUT_CACHE_PATH: cachePath}});
        const cfg = h.config.image.airkorea_korea_image;

        // 1. Non-seed profile trying validation.enforceStrictEndpoints=true + corrupted red LUT MUST NOT skip validateLegendAgainstLut
        const nonSeed608 = clone(layout.SEED_PROFILES['608x772']);
        nonSeed608.source = 'llm-calibrated';
        nonSeed608.validation = {enforceStrictEndpoints: true, requireWhiteMargins: true};
        const badLutProfile = clone(nonSeed608);
        badLutProfile.legend.lut[badLutProfile.legend.lut.length - 1].rgb = [255, 0, 0];
        badLutProfile.legend.segments[3].curveTolerance = 400;
        assert.throws(
            () => layout.validate(p608, cfg, {dynamicProfile: badLutProfile, streamType: 'PM10', skipCoastline: true}),
            err => err && err.reason === 'legend-lut-mismatch'
        );

        // 2. Semantic tampering on continuous non-seed profiles: swapped gradeIndex, bad bounds, flipped direction+LUT u, uncapped overlayFilter
        const swapGrades = clone(nonSeed608);
        swapGrades.legend.segments[0].gradeIndex = 1;
        swapGrades.legend.segments[1].gradeIndex = 0;
        swapGrades.legend.lut.forEach(e => {
            if (e.gradeIndex === 0) e.gradeIndex = 1;
            else if (e.gradeIndex === 1) e.gradeIndex = 0;
        });
        assert.throws(() => layout.validate(p608, cfg, {dynamicProfile: swapGrades, streamType: 'PM10', skipCoastline: true}),
            err => err && err.reason === 'invalid-dynamic-legend');

        const badBounds = clone(nonSeed608);
        badBounds.legend.bounds.PM10 = [[0, 200], [201, 300], [301, 400], [401, 500]];
        assert.throws(() => layout.validate(p608, cfg, {dynamicProfile: badBounds, streamType: 'PM10', skipCoastline: true}),
            err => err && err.reason === 'invalid-dynamic-legend');

        const flipDir = clone(nonSeed608);
        flipDir.legend.direction = 'high_to_low';
        flipDir.legend.lut.forEach(e => { e.u = 1 - e.u; });
        assert.throws(() => layout.validate(p608, cfg, {dynamicProfile: flipDir, streamType: 'PM10', skipCoastline: true}),
            err => err && err.reason === 'invalid-dynamic-legend');

        const bigTol = clone(nonSeed608);
        bigTol.overlayFilter.curveTolerance = 200;
        assert.throws(() => layout.validate(p608, cfg, {dynamicProfile: bigTol, streamType: 'PM10', skipCoastline: true}),
            err => err && err.reason === 'invalid-dynamic-legend');

        const bigRadius = clone(nonSeed608);
        bigRadius.overlayFilter.maxSearchRadius = 100;
        assert.throws(() => layout.validate(p608, cfg, {dynamicProfile: bigRadius, streamType: 'PM10', skipCoastline: true}),
            err => err && err.reason === 'invalid-dynamic-legend');

        // 3. Semantic tampering on discrete non-seed profile: shifted values (+300), reversed monotonicity
        const p820 = pixels({shape: [2, 820, 820, 4], preset: '820', band: 30});
        const nonSeed820 = clone(layout.SEED_PROFILES['820x820']);
        nonSeed820.source = 'llm-calibrated';
        nonSeed820.legend.bands.forEach(b => { b.values.PM10 += 300; });
        assert.throws(() => layout.validate(p820, cfg, {dynamicProfile: nonSeed820, streamType: 'PM10', skipCoastline: true}),
            err => err && err.reason === 'invalid-dynamic-legend');

        // 4. R7-07: Missing legend.bounds rejected upfront in structure check & store (never cached!)
        const missingBounds = clone(nonSeed608);
        delete missingBounds.legend.bounds;
        assert.throws(() => refiner.validateProfileStructure(missingBounds), err => err && err.reason === 'invalid-dynamic-legend');
        assert.throws(() => layout.validate(p608, cfg, {dynamicProfile: missingBounds, streamType: 'PM10', skipCoastline: true}),
            err => err && err.reason === 'invalid-dynamic-legend');
        const storeSaveErr = await new Promise(res => layoutStore.saveProfileAsync(missingBounds, 'PM10', {llm: {cachePath}}, {s3Client: makeMockS3Client({})}, e => res(e)));
        assert.ok(storeSaveErr && storeSaveErr.reason === 'invalid-dynamic-legend');
        assert.equal(fs.existsSync(cachePath), false);
    } finally {
        removeFileIfExists(cachePath);
    }
});

test('R7-02/R6-CLAUDE-1: single-flight isolates requireTimestamps and delivers all waiters even when an earlier waiter throws', async () => {
    const cachePath = makeTempCachePath('r7-singleflight');
    try {
        const hSf = harness({env: {AIRKOREA_LAYOUT_CACHE_PATH: cachePath}});
        hSf.Calibrator.resetRuntimeState();
        const pHeaderless = pixelsUnseen740({shape: [4, 740, 890, 4], omitHeader: true});
        let calls = 0;
        const transport = (_req, _body, _t, _k, cb) => {
            calls += 1;
            setTimeout(() => cb(null, {data: wrapProviderResponse('gemini', makeProposal740('PM10')).body}), 15);
        };
        const baseOpts = {
            streamType: 'PM10',
            config: hSf.config.image.airkorea_korea_image,
            providers: ['gemini'],
            apiKey: 'AQ.MockKey123456',
            saveCache: false,
            transport
        };
        const [rRelaxed, rStrict] = await Promise.all([
            new Promise(res => hSf.Calibrator.calibrateAsync(pHeaderless, Object.assign({requireTimestamps: false}, baseOpts), (_e, v) => res(v))),
            new Promise(res => hSf.Calibrator.calibrateAsync(pHeaderless, baseOpts, (_e, v) => res(v)))
        ]);
        assert.equal(rRelaxed.ok, true);
        assert.equal(rStrict.ok, false);
        assert.equal(rStrict.reason, 'header-timestamp-pixels-missing');
        assert.equal(calls, 2);

        // R6-CLAUDE-1: waiter 1 throw does not block waiter 2 delivery
        hSf.Calibrator.resetRuntimeState();
        const pGood = pixelsUnseen740({shape: [4, 740, 890, 4]});
        let capturedThrow = null;
        let waiter2Delivered = false;
        const doneWaiter2 = new Promise(resolveWaiter => {
            const safeTransport = (_req, _body, _t, _k, cb) => {
                setTimeout(() => {
                    try {
                        cb(null, {data: wrapProviderResponse('gemini', makeProposal740('PM10')).body});
                    } catch (err) {
                        capturedThrow = err;
                    }
                    resolveWaiter();
                }, 15);
            };
            const wOpts = Object.assign({}, baseOpts, {transport: safeTransport});
            hSf.Calibrator.calibrateAsync(pGood, wOpts, () => { throw new Error('waiter-1 sync boom'); });
            hSf.Calibrator.calibrateAsync(pGood, wOpts, (_e, v) => { waiter2Delivered = Boolean(v && v.ok); });
        });
        await doneWaiter2;
        assert.equal(waiter2Delivered, true, 'second single-flight waiter must still be invoked when first waiter throws');
        assert.ok(capturedThrow && capturedThrow.message === 'waiter-1 sync boom');
    } finally {
        removeFileIfExists(cachePath);
    }
});

test('R7-04/R7-05/R7-06/R7-08/R7-CLAUDE-2: same-size override precedence, custom S3 prefix, local fallback on NoSuchKey, single-dispatch aws-sdk v2, and CLI callback isolation', async () => {
    const cachePath = makeTempCachePath('r7-store');
    const fakeBinDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tw-r708-bin-'));
    try {
        // 1. R7-04: Valid 608x772 GIF ALSO passing seed uses non-builtin S3 override first (with 0 LLM calls)
        const map608Area = {left: 11, right: 597, top: 42, bottom: 761};
        const coast608 = makeCoastMask(608, 772, map608Area);
        const p608 = pixels({
            shape: [4, 608, 772, 4],
            headerTimestamp: true,
            pixelFn(_f, x, y, c) {
                if (x >= 339 && x <= 588 && y >= 680 && y <= 751) return undefined;
                if (x >= map608Area.left && x < map608Area.right && y >= map608Area.top && y < map608Area.bottom &&
                    coast608.has(y * 608 + x)) {
                    return [42, 42, 42][c];
                }
                return undefined;
            }
        });
        const override608 = JSON.parse(JSON.stringify(layout.SEED_PROFILES['608x772']));
        override608.source = 'llm-calibrated';
        override608.profileId = '608x772-s3-override';
        override608.projection.kind = 'rect';
        override608.projection.lcc = null;
        override608.projection.coordi = coastlineData.invertNierLccApproxCoordi({sx: 1, sy: 1, dxNorm: 0, dyNorm: 0});
        const s3R704 = makeMockS3Client({
            'airkorea-layouts/v1/608x772-PM10.json': JSON.stringify(override608)
        });
        const zeroLlm = makeMockHttps(() => { throw new Error('LLM should not run for valid S3 override'); });
        const hR704 = harness({
            env: {
                AIRKOREA_LLM_AUTO_CALIBRATE: 'true',
                GEMINI_API_KEY: 'AQ.SecretR704',
                AIRKOREA_LAYOUT_CACHE_PATH: cachePath,
                AIRKOREA_LAYOUT_S3_BUCKET: 'mock-airkorea-bucket',
                AIRKOREA_LAYOUT_S3_PREFIX: 'airkorea-layouts/v1'
            },
            https: zeroLlm,
            s3Client: s3R704,
            pixels: p608
        });
        const map608Ov = await invoke(hR704.parser, 'getPixelMap', imagePath('pm10', '2026/12/08', '23'), 'image/gif', hR704.dust.coordinate);
        assert.equal(map608Ov.layout, '608x772-s3-override');
        assert.equal(map608Ov.legends.dynamicProfile.profileId, '608x772-s3-override');
        assert.equal(map608Ov.legends.projection, 'rect');
        assert.ok(s3R704.ops.filter(o => o.op === 'getObject').length >= 1);
        assert.equal(zeroLlm.calls.length, 0);

        // 2. R7-05: Custom S3 prefix ('operator/staging') honored by both getProfileAsync & saveProfileAsync
        layoutStore.resetRuntimeState();
        removeFileIfExists(cachePath);
        const s3Prefix = makeMockS3Client({});
        const p740 = pixelsUnseen740({shape: [4, 740, 890, 4]});
        const cal740 = refiner.refineAndVerify(p740, makeProposal740('PM10'), {streamType: 'PM10'});
        const cfgPrefix = {
            llm: {cachePath},
            s3: {bucket: 'mock-bucket', prefix: 'operator/staging', region: 'ap-northeast-2', cacheTtlMs: 60000, timeoutMs: 2000}
        };
        const saveRes = await new Promise((resolve, reject) => layoutStore.saveProfileAsync(cal740.profile, 'PM10', cfgPrefix, {s3Client: s3Prefix}, (e, v) => e ? reject(e) : resolve(v)));
        assert.equal(saveRes.key, 'operator/staging/740x890-PM10.json');
        assert.equal(s3Prefix.ops[0].Key, 'operator/staging/740x890-PM10.json');
        layoutStore.resetRuntimeState();
        removeFileIfExists(cachePath);
        const gotPrefix = await new Promise((resolve, reject) => layoutStore.getProfileAsync(740, 890, 'PM10', cfgPrefix, {s3Client: s3Prefix}, (e, v) => e ? reject(e) : resolve(v)));
        assert.ok(gotPrefix && gotPrefix.profileId === cal740.profile.profileId);
        assert.equal(s3Prefix.ops[1].Key, 'operator/staging/740x890-PM10.json');

        // 3. R7-06: Failed S3 PUT leaves origin='local' cached profile, so S3 NoSuchKey exhaustion falls back without negative TTL poisoning
        layoutStore.resetRuntimeState();
        removeFileIfExists(cachePath);
        const failPutForLocalS3 = makeMockS3Client({});
        failPutForLocalS3.setPutError(new Error('TransientPutErr'));
        await new Promise((resolve, reject) => layoutStore.saveProfileAsync(cal740.profile, 'PM10', cfgPrefix, {s3Client: failPutForLocalS3}, (e, v) => e ? reject(e) : resolve(v)));
        layoutStore.resetRuntimeState();
        const emptyS3 = makeMockS3Client({});
        const gotLocalFallback = await new Promise((resolve, reject) => layoutStore.getProfileAsync(740, 890, 'PM10', cfgPrefix, {s3Client: emptyS3}, (e, v) => e ? reject(e) : resolve(v)));
        assert.ok(gotLocalFallback && gotLocalFallback.profileId === cal740.profile.profileId, 'NoSuchKey on S3 must still return valid origin=local cached profile');
        const getsBeforeMem = emptyS3.ops.length;
        const gotAgain = await new Promise((resolve, reject) => layoutStore.getProfileAsync(740, 890, 'PM10', cfgPrefix, {s3Client: emptyS3}, (e, v) => e ? reject(e) : resolve(v)));
        assert.ok(gotAgain && gotAgain.profileId === cal740.profile.profileId);
        assert.equal(emptyS3.ops.length, getsBeforeMem, 'local fallback profile should satisfy subsequent reads cleanly');

        // 4. R7-CLAUDE-2: aws-sdk v2 style client returning {promise()} when callback passed MUST NOT invoke .promise()
        layoutStore.resetRuntimeState();
        let promiseInvocations = 0;
        const awsV2Client = {
            getObject(params, cb) {
                process.nextTick(() => cb(null, {Body: Buffer.from(JSON.stringify(cal740.profile), 'utf8')}));
                return {promise: () => { promiseInvocations += 1; return Promise.reject(new Error('duplicate .promise() call')); }};
            },
            putObject(params, cb) {
                process.nextTick(() => cb(null, {ETag: '"v2"'}));
                return {promise: () => { promiseInvocations += 1; return Promise.reject(new Error('duplicate .promise() call')); }};
            }
        };
        await new Promise((resolve, reject) => layoutStore.saveProfileAsync(cal740.profile, 'PM10', cfgPrefix, {s3Client: awsV2Client}, (e, v) => e ? reject(e) : resolve(v)));
        layoutStore.resetRuntimeState();
        const v2Loaded = await new Promise((resolve, reject) => layoutStore.getProfileAsync(740, 890, 'PM10', cfgPrefix, {s3Client: awsV2Client}, (e, v) => e ? reject(e) : resolve(v)));
        assert.ok(v2Loaded && v2Loaded.profileId === cal740.profile.profileId);
        assert.equal(promiseInvocations, 0, 'callback-based aws-sdk v2 method must never dispatch a second request via .promise()');

        // 5. R7-08: airkorea-layout-sync AWS CLI fallback must invoke cb strictly outside try/catch
        const fakeAws = path.join(fakeBinDir, 'aws');
        fs.writeFileSync(fakeAws, [
            '#!/bin/sh',
            'if [ "$1" = "--version" ]; then echo "aws-cli/2.0.0"; exit 0; fi',
            'if [ "$1" = "s3api" ] && [ "$2" = "get-object" ]; then',
            '  out=""; for a in "$@"; do out="$a"; done; echo \'{"ok":true}\' > "$out"; exit 0; fi',
            'if [ "$1" = "s3api" ] && [ "$2" = "put-object" ]; then exit 0; fi',
            'exit 1'
        ].join('\n'), {mode: 0o755});
        const Module = require('module');
        const syncMod = require('../../scripts/airkorea-layout-sync');
        const origLoad = Module._load;
        const origPath = process.env.PATH;
        let cliClient;
        try {
            process.env.PATH = fakeBinDir + path.delimiter + origPath;
            Module._load = function (req, parent, isMain) {
                if (req === 'aws-sdk') {
                    const e = new Error("Cannot find module 'aws-sdk'");
                    e.code = 'MODULE_NOT_FOUND';
                    throw e;
                }
                return origLoad.apply(this, arguments);
            };
            cliClient = syncMod.createTransportClient({region: 'ap-northeast-2'});
        } finally {
            Module._load = origLoad;
            process.env.PATH = origPath;
        }
        for (const [m, p] of [
            ['getObject', {Bucket: 'b', Key: 'k'}],
            ['putObject', {Bucket: 'b', Key: 'k', Body: '{}', ContentType: 'application/json', ServerSideEncryption: 'AES256'}]
        ]) {
            let cliCbCount = 0;
            assert.throws(() => {
                cliClient[m](p, function (err) {
                    cliCbCount += 1;
                    assert.equal(err, null);
                    throw new Error('consumer throw inside ' + m);
                });
            }, /consumer throw/);
            assert.equal(cliCbCount, 1, 'AWS CLI ' + m + ' must invoke callback exactly once when consumer throws');
        }
    } finally {
        removeFileIfExists(cachePath);
        fs.rmSync(fakeBinDir, {recursive: true, force: true});
    }
});

test('R8-01/R8-02/R8-03/R8-CLAUDE-1/2/3: pre-S3 bounds check, strict corrupt local cache, PM2.5 era & source guards, S3 rollback, and 403 ANY probe', async () => {
    const cachePath = makeTempCachePath('r8-hardening');
    const cachePathCorrupt = makeTempCachePath('r8-corrupt');
    const cachePathJsonBad = makeTempCachePath('r8-badjson');
    const {pipeline, pixels820, pixels830} = require('./airkorea-image-harness');
    const clone = obj => JSON.parse(JSON.stringify(obj));
    try {
        const map608Area = {left: 11, right: 597, top: 42, bottom: 761};
        const coast608 = makeCoastMask(608, 772, map608Area);
        const p608 = pixels({
            shape: [4, 608, 772, 4],
            headerTimestamp: true,
            pixelFn(_f, x, y, c) {
                if (x >= 339 && x <= 588 && y >= 680 && y <= 751) return undefined;
                if (x >= map608Area.left && x < map608Area.right && y >= map608Area.top && y < map608Area.bottom &&
                    coast608.has(y * 608 + x)) {
                    return [42, 42, 42][c];
                }
                return undefined;
            }
        });
        const zeroLlm = makeMockHttps(() => { throw new Error('LLM should not be called in R8 test'); });

        // 1. R8-01: Out-of-bounds unlocked MAP_RIGHT=609 / MAP_BOTTOM=773 rejects BEFORE S3 GET (0 S3 GETs, 0 LLM calls)
        for (const [label, extraEnv] of [
            ['map-right-609', {AIRKOREA_KOREA_IMAGE_MAP_RIGHT: '609'}],
            ['map-bottom-773', {AIRKOREA_KOREA_IMAGE_MAP_BOTTOM: '773'}]
        ]) {
            layoutStore.resetRuntimeState();
            const s3R801 = makeMockS3Client({});
            const h801 = harness({
                env: Object.assign({
                    AIRKOREA_LAYOUT_CACHE_PATH: cachePath,
                    AIRKOREA_LAYOUT_S3_BUCKET: 'mock-r8-bucket',
                    AIRKOREA_LAYOUT_S3_PREFIX: 'airkorea-layouts/v1',
                    AIRKOREA_LLM_AUTO_CALIBRATE: 'true',
                    GEMINI_API_KEY: 'AQ.SecretR801'
                }, extraEnv),
                https: zeroLlm,
                s3Client: s3R801,
                pixels: p608
            });
            const err801 = await invoke(h801.parser, 'getPixelMap', imagePath('pm10', '2026/12/08', '23'), 'image/gif', h801.dust.coordinate)
                .then(() => null, e => e);
            assert.ok(err801 && err801.reason === 'invalid-geometry', label + ' expected invalid-geometry, got ' + (err801 && err801.reason));
            assert.equal(s3R801.ops.length, 0, label + ' must issue 0 S3 ops');
            assert.equal(zeroLlm.calls.length, 0, label + ' must issue 0 LLM calls');
        }

        // 2. R8-02: Corrupt local cached override or malformed JSON cache fails closed (0 rows), never falling back to seed
        fs.writeFileSync(cachePathJsonBad, '{broken-json', 'utf8');
        layoutStore.resetRuntimeState();
        const hBadJson = harness({
            env: {AIRKOREA_LAYOUT_CACHE_PATH: cachePathJsonBad},
            pixels: p608
        });
        await assert.rejects(pipeline(hBadJson), err => err && err.message === 'INVALID_IMAGE' && err.reason === 'invalid-local-cache');
        assert.equal(hBadJson.rows.length, 0);

        const badBounds608 = clone(layout.SEED_PROFILES['608x772']);
        badBounds608.source = 'llm-calibrated';
        badBounds608.profileId = '608x772-corrupt-local';
        delete badBounds608.legend.bounds;
        fs.writeFileSync(cachePathCorrupt, JSON.stringify({
            schemaVersion: 1,
            profiles: {'608x772:PM10': badBounds608},
            meta: {'608x772:PM10': {origin: 'local'}}
        }), 'utf8');
        layoutStore.resetRuntimeState();
        const hCorruptLocal = harness({
            env: {AIRKOREA_LAYOUT_CACHE_PATH: cachePathCorrupt},
            pixels: p608
        });
        await assert.rejects(pipeline(hCorruptLocal), err => err && err.message === 'INVALID_IMAGE' && err.reason === 'invalid-dynamic-legend');
        assert.equal(hCorruptLocal.rows.length, 0);

        // 3. R8-03 + R8-CLAUDE-3 + source enum: continuous PM2.5 cannot use pre-2018 bounds, discrete PM2.5 checks ticks & post-2018 era, source strict enum
        const cfgDefault = harness().config.image.airkorea_korea_image;
        const contPre2018 = clone(layout.SEED_PROFILES['608x772']);
        contPre2018.source = 'llm-calibrated';
        contPre2018.pollutant = 'PM25';
        contPre2018.legend.bounds = {PM25: [[0, 15], [16, 50], [51, 100], [101, 200]]};
        assert.throws(() => refiner.validateProfileStructure(contPre2018), err => err && err.reason === 'invalid-dynamic-legend');

        for (const badSrc of ['custom', 's3']) {
            const badSrcProfile = clone(layout.SEED_PROFILES['608x772']);
            badSrcProfile.source = badSrc;
            assert.throws(() => refiner.validateProfileStructure(badSrcProfile), err => err && err.reason === 'invalid-dynamic-profile');
        }

        const p820 = pixels({shape: [2, 820, 820, 4], preset: '820', band: 30});
        const discMismatch = clone(layout.SEED_PROFILES['820x820']);
        discMismatch.source = 'llm-calibrated';
        discMismatch.pollutant = 'PM25';
        discMismatch.legend.bounds = {PM25: [[0, 15], [16, 50], [51, 100], [101, 200]]}; // ticks are modern [0,15,35,75,200]!
        assert.throws(() => refiner.validateProfileStructure(discMismatch), err => err && err.reason === 'invalid-dynamic-legend');

        // R8-CLAUDE-3: Discrete non-seed PM2.5 with pre-2018 ticks/bounds passes 2017 GIFs but rejects post-2018-03-27 GIFs
        const map830Area = {left: 77, right: 663, top: 80, bottom: 798};
        const coast830 = makeCoastMask(820, 830, map830Area);
        const base830 = pixels830({shape: [4, 820, 830, 4]});
        const p830WithCoast = {
            shape: base830.shape,
            get(f, x, y, c) {
                if (c < 3 && x >= map830Area.left && x < map830Area.right && y >= map830Area.top && y < map830Area.bottom &&
                    coast830.has(y * 820 + x)) {
                    return 42;
                }
                return base830.get(f, x, y, c);
            }
        };
        const pre2018NonSeed = clone(layout.SEED_PROFILES['820x830']);
        pre2018NonSeed.source = 'llm-calibrated';
        pre2018NonSeed.profileId = '820x830-nonseed';
        pre2018NonSeed.legend.validation = {verifyCoastline: false};
        assert.equal(
            refiner.validateDynamicProfile(p830WithCoast, pre2018NonSeed, {
                streamType: 'PM25',
                skipCoastline: true,
                expectedStartMs: Date.UTC(2017, 10, 19, 15, 0, 0) // 2017-11-20 00:00 KST
            }),
            true
        );
        assert.throws(
            () => layout.validate(p830WithCoast, cfgDefault, {
                dynamicProfile: pre2018NonSeed,
                streamType: 'PM25',
                skipCoastline: true,
                expectedStartMs: Date.UTC(2026, 11, 8, 9, 0, 0) // 2026-12-08 18:00 KST
            }),
            err => err && err.reason === 'pm25-bounds-era-mismatch'
        );
        void p820;

        // 4. R8-CLAUDE-1 + Codex Rec-2: S3 mirror survives transient S3 error, rolls back cleanly to seed on S3 delete (NoSuchKey), and negative cache sees new local file
        layoutStore.resetRuntimeState();
        removeFileIfExists(cachePath);
        const override608 = clone(layout.SEED_PROFILES['608x772']);
        override608.source = 'llm-calibrated';
        override608.profileId = '608x772-s3-override';
        override608.projection.kind = 'rect';
        override608.projection.lcc = null;
        override608.projection.coordi = coastlineData.invertNierLccApproxCoordi({sx: 1, sy: 1, dxNorm: 0, dyNorm: 0});
        const s3Roll = makeMockS3Client({
            'airkorea-layouts/v1/608x772-ANY.json': JSON.stringify(override608)
        });
        const envRoll = {
            AIRKOREA_LAYOUT_CACHE_PATH: cachePath,
            AIRKOREA_LAYOUT_S3_BUCKET: 'mock-r8-bucket',
            AIRKOREA_LAYOUT_S3_PREFIX: 'airkorea-layouts/v1',
            AIRKOREA_LAYOUT_S3_CACHE_TTL_MS: '60000'
        };
        // Worker 1 reads from S3 and mirrors locally as origin='s3-mirror'
        const w1 = harness({env: envRoll, https: zeroLlm, s3Client: s3Roll, pixels: p608});
        const m1 = await invoke(w1.parser, 'getPixelMap', imagePath('pm10', '2026/12/08', '23'), 'image/gif', w1.dust.coordinate);
        assert.equal(m1.layout, '608x772-s3-override');

        // Worker 2 experiences transient S3 ECONNRESET -> falls back cleanly to s3-mirror
        layoutStore.resetRuntimeState();
        s3Roll.setGetError(new Error('ECONNRESET'));
        const w2 = harness({env: envRoll, https: zeroLlm, s3Client: s3Roll, pixels: p608});
        const m2 = await invoke(w2.parser, 'getPixelMap', imagePath('pm10', '2026/12/08', '23'), 'image/gif', w2.dust.coordinate);
        assert.equal(m2.layout, '608x772-s3-override');
        s3Roll.setGetError(null);

        // Operator deletes S3 key -> fresh Worker 3 hits NoSuchKey, evicts s3-mirror, and rolls back to canonical seed '608x772'!
        delete s3Roll.objects['airkorea-layouts/v1/608x772-ANY.json'];
        layoutStore.resetRuntimeState();
        const w3 = harness({env: envRoll, https: zeroLlm, s3Client: s3Roll, pixels: p608});
        const m3 = await invoke(w3.parser, 'getPixelMap', imagePath('pm10', '2026/12/08', '23'), 'image/gif', w3.dust.coordinate);
        assert.equal(m3.layout, '608x772', 'deleted S3 key must roll back cleanly to canonical seed');

        // Stream mirror eviction: if 608x772-PM10.json is deleted while 608x772-ANY.json exists, S3 fallback to ANY evicts stale PM10 mirror
        const streamOv = clone(override608);
        streamOv.profileId = '608x772-pm10-stale';
        streamOv.pollutant = 'PM10';
        const anyFresh = clone(override608);
        anyFresh.profileId = '608x772-any-fresh';
        const s3StreamToAny = makeMockS3Client({
            'airkorea-layouts/v1/608x772-PM10.json': JSON.stringify(streamOv),
            'airkorea-layouts/v1/608x772-ANY.json': JSON.stringify(anyFresh)
        });
        layoutStore.resetRuntimeState();
        removeFileIfExists(cachePath);
        const wStream = harness({env: envRoll, https: zeroLlm, s3Client: s3StreamToAny, pixels: p608});
        const mStream = await invoke(wStream.parser, 'getPixelMap', imagePath('pm10', '2026/12/08', '23'), 'image/gif', wStream.dust.coordinate);
        assert.equal(mStream.layout, '608x772-pm10-stale');
        delete s3StreamToAny.objects['airkorea-layouts/v1/608x772-PM10.json'];
        const wStream2 = harness({env: envRoll, https: zeroLlm, s3Client: s3StreamToAny, pixels: p608});
        const mAnyFallback = await invoke(wStream2.parser, 'getPixelMap', imagePath('pm10', '2026/12/08', '23'), 'image/gif', wStream2.dust.coordinate);
        assert.equal(mAnyFallback.layout, '608x772-any-fresh');
        s3StreamToAny.setGetError(new Error('ECONNRESET'));
        const wStream3 = harness({env: envRoll, https: zeroLlm, s3Client: s3StreamToAny, pixels: p608});
        const mOutageAny = await invoke(wStream3.parser, 'getPixelMap', imagePath('pm10', '2026/12/08', '23'), 'image/gif', wStream3.dust.coordinate);
        assert.equal(mOutageAny.layout, '608x772-any-fresh', 'outage after PM10 S3 deletion must use ANY mirror rather than deleted PM10 mirror');

        // Codex Rec-2: Negative memCache entry for unseen 740x890 immediately picks up newly written origin='local' file
        const miss740 = await new Promise((res, rej) => layoutStore.getProfileAsync(740, 890, 'PM10', w3.config.image.airkorea_korea_image, {s3Client: s3Roll}, (e, v) => e ? rej(e) : res(v)));
        assert.equal(miss740, null);
        const p740 = pixelsUnseen740({shape: [4, 740, 890, 4]});
        const cal740 = refiner.refineAndVerify(p740, makeProposal740('PM10'), {streamType: 'PM10'});
        layoutStore.saveLocalCachedProfile(cal740.profile, 'PM10', w3.config.image.airkorea_korea_image, {origin: 'local'});
        const immediateLocal = await new Promise((res, rej) => layoutStore.getProfileAsync(740, 890, 'PM10', w3.config.image.airkorea_korea_image, {s3Client: s3Roll}, (e, v) => e ? rej(e) : res(v)));
        assert.ok(immediateLocal && immediateLocal.profileId === cal740.profile.profileId, 'negative memCache must refresh immediately when origin=local file exists');

        // 5. R8-CLAUDE-2: 403 AccessDenied on stream key still probes ANY key, and 403 on all keys falls back locally without poisoning memCache
        layoutStore.resetRuntimeState();
        removeFileIfExists(cachePath);
        const s3DeniedOps = [];
        const s3DeniedFallbackAny = {
            getObject(params, cb) {
                s3DeniedOps.push(params.Key);
                process.nextTick(() => {
                    if (params.Key.endsWith('-PM10.json')) {
                        const err = new Error('AccessDenied');
                        err.code = 'AccessDenied';
                        err.statusCode = 403;
                        return cb(err);
                    }
                    cb(null, {Body: Buffer.from(JSON.stringify(override608), 'utf8')});
                });
            }
        };
        const gotAny403 = await new Promise((res, rej) => layoutStore.getProfileAsync(608, 772, 'PM10', w3.config.image.airkorea_korea_image, {s3Client: s3DeniedFallbackAny}, (e, v) => e ? rej(e) : res(v)));
        assert.ok(gotAny403 && gotAny403.profileId === '608x772-s3-override');
        assert.deepEqual(s3DeniedOps, ['airkorea-layouts/v1/608x772-PM10.json', 'airkorea-layouts/v1/608x772-ANY.json']);

        layoutStore.resetRuntimeState();
        const s3All403 = {
            getObject(_params, cb) {
                process.nextTick(() => {
                    const err = new Error('AccessDenied');
                    err.code = 'AccessDenied';
                    err.statusCode = 403;
                    cb(err);
                });
            }
        };
        const got403Mirror = await new Promise((res, rej) => layoutStore.getProfileAsync(608, 772, 'PM10', w3.config.image.airkorea_korea_image, {s3Client: s3All403}, (e, v) => e ? rej(e) : res(v)));
        assert.ok(got403Mirror && got403Mirror.profileId === '608x772-s3-override', 'final 403 must keep fallback access to local/s3-mirror without deleting mirror');
    } finally {
        removeFileIfExists(cachePath);
        removeFileIfExists(cachePathCorrupt);
        removeFileIfExists(cachePathJsonBad);
    }
});

test('R9-01/R9-02/R9-03/R9-04/R9-05/R9-REC-01/R9-CLAUDE-REC-1: null entries fail closed, per-key 404 mirror eviction, separated profiles/mirrors & race-safe PUT, KST PM2.5 cutoff & CLI start flags, small canvas fail-closed, integer haloNeighborDarkMax', async () => {
    const cacheNull = makeTempCachePath('r9-null');
    const cacheR902 = makeTempCachePath('r9-02');
    const cacheR903 = makeTempCachePath('r9-03');
    const cachePutRace = makeTempCachePath('r9-put-race');
    const cacheClaudeRec1 = makeTempCachePath('r9-claude-rec1');
    const cacheOutFile = makeTempCachePath('r9-sync-out');
    const {pipeline, pixels830} = require('./airkorea-image-harness');
    const syncMod = require('../../scripts/airkorea-layout-sync');
    const clone = obj => JSON.parse(JSON.stringify(obj));

    try {
        const map608Area = {left: 11, right: 597, top: 42, bottom: 761};
        const coast608 = makeCoastMask(608, 772, map608Area);
        const p608 = pixels({
            shape: [4, 608, 772, 4],
            headerTimestamp: true,
            pixelFn(_f, x, y, c) {
                if (x >= 339 && x <= 588 && y >= 680 && y <= 751) return undefined;
                if (x >= map608Area.left && x < map608Area.right && y >= map608Area.top && y < map608Area.bottom &&
                    coast608.has(y * 608 + x)) {
                    return [42, 42, 42][c];
                }
                return undefined;
            }
        });
        const zeroLlm = makeMockHttps(() => { throw new Error('LLM should not be called in R9 test'); });

        const baseOverride = clone(layout.SEED_PROFILES['608x772']);
        baseOverride.source = 'llm-calibrated';
        baseOverride.projection.kind = 'rect';
        baseOverride.projection.lcc = null;
        baseOverride.projection.coordi = coastlineData.invertNierLccApproxCoordi({sx: 1, sy: 1, dxNorm: 0, dyNorm: 0});

        // 1. R9-01: Explicit null cache value under matching key fails closed (0 rows), never falling back to canonical seed
        fs.writeFileSync(cacheNull, JSON.stringify({
            schemaVersion: 1,
            profiles: {'608x772:PM10': null},
            meta: {}
        }), 'utf8');
        layoutStore.resetRuntimeState();
        const hNull = harness({
            env: {AIRKOREA_LAYOUT_CACHE_PATH: cacheNull},
            pixels: p608
        });
        await assert.rejects(pipeline(hNull), err => err && err.message === 'INVALID_IMAGE' && err.reason === 'invalid-dynamic-profile');
        assert.equal(hNull.rows.length, 0);

        // 2. R9-02: Stream 404 NoSuchKey evicts stream mirror immediately even when fallback ANY lookup hits ETIMEDOUT
        const staleStream = clone(baseOverride);
        staleStream.profileId = '608x772-stale-pm10-r902';
        staleStream.pollutant = 'PM10';
        const fallbackAny = clone(baseOverride);
        fallbackAny.profileId = '608x772-any-r902';
        const s3TimeoutAfter404 = {
            getObject(params, cb) {
                process.nextTick(() => {
                    if (params.Key.endsWith('-PM10.json')) {
                        const err = new Error('NoSuchKey');
                        err.code = 'NoSuchKey';
                        err.statusCode = 404;
                        return cb(err);
                    }
                    const err = new Error('ETIMEDOUT');
                    err.code = 'ETIMEDOUT';
                    return cb(err);
                });
            }
        };
        layoutStore.resetRuntimeState();
        layoutStore.saveLocalCachedProfile(staleStream, 'PM10', {llm: {cachePath: cacheR902}}, {origin: 's3-mirror'});
        const envR902 = {
            AIRKOREA_LAYOUT_CACHE_PATH: cacheR902,
            AIRKOREA_LAYOUT_S3_BUCKET: 'mock-r9-bucket',
            AIRKOREA_LAYOUT_S3_PREFIX: 'airkorea-layouts/v1',
            AIRKOREA_LAYOUT_S3_CACHE_TTL_MS: '60000'
        };
        const h902NoAny = harness({env: envR902, https: zeroLlm, s3Client: s3TimeoutAfter404, pixels: p608});
        const m902NoAny = await invoke(h902NoAny.parser, 'getPixelMap', imagePath('pm10', '2026/12/08', '23'), 'image/gif', h902NoAny.dust.coordinate);
        assert.equal(m902NoAny.layout, '608x772', 'deleted PM10 mirror must not be returned when ANY lookup times out');
        const cacheAfter902 = JSON.parse(fs.readFileSync(cacheR902, 'utf8'));
        assert.equal((cacheAfter902.mirrors || {})['608x772:PM10'], undefined, '404 PM10 mirror must be evicted from disk immediately');

        // With ANY mirror also present on disk, 404(PM10) + ETIMEDOUT(ANY) must fall back to ANY mirror (never deleted PM10 mirror)
        layoutStore.saveLocalCachedProfile(staleStream, 'PM10', {llm: {cachePath: cacheR902}}, {origin: 's3-mirror'});
        layoutStore.saveLocalCachedProfile(fallbackAny, 'ANY', {llm: {cachePath: cacheR902}}, {origin: 's3-mirror'});
        const h902WithAny = harness({env: envR902, https: zeroLlm, s3Client: s3TimeoutAfter404, pixels: p608});
        const m902WithAny = await invoke(h902WithAny.parser, 'getPixelMap', imagePath('pm10', '2026/12/08', '23'), 'image/gif', h902WithAny.dust.coordinate);
        assert.equal(m902WithAny.layout, '608x772-any-r902');

        // 3. R9-03 (a) + R9-CLAUDE-REC-1: S3 GET under -PM10.json with body pollutant:'ANY' stores mirror under PM10 key, leaving local ANY untouched; and same-key S3 ANY mirror never overwrites local ANY
        const localAny = clone(baseOverride);
        localAny.profileId = '608x772-local-any';
        const s3Pm10BodyAny = clone(baseOverride);
        s3Pm10BodyAny.profileId = '608x772-s3-pm10-body-any';
        s3Pm10BodyAny.pollutant = 'ANY';
        const s3R903 = makeMockS3Client({
            'airkorea-layouts/v1/608x772-PM10.json': JSON.stringify(s3Pm10BodyAny)
        });
        layoutStore.resetRuntimeState();
        layoutStore.saveLocalCachedProfile(localAny, 'ANY', {llm: {cachePath: cacheR903}}, {origin: 'local'});
        const envR903 = {
            AIRKOREA_LAYOUT_CACHE_PATH: cacheR903,
            AIRKOREA_LAYOUT_S3_BUCKET: 'mock-r9-bucket',
            AIRKOREA_LAYOUT_S3_PREFIX: 'airkorea-layouts/v1',
            AIRKOREA_LAYOUT_S3_CACHE_TTL_MS: '60000'
        };
        const h903 = harness({env: envR903, https: zeroLlm, s3Client: s3R903, pixels: p608});
        const m903 = await invoke(h903.parser, 'getPixelMap', imagePath('pm10', '2026/12/08', '23'), 'image/gif', h903.dust.coordinate);
        assert.equal(m903.layout, '608x772-s3-pm10-body-any');
        const c903AfterGet = JSON.parse(fs.readFileSync(cacheR903, 'utf8'));
        assert.equal(c903AfterGet.profiles['608x772:ANY'].profileId, '608x772-local-any', 'local ANY override must remain intact in profiles');
        assert.equal(c903AfterGet.mirrors['608x772:PM10'].profileId, '608x772-s3-pm10-body-any', 'S3 GET mirror must be keyed by fetched S3 key');
        assert.equal(c903AfterGet.mirrors['608x772:ANY'], undefined);
        delete s3R903.objects['airkorea-layouts/v1/608x772-PM10.json'];
        const h903AfterDel = harness({env: envR903, https: zeroLlm, s3Client: s3R903, pixels: p608});
        const m903AfterDel = await invoke(h903AfterDel.parser, 'getPixelMap', imagePath('pm10', '2026/12/08', '23'), 'image/gif', h903AfterDel.dust.coordinate);
        assert.equal(m903AfterDel.layout, '608x772-local-any', 'S3 delete must evict PM10 mirror and fall back to untouched local ANY override');

        // R9-CLAUDE-REC-1 same-key ANY: S3 GET for 608x772-ANY.json does not clobber local 608x772:ANY, and subsequent S3 delete restores local 608x772:ANY
        const s3SameKeyAny = clone(baseOverride);
        s3SameKeyAny.profileId = '608x772-s3-samekey-any';
        const s3Claude = makeMockS3Client({
            'airkorea-layouts/v1/608x772-ANY.json': JSON.stringify(s3SameKeyAny)
        });
        layoutStore.saveLocalCachedProfile(localAny, 'ANY', {llm: {cachePath: cacheClaudeRec1}}, {origin: 'local'});
        const envClaude = {
            AIRKOREA_LAYOUT_CACHE_PATH: cacheClaudeRec1,
            AIRKOREA_LAYOUT_S3_BUCKET: 'mock-r9-bucket',
            AIRKOREA_LAYOUT_S3_PREFIX: 'airkorea-layouts/v1',
            AIRKOREA_LAYOUT_S3_CACHE_TTL_MS: '60000'
        };
        const hClaude1 = harness({env: envClaude, https: zeroLlm, s3Client: s3Claude, pixels: p608});
        const mClaude1 = await invoke(hClaude1.parser, 'getPixelMap', imagePath('pm10', '2026/12/08', '23'), 'image/gif', hClaude1.dust.coordinate);
        assert.equal(mClaude1.layout, '608x772-s3-samekey-any');
        delete s3Claude.objects['airkorea-layouts/v1/608x772-ANY.json'];
        const hClaude2 = harness({env: envClaude, https: zeroLlm, s3Client: s3Claude, pixels: p608});
        const mClaude2 = await invoke(hClaude2.parser, 'getPixelMap', imagePath('pm10', '2026/12/08', '23'), 'image/gif', hClaude2.dust.coordinate);
        assert.equal(mClaude2.layout, '608x772-local-any', 'deleting same-key S3 ANY override must preserve and resume local ANY override');

        // R9-03 (b): Delayed PUT completion must not overwrite newer local save with older profile
        const oldPutProfile = clone(baseOverride);
        oldPutProfile.profileId = '608x772-old-put';
        oldPutProfile.pollutant = 'PM10';
        const newerLocalProfile = clone(baseOverride);
        newerLocalProfile.profileId = '608x772-newer-local';
        newerLocalProfile.pollutant = 'PM10';
        let releasePutCb = null;
        const s3SlowPut = {
            putObject(_params, cb) {
                releasePutCb = () => cb(null, {ETag: '"slow-etag"'});
            }
        };
        const cfgPutRace = {
            llm: {cachePath: cachePutRace},
            s3: {bucket: 'mock-r9-bucket', prefix: 'airkorea-layouts/v1', cacheTtlMs: 60000}
        };
        layoutStore.resetRuntimeState();
        const saveOldPromise = new Promise((res, rej) => {
            layoutStore.saveProfileAsync(oldPutProfile, 'PM10', cfgPutRace, {s3Client: s3SlowPut}, (e, r) => e ? rej(e) : res(r));
        });
        assert.ok(releasePutCb, 'S3 putObject should have started');
        layoutStore.saveLocalCachedProfile(newerLocalProfile, 'PM10', cfgPutRace, {origin: 'local'});
        releasePutCb();
        await saveOldPromise;
        const cPutAfter = JSON.parse(fs.readFileSync(cachePutRace, 'utf8'));
        assert.equal(cPutAfter.profiles['608x772:PM10'].profileId, '608x772-newer-local', 'delayed PUT must preserve newer local profile');
        const resolvedAfterRace = await new Promise((res, rej) => {
            layoutStore.getProfileAsync(608, 772, 'PM10', cfgPutRace, {s3Client: makeMockS3Client({})}, (e, v) => e ? rej(e) : res(v));
        });
        assert.equal(resolvedAfterRace.profileId, '608x772-newer-local');

        // 4. R9-04: KST wall-clock PM2.5 cutoff alignment + refineAndVerify omits expectedStartMs fallback + CLI flags
        const map830Area = {left: 77, right: 663, top: 80, bottom: 798};
        const coast830 = makeCoastMask(820, 830, map830Area);
        const base830 = pixels830({shape: [4, 820, 830, 4]});
        const p830Refine = {
            shape: base830.shape,
            get(f, x, y, c) {
                if (x < map830Area.left || x >= map830Area.right || y < map830Area.top || y >= map830Area.bottom) {
                    if (x >= map830Area.left - 1 && x <= map830Area.right && y >= map830Area.top - 1 && y <= map830Area.bottom) {
                        return c === 3 ? 255 : 48;
                    }
                    if (c < 3 && y >= 14 && y <= 23 && x >= 60 && x <= 79) return 25;
                    if (c < 3 && y >= 14 && y <= 23 && x >= 130 && x < 202 && (((f >> Math.floor((x - 130) / 6)) & 1) === 1)) {
                        return 25;
                    }
                    if (x >= 675 && x <= 698 && y >= 79 && y <= 798) {
                        return base830.get(f, x, y, c);
                    }
                    return 255;
                }
                if (c < 3 && coast830.has(y * 820 + x)) return 42;
                return base830.get(f, x, y, c);
            }
        };
        const pre2018Ticks = [0, 3, 6, 9, 12, 15, 19, 22, 26, 29, 32, 36, 39, 43, 46, 50, 55, 60, 65, 70, 75, 80, 85, 90, 95, 100, 110, 120, 130, 140, 150, 160, 170, 180, 190, 200];
        const makeProposal830 = (firstKst, lastKst) => ({
            canvas_width: 820,
            canvas_height: 830,
            pollutant: 'PM2.5',
            first_frame_timestamp_kst: firstKst,
            last_frame_timestamp_kst: lastKst,
            legend_orientation: 'vertical',
            legend_direction: 'high_to_low',
            legend_style: 'discrete',
            legend_tick_numbers: pre2018Ticks,
            legend_bar_bbox_px: [675, 79, 698, 798],
            legend_box_bbox_px: null,
            map_bbox_px: [77, 80, 663, 798],
            has_overlays: true
        });
        // 2018/03/26/17 -> starts 2018-03-26 18:00 KST (UTC-wall Date.UTC(2018, 2, 26, 18, 0, 0)) -> MUST PASS
        const startMar26_18 = layout.frameStart('https://www.airkorea.or.kr/dustImage/2018/03/26/17/09km/AQF.20180326.NIER_09_01.PM2P5.2days.ani.gif', 'PM25');
        assert.equal(startMar26_18, Date.UTC(2018, 2, 26, 18, 0, 0));
        const calMar26 = refiner.refineAndVerify(p830Refine, makeProposal830('2018. 03. 26. 18:00 KST', '2018. 03. 26. 21:00 KST'), {
            streamType: 'PM25',
            skipCoastline: true,
            expectedStartMs: startMar26_18
        });
        assert.ok(calMar26 && calMar26.profile);
        assert.equal(
            refiner.validateDynamicProfile(p830Refine, Object.assign({}, clone(calMar26.profile), {
                legend: Object.assign({}, clone(calMar26.profile.legend), {validation: {verifyCoastline: false}})
            }), {streamType: 'PM25', skipCoastline: true, expectedStartMs: startMar26_18}),
            true
        );
        // Same cycle with expectedStartMs omitted must still pass via proposal first_frame_timestamp_kst
        const calMar26NoStart = refiner.refineAndVerify(p830Refine, makeProposal830('2018. 03. 26. 18:00 KST', '2018. 03. 26. 21:00 KST'), {
            streamType: 'PM25',
            skipCoastline: true
        });
        assert.ok(calMar26NoStart && calMar26NoStart.profile);

        // 2018/03/26/23 -> starts 2018-03-27 00:00 KST -> MUST REJECT with and without expectedStartMs
        const startMar27_00 = layout.frameStart('https://www.airkorea.or.kr/dustImage/2018/03/26/23/09km/AQF.20180326.NIER_09_01.PM2P5.2days.ani.gif', 'PM25');
        assert.equal(startMar27_00, Date.UTC(2018, 2, 27, 0, 0, 0));
        assert.throws(
            () => refiner.refineAndVerify(p830Refine, makeProposal830('2018. 03. 27. 00:00 KST', '2018. 03. 27. 03:00 KST'), {
                streamType: 'PM25',
                skipCoastline: true,
                expectedStartMs: startMar27_00
            }),
            err => err && err.reason === 'llm-invalid-ticks'
        );
        assert.throws(
            () => refiner.refineAndVerify(p830Refine, makeProposal830('2018. 03. 27. 00:00 KST', '2018. 03. 27. 03:00 KST'), {
                streamType: 'PM25',
                skipCoastline: true
            }),
            err => err && err.reason === 'llm-invalid-ticks'
        );

        // CLI airkorea-layout-sync.js --expected-start / --source-url forwarding
        const parsedSyncArgs = syncMod.parseCliArgs([
            '--calibrate-gif', 'sample.gif',
            '--stream', 'PM25',
            '--expected-start', '2018-03-27 00:00 KST',
            '--out', cacheOutFile
        ]);
        assert.equal(parsedSyncArgs.expectedStart, '2018-03-27 00:00 KST');
        assert.equal(parsedSyncArgs.allowMissingTimestamps, false);
        assert.equal(syncMod.resolveExpectedStartMs(parsedSyncArgs, 'PM25'), Date.UTC(2018, 2, 27, 0, 0, 0));
        await assert.rejects(
            () => syncMod.calibrateSingleGif(parsedSyncArgs, {
                getPixels: (_p, _t, cb) => cb(null, p830Refine),
                calibrator: {
                    calibrateAsync(_px, opts, cb) {
                        assert.equal(opts.expectedStartMs, Date.UTC(2018, 2, 27, 0, 0, 0));
                        assert.equal(opts.requireTimestamps, true);
                        try {
                            const r = refiner.refineAndVerify(p830Refine, makeProposal830('2018. 03. 27. 00:00 KST', '2018. 03. 27. 03:00 KST'), opts);
                            cb(null, {ok: true, profile: r.profile, provider: 'mock', model: 'mock'});
                        } catch (e) {
                            cb(null, {ok: false, reason: e.reason || 'llm-verification-failed'});
                        }
                    }
                }
            }),
            /llm-invalid-ticks/
        );
        assert.equal(fs.existsSync(cacheOutFile), false);

        // 5. R9-05: Small (<150px) unlocked canvas with S3 configured returns INVALID_IMAGE ('invalid-shape') via callback with 0 S3/LLM calls and no sync throw
        for (const [sw, sh] of [[149, 772], [608, 149]]) {
            const pSmall = pixels({shape: [2, sw, sh, 4]});
            const s3Small = makeMockS3Client({});
            layoutStore.resetRuntimeState();
            const hSmall = harness({
                env: {
                    AIRKOREA_LAYOUT_CACHE_PATH: cacheNull,
                    AIRKOREA_LAYOUT_S3_BUCKET: 'mock-r9-bucket',
                    AIRKOREA_LAYOUT_S3_PREFIX: 'airkorea-layouts/v1',
                    AIRKOREA_LLM_AUTO_CALIBRATE: 'true',
                    GEMINI_API_KEY: 'AQ.SecretR905'
                },
                https: zeroLlm,
                s3Client: s3Small,
                pixels: pSmall
            });
            let cbCount = 0;
            const smallErr = await new Promise((resolve) => {
                hSmall.parser.getPixelMap(imagePath('pm10', '2026/12/08', '23'), 'image/gif', hSmall.dust.coordinate, (err) => {
                    cbCount += 1;
                    resolve(err);
                });
            });
            assert.equal(cbCount, 1);
            assert.ok(smallErr && smallErr.message === 'INVALID_IMAGE' && smallErr.reason === 'invalid-shape');
            assert.equal(s3Small.ops.length, 0);
            assert.equal(zeroLlm.calls.length, 0);
            const directStoreErr = await new Promise((resolve) => {
                layoutStore.getProfileAsync(sw, sh, 'PM10', {s3: {bucket: 'mock-r9-bucket'}}, {s3Client: s3Small}, e => resolve(e));
            });
            assert.ok(directStoreErr && directStoreErr.message === 'INVALID_IMAGE' && directStoreErr.reason === 'invalid-shape');
        }

        // 6. R9-REC-01: haloNeighborDarkMax must be an integer (matching Draft 2020-12 schema)
        const nonIntHalo = clone(baseOverride);
        nonIntHalo.overlayFilter.haloNeighborDarkMax = 219.5;
        assert.throws(() => refiner.validateProfileStructure(nonIntHalo), err => err && err.reason === 'invalid-dynamic-legend');
        const intHalo = clone(baseOverride);
        intHalo.overlayFilter.haloNeighborDarkMax = 220;
        assert.equal(refiner.validateProfileStructure(intHalo), true);
    } finally {
        removeFileIfExists(cacheNull);
        removeFileIfExists(cacheR902);
        removeFileIfExists(cacheR903);
        removeFileIfExists(cachePutRace);
        removeFileIfExists(cacheClaudeRec1);
        removeFileIfExists(cacheOutFile);
    }
});

test('R10-02/R10-03/R10-04 & Codex-Rec: S3 GET-vs-404 epoch, per-key PUT FIFO serialization, 1-frame timestamps, and <150px priority', async () => {
    const cacheR1002 = makeTempCachePath('r10-02');
    const cacheR1002Rev = makeTempCachePath('r10-02-rev');
    const cacheR1003 = makeTempCachePath('r10-03');
    const cacheR1003Err = makeTempCachePath('r10-03-err');
    const cacheR1004 = makeTempCachePath('r10-04');
    const cacheRec = makeTempCachePath('r10-rec');
    const {pixels830} = require('./airkorea-image-harness');
    const syncMod = require('../../scripts/airkorea-layout-sync');
    const clone = obj => JSON.parse(JSON.stringify(obj));

    try {
        const baseOverride = clone(layout.SEED_PROFILES['608x772']);
        baseOverride.source = 'llm-calibrated';
        baseOverride.projection.kind = 'rect';
        baseOverride.projection.lcc = null;
        baseOverride.projection.coordi = coastlineData.invertNierLccApproxCoordi({sx: 1, sy: 1, dxNorm: 0, dyNorm: 0});

        // 1. R10-02 (a): Delayed in-flight GET must NOT revive a mirror deleted by a concurrent 404 on the same S3 key
        const staleAny = clone(baseOverride);
        staleAny.profileId = '608x772-r1002-stale-any';
        fs.writeFileSync(cacheR1002, JSON.stringify({
            schemaVersion: 1,
            profiles: {},
            mirrors: {'608x772:ANY': staleAny},
            meta: {},
            mirrorMeta: {'608x772:ANY': {writeSeq: 1, writeToken: 'seed-1', updatedAt: new Date().toISOString()}}
        }), 'utf8');
        let releaseDelayedAnyGet = null;
        let anyGetCount = 0;
        const s3R1002 = {
            getObject(params, cb) {
                if (params.Key.endsWith('-PM10.json') || params.Key.endsWith('-PM25.json')) {
                    const err404 = new Error('NoSuchKey');
                    err404.code = 'NoSuchKey';
                    err404.statusCode = 404;
                    return process.nextTick(() => cb(err404));
                }
                anyGetCount += 1;
                if (anyGetCount === 1) {
                    releaseDelayedAnyGet = () => cb(null, {Body: Buffer.from(JSON.stringify(staleAny), 'utf8')});
                    return;
                }
                const errAny404 = new Error('NoSuchKey');
                errAny404.code = 'NoSuchKey';
                errAny404.statusCode = 404;
                process.nextTick(() => cb(errAny404));
            }
        };
        const cfgR1002 = {
            llm: {cachePath: cacheR1002},
            s3: {bucket: 'mock-r1002', prefix: 'airkorea-layouts/v1', cacheTtlMs: 60000}
        };
        layoutStore.resetRuntimeState();
        const pm10DelayedPromise = new Promise((resolve, reject) => {
            layoutStore.getProfileAsync(608, 772, 'PM10', cfgR1002, {s3Client: s3R1002}, (e, v) => e ? reject(e) : resolve(v));
        });
        while (!releaseDelayedAnyGet) {
            await new Promise(r => setImmediate(r));
        }
        const pm25EvictRes = await new Promise((resolve, reject) => {
            layoutStore.getProfileAsync(608, 772, 'PM25', cfgR1002, {s3Client: s3R1002}, (e, v) => e ? reject(e) : resolve(v));
        });
        assert.equal(pm25EvictRes, null);
        const diskAfter404 = JSON.parse(fs.readFileSync(cacheR1002, 'utf8'));
        assert.equal(diskAfter404.mirrors['608x772:ANY'], undefined);

        releaseDelayedAnyGet();
        const pm10DelayedRes = await pm10DelayedPromise;
        assert.equal(pm10DelayedRes, null, 'stale delayed GET must not return 404-evicted profile');
        const diskAfterDelayedGet = JSON.parse(fs.readFileSync(cacheR1002, 'utf8'));
        assert.equal(diskAfterDelayedGet.mirrors['608x772:ANY'], undefined, 'stale delayed GET must not revive evicted mirror on disk');
        const subsequentPm10 = await new Promise((resolve, reject) => {
            layoutStore.getProfileAsync(608, 772, 'PM10', cfgR1002, {s3Client: s3R1002}, (e, v) => e ? reject(e) : resolve(v));
        });
        assert.equal(subsequentPm10, null, 'subsequent lookup must not receive stale profile from memCache');

        // 1b. R10-02 (b): In-flight GET returning stale 404 after newer PUT on the same key must NOT evict the new mirror
        const newerPut = clone(baseOverride);
        newerPut.profileId = '608x772-r1002-newer-put';
        let releasePrePutGet = null;
        const s3R1002Rev = {
            objects: {},
            getObject(params, cb) {
                if (params.Key.endsWith('-PM10.json') && !releasePrePutGet) {
                    releasePrePutGet = () => {
                        const err404 = new Error('NoSuchKey');
                        err404.code = 'NoSuchKey';
                        err404.statusCode = 404;
                        cb(err404);
                    };
                    return;
                }
                if (Object.prototype.hasOwnProperty.call(this.objects, params.Key)) {
                    const body = this.objects[params.Key];
                    return process.nextTick(() => cb(null, {Body: Buffer.from(body, 'utf8')}));
                }
                const errMiss = new Error('NoSuchKey');
                errMiss.code = 'NoSuchKey';
                errMiss.statusCode = 404;
                process.nextTick(() => cb(errMiss));
            },
            putObject(params, cb) {
                this.objects[params.Key] = params.Body;
                process.nextTick(() => cb(null, {ETag: '"ok"'}));
            }
        };
        const cfgR1002Rev = {
            llm: {cachePath: cacheR1002Rev},
            s3: {bucket: 'mock-r1002-rev', prefix: 'airkorea-layouts/v1', cacheTtlMs: 60000}
        };
        layoutStore.resetRuntimeState();
        const earlyGetPromise = new Promise((resolve, reject) => {
            layoutStore.getProfileAsync(608, 772, 'PM10', cfgR1002Rev, {s3Client: s3R1002Rev}, (e, v) => e ? reject(e) : resolve(v));
        });
        while (!releasePrePutGet) {
            await new Promise(r => setImmediate(r));
        }
        await new Promise((resolve, reject) => {
            layoutStore.saveProfileAsync(newerPut, 'PM10', cfgR1002Rev, {s3Client: s3R1002Rev}, (e, r) => e ? reject(e) : resolve(r));
        });
        releasePrePutGet();
        await earlyGetPromise;
        const diskRev = JSON.parse(fs.readFileSync(cacheR1002Rev, 'utf8'));
        assert.equal(diskRev.mirrors['608x772:PM10'].profileId, '608x772-r1002-newer-put');
        const resolvedRev = await new Promise((resolve, reject) => {
            layoutStore.getProfileAsync(608, 772, 'PM10', cfgR1002Rev, {s3Client: s3R1002Rev}, (e, v) => e ? reject(e) : resolve(v));
        });
        assert.equal(resolvedRev.profileId, '608x772-r1002-newer-put');

        // 2. R10-03: Concurrent saveProfileAsync PUTs to the same S3 key serialize in submission order (old finishes before new starts)
        const oldProf = clone(baseOverride);
        oldProf.profileId = '608x772-r1003-old';
        const newProf = clone(baseOverride);
        newProf.profileId = '608x772-r1003-new';
        const putEvents = [];
        const s3R1003 = {
            objects: {},
            getObject(params, cb) {
                if (Object.prototype.hasOwnProperty.call(this.objects, params.Key)) {
                    const body = this.objects[params.Key];
                    return process.nextTick(() => cb(null, {Body: Buffer.from(body, 'utf8')}));
                }
                const errMiss = new Error('NoSuchKey');
                errMiss.code = 'NoSuchKey';
                errMiss.statusCode = 404;
                process.nextTick(() => cb(errMiss));
            },
            putObject(params, cb) {
                const parsed = JSON.parse(params.Body);
                const tag = parsed.profileId.endsWith('-old') ? 'old' : 'new';
                putEvents.push(tag + '-start');
                setTimeout(() => {
                    this.objects[params.Key] = params.Body;
                    putEvents.push(tag + '-end');
                    cb(null, {ETag: '"etag-' + tag + '"'});
                }, tag === 'old' ? 35 : 5);
            }
        };
        const cfgR1003 = {
            llm: {cachePath: cacheR1003},
            s3: {bucket: 'mock-r1003', prefix: 'airkorea-layouts/v1', cacheTtlMs: 60000}
        };
        layoutStore.resetRuntimeState();
        const [saveOldRes, saveNewRes] = await Promise.all([
            new Promise((resolve, reject) => {
                layoutStore.saveProfileAsync(oldProf, 'PM10', cfgR1003, {s3Client: s3R1003}, (e, r) => e ? reject(e) : resolve(r));
            }),
            new Promise((resolve, reject) => {
                layoutStore.saveProfileAsync(newProf, 'PM10', cfgR1003, {s3Client: s3R1003}, (e, r) => e ? reject(e) : resolve(r));
            })
        ]);
        assert.equal(saveOldRes.s3Uploaded, true);
        assert.equal(saveNewRes.s3Uploaded, true);
        assert.deepEqual(putEvents, ['old-start', 'old-end', 'new-start', 'new-end'],
            'same-key PUTs must dispatch strictly in FIFO submission order');
        assert.equal(
            JSON.parse(s3R1003.objects['airkorea-layouts/v1/608x772-PM10.json']).profileId,
            '608x772-r1003-new',
            'S3 must retain newest PUT'
        );
        const diskR1003 = JSON.parse(fs.readFileSync(cacheR1003, 'utf8'));
        assert.equal(diskR1003.mirrors['608x772:PM10'].profileId, '608x772-r1003-new');
        assert.equal(diskR1003.profiles['608x772:PM10'], undefined);
        layoutStore.resetRuntimeState();
        const reloadedR1003 = await new Promise((resolve, reject) => {
            layoutStore.getProfileAsync(608, 772, 'PM10', cfgR1003, {s3Client: s3R1003}, (e, v) => e ? reject(e) : resolve(v));
        });
        assert.equal(reloadedR1003.profileId, '608x772-r1003-new');

        // 2b. R10-03 callback throw safety: sync throw in first queued PUT callback must not wedge second PUT
        layoutStore.resetRuntimeState();
        let capturedPutCbThrow = null;
        const s3PutCbThrow = {
            objects: {},
            putObject(params, cb) {
                const parsed = JSON.parse(params.Body);
                setTimeout(() => {
                    this.objects[params.Key] = params.Body;
                    try {
                        cb(null, {ETag: '"etag-' + parsed.profileId + '"'});
                    } catch (err) {
                        capturedPutCbThrow = err;
                    }
                }, parsed.profileId.endsWith('-old') ? 20 : 5);
            }
        };
        const cfgR1003Err = {
            llm: {cachePath: cacheR1003Err},
            s3: {bucket: 'mock-r1003-err', prefix: 'airkorea-layouts/v1', cacheTtlMs: 60000}
        };
        const secondPutDone = new Promise((resolve, reject) => {
            layoutStore.saveProfileAsync(oldProf, 'PM10', cfgR1003Err, {s3Client: s3PutCbThrow}, () => {
                throw new Error('put1-cb-boom');
            });
            layoutStore.saveProfileAsync(newProf, 'PM10', cfgR1003Err, {s3Client: s3PutCbThrow}, (e, r) => e ? reject(e) : resolve(r));
        });
        const secondPutRes = await secondPutDone;
        assert.equal(secondPutRes.s3Uploaded, true);
        assert.ok(capturedPutCbThrow && capturedPutCbThrow.message === 'put1-cb-boom');
        assert.equal(JSON.parse(s3PutCbThrow.objects['airkorea-layouts/v1/608x772-PM10.json']).profileId, '608x772-r1003-new');

        // 3. R10-04: Single-frame GIFs require first_frame_timestamp_kst when requireTimestamps !== false (including CLI default)
        const map830Area = {left: 77, right: 663, top: 80, bottom: 798};
        const coast830 = makeCoastMask(820, 830, map830Area);
        const base830One = pixels830({shape: [1, 820, 830, 4]});
        const p830OneFrame = {
            shape: [1, 820, 830, 4],
            get(f, x, y, c) {
                if (x < map830Area.left || x >= map830Area.right || y < map830Area.top || y >= map830Area.bottom) {
                    if (x >= map830Area.left - 1 && x <= map830Area.right && y >= map830Area.top - 1 && y <= map830Area.bottom) {
                        return c === 3 ? 255 : 48;
                    }
                    if (x >= 675 && x <= 698 && y >= 79 && y <= 798) {
                        return base830One.get(f, x, y, c);
                    }
                    return 255;
                }
                if (c < 3 && coast830.has(y * 820 + x)) return 42;
                return base830One.get(f, x, y, c);
            }
        };
        const pre2018Ticks = [0, 3, 6, 9, 12, 15, 19, 22, 26, 29, 32, 36, 39, 43, 46, 50, 55, 60, 65, 70, 75, 80, 85, 90, 95, 100, 110, 120, 130, 140, 150, 160, 170, 180, 190, 200];
        const makeProp830One = (firstKst, lastKst) => ({
            canvas_width: 820,
            canvas_height: 830,
            pollutant: 'PM2.5',
            first_frame_timestamp_kst: firstKst,
            last_frame_timestamp_kst: lastKst,
            legend_orientation: 'vertical',
            legend_direction: 'high_to_low',
            legend_style: 'discrete',
            legend_tick_numbers: pre2018Ticks,
            legend_bar_bbox_px: [675, 79, 698, 798],
            legend_box_bbox_px: null,
            map_bbox_px: [77, 80, 663, 798],
            has_overlays: true
        });
        assert.throws(
            () => refiner.refineAndVerify(p830OneFrame, makeProp830One(null, null), {streamType: 'PM25'}),
            err => err && err.reason === 'llm-missing-timestamps'
        );
        assert.throws(
            () => refiner.refineAndVerify(p830OneFrame, makeProp830One('2018. 03. 27. 00:00 KST', null), {streamType: 'PM25'}),
            err => err && err.reason === 'llm-invalid-ticks'
        );
        assert.throws(
            () => refiner.refineAndVerify(p830OneFrame, makeProp830One('2017. 11. 20. 00:00 KST', '2017. 11. 20. 01:00 KST'), {streamType: 'PM25'}),
            err => err && err.reason === 'timestamp-span-mismatch'
        );
        const okSinglePre = refiner.refineAndVerify(p830OneFrame, makeProp830One('2017. 11. 20. 00:00 KST', null), {streamType: 'PM25'});
        assert.ok(okSinglePre && okSinglePre.profile);
        const okSingleOptOut = refiner.refineAndVerify(p830OneFrame, makeProp830One(null, null), {streamType: 'PM25', requireTimestamps: false});
        assert.ok(okSingleOptOut && okSingleOptOut.profile);

        // Real Calibrator + real coastline calibration through CLI syncMod.calibrateSingleGif with default flags
        const hCli = harness({
            env: {
                AIRKOREA_LAYOUT_CACHE_PATH: cacheR1004,
                AIRKOREA_LLM_AUTO_CALIBRATE: 'true',
                AIRKOREA_LLM_PROVIDERS: 'gemini',
                GEMINI_API_KEY: 'AQ.SecretCliR1004'
            },
            https: makeMockHttps(() => wrapProviderResponse('gemini', makeProp830One(null, null)))
        });
        hCli.Calibrator.resetRuntimeState();
        const cliArgs = syncMod.parseCliArgs(['--calibrate-gif', 'single-830.gif', '--stream', 'PM25']);
        await assert.rejects(
            () => syncMod.calibrateSingleGif(cliArgs, {
                getPixels: (_p, _t, cb) => cb(null, p830OneFrame),
                calibrator: hCli.Calibrator
            }),
            /llm-missing-timestamps/
        );

        // 4. Codex Recommended: <150px minimum canvas check runs BEFORE assertConfigCompatibleWithCanvas on unlocked MAP_RIGHT overrides
        const s3Rec = makeMockS3Client({});
        const zeroLlmRec = makeMockHttps(() => { throw new Error('LLM should not be called on <150px canvas'); });
        layoutStore.resetRuntimeState();
        const hRec = harness({
            env: {
                AIRKOREA_LAYOUT_CACHE_PATH: cacheRec,
                AIRKOREA_KOREA_IMAGE_MAP_RIGHT: '596',
                AIRKOREA_LAYOUT_S3_BUCKET: 'mock-r10-rec',
                AIRKOREA_LLM_AUTO_CALIBRATE: 'true',
                GEMINI_API_KEY: 'AQ.SecretRec10'
            },
            https: zeroLlmRec,
            s3Client: s3Rec,
            pixels: pixels({shape: [2, 149, 772, 4]})
        });
        const errRec = await invoke(hRec.parser, 'getPixelMap', imagePath('pm10', '2026/12/08', '23'), 'image/gif', hRec.dust.coordinate)
            .then(() => null, e => e);
        assert.ok(errRec && errRec.message === 'INVALID_IMAGE' && errRec.reason === 'invalid-shape',
            'expected invalid-shape before geometry-override-size-mismatch, got ' + (errRec && errRec.reason));
        assert.equal(s3Rec.ops.length, 0);
        assert.equal(zeroLlmRec.calls.length, 0);
    } finally {
        removeFileIfExists(cacheR1002);
        removeFileIfExists(cacheR1002Rev);
        removeFileIfExists(cacheR1003);
        removeFileIfExists(cacheR1003Err);
        removeFileIfExists(cacheR1004);
        removeFileIfExists(cacheRec);
    }
});

test('R11-01..R11-04: memCache S3-key/epoch guards, late 404 vs newer hit, strict optional timestamps, and frozen coastline state', async () => {
    const cache1a = makeTempCachePath('r11-01a');
    const cache1b = makeTempCachePath('r11-01b');
    const cache1c = makeTempCachePath('r11-01c');
    const cache1d = makeTempCachePath('r11-01d');
    const cache2a = makeTempCachePath('r11-02a');
    const cache2aDisk = makeTempCachePath('r11-02a-disk');
    const cache2b = makeTempCachePath('r11-02b');
    const cache2c = makeTempCachePath('r11-02c');
    const cache3 = makeTempCachePath('r11-03');
    const {pixels830} = require('./airkorea-image-harness');
    const syncMod = require('../../scripts/airkorea-layout-sync');
    const clone = obj => JSON.parse(JSON.stringify(obj));

    try {
        const baseOverride = clone(layout.SEED_PROFILES['608x772']);
        baseOverride.source = 'llm-calibrated';
        baseOverride.projection.kind = 'rect';
        baseOverride.projection.lcc = null;
        baseOverride.projection.coordi = coastlineData.invertNierLccApproxCoordi({sx: 1, sy: 1, dxNorm: 0, dyNorm: 0});

        const getAsync = (w, h, st, cfg, client) => new Promise((resolve, reject) => {
            layoutStore.getProfileAsync(w, h, st, cfg, {s3Client: client}, (e, p) => e ? reject(e) : resolve(p));
        });
        const saveAsync = (prof, st, cfg, client) => new Promise((resolve, reject) => {
            layoutStore.saveProfileAsync(prof, st, cfg, {s3Client: client}, (e, r) => e ? reject(e) : resolve(r));
        });

        // 1a. R11-01(a): Held GET(PM10)->404, PUT(PM10, newP10) completes, then GET(ANY)->200(oldAny) must NOT overwrite memCache[PM10]
        {
            layoutStore.resetRuntimeState();
            const oldAny = clone(baseOverride);
            oldAny.pollutant = 'ANY';
            oldAny.profileId = '608x772-r1101a-old-any';
            const newP10 = clone(baseOverride);
            newP10.pollutant = 'PM10';
            newP10.profileId = '608x772-r1101a-new-p10';
            const objects = {'airkorea-layouts/v1/608x772-ANY.json': JSON.stringify(oldAny)};
            const ops = [];
            let releaseHeldPm10Get = null;
            const s3 = {
                getObject(params, cb) {
                    ops.push({op: 'getObject', Key: params.Key});
                    if (params.Key.endsWith('-PM10.json') && !Object.prototype.hasOwnProperty.call(objects, params.Key)) {
                        releaseHeldPm10Get = () => {
                            const err404 = new Error('NoSuchKey');
                            err404.code = 'NoSuchKey';
                            err404.statusCode = 404;
                            cb(err404);
                        };
                        return;
                    }
                    process.nextTick(() => cb(null, {Body: Buffer.from(objects[params.Key], 'utf8')}));
                },
                putObject(params, cb) {
                    ops.push({op: 'putObject', Key: params.Key});
                    process.nextTick(() => {
                        objects[params.Key] = params.Body;
                        cb(null, {ETag: '"etag-1a"'});
                    });
                }
            };
            const cfg = {llm: {cachePath: cache1a}, s3: {bucket: 'mock-r1101a', prefix: 'airkorea-layouts/v1'}};
            const firstGetP = getAsync(608, 772, 'PM10', cfg, s3);
            assert.ok(releaseHeldPm10Get, 'expected held GET(PM10)');
            const putRes = await saveAsync(newP10, 'PM10', cfg, s3);
            assert.equal(putRes.s3Uploaded, true);
            releaseHeldPm10Get();
            await firstGetP;

            const diskRaw = JSON.parse(fs.readFileSync(cache1a, 'utf8'));
            assert.equal(diskRaw.mirrors['608x772:PM10'].profileId, '608x772-r1101a-new-p10');
            const callsBeforeFollowup = ops.filter(o => o.op === 'getObject').length;
            const nextPm10 = await getAsync(608, 772, 'PM10', cfg, s3);
            assert.equal(nextPm10 && nextPm10.profileId, '608x772-r1101a-new-p10');
            assert.equal(ops.filter(o => o.op === 'getObject').length, callsBeforeFollowup, 'memCache should serve newP10 with 0 extra S3 GETs');
        }

        // 1b. R11-01(b): Held GET(PM10)->404, PUT(PM10, newP10) completes, then GET(ANY)->404 must NOT delete PM10-sourced memCache
        {
            layoutStore.resetRuntimeState();
            const newP10 = clone(baseOverride);
            newP10.pollutant = 'PM10';
            newP10.profileId = '608x772-r1101b-new-p10';
            const objects = {};
            const ops = [];
            let releaseHeldPm10Get = null;
            const s3 = {
                getObject(params, cb) {
                    ops.push({op: 'getObject', Key: params.Key});
                    if (params.Key.endsWith('-PM10.json') && !Object.prototype.hasOwnProperty.call(objects, params.Key)) {
                        releaseHeldPm10Get = () => {
                            const err404 = new Error('NoSuchKey');
                            err404.code = 'NoSuchKey';
                            err404.statusCode = 404;
                            cb(err404);
                        };
                        return;
                    }
                    process.nextTick(() => {
                        if (!Object.prototype.hasOwnProperty.call(objects, params.Key)) {
                            const err404 = new Error('NoSuchKey');
                            err404.code = 'NoSuchKey';
                            err404.statusCode = 404;
                            return cb(err404);
                        }
                        cb(null, {Body: Buffer.from(objects[params.Key], 'utf8')});
                    });
                },
                putObject(params, cb) {
                    ops.push({op: 'putObject', Key: params.Key});
                    process.nextTick(() => {
                        objects[params.Key] = params.Body;
                        cb(null, {ETag: '"etag-1b"'});
                    });
                }
            };
            const cfg = {llm: {cachePath: cache1b}, s3: {bucket: 'mock-r1101b', prefix: 'airkorea-layouts/v1'}};
            const firstGetP = getAsync(608, 772, 'PM10', cfg, s3);
            assert.ok(releaseHeldPm10Get);
            await saveAsync(newP10, 'PM10', cfg, s3);
            releaseHeldPm10Get();
            await firstGetP;

            const callsBeforeFollowup = ops.filter(o => o.op === 'getObject').length;
            const nextPm10 = await getAsync(608, 772, 'PM10', cfg, s3);
            assert.equal(nextPm10 && nextPm10.profileId, '608x772-r1101b-new-p10');
            assert.equal(ops.filter(o => o.op === 'getObject').length, callsBeforeFollowup, 'ANY 404 must not delete PM10-sourced memCache');
        }

        // 1c. R11-01(c): GET(PM10)->404 finishes BEFORE PUT(PM10), while follow-up GET(ANY)->200(oldAny) is still in flight during PUT(PM10)
        {
            layoutStore.resetRuntimeState();
            const oldAny = clone(baseOverride);
            oldAny.pollutant = 'ANY';
            oldAny.profileId = '608x772-r1101c-old-any';
            const newP10 = clone(baseOverride);
            newP10.pollutant = 'PM10';
            newP10.profileId = '608x772-r1101c-new-p10';
            const objects = {'airkorea-layouts/v1/608x772-ANY.json': JSON.stringify(oldAny)};
            const ops = [];
            let releaseHeldAnyGet = null;
            const s3 = {
                getObject(params, cb) {
                    ops.push({op: 'getObject', Key: params.Key});
                    if (params.Key.endsWith('-ANY.json') && !releaseHeldAnyGet) {
                        releaseHeldAnyGet = () => cb(null, {Body: Buffer.from(objects[params.Key], 'utf8')});
                        return;
                    }
                    process.nextTick(() => {
                        if (!Object.prototype.hasOwnProperty.call(objects, params.Key)) {
                            const err404 = new Error('NoSuchKey');
                            err404.code = 'NoSuchKey';
                            err404.statusCode = 404;
                            return cb(err404);
                        }
                        cb(null, {Body: Buffer.from(objects[params.Key], 'utf8')});
                    });
                },
                putObject(params, cb) {
                    ops.push({op: 'putObject', Key: params.Key});
                    process.nextTick(() => {
                        objects[params.Key] = params.Body;
                        cb(null, {ETag: '"etag-1c"'});
                    });
                }
            };
            const cfg = {llm: {cachePath: cache1c}, s3: {bucket: 'mock-r1101c', prefix: 'airkorea-layouts/v1'}};
            const firstGetP = getAsync(608, 772, 'PM10', cfg, s3);
            while (!releaseHeldAnyGet) {
                await new Promise(r => setImmediate(r));
            }
            await saveAsync(newP10, 'PM10', cfg, s3);
            releaseHeldAnyGet();
            await firstGetP;

            const callsBeforeFollowup = ops.filter(o => o.op === 'getObject').length;
            const nextPm10 = await getAsync(608, 772, 'PM10', cfg, s3);
            assert.equal(nextPm10 && nextPm10.profileId, '608x772-r1101c-new-p10');
            assert.equal(ops.filter(o => o.op === 'getObject').length, callsBeforeFollowup);
        }

        // 1d. R11-01(d) negative control: PM10 memCache populated by ANY DOES get invalidated when ANY subsequently 404s
        {
            layoutStore.resetRuntimeState();
            const oldAny = clone(baseOverride);
            oldAny.pollutant = 'ANY';
            oldAny.profileId = '608x772-r1101d-old-any';
            const objects = {'airkorea-layouts/v1/608x772-ANY.json': JSON.stringify(oldAny)};
            const ops = [];
            const s3 = {
                getObject(params, cb) {
                    ops.push({op: 'getObject', Key: params.Key});
                    process.nextTick(() => {
                        if (!Object.prototype.hasOwnProperty.call(objects, params.Key)) {
                            const err404 = new Error('NoSuchKey');
                            err404.code = 'NoSuchKey';
                            err404.statusCode = 404;
                            return cb(err404);
                        }
                        cb(null, {Body: Buffer.from(objects[params.Key], 'utf8')});
                    });
                }
            };
            const cfg = {llm: {cachePath: cache1d}, s3: {bucket: 'mock-r1101d', prefix: 'airkorea-layouts/v1'}};
            const p10FromAny = await getAsync(608, 772, 'PM10', cfg, s3);
            assert.equal(p10FromAny && p10FromAny.profileId, '608x772-r1101d-old-any');
            delete objects['airkorea-layouts/v1/608x772-ANY.json'];
            const anyMiss = await getAsync(608, 772, 'ANY', cfg, s3);
            assert.equal(anyMiss, null);
            const callsBeforeRetry = ops.length;
            const p10AfterDelete = await getAsync(608, 772, 'PM10', cfg, s3);
            assert.equal(p10AfterDelete, null);
            assert.ok(ops.length > callsBeforeRetry, 'ANY-sourced PM10 memCache entry must be invalidated on ANY 404');
        }

        // 2a. R11-02(a): Earlier GET#1(ANY)->404 resolving AFTER later GET#2(ANY)->200 must NOT evict fresh mirror or memCache
        {
            layoutStore.resetRuntimeState();
            const freshAny = clone(baseOverride);
            freshAny.pollutant = 'ANY';
            freshAny.profileId = '608x772-r1102-fresh';
            let releaseGet1 = null;
            let reqNum = 0;
            let forceErr = null;
            const s3 = {
                getObject(_params, cb) {
                    reqNum += 1;
                    if (reqNum === 1) {
                        releaseGet1 = () => {
                            const err404 = new Error('NoSuchKey');
                            err404.code = 'NoSuchKey';
                            err404.statusCode = 404;
                            cb(err404);
                        };
                        return;
                    }
                    process.nextTick(() => {
                        if (forceErr) return cb(forceErr);
                        cb(null, {Body: Buffer.from(JSON.stringify(freshAny), 'utf8')});
                    });
                }
            };
            const cfg = {llm: {cachePath: cache2a}, s3: {bucket: 'mock-r1102a', prefix: 'airkorea-layouts/v1'}};
            const g1 = getAsync(608, 772, 'ANY', cfg, s3);
            assert.ok(releaseGet1);
            const g2 = await getAsync(608, 772, 'ANY', cfg, s3);
            assert.equal(g2 && g2.profileId, '608x772-r1102-fresh');
            releaseGet1();
            await g1;

            const diskAfter = JSON.parse(fs.readFileSync(cache2a, 'utf8'));
            assert.equal(diskAfter.mirrors['608x772:ANY'].profileId, '608x772-r1102-fresh', 'disk mirror must survive older delayed 404');
            const callsBeforeMemRead = reqNum;
            const memRead = await getAsync(608, 772, 'ANY', cfg, s3);
            assert.equal(memRead && memRead.profileId, '608x772-r1102-fresh');
            assert.equal(reqNum, callsBeforeMemRead, 'memCache must survive older delayed 404');

            // Also verify disk mirror fallback survives when memCache is bypassed (cacheTtlMs: 0) and S3 suffers ETIMEDOUT
            layoutStore.resetRuntimeState();
            let releaseDiskGet1 = null;
            let diskReqNum = 0;
            let diskForceErr = null;
            const s3Disk = {
                getObject(_params, cb) {
                    diskReqNum += 1;
                    if (diskReqNum === 1) {
                        releaseDiskGet1 = () => {
                            const err404 = new Error('NoSuchKey');
                            err404.code = 'NoSuchKey';
                            err404.statusCode = 404;
                            cb(err404);
                        };
                        return;
                    }
                    process.nextTick(() => {
                        if (diskForceErr) return cb(diskForceErr);
                        cb(null, {Body: Buffer.from(JSON.stringify(freshAny), 'utf8')});
                    });
                }
            };
            const cfgDisk = {llm: {cachePath: cache2aDisk}, s3: {bucket: 'mock-r1102a-disk', prefix: 'airkorea-layouts/v1', cacheTtlMs: 0}};
            const dg1 = getAsync(608, 772, 'ANY', cfgDisk, s3Disk);
            assert.ok(releaseDiskGet1);
            await getAsync(608, 772, 'ANY', cfgDisk, s3Disk);
            releaseDiskGet1();
            await dg1;
            const etErr = new Error('ETIMEDOUT');
            etErr.code = 'ETIMEDOUT';
            diskForceErr = etErr;
            const dg3 = await getAsync(608, 772, 'ANY', cfgDisk, s3Disk);
            assert.equal(dg3 && dg3.profileId, '608x772-r1102-fresh', 'disk mirror fallback on ETIMEDOUT must return surviving fresh mirror');
        }

        // 2b/2c. R11-02 controls: Newer GET#2->404 (overlapping or sequential) MUST evict mirror & memCache
        {
            layoutStore.resetRuntimeState();
            const v1 = clone(baseOverride);
            v1.pollutant = 'ANY';
            v1.profileId = '608x772-r1102-v1';
            let release1 = null;
            let release2 = null;
            let reqNum = 0;
            let etErr = null;
            const s3 = {
                getObject(_params, cb) {
                    reqNum += 1;
                    if (reqNum === 1) {
                        release1 = () => cb(null, {Body: Buffer.from(JSON.stringify(v1), 'utf8')});
                        return;
                    }
                    if (reqNum === 2) {
                        release2 = () => {
                            const err404 = new Error('NoSuchKey');
                            err404.code = 'NoSuchKey';
                            err404.statusCode = 404;
                            cb(err404);
                        };
                        return;
                    }
                    process.nextTick(() => cb(etErr));
                }
            };
            const cfg = {llm: {cachePath: cache2b}, s3: {bucket: 'mock-r1102b', prefix: 'airkorea-layouts/v1'}};
            const p1 = getAsync(608, 772, 'ANY', cfg, s3);
            const p2 = getAsync(608, 772, 'ANY', cfg, s3);
            assert.ok(release1 && release2);
            release1();
            await p1;
            release2();
            await p2;
            const disk2b = JSON.parse(fs.readFileSync(cache2b, 'utf8'));
            assert.equal(disk2b.mirrors['608x772:ANY'], undefined, 'newer overlapping 404 must evict mirror');
            etErr = Object.assign(new Error('ETIMEDOUT'), {code: 'ETIMEDOUT'});
            const after2b = await getAsync(608, 772, 'ANY', cfg, s3);
            assert.equal(after2b, null);

            // Sequential control (2c)
            layoutStore.resetRuntimeState();
            let seqMode = '200';
            const s3Seq = {
                getObject(_params, cb) {
                    process.nextTick(() => {
                        if (seqMode === '200') return cb(null, {Body: Buffer.from(JSON.stringify(v1), 'utf8')});
                        const err404 = new Error('NoSuchKey');
                        err404.code = 'NoSuchKey';
                        err404.statusCode = 404;
                        cb(err404);
                    });
                }
            };
            const cfgSeq = {llm: {cachePath: cache2c}, s3: {bucket: 'mock-r1102c', prefix: 'airkorea-layouts/v1', cacheTtlMs: 0}};
            assert.equal((await getAsync(608, 772, 'ANY', cfgSeq, s3Seq)).profileId, '608x772-r1102-v1');
            seqMode = '404';
            assert.equal(await getAsync(608, 772, 'ANY', cfgSeq, s3Seq), null);
            const disk2c = JSON.parse(fs.readFileSync(cache2c, 'utf8'));
            assert.equal(disk2c.mirrors['608x772:ANY'], undefined, 'sequential 404 after 200 must evict mirror');
        }

        // 3. R11-03: Strict optional timestamp validation (numeric/empty/bad type/span) regardless of requireTimestamps
        const map830Area = {left: 77, right: 663, top: 80, bottom: 798};
        const coast830 = makeCoastMask(820, 830, map830Area);
        const base830One = pixels830({shape: [1, 820, 830, 4]});
        const p830OneFrame = {
            shape: [1, 820, 830, 4],
            get(f, x, y, c) {
                if (x < map830Area.left || x >= map830Area.right || y < map830Area.top || y >= map830Area.bottom) {
                    if (x >= map830Area.left - 1 && x <= map830Area.right && y >= map830Area.top - 1 && y <= map830Area.bottom) {
                        return c === 3 ? 255 : 48;
                    }
                    if (x >= 675 && x <= 698 && y >= 79 && y <= 798) return base830One.get(f, x, y, c);
                    return 255;
                }
                if (c < 3 && coast830.has(y * 820 + x)) return 42;
                return base830One.get(f, x, y, c);
            }
        };
        const pre2018Ticks = [0, 3, 6, 9, 12, 15, 19, 22, 26, 29, 32, 36, 39, 43, 46, 50, 55, 60, 65, 70, 75, 80, 85, 90, 95, 100, 110, 120, 130, 140, 150, 160, 170, 180, 190, 200];
        const makeProp830One = (firstKst, lastKst) => ({
            canvas_width: 820,
            canvas_height: 830,
            pollutant: 'PM2.5',
            first_frame_timestamp_kst: firstKst,
            last_frame_timestamp_kst: lastKst,
            legend_orientation: 'vertical',
            legend_direction: 'high_to_low',
            legend_style: 'discrete',
            legend_tick_numbers: pre2018Ticks,
            legend_bar_bbox_px: [675, 79, 698, 798],
            legend_box_bbox_px: null,
            map_bbox_px: [77, 80, 663, 798],
            has_overlays: true
        });
        for (const badLast of [42, '', 'not-a-date', {}]) {
            assert.throws(
                () => refiner.refineAndVerify(p830OneFrame, makeProp830One('2017. 11. 20. 00:00 KST', badLast), {streamType: 'PM25'}),
                err => err && err.reason === 'llm-invalid-timestamp',
                'expected llm-invalid-timestamp for bad last=' + JSON.stringify(badLast)
            );
        }
        assert.throws(
            () => refiner.refineAndVerify(p830OneFrame, makeProp830One(42, null), {streamType: 'PM25', requireTimestamps: false}),
            err => err && err.reason === 'llm-invalid-timestamp'
        );
        assert.throws(
            () => refiner.refineAndVerify(p830OneFrame, makeProp830One('2017. 11. 20. 00:00 KST', '2017. 11. 20. 01:00 KST'), {streamType: 'PM25', requireTimestamps: false}),
            err => err && err.reason === 'timestamp-span-mismatch'
        );
        const p740Multi = pixelsUnseen740({shape: [4, 740, 890, 4]});
        assert.throws(
            () => refiner.refineAndVerify(p740Multi, makeProposal740('PM10', {
                firstKst: '2026. 12. 09. 00:00 KST',
                lastKst: '2026. 12. 09. 01:00 KST'
            }), {streamType: 'PM10', requireTimestamps: false}),
            err => err && err.reason === 'timestamp-span-mismatch'
        );
        assert.ok(refiner.refineAndVerify(p830OneFrame, makeProp830One('2017. 11. 20. 00:00 KST', null), {streamType: 'PM25'}).profile);
        assert.ok(refiner.refineAndVerify(p830OneFrame, makeProp830One('2017. 11. 20. 00:00 KST', '2017. 11. 20. 00:00 KST'), {streamType: 'PM25', requireTimestamps: false}).profile);
        assert.ok(refiner.refineAndVerify(p830OneFrame, makeProp830One(null, null), {streamType: 'PM25', requireTimestamps: false}).profile);

        // CLI parity checks for R11-03
        const runCli830 = async (firstKst, lastKst, extraFlags = []) => {
            const hCli = harness({
                env: {
                    AIRKOREA_LAYOUT_CACHE_PATH: cache3,
                    AIRKOREA_LLM_AUTO_CALIBRATE: 'true',
                    AIRKOREA_LLM_PROVIDERS: 'gemini',
                    GEMINI_API_KEY: 'AQ.SecretCliR1103'
                },
                https: makeMockHttps(() => wrapProviderResponse('gemini', makeProp830One(firstKst, lastKst)))
            });
            hCli.Calibrator.resetRuntimeState();
            const args = syncMod.parseCliArgs(['--calibrate-gif', 'single-830.gif', '--stream', 'PM25'].concat(extraFlags));
            return syncMod.calibrateSingleGif(args, {
                getPixels: (_p, _t, cb) => cb(null, p830OneFrame),
                calibrator: hCli.Calibrator
            });
        };
        await assert.rejects(() => runCli830('2017. 11. 20. 00:00 KST', 42), /llm-invalid-timestamp/);
        await assert.rejects(() => runCli830('2017. 11. 20. 00:00 KST', '2017. 11. 20. 01:00 KST', ['--allow-missing-timestamps']), /timestamp-span-mismatch/);

        // 4. R11-04: Deep-frozen coastline constants + frozen exports + cross-VM isolation
        assert.equal(Object.isFrozen(coastlineData), true);
        assert.equal(Object.isFrozen(coastlineData.LCC_NIER_BASE), true);
        assert.equal(Object.isFrozen(coastlineData.LCC_NIER_BASE.refMap), true);
        assert.equal(Object.isFrozen(coastlineData.CORE_LANDMARKS), true);
        assert.equal(Object.isFrozen(coastlineData.CORE_LANDMARKS[0]), true);
        assert.equal(Object.isFrozen(coastlineData.MAINLAND_POINTS), true);
        assert.equal(Object.isFrozen(coastlineData.MAINLAND_POINTS[0]), true);
        assert.equal(Object.isFrozen(coastlineData.JEJU_POINTS), true);
        assert.equal(Object.isFrozen(coastlineData.JEJU_POINTS[0]), true);
        assert.equal(Object.isFrozen(pngEncoder), true);
        assert.equal(Object.isFrozen(coastlineCalibrator), true);
        assert.throws(() => { coastlineData.LCC_NIER_BASE.ox += 80; }, TypeError);
        assert.throws(() => { coastlineData.MAINLAND_POINTS[0][0] = 9; }, TypeError);
        assert.throws(() => { coastlineData.projectNierLcc = null; }, TypeError);
        assert.equal(coastlineData.LCC_NIER_BASE.ox, 174.1305);

        const hVmA = harness();
        const hVmB = harness();
        const vmCoastA = hVmA.loader.load('lib/airkoreaCoastlineData.js');
        const vmCoastB = hVmB.loader.load('lib/airkoreaCoastlineData.js');
        assert.throws(() => { vmCoastA.LCC_NIER_BASE.ox += 80; }, TypeError);
        const mapBox608 = {left: 11, right: 597, top: 42, bottom: 761};
        assert.equal(vmCoastA.projectNierLcc(37.5665, 126.978, mapBox608, {}).x, 257);
        assert.equal(vmCoastB.projectNierLcc(37.5665, 126.978, mapBox608, {}).x, 257);
    } finally {
        layoutStore.resetRuntimeState();
        removeFileIfExists(cache1a);
        removeFileIfExists(cache1b);
        removeFileIfExists(cache1c);
        removeFileIfExists(cache1d);
        removeFileIfExists(cache2a);
        removeFileIfExists(cache2aDisk);
        removeFileIfExists(cache2b);
        removeFileIfExists(cache2c);
        removeFileIfExists(cache3);
    }
});

test('R12-01: parseKstTimestamp enforces exact month tokens and consistent numeric separators in refiner and CLI', async () => {
    const cacheCli = makeTempCachePath('r12-01-cli');
    const {pixels830} = require('./airkorea-image-harness');
    const syncMod = require('../../scripts/airkorea-layout-sync');

    try {
        // 1. Direct parseKstTimestamp rejects prefix-only month names, constructor lookup, trailing dot on full/May, mixed separators, missing boundary
        for (const badTs of [
            'Decoy 09 2026 00:00 KST',
            'Mayday 09 2026 00:00 KST',
            'Januaryx 09 2026 00:00 KST',
            'constructor 09 2026 00:00 KST',
            'December. 09 2026 00:00 KST',
            'May. 09 2026 00:00 KST',
            '2026.12-09 00:00 KST',
            '2026-12-09. 00:00 KST',
            '2026-12-0900:00 KST',
            '2026년 12-09 00:00 KST'
        ]) {
            assert.equal(Number.isNaN(refiner.parseKstTimestamp(badTs)), true, 'expected NaN for ' + badTs);
        }

        // Accepts valid exact month tokens (abbr/dot/full, Sept.) and consistent numeric formats
        const expectedDec = Date.UTC(2026, 11, 9, 0, 0, 0);
        for (const okDec of [
            'Dec 09 2026 00:00 KST',
            'Dec. 09, 2026 00:00 KST',
            'December 09, 2026 00:00 KST',
            '2026. 12. 09. 00:00 KST',
            '2026.12.09 00:00 KST',
            '2026-12-09 00:00 KST',
            '2026/12/09 00:00 KST',
            '2026년 12월 09일 00:00 KST'
        ]) {
            assert.equal(refiner.parseKstTimestamp(okDec), expectedDec, 'expected Dec 9 UTC for ' + okDec);
        }
        const expectedSep = Date.UTC(2026, 8, 9, 0, 0, 0);
        for (const okSep of ['Sept. 09 2026 00:00 KST', 'September 09 2026 00:00 KST']) {
            assert.equal(refiner.parseKstTimestamp(okSep), expectedSep, 'expected Sep 9 UTC for ' + okSep);
        }

        // 2. refineAndVerify on 1-frame 820x830 PM2.5 fixture under BOTH default & requireTimestamps: false
        const map830Area = {left: 77, right: 663, top: 80, bottom: 798};
        const coast830 = makeCoastMask(820, 830, map830Area);
        const base830One = pixels830({shape: [1, 820, 830, 4]});
        const p830OneFrame = {
            shape: [1, 820, 830, 4],
            get(f, x, y, c) {
                if (x < map830Area.left || x >= map830Area.right || y < map830Area.top || y >= map830Area.bottom) {
                    if (x >= map830Area.left - 1 && x <= map830Area.right && y >= map830Area.top - 1 && y <= map830Area.bottom) {
                        return c === 3 ? 255 : 48;
                    }
                    if (x >= 675 && x <= 698 && y >= 79 && y <= 798) return base830One.get(f, x, y, c);
                    return 255;
                }
                if (c < 3 && coast830.has(y * 820 + x)) return 42;
                return base830One.get(f, x, y, c);
            }
        };
        const pre2018Ticks = [0, 3, 6, 9, 12, 15, 19, 22, 26, 29, 32, 36, 39, 43, 46, 50, 55, 60, 65, 70, 75, 80, 85, 90, 95, 100, 110, 120, 130, 140, 150, 160, 170, 180, 190, 200];
        const makeProp830One = (firstKst, lastKst) => ({
            canvas_width: 820,
            canvas_height: 830,
            pollutant: 'PM2.5',
            first_frame_timestamp_kst: firstKst,
            last_frame_timestamp_kst: lastKst,
            legend_orientation: 'vertical',
            legend_direction: 'high_to_low',
            legend_style: 'discrete',
            legend_tick_numbers: pre2018Ticks,
            legend_bar_bbox_px: [675, 79, 698, 798],
            legend_box_bbox_px: null,
            map_bbox_px: [77, 80, 663, 798],
            has_overlays: true
        });

        assert.throws(
            () => refiner.refineAndVerify(p830OneFrame, makeProp830One('Decoy 09 2017 00:00 KST', 'Decoy 09 2017 00:00 KST'), {streamType: 'PM25'}),
            err => err && err.reason === 'llm-invalid-timestamp'
        );
        assert.throws(
            () => refiner.refineAndVerify(p830OneFrame, makeProp830One('Decoy 09 2017 00:00 KST', 'Decoy 09 2017 00:00 KST'), {streamType: 'PM25', requireTimestamps: false}),
            err => err && err.reason === 'llm-invalid-timestamp'
        );
        assert.throws(
            () => refiner.refineAndVerify(p830OneFrame, makeProp830One('2017.11-20 00:00 KST', null), {streamType: 'PM25'}),
            err => err && err.reason === 'llm-invalid-timestamp'
        );
        assert.ok(refiner.refineAndVerify(p830OneFrame, makeProp830One('Nov 20 2017 00:00 KST', null), {streamType: 'PM25'}).profile);
        assert.ok(refiner.refineAndVerify(p830OneFrame, makeProp830One('November 20, 2017 00:00 KST', null), {streamType: 'PM25', requireTimestamps: false}).profile);

        // 3. CLI calibrateSingleGif with BOTH default flags and --allow-missing-timestamps
        const runCli = async (firstKst, lastKst, extraFlags = []) => {
            const hCli = harness({
                env: {
                    AIRKOREA_LAYOUT_CACHE_PATH: cacheCli,
                    AIRKOREA_LLM_AUTO_CALIBRATE: 'true',
                    AIRKOREA_LLM_PROVIDERS: 'gemini',
                    GEMINI_API_KEY: 'AQ.SecretCliR1201'
                },
                https: makeMockHttps(() => wrapProviderResponse('gemini', makeProp830One(firstKst, lastKst)))
            });
            hCli.Calibrator.resetRuntimeState();
            const args = syncMod.parseCliArgs(['--calibrate-gif', 'single-830.gif', '--stream', 'PM25'].concat(extraFlags));
            return syncMod.calibrateSingleGif(args, {
                getPixels: (_p, _t, cb) => cb(null, p830OneFrame),
                calibrator: hCli.Calibrator
            });
        };
        await assert.rejects(() => runCli('Decoy 09 2017 00:00 KST', 'Decoy 09 2017 00:00 KST'), /llm-invalid-timestamp/);
        await assert.rejects(() => runCli('Decoy 09 2017 00:00 KST', 'Decoy 09 2017 00:00 KST', ['--allow-missing-timestamps']), /llm-invalid-timestamp/);
        await assert.rejects(() => runCli('Nov 20 2017 00:00 KST', 'Decoy 20 2017 00:00 KST', ['--allow-missing-timestamps']), /llm-invalid-timestamp/);
    } finally {
        removeFileIfExists(cacheCli);
    }
});
