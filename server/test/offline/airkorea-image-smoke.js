'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const assert = require('node:assert/strict');
const AqiConverter = require('../../lib/aqi.converter');
const { LEGACY_820_ENV, harness, invoke, pipeline } = require('./airkorea-image-harness');

var CORE_STATIONS = [
    { stationName: 'seoul-reference', geo: [126.978, 37.5665] },
    { stationName: 'daejeon-reference', geo: [127.3845, 36.3504] },
    { stationName: 'busan-reference', geo: [129.0756, 35.1796] },
    { stationName: 'jeju-reference', geo: [126.5312, 33.4996] }
];

var EXTENDED_STATIONS = [
    { stationName: 'incheon-reference', geo: [126.7052, 37.4563] },
    { stationName: 'gangneung-reference', geo: [128.8761, 37.7519] },
    { stationName: 'gwangju-reference', geo: [126.8514, 35.1595] },
    { stationName: 'daegu-reference', geo: [128.6014, 35.8714] },
    { stationName: 'baeknyeongdo-reference', geo: [124.6305, 37.9675] },
    { stationName: 'sinan-reference', geo: [126.1086, 34.8336] },
    { stationName: 'ulleungdo-reference', geo: [130.9057, 37.4844] }
];

function parseArgs(argv) {
    var explicit820 = false;
    var legacyManifest = false;
    var manifestArg = null;
    for (var i = 0; i < argv.length; i++) {
        var arg = argv[i];
        if (arg === '--explicit-820') {
            explicit820 = true;
        } else if (arg === '--legacy-manifest') {
            legacyManifest = true;
        } else if (arg.startsWith('--')) {
            throw new Error('Unknown option: ' + arg);
        } else if (!manifestArg) {
            manifestArg = arg;
        }
    }
    return { manifestArg: manifestArg, explicit820: explicit820, legacyManifest: legacyManifest };
}

function validateManifestEntries(entries, options) {
    var opts = options || {};
    var legacyManifest = !!opts.legacyManifest;
    assert.ok(Array.isArray(entries) && entries.length >= 2, 'Manifest must have PM10 and PM25 entries');
    var pm10Entry = entries.find(function (e) { return e && e.code === 'PM10'; });
    var pm25Entry = entries.find(function (e) { return e && e.code === 'PM25'; });
    assert.ok(pm10Entry && pm25Entry, 'Manifest must include both PM10 and PM25');

    entries.forEach(function (entry) {
        assert.match(String(entry.sha256 || ''), /^[0-9a-f]{64}$/, 'Manifest entry missing 64-hex sha256: ' + entry.file);
        normalizeExpectedStart(entry.expectedStart);
        if (entry.expectedFrames !== undefined) {
            assert.ok(Number.isInteger(entry.expectedFrames) && entry.expectedFrames > 0,
                'expectedFrames must be a positive integer for ' + entry.file + ': ' + entry.expectedFrames);
        } else if (!legacyManifest) {
            assert.fail('Manifest entry missing expectedFrames (pass --legacy-manifest for legacy manifests): ' + entry.file);
        }
        if (entry.expectedEnd !== undefined) {
            assert.ok(/^\d{4}-\d{2}-\d{2} \d{2}:00$/.test(entry.expectedEnd),
                'expectedEnd must be YYYY-MM-DD HH:00: ' + entry.expectedEnd);
        } else if (!legacyManifest) {
            assert.fail('Manifest entry missing expectedEnd (pass --legacy-manifest for legacy manifests): ' + entry.file);
        }
    });
    return { pm10Entry: pm10Entry, pm25Entry: pm25Entry };
}

function normalizePubDate(publication) {
    var match = /^(\d{4}-\d{2}-\d{2}\s+\d{2})/.exec(String(publication || ''));
    assert.ok(match, 'Unsupported publication format: ' + publication);
    return match[1] + ':00';
}

function normalizeExpectedStart(value) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        return value + ' 00:00';
    }
    assert.ok(/^\d{4}-\d{2}-\d{2} \d{2}:00$/.test(value),
        'expectedStart must be YYYY-MM-DD or YYYY-MM-DD HH:00: ' + value);
    return value;
}

function inCoordiBounds(station, coordi) {
    var lon = station.geo[0];
    var lat = station.geo[1];
    return lat >= Number(coordi.bottom_lat) &&
        lat <= Number(coordi.top_lat) &&
        lon >= Number(coordi.left_lon) &&
        lon <= Number(coordi.right_lon);
}

async function run() {
    var getPixels = require('get-pixels');
    var args = parseArgs(process.argv.slice(2));
    if (!args.manifestArg) {
        console.error('Usage: node server/test/offline/airkorea-image-smoke.js [--explicit-820] [--legacy-manifest] <manifest.json>');
        process.exit(2);
    }

    var manifestPath = path.resolve(args.manifestArg);
    var entries = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    var validated = validateManifestEntries(entries, { legacyManifest: args.legacyManifest });
    var pm10Entry = validated.pm10Entry;
    var pm25Entry = validated.pm25Entry;

    var files = {};
    var decodedCounts = {};
    entries.forEach(function (entry) {
        var filePath = path.resolve(path.dirname(manifestPath), entry.file);
        var buf = fs.readFileSync(filePath);
        var digest = crypto.createHash('sha256').update(buf).digest('hex');
        assert.equal(digest, entry.sha256, 'SHA-256 mismatch for ' + entry.file);
        files[entry.url] = buf;
    });

    var env = {};
    Object.keys(process.env).forEach(function (key) {
        if (key.indexOf('AIRKOREA_KOREA_IMAGE_') === 0 && process.env[key] !== undefined) {
            env[key] = process.env[key];
        }
    });
    if (args.explicit820) {
        Object.assign(env, LEGACY_820_ENV);
    }

    var h = harness({
        env: env,
        getPixels: function (url, type, cb) {
            var buf = files[url];
            if (!buf) {
                return cb(new Error('Unexpected GIF URL in smoke (network access forbidden): ' + url));
            }
            getPixels(buf, type, function (err, px) {
                if (!err && px && px.shape) {
                    decodedCounts[url] = px.shape[0];
                }
                cb(err, px);
            });
        }
    });

    var cfg = h.config.image.airkorea_korea_image;
    var coreSet = {};
    CORE_STATIONS.forEach(function (st) { coreSet[st.stationName] = true; });

    var paths = {
        pubDate: normalizePubDate(pm10Entry.publication),
        pm10: pm10Entry.url,
        pm25: pm25Entry.url
    };

    await invoke(h.dust, 'getDustImage', paths);
    var effectiveCoord = (h.dust.imagePixels.PM10 && h.dust.imagePixels.PM10.data && h.dust.imagePixels.PM10.data.legends &&
        h.dust.imagePixels.PM10.data.legends.geometry && h.dust.imagePixels.PM10.data.legends.geometry.geo) || cfg.coordi;
    var activeExtended = EXTENDED_STATIONS.filter(function (st) {
        return inCoordiBounds(st, effectiveCoord);
    });
    var stations = CORE_STATIONS.concat(activeExtended);
    h.hourly.airkoreaDustImageMgr = h.dust;
    await invoke(h.hourly, '_updateHourlyForecast', ['pm10', 'pm25'], stations);

    var gradesObserved = { pm10: {}, pm25: {} };
    var stationSummary = {};

    for (var i = 0; i < stations.length; i++) {
        var st = stations[i];
        var stRows = await invoke(h.hourly, 'getForecast', st.stationName);
        var isCore = !!coreSet[st.stationName];
        stationSummary[st.stationName] = {};

        for (var j = 0; j < 2; j++) {
            var code = j === 0 ? 'pm10' : 'pm25';
            var entry = j === 0 ? pm10Entry : pm25Entry;
            var decoded = decodedCounts[entry.url];
            assert.ok(Number.isInteger(decoded) && decoded > 0, 'Missing decoded frame count for ' + code);
            if (!args.legacyManifest || entry.expectedFrames !== undefined) {
                assert.equal(decoded, entry.expectedFrames,
                    code + ' decoded frames mismatch for ' + entry.file + ': expected ' + entry.expectedFrames + ', got ' + decoded);
            }
            var expectedCount = (!args.legacyManifest || entry.expectedFrames !== undefined) ? entry.expectedFrames : decoded;
            assert.ok(Number.isInteger(expectedCount) && expectedCount > 0,
                'Missing valid frame count for ' + code);
            var expectedStart = normalizeExpectedStart(entry.expectedStart);
            var expectedEnd = entry.expectedEnd || null;
            var series = stRows.filter(function (r) { return r.code === code; });

            if (isCore) {
                assert.equal(series.length, expectedCount,
                    st.stationName + ' ' + code + ' expected ' + expectedCount + ' frames, got ' + series.length);
                assert.equal(series[0].dataTime, expectedStart,
                    st.stationName + ' ' + code + ' start mismatch');
                if (expectedEnd) {
                    assert.equal(series[series.length - 1].dataTime, expectedEnd,
                        st.stationName + ' ' + code + ' end mismatch');
                }
            } else {
                assert.ok(series.length >= Math.max(1, expectedCount - 4),
                    st.stationName + ' ' + code + ' unexpectedly sparse: ' + series.length + '/' + expectedCount);
                assert.ok(series[0].dataTime >= expectedStart,
                    st.stationName + ' ' + code + ' start before expectedStart');
                if (expectedEnd) {
                    assert.ok(series[series.length - 1].dataTime <= expectedEnd,
                        st.stationName + ' ' + code + ' end after expectedEnd');
                }
            }

            var prevTime = '';
            for (var k = 0; k < series.length; k++) {
                var row = series[k];
                assert.ok(Number.isFinite(row.val) && row.val >= 0,
                    st.stationName + ' ' + code + ' invalid val ' + row.val + ' at ' + row.dataTime);
                assert.ok(row.dataTime > prevTime,
                    st.stationName + ' ' + code + ' non-increasing dataTime ' + row.dataTime);
                prevTime = row.dataTime;
                assert.ok(row.date instanceof Date,
                    st.stationName + ' ' + code + ' missing UTC Date instance at ' + row.dataTime);
                var expectedUtc = new Date(row.dataTime.replace(' ', 'T') + ':00+09:00').toISOString();
                assert.equal(row.date.toISOString(), expectedUtc,
                    st.stationName + ' ' + code + ' UTC date mismatch for ' + row.dataTime);
                var grade = AqiConverter.value2grade('airkorea', code, row.val);
                assert.ok(grade >= 1 && grade <= 4,
                    st.stationName + ' ' + code + ' out-of-range grade ' + grade + ' for val=' + row.val);
                gradesObserved[code][String(grade)] = (gradesObserved[code][String(grade)] || 0) + 1;
            }

            stationSummary[st.stationName][code] = {
                count: series.length,
                start: series[0].dataTime,
                end: series[series.length - 1].dataTime,
                minVal: Math.min.apply(null, series.map(function (r) { return r.val; })),
                maxVal: Math.max.apply(null, series.map(function (r) { return r.val; }))
            };
        }
    }

    var report = {
        result: 'PASS',
        manifest: path.basename(manifestPath),
        configuredSize: cfg.size.width + 'x' + cfg.size.height,
        pubDate: paths.pubDate,
        storedRows: h.rows.length,
        stationCount: stations.length,
        timezone: process.env.TZ || Intl.DateTimeFormat().resolvedOptions().timeZone,
        gradesObserved: gradesObserved,
        stations: stationSummary,
        storage: 'isolated memory'
    };
    console.log(JSON.stringify(report, null, 2));
}

module.exports = {
    parseArgs: parseArgs,
    normalizeExpectedStart: normalizeExpectedStart,
    validateManifestEntries: validateManifestEntries,
    run: run
};

if (require.main === module) {
    run().catch(function (err) {
        console.error(err && err.stack ? err.stack : err);
        process.exit(1);
    });
}
