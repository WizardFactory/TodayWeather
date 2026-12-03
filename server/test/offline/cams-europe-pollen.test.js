'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const zlib = require('node:zlib');
const createCams = require('../../lib/pollen/camsEuropeForecast');
const createCoordinateForecast = require('../../lib/pollen/coordinateForecast');

// Gzipped minimal 420x700x193 OM v3 fixture (scale=10, forecast_last_valid_time=1796601600)
// with [0.0, 2.4, 5.1, 0.0, 1.2] at y=315, x=212, t=55..59 (2026-12-03T00Z..04Z).
const OM_FIXTURE_GZ_B64 =
    'H4sIAIqCEWsC/+3QP0oDQRQH4Gw2sVAsBCHrP7C000br5AAhnYXRhMFsILAi6GJn7UU8gAewUNReBBuP4AksddlRsBAv8H3FG968N79iBv20AQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD8r9ve2cuzzsrq2vpGt729O+1kB8PDo5GfAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIA/pEvvN68hfdy/Wqza+Vb2Pbm7fHrrTU/P8uNwXo6LqlyEYjYZl7OTfLnZaiRfSwtx+f5hro77Cd7sVXUrds9xfp3U/W0zvovzl3iOkt/3k1CG6hz06+SPmFPE+SdrlQU5gMQGAA==';

test('gridCell maps the 9 European capitals and rejects out-of-bounds points', () => {
    const capitals = [
        ['AT', 48.2082, 16.3738, 237, 413],
        ['BE', 50.8503, 4.3517, 211, 293],
        ['CH', 47.3769, 8.5417, 246, 335],
        ['DE', 52.52, 13.405, 194, 384],
        ['ES', 40.4168, -3.7038, 315, 212],
        ['FR', 48.8566, 2.3522, 231, 273],
        ['GB', 51.5072, -0.1276, 204, 248],
        ['IE', 53.3498, -6.2603, 186, 187],
        ['PT', 38.7223, -9.1393, 332, 158]
    ];
    for (const [country, lat, lon, expectedY, expectedX] of capitals) {
        assert.equal(createCams.SUPPORTED_COUNTRIES.has(country), true);
        assert.deepEqual(createCams.gridCell(lat, lon), {y: expectedY, x: expectedX}, country);
    }
    assert.equal(createCams.gridCell(28.46, -16.25), null); // Canary Islands
    assert.equal(createCams.gridCell(37.74, -25.67), null); // Western Azores
    assert.equal(createCams.gridCell(35.68, 139.69), null); // Tokyo
    assert.equal(createCams.gridCell(40.71, -74.01), null); // New York
    assert.equal(createCams.timeZoneFor('PT', {lat: 32.65, lon: -16.91}), 'Atlantic/Madeira');
    assert.equal(createCams.timeZoneFor('PT', {lat: 37.74, lon: -24.5}), 'Atlantic/Azores');
    assert.equal(createCams.timeZoneFor('PT', {lat: 38.72, lon: -9.14}), 'Europe/Lisbon');
});

test('local civil-day aggregation shifts UTC rollover, handles 23h/25h DST, and keeps zero distinct from missing', () => {
    assert.equal(createCams.expectedLocalDayHours('2026-03-29', 'Europe/Paris'), 23);
    assert.equal(createCams.expectedLocalDayHours('2026-10-25', 'Europe/Paris'), 25);
    assert.equal(createCams.expectedLocalDayHours('2026-06-16', 'Europe/Paris'), 24);

    // 2026-06-15T23:30Z is already 2026-06-16 01:30 CEST in Paris.
    const startUtc = Date.parse('2026-06-15T22:00:00Z') / 1000;
    const timestamps = Array.from({length: 51}, (_, i) => startUtc + i * 3600);
    const grass = Array(51).fill(0);
    grass[1] = 2.44;
    grass[2] = 2.45;
    const alder = Array(51).fill(NaN); // Missing every hour -> concentration omitted
    const birch = Array(51).fill(0); // Numeric 0 -> concentration: 0 preserved
    const days = createCams.aggregateLocalDays(
        timestamps,
        {ALDER: alder, BIRCH: birch, GRASS: grass},
        'Europe/Paris',
        new Date('2026-06-15T23:30:00Z')
    );
    assert.equal(days.length, 2); // June 16 (24h) and June 17 (24h); trailing partial June 18 excluded
    assert.deepEqual(days.map(d => d.dateLocal), ['2026-06-16', '2026-06-17']);
    assert.equal(days[0].hours, 24);
    assert.deepEqual(days[0].plants.find(p => p.code === 'GRASS'), {code: 'GRASS', concentration: 2.5});
    assert.deepEqual(days[0].plants.find(p => p.code === 'BIRCH'), {code: 'BIRCH', concentration: 0});
    assert.deepEqual(days[0].plants.find(p => p.code === 'ALDER'), {code: 'ALDER'});

    // Fall-back DST day requires all 25 local hours.
    const dstStart = Date.parse('2026-10-24T22:00:00Z') / 1000;
    const dstTimestamps = Array.from({length: 26}, (_, i) => dstStart + i * 3600);
    const dstDays = createCams.aggregateLocalDays(
        dstTimestamps,
        {GRASS: Array(26).fill(1.2)},
        'Europe/Paris',
        new Date('2026-10-25T10:00:00Z')
    );
    assert.equal(dstDays.length, 1);
    assert.equal(dstDays[0].dateLocal, '2026-10-25');
    assert.equal(dstDays[0].hours, 25);

    // Incomplete 24h day when DST has 25 hours is omitted.
    assert.equal(createCams.aggregateLocalDays(
        dstTimestamps.slice(0, 24),
        {GRASS: Array(24).fill(1.2)},
        'Europe/Paris',
        new Date('2026-10-25T10:00:00Z')
    ).length, 0);
});

test('multi-chunk boundary reads concatenate seamlessly and skip unavailable prefix chunk', async () => {
    // 2592 * 193 ≡ 0 (mod 24), so startSec is 23:00Z (00:00 CET in Paris) at chunk 2591 idx 192.
    const startSec = createCams.CHUNK_SECONDS * 2592 - 3600;
    const validTimes = Array.from({length: 49}, (_, i) => new Date((startSec + i * 3600) * 1000).toISOString());
    const refIso = validTimes[0];
    const now = new Date((startSec + 6 * 3600) * 1000);
    const seenReads = [];

    const cams = createCams({
        fetchMeta: async () => ({
            completed: true,
            reference_time: refIso,
            last_modified_time: refIso,
            valid_times: validTimes
        }),
        openReader: async (variable, chunkId) => {
            if (chunkId === 2591 || chunkId === 2592) {
                return {
                    readCellSeries: async (y, x, s, e) => {
                        seenReads.push({variable, chunkId, s, e});
                        const arr = new Float32Array(e - s).fill(0);
                        if (variable === 'grass_pollen' && chunkId === 2591 && 192 >= s && 192 < e) {
                            arr[192 - s] = 7.4;
                        }
                        if (variable === 'grass_pollen' && chunkId === 2592 && s === 0) {
                            arr[0] = 3.2;
                        }
                        return arr;
                    },
                    dispose() {}
                };
            }
            throw new Error('Chunk not mocked');
        }
    });
    const res = await new Promise(resolve => cams.fetch({lat: 48.8566, lon: 2.3522}, 'FR', now, resolve));
    assert.equal(res.outcome, 'ok');
    assert.equal(res.source, 'cams_europe');
    assert.ok(seenReads.some(r => r.chunkId === 2591 && r.s === 190 && r.e === 193));
    assert.ok(seenReads.some(r => r.chunkId === 2592 && r.s === 0 && r.e === 48));
    const grass = res.days[0].plants.find(p => p.code === 'GRASS');
    assert.equal(grass.concentration, 7.4);
    cams.dispose();

    // Unavailable prefix-only chunk (2591 when timestamps begin at 2592:0 / 00:00Z) falls back cleanly.
    const startSec2 = createCams.CHUNK_SECONDS * 2592;
    const validTimes2 = Array.from({length: 48}, (_, i) => new Date((startSec2 + i * 3600) * 1000).toISOString());
    const camsPrefixFallback = createCams({
        fetchMeta: async () => ({
            completed: true,
            reference_time: validTimes2[0],
            last_modified_time: validTimes2[0],
            valid_times: validTimes2
        }),
        openReader: async (variable, chunkId) => {
            if (chunkId === 2591) {
                throw new Error('Prefix chunk missing');
            }
            if (chunkId === 2592) {
                return {
                    readCellSeries: async (y, x, s, e) => {
                        const arr = new Float32Array(e - s).fill(0);
                        if (variable === 'grass_pollen' && s === 0) arr[0] = 4.8;
                        return arr;
                    },
                    dispose() {}
                };
            }
            throw new Error('Chunk not mocked');
        }
    });
    const gb = await new Promise(resolve =>
        camsPrefixFallback.fetch({lat: 51.5072, lon: -0.1276}, 'GB', new Date((startSec2 + 6 * 3600) * 1000), resolve)
    );
    assert.equal(gb.outcome, 'ok');
    assert.equal(gb.days[0].plants.find(p => p.code === 'GRASS').concentration, 4.8);
    camsPrefixFallback.dispose();
});

test('hybrid coordinateForecast avoids Google quota in Europe and falls back cleanly outside bbox or on error', async () => {
    const reserveCalls = [];
    const googleCalls = [];
    const now = new Date('2026-06-15T12:00:00Z');
    let failCams = false;

    const camsEurope = {
        supports: c => createCams.SUPPORTED_COUNTRIES.has(c),
        inBounds: loc => Boolean(createCams.gridCell(loc.lat, loc.lon)),
        fetch(loc, country, _now, cb) {
            if (failCams) return cb({outcome: 'failed', kind: 'transport', reason: 'down'});
            cb({
                outcome: 'ok',
                source: 'cams_europe',
                attribution: createCams.ATTRIBUTION,
                region: country,
                timeZone: 'Europe/Paris',
                unit: 'grains/m3',
                aggregation: 'daily-max',
                referenceTime: '2026-06-15T00:00:00.000Z',
                days: [{dateLocal: '2026-06-15', hours: 24, plants: [{code: 'GRASS', concentration: 3.1}], types: []}]
            });
        }
    };

    const hybrid = createCoordinateForecast({
        camsEurope,
        keyString: {google_key: 'SYNTHETIC_KEY_VALUE'},
        reserve(at, cb) { reserveCalls.push(at); cb(true); },
        axios: {
            get(url) {
                googleCalls.push(url);
                const isJp = url.includes('35.68');
                return Promise.resolve({status: 200, data: {
                    regionCode: isJp ? 'JP' : 'ES',
                    dailyInfo: [{date: {year: 2026, month: 6, day: 15}, pollenTypeInfo: [{code: 'GRASS', indexInfo: {value: 1}}]}]
                }});
            }
        }
    });

    const fr = await new Promise(resolve => hybrid.fetch({lat: 48.8566, lon: 2.3522}, 'FR', now, resolve));
    assert.equal(fr.source, 'cams_europe');
    assert.equal(reserveCalls.length, 0);

    // Out-of-bounds Tenerife (ES) uses Google fallback when Google is enabled.
    const tenerife = await new Promise(resolve => hybrid.fetch({lat: 28.46, lon: -16.25}, 'ES', now, resolve));
    assert.equal(tenerife.source, 'google');
    assert.equal(reserveCalls.length, 1);

    // Non-European Tokyo uses Google.
    const tokyo = await new Promise(resolve => hybrid.fetch({lat: 35.68, lon: 139.69}, 'JP', now, resolve));
    assert.equal(tokyo.source, 'google');
    assert.equal(reserveCalls.length, 2);

    // CAMS failure falls back to Google when Google is enabled.
    failCams = true;
    const madridFallback = await new Promise(resolve => hybrid.fetch({lat: 40.4168, lon: -3.7038}, 'ES', now, resolve));
    assert.equal(madridFallback.source, 'google');
    assert.equal(reserveCalls.length, 3);
    assert.equal(googleCalls.length, 3);

    // CAMS-only mode (Google cap = 0) gates out-of-bounds and non-Europe via supports(country, loc).
    const camsOnly = createCoordinateForecast({camsEurope, keyString: {}});
    assert.equal(camsOnly.supports('FR', {lat: 48.8566, lon: 2.3522}), true);
    assert.equal(camsOnly.supports('ES', {lat: 28.46, lon: -16.25}), false);
    assert.equal(camsOnly.supports('JP', {lat: 35.68, lon: 139.69}), false);
    assert.equal(await new Promise(resolve => camsOnly.fetch({lat: 40.4168, lon: -3.7038}, 'ES', now, resolve)), undefined);
});

test('real @openmeteo/file-reader decodes CAMS OM v3 buffer over HTTP Range requests', async () => {
    const omBuffer = zlib.gunzipSync(Buffer.from(OM_FIXTURE_GZ_B64, 'base64'));
    // Chunk 2585 starts at 2026-11-30T17:00Z; idx 55 is 2026-12-03T00:00Z.
    const t0Ms = Date.parse('2026-12-03T00:00:00Z');
    const validTimes = Array.from({length: 48}, (_, i) => new Date(t0Ms + i * 3600000).toISOString());
    const metaPayload = JSON.stringify({
        completed: true,
        reference_time: '2026-12-03T00:00:00Z',
        last_modified_time: '2026-12-03T11:34:52Z',
        valid_times: validTimes
    });

    const rangeRequests = [];
    const server = http.createServer((req, res) => {
        if (req.url === '/data_spatial/cams_europe/latest.json') {
            res.writeHead(200, {'Content-Type': 'application/json'});
            res.end(metaPayload);
            return;
        }
        if (req.url.endsWith('/chunk_2585.om')) {
            const range = req.headers.range;
            rangeRequests.push({url: req.url, range});
            let start = 0, end = omBuffer.length - 1;
            const suffix = /^bytes=-(\d+)$/.exec(range || '');
            const explicit = /^bytes=(\d+)-(\d+)$/.exec(range || '');
            if (suffix) {
                start = Math.max(0, omBuffer.length - Number(suffix[1]));
            } else if (explicit) {
                start = Number(explicit[1]);
                end = Math.min(omBuffer.length - 1, Number(explicit[2]));
            }
            const slice = omBuffer.subarray(start, end + 1);
            res.writeHead(206, {
                'Content-Range': `bytes ${start}-${end}/${omBuffer.length}`,
                'Content-Length': String(slice.length)
            });
            res.end(slice);
            return;
        }
        res.writeHead(404);
        res.end();
    });

    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    const cams = createCams({
        transport: http,
        s3Base: `http://127.0.0.1:${port}`,
        timeoutMs: 4000
    });
    try {
        const res = await new Promise(resolve =>
            cams.fetch({lat: 40.4168, lon: -3.7038}, 'ES', new Date('2026-12-03T12:00:00Z'), resolve)
        );
        assert.equal(res.outcome, 'ok');
        assert.equal(res.source, 'cams_europe');
        assert.equal(res.timeZone, 'Europe/Madrid');
        assert.equal(res.days[0].dateLocal, '2026-12-03');
        assert.equal(res.days[0].hours, 24);
        assert.equal(res.days[0].plants[0].concentration, 5.1);
        assert.ok(rangeRequests.length >= 6);
    } finally {
        cams.dispose();
        await new Promise(resolve => server.close(resolve));
    }
});
