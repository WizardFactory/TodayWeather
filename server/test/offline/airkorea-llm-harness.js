'use strict';

/**
 * Multi-format blind Vision LLM calibration & fail-closed decode parity harness.
 * Evaluates gemini (gemini-4-neon), openai (gpt-6.2-astra), and anthropic (claude-fable-5-2)
 * across all 3 historical/current AirKorea GIF sizes (820x830, 820x820, 608x772) plus a
 * held-out unseen 740x890 format synthesized from real 608x772 pixels, plus negative attacks.
 */
var fs = require('fs');
var os = require('os');
var path = require('path');
var crypto = require('crypto');
var assert = require('node:assert/strict');
var execFileSync = require('child_process').execFileSync;

var layout = require('../../lib/airkoreaImageLayout');
var refiner = require('../../lib/airkoreaLayoutRefiner');
var layoutStore = require('../../lib/airkoreaLayoutStore');
var llmCalibrator = require('../../lib/airkoreaLlmCalibrator');
var AqiConverter = require('../../lib/aqi.converter');

var REPO_ROOT = path.resolve(__dirname, '../../..');
var GIFS_608_820_DIR = path.join(REPO_ROOT, 'reports/airkorea-3384/gifs');
var GIFS_830_DIR = path.join(REPO_ROOT, 'reports/airkorea-3384/gifs-830');
var DEFAULT_REPORT_PATH = path.join(REPO_ROOT, 'reports/airkorea-3384/llm-harness-results.json');

var CORE_STATIONS = [
    { name: 'seoul', lat: 37.5665, lon: 126.978 },
    { name: 'daejeon', lat: 36.3504, lon: 127.3845 },
    { name: 'busan', lat: 35.1796, lon: 129.0756 },
    { name: 'jeju', lat: 33.4996, lon: 126.5312 }
];

function buildRuntimeProvenance() {
    var codeRevision = null;
    try {
        codeRevision = execFileSync('git', ['rev-parse', 'HEAD'], {
            cwd: REPO_ROOT,
            encoding: 'utf8'
        }).trim();
    } catch (_gitErr) {
        codeRevision = null;
    }
    var files = [
        'server/controllers/airkorea.dust.image.controller.js',
        'server/lib/airkorea.finedust.image.parser.js',
        'server/lib/airkoreaImageLayout.js',
        'server/lib/airkoreaLayoutRefiner.js',
        'server/lib/airkoreaLayoutStore.js',
        'server/lib/airkoreaLlmCalibrator.js',
        'server/lib/airkoreaCoastlineData.js',
        'server/lib/airkoreaCoastlineCalibrator.js',
        'server/lib/airkoreaPngEncoder.js',
        'server/scripts/airkorea-layout-sync.js',
        'server/data/airkorea-layouts/608x772-ANY.json',
        'server/data/airkorea-layouts/820x820-ANY.json',
        'server/data/airkorea-layouts/820x830-ANY.json'
    ].sort();
    var hashes = {};
    files.forEach(function (rel) {
        var abs = path.join(REPO_ROOT, rel);
        hashes[rel] = crypto.createHash('sha256').update(fs.readFileSync(abs)).digest('hex');
    });
    var bundleSha = crypto.createHash('sha256').update(JSON.stringify(hashes)).digest('hex');
    return {
        codeRevision: codeRevision,
        runtimeSourceHashes: hashes,
        runtimeSourceBundleSha256: bundleSha
    };
}

function ensure830RealGifs() {
    fs.mkdirSync(GIFS_830_DIR, { recursive: true });
    var targets = [
        ['server/image_pm10.gif', path.join(GIFS_830_DIR, 'pm10-2017.gif')],
        ['server/image_pm25.gif', path.join(GIFS_830_DIR, 'pm25-2017.gif')]
    ];
    targets.forEach(function (pair) {
        if (!fs.existsSync(pair[1])) {
            var buf = execFileSync('git', ['show', 'a1bf0a18b10299752df0f998bd95668c7976fc84:' + pair[0]], {
                cwd: REPO_ROOT,
                maxBuffer: 20 * 1024 * 1024
            });
            fs.writeFileSync(pair[1], buf);
        }
    });
}

function loadLlmEnvIfUnset() {
    var envPath = path.join(os.homedir(), '.config/todayweather/llm/llm.env');
    if (!fs.existsSync(envPath)) return;
    var lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
    lines.forEach(function (line) {
        var t = line.trim();
        if (!t || t.charAt(0) === '#' || t.indexOf('=') === -1) return;
        var eq = t.indexOf('=');
        var k = t.slice(0, eq).trim();
        var v = t.slice(eq + 1).trim().replace(/^['"]|['"]$/g, '');
        if (k && !process.env[k]) {
            process.env[k] = v;
        }
    });
}

/**
 * Create a held-out 740x890 multi-frame pixels view directly from real 608x772 pixels
 * by scaling the 586x719 map interior to 652x788 and placing the real header + legend box
 * at shifted locations inside the new canvas.
 */
function buildUnseen740FromReal608(srcPixels) {
    var F = srcPixels.shape[0];
    var dstW = 740;
    var dstH = 890;
    var srcMap = { left: 11, right: 597, top: 42, bottom: 761 }; // 586 x 719
    var dstMap = { left: 44, right: 696, top: 68, bottom: 856 }; // 652 x 788
    var srcMw = srcMap.right - srcMap.left;
    var srcMh = srcMap.bottom - srcMap.top;
    var dstMw = dstMap.right - dstMap.left;
    var dstMh = dstMap.bottom - dstMap.top;

    // Preserve real bottom-right legend box (251x72) unscaled at shifted position inside new map
    var srcBox = { left: 338, right: 589, top: 679, bottom: 752 };
    var dstBox = { left: 414, right: 665, top: 774, bottom: 847 };

    // Copy original header banner (608x40) centered at top (x=66..673, y=14..53)
    var hdrShiftX = 66;
    var hdrShiftY = 14;

    return {
        shape: [F, dstW, dstH, 4],
        sourcePixels: srcPixels,
        get: function (f, x, y, c) {
            if (c === 3) return 255;

            if (x >= dstBox.left && x <= dstBox.right && y >= dstBox.top && y <= dstBox.bottom) {
                var bx = srcBox.left + (x - dstBox.left);
                var by = srcBox.top + (y - dstBox.top);
                return srcPixels.get(f, bx, by, c);
            }

            if (x >= hdrShiftX && x < hdrShiftX + 608 && y >= hdrShiftY && y < hdrShiftY + 40) {
                return srcPixels.get(f, x - hdrShiftX, y - hdrShiftY, c);
            }

            if (x >= dstMap.left && x < dstMap.right && y >= dstMap.top && y < dstMap.bottom) {
                var sx = Math.min(srcMap.right - 1, srcMap.left + Math.floor((x - dstMap.left) * srcMw / dstMw));
                var sy = Math.min(srcMap.bottom - 1, srcMap.top + Math.floor((y - dstMap.top) * srcMh / dstMh));
                // Avoid sampling source's original legend box inside scaled map background
                if (sx >= srcBox.left && sx <= srcBox.right && sy >= srcBox.top && sy <= srcBox.bottom) {
                    sx = Math.max(srcMap.left, srcBox.left - 5);
                }
                return srcPixels.get(f, sx, sy, c);
            }

            if (x >= dstMap.left - 1 && x <= dstMap.right && y >= dstMap.top - 1 && y <= dstMap.bottom) {
                return 45;
            }
            return 255;
        }
    };
}

function makeDummyConfig() {
    return {
        size: { width: '608', height: '772' },
        pixel_pos: { left: '11', right: '597', top: '42', bottom: '761' },
        coordi: { top_lat: '39.4289', bottom_lat: '32.6479', left_lon: '124.0217', right_lon: '131.1222' },
        explicitOverrides: { size: false, pixel_pos: false, coordi: false }
    };
}

function buildMapResult(pixels, sourcePath, legends) {
    var pos = legends.geometry.pos;
    var geo = legends.geometry.geo;
    var coord = {
        top_left: { lat: geo.top_lat, lon: geo.left_lon },
        top_right: { lat: geo.top_lat, lon: geo.right_lon },
        bottom_left: { lat: geo.bottom_lat, lon: geo.left_lon },
        bottom_right: { lat: geo.bottom_lat, lon: geo.right_lon }
    };
    return {
        image_count: pixels.shape[0],
        image_width: pixels.shape[1],
        image_height: pixels.shape[2],
        layout: legends.profile,
        map_width: pos.right - pos.left,
        map_height: pos.bottom - pos.top,
        map_pixel_distance_width: (coord.top_right.lon - coord.top_left.lon) / (pos.right - pos.left),
        map_pixel_distance_height: (coord.top_left.lat - coord.bottom_left.lat) / (pos.bottom - pos.top),
        map_area: pos,
        coordinate: coord,
        pixels: pixels,
        legends: legends,
        sourcePath: sourcePath
    };
}

var PARITY_GATES = {
    '608x772': { minCoverageRate: 0.95, minGradeAgreementRate: 0.98 },
    '740x890': { minCoverageRate: 0.95, minGradeAgreementRate: 0.98 },
    '820x820': { minCoverageRate: 0.95, minGradeAgreementRate: 0.84 },
    '820x830': { minCoverageRate: 0.95, minGradeAgreementRate: 0.84 }
};

function compareDecodeParity(refMap, dynMap, streamType) {
    var gradeMatches = 0;
    var expectedFrames = 0;
    var totalPairs = 0;
    var missingRef = 0;
    var missingDyn = 0;
    var absDiffSum = 0;
    var maxDiff = 0;
    var perStation = {};

    CORE_STATIONS.forEach(function (st) {
        var refRows = layout.station(refMap, refMap.coordinate, st.lat, st.lon, streamType);
        var dynRows = layout.station(dynMap, dynMap.coordinate, st.lat, st.lon, streamType);
        var stMatch = 0;
        var stTotal = 0;
        var len = Math.max(refRows.length, dynRows.length);
        expectedFrames += len;
        for (var i = 0; i < len; i++) {
            var rv = refRows[i] ? refRows[i].val : undefined;
            var dv = dynRows[i] ? dynRows[i].val : undefined;
            if (!Number.isFinite(rv)) { missingRef += 1; continue; }
            if (!Number.isFinite(dv)) { missingDyn += 1; continue; }
            stTotal += 1;
            totalPairs += 1;
            var rg = AqiConverter.value2grade('airkorea', streamType.toLowerCase(), rv);
            var dg = AqiConverter.value2grade('airkorea', streamType.toLowerCase(), dv);
            if (rg === dg) {
                gradeMatches += 1;
                stMatch += 1;
            }
            var diff = Math.abs(rv - dv);
            absDiffSum += diff;
            if (diff > maxDiff) maxDiff = diff;
        }
        perStation[st.name] = {
            expectedFrames: len,
            comparedFrames: stTotal,
            gradeMatchRate: stTotal > 0 ? Number((stMatch / stTotal).toFixed(4)) : 0
        };
    });

    return {
        expectedFrames: expectedFrames,
        comparedFrames: totalPairs,
        missingRef: missingRef,
        missingDyn: missingDyn,
        coverageRate: expectedFrames > 0 ? Number((totalPairs / expectedFrames).toFixed(4)) : 0,
        gradeAgreementRate: totalPairs > 0 ? Number((gradeMatches / totalPairs).toFixed(4)) : 0,
        meanAbsDiff: totalPairs > 0 ? Number((absDiffSum / totalPairs).toFixed(2)) : null,
        maxAbsDiff: totalPairs > 0 ? maxDiff : null,
        perStation: perStation
    };
}

function parseCliArgs(argv) {
    var opts = {
        providers: ['gemini', 'openai', 'anthropic'],
        formats: ['820x830', '820x820', '608x772', '740x890'],
        reportPath: DEFAULT_REPORT_PATH,
        uploadS3: false,
        s3Bucket: process.env.AIRKOREA_LAYOUT_S3_BUCKET || '',
        s3Prefix: process.env.AIRKOREA_LAYOUT_S3_PREFIX || layoutStore.DEFAULT_S3_PREFIX,
        s3Region: process.env.AIRKOREA_LAYOUT_S3_REGION || process.env.AWS_REGION || layoutStore.DEFAULT_S3_REGION
    };
    for (var i = 0; i < argv.length; i++) {
        var a = argv[i];
        if (a.indexOf('--providers=') === 0) {
            opts.providers = a.slice(12).split(',').map(function (s) { return s.trim(); }).filter(Boolean);
        } else if (a.indexOf('--formats=') === 0) {
            opts.formats = a.slice(10).split(',').map(function (s) { return s.trim(); }).filter(Boolean);
        } else if (a.indexOf('--out=') === 0) {
            opts.reportPath = path.resolve(a.slice(6));
        } else if (a === '--upload-s3') {
            opts.uploadS3 = true;
        } else if (a.indexOf('--s3-bucket=') === 0) {
            opts.s3Bucket = a.slice(12).trim();
        } else if (a.indexOf('--s3-prefix=') === 0) {
            opts.s3Prefix = a.slice(12).trim();
        } else if (a.indexOf('--s3-region=') === 0) {
            opts.s3Region = a.slice(12).trim();
        }
    }
    return opts;
}

function decodeGifAsync(getPixels, filePath) {
    return new Promise(function (resolve, reject) {
        getPixels(filePath, 'image/gif', function (err, px) {
            if (err) return reject(err);
            resolve(px);
        });
    });
}

function calibrateSingleAsync(pixels, providerName, opts) {
    return new Promise(function (resolve) {
        llmCalibrator.calibrateWithProvider(pixels, providerName, opts, function (_err, res) {
            resolve(res);
        });
    });
}

async function run(argv) {
    var getPixels = require('get-pixels');
    loadLlmEnvIfUnset();
    ensure830RealGifs();

    var cli = parseCliArgs(argv || process.argv.slice(2));
    var dummyConfig = makeDummyConfig();

    var pm10Real830 = await decodeGifAsync(getPixels, path.join(GIFS_830_DIR, 'pm10-2017.gif'));
    var pm25Real830 = await decodeGifAsync(getPixels, path.join(GIFS_830_DIR, 'pm25-2017.gif'));
    var pm10Real820 = await decodeGifAsync(getPixels, path.join(GIFS_608_820_DIR, '1130-23-pm10.gif'));
    var pm25Real820 = await decodeGifAsync(getPixels, path.join(GIFS_608_820_DIR, '1130-23-pm25.gif'));
    var pm10Real608 = await decodeGifAsync(getPixels, path.join(GIFS_608_820_DIR, '17-pm10.gif'));
    var pm25Real608 = await decodeGifAsync(getPixels, path.join(GIFS_608_820_DIR, '17-pm25.gif'));
    var pm10Real1201 = await decodeGifAsync(getPixels, path.join(GIFS_608_820_DIR, '1201-17-pm10.gif'));
    var pm25Real1201 = await decodeGifAsync(getPixels, path.join(GIFS_608_820_DIR, '1201-17-pm25.gif'));

    var dataset = [
        {
            format: '820x830',
            streamType: 'PM10',
            label: '2017-820x830-pm10',
            pixels: pm10Real830,
            sourceUrl: 'https://www.airkorea.or.kr/dustImage/2017/11/07/23/09km/AQF.20171107.NIER_09_01.PM10.2days.ani.gif',
            expectedStartMs: Date.UTC(2017, 10, 8, 0, 0, 0, 0),
            refPixels: pm10Real830,
            refUrl: 'https://www.airkorea.or.kr/dustImage/2017/11/07/23/09km/AQF.20171107.NIER_09_01.PM10.2days.ani.gif'
        },
        {
            format: '820x830',
            streamType: 'PM25',
            label: '2017-820x830-pm25',
            pixels: pm25Real830,
            sourceUrl: 'https://www.airkorea.or.kr/dustImage/2017/11/19/23/09km/AQF.20171119.NIER_09_01.PM2P5.2days.ani.gif',
            expectedStartMs: Date.UTC(2017, 10, 20, 0, 0, 0, 0),
            refPixels: pm25Real830,
            refUrl: 'https://www.airkorea.or.kr/dustImage/2017/11/19/23/09km/AQF.20171119.NIER_09_01.PM2P5.2days.ani.gif'
        },
        {
            format: '820x820',
            streamType: 'PM10',
            label: '2026-1130-23-820x820-pm10',
            pixels: pm10Real820,
            sourceUrl: 'https://www.airkorea.or.kr/dustImage/2026/11/30/23/09km/AQF.20261130.NIER_09_01.PM10.2days.ani.gif',
            expectedStartMs: Date.UTC(2026, 11, 1, 0, 0, 0, 0),
            refPixels: pm10Real820,
            refUrl: 'https://www.airkorea.or.kr/dustImage/2026/11/30/23/09km/AQF.20261130.NIER_09_01.PM10.2days.ani.gif'
        },
        {
            format: '820x820',
            streamType: 'PM25',
            label: '2026-1130-23-820x820-pm25',
            pixels: pm25Real820,
            sourceUrl: 'https://www.airkorea.or.kr/dustImage/2026/11/30/23/09km/AQF.20261130.NIER_09_01.PM2P5.2days.ani.gif',
            expectedStartMs: Date.UTC(2026, 11, 1, 0, 0, 0, 0),
            refPixels: pm25Real820,
            refUrl: 'https://www.airkorea.or.kr/dustImage/2026/11/30/23/09km/AQF.20261130.NIER_09_01.PM2P5.2days.ani.gif'
        },
        {
            format: '608x772',
            streamType: 'PM10',
            label: '2026-1208-17-608x772-pm10',
            pixels: pm10Real608,
            sourceUrl: 'https://www.airkorea.or.kr/dustImage/2026/12/08/17/09km/AQF.20261208.NIER_09_01.PM10.2days.ani.gif',
            expectedStartMs: Date.UTC(2026, 11, 8, 18, 0, 0, 0),
            refPixels: pm10Real608,
            refUrl: 'https://www.airkorea.or.kr/dustImage/2026/12/08/17/09km/AQF.20261208.NIER_09_01.PM10.2days.ani.gif'
        },
        {
            format: '608x772',
            streamType: 'PM25',
            label: '2026-1208-17-608x772-pm25',
            pixels: pm25Real608,
            sourceUrl: 'https://www.airkorea.or.kr/dustImage/2026/12/08/17/09km/AQF.20261208.NIER_09_01.PM2P5.2days.ani.gif',
            expectedStartMs: Date.UTC(2026, 11, 8, 18, 0, 0, 0),
            refPixels: pm25Real608,
            refUrl: 'https://www.airkorea.or.kr/dustImage/2026/12/08/17/09km/AQF.20261208.NIER_09_01.PM2P5.2days.ani.gif'
        },
        {
            format: '740x890',
            streamType: 'PM10',
            label: 'unseen-740x890-pm10',
            pixels: buildUnseen740FromReal608(pm10Real608),
            sourceUrl: 'https://www.airkorea.or.kr/dustImage/2026/12/08/17/09km/AQF.20261208.NIER_09_01.PM10.2days.ani.gif',
            expectedStartMs: Date.UTC(2026, 11, 8, 18, 0, 0, 0),
            refPixels: pm10Real608,
            refUrl: 'https://www.airkorea.or.kr/dustImage/2026/12/08/17/09km/AQF.20261208.NIER_09_01.PM10.2days.ani.gif'
        },
        {
            format: '740x890',
            streamType: 'PM25',
            label: 'unseen-740x890-pm25',
            pixels: buildUnseen740FromReal608(pm25Real608),
            sourceUrl: 'https://www.airkorea.or.kr/dustImage/2026/12/08/17/09km/AQF.20261208.NIER_09_01.PM2P5.2days.ani.gif',
            expectedStartMs: Date.UTC(2026, 11, 8, 18, 0, 0, 0),
            refPixels: pm25Real608,
            refUrl: 'https://www.airkorea.or.kr/dustImage/2026/12/08/17/09km/AQF.20261208.NIER_09_01.PM2P5.2days.ani.gif'
        }
    ].filter(function (item) {
        return cli.formats.indexOf(item.format) !== -1;
    });

    // Built-in baseline check across all real pairs including 1201-17
    var builtinChecks = [
        ['820x830-pm10', pm10Real830, 'https://www.airkorea.or.kr/dustImage/2017/11/07/23/09km/AQF.20171107.NIER_09_01.PM10.2days.ani.gif', 'PM10'],
        ['820x830-pm25', pm25Real830, 'https://www.airkorea.or.kr/dustImage/2017/11/19/23/09km/AQF.20171119.NIER_09_01.PM2P5.2days.ani.gif', 'PM25'],
        ['820x820-pm10', pm10Real820, 'https://www.airkorea.or.kr/dustImage/2026/11/30/23/09km/AQF.20261130.NIER_09_01.PM10.2days.ani.gif', 'PM10'],
        ['820x820-pm25', pm25Real820, 'https://www.airkorea.or.kr/dustImage/2026/11/30/23/09km/AQF.20261130.NIER_09_01.PM2P5.2days.ani.gif', 'PM25'],
        ['608x772-1201-17-pm10', pm10Real1201, 'https://www.airkorea.or.kr/dustImage/2026/12/01/17/09km/AQF.20261201.NIER_09_01.PM10.2days.ani.gif', 'PM10'],
        ['608x772-1201-17-pm25', pm25Real1201, 'https://www.airkorea.or.kr/dustImage/2026/12/01/17/09km/AQF.20261201.NIER_09_01.PM2P5.2days.ani.gif', 'PM25']
    ].map(function (entry) {
        var legs = layout.validate(entry[1], dummyConfig);
        var map = buildMapResult(entry[1], entry[2], legs);
        var rows = layout.station(map, map.coordinate, CORE_STATIONS[0].lat, CORE_STATIONS[0].lon, entry[3]);
        return { name: entry[0], profile: legs.profile, frames: rows.length, status: 'PASS' };
    });

    var results = [];
    for (var d = 0; d < dataset.length; d++) {
        var item = dataset[d];
        var refLegends = layout.validate(item.refPixels, dummyConfig);
        var refMap = buildMapResult(item.refPixels, item.refUrl, refLegends);

        for (var p = 0; p < cli.providers.length; p++) {
            var providerName = cli.providers[p];
            var res = await calibrateSingleAsync(item.pixels, providerName, {
                streamType: item.streamType,
                expectedStartMs: item.expectedStartMs,
                config: dummyConfig,
                timeoutMs: 90000
            });

            var calOk = !!res.ok;
            var entry = {
                format: item.format,
                label: item.label,
                streamType: item.streamType,
                provider: providerName,
                model: res.model || llmCalibrator.DEFAULT_MODELS[providerName],
                calibrationOk: calOk,
                parityOk: false,
                ok: false,
                reason: calOk ? 'verified' : res.reason,
                latencyMs: res.latencyMs || 0
            };

            if (calOk && res.profile) {
                var dynLegends = layout.validate(item.pixels, dummyConfig, {
                    dynamicProfile: res.profile,
                    streamType: item.streamType
                });
                assert.equal(dynLegends.dynamicProfile, res.profile, 'explicit dynamicProfile must run dynamic validator/decoder');
                var dynMap = buildMapResult(item.pixels, item.sourceUrl, dynLegends);
                entry.coastlineScore = res.profile.verification.coastlineScore;
                entry.jejuScore = res.profile.verification.jejuScore;
                entry.mapArea = res.profile.mapArea;
                entry.bar = res.profile.legend.bar;
                entry.orientation = res.profile.legend.orientation;
                entry.direction = res.profile.legend.direction;
                entry.style = res.profile.legend.style;
                entry.ticks = res.profile.legend.ticks ? res.profile.legend.ticks[item.streamType] : null;
                entry.bounds = res.profile.legend.bounds ? res.profile.legend.bounds[item.streamType] : null;
                var parity = compareDecodeParity(refMap, dynMap, item.streamType);
                entry.decodeParity = parity;
                var gate = PARITY_GATES[item.format] || { minCoverageRate: 0.95, minGradeAgreementRate: 0.84 };
                entry.parityGate = gate;
                entry.parityOk = parity.expectedFrames > 0 &&
                    parity.coverageRate >= gate.minCoverageRate &&
                    parity.gradeAgreementRate >= gate.minGradeAgreementRate;
                entry.ok = Boolean(entry.calibrationOk && entry.parityOk);
                if (!entry.parityOk) {
                    entry.reason = 'decode-parity-gate-failed';
                } else if (cli.uploadS3 && cli.s3Bucket) {
                    var syncHelper = require('../../scripts/airkorea-layout-sync');
                    var s3Client = syncHelper.createTransportClient({ region: cli.s3Region });
                    var s3SaveCfg = {
                        s3: {
                            bucket: cli.s3Bucket,
                            prefix: cli.s3Prefix,
                            region: cli.s3Region,
                            cacheTtlMs: 0,
                            timeoutMs: 10000
                        }
                    };
                    var uploadRes = await new Promise(function (resolve) {
                        layoutStore.saveProfileAsync(res.profile, item.streamType, s3SaveCfg, { s3Client: s3Client }, function (sErr, sInfo) {
                            resolve(sErr ? { s3Uploaded: false, s3Error: sErr.message } : sInfo);
                        });
                    });
                    entry.s3Uploaded = Boolean(uploadRes && uploadRes.s3Uploaded);
                    entry.s3Key = uploadRes && uploadRes.key ? uploadRes.key : null;
                }
            } else if (res.proposal) {
                entry.proposalSummary = {
                    canvas: [res.proposal.canvas_width, res.proposal.canvas_height],
                    orientation: res.proposal.legend_orientation,
                    direction: res.proposal.legend_direction,
                    tickCount: Array.isArray(res.proposal.legend_tick_numbers) ? res.proposal.legend_tick_numbers.length : 0,
                    firstKst: res.proposal.first_frame_timestamp_kst,
                    lastKst: res.proposal.last_frame_timestamp_kst
                };
            }
            results.push(entry);
            console.log(JSON.stringify(entry));
        }
    }

    // Negative fail-closed verification against corrupted real GIFs and tampered frames
    var negativeChecks = [];
    // 1. Tampered last frame solid 31-col red on real 1201-17 PM2.5
    var bad1201 = {
        shape: pm25Real1201.shape,
        get: function (f, x, y, c) {
            if (c < 3 && f === pm25Real1201.shape[0] - 1 && x >= 522 && x <= 552 && y >= 714 && y <= 726) {
                return [225, 19, 23][c];
            }
            return pm25Real1201.get(f, x, y, c);
        }
    };
    var neg1Reason = 'not-rejected';
    try {
        refiner.refineAndVerify(bad1201, {
            canvas_width: 608, canvas_height: 772, pollutant: 'PM2.5',
            first_frame_timestamp_kst: '2026. 12. 01. 18:00 KST',
            last_frame_timestamp_kst: '2026. 12. 03. 23:00 KST',
            legend_orientation: 'horizontal', legend_direction: 'low_to_high',
            legend_tick_numbers: [0, 16, 36, 76, 200],
            legend_bar_bbox_px: [354, 714, 568, 727],
            legend_box_bbox_px: [338, 679, 589, 752],
            map_bbox_px: [11, 42, 597, 761],
            has_overlays: true
        }, { streamType: 'PM25' });
    } catch (e) {
        neg1Reason = e.reason || e.message;
    }
    assert.notEqual(neg1Reason, 'not-rejected');
    negativeChecks.push({ name: 'corrupted-last-frame-1201-17-pm25', rejected: true, reason: neg1Reason });

    // 2. Blank image attack
    var blank608 = { shape: [2, 608, 772, 4], get: function () { return 255; } };
    var neg2Reason = 'not-rejected';
    try {
        refiner.refineAndVerify(blank608, {
            canvas_width: 608, canvas_height: 772, pollutant: 'PM10',
            first_frame_timestamp_kst: '2026. 12. 08. 18:00 KST',
            last_frame_timestamp_kst: '2026. 12. 08. 19:00 KST',
            legend_orientation: 'horizontal', legend_direction: 'low_to_high',
            legend_tick_numbers: [0, 31, 81, 151, 320],
            legend_bar_bbox_px: [354, 714, 568, 727],
            legend_box_bbox_px: [338, 679, 589, 752],
            map_bbox_px: [11, 42, 597, 761],
            has_overlays: true
        }, { streamType: 'PM10' });
    } catch (e2) {
        neg2Reason = e2.reason || e2.message;
    }
    assert.notEqual(neg2Reason, 'not-rejected');
    negativeChecks.push({ name: 'blank-white-608x772', rejected: true, reason: neg2Reason });

    var calibrationPassedRuns = results.filter(function (r) { return r.calibrationOk; }).length;
    var parityPassedRuns = results.filter(function (r) { return r.parityOk; }).length;
    var passed = results.filter(function (r) { return r.ok; }).length;
    var provenance = buildRuntimeProvenance();
    var summary = {
        generatedAt: new Date().toISOString(),
        codeRevision: provenance.codeRevision,
        runtimeSourceBundleSha256: provenance.runtimeSourceBundleSha256,
        runtimeSourceHashes: provenance.runtimeSourceHashes,
        providers: cli.providers,
        formats: cli.formats,
        totalRuns: results.length,
        calibrationPassedRuns: calibrationPassedRuns,
        parityPassedRuns: parityPassedRuns,
        passedRuns: passed,
        builtinChecks: builtinChecks,
        negativeChecks: negativeChecks,
        results: results
    };

    var outDir = path.dirname(cli.reportPath);
    fs.mkdirSync(outDir, { recursive: true });
    var sanitized = llmCalibrator.redactSecrets(JSON.stringify(summary, null, 2));
    fs.writeFileSync(cli.reportPath, sanitized, 'utf8');
    console.log('SUMMARY:', JSON.stringify({
        total: results.length,
        calibrationPassed: calibrationPassedRuns,
        parityPassed: parityPassedRuns,
        passed: passed,
        report: cli.reportPath,
        builtinOk: builtinChecks.length,
        negativeOk: negativeChecks.length
    }));
    if (passed !== results.length) {
        process.exitCode = 1;
    }
}

module.exports = {
    buildUnseen740FromReal608: buildUnseen740FromReal608,
    parseCliArgs: parseCliArgs,
    run: run
};

if (require.main === module) {
    run().catch(function (err) {
        console.error(llmCalibrator.redactSecrets(err && err.stack ? err.stack : String(err)));
        process.exit(1);
    });
}
