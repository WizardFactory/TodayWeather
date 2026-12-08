'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const AqiConverter = require('../../lib/aqi.converter');
const {LEGACY_820_ENV, pixels, pixels820, imagePath, harness, invoke, pipeline} = require('./airkorea-image-harness');

// Reference NIER LCC (30N, 60N, 126E) matching the 15-landmark characterization
function projectLcc608(lat, lon) {
    const r1 = 30 * Math.PI / 180;
    const r2 = 60 * Math.PI / 180;
    const n = Math.log(Math.cos(r1) / Math.cos(r2)) /
        Math.log(Math.tan(Math.PI / 4 + r2 / 2) / Math.tan(Math.PI / 4 + r1 / 2));
    const F = Math.cos(r1) * Math.pow(Math.tan(Math.PI / 4 + r1 / 2), n) / n;
    const rho = F / Math.pow(Math.tan(Math.PI / 4 + (lat * Math.PI / 180) / 2), n);
    const theta = n * (lon - 126.0) * Math.PI / 180;
    return [
        Math.round(6297.7707 * rho * Math.sin(theta) + 174.1305),
        Math.round(6297.7707 * rho * Math.cos(theta) - 6559.3006)
    ];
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

test('NIER LCC geographic projection covers peninsula, coastline, Jeju, Ulleungdo, and rejects out-of-bounds coordinates', async () => {
    const landmarks = [
        ['seoul', 37.5665, 126.978, 257, 242],
        ['daejeon', 36.3504, 127.3845, 294, 372],
        ['busan', 35.1796, 129.0756, 445, 494],
        ['jeju', 33.4996, 126.5312, 222, 681],
        ['ulleungdo', 37.4844, 130.9057, 591, 238],
        ['baeknyeongdo', 37.9675, 124.6305, 59, 199]
    ];
    for (const [name, lat, lon, ex, ey] of landmarks) {
        const [px, py] = projectLcc608(lat, lon);
        assert.ok(Math.abs(px - ex) <= 1 && Math.abs(py - ey) <= 1, name + ' expected near ' + ex + ',' + ey + ' got ' + px + ',' + py);
        const h = harness({
            pixels: pixels({
                shape: [1, 608, 772, 4],
                pixelFn(f, x, y, ch) {
                    if (x >= 339 && x <= 588 && y >= 680 && y <= 751) return undefined;
                    if (x < 11 || x >= 597 || y < 42 || y >= 761) return undefined;
                    return Math.max(Math.abs(x - ex), Math.abs(y - ey)) <= 2 ? [0, 230, 0][ch] : [117, 184, 231][ch];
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
    const [sx, sy] = projectLcc608(37.5665, 126.978);
    // Bright green (0,230,0) background with dark gray core (51,52,52) at center and AA dark-green halo (11,135,11) at r=1
    // Note: (11,135,11) lies within L_inf<=11 of dark green (0,124,0) and would falsely read ~78 instead of ~38 without halo rejection!
    const h = harness({
        pixels: pixels({
            shape: [2, 608, 772, 4],
            bg: [0, 230, 0],
            overlayAt: {cx: sx, cy: sy, core: [51, 52, 52], halo: [11, 135, 11], rHalo: 1}
        })
    });
    const rows = await pipeline(h);
    const pm10 = rows.filter(r => r.code === 'pm10');
    assert.equal(pm10.length, 2);
    assert.ok(pm10[0].val >= 45 && pm10[0].val <= 55, 'must skip halo and recover clean bright green (~49), got ' + pm10[0].val);
});

test('faint light-gray internal municipal borders do not wipe out clean center pixels', async () => {
    const [sx, sy] = projectLcc608(37.5665, 126.978);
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
    const [sx, sy] = projectLcc608(37.5665, 126.978);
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

test('explicit geographic/map calibration is honored on 608x772', async () => {
    const h = harness({env: {AIRKOREA_KOREA_IMAGE_MAP_LEFT: '20', AIRKOREA_KOREA_IMAGE_COORDI_LEFT_LON: '124.5'}});
    assert.equal(h.parser.getImagePos().left, 20);
    assert.equal(h.parser.getDefaultCoordi().top_left.lon, 124.5);
    const map = await invoke(h.parser, 'getPixelMap', imagePath(), 'image/gif', h.dust.coordinate);
    assert.equal(map.map_width, 577);
    assert.equal(map.map_pixel_distance_width, (131.1222 - 124.5) / 577);
});

test('explicit 820x820 profile remains functional while default 608x772 rejects 820x820 before writes', async () => {
    const hRejected = harness({pixels: pixels820()});
    await assert.rejects(pipeline(hRejected));
    assert.equal(hRejected.rows.length, 0);

    const hExplicit820 = harness({env: LEGACY_820_ENV, pixels: pixels820()});
    const rows = await pipeline(hExplicit820);
    assert.equal(rows.length, 96);
    assert.equal(rows.find(r => r.code === 'pm10').val, 24);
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
    let current = pixels820();
    const h = harness({getPixels(url, type, cb) { cb(null, current); }});
    await assert.rejects(invoke(h.parser, 'getPixelMap', imagePath(), 'image/gif', h.dust.coordinate));
    assert.ok(!h.logs.some(l => l.level === 'error' && l.text.includes('ALERT')));
    await assert.rejects(invoke(h.parser, 'getPixelMap', imagePath(), 'image/gif', h.dust.coordinate));
    assert.ok(h.logs.some(l => l.level === 'error' && l.text.includes('ALERT')));
    assert.ok(h.logs.some(l => l.level === 'error' && l.text.includes('observed=820x820')));
    assert.ok(h.logs.some(l => l.level === 'error' && l.text.includes('configured=608x772')));

    const logsBeforeReset = h.logs.length;
    current = pixels({shape: [1, 608, 772, 4]});
    await invoke(h.parser, 'getPixelMap', imagePath(), 'image/gif', h.dust.coordinate);
    current = pixels820();
    await assert.rejects(invoke(h.parser, 'getPixelMap', imagePath(), 'image/gif', h.dust.coordinate));
    const afterResetAlerts = h.logs.slice(logsBeforeReset).filter(l => l.level === 'error' && l.text.includes('ALERT'));
    assert.equal(afterResetAlerts.length, 0, 'single invalid image after valid decode must not immediately trigger alert');
});

test('unknown pixel colours stay missing instead of becoming a sentinel or zero', async () => {
    const h = harness({pixels: pixels({unknown: true})});
    const rows = await pipeline(h);
    assert.equal(rows.length, 0);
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

test('non-byte RGB channels in 608x772 legend margins or gradient bar fail before writes', async () => {
    for (const [label, fn] of [
        ['margin-nan', (f, x, y, c) => (x === 360 && y === 711 && c === 0 ? NaN : undefined)],
        ['bar-oob', (f, x, y, c) => (x === 360 && y === 720 && c === 1 ? 256 : undefined)]
    ]) {
        const h = harness({pixels: pixels({shape: [1, 608, 772, 4], pixelFn: fn})});
        await assert.rejects(pipeline(h), /INVALID_IMAGE/, label);
        assert.equal(h.rows.length, 0, label);
    }
});
