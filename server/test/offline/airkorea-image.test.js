'use strict';
const fs = require('fs');
const path = require('path');
const test = require('node:test');
const assert = require('node:assert/strict');
const AqiConverter = require('../../lib/aqi.converter');
const layout = require('../../lib/airkoreaImageLayout');
const refiner = require('../../lib/airkoreaLayoutRefiner');
const layoutStore = require('../../lib/airkoreaLayoutStore');
const coastlineData = require('../../lib/airkoreaCoastlineData');
const {LEGACY_820_ENV, LEGACY_830_ENV, pixels, pixels820, pixels830, pixelsUnseen740, imagePath, harness, invoke, pipeline} = require('./airkorea-image-harness');

const DEFAULT_608_AREA = {left: 11, right: 597, top: 42, bottom: 761};
function lccPoint(lat, lon) {
    return layout.projectLcc608(lat, lon, DEFAULT_608_AREA);
}

test('default 608x772 calibration decodes and stores 48 KST hours for both pollutants', async () => {
    const h = harness();
    assert.equal(h.config.image.airkorea_korea_image.size.width, '608');
    assert.equal(h.config.image.airkorea_korea_image.size.height, '772');
    const rows = await pipeline(h);
    assert.equal(rows.length, 96);
    for (const code of ['pm10', 'pm25']) {
        const series = rows.filter(r => r.code === code);
        assert.equal(series[0].dataTime, '2026-12-09 00:00');
        assert.equal(series[47].dataTime, '2026-12-10 23:00');
        assert.equal(series[0].date.toISOString(), '2026-12-08T15:00:00.000Z');
        assert.equal(series[0].pubDate, '2026-12-09 11:00');
        assert.ok(series.every(r => Number.isFinite(r.val) && r.val >= 0));
        assert.equal(AqiConverter.value2grade('airkorea', code, series[0].val), 1);
    }
});

test('continuous 4-segment colormap preserves AirKorea grades across Blue, Green, Yellow, Red', async () => {
    for (const [legendX, expectedGrade, pm10Range, pm25Range] of [
        [354, 1, [0, 30], [0, 15]],
        [383, 1, [0, 30], [0, 15]],
        [384, 2, [31, 80], [16, 35]],
        [398, 2, [31, 80], [16, 35]],
        [444, 2, [31, 80], [16, 35]],
        [445, 3, [81, 150], [36, 75]],
        [505, 3, [81, 150], [36, 75]],
        [506, 4, [151, 320], [76, 200]],
        [567, 4, [151, 320], [76, 200]]
    ]) {
        const h = harness({pixels: pixels({shape: [1, 608, 772, 4], legendX})});
        const rows = await pipeline(h, {pubDate: '2026-12-08 05:00', pm10: imagePath('pm10', '2026/12/08', '05'), pm25: imagePath('pm25', '2026/12/08', '05')});
        const pm10 = rows.find(r => r.code === 'pm10');
        const pm25 = rows.find(r => r.code === 'pm25');
        assert.ok(pm10.val >= pm10Range[0] && pm10.val <= pm10Range[1], 'pm10 x=' + legendX + ' got ' + pm10.val);
        assert.ok(pm25.val >= pm25Range[0] && pm25.val <= pm25Range[1], 'pm25 x=' + legendX + ' got ' + pm25.val);
        assert.equal(AqiConverter.value2grade('airkorea', 'pm10', pm10.val), expectedGrade);
        assert.equal(AqiConverter.value2grade('airkorea', 'pm25', pm25.val), expectedGrade);
    }
});

test('coarse GIF quantization on unused legend segment (2026/12/01/17 style) is accepted', async () => {
    const h = harness({pixels: pixels({shape: [2, 608, 772, 4], coarseUnusedRed: true, legendX: 460})});
    const rows = await pipeline(h);
    assert.equal(rows.length, 4);
    assert.equal(AqiConverter.value2grade('airkorea', 'pm10', rows.find(r => r.code === 'pm10').val), 3);
});

test('NIER LCC geographic projection covers 15 characterized landmarks (RMSE <= 2.5px), Jeju, Ulleungdo, and rejects out-of-bounds coordinates', async () => {
    const observed15 = [
        ['baeknyeongdo_center', 37.947, 124.678, 62.5, 200.5],
        ['ulleungdo_center', 37.501, 130.866, 587.0, 237.0],
        ['deokjeokdo_center', 37.227, 126.134, 185.5, 277.5],
        ['jangsangot_wtip', 38.128, 124.660, 62.0, 182.0],
        ['seoul_center', 37.5665, 126.978, 258.0, 242.0],
        ['taean_mohang', 36.790, 126.120, 184.0, 328.0],
        ['daejeon_center', 36.3504, 127.3845, 294.0, 372.0],
        ['guryongpo_ecoast', 36.020, 129.575, 486.0, 400.0],
        ['daegu_center', 35.8714, 128.6014, 402.0, 420.0],
        ['byeonsan_wtip', 35.630, 126.465, 215.0, 450.0],
        ['gwangju_center', 35.160, 126.851, 248.0, 501.0],
        ['heuksando_center', 34.675, 125.425, 122.5, 554.5],
        ['tsushima_center', 34.417, 129.333, 471.0, 576.5],
        ['iki_island_center', 33.785, 129.720, 509.0, 641.5],
        ['jeju_center', 33.377, 126.544, 223.0, 693.0]
    ];
    let sqSum = 0;
    let maxErr = 0;
    for (const [name, lat, lon, ox, oy] of observed15) {
        const pt = lccPoint(lat, lon);
        const err = Math.hypot(pt.x - ox, pt.y - oy);
        sqSum += err * err;
        if (err > maxErr) maxErr = err;
        assert.ok(err <= 3.0, name + ' error ' + err.toFixed(2) + 'px');
    }
    const rmse = Math.sqrt(sqSum / observed15.length);
    assert.ok(rmse <= 2.5, '15-landmark RMSE expected <= 2.5px, got ' + rmse.toFixed(2));
    assert.ok(maxErr <= 4.0, '15-landmark max error expected <= 4.0px, got ' + maxErr.toFixed(2));

    const sampleStations = [
        ['seoul', 37.5665, 126.978],
        ['daejeon', 36.3504, 127.3845],
        ['busan', 35.1796, 129.0756],
        ['jeju', 33.4996, 126.5312],
        ['ulleungdo', 37.4844, 130.9057],
        ['baeknyeongdo', 37.9675, 124.6305]
    ];
    for (const [name, lat, lon] of sampleStations) {
        const pt = lccPoint(lat, lon);
        const h = harness({
            pixels: pixels({
                shape: [1, 608, 772, 4],
                pixelFn(f, x, y, ch) {
                    if (x >= 339 && x <= 588 && y >= 680 && y <= 751) return undefined;
                    if (x < 11 || x >= 597 || y < 42 || y >= 761) return undefined;
                    return Math.max(Math.abs(x - pt.x), Math.abs(y - pt.y)) <= 2 ? [0, 230, 0][ch] : [117, 184, 231][ch];
                }
            })
        });
        const rows = await pipeline(h, undefined, [{stationName: name, geo: [lon, lat]}]);
        assert.equal(AqiConverter.value2grade('airkorea', 'pm10', rows.filter(r => r.code === 'pm10')[0].val), 2, name + ' must sample green patch at landmark pixel');
    }
    const hOut = harness({pixels: pixels({shape: [1, 608, 772, 4]})});
    await invoke(hOut.dust, 'getDustImage', {pubDate: '2026-12-09 11:00', pm10: imagePath(), pm25: imagePath('pm25')});
    await assert.rejects(invoke(hOut.dust, 'getDustInfo', 37.2422, 131.8647, 'PM10', 'airkorea'), /INVALID_STATION_COORDINATE/);
});

test('wind arrows, dark coastlines, and 1-px AA halos resolve to surrounding clean band without dark-green spikes', async () => {
    const {x: sx, y: sy} = lccPoint(37.5665, 126.978);
    // Bright green (0,230,0) background with dark gray core (51,52,52) at center and AA dark-green halo (8,135,8) at r=1
    // (8,135,8) passes center L_inf<=10 (~75) so only the 8-neighbor dark-overlay check catches it and resolves to clean ~49.
    const h = harness({
        pixels: pixels({
            shape: [2, 608, 772, 4],
            bg: [0, 230, 0],
            overlayAt: {cx: sx, cy: sy, core: [51, 52, 52], halo: [8, 135, 8], rHalo: 1}
        })
    });
    const rows = await pipeline(h);
    const pm10 = rows.filter(r => r.code === 'pm10');
    assert.equal(pm10.length, 2);
    assert.ok(pm10[0].val >= 45 && pm10[0].val <= 55, 'must skip halo and recover clean bright green (~49), got ' + pm10[0].val);
});

test('faint light-gray internal municipal borders do not wipe out clean center pixels', async () => {
    const {x: sx, y: sy} = lccPoint(37.5665, 126.978);
    const h = harness({
        pixels: pixels({
            shape: [1, 608, 772, 4],
            bg: [0, 212, 0],
            pixelFn(f, x, y, ch) {
                // Light-gray municipal gu border at x=sx+1, y=sy (max RGB=208 > 155)
                if (x === sx + 1 && y === sy && x < 339) return [47, 208, 47][ch];
                return undefined;
            }
        })
    });
    const rows = await pipeline(h);
    assert.equal(rows.length, 2);
    assert.equal(AqiConverter.value2grade('airkorea', 'pm10', rows.find(r => r.code === 'pm10').val), 2);
});

test('legend box pixels and fully obscured >6px overlay regions omit row.val cleanly', async () => {
    const {x: sx, y: sy} = lccPoint(37.5665, 126.978);
    const hObscured = harness({
        pixels: pixels({
            shape: [1, 608, 772, 4],
            bg: [0, 230, 0],
            overlayAt: {cx: sx, cy: sy, core: [51, 52, 52], halo: [51, 52, 52], rHalo: 1, radius: 8}
        })
    });
    const rows = await pipeline(hObscured);
    assert.equal(rows.length, 0);

    // Override rectangular coordinate that intentionally lands inside the legend box (338..589 x 679..752)
    const hLegendBox = harness({
        env: {AIRKOREA_KOREA_IMAGE_COORDI_TOP_LAT: '39.0', AIRKOREA_KOREA_IMAGE_COORDI_BOTTOM_LAT: '33.0',
              AIRKOREA_KOREA_IMAGE_COORDI_LEFT_LON: '124.0', AIRKOREA_KOREA_IMAGE_COORDI_RIGHT_LON: '130.0'},
        pixels: pixels({shape: [1, 608, 772, 4]})
    });
    const rowsBox = await pipeline(hLegendBox, undefined, [{stationName: 'in-legend-box', geo: [128.6, 33.4]}]);
    assert.equal(rowsBox.length, 0);
});

test('original-record lookup through the actual hourly job writes and reads both pollutants (608x772)', async () => {
    const h = harness();
    await invoke(h.hourly, 'do', '2026-12-09 11시 발표');
    const rows = await invoke(h.hourly, 'getForecast', 'synthetic-seoul');
    assert.equal(rows.length, 96);
    assert.equal(rows[0].date.toISOString(), '2026-12-08T15:00:00.000Z');
    await invoke(h.hourly, 'do', '2026-12-09 11시 발표');
    assert.equal(h.rows.length, 96, 'already collected publication skips duplicate writes');
});

test('explicit geographic/map calibration is honored on 608x772 and logs rectangular warning only on COORDI_* override', async () => {
    const h = harness({env: {AIRKOREA_KOREA_IMAGE_MAP_LEFT: '20', AIRKOREA_KOREA_IMAGE_COORDI_LEFT_LON: '124.5'}});
    assert.equal(h.parser.getImagePos().left, 20);
    assert.equal(h.parser.getDefaultCoordi().top_left.lon, 124.5);
    const map = await invoke(h.parser, 'getPixelMap', imagePath(), 'image/gif', h.dust.coordinate);
    assert.equal(map.map_width, 577);
    assert.equal(map.map_pixel_distance_width, (131.1222 - 124.5) / 577);
    assert.ok(h.logs.some(l => l.level === 'warn' && l.text.includes('rectangular interpolation')),
        'custom COORDI_* override on 608x772 must emit warn log about rectangular interpolation');

    const hMapOnly = harness({env: {AIRKOREA_KOREA_IMAGE_MAP_LEFT: '20'}});
    await invoke(hMapOnly.parser, 'getPixelMap', imagePath(), 'image/gif', hMapOnly.dust.coordinate);
    assert.ok(!hMapOnly.logs.some(l => l.level === 'warn' && l.text.includes('rectangular interpolation')),
        'MAP_*-only override preserves NIER LCC and must not warn about rectangular interpolation');
});

test('all three characterized sizes (608x772, 820x820, 820x830) auto-match by default while explicit SIZE override locks canvas', async () => {
    const hist2017Paths = {pubDate: '2017-11-08 05:00', pm10: imagePath('pm10', '2017/11/07', '23'), pm25: imagePath('pm25', '2017/11/07', '23')};
    const hAuto820 = harness({pixels: pixels820()});
    const rowsAuto820 = await pipeline(hAuto820);
    assert.equal(rowsAuto820.length, 96);
    assert.equal(rowsAuto820.find(r => r.code === 'pm10').val, 24);

    const hAuto830 = harness({pixels: pixels830()});
    const rowsAuto830 = await pipeline(hAuto830, hist2017Paths);
    assert.equal(rowsAuto830.length, 96);
    assert.equal(rowsAuto830.find(r => r.code === 'pm10').val, 24);

    const hLocked608 = harness({env: {AIRKOREA_KOREA_IMAGE_SIZE_WIDTH: '608', AIRKOREA_KOREA_IMAGE_SIZE_HEIGHT: '772'}, pixels: pixels820()});
    await assert.rejects(pipeline(hLocked608), /INVALID_IMAGE/);
    assert.equal(hLocked608.rows.length, 0);

    const hLocked830 = harness({env: {AIRKOREA_KOREA_IMAGE_SIZE_WIDTH: '608', AIRKOREA_KOREA_IMAGE_SIZE_HEIGHT: '772'}, pixels: pixels830()});
    await assert.rejects(pipeline(hLocked830), /INVALID_IMAGE/);
    assert.equal(hLocked830.rows.length, 0);

    const hExplicit820 = harness({env: LEGACY_820_ENV, pixels: pixels820()});
    const rows820 = await pipeline(hExplicit820);
    assert.equal(rows820.length, 96);
    assert.equal(rows820.find(r => r.code === 'pm10').val, 24);

    const hExplicit830 = harness({env: LEGACY_830_ENV, pixels: pixels830()});
    const rows830 = await pipeline(hExplicit830, hist2017Paths);
    assert.equal(rows830.length, 96);
    assert.equal(rows830.find(r => r.code === 'pm10').val, 24);

    const hBad830 = harness({pixels: pixels830({badLegend: true})});
    await assert.rejects(pipeline(hBad830, hist2017Paths), /INVALID_IMAGE/);
    assert.equal(hBad830.rows.length, 0);
});

for (const [label, options] of [
    ['unknown 609x772 canvas', {pixels: pixels({shape: [48, 609, 772, 4]})}],
    ['explicit 773-height override mismatch', {env: {AIRKOREA_KOREA_IMAGE_SIZE_HEIGHT: '773'}}],
    ['empty animation', {pixels: pixels({shape: [0, 608, 772, 4]})}],
    ['static image', {pixels: pixels({shape: [608, 772, 4]})}],
    ['last frame changed legend', {pixels: pixels({badLegend: true})}],
    ['swapped blue/red legend', {pixels: pixels({swappedLegend: true})}],
    ['shifted legend bar', {pixels: pixels({shiftedLegend: true})}],
    ['missing white legend margin', {pixels: pixels({noWhiteMargin: true})}],
    ['out-of-bounds map', {env: {AIRKOREA_KOREA_IMAGE_MAP_BOTTOM: '900'}}],
    ['degenerate geography', {env: {AIRKOREA_KOREA_IMAGE_COORDI_TOP_LAT: '32'}}]
]) test(label + ' fails before station writes', async () => {
    const h = harness(options);
    await assert.rejects(pipeline(h));
    assert.equal(h.rows.length, 0);
});

test('consecutive INVALID_IMAGE rejections emit alert log and reset after a valid decode', async () => {
    let current = pixels({shape: [48, 609, 772, 4]});
    const h = harness({getPixels(url, type, cb) { cb(null, current); }});
    await assert.rejects(invoke(h.parser, 'getPixelMap', imagePath(), 'image/gif', h.dust.coordinate));
    assert.ok(!h.logs.some(l => l.level === 'error' && l.text.includes('ALERT')));
    await assert.rejects(invoke(h.parser, 'getPixelMap', imagePath(), 'image/gif', h.dust.coordinate));
    assert.ok(h.logs.some(l => l.level === 'error' && l.text.includes('ALERT')));
    assert.ok(h.logs.some(l => l.level === 'error' && l.text.includes('observed=609x772')));
    assert.ok(h.logs.some(l => l.level === 'error' && l.text.includes('configured=608x772')));

    const logsBeforeReset = h.logs.length;
    current = pixels({shape: [1, 608, 772, 4]});
    await invoke(h.parser, 'getPixelMap', imagePath(), 'image/gif', h.dust.coordinate);
    current = pixels({shape: [48, 609, 772, 4]});
    await assert.rejects(invoke(h.parser, 'getPixelMap', imagePath(), 'image/gif', h.dust.coordinate));
    const afterResetAlerts = h.logs.slice(logsBeforeReset).filter(l => l.level === 'error' && l.text.includes('ALERT'));
    assert.equal(afterResetAlerts.length, 0, 'single invalid image after valid decode must not immediately trigger alert');
});

test('unknown pixel colours stay missing instead of becoming a sentinel or zero (and all-unknown maps reject)', async () => {
    const {x: sx, y: sy} = lccPoint(37.5665, 126.978);
    const hLocalUnknown = harness({
        pixels: pixels({
            shape: [1, 608, 772, 4],
            pixelFn(_f, x, y, ch) {
                if (x >= 339 && x <= 588 && y >= 680 && y <= 751) return undefined;
                if (Math.abs(x - sx) <= 7 && Math.abs(y - sy) <= 7) return [0, 0, 0][ch];
                return undefined;
            }
        })
    });
    const rowsLocal = await pipeline(hLocalUnknown);
    assert.equal(rowsLocal.length, 0);

    const hAllUnknown = harness({pixels: pixels({unknown: true})});
    await assert.rejects(
        pipeline(hAllUnknown),
        err => err && err.message === 'INVALID_IMAGE' && err.reason === 'map-legend-coverage-low'
    );
    assert.equal(hAllUnknown.rows.length, 0);
});

test('image cycle, not current clock or later publication, determines dates across month rollover', async () => {
    const h = harness();
    const rows = await pipeline(h, {pubDate: '2026-02-01 05:00', pm10: imagePath('pm10', '2026/01/31'), pm25: imagePath('pm25', '2026/01/31')});
    assert.equal(rows[0].dataTime, '2026-02-01 00:00');
    assert.equal(rows[47].dataTime, '2026-02-02 23:00');
});

for (const code of ['pm10', 'pm25']) {
    const other = code === 'pm10' ? 'pm25' : 'pm10';
    for (const path of [
        imagePath(code, '2026/02/30'),
        imagePath(code).replace('AQF.20261208', 'AQF.20261207'),
        imagePath(code).replace('/23/', '/24/'),
        imagePath(code).replace('/23/', '/12/'),
        imagePath(other),
        'https://www.airkorea.or.kr/dustImage/'
    ]) {
        test('invalid ' + code + ' date/path or pollutant mismatch with valid counterpart does not write: ' + path, async () => {
            const h = harness();
            await assert.rejects(pipeline(h, {pubDate: '2026-12-09 11:00', [code]: path, [other]: imagePath(other)}));
            assert.equal(h.rows.length, 0);
        });
    }
    test('missing ' + code + ' rejects the pair before station writes', async () => {
        const h = harness();
        await assert.rejects(pipeline(h, {pubDate: '2026-12-09 11:00', [other]: imagePath(other)}));
        assert.equal(h.rows.length, 0);
    });
}

for (const [cycle, count, start, end] of [
    ['05', 42, '2026-12-08 06:00', '2026-12-09 23:00'],
    ['11', 36, '2026-12-08 12:00', '2026-12-09 23:00'],
    ['17', 54, '2026-12-08 18:00', '2026-12-10 23:00'],
    ['23', 48, '2026-12-09 00:00', '2026-12-10 23:00'],
    ['05', 1, '2026-12-08 06:00', '2026-12-08 06:00']
]) test('decoded count ' + count + ' controls extraction for cycle ' + cycle, async () => {
    const h = harness({pixels: pixels({shape: [count, 608, 772, 4]})});
    const rows = await pipeline(h, {pubDate: '2026-12-08 23:00', pm10: imagePath('pm10', '2026/12/08', cycle), pm25: imagePath('pm25', '2026/12/08', cycle)});
    for (const code of ['pm10', 'pm25']) {
        const series = rows.filter(r => r.code === code);
        assert.equal(series.length, count);
        assert.equal(series[0].dataTime, start);
        assert.equal(series[count - 1].dataTime, end);
        assert.equal(series[0].date.toISOString(), new Date(start.replace(' ', 'T') + ':00+09:00').toISOString());
    }
});

test('pollutants keep independent decoded lengths and start dates', async () => {
    const h = harness({getPixels(url, type, cb) { cb(null, pixels({shape: [url.includes('PM2P5') ? 54 : 36, 608, 772, 4]})); }});
    const rows = await pipeline(h, {pubDate: '2026-12-08 17:00', pm10: imagePath('pm10', '2026/12/08', '11'), pm25: imagePath('pm25', '2026/12/08', '17')});
    const pm10 = rows.filter(r => r.code === 'pm10'), pm25 = rows.filter(r => r.code === 'pm25');
    assert.equal(pm10.length, 36);
    assert.equal(pm25.length, 54);
    assert.equal(pm10[0].dataTime, '2026-12-08 12:00');
    assert.equal(pm25[0].dataTime, '2026-12-08 18:00');
    assert.equal(pm25[53].dataTime, '2026-12-10 23:00');
});

test('six-hour-cycle arithmetic handles leap day and year rollover', () => {
    const layout = require('../../lib/airkoreaImageLayout');
    for (const [day, cycle, wanted] of [['2028/02/29', '17', '2028-02-29T18:00:00.000Z'], ['2026/12/31', '23', '2027-01-01T00:00:00.000Z']]) {
        assert.equal(new Date(layout.frameStart(imagePath('pm10', day, cycle), 'PM10')).toISOString(), wanted);
    }
});

for (const count of [-1, 1.5, NaN]) test('invalid frame count ' + count + ' fails before writes', async () => {
    const h = harness({pixels: pixels({shape: [count, 608, 772, 4]})});
    await assert.rejects(pipeline(h));
    assert.equal(h.rows.length, 0);
});

test('every decoded frame legend is validated including new final frame on 608x772', async () => {
    const p = pixels({shape: [54, 608, 772, 4], badLegend: true});
    const h = harness({pixels: p});
    await assert.rejects(pipeline(h, {pubDate: '2026-12-08 17:00', pm10: imagePath('pm10', '2026/12/08', '17'), pm25: imagePath('pm25', '2026/12/08', '17')}));
    assert.equal(h.rows.length, 0);
});

test('legacy 820x820 palette boundary delta7 vs delta8 and station rounding checks are retained', async () => {
    for (const delta of [6, 7, 8]) {
        const p = pixels820({band: 11});
        const orig = p.get;
        p.get = (f, x, y, c) => {
            const legend = x === 680 && y === Math.floor(74 + 11.5 * 701 / 36);
            if (c < 2 && (legend || x !== 680)) return 100 + delta;
            return orig(f, x, y, c);
        };
        const h = harness({env: LEGACY_820_ENV, pixels: p});
        if (delta < 8) assert.equal((await pipeline(h))[0].val, 143);
        else { await assert.rejects(pipeline(h)); assert.equal(h.rows.length, 0); }
    }
    const pBetween = pixels820();
    const origBetween = pBetween.get;
    pBetween.get = (f, x, y, c) => c === 3 || x === 680 ? origBetween(f, x, y, c) : [0, 128, 0][c];
    const hBetween = harness({env: LEGACY_820_ENV, pixels: pBetween});
    assert.equal((await pipeline(hBetween)).length, 0);
});

test('non-byte RGB channels and corrupted solid/flat legend interiors fail before writes', async () => {
    for (const [label, fn] of [
        ['margin-nan', (f, x, y, c) => (x === 360 && y === 711 && c === 0 ? NaN : undefined)],
        ['bar-oob', (f, x, y, c) => (x === 360 && y === 720 && c === 1 ? 256 : undefined)],
        ['yellow-solid-dark-last-frame', (f, x, y, c) => (f === 1 && x >= 449 && x <= 501 && y >= 714 && y <= 726 ? [10, 10, 0][c] : undefined)],
        ['yellow-flat-mid-last-frame', (f, x, y, c) => (f === 1 && x >= 449 && x <= 501 && y >= 714 && y <= 726 ? [170, 170, 0][c] : undefined)],
        ['red-solid-31col-last-frame', (f, x, y, c) => (f === 1 && x >= 522 && x <= 552 && y >= 714 && y <= 726 ? [225, 19, 23][c] : undefined)],
        ['red-stepped-30col-last-frame', (f, x, y, c) => {
            if (f !== 1 || y < 714 || y > 726) return undefined;
            if (x === 522) return [220, 33, 12][c];
            if (x >= 523 && x <= 536) return [220, 25, 12][c];
            if (x >= 537 && x <= 552) return [220, 17, 12][c];
            return undefined;
        }]
    ]) {
        const h = harness({pixels: pixels({shape: [2, 608, 772, 4], pixelFn: fn})});
        await assert.rejects(pipeline(h), /INVALID_IMAGE/, label);
        assert.equal(h.rows.length, 0, label);
    }
});

test('non-decimal or exponential geometry overrides fail validation consistently before writes', async () => {
    for (const [label, env] of [
        ['exp-map-right', {AIRKOREA_KOREA_IMAGE_MAP_RIGHT: '6e2'}],
        ['suffix-map-right', {AIRKOREA_KOREA_IMAGE_MAP_RIGHT: '597px'}],
        ['exp-coordi-lon', {AIRKOREA_KOREA_IMAGE_COORDI_RIGHT_LON: '1.31e2'}]
    ]) {
        const h = harness({env});
        await assert.rejects(pipeline(h), /INVALID_IMAGE/, label);
        assert.equal(h.rows.length, 0, label);
    }
});

test('paired getDustImage tracks consecutive failures per stream across mixed PM10-ok/PM25-bad and path failures', async () => {
    let pm25Bad = true;
    const good = pixels({shape: [1, 608, 772, 4]});
    const bad = pixels({shape: [48, 609, 772, 4]});
    const h = harness({
        getPixels(url, type, cb) {
            cb(null, pm25Bad && url.includes('PM2P5') ? bad : good);
        }
    });
    const pair = {pubDate: '2026-12-09 11:00', pm10: imagePath('pm10'), pm25: imagePath('pm25')};

    await assert.rejects(invoke(h.dust, 'getDustImage', pair), /INVALID_IMAGE/);
    assert.ok(!h.logs.some(l => l.level === 'error' && l.text.includes('ALERT')), '1st mixed failure must not alert');

    await assert.rejects(invoke(h.dust, 'getDustImage', pair), /INVALID_IMAGE/);
    assert.ok(h.logs.some(l => l.level === 'error' && l.text.includes('ALERT')), '2nd consecutive PM25 failure must alert even when PM10 succeeded');

    const logsBeforeReset = h.logs.length;
    pm25Bad = false;
    await invoke(h.dust, 'getDustImage', pair);
    pm25Bad = true;
    await assert.rejects(invoke(h.dust, 'getDustImage', pair), /INVALID_IMAGE/);
    assert.equal(h.logs.slice(logsBeforeReset).filter(l => l.level === 'error' && l.text.includes('ALERT')).length, 0,
        'valid pair must reset per-stream alert counter');

    pm25Bad = false;
    await invoke(h.dust, 'getDustImage', pair);
    const logsBeforePathFail = h.logs.length;
    const badPathPair = {pubDate: '2026-12-09 11:00', pm10: imagePath('pm10'), pm25: imagePath('pm10')};
    await assert.rejects(invoke(h.dust, 'getDustImage', badPathPair), /INVALID_IMAGE/);
    assert.equal(h.logs.slice(logsBeforePathFail).filter(l => l.level === 'error' && l.text.includes('ALERT')).length, 0);
    await assert.rejects(invoke(h.dust, 'getDustImage', badPathPair), /INVALID_IMAGE/);
    assert.ok(h.logs.slice(logsBeforePathFail).some(l => l.level === 'error' && l.text.includes('ALERT')),
        'repeated invalid path/pollutant mismatch in getDustImage must emit consecutive ALERT');
    pm25Bad = false;
    await invoke(h.dust, 'getDustImage', pair);
    const logsAfterPathReset = h.logs.length;
    await assert.rejects(invoke(h.dust, 'getDustImage', badPathPair), /INVALID_IMAGE/);
    assert.equal(h.logs.slice(logsAfterPathReset).filter(l => l.level === 'error' && l.text.includes('ALERT')).length, 0,
        'valid pair resets path failure counter');
});

test('scheduled per-cycle new Hourly().do() persists per-stream alerts, reset, and one-time rect warning', async () => {
    const cycles = [
        ['2026-12-09 05시 발표', '2026/12/09', '05'],
        ['2026-12-09 11시 발표', '2026/12/09', '11'],
        ['2026-12-09 17시 발표', '2026/12/09', '17'],
        ['2026-12-09 23시 발표', '2026/12/09', '23']
    ];
    function makeOriginal() {
        const list = [];
        for (const [dataTime, day, hour] of cycles) {
            for (const code of ['PM10', 'PM25']) {
                const urls = [];
                urls[code === 'PM10' ? 6 : 7] = imagePath(code.toLowerCase(), day, hour);
                list.push({dataTime, informCode: code, imageUrl: urls});
            }
        }
        return list;
    }

    const good = pixels({shape: [1, 608, 772, 4]});
    const bad = pixels({shape: [48, 609, 772, 4]});
    let mode = 'pm25-bad';
    const hMixed = harness({
        original: makeOriginal(),
        getPixels(url, type, cb) {
            if (mode === 'pm25-bad' && url.includes('PM2P5')) return cb(null, bad);
            return cb(null, good);
        }
    });

    await assert.rejects(invoke(new hMixed.Hourly(), 'do', cycles[0][0]), /INVALID_IMAGE/);
    assert.equal(hMixed.logs.filter(l => l.level === 'error' && l.text.includes('ALERT')).length, 0,
        '1st Hourly().do() PM25 failure must not alert');

    const beforeCycle2 = hMixed.logs.length;
    await assert.rejects(invoke(new hMixed.Hourly(), 'do', cycles[1][0]), /INVALID_IMAGE/);
    assert.ok(hMixed.logs.slice(beforeCycle2).some(l => l.level === 'error' && l.text.includes('ALERT') && l.text.includes('stream=PM25')),
        '2nd Hourly().do() PM25 failure must ALERT across fresh controller/parser instances');
    assert.equal(hMixed.rows.length, 0);

    mode = 'both-ok';
    await invoke(new hMixed.Hourly(), 'do', cycles[2][0]);
    assert.equal(hMixed.rows.length, 2);

    const beforeCycle4 = hMixed.logs.length;
    mode = 'pm25-bad';
    await assert.rejects(invoke(new hMixed.Hourly(), 'do', cycles[3][0]), /INVALID_IMAGE/);
    const cycle4Logs = hMixed.logs.slice(beforeCycle4);
    assert.equal(cycle4Logs.filter(l => l.level === 'error' && l.text.includes('ALERT')).length, 0,
        'valid Hourly().do() cycle must reset PM25 failure counter');
    assert.ok(cycle4Logs.some(l => l.level === 'error' && l.text.includes('stream=PM25') && l.text.includes('consecutive=1')));

    const hBoth = harness({
        original: makeOriginal(),
        getPixels(url, type, cb) { cb(null, bad); }
    });
    await assert.rejects(invoke(new hBoth.Hourly(), 'do', cycles[0][0]), /INVALID_IMAGE/);
    assert.equal(hBoth.logs.filter(l => l.level === 'error' && l.text.includes('ALERT')).length, 0);
    const beforeBoth2 = hBoth.logs.length;
    await assert.rejects(invoke(new hBoth.Hourly(), 'do', cycles[1][0]), /INVALID_IMAGE/);
    const both2Logs = hBoth.logs.slice(beforeBoth2);
    assert.ok(both2Logs.some(l => l.level === 'error' && l.text.includes('ALERT') && l.text.includes('stream=PM10')),
        '2nd Hourly().do() must alert for PM10');
    assert.ok(both2Logs.some(l => l.level === 'error' && l.text.includes('ALERT') && l.text.includes('stream=PM25')),
        '2nd Hourly().do() must alert for PM25');

    const hWarn = harness({
        env: {AIRKOREA_KOREA_IMAGE_COORDI_TOP_LAT: '39.5'},
        original: makeOriginal(),
        pixels: good
    });
    await invoke(new hWarn.Hourly(), 'do', cycles[0][0]);
    await invoke(new hWarn.Hourly(), 'do', cycles[1][0]);
    const rectWarns = hWarn.logs.filter(l => l.level === 'warn' && l.text.includes('608x772 using rectangular interpolation'));
    assert.equal(rectWarns.length, 1, 'custom COORDI_* rect fallback warning must log once per worker across Hourly().do() cycles');
});

test('getDustImage and Hourly().do() record diagnostics and alerts for both PM10 and PM25 when both paths fail', async () => {
    const cycles = [
        ['2026-12-09 05시 발표'],
        ['2026-12-09 11시 발표']
    ];
    const h = harness({
        original: [
            {dataTime: cycles[0][0], informCode: 'PM10', imageUrl: []},
            {dataTime: cycles[0][0], informCode: 'PM25', imageUrl: []},
            {dataTime: cycles[1][0], informCode: 'PM10', imageUrl: []},
            {dataTime: cycles[1][0], informCode: 'PM25', imageUrl: []}
        ]
    });
    const badPair = {pubDate: '2026-12-09 05:00', pm10: undefined, pm25: undefined};

    await assert.rejects(invoke(h.dust, 'getDustImage', badPair), /INVALID_IMAGE/);
    assert.ok(h.logs.some(l => l.level === 'error' && l.text.includes('stream=PM10') && l.text.includes('consecutive=1')),
        '1st dual missing path must log PM10');
    assert.ok(h.logs.some(l => l.level === 'error' && l.text.includes('stream=PM25') && l.text.includes('consecutive=1')),
        '1st dual missing path must also log PM25');
    assert.equal(h.logs.filter(l => l.level === 'error' && l.text.includes('ALERT')).length, 0);

    const beforeSecond = h.logs.length;
    await assert.rejects(invoke(new h.Hourly(), 'do', cycles[1][0]), /INVALID_IMAGE/);
    const secondLogs = h.logs.slice(beforeSecond);
    assert.ok(secondLogs.some(l => l.level === 'error' && l.text.includes('ALERT') && l.text.includes('stream=PM10')),
        '2nd dual missing path must ALERT for PM10');
    assert.ok(secondLogs.some(l => l.level === 'error' && l.text.includes('ALERT') && l.text.includes('stream=PM25')),
        '2nd dual missing path must also ALERT for PM25');
});

test('airkorea-image-smoke requires expectedFrames and expectedEnd by default with explicit --legacy-manifest opt-in', () => {
    const smokeSrc = fs.readFileSync(path.join(__dirname, 'airkorea-image-smoke.js'), 'utf8');
    assert.ok(smokeSrc.includes('validateManifestEntries'),
        'airkorea-image-smoke.js must export validateManifestEntries without CLI exit on require');
    const smoke = require('./airkorea-image-smoke');
    assert.equal(typeof smoke.validateManifestEntries, 'function');

    const baseSha = 'a'.repeat(64);
    const valid = [
        {code: 'PM10', file: 'p10.gif', url: imagePath('pm10'), publication: '2026-12-08 23시 발표', sha256: baseSha, expectedFrames: 48, expectedStart: '2026-12-09 00:00', expectedEnd: '2026-12-10 23:00'},
        {code: 'PM25', file: 'p25.gif', url: imagePath('pm25'), publication: '2026-12-08 23시 발표', sha256: baseSha, expectedFrames: 48, expectedStart: '2026-12-09 00:00', expectedEnd: '2026-12-10 23:00'}
    ];
    assert.doesNotThrow(() => smoke.validateManifestEntries(valid, {legacyManifest: false}));

    const missingSha = valid.map(e => { const c = Object.assign({}, e); delete c.sha256; return c; });
    assert.throws(() => smoke.validateManifestEntries(missingSha, {legacyManifest: false}), /sha256/);
    assert.throws(() => smoke.validateManifestEntries(missingSha, {legacyManifest: true}), /sha256/);

    const missingFrames = valid.map(e => { const c = Object.assign({}, e); delete c.expectedFrames; return c; });
    assert.throws(() => smoke.validateManifestEntries(missingFrames, {legacyManifest: false}), /expectedFrames/);
    assert.doesNotThrow(() => smoke.validateManifestEntries(missingFrames, {legacyManifest: true}));

    for (const badVal of ['48', 0, -1, 48.5]) {
        const badFrames = valid.map(e => Object.assign({}, e, {expectedFrames: badVal}));
        assert.throws(() => smoke.validateManifestEntries(badFrames, {legacyManifest: false}), /expectedFrames/);
        assert.throws(() => smoke.validateManifestEntries(badFrames, {legacyManifest: true}), /expectedFrames/);
    }

    const missingEnd = valid.map(e => { const c = Object.assign({}, e); delete c.expectedEnd; return c; });
    assert.throws(() => smoke.validateManifestEntries(missingEnd, {legacyManifest: false}), /expectedEnd/);
    assert.doesNotThrow(() => smoke.validateManifestEntries(missingEnd, {legacyManifest: true}));
});

test('malformed coordi override (top_lat="bad") rejects with invalid-geometry and writes 0 rows', async () => {
    const h = harness({
        pixels: pixels({shape: [2, 608, 772, 4]}),
        config: {
            coordi: {top_lat: 'bad', bottom_lat: '32.6479', left_lon: '124.0217', right_lon: '131.1222'}
        }
    });
    const err = await invoke(h.parser, 'getPixelMap', imagePath(), 'image/gif', h.dust.coordinate).then(() => null, e => e);
    assert.ok(err && err.message === 'INVALID_IMAGE' && err.reason === 'invalid-geometry', 'got ' + (err && err.reason));
    await assert.rejects(pipeline(h), /INVALID_IMAGE/);
    assert.equal(h.rows.length, 0);
});

test('unlocked MAP_LEFT or COORDI override rejects auto-matched 820 canvases but allows matching 608x772', async () => {
    const hMap820 = harness({
        env: {AIRKOREA_KOREA_IMAGE_MAP_LEFT: '11'},
        pixels: pixels820()
    });
    const errMap = await invoke(hMap820.parser, 'getPixelMap', imagePath(), 'image/gif', hMap820.dust.coordinate).then(() => null, e => e);
    assert.ok(errMap && errMap.reason === 'geometry-override-size-mismatch', 'expected geometry-override-size-mismatch, got ' + (errMap && errMap.reason));
    await assert.rejects(pipeline(hMap820), /INVALID_IMAGE/);
    assert.equal(hMap820.rows.length, 0);

    const hCoordi830 = harness({
        env: {AIRKOREA_KOREA_IMAGE_COORDI_TOP_LAT: '39.5'},
        pixels: pixels830()
    });
    const errCoordi = await invoke(hCoordi830.parser, 'getPixelMap', imagePath(), 'image/gif', hCoordi830.dust.coordinate).then(() => null, e => e);
    assert.ok(errCoordi && errCoordi.reason === 'geometry-override-size-mismatch', 'expected geometry-override-size-mismatch, got ' + (errCoordi && errCoordi.reason));
    await assert.rejects(pipeline(hCoordi830), /INVALID_IMAGE/);
    assert.equal(hCoordi830.rows.length, 0);

    const hMatch608 = harness({
        env: {AIRKOREA_KOREA_IMAGE_MAP_LEFT: '15'},
        pixels: pixels({shape: [2, 608, 772, 4]})
    });
    const map608 = await invoke(hMatch608.parser, 'getPixelMap', imagePath(), 'image/gif', hMatch608.dust.coordinate);
    assert.equal(map608.map_area.left, 15);
});

test('downstream synchronous throw inside getPixelMap callback does not double-invoke callback or log false invalid-layout', async () => {
    const h = harness({pixels: pixels({shape: [2, 608, 772, 4]})});
    const calls = [];
    let escaped = null;
    await new Promise((resolve) => {
        try {
            h.parser.getPixelMap(imagePath(), 'image/gif', h.dust.coordinate, function (err, map) {
                calls.push(err ? ('err:' + (err.reason || err.message)) : ('ok:' + map.layout));
                if (!err) throw new Error('downstream consumer threw');
            });
        } catch (e) {
            escaped = e;
        }
        setTimeout(resolve, 20);
    });
    assert.equal(calls.length, 1, 'callback must fire exactly once, got ' + JSON.stringify(calls));
    assert.ok(escaped && escaped.message === 'downstream consumer threw');
    assert.equal(h.logs.filter(l => l.text.includes('Unsupported AirKorea image layout') || l.text.includes('ALERT')).length, 0);
});

test('canonical JSON seed profiles (608x772, 820x820, 820x830) validate structure and keep PROFILES / projectLcc608 parity', () => {
    for (const id of ['608x772', '820x820', '820x830']) {
        const seed = layout.SEED_PROFILES[id];
        assert.ok(seed, 'Missing seed profile for ' + id);
        assert.equal(refiner.validateProfileStructure(seed), true);
        assert.equal(seed.schemaVersion, 1);
        assert.equal(seed.source, 'builtin');
        assert.equal(layout.PROFILES[id].width, seed.canvas.width);
        assert.equal(layout.PROFILES[id].height, seed.canvas.height);
        assert.deepEqual(layout.PROFILES[id].defaultMap, seed.mapArea);
    }
    const seoulViaLcc608 = layout.projectLcc608(37.5665, 126.978, DEFAULT_608_AREA);
    const seoulViaNier = coastlineData.projectNierLcc(37.5665, 126.978, DEFAULT_608_AREA, layout.SEED_PROFILES['608x772'].projection.lcc);
    assert.deepEqual(seoulViaLcc608, seoulViaNier);
});

test('unified JSON engine validates and decodes unseen 760x840 discrete-band layout from JSON without code changes', () => {
    const base820 = layout.SEED_PROFILES['820x820'];
    const width = 760, height = 840;
    const mapArea = {left: 44, right: 630, top: 68, bottom: 787};
    const mw = mapArea.right - mapArea.left, mh = mapArea.bottom - mapArea.top;
    const coastSet = new Set();
    for (const [nx, ny] of coastlineData.MAINLAND_POINTS.concat(coastlineData.JEJU_POINTS)) {
        const cx = mapArea.left + Math.round(nx * mw);
        const cy = mapArea.top + Math.round(ny * mh);
        for (let dx = -1; dx <= 1; dx++) {
            for (let dy = -1; dy <= 1; dy++) {
                coastSet.add((cy + dy) * width + (cx + dx));
            }
        }
    }

    const start = 90, span = 648;
    const bandCount = base820.legend.bands.length;
    function makeDiscrete760(corruptLastBand) {
        return {
            shape: [2, width, height, 4],
            get(f, x, y, c) {
                if (c === 3) return 255;
                if (x >= 672 && x <= 690 && y >= start && y < start + span) {
                    const bi = Math.min(bandCount - 1, Math.floor((y - start) * bandCount / span));
                    if (corruptLastBand && f === 1 && bi === 10) return 255;
                    return base820.legend.bands[bi].rgb[c];
                }
                if (x < mapArea.left || x >= mapArea.right || y < mapArea.top || y >= mapArea.bottom) {
                    if (x >= mapArea.left - 1 && x <= mapArea.right && y >= mapArea.top - 1 && y <= mapArea.bottom) {
                        return [45, 45, 45][c];
                    }
                    return 255;
                }
                if (coastSet.has(y * width + x)) return [42, 42, 42][c];
                // Shade Seoul region with band 21 ([0,118,0] -> PM10 75, PM25 33)
                return base820.legend.bands[21].rgb[c];
            }
        };
    }

    const coordi760 = coastlineData.invertNierLccApproxCoordi({sx: 1, sy: 1, dxNorm: 0, dyNorm: 0});
    const discreteProfile = {
        schemaVersion: 1,
        profileId: '760x840-discrete',
        source: 'llm-calibrated',
        provider: {name: 'mock', model: 'mock-1', calibratedAt: '2026-12-09T00:00:00.000Z'},
        canvas: {width, height},
        pollutant: 'ANY',
        mapArea,
        projection: {kind: 'rect', lcc: null, coordi: coordi760},
        legend: {
            orientation: 'vertical',
            direction: 'high_to_low',
            style: 'discrete',
            bar: {xStart: 676, xEnd: 686, yStart: start, yEnd: start + span - 1},
            bandSampling: {axis: 'vertical', start, span, xStart: 676, xEnd: 686, halfWindow: 2},
            exclusionBox: null,
            segments: [
                {hue: 'red', gradeIndex: 3, posStart: 99, posEnd: 279, maxFlatRun: 18, distinctLevels: 11},
                {hue: 'yellow', gradeIndex: 2, posStart: 297, posEnd: 459, maxFlatRun: 18, distinctLevels: 10},
                {hue: 'green', gradeIndex: 1, posStart: 477, posEnd: 639, maxFlatRun: 18, distinctLevels: 10},
                {hue: 'blue', gradeIndex: 0, posStart: 657, posEnd: 729, maxFlatRun: 18, distinctLevels: 5}
            ],
            ticks: base820.legend.ticks,
            bounds: base820.legend.bounds,
            bands: base820.legend.bands
        },
        overlayFilter: {enabled: false, maxSearchRadius: 3, haloNeighborDarkMax: 155, curveTolerance: 16},
        verification: {frameCount: 2, firstFrameKst: null, lastFrameKst: null, coastlineScore: 0.95, jejuScore: 1, mapLegendCoverage: 0.85, legendFramesVerified: 2}
    };

    const h = harness();
    const cfg = h.config.image.airkorea_korea_image;
    const pxGood = makeDiscrete760(false);
    const legends = layout.validate(pxGood, cfg, {dynamicProfile: discreteProfile, streamType: 'PM10'});
    assert.equal(legends.profile, '760x840-discrete');
    const g = legends.geometry.geo;
    const coord = {
        top_left: {lat: g.top_lat, lon: g.left_lon},
        top_right: {lat: g.top_lat, lon: g.right_lon},
        bottom_left: {lat: g.bottom_lat, lon: g.left_lon},
        bottom_right: {lat: g.bottom_lat, lon: g.right_lon}
    };
    const fakeMap = {
        image_count: 2,
        image_width: width,
        image_height: height,
        map_width: mapArea.right - mapArea.left,
        map_height: mapArea.bottom - mapArea.top,
        map_pixel_distance_width: (g.right_lon - g.left_lon) / (mapArea.right - mapArea.left),
        map_pixel_distance_height: (g.top_lat - g.bottom_lat) / (mapArea.bottom - mapArea.top),
        map_area: mapArea,
        coordinate: coord,
        pixels: pxGood,
        legends,
        sourcePath: imagePath('pm10')
    };
    const rows = layout.station(fakeMap, coord, 37.5665, 126.978, 'PM10');
    assert.equal(rows.length, 2);
    assert.equal(rows[0].val, 75);

    const pxBad = makeDiscrete760(true);
    assert.throws(() => layout.validate(pxBad, cfg, {dynamicProfile: discreteProfile, streamType: 'PM10'}),
        err => err && err.message === 'INVALID_IMAGE' && err.reason === 'legend-band-mismatch');
});

test('R7-03: last-frame blank map with intact legend rejects fail-closed with 0 station rows in both refineAndVerify and getDustImage', async () => {
    const os = require('os');
    const cachePath = path.join(os.tmpdir(), 'tw-r703-cache-' + process.pid + '-' + Date.now() + '.json');
    try {
        const pxGood = pixelsUnseen740({shape: [4, 740, 890, 4]});
        const pxBlankLastMap = pixelsUnseen740({
            shape: [4, 740, 890, 4],
            pixelFn(f) {
                return f === 3 ? 255 : undefined;
            }
        });
        const proposal = {
            canvas_width: 740,
            canvas_height: 890,
            pollutant: 'PM10',
            first_frame_timestamp_kst: '2026. 12. 09. 00:00 KST',
            last_frame_timestamp_kst: '2026. 12. 09. 03:00 KST',
            legend_orientation: 'horizontal',
            legend_direction: 'low_to_high',
            legend_style: 'continuous',
            legend_tick_numbers: [0, 31, 81, 151, 320],
            legend_bar_bbox_px: [430, 806, 643, 820],
            legend_box_bbox_px: [414, 774, 665, 846],
            map_bbox_px: [44, 68, 696, 856],
            has_overlays: true
        };
        assert.throws(
            () => refiner.refineAndVerify(pxBlankLastMap, proposal, {streamType: 'PM10'}),
            err => err && err.message === 'INVALID_IMAGE' && err.reason === 'map-legend-coverage-low'
        );

        const validCal10 = refiner.refineAndVerify(pxGood, proposal, {streamType: 'PM10'});
        const validCal25 = refiner.refineAndVerify(pxGood, Object.assign({}, proposal, {
            pollutant: 'PM2.5',
            legend_tick_numbers: [0, 16, 36, 76, 200]
        }), {streamType: 'PM25'});
        layoutStore.saveLocalCachedProfile(validCal10.profile, 'PM10', {llm: {cachePath}});
        layoutStore.saveLocalCachedProfile(validCal25.profile, 'PM25', {llm: {cachePath}});

        const h = harness({
            env: {AIRKOREA_LAYOUT_CACHE_PATH: cachePath},
            pixels: pxBlankLastMap
        });
        await assert.rejects(
            pipeline(h),
            err => err && err.message === 'INVALID_IMAGE' && err.reason === 'map-legend-coverage-low'
        );
        assert.equal(h.rows.length, 0, 'corrupted final frame map must store 0 rows');
    } finally {
        try { if (fs.existsSync(cachePath)) fs.unlinkSync(cachePath); } catch (_e) {}
    }
});

test('R8-04: canonical seed paths reject last-frame blank map with intact legend and write 0 partial rows across 608x772/820x820/820x830', async () => {
    const good608 = pixels({shape: [4, 608, 772, 4]});
    const badLastMap608 = pixels({
        shape: [4, 608, 772, 4],
        pixelFn(f, x, y) {
            if (f !== 3) return undefined;
            if (x >= 339 && x <= 588 && y >= 680 && y <= 751) return undefined;
            if (x >= 11 && x < 597 && y >= 42 && y < 761) return 255;
            return undefined;
        }
    });
    const hPair = harness({
        getPixels(url, _type, cb) {
            cb(null, String(url).includes('PM2P5') ? good608 : badLastMap608);
        }
    });
    await assert.rejects(
        pipeline(hPair),
        err => err && err.message === 'INVALID_IMAGE' && err.reason === 'map-legend-coverage-low'
    );
    assert.equal(hPair.rows.length, 0, '608x772 seed path must reject with 0 partial rows when final frame map is blank');

    const cfgDefault = hPair.config.image.airkorea_korea_image;
    const base820 = pixels820({shape: [4, 820, 820, 4]});
    const badLast820 = {
        shape: base820.shape,
        get(f, x, y, c) {
            if (f === 3 && c < 3 && x >= 77 && x < 663 && y >= 75 && y < 794) return 255;
            return base820.get(f, x, y, c);
        }
    };
    assert.throws(
        () => layout.validate(badLast820, cfgDefault, {streamType: 'PM10'}),
        err => err && err.message === 'INVALID_IMAGE' && err.reason === 'map-legend-coverage-low'
    );

    const base830 = pixels830({shape: [4, 820, 830, 4]});
    const badLast830 = {
        shape: base830.shape,
        get(f, x, y, c) {
            if (f === 3 && c < 3 && x >= 77 && x < 663 && y >= 80 && y < 798) return 255;
            return base830.get(f, x, y, c);
        }
    };
    assert.throws(
        () => layout.validate(badLast830, cfgDefault, {streamType: 'PM10'}),
        err => err && err.message === 'INVALID_IMAGE' && err.reason === 'map-legend-coverage-low'
    );
});

test('R10-01: 820x830 canonical seed enforces PM2.5 2018-03-27 00:00 KST era cutoff with 0 partial rows', async () => {
    const p830 = pixels830({shape: [4, 820, 830, 4]});
    const postCutoffPaths = {
        pubDate: '2018-03-27 00:00',
        pm10: imagePath('pm10', '2018/03/26', '23'),
        pm25: imagePath('pm25', '2018/03/26', '23')
    };
    const hReject = harness({pixels: p830});
    await assert.rejects(
        pipeline(hReject, postCutoffPaths),
        err => err && err.message === 'INVALID_IMAGE' && err.reason === 'pm25-bounds-era-mismatch'
    );
    assert.equal(hReject.rows.length, 0, '820x830 seed on 2018-03-27 00:00 KST PM2.5 must write 0 partial rows');

    const hSinglePm25 = harness({pixels: p830});
    const errSinglePm25 = await invoke(hSinglePm25.parser, 'getPixelMap', postCutoffPaths.pm25, 'image/gif', hSinglePm25.dust.coordinate)
        .then(() => null, e => e);
    assert.ok(errSinglePm25 && errSinglePm25.reason === 'pm25-bounds-era-mismatch',
        'single-stream PM2.5 820x830 seed at cutoff must reject with pm25-bounds-era-mismatch, got ' + (errSinglePm25 && errSinglePm25.reason));

    const cfgDefault = hReject.config.image.airkorea_korea_image;
    assert.throws(
        () => layout.validate(p830, cfgDefault, {expectedStartMs: Date.UTC(2018, 2, 27, 0, 0, 0)}),
        err => err && err.message === 'INVALID_IMAGE' && err.reason === 'pm25-bounds-era-mismatch'
    );

    // PM10 on 820x830 did not change bounds on 2018-03-27, so PM10-only still succeeds
    const mapPm10Only = await invoke(hSinglePm25.parser, 'getPixelMap', postCutoffPaths.pm10, 'image/gif', hSinglePm25.dust.coordinate);
    assert.equal(mapPm10Only.layout, '820x830');

    // Final cycle before cutoff (2018/03/26/17 -> 2018-03-26 18:00..21:00 KST) succeeds cleanly
    const preCutoffPaths = {
        pubDate: '2018-03-26 18:00',
        pm10: imagePath('pm10', '2018/03/26', '17'),
        pm25: imagePath('pm25', '2018/03/26', '17')
    };
    const hPass = harness({pixels: p830});
    const rowsPre = await pipeline(hPass, preCutoffPaths);
    assert.equal(rowsPre.length, 8);
    assert.equal(rowsPre.filter(r => r.code === 'pm25').length, 4);
});
