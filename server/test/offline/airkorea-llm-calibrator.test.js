'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const {EventEmitter} = require('events');
const test = require('node:test');
const assert = require('node:assert/strict');

const pngEncoder = require('../../lib/airkoreaPngEncoder');
const coastlineCalibrator = require('../../lib/airkoreaCoastlineCalibrator');
const refiner = require('../../lib/airkoreaLayoutRefiner');
const layout = require('../../lib/airkoreaImageLayout');
const {pixels, pixelsUnseen740, imagePath, harness, invoke} = require('./airkorea-image-harness');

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
        const p608 = pixels({shape: [4, 608, 772, 4]});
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
        dyn608.profile.legend.bounds.PM10 = [[99, 99], [99, 99], [99, 99], [99, 99]];
        const dynLegends = layout.validate(p608, h740.config.image.airkorea_korea_image, {
            dynamicProfile: dyn608.profile,
            streamType: 'PM10',
            skipCoastline: true
        });
        assert.equal(dynLegends.dynamicProfile, dyn608.profile);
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
        assert.ok(dynRows.every(r => r.val === 99), 'station() must route through stationDynamic when dynamicProfile is attached');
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

        // Corrupt cache file recovery
        fs.writeFileSync(cachePath, '{not valid json', 'utf8');
        assert.equal(h.Calibrator.getCachedProfile(740, 890, 'PM10', h.config.image.airkorea_korea_image), null);
    } finally {
        removeFileIfExists(cachePath);
    }
});
