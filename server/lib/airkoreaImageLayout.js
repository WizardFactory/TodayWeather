/**
 * Characterized NIER 09km AirKorea animation layouts plus dynamic fail-closed profiles:
 * - 608x772 (2026-12-01/05 onwards): horizontal gradient legend + NIER LCC + dark overlays
 * - 820x820 (2026-10-15 #2756): vertical 36-band legend
 * - 820x830 (2017-11 historical): vertical 37-band legend
 * - Dynamic Vision-LLM-calibrated profiles verified across all frames + coastline landmarks
 */
'use strict';

var refiner = require('./airkoreaLayoutRefiner');
var coastlineData = require('./airkoreaCoastlineData');

var DEG = Math.PI / 180;

// Legacy 820x820 36-band palette and lower thresholds
var colours820 = [[105,0,0],[130,0,0],[155,0,0],[180,0,0],[205,0,0],[230,0,0],[255,0,0],
    [255,60,60],[255,90,90],[255,120,120],[255,150,150],[100,100,0],[115,115,0],[131,131,0],
    [146,146,0],[162,162,0],[177,177,0],[193,193,0],[208,208,0],[224,224,0],[240,240,0],
    [0,118,0],[0,138,0],[0,157,0],[0,177,0],[0,195,0],[0,216,0],[0,234,0],[0,254,0],
    [100,254,100],[149,254,149],[53,150,249],[76,162,244],[100,175,240],[135,192,232],[152,201,228]];

var thresholds820 = {
    PM10: [320,280,260,240,220,200,190,180,170,160,151,143,136,129,122,115,108,101,94,87,81,75,70,65,60,55,50,45,40,35,31,24,18,12,6,0],
    PM25: [200,170,160,150,140,120,110,100,90,80,76,70,65,60,55,50,46,42,39,37,36,33,31,29,27,25,23,21,19,17,16,12,9,6,3,0]
};

// Historical 2017 820x830 37-band palette and exact printed thresholds (bands 0..36)
var colours830 = [[104,1,1],[129,0,0],[155,0,0],[179,0,0],[205,0,0],[230,0,0],[248,0,0],
    [255,59,59],[255,90,90],[255,120,120],[255,150,150],[100,100,3],[115,115,0],[131,131,0],
    [146,146,0],[162,162,0],[177,177,0],[193,193,0],[208,208,0],[224,224,0],[239,239,0],
    [0,119,0],[0,138,0],[0,158,0],[0,177,0],[0,196,0],[0,216,0],[0,235,0],[0,255,0],
    [100,255,100],[150,255,150],[53,151,250],[76,163,245],[100,175,240],[135,192,232],[152,201,228],[170,210,225]];

var thresholds830 = {
    PM10: [320,280,260,240,220,200,190,180,170,160,151,143,136,129,122,115,108,101,94,87,81,75,70,65,60,55,50,45,40,35,31,24,18,12,6,3,0],
    PM25: [200,190,180,170,160,150,140,130,120,110,101,95,90,85,80,75,70,65,60,55,51,46,43,39,36,32,29,26,22,19,16,12,9,6,3,1,0]
};

var PROFILES = {
    '608x772': {
        id: '608x772',
        width: 608,
        height: 772,
        defaultMap: {left: 11, right: 597, top: 42, bottom: 761},
        defaultCoordi: {top_lat: 39.4289, bottom_lat: 32.6479, left_lon: 124.0217, right_lon: 131.1222},
        legendBox: {left: 338, right: 589, top: 679, bottom: 752},
        bar: {xStart: 354, xEnd: 567, yTop: 718, yBottom: 722, marginTop: 711, marginBottom: 729}
    },
    '820x820': {
        id: '820x820',
        width: 820,
        height: 820,
        defaultMap: {left: 77, right: 663, top: 75, bottom: 794},
        defaultCoordi: {top_lat: 39.3769, bottom_lat: 32.6942, left_lon: 123.9523, right_lon: 130.6741}
    },
    '820x830': {
        id: '820x830',
        width: 820,
        height: 830,
        defaultMap: {left: 77, right: 663, top: 80, bottom: 798},
        defaultCoordi: {top_lat: 39.3769, bottom_lat: 32.6942, left_lon: 123.9523, right_lon: 130.6741}
    }
};

// Fitted NIER 09km Lambert Conformal Conic (30N, 60N, 126E) across 15 verified landmarks (RMSE 1.16 px)
var LCC_608 = (function () {
    var r1 = 30 * DEG, r2 = 60 * DEG;
    var n = Math.log(Math.cos(r1) / Math.cos(r2)) /
        Math.log(Math.tan(Math.PI / 4 + r2 / 2) / Math.tan(Math.PI / 4 + r1 / 2));
    var F = Math.cos(r1) * Math.pow(Math.tan(Math.PI / 4 + r1 / 2), n) / n;
    return {n: n, F: F, lon0: 126.0, s: 6297.7707, ox: 174.1305, oy: -6559.3006};
}());

// 6-piece continuous colormap matching the 4 grade bands in 608x772 GIFs
var CURVE_608 = [
    {seg: 0, fs: 0.0, fe: 1.0, a: [152, 201, 228], b: [53, 150, 249]},
    {seg: 1, fs: 0.0, fe: 14 / 60, a: [150, 255, 150], b: [0, 254, 0]},
    {seg: 1, fs: 14 / 60, fe: 1.0, a: [0, 254, 0], b: [0, 118, 0]},
    {seg: 2, fs: 0.0, fe: 1.0, a: [240, 240, 0], b: [100, 100, 0]},
    {seg: 3, fs: 0.0, fe: 28 / 61, a: [255, 150, 150], b: [255, 0, 0]},
    {seg: 3, fs: 28 / 61, fe: 1.0, a: [255, 0, 0], b: [80, 0, 0]}
];

// Grade-preserving inclusive ranges matching AqiConverter.value2grade('airkorea', ...)
var BOUNDS_608 = {
    PM10: [[0, 30], [31, 80], [81, 150], [151, 320]],
    PM25: [[0, 15], [16, 35], [36, 75], [76, 200]]
};

function invalid(reason) {
    var err = new Error('INVALID_IMAGE');
    if (reason) err.reason = reason;
    return err;
}

function strictInt(value) {
    if (typeof value === 'number') return Number.isInteger(value) ? value : NaN;
    if (typeof value !== 'string' || !/^\s*-?\d+\s*$/.test(value)) return NaN;
    return Number(value);
}

function strictDecimal(value) {
    if (typeof value === 'number') return Number.isFinite(value) ? value : NaN;
    if (typeof value !== 'string' || !/^\s*-?(?:\d+(?:\.\d*)?|\.\d+)\s*$/.test(value)) return NaN;
    return Number(value);
}

function isModifiedPos(pos) {
    if (!pos) return false;
    var def = PROFILES['608x772'].defaultMap;
    return strictInt(pos.left) !== def.left ||
        strictInt(pos.right) !== def.right ||
        strictInt(pos.top) !== def.top ||
        strictInt(pos.bottom) !== def.bottom;
}

function isModifiedCoordi(geo) {
    if (!geo) return false;
    var def = PROFILES['608x772'].defaultCoordi;
    var top = strictDecimal(geo.top_lat);
    var bottom = strictDecimal(geo.bottom_lat);
    var left = strictDecimal(geo.left_lon);
    var right = strictDecimal(geo.right_lon);
    return !Number.isFinite(top) || Math.abs(top - def.top_lat) > 1e-6 ||
        !Number.isFinite(bottom) || Math.abs(bottom - def.bottom_lat) > 1e-6 ||
        !Number.isFinite(left) || Math.abs(left - def.left_lon) > 1e-6 ||
        !Number.isFinite(right) || Math.abs(right - def.right_lon) > 1e-6;
}

function isExplicitSizeLocked(config) {
    var cfgW = config && config.size ? strictInt(config.size.width) : NaN;
    var cfgH = config && config.size ? strictInt(config.size.height) : NaN;
    return Boolean(config && config.explicitOverrides && config.explicitOverrides.size) ||
        !Number.isInteger(cfgW) || !Number.isInteger(cfgH) ||
        cfgW !== 608 || cfgH !== 772;
}

function geometry(pos, geo, canvas) {
    if (!pos || !geo) throw invalid('missing-geometry');
    var p = {}, g = {};
    ['left', 'right', 'top', 'bottom'].forEach(function (k) { p[k] = strictInt(pos[k]); });
    ['top_lat', 'bottom_lat', 'left_lon', 'right_lon'].forEach(function (k) { g[k] = strictDecimal(geo[k]); });
    if (!Object.keys(p).every(function (k) { return Number.isInteger(p[k]); }) ||
        p.left < 0 || p.top < 0 || p.right > canvas.width || p.bottom > canvas.height ||
        p.left >= p.right || p.top >= p.bottom ||
        !Object.keys(g).every(function (k) { return Number.isFinite(g[k]); }) ||
        g.top_lat > 90 || g.bottom_lat < -90 || g.left_lon < -180 || g.right_lon > 180 ||
        g.top_lat <= g.bottom_lat || g.left_lon >= g.right_lon) {
        throw invalid('invalid-geometry');
    }
    return {pos: p, geo: g};
}

// Distinct bands define their own non-overlapping quantization neighborhoods (820x820 / 820x830).
function distance(a, b) {
    return Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]));
}

function maxFlatRun(cols, xStart, xEnd, tol) {
    var best = 0;
    for (var start = xStart; start <= xEnd; start++) {
        var anchor = cols[start];
        var run = 1;
        for (var x = start + 1; x <= xEnd; x++) {
            if (distance(cols[x], anchor) <= tol) {
                run += 1;
            } else {
                break;
            }
        }
        if (run > best) best = run;
    }
    return best;
}

function bandLimits(table) {
    return table.map(function (colour, i) {
        var nearest = Infinity;
        table.forEach(function (other, j) { if (i !== j) nearest = Math.min(nearest, distance(colour, other)); });
        return nearest / 2;
    });
}

var nominalLimits820 = bandLimits(colours820);
var nominalLimits830 = bandLimits(colours830);

function colourIndex820(rgb, table) {
    if (!rgb.every(function (v) { return Number.isInteger(v) && v >= 0 && v <= 255; })) return -1;
    var best = -1, nearest = Infinity;
    for (var i = 0; i < table.length; i++) {
        var delta = distance(rgb, table[i]);
        if (delta === 0) return i;
        if (delta < nearest) { nearest = delta; best = i; }
    }
    return best !== -1 && nearest < table.limits[best] ? best : -1;
}

function isByte(v) {
    return Number.isInteger(v) && v >= 0 && v <= 255;
}

function validate820(pixels, frameCount) {
    var legends = [];
    for (var f = 0; f < frameCount; f++) {
        var table = [];
        for (var i = 0; i < 36; i++) {
            var y = Math.floor(74 + (i + 0.5) * 701 / 36);
            var rgb = [0, 1, 2].map(function (c) { return pixels.get(f, 680, y, c); });
            if (pixels.get(f, 680, y, 3) !== 255 ||
                !rgb.every(function (v) { return Number.isInteger(v) && v >= 0 && v <= 255; }) ||
                distance(rgb, colours820[i]) >= nominalLimits820[i]) {
                throw invalid('legend-820-mismatch');
            }
            table.push(rgb);
        }
        table.limits = bandLimits(table);
        legends.push(table);
    }
    legends.profile = '820x820';
    return legends;
}

function validate830(pixels, frameCount) {
    var legends = [];
    for (var f = 0; f < frameCount; f++) {
        var table = [];
        for (var i = 0; i < 37; i++) {
            var yc = Math.floor(79 + (i + 0.5) * 720 / 37);
            var sr = 0, sg = 0, sb = 0, cnt = 0;
            for (var dy = -3; dy <= 3; dy++) {
                var py = yc + dy;
                for (var px = 678; px <= 695; px++) {
                    if (pixels.get(f, px, py, 3) !== 255) throw invalid('legend-830-alpha');
                    var r = pixels.get(f, px, py, 0), g = pixels.get(f, px, py, 1), b = pixels.get(f, px, py, 2);
                    if (!isByte(r) || !isByte(g) || !isByte(b)) throw invalid('legend-830-rgb');
                    sr += r; sg += g; sb += b; cnt += 1;
                }
            }
            var rgb = [Math.round(sr / cnt), Math.round(sg / cnt), Math.round(sb / cnt)];
            if (distance(rgb, colours830[i]) >= nominalLimits830[i]) {
                throw invalid('legend-830-mismatch');
            }
            table.push(rgb);
        }
        table.limits = bandLimits(table);
        legends.push(table);
    }
    legends.profile = '820x830';
    return legends;
}

function lerpRgb(a, b, t) {
    return [
        a[0] + (b[0] - a[0]) * t,
        a[1] + (b[1] - a[1]) * t,
        a[2] + (b[2] - a[2]) * t
    ];
}

function expectedLegend608(x) {
    if (x <= 383) return lerpRgb([152, 201, 228], [53, 150, 249], (x - 354) / 29);
    if (x <= 398) return lerpRgb([150, 255, 150], [0, 254, 0], (x - 384) / 14);
    if (x <= 444) return lerpRgb([0, 254, 0], [0, 118, 0], (x - 398) / 46);
    if (x <= 505) return lerpRgb([240, 240, 0], [100, 100, 0], (x - 445) / 60);
    if (x <= 534) return lerpRgb([255, 150, 150], [255, 0, 0], (x - 506) / 28);
    return lerpRgb([255, 0, 0], [80, 0, 0], (x - 534) / 33);
}

function isDefault608Geo(geo) {
    var def = PROFILES['608x772'].defaultCoordi;
    return Math.abs(geo.top_lat - def.top_lat) <= 1e-6 &&
        Math.abs(geo.bottom_lat - def.bottom_lat) <= 1e-6 &&
        Math.abs(geo.left_lon - def.left_lon) <= 1e-6 &&
        Math.abs(geo.right_lon - def.right_lon) <= 1e-6;
}

function validate608(pixels, frameCount) {
    var bar = PROFILES['608x772'].bar;
    var rowSpan = bar.yBottom - bar.yTop + 1;
    var widthSpan = bar.xEnd - bar.xStart + 1;
    var legends = [];

    for (var f = 0; f < frameCount; f++) {
        // 1. White legend box margins above and below the bar
        var whiteOk = 0;
        for (var x = bar.xStart; x <= bar.xEnd; x++) {
            var my = [bar.marginTop, bar.marginBottom];
            for (var m = 0; m < 2; m++) {
                var wy = my[m];
                if (pixels.get(f, x, wy, 3) !== 255) throw invalid('legend-margin-alpha');
                var mr = pixels.get(f, x, wy, 0), mg = pixels.get(f, x, wy, 1), mb = pixels.get(f, x, wy, 2);
                if (!isByte(mr) || !isByte(mg) || !isByte(mb)) throw invalid('legend-margin-rgb');
                if (Math.min(mr, mg, mb) >= 230) whiteOk += 1;
            }
        }
        if (whiteOk < 2 * widthSpan * 0.95) throw invalid('legend-missing-white-margin');

        // 2. Vertical mean across interior bar rows y=718..722 to tolerate GIF dithering
        var cols = new Array(bar.xEnd + 1);
        for (var cx = bar.xStart; cx <= bar.xEnd; cx++) {
            var sr = 0, sg = 0, sb = 0;
            for (var ry = bar.yTop; ry <= bar.yBottom; ry++) {
                if (pixels.get(f, cx, ry, 3) !== 255) throw invalid('legend-bar-alpha');
                var br = pixels.get(f, cx, ry, 0), bg = pixels.get(f, cx, ry, 1), bb = pixels.get(f, cx, ry, 2);
                if (!isByte(br) || !isByte(bg) || !isByte(bb)) throw invalid('legend-bar-rgb');
                sr += br;
                sg += bg;
                sb += bb;
            }
            var avg = [sr / rowSpan, sg / rowSpan, sb / rowSpan];
            if (Math.min(avg[0], avg[1], avg[2]) >= 220) throw invalid('legend-bar-blank');
            cols[cx] = avg;
        }

        // 3. Four hue segments in strict order: Blue -> Green -> Yellow -> Red + per-column curve check
        var blueStartRMax = -1, blueEndRMin = 256;
        for (var bx = 354; bx <= 383; bx++) {
            var bCol = cols[bx];
            if (!(bCol[2] > bCol[1] && bCol[1] > bCol[0] && bCol[2] >= 200)) throw invalid('legend-blue-order');
            if (distance(bCol, expectedLegend608(bx)) > 40) throw invalid('legend-curve-mismatch');
            if (bx <= 357 && bCol[0] > blueStartRMax) blueStartRMax = bCol[0];
            if (bx >= 380 && bCol[0] < blueEndRMin) blueEndRMin = bCol[0];
        }
        if (blueStartRMax < 120 || blueEndRMin > 75) throw invalid('legend-blue-endpoints');

        var greenStartRMax = -1, greenPeakRMin = 256, greenPeakGMax = -1, greenEndGMax = -1;
        for (var gx = 384; gx <= 444; gx++) {
            var gCol = cols[gx];
            if (gCol[1] - Math.max(gCol[0], gCol[2]) < 40) throw invalid('legend-green-dominance');
            if (distance(gCol, expectedLegend608(gx)) > 70) throw invalid('legend-curve-mismatch');
            if (gx <= 386 && gCol[0] > greenStartRMax) greenStartRMax = gCol[0];
            if (gx >= 396 && gx <= 404) {
                if (gCol[0] < greenPeakRMin) greenPeakRMin = gCol[0];
                if (gCol[1] > greenPeakGMax) greenPeakGMax = gCol[1];
            }
            if (gx >= 441 && gCol[1] > greenEndGMax) greenEndGMax = gCol[1];
        }
        if (greenStartRMax < 110 || greenPeakRMin > 30 || greenPeakGMax < 225 || greenEndGMax > 155) {
            throw invalid('legend-green-endpoints');
        }

        var yellowStartRMax = -1, yellowEndRMin = 256;
        for (var yx = 445; yx <= 505; yx++) {
            var yCol = cols[yx];
            if (Math.abs(yCol[0] - yCol[1]) > 25 || yCol[2] > 35) throw invalid('legend-yellow-hue');
            if (distance(yCol, expectedLegend608(yx)) > 45) throw invalid('legend-curve-mismatch');
            if (yx <= 448 && yCol[0] > yellowStartRMax) yellowStartRMax = yCol[0];
            if (yx >= 502 && yCol[0] < yellowEndRMin) yellowEndRMin = yCol[0];
        }
        if (yellowStartRMax < 210 || yellowEndRMin > 135) throw invalid('legend-yellow-endpoints');

        var redStartRMax = -1, redStartGMax = -1, redStartBMax = -1;
        var redMidRMax = -1, redMidGMin = 256, redEndRMin = 256, redEndGbMin = 256;
        for (var rx = 506; rx <= 567; rx++) {
            var rCol = cols[rx];
            if (rCol[0] - Math.max(rCol[1], rCol[2]) < 40) throw invalid('legend-red-dominance');
            if (distance(rCol, expectedLegend608(rx)) > 75) throw invalid('legend-curve-mismatch');
            if (rx <= 509) {
                if (rCol[0] > redStartRMax) redStartRMax = rCol[0];
                if (rCol[1] > redStartGMax) redStartGMax = rCol[1];
                if (rCol[2] > redStartBMax) redStartBMax = rCol[2];
            }
            if (rx >= 530 && rx <= 539) {
                if (rCol[0] > redMidRMax) redMidRMax = rCol[0];
                if (rCol[1] < redMidGMin) redMidGMin = rCol[1];
            }
            if (rx >= 564) {
                if (rCol[0] < redEndRMin) redEndRMin = rCol[0];
                var gb = Math.max(rCol[1], rCol[2]);
                if (gb < redEndGbMin) redEndGbMin = gb;
            }
        }
        if (redStartRMax < 225 || redStartGMax < 115 || redStartBMax < 115 ||
            redMidRMax < 210 || redMidGMin > 35 ||
            redEndRMin > 135 || redEndGbMin > 45) {
            throw invalid('legend-red-endpoints');
        }
        if (maxFlatRun(cols, 354, 383, 8) > 14 ||
            maxFlatRun(cols, 384, 444, 8) > 20 ||
            maxFlatRun(cols, 445, 505, 8) > 20 ||
            maxFlatRun(cols, 506, 567, 8) > 22) {
            throw invalid('legend-flat-segment');
        }

        legends.push({barStart: bar.xStart, barEnd: bar.xEnd});
    }
    legends.profile = '608x772';
    return legends;
}

function assertConfigCompatibleWithCanvas(width, height, config) {
    var cfgW = config && config.size ? strictInt(config.size.width) : NaN;
    var cfgH = config && config.size ? strictInt(config.size.height) : NaN;
    if (!config || !config.size || !Number.isInteger(cfgW) || !Number.isInteger(cfgH)) {
        throw invalid('size-config-mismatch');
    }

    var explicitSizeLock = isExplicitSizeLocked(config);
    if (explicitSizeLock && (width !== cfgW || height !== cfgH)) {
        throw invalid('size-config-mismatch');
    }

    if (!config.pixel_pos || !config.coordi) {
        throw invalid('missing-geometry');
    }

    var hasPosOverride = Boolean(config.explicitOverrides && config.explicitOverrides.pixel_pos) ||
        isModifiedPos(config.pixel_pos);
    var hasCoordiOverride = Boolean(config.explicitOverrides && config.explicitOverrides.coordi) ||
        isModifiedCoordi(config.coordi);

    if (hasPosOverride) {
        var ovLeft = strictInt(config.pixel_pos.left);
        var ovRight = strictInt(config.pixel_pos.right);
        var ovTop = strictInt(config.pixel_pos.top);
        var ovBottom = strictInt(config.pixel_pos.bottom);
        if (!Number.isInteger(ovLeft) || !Number.isInteger(ovRight) ||
            !Number.isInteger(ovTop) || !Number.isInteger(ovBottom) ||
            ovLeft < 0 || ovTop < 0 || ovLeft >= ovRight || ovTop >= ovBottom) {
            throw invalid('invalid-geometry');
        }
    }
    if (hasCoordiOverride) {
        var ovTopLat = strictDecimal(config.coordi.top_lat);
        var ovBotLat = strictDecimal(config.coordi.bottom_lat);
        var ovLeftLon = strictDecimal(config.coordi.left_lon);
        var ovRightLon = strictDecimal(config.coordi.right_lon);
        if (!Number.isFinite(ovTopLat) || !Number.isFinite(ovBotLat) ||
            !Number.isFinite(ovLeftLon) || !Number.isFinite(ovRightLon) ||
            ovTopLat > 90 || ovBotLat < -90 || ovLeftLon < -180 || ovRightLon > 180 ||
            ovTopLat <= ovBotLat || ovLeftLon >= ovRightLon) {
            throw invalid('invalid-geometry');
        }
    }
    if ((hasPosOverride || hasCoordiOverride) && !explicitSizeLock && (width !== cfgW || height !== cfgH)) {
        throw invalid('geometry-override-size-mismatch');
    }

    return {
        cfgW: cfgW,
        cfgH: cfgH,
        explicitSizeLock: explicitSizeLock,
        hasPosOverride: hasPosOverride,
        hasCoordiOverride: hasCoordiOverride
    };
}

function validate(pixels, config, options) {
    var opts = options || {};
    var s = pixels && pixels.shape;
    if (!s || s.length !== 4 || !Number.isInteger(s[0]) || s[0] <= 0 || s[3] !== 4) {
        throw invalid('invalid-shape');
    }
    var compat = assertConfigCompatibleWithCanvas(s[1], s[2], config);
    var hasPosOverride = compat.hasPosOverride;
    var hasCoordiOverride = compat.hasCoordiOverride;

    var profile = PROFILES[s[1] + 'x' + s[2]];
    var dynamicProfile = opts.dynamicProfile || null;
    if (!profile && !dynamicProfile) {
        throw invalid('unsupported-canvas');
    }

    var targetPos = hasPosOverride
        ? config.pixel_pos
        : (dynamicProfile ? dynamicProfile.mapArea : profile.defaultMap);
    var targetGeo = hasCoordiOverride
        ? config.coordi
        : (dynamicProfile ? dynamicProfile.projection.coordi : profile.defaultCoordi);

    var geom = geometry(targetPos, targetGeo, {width: s[1], height: s[2]});
    var legends;
    var projection;

    if (dynamicProfile) {
        refiner.validateDynamicProfile(pixels, dynamicProfile, opts);
        legends = new Array(s[0]);
        for (var fi = 0; fi < s[0]; fi++) {
            legends[fi] = dynamicProfile.legend.lut;
        }
        legends.profile = dynamicProfile.profileId;
        legends.dynamicProfile = dynamicProfile;
        projection = (!hasCoordiOverride && dynamicProfile.projection && dynamicProfile.projection.kind === 'lcc_nier_09km')
            ? 'lcc'
            : 'rect';
    } else if (profile.id === '608x772') {
        legends = validate608(pixels, s[0]);
        projection = isDefault608Geo(geom.geo) ? 'lcc' : 'rect';
    } else if (profile.id === '820x830') {
        legends = validate830(pixels, s[0]);
        projection = 'rect';
    } else {
        legends = validate820(pixels, s[0]);
        projection = 'rect';
    }

    legends.geometry = geom;
    legends.projection = projection;
    legends.hasCoordiOverride = hasCoordiOverride;
    return legends;
}

function matchCurve608(r, g, b) {
    var bestL2 = Infinity, bestLinf = Infinity, bestSeg = -1, bestU = 0;
    for (var i = 0; i < CURVE_608.length; i++) {
        var piece = CURVE_608[i], a = piece.a, end = piece.b;
        var dx = end[0] - a[0], dy = end[1] - a[1], dz = end[2] - a[2];
        var denom = dx * dx + dy * dy + dz * dz;
        var t = ((r - a[0]) * dx + (g - a[1]) * dy + (b - a[2]) * dz) / denom;
        if (t < 0) t = 0;
        else if (t > 1) t = 1;
        var pr = a[0] + t * dx, pg = a[1] + t * dy, pb = a[2] + t * dz;
        var dr = Math.abs(r - pr), dg = Math.abs(g - pg), db = Math.abs(b - pb);
        var linf = Math.max(dr, dg, db);
        var l2 = (r - pr) * (r - pr) + (g - pg) * (g - pg) + (b - pb) * (b - pb);
        if (l2 < bestL2) {
            bestL2 = l2;
            bestLinf = linf;
            bestSeg = piece.seg;
            bestU = piece.fs + t * (piece.fe - piece.fs);
        }
    }
    return {seg: bestSeg, u: bestU, linf: bestLinf};
}

function matchDynamicCurve(r, g, b, lut) {
    var bestL2 = Infinity, bestLinf = Infinity, bestSeg = -1, bestU = 0;
    for (var i = 0; i < lut.length; i++) {
        var cur = lut[i];
        var p = cur.rgb;
        var dr0 = Math.abs(r - p[0]), dg0 = Math.abs(g - p[1]), db0 = Math.abs(b - p[2]);
        var l2p = dr0 * dr0 + dg0 * dg0 + db0 * db0;
        if (l2p < bestL2) {
            bestL2 = l2p;
            bestLinf = Math.max(dr0, dg0, db0);
            bestSeg = cur.gradeIndex;
            bestU = cur.u;
        }
        if (i + 1 < lut.length && lut[i + 1].gradeIndex === cur.gradeIndex) {
            var next = lut[i + 1];
            var q = next.rgb;
            var dx = q[0] - p[0], dy = q[1] - p[1], dz = q[2] - p[2];
            var denom = dx * dx + dy * dy + dz * dz;
            if (denom > 0) {
                var t = ((r - p[0]) * dx + (g - p[1]) * dy + (b - p[2]) * dz) / denom;
                if (t < 0) t = 0;
                else if (t > 1) t = 1;
                var pr = p[0] + t * dx, pg = p[1] + t * dy, pb = p[2] + t * dz;
                var dr = Math.abs(r - pr), dg = Math.abs(g - pg), db = Math.abs(b - pb);
                var l2 = dr * dr + dg * dg + db * db;
                if (l2 < bestL2) {
                    bestL2 = l2;
                    bestLinf = Math.max(dr, dg, db);
                    bestSeg = cur.gradeIndex;
                    bestU = cur.u + t * (next.u - cur.u);
                }
            }
        }
    }
    return {seg: bestSeg, u: bestU, linf: bestLinf};
}

function inBox(px, py, box) {
    return !!box && px >= box.left && px <= box.right && py >= box.top && py <= box.bottom;
}

function cleanValue608(pixels, f, px, py, mapArea, type) {
    if (px < mapArea.left || px >= mapArea.right || py < mapArea.top || py >= mapArea.bottom ||
        inBox(px, py, PROFILES['608x772'].legendBox)) {
        return null;
    }
    if (pixels.get(f, px, py, 3) !== 255) return null;
    var r = pixels.get(f, px, py, 0), g = pixels.get(f, px, py, 1), b = pixels.get(f, px, py, 2);
    if (!Number.isInteger(r) || !Number.isInteger(g) || !Number.isInteger(b)) return null;
    var center = matchCurve608(r, g, b);
    if (center.linf > 10) return null;

    // Reject 1-px dark-gray wind-arrow/coastline halos while allowing faint bright municipal lines (max >= 155)
    for (var dy = -1; dy <= 1; dy++) {
        for (var dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dy === 0) continue;
            var nx = px + dx, ny = py + dy;
            if (nx < mapArea.left || nx >= mapArea.right || ny < mapArea.top || ny >= mapArea.bottom ||
                inBox(nx, ny, PROFILES['608x772'].legendBox)) {
                continue;
            }
            if (pixels.get(f, nx, ny, 3) !== 255) return null;
            var nr = pixels.get(f, nx, ny, 0), ng = pixels.get(f, nx, ny, 1), nb = pixels.get(f, nx, ny, 2);
            if (Math.max(nr, ng, nb) < 155 && matchCurve608(nr, ng, nb).linf > 20) return null;
        }
    }
    var pair = BOUNDS_608[type][center.seg];
    return Math.round(pair[0] + center.u * (pair[1] - pair[0]));
}

function cleanValueDynamic(pixels, f, px, py, mapArea, dynamicProfile, boundsPairList) {
    var excl = dynamicProfile.legend && dynamicProfile.legend.exclusionBox;
    if (px < mapArea.left || px >= mapArea.right || py < mapArea.top || py >= mapArea.bottom ||
        inBox(px, py, excl)) {
        return null;
    }
    if (pixels.get(f, px, py, 3) !== 255) return null;
    var r = pixels.get(f, px, py, 0), g = pixels.get(f, px, py, 1), b = pixels.get(f, px, py, 2);
    if (!isByte(r) || !isByte(g) || !isByte(b)) return null;

    var ov = dynamicProfile.overlayFilter || {};
    var curveTol = Number.isFinite(ov.curveTolerance) ? ov.curveTolerance : 16;
    var lut = dynamicProfile.legend.lut;
    var center = matchDynamicCurve(r, g, b, lut);
    if (center.linf > curveTol || center.seg < 0 || !boundsPairList[center.seg]) return null;

    if (ov.enabled !== false) {
        var darkMax = Number.isFinite(ov.haloNeighborDarkMax) ? ov.haloNeighborDarkMax : 155;
        for (var dy = -1; dy <= 1; dy++) {
            for (var dx = -1; dx <= 1; dx++) {
                if (dx === 0 && dy === 0) continue;
                var nx = px + dx, ny = py + dy;
                if (nx < mapArea.left || nx >= mapArea.right || ny < mapArea.top || ny >= mapArea.bottom ||
                    inBox(nx, ny, excl)) {
                    continue;
                }
                if (pixels.get(f, nx, ny, 3) !== 255) return null;
                var nr = pixels.get(f, nx, ny, 0), ng = pixels.get(f, nx, ny, 1), nb = pixels.get(f, nx, ny, 2);
                if (Math.max(nr, ng, nb) < darkMax && matchDynamicCurve(nr, ng, nb, lut).linf > 20) return null;
            }
        }
    }

    var pair = boundsPairList[center.seg];
    var u = Math.max(0, Math.min(1, center.u));
    return Math.round(pair[0] + u * (pair[1] - pair[0]));
}

function isDefault608Coordi(coordinate) {
    var def = PROFILES['608x772'].defaultCoordi;
    return Math.abs(coordinate.top_left.lat - def.top_lat) <= 1e-6 &&
        Math.abs(coordinate.bottom_left.lat - def.bottom_lat) <= 1e-6 &&
        Math.abs(coordinate.top_left.lon - def.left_lon) <= 1e-6 &&
        Math.abs(coordinate.top_right.lon - def.right_lon) <= 1e-6;
}

function projectLcc608(lat, lon, mapArea) {
    var phi = lat * DEG;
    var rho = LCC_608.F / Math.pow(Math.tan(Math.PI / 4 + phi / 2), LCC_608.n);
    var theta = LCC_608.n * (lon - LCC_608.lon0) * DEG;
    var baseX = LCC_608.s * rho * Math.sin(theta) + LCC_608.ox;
    var baseY = LCC_608.s * rho * Math.cos(theta) + LCC_608.oy;
    var def = PROFILES['608x772'].defaultMap;
    var sx = (mapArea.right - mapArea.left) / (def.right - def.left);
    var sy = (mapArea.bottom - mapArea.top) / (def.bottom - def.top);
    return {
        x: Math.round((baseX - def.left) * sx + mapArea.left),
        y: Math.round((baseY - def.top) * sy + mapArea.top)
    };
}

function ringOffsets(maxRadius) {
    var rings = [];
    for (var r = 1; r <= maxRadius; r++) {
        var ring = [];
        for (var dx = -r; dx <= r; dx++) {
            for (var dy = -r; dy <= r; dy++) {
                if (Math.max(Math.abs(dx), Math.abs(dy)) === r) ring.push([dx, dy]);
            }
        }
        rings.push(ring);
    }
    return rings;
}

var RINGS_608 = ringOffsets(6);
var OFFSETS_820 = [[0, 0]].concat([].concat.apply([], ringOffsets(3)));

function frameStart(path, type) {
    // Characterized six-hour cycles begin at cycle hour + 1 KST; count comes from the GIF.
    var m = typeof path === 'string' && /^https?:\/\/www\.airkorea\.or\.kr\/dustImage\/(\d{4})\/(\d{2})\/(\d{2})\/(\d{2})\/09km\/AQF\.(\d{8})\.NIER_09_01\.(PM10|PM2P5)\.2days\.ani\.gif$/.exec(path);
    if (!m || m[5] !== m[1] + m[2] + m[3] || (type === 'PM10' ? m[6] !== 'PM10' : type !== 'PM25' || m[6] !== 'PM2P5')) throw invalid('invalid-path');
    var hour = Number(m[4]);
    if (hour > 23 || (hour + 1) % 6 !== 0) throw invalid('invalid-cycle');
    var date = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
    if (date.toISOString().slice(0, 10) !== m[1] + '-' + m[2] + '-' + m[3]) throw invalid('invalid-date');
    date.setUTCHours(hour + 1);
    return date.getTime(); // Calendar arithmetic below uses UTC fields as KST wall-clock fields.
}

function station608(map, coordinate, lat, lon, type, start, count) {
    if (!BOUNDS_608[type]) throw invalid('invalid-type');
    if (!Number.isFinite(lat) || !Number.isFinite(lon) ||
        lat > 90 || lat < -90 || lon < -180 || lon > 180) {
        throw new Error('INVALID_STATION_COORDINATE');
    }
    var x, y;
    if (isDefault608Coordi(coordinate)) {
        var pt = projectLcc608(lat, lon, map.map_area);
        x = pt.x;
        y = pt.y;
        if (x < map.map_area.left || x >= map.map_area.right ||
            y < map.map_area.top || y >= map.map_area.bottom) {
            throw new Error('INVALID_STATION_COORDINATE');
        }
    } else {
        if (lat > coordinate.top_left.lat || lat <= coordinate.bottom_left.lat ||
            lon < coordinate.top_left.lon || lon >= coordinate.top_right.lon) {
            throw new Error('INVALID_STATION_COORDINATE');
        }
        x = Math.floor((lon - coordinate.top_left.lon) / map.map_pixel_distance_width) + map.map_area.left;
        y = Math.floor((coordinate.top_left.lat - lat) / map.map_pixel_distance_height) + map.map_area.top;
    }

    var hourly = [];
    for (var f = 0; f < count; f++) {
        var row = {date: new Date(start + f * 3600000).toISOString().slice(0, 16).replace('T', ' ')};
        var centerVal = cleanValue608(map.pixels, f, x, y, map.map_area, type);
        if (centerVal !== null) {
            row.val = centerVal;
        } else {
            for (var r = 0; r < RINGS_608.length; r++) {
                var ring = RINGS_608[r];
                var vals = [];
                for (var j = 0; j < ring.length; j++) {
                    var cv = cleanValue608(map.pixels, f, x + ring[j][0], y + ring[j][1], map.map_area, type);
                    if (cv !== null) vals.push(cv);
                }
                if (vals.length > 0) {
                    vals.sort(function (a, b) { return a - b; });
                    row.val = vals[Math.floor((vals.length - 1) / 2)];
                    break;
                }
            }
        }
        hourly.push(row);
    }
    return hourly;
}

function stationBands(map, coordinate, lat, lon, type, start, count, tableSet) {
    if (!tableSet[type]) throw invalid('invalid-type');
    if (!Number.isFinite(lat) || !Number.isFinite(lon) ||
        lat > coordinate.top_left.lat || lat <= coordinate.bottom_left.lat ||
        lon < coordinate.top_left.lon || lon >= coordinate.top_right.lon) {
        throw new Error('INVALID_STATION_COORDINATE');
    }
    var x = Math.floor((lon - coordinate.top_left.lon) / map.map_pixel_distance_width) + map.map_area.left;
    var y = Math.floor((coordinate.top_left.lat - lat) / map.map_pixel_distance_height) + map.map_area.top;
    var hourly = [];
    for (var f = 0; f < count; f++) {
        var row = {date: new Date(start + f * 3600000).toISOString().slice(0, 16).replace('T', ' ')};
        for (var j = 0; j < OFFSETS_820.length; j++) {
            var px = x + OFFSETS_820[j][0], py = y + OFFSETS_820[j][1];
            if (px < map.map_area.left || px >= map.map_area.right || py < map.map_area.top || py >= map.map_area.bottom ||
                map.pixels.get(f, px, py, 3) !== 255) continue;
            var rgb = [0, 1, 2].map(function (c) { return map.pixels.get(f, px, py, c); });
            var match = colourIndex820(rgb, map.legends[f]);
            if (match !== -1) { row.val = tableSet[type][match]; break; }
        }
        hourly.push(row);
    }
    return hourly;
}

function stationDynamic(map, coordinate, lat, lon, type, start, count) {
    var dyn = map.legends && map.legends.dynamicProfile;
    if (!dyn || !dyn.legend || !dyn.legend.lut) throw invalid('unknown-profile');
    var boundsPairList = (dyn.legend.bounds && dyn.legend.bounds[type]) || BOUNDS_608[type];
    if (!boundsPairList || boundsPairList.length !== 4) throw invalid('invalid-type');

    if (!Number.isFinite(lat) || !Number.isFinite(lon) ||
        lat > 90 || lat < -90 || lon < -180 || lon > 180) {
        throw new Error('INVALID_STATION_COORDINATE');
    }

    var x, y;
    if (map.legends.projection === 'lcc' && dyn.projection && dyn.projection.lcc) {
        var pt = coastlineData.projectNierLcc(lat, lon, map.map_area, dyn.projection.lcc);
        x = pt.x;
        y = pt.y;
        if (x < map.map_area.left || x >= map.map_area.right ||
            y < map.map_area.top || y >= map.map_area.bottom) {
            throw new Error('INVALID_STATION_COORDINATE');
        }
    } else {
        if (lat > coordinate.top_left.lat || lat <= coordinate.bottom_left.lat ||
            lon < coordinate.top_left.lon || lon >= coordinate.top_right.lon) {
            throw new Error('INVALID_STATION_COORDINATE');
        }
        x = Math.floor((lon - coordinate.top_left.lon) / map.map_pixel_distance_width) + map.map_area.left;
        y = Math.floor((coordinate.top_left.lat - lat) / map.map_pixel_distance_height) + map.map_area.top;
    }

    var maxRadius = (dyn.overlayFilter && Number.isInteger(dyn.overlayFilter.maxSearchRadius))
        ? dyn.overlayFilter.maxSearchRadius
        : 6;
    var rings = maxRadius <= 6 ? RINGS_608.slice(0, maxRadius) : ringOffsets(maxRadius);

    var hourly = [];
    for (var f = 0; f < count; f++) {
        var row = {date: new Date(start + f * 3600000).toISOString().slice(0, 16).replace('T', ' ')};
        var centerVal = cleanValueDynamic(map.pixels, f, x, y, map.map_area, dyn, boundsPairList);
        if (centerVal !== null) {
            row.val = centerVal;
        } else {
            for (var r = 0; r < rings.length; r++) {
                var ring = rings[r];
                var vals = [];
                for (var j = 0; j < ring.length; j++) {
                    var cv = cleanValueDynamic(map.pixels, f, x + ring[j][0], y + ring[j][1], map.map_area, dyn, boundsPairList);
                    if (cv !== null) vals.push(cv);
                }
                if (vals.length > 0) {
                    vals.sort(function (a, b) { return a - b; });
                    row.val = vals[Math.floor((vals.length - 1) / 2)];
                    break;
                }
            }
        }
        hourly.push(row);
    }
    return hourly;
}

function station(map, coordinate, lat, lon, type) {
    var start = frameStart(map.sourcePath, type);
    var count = map.image_count;
    if (!Number.isInteger(count) || count <= 0 || count !== map.pixels.shape[0] ||
        !Array.isArray(map.legends) || map.legends.length !== count ||
        !Number.isFinite(start + (count - 1) * 3600000) ||
        !Number.isFinite(new Date(start + (count - 1) * 3600000).getTime())) {
        throw invalid('invalid-frame-count');
    }
    var effectiveCoord = map.coordinate || coordinate;
    if (map.legends.dynamicProfile) return stationDynamic(map, effectiveCoord, lat, lon, type, start, count);
    var profileId = map.legends.profile;
    if (!profileId && map.image_width === 820 && map.image_height === 820) profileId = '820x820';
    if (profileId === '608x772') return station608(map, effectiveCoord, lat, lon, type, start, count);
    if (profileId === '820x820') return stationBands(map, effectiveCoord, lat, lon, type, start, count, thresholds820);
    if (profileId === '820x830') return stationBands(map, effectiveCoord, lat, lon, type, start, count, thresholds830);
    throw invalid('unknown-profile');
}

module.exports = {
    PROFILES: PROFILES,
    isExplicitSizeLocked: isExplicitSizeLocked,
    assertConfigCompatibleWithCanvas: assertConfigCompatibleWithCanvas,
    projectLcc608: projectLcc608,
    validate: validate,
    frameStart: frameStart,
    station: station
};
