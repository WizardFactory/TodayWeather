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
