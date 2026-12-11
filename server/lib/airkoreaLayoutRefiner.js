/**
 * Deterministic layout refiner and pixel/frame verifier for AirKorea GIF forecasts.
 * Snaps Vision LLM geometric proposals to actual image boundaries, extracts 4-hue LUTs,
 * validates every frame against corruption/collapse, and calibrates NIER LCC coastlines.
 */
'use strict';

var coastlineCalibrator = require('./airkoreaCoastlineCalibrator');
var coastlineData = require('./airkoreaCoastlineData');

var MIN_MAP_LEGEND_COVERAGE = 0.15;
var HUE_TO_GRADE = { blue: 0, green: 1, yellow: 2, red: 3 };
var GRADE_TO_HUE = ['blue', 'green', 'yellow', 'red'];
var CANONICAL_PM10_BOUNDS = [[0, 30], [31, 80], [81, 150], [151, 320]];
var CANONICAL_PM25_MODERN_BOUNDS = [[0, 15], [16, 35], [36, 75], [76, 200]];
var CANONICAL_PM25_PRE2018_BOUNDS = [[0, 15], [16, 50], [51, 100], [101, 200]];
var PM25_MODERN_CUTOFF_MS = Date.UTC(2018, 2, 27, 0, 0, 0); // 2018-03-27 00:00 KST (UTC fields as KST wall-clock, matching frameStart & parseKstTimestamp)

function sameBoundsTable(actual, expected) {
    if (!Array.isArray(actual) || actual.length !== expected.length) return false;
    for (var i = 0; i < expected.length; i++) {
        if (!Array.isArray(actual[i]) || actual[i].length !== 2 ||
            actual[i][0] !== expected[i][0] || actual[i][1] !== expected[i][1]) {
            return false;
        }
    }
    return true;
}

function isCanonicalBoundsForStream(bp, stream, leg) {
    if (stream === 'PM10') {
        if (!sameBoundsTable(bp, CANONICAL_PM10_BOUNDS)) return false;
        if (leg && leg.ticks && leg.ticks.PM10 !== undefined && !validateAndDeriveTicks(leg.ticks.PM10, 'PM10')) {
            return false;
        }
        return true;
    }
    if (stream === 'PM25') {
        var isContinuous = !leg || leg.style === 'continuous';
        if (isContinuous) {
            if (!sameBoundsTable(bp, CANONICAL_PM25_MODERN_BOUNDS)) return false;
            if (leg && leg.ticks && leg.ticks.PM25 !== undefined) {
                var derivedCont = validateAndDeriveTicks(leg.ticks.PM25, 'PM25');
                if (!derivedCont || !sameBoundsTable(derivedCont.bounds, CANONICAL_PM25_MODERN_BOUNDS)) {
                    return false;
                }
            }
            return true;
        }
        if (leg.ticks && leg.ticks.PM25 !== undefined) {
            var derivedDisc = validateAndDeriveTicks(leg.ticks.PM25, 'PM25');
            return Boolean(derivedDisc && sameBoundsTable(bp, derivedDisc.bounds));
        }
        return sameBoundsTable(bp, CANONICAL_PM25_MODERN_BOUNDS);
    }
    return false;
}

var MONTH_TOKENS = Object.freeze({
    jan: 0, january: 0,
    feb: 1, february: 1,
    mar: 2, march: 2,
    apr: 3, april: 3,
    may: 4,
    jun: 5, june: 5,
    jul: 6, july: 6,
    aug: 7, august: 7,
    sep: 8, sept: 8, september: 8,
    oct: 9, october: 9,
    nov: 10, november: 10,
    dec: 11, december: 11
});
var MONTH_DOT_ABBR = Object.freeze({
    jan: true, feb: true, mar: true, apr: true, jun: true, jul: true,
    aug: true, sep: true, sept: true, oct: true, nov: true, dec: true
});

function invalid(reason) {
    var err = new Error('INVALID_IMAGE');
    if (reason) err.reason = reason;
    return err;
}

function distance(a, b) {
    return Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]));
}

function isByte(v) {
    return Number.isInteger(v) && v >= 0 && v <= 255;
}

function getPx(pixels, f, x, y, c) {
    if (pixels.shape.length === 4) return pixels.get(f, x, y, c);
    return pixels.get(x, y, c);
}

function maxFlatRun(cols, start, end, tol) {
    var best = 0;
    for (var s = start; s <= end; s++) {
        var anchor = cols[s];
        var run = 1;
        for (var i = s + 1; i <= end; i++) {
            if (distance(cols[i], anchor) <= tol) {
                run += 1;
            } else {
                break;
            }
        }
        if (run > best) best = run;
    }
    return best;
}

function countDistinctLevels(cols, start, end, tol) {
    var reps = [];
    for (var i = start; i <= end; i++) {
        var c = cols[i];
        var matched = false;
        for (var j = 0; j < reps.length; j++) {
            if (distance(c, reps[j]) <= tol) {
                matched = true;
                break;
            }
        }
        if (!matched) reps.push(c);
    }
    return reps.length;
}

/**
 * Parse KST timestamp strings printed in AirKorea headers into UTC-clock-aligned ms
 * (matching frameStart() in airkoreaImageLayout.js).
 */
function parseKstTimestamp(raw) {
    if (typeof raw !== 'string') return NaN;
    var s = raw.trim().replace(/\s+/g, ' ');
    var m;

    // 1a. Korean numeric YYYY년 MM월 DD일 HH:MM [KST]
    m = /^(\d{4})\s*년\s*(\d{1,2})\s*월\s*(\d{1,2})\s*일\s+(\d{1,2})\s*:\s*(\d{2})(?:\s*(?:KST|UTC\+9))?$/i.exec(s);
    if (m) {
        return validateUtcDateParts(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]));
    }

    // 1b. Dot numeric YYYY.MM.DD[.] HH:MM [KST]
    m = /^(\d{4})\s*\.\s*(\d{1,2})\s*\.\s*(\d{1,2})\.?\s+(\d{1,2})\s*:\s*(\d{2})(?:\s*(?:KST|UTC\+9))?$/i.exec(s);
    if (m) {
        return validateUtcDateParts(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]));
    }

    // 1c. Dash or slash numeric YYYY-MM-DD HH:MM / YYYY/MM/DD HH:MM (consistent separator, whitespace before HH:MM)
    m = /^(\d{4})\s*([-/])\s*(\d{1,2})\s*\2\s*(\d{1,2})\s+(\d{1,2})\s*:\s*(\d{2})(?:\s*(?:KST|UTC\+9))?$/i.exec(s);
    if (m) {
        return validateUtcDateParts(Number(m[1]), Number(m[3]) - 1, Number(m[4]), Number(m[5]), Number(m[6]));
    }

    // 2. English Month-Name DD YYYY HH:MM [KST], e.g. "DEC 08 2026 18:00 KST" or "Nov. 08, 2017 00:00 KST"
    m = /^([A-Za-z]+)(\.?)\s+(\d{1,2}),?\s+(\d{4})\s+(\d{1,2})\s*:\s*(\d{2})(?:\s*(?:KST|UTC\+9))?$/i.exec(s);
    if (m) {
        var token = m[1].toLowerCase();
        if (!Object.prototype.hasOwnProperty.call(MONTH_TOKENS, token)) return NaN;
        if (m[2] === '.' && !Object.prototype.hasOwnProperty.call(MONTH_DOT_ABBR, token)) return NaN;
        return validateUtcDateParts(Number(m[4]), MONTH_TOKENS[token], Number(m[3]), Number(m[5]), Number(m[6]));
    }

    return NaN;
}

function validateUtcDateParts(year, monthIdx, day, hour, minute) {
    if (!Number.isInteger(year) || !Number.isInteger(monthIdx) || !Number.isInteger(day) ||
        !Number.isInteger(hour) || !Number.isInteger(minute)) {
        return NaN;
    }
    if (monthIdx < 0 || monthIdx > 11 || day < 1 || day > 31 || hour < 0 || hour > 23 || minute < 0 || minute > 59) {
        return NaN;
    }
    var ms = Date.UTC(year, monthIdx, day, hour, minute, 0, 0);
    var d = new Date(ms);
    if (d.getUTCFullYear() !== year || d.getUTCMonth() !== monthIdx || d.getUTCDate() !== day ||
        d.getUTCHours() !== hour || d.getUTCMinutes() !== minute) {
        return NaN;
    }
    return ms;
}

function normalizePollutant(raw) {
    if (typeof raw !== 'string') return '';
    var up = raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (up === 'PM10') return 'PM10';
    if (up === 'PM25' || up === 'PM2P5') return 'PM25';
    return '';
}

function classifyAirKoreaHue(rgb) {
    var r = rgb[0], g = rgb[1], b = rgb[2];
    if (b > g && g > r && b >= 180) return 'blue';
    if (b >= 200 && b - r >= 25 && g >= r + 15 && g <= b + 5) return 'blue';
    if (g - Math.max(r, b) >= 35) return 'green';
    if (Math.abs(r - g) <= 32 && r >= 85 && b <= 45) return 'yellow';
    if (r - Math.max(g, b) >= 35) return 'red';
    return 'other';
}

function isSaturatedLegendColor(r, g, b) {
    var hue = classifyAirKoreaHue([r, g, b]);
    if (hue !== 'other') return true;
    return Math.max(r, g, b) - Math.min(r, g, b) >= 35;
}

function normalizeBbox(raw, width, height) {
    if (!Array.isArray(raw) || raw.length !== 4) return null;
    var vals = raw.map(Number);
    if (!vals.every(Number.isFinite)) return null;
    var x1 = Math.max(0, Math.min(width - 1, Math.round(vals[0])));
    var y1 = Math.max(0, Math.min(height - 1, Math.round(vals[1])));
    var x2 = Math.max(1, Math.min(width, Math.round(vals[2])));
    var y2 = Math.max(1, Math.min(height, Math.round(vals[3])));
    if (x2 <= x1 || y2 <= y1) return null;
    return [x1, y1, x2, y2];
}

function hasNearTick(ticks, candidates) {
    for (var i = 0; i < ticks.length; i++) {
        for (var j = 0; j < candidates.length; j++) {
            if (Math.abs(ticks[i] - candidates[j]) <= 1) return true;
        }
    }
    return false;
}

function validateAndDeriveTicks(rawTicks, pollutant) {
    if (!Array.isArray(rawTicks) || rawTicks.length < 4) return null;
    var ticks = rawTicks.map(Number);
    if (!ticks.every(function (v) { return Number.isFinite(v) && v >= 0; })) return null;
    for (var i = 1; i < ticks.length; i++) {
        if (ticks[i] <= ticks[i - 1]) return null;
    }
    if (ticks[0] > 5) return null;

    var maxTick = ticks[ticks.length - 1];
    if (pollutant === 'PM10') {
        if (maxTick < 150 || maxTick > 325) return null;
        if (!hasNearTick(ticks, [30, 31]) || !hasNearTick(ticks, [80, 81]) || !hasNearTick(ticks, [150, 151])) {
            return null;
        }
        return {
            ticks: ticks,
            bounds: [[0, 30], [31, 80], [81, 150], [151, 320]]
        };
    }

    if (pollutant === 'PM25') {
        if (maxTick < 75 || maxTick > 205) return null;
        var hasModern = hasNearTick(ticks, [15, 16]) && hasNearTick(ticks, [35, 36]) && hasNearTick(ticks, [75, 76]);
        var hasPre2018 = hasNearTick(ticks, [15]) && hasNearTick(ticks, [50]) && hasNearTick(ticks, [100]);
        if (!hasModern && !hasPre2018) return null;
        var isPre2018Discrete = false;
        if (ticks.length >= 25 && hasPre2018) {
            var idxGY = Math.min(ticks.length - 1, Math.round(ticks.length * 15 / 35));
            var idxYR = Math.min(ticks.length - 1, Math.round(ticks.length * 25 / 35));
            isPre2018Discrete = ticks[idxGY] >= 48 && ticks[idxYR] >= 95 &&
                ticks.indexOf(46) !== -1 && ticks.indexOf(50) !== -1 && ticks.indexOf(55) !== -1 &&
                ticks.indexOf(95) !== -1 && ticks.indexOf(100) !== -1 && ticks.indexOf(110) !== -1;
        }
        if ((ticks.length < 25 && hasPre2018 && !hasNearTick(ticks, [35, 36])) || isPre2018Discrete) {
            if (maxTick < 100 || maxTick > 205) return null;
            // 2017 scale printed 0 / 15 / 50 / 100 / 200
            return {
                ticks: ticks,
                bounds: [[0, 15], [16, 50], [51, 100], [101, 200]]
            };
        }
        if (!hasModern) return null;
        return {
            ticks: ticks,
            bounds: [[0, 15], [16, 35], [36, 75], [76, 200]]
        };
    }

    return null;
}

function snapMapArea(pixels, bbox, width, height) {
    var radius = 20;
    var leftMin = Math.max(0, bbox[0] - radius);
    var leftMax = Math.min(width - 150, bbox[0] + radius);
    var rightMin = Math.max(leftMin + 150, bbox[2] - radius);
    var rightMax = Math.min(width, bbox[2] + radius);
    var topMin = Math.max(0, bbox[1] - radius);
    var topMax = Math.min(height - 150, bbox[1] + radius);
    var botMin = Math.max(topMin + 150, bbox[3] - radius);
    var botMax = Math.min(height, bbox[3] + radius);

    var yMidStart = Math.max(0, Math.round(bbox[1] + (bbox[3] - bbox[1]) * 0.1));
    var yMidEnd = Math.min(height - 1, Math.round(bbox[3] - (bbox[3] - bbox[1]) * 0.1));
    var xMidStart = Math.max(0, Math.round(bbox[0] + (bbox[2] - bbox[0]) * 0.1));
    var xMidEnd = Math.min(width - 1, Math.round(bbox[2] - (bbox[2] - bbox[0]) * 0.1));
    var ySpan = Math.max(1, yMidEnd - yMidStart + 1);
    var xSpan = Math.max(1, xMidEnd - xMidStart + 1);

    var colDarkMemo = {};
    function colDarkFrac(x) {
        if (x < 0 || x >= width) return 0;
        if (colDarkMemo[x] !== undefined) return colDarkMemo[x];
        var cnt = 0;
        for (var y = yMidStart; y <= yMidEnd; y++) {
            var r = getPx(pixels, 0, x, y, 0), g = getPx(pixels, 0, x, y, 1), b = getPx(pixels, 0, x, y, 2);
            if (Math.max(r, g, b) < 120 && Math.max(r, g, b) - Math.min(r, g, b) < 35) cnt += 1;
        }
        colDarkMemo[x] = cnt / ySpan;
        return colDarkMemo[x];
    }

    var rowDarkMemo = {};
    function rowDarkFrac(y) {
        if (y < 0 || y >= height) return 0;
        if (rowDarkMemo[y] !== undefined) return rowDarkMemo[y];
        var cnt = 0;
        for (var x = xMidStart; x <= xMidEnd; x++) {
            var r = getPx(pixels, 0, x, y, 0), g = getPx(pixels, 0, x, y, 1), b = getPx(pixels, 0, x, y, 2);
            if (Math.max(r, g, b) < 120 && Math.max(r, g, b) - Math.min(r, g, b) < 35) cnt += 1;
        }
        rowDarkMemo[y] = cnt / xSpan;
        return rowDarkMemo[y];
    }

    function isThinDarkCol(x) {
        if (colDarkFrac(x) < 0.45) return false;
        var run = 1;
        for (var lx = x - 1; lx >= Math.max(0, x - 5) && colDarkFrac(lx) >= 0.45; lx--) run += 1;
        for (var rx = x + 1; rx <= Math.min(width - 1, x + 5) && colDarkFrac(rx) >= 0.45; rx++) run += 1;
        return run <= 4;
    }

    function isThinDarkRow(y) {
        if (rowDarkFrac(y) < 0.45) return false;
        var run = 1;
        for (var ty = y - 1; ty >= Math.max(0, y - 5) && rowDarkFrac(ty) >= 0.45; ty--) run += 1;
        for (var by = y + 1; by <= Math.min(height - 1, y + 5) && rowDarkFrac(by) >= 0.45; by++) run += 1;
        return run <= 4;
    }

    function colNonWhiteFrac(x) {
        var cnt = 0;
        for (var y = yMidStart; y <= yMidEnd; y++) {
            var r = getPx(pixels, 0, x, y, 0), g = getPx(pixels, 0, x, y, 1), b = getPx(pixels, 0, x, y, 2);
            if (Math.min(r, g, b) < 245) cnt += 1;
        }
        return cnt / ySpan;
    }

    function rowNonWhiteFrac(y) {
        var cnt = 0;
        for (var x = xMidStart; x <= xMidEnd; x++) {
            var r = getPx(pixels, 0, x, y, 0), g = getPx(pixels, 0, x, y, 1), b = getPx(pixels, 0, x, y, 2);
            if (Math.min(r, g, b) < 245) cnt += 1;
        }
        return cnt / xSpan;
    }

    var left = bbox[0];
    var bestLeftDark = 0;
    for (var x = leftMin; x <= leftMax; x++) {
        var df = colDarkFrac(x);
        if (isThinDarkCol(x) && df >= bestLeftDark) {
            bestLeftDark = df;
            left = x + 1;
        }
    }
    if (bestLeftDark === 0) {
        for (var x2 = leftMin; x2 <= leftMax; x2++) {
            if (x2 > 0 && colNonWhiteFrac(x2 - 1) < 0.25 && colNonWhiteFrac(x2) >= 0.6 && colDarkFrac(x2) < 0.45) {
                left = x2;
                break;
            }
        }
    }

    var right = bbox[2];
    var bestRightDark = 0;
    for (var rx = rightMin; rx <= Math.min(width - 1, rightMax); rx++) {
        var rdf = colDarkFrac(rx);
        if (isThinDarkCol(rx) && rdf > bestRightDark) {
            bestRightDark = rdf;
            right = rx;
        }
    }
    if (bestRightDark === 0) {
        for (var rx2 = Math.min(width - 1, rightMax); rx2 >= rightMin; rx2--) {
            if (rx2 > 0 && rx2 < width && colNonWhiteFrac(rx2 - 1) >= 0.6 && colDarkFrac(rx2 - 1) < 0.45 &&
                (rx2 >= width - 1 || colNonWhiteFrac(rx2) < 0.25)) {
                right = rx2;
                break;
            }
        }
    }

    var top = bbox[1];
    var bestTopDark = 0;
    for (var y = topMin; y <= topMax; y++) {
        var tdf = rowDarkFrac(y);
        if (isThinDarkRow(y) && tdf >= bestTopDark) {
            bestTopDark = tdf;
            top = y + 1;
        }
    }
    if (bestTopDark === 0) {
        for (var y2 = topMin; y2 <= topMax; y2++) {
            if (y2 > 0 && rowNonWhiteFrac(y2 - 1) < 0.25 && rowNonWhiteFrac(y2) >= 0.6 && rowDarkFrac(y2) < 0.45) {
                top = y2;
                break;
            }
        }
    }

    var bottom = bbox[3];
    var bestBotDark = 0;
    for (var by = botMin; by <= Math.min(height - 1, botMax); by++) {
        var bdf = rowDarkFrac(by);
        if (isThinDarkRow(by) && bdf > bestBotDark) {
            bestBotDark = bdf;
            bottom = by;
        }
    }
    if (bestBotDark === 0) {
        for (var by2 = Math.min(height - 1, botMax); by2 >= botMin; by2--) {
            if (by2 > 0 && by2 < height && rowNonWhiteFrac(by2 - 1) >= 0.6 && rowDarkFrac(by2 - 1) < 0.45 &&
                (by2 >= height - 1 || rowNonWhiteFrac(by2) < 0.25)) {
                bottom = by2;
                break;
            }
        }
    }

    if (right - left < 150 || bottom - top < 150 || left < 0 || top < 0 || right > width || bottom > height) {
        return null;
    }
    return { left: left, right: right, top: top, bottom: bottom };
}

function longestTrueRun(arr) {
    var bestStart = -1, bestEnd = -1, curStart = -1;
    for (var i = 0; i < arr.length; i++) {
        if (arr[i]) {
            if (curStart === -1) curStart = i;
        } else if (curStart !== -1) {
            if (i - 1 - curStart > bestEnd - bestStart) {
                bestStart = curStart;
                bestEnd = i - 1;
            }
            curStart = -1;
        }
    }
    if (curStart !== -1 && arr.length - 1 - curStart > bestEnd - bestStart) {
        bestStart = curStart;
        bestEnd = arr.length - 1;
    }
    return bestStart === -1 ? null : { start: bestStart, end: bestEnd };
}

function snapLegendBar(pixels, bbox, orientation, width, height) {
    var pad = 20;
    var wx1 = Math.max(0, bbox[0] - pad);
    var wy1 = Math.max(0, bbox[1] - pad);
    var wx2 = Math.min(width - 1, bbox[2] + pad);
    var wy2 = Math.min(height - 1, bbox[3] + pad);

    if (orientation === 'horizontal') {
        var rowCounts = [];
        var maxRowCnt = 0;
        for (var y = wy1; y <= wy2; y++) {
            var cnt = 0;
            for (var x = wx1; x <= wx2; x++) {
                if (getPx(pixels, 0, x, y, 3) === 255 &&
                    isSaturatedLegendColor(getPx(pixels, 0, x, y, 0), getPx(pixels, 0, x, y, 1), getPx(pixels, 0, x, y, 2))) {
                    cnt += 1;
                }
            }
            rowCounts.push(cnt);
            if (cnt > maxRowCnt) maxRowCnt = cnt;
        }
        if (maxRowCnt < 80) return null;
        var yRun = longestTrueRun(rowCounts.map(function (c) { return c >= maxRowCnt * 0.7; }));
        if (!yRun) return null;
        var yTop = wy1 + yRun.start;
        var yBottom = wy1 + yRun.end;
        // Trim 1-2px outer anti-aliasing border if bar is thick enough
        if (yBottom - yTop + 1 >= 7) {
            yTop += 2;
            yBottom -= 2;
        }
        if (yBottom - yTop + 1 < 3) return null;

        var colHit = [];
        var thickness = yBottom - yTop + 1;
        for (var cx = wx1; cx <= wx2; cx++) {
            var cHits = 0;
            for (var ry = yTop; ry <= yBottom; ry++) {
                if (getPx(pixels, 0, cx, ry, 3) === 255 &&
                    isSaturatedLegendColor(getPx(pixels, 0, cx, ry, 0), getPx(pixels, 0, cx, ry, 1), getPx(pixels, 0, cx, ry, 2))) {
                    cHits += 1;
                }
            }
            colHit.push(cHits >= Math.ceil(thickness * 0.6));
        }
        var xRun = longestTrueRun(colHit);
        if (!xRun || xRun.end - xRun.start + 1 < 80) return null;
        var xs = wx1 + xRun.start;
        var xe = wx1 + xRun.end;
        // Require white or clean margin only as metadata if detectable (top & bottom outside bar)
        var marginOuter1 = yTop >= 7 ? yTop - 7 : null;
        var marginOuter2 = yBottom + 7 < height ? yBottom + 7 : null;
        return {
            xStart: xs,
            xEnd: xe,
            yStart: yTop,
            yEnd: yBottom,
            marginOuter1: marginOuter1,
            marginOuter2: marginOuter2
        };
    }

    // vertical orientation
    var colCounts = [];
    var maxColCnt = 0;
    for (var vx = wx1; vx <= wx2; vx++) {
        var vcnt = 0;
        for (var vy = wy1; vy <= wy2; vy++) {
            if (getPx(pixels, 0, vx, vy, 3) === 255 &&
                isSaturatedLegendColor(getPx(pixels, 0, vx, vy, 0), getPx(pixels, 0, vx, vy, 1), getPx(pixels, 0, vx, vy, 2))) {
                vcnt += 1;
            }
        }
        colCounts.push(vcnt);
        if (vcnt > maxColCnt) maxColCnt = vcnt;
    }
    if (maxColCnt < 80) return null;
    var vxRun = longestTrueRun(colCounts.map(function (c) { return c >= maxColCnt * 0.7; }));
    if (!vxRun) return null;
    var xLeft = wx1 + vxRun.start;
    var xRight = wx1 + vxRun.end;
    if (xRight - xLeft + 1 >= 7) {
        xLeft += 2;
        xRight -= 2;
    }
    if (xRight - xLeft + 1 < 3) return null;

    var rowHit = [];
    var barWidth = xRight - xLeft + 1;
    for (var cy = wy1; cy <= wy2; cy++) {
        var rHits = 0;
        for (var rx = xLeft; rx <= xRight; rx++) {
            if (getPx(pixels, 0, rx, cy, 3) === 255 &&
                isSaturatedLegendColor(getPx(pixels, 0, rx, cy, 0), getPx(pixels, 0, rx, cy, 1), getPx(pixels, 0, rx, cy, 2))) {
                rHits += 1;
            }
        }
        rowHit.push(rHits >= Math.ceil(barWidth * 0.6));
    }
    var vyRun = longestTrueRun(rowHit);
    if (!vyRun || vyRun.end - vyRun.start + 1 < 80) return null;
    var ys = wy1 + vyRun.start;
    var ye = wy1 + vyRun.end;
    return {
        xStart: xLeft,
        xEnd: xRight,
        yStart: ys,
        yEnd: ye,
        marginOuter1: null,
        marginOuter2: null
    };
}

function snapExclusionBox(bar, rawBox, mapArea, width, height) {
    var overlaps = !(bar.xEnd < mapArea.left || bar.xStart >= mapArea.right ||
        bar.yEnd < mapArea.top || bar.yStart >= mapArea.bottom);
    if (!overlaps && !rawBox) return null;

    var box = rawBox ? normalizeBbox(rawBox, width, height) : null;
    var ex;
    if (box) {
        ex = {
            left: Math.min(box[0], Math.max(0, bar.xStart - 10)),
            right: Math.max(box[2], Math.min(width, bar.xEnd + 10)),
            top: Math.min(box[1], Math.max(0, bar.yStart - 10)),
            bottom: Math.max(box[3], Math.min(height, bar.yEnd + 10))
        };
    } else if (overlaps) {
        ex = {
            left: Math.max(0, bar.xStart - 16),
            right: Math.min(width, bar.xEnd + 16),
            top: Math.max(0, bar.yStart - 34),
            bottom: Math.min(height, bar.yEnd + 26)
        };
    } else {
        return null;
    }

    var boxOverlapsMap = !(ex.right <= mapArea.left || ex.left >= mapArea.right ||
        ex.bottom <= mapArea.top || ex.top >= mapArea.bottom);
    if (!boxOverlapsMap && !overlaps) return null;

    var ix = Math.max(0, Math.min(ex.right, mapArea.right) - Math.max(ex.left, mapArea.left));
    var iy = Math.max(0, Math.min(ex.bottom, mapArea.bottom) - Math.max(ex.top, mapArea.top));
    var mapPx = (mapArea.right - mapArea.left) * (mapArea.bottom - mapArea.top);
    if (ix * iy > mapPx * 0.35) return null;
    return ex;
}

function sampleLegendLine(pixels, frame, bar, orientation, blankThreshold) {
    var blankMin = Number.isFinite(blankThreshold) ? blankThreshold : 225;
    var cols = [];
    if (orientation === 'horizontal') {
        var ySpan = bar.yEnd - bar.yStart + 1;
        for (var x = bar.xStart; x <= bar.xEnd; x++) {
            var sr = 0, sg = 0, sb = 0;
            for (var y = bar.yStart; y <= bar.yEnd; y++) {
                if (getPx(pixels, frame, x, y, 3) !== 255) throw invalid('legend-bar-alpha');
                var r = getPx(pixels, frame, x, y, 0), g = getPx(pixels, frame, x, y, 1), b = getPx(pixels, frame, x, y, 2);
                if (!isByte(r) || !isByte(g) || !isByte(b)) throw invalid('legend-bar-rgb');
                sr += r; sg += g; sb += b;
            }
            var avg = [sr / ySpan, sg / ySpan, sb / ySpan];
            if (Math.min(avg[0], avg[1], avg[2]) >= blankMin) throw invalid('legend-bar-blank');
            cols.push(avg);
        }
    } else {
        var xSpan = bar.xEnd - bar.xStart + 1;
        for (var y2 = bar.yStart; y2 <= bar.yEnd; y2++) {
            var vr = 0, vg = 0, vb = 0;
            for (var x2 = bar.xStart; x2 <= bar.xEnd; x2++) {
                if (getPx(pixels, frame, x2, y2, 3) !== 255) throw invalid('legend-bar-alpha');
                var r2 = getPx(pixels, frame, x2, y2, 0), g2 = getPx(pixels, frame, x2, y2, 1), b2 = getPx(pixels, frame, x2, y2, 2);
                if (!isByte(r2) || !isByte(g2) || !isByte(b2)) throw invalid('legend-bar-rgb');
                vr += r2; vg += g2; vb += b2;
            }
            var avg2 = [vr / xSpan, vg / xSpan, vb / xSpan];
            if (Math.min(avg2[0], avg2[1], avg2[2]) >= blankMin) throw invalid('legend-bar-blank');
            cols.push(avg2);
        }
    }
    return cols;
}

function segmentFourHues(cols, direction) {
    var expectedOrder = direction === 'low_to_high'
        ? ['blue', 'green', 'yellow', 'red']
        : ['red', 'yellow', 'green', 'blue'];
    var minSegLen = Math.max(8, Math.floor(cols.length * 0.08));
    var rawHues = cols.map(classifyAirKoreaHue);

    // Bridge single-pixel dithered transitions only inside adjacent hue boundaries
    var hues = rawHues.slice();
    for (var i = 1; i < hues.length - 1; i++) {
        if (hues[i] === 'other' && hues[i - 1] !== 'other' && hues[i + 1] !== 'other') {
            hues[i] = hues[i - 1];
        }
    }

    var classifiedCount = hues.filter(function (h) { return h !== 'other'; }).length;
    if (classifiedCount < cols.length * 0.9) return null;

    var blocks = [];
    for (var p = 0; p < hues.length; p++) {
        var h = hues[p];
        if (h === 'other') continue;
        if (blocks.length === 0 || blocks[blocks.length - 1].hue !== h) {
            blocks.push({ hue: h, start: p, end: p, count: 1 });
        } else {
            blocks[blocks.length - 1].end = p;
            blocks[blocks.length - 1].count += 1;
        }
    }

    // Keep major blocks aligned to expected order while rejecting tiny spurious out-of-order noise
    var major = blocks.filter(function (b) { return b.end - b.start + 1 >= 3; });
    if (major.length !== 4) return null;
    for (var bi = 0; bi < 4; bi++) {
        if (major[bi].hue !== expectedOrder[bi]) return null;
        if (major[bi].end - major[bi].start + 1 < minSegLen) return null;
    }

    var basePos = 0; // relative index inside bar [0..cols.length-1]
    return major.map(function (b) {
        var gradeIndex = b.hue === 'blue' ? 0 : b.hue === 'green' ? 1 : b.hue === 'yellow' ? 2 : 3;
        return {
            hue: b.hue,
            gradeIndex: gradeIndex,
            relStart: basePos + b.start,
            relEnd: basePos + b.end
        };
    });
}

function detectLegendStyle(cols, segments) {
    // Check average maxFlatRun ratio within green/yellow/red: discrete bars have clean >=12px steps across bands
    var stepRuns = 0;
    for (var i = 0; i < segments.length; i++) {
        var seg = segments[i];
        var run = maxFlatRun(cols, seg.relStart, seg.relEnd, 4);
        if (run >= 11) stepRuns += 1;
    }
    return stepRuns >= 3 ? 'discrete' : 'continuous';
}

function validateLegendFrame(cols, expectedSegs, orientation, bar, style) {
    var offsetBase = orientation === 'horizontal' ? bar.xStart : bar.yStart;
    for (var si = 0; si < expectedSegs.length; si++) {
        var seg = expectedSegs[si];
        var relStart = seg.posStart - offsetBase;
        var relEnd = seg.posEnd - offsetBase;
        var segLen = relEnd - relStart + 1;
        var runTol = 8;
        var flatRun = maxFlatRun(cols, relStart, relEnd, runTol);
        var defaultCap = style === 'discrete'
            ? Math.max(18, Math.ceil(segLen * 0.45))
            : Math.max(14, Math.ceil(segLen * 0.42));
        var cap = Number.isInteger(seg.maxFlatRunLimit) && seg.maxFlatRunLimit >= 1
            ? seg.maxFlatRunLimit
            : defaultCap;
        if (flatRun > cap) {
            throw invalid('legend-flat-segment');
        }
        var distinct = countDistinctLevels(cols, relStart, relEnd, 6);
        var minLevels = Math.min(3, Math.max(2, Math.floor(segLen / 18)));
        if (distinct < minLevels) {
            throw invalid('legend-collapsed-levels');
        }
        // Check hue consistency on segment interior (>= 80% expected hue, ignoring 1px border transition)
        var innerStart = relStart + (segLen >= 10 ? 1 : 0);
        var innerEnd = relEnd - (segLen >= 10 ? 1 : 0);
        var hueOk = 0;
        var innerTotal = innerEnd - innerStart + 1;
        for (var i = innerStart; i <= innerEnd; i++) {
            if (classifyAirKoreaHue(cols[i]) === seg.hue) hueOk += 1;
        }
        if (hueOk < innerTotal * 0.8) {
            throw invalid('legend-hue-mismatch');
        }
    }
}

function extractLegendBarProfile(pixels, bar, orientation, direction) {
    var frameCount = pixels.shape.length === 4 ? pixels.shape[0] : 1;
    var f0Cols = sampleLegendLine(pixels, 0, bar, orientation);
    var majorSegs = segmentFourHues(f0Cols, direction);
    if (!majorSegs) {
        throw invalid('legend-hue-order-mismatch');
    }

    var style = detectLegendStyle(f0Cols, majorSegs);
    var offsetBase = orientation === 'horizontal' ? bar.xStart : bar.yStart;
    var profileSegs = majorSegs.map(function (seg) {
        return {
            hue: seg.hue,
            gradeIndex: seg.gradeIndex,
            posStart: offsetBase + seg.relStart,
            posEnd: offsetBase + seg.relEnd,
            maxFlatRun: maxFlatRun(f0Cols, seg.relStart, seg.relEnd, 8),
            distinctLevels: countDistinctLevels(f0Cols, seg.relStart, seg.relEnd, 6)
        };
    });

    // Validate all frames against frame 0 and per-segment flat-run/level constraints
    for (var f = 0; f < frameCount; f++) {
        var cols = f === 0 ? f0Cols : sampleLegendLine(pixels, f, bar, orientation);
        validateLegendFrame(cols, profileSegs, orientation, bar, style);
        if (f > 0) {
            var sumDrift = 0;
            for (var p = 0; p < cols.length; p++) {
                var d = distance(cols[p], f0Cols[p]);
                if (d > 75) throw invalid('legend-frame-drift');
                sumDrift += d;
            }
            if (sumDrift / cols.length > 25) {
                throw invalid('legend-frame-drift');
            }
        }
    }

    // Check optional clean margin strips outside horizontal bar when within map/legend box
    if (orientation === 'horizontal' && Number.isInteger(bar.marginOuter1) && Number.isInteger(bar.marginOuter2)) {
        for (var f2 = 0; f2 < frameCount; f2++) {
            var ys = [bar.marginOuter1, bar.marginOuter2];
            for (var m = 0; m < 2; m++) {
                for (var x = bar.xStart; x <= bar.xEnd; x++) {
                    if (getPx(pixels, f2, x, ys[m], 3) !== 255) throw invalid('legend-margin-alpha');
                    var mr = getPx(pixels, f2, x, ys[m], 0);
                    var mg = getPx(pixels, f2, x, ys[m], 1);
                    var mb = getPx(pixels, f2, x, ys[m], 2);
                    if (!isByte(mr) || !isByte(mg) || !isByte(mb)) throw invalid('legend-margin-rgb');
                }
            }
        }
    }

    // Build compact ordered LUT per grade segment with normalized u in [0, 1] from low-to-high within that segment
    var lut = [];
    for (var s = 0; s < majorSegs.length; s++) {
        var mseg = majorSegs[s];
        var len = mseg.relEnd - mseg.relStart + 1;
        var samples = Math.min(len, 16);
        for (var k = 0; k < samples; k++) {
            var frac = samples === 1 ? 0.5 : k / (samples - 1);
            var uLowToHigh = direction === 'low_to_high' ? frac : (1 - frac);
            var idx = Math.min(mseg.relEnd, Math.max(mseg.relStart, Math.round(mseg.relStart + frac * (len - 1))));
            var rawRgb = f0Cols[idx];
            lut.push({
                gradeIndex: mseg.gradeIndex,
                u: Number(uLowToHigh.toFixed(4)),
                rgb: [Math.round(rawRgb[0]), Math.round(rawRgb[1]), Math.round(rawRgb[2])]
            });
        }
    }

    return {
        style: style,
        segments: profileSegs,
        lut: lut
    };
}

function matchLutColor(rgb, lut) {
    var bestL2 = Infinity;
    var bestLinf = Infinity;
    var bestSeg = -1;
    var bestU = 0;
    for (var i = 0; i < lut.length; i++) {
        var cur = lut[i];
        var p = cur.rgb;
        var dr0 = Math.abs(rgb[0] - p[0]);
        var dg0 = Math.abs(rgb[1] - p[1]);
        var db0 = Math.abs(rgb[2] - p[2]);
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
                var t = ((rgb[0] - p[0]) * dx + (rgb[1] - p[1]) * dy + (rgb[2] - p[2]) * dz) / denom;
                if (t < 0) t = 0;
                else if (t > 1) t = 1;
                var pr = p[0] + t * dx, pg = p[1] + t * dy, pb = p[2] + t * dz;
                var dr = Math.abs(rgb[0] - pr), dg = Math.abs(rgb[1] - pg), db = Math.abs(rgb[2] - pb);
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
    return bestSeg !== -1 ? { gradeIndex: bestSeg, u: bestU, linf: bestLinf } : null;
}

function measureMapLegendCoverage(pixels, mapArea, exclusionBox, lutOrLegend, frameIndex) {
    var fIdx = Number.isInteger(frameIndex) ? frameIndex : 0;
    var isLegendObj = lutOrLegend && !Array.isArray(lutOrLegend);
    var bands = (isLegendObj && lutOrLegend.style === 'discrete' && Array.isArray(lutOrLegend.bands))
        ? lutOrLegend.bands
        : null;
    var lut = isLegendObj ? lutOrLegend.lut : lutOrLegend;
    var mw = mapArea.right - mapArea.left;
    var mh = mapArea.bottom - mapArea.top;
    var stepX = Math.max(1, Math.floor(mw / 20));
    var stepY = Math.max(1, Math.floor(mh / 20));
    var total = 0;
    var matched = 0;
    for (var y = mapArea.top + Math.floor(stepY / 2); y < mapArea.bottom; y += stepY) {
        for (var x = mapArea.left + Math.floor(stepX / 2); x < mapArea.right; x += stepX) {
            if (exclusionBox && x >= exclusionBox.left && x <= exclusionBox.right &&
                y >= exclusionBox.top && y <= exclusionBox.bottom) {
                continue;
            }
            total += 1;
            if (getPx(pixels, fIdx, x, y, 3) !== 255) continue;
            var rgb = [getPx(pixels, fIdx, x, y, 0), getPx(pixels, fIdx, x, y, 1), getPx(pixels, fIdx, x, y, 2)];
            if (bands) {
                for (var bi = 0; bi < bands.length; bi++) {
                    if (distance(rgb, bands[bi].rgb) <= 18) {
                        matched += 1;
                        break;
                    }
                }
            } else if (lut) {
                var m = matchLutColor(rgb, lut);
                if (m && m.linf <= 18) matched += 1;
            }
        }
    }
    return total > 0 ? matched / total : 0;
}

function hasChangingHeaderInk(pixels, mapArea, bar, width, height) {
    var frameCount = pixels.shape.length === 4 ? pixels.shape[0] : 1;
    if (frameCount <= 1) return true;
    var lastFrame = frameCount - 1;
    var barLeft = bar.xStart - 4;
    var barRight = bar.xEnd + 4;
    var barTop = bar.yStart - 4;
    var barBot = bar.yEnd + 4;
    var mapLeft = mapArea.left - 2;
    var mapRight = mapArea.right + 1;
    var mapTop = mapArea.top - 2;
    var mapBot = mapArea.bottom + 1;

    var darkInkCount = 0;
    var changedCount = 0;

    for (var y = 0; y < height; y++) {
        var inMapY = y >= mapTop && y <= mapBot;
        var inBarY = y >= barTop && y <= barBot;
        for (var x = 0; x < width; x++) {
            if (inMapY && x >= mapLeft && x <= mapRight) continue;
            if (inBarY && x >= barLeft && x <= barRight) continue;
            if (getPx(pixels, 0, x, y, 3) !== 255 || getPx(pixels, lastFrame, x, y, 3) !== 255) continue;
            var r0 = getPx(pixels, 0, x, y, 0);
            var g0 = getPx(pixels, 0, x, y, 1);
            var b0 = getPx(pixels, 0, x, y, 2);
            var rl = getPx(pixels, lastFrame, x, y, 0);
            var gl = getPx(pixels, lastFrame, x, y, 1);
            var bl = getPx(pixels, lastFrame, x, y, 2);
            var dark0 = Math.max(r0, g0, b0) < 180;
            var darkL = Math.max(rl, gl, bl) < 180;
            if (dark0) darkInkCount += 1;
            if ((dark0 || darkL) && distance([r0, g0, b0], [rl, gl, bl]) > 40) {
                changedCount += 1;
            }
            if (darkInkCount >= 20 && changedCount >= 10) return true;
        }
    }
    return darkInkCount >= 20 && changedCount >= 10;
}

function validateLegendAgainstLut(f0Cols, legend) {
    var bar = legend.bar;
    var offsetBase = legend.orientation === 'horizontal' ? bar.xStart : bar.yStart;
    var direction = legend.direction;
    var segByGrade = {};
    var lutByGrade = { 0: [], 1: [], 2: [], 3: [] };

    for (var si = 0; si < legend.segments.length; si++) {
        var seg = legend.segments[si];
        var relStart = seg.posStart - offsetBase;
        var relEnd = seg.posEnd - offsetBase;
        if (relStart < 0 || relEnd >= f0Cols.length || relEnd < relStart) {
            throw invalid('legend-lut-mismatch');
        }
        segByGrade[seg.gradeIndex] = { relStart: relStart, relEnd: relEnd, sum: 0, count: 0 };
    }

    var totalSum = 0;
    var totalCount = 0;
    for (var li = 0; li < legend.lut.length; li++) {
        var entry = legend.lut[li];
        var sg = segByGrade[entry.gradeIndex];
        if (!sg || !Array.isArray(entry.rgb) || entry.rgb.length !== 3) {
            throw invalid('legend-lut-mismatch');
        }
        var segLen = sg.relEnd - sg.relStart + 1;
        var frac = direction === 'low_to_high' ? entry.u : (1 - entry.u);
        var idx = Math.min(sg.relEnd, Math.max(sg.relStart, Math.round(sg.relStart + frac * (segLen - 1))));
        var d = distance(f0Cols[idx], entry.rgb);
        if (d > 45) throw invalid('legend-lut-mismatch');
        sg.sum += d;
        sg.count += 1;
        totalSum += d;
        totalCount += 1;
        lutByGrade[entry.gradeIndex].push(entry);
    }

    if (totalCount === 0 || (totalSum / totalCount) > 12) {
        throw invalid('legend-lut-mismatch');
    }
    for (var gi = 0; gi < 4; gi++) {
        var info = segByGrade[gi];
        var segLut = lutByGrade[gi];
        if (!info || info.count === 0 || !segLut || segLut.length === 0) {
            throw invalid('legend-lut-mismatch');
        }
        if ((info.sum / info.count) > 15) {
            throw invalid('legend-lut-mismatch');
        }
        var colSum = 0;
        var colCnt = 0;
        for (var p = info.relStart; p <= info.relEnd; p++) {
            var m = matchLutColor(f0Cols[p], segLut);
            if (!m || m.linf > 45) throw invalid('legend-lut-mismatch');
            colSum += m.linf;
            colCnt += 1;
        }
        if (colCnt > 0 && (colSum / colCnt) > 15) {
            throw invalid('legend-lut-mismatch');
        }
    }
}

function parseOptionalProposalTimestamp(raw) {
    if (raw === undefined || raw === null) {
        return { provided: false, valid: false, text: null, ms: NaN };
    }
    if (typeof raw !== 'string') {
        return { provided: true, valid: false, text: null, ms: NaN };
    }
    var trimmed = raw.trim();
    if (!trimmed) {
        return { provided: true, valid: false, text: null, ms: NaN };
    }
    var ms = parseKstTimestamp(trimmed);
    return {
        provided: true,
        valid: Number.isFinite(ms),
        text: trimmed,
        ms: ms
    };
}

/**
 * Validate LLM proposal and deterministically refine & verify against GIF pixels.
 * Fail-closed: throws Error('INVALID_IMAGE') with .reason on any mismatch.
 */
function refineAndVerify(pixels, proposal, options) {
    var opts = options || {};
    var shape = pixels && pixels.shape;
    if (!shape || shape.length !== 4 || !Number.isInteger(shape[0]) || shape[0] <= 0 || shape[3] !== 4) {
        throw invalid('invalid-shape');
    }
    var frameCount = shape[0];
    var width = shape[1];
    var height = shape[2];

    if (!proposal || typeof proposal !== 'object') {
        throw invalid('llm-invalid-proposal');
    }
    if (Number(proposal.canvas_width) !== width || Number(proposal.canvas_height) !== height) {
        throw invalid('llm-canvas-mismatch');
    }

    var pollutant = normalizePollutant(proposal.pollutant);
    if (!pollutant) {
        throw invalid('llm-invalid-pollutant');
    }
    if (opts.streamType && pollutant !== opts.streamType) {
        throw invalid('llm-pollutant-mismatch');
    }

    var orientation = proposal.legend_orientation;
    var direction = proposal.legend_direction;
    if (orientation !== 'horizontal' && orientation !== 'vertical') {
        throw invalid('llm-invalid-orientation');
    }
    if (direction !== 'low_to_high' && direction !== 'high_to_low') {
        throw invalid('llm-invalid-direction');
    }

    var tickInfo = validateAndDeriveTicks(proposal.legend_tick_numbers, pollutant);
    if (!tickInfo) {
        throw invalid('llm-invalid-ticks');
    }

    // Timestamp cross-check (frame 0..F-1 span and optional URL cycle start check)
    var firstTs = parseOptionalProposalTimestamp(proposal.first_frame_timestamp_kst);
    var lastTs = parseOptionalProposalTimestamp(proposal.last_frame_timestamp_kst);
    var firstKst = firstTs.text;
    var lastKst = lastTs.text;
    var firstMs = firstTs.ms;
    var lastMs = lastTs.ms;

    if (firstTs.provided && !firstTs.valid) {
        throw invalid('llm-invalid-timestamp');
    }
    if (lastTs.provided && !lastTs.valid) {
        throw invalid('llm-invalid-timestamp');
    }
    if (opts.requireTimestamps !== false) {
        if (!firstTs.provided) {
            throw invalid('llm-missing-timestamps');
        }
        if (frameCount > 1 && !lastTs.provided) {
            throw invalid('llm-missing-timestamps');
        }
    }
    if (firstTs.provided && lastTs.provided && (lastMs - firstMs) !== (frameCount - 1) * 3600000) {
        throw invalid('timestamp-span-mismatch');
    }
    if (Number.isFinite(opts.expectedStartMs)) {
        if (!firstTs.valid || firstMs !== opts.expectedStartMs) {
            throw invalid('timestamp-start-mismatch');
        }
    }

    var rawMapBbox = normalizeBbox(proposal.map_bbox_px, width, height);
    if (!rawMapBbox) {
        throw invalid('llm-invalid-map-bbox');
    }
    var mapArea = snapMapArea(pixels, rawMapBbox, width, height);
    if (!mapArea) {
        throw invalid('snap-map-area-failed');
    }

    var rawBarBbox = normalizeBbox(proposal.legend_bar_bbox_px, width, height);
    if (!rawBarBbox) {
        throw invalid('llm-invalid-legend-bbox');
    }
    var bar = snapLegendBar(pixels, rawBarBbox, orientation, width, height);
    if (!bar) {
        throw invalid('snap-legend-bar-failed');
    }

    if (frameCount > 1 && opts.requireTimestamps !== false &&
        !hasChangingHeaderInk(pixels, mapArea, bar, width, height)) {
        throw invalid('header-timestamp-pixels-missing');
    }

    var exclusionBox = snapExclusionBox(bar, proposal.legend_box_bbox_px, mapArea, width, height);
    var extractedLegend = extractLegendBarProfile(pixels, bar, orientation, direction);
    var effectiveStartMs = Number.isFinite(opts.expectedStartMs)
        ? opts.expectedStartMs
        : (Number.isFinite(firstMs)
            ? firstMs
            : (Number.isFinite(lastMs) ? (lastMs - (frameCount - 1) * 3600000) : NaN));
    if (pollutant === 'PM25' && sameBoundsTable(tickInfo.bounds, CANONICAL_PM25_PRE2018_BOUNDS)) {
        if (extractedLegend.style === 'continuous' ||
            (Number.isFinite(effectiveStartMs) && effectiveStartMs >= PM25_MODERN_CUTOFF_MS)) {
            throw invalid('llm-invalid-ticks');
        }
    }

    var calResult = opts.skipCoastline
        ? {
            ok: true,
            mainlandScore: 1,
            jejuScore: 1,
            overallScore: 1,
            projection: {
                kind: 'rect',
                lcc: null,
                coordi: coastlineData.invertNierLccApproxCoordi({ sx: 1, sy: 1, dxNorm: 0, dyNorm: 0 })
            }
        }
        : coastlineCalibrator.calibrateCoastline(pixels, mapArea, exclusionBox);

    if (!calResult.ok) {
        throw invalid(calResult.reason || 'coastline-calibration-failed');
    }

    var minFrameCoverage = 1;
    for (var cf = 0; cf < frameCount; cf++) {
        var frameCov = measureMapLegendCoverage(pixels, mapArea, exclusionBox, extractedLegend.lut, cf);
        if (frameCov < minFrameCoverage) minFrameCoverage = frameCov;
        if (frameCov < MIN_MAP_LEGEND_COVERAGE) {
            throw invalid('map-legend-coverage-low');
        }
    }
    var coverage = minFrameCoverage;

    var ticksObj = {};
    ticksObj[pollutant] = tickInfo.ticks;
    var boundsObj = {};
    boundsObj[pollutant] = tickInfo.bounds;

    var profile = {
        schemaVersion: 1,
        profileId: width + 'x' + height + '-' + pollutant.toLowerCase(),
        source: 'llm-calibrated',
        provider: opts.provider || null,
        canvas: { width: width, height: height },
        pollutant: pollutant,
        mapArea: mapArea,
        projection: calResult.projection,
        legend: {
            orientation: orientation,
            direction: direction,
            style: extractedLegend.style,
            bar: bar,
            exclusionBox: exclusionBox,
            segments: extractedLegend.segments,
            ticks: ticksObj,
            bounds: boundsObj,
            lut: extractedLegend.lut
        },
        overlayFilter: {
            enabled: proposal.has_overlays !== false,
            maxSearchRadius: 6,
            haloNeighborDarkMax: 155,
            curveTolerance: 16
        },
        verification: {
            frameCount: frameCount,
            firstFrameKst: firstKst || null,
            lastFrameKst: lastKst || null,
            coastlineScore: calResult.overallScore,
            jejuScore: calResult.jejuScore,
            mapLegendCoverage: Number(coverage.toFixed(4)),
            legendFramesVerified: frameCount
        }
    };

    return { ok: true, profile: profile, firstFrameMs: Number.isFinite(firstMs) ? firstMs : null };
}

function isRgbTriple(rgb) {
    return Array.isArray(rgb) && rgb.length === 3 && rgb.every(isByte);
}

function bandLimits(table) {
    return table.map(function (colour, i) {
        var nearest = Infinity;
        for (var j = 0; j < table.length; j++) {
            if (i !== j) {
                var d = distance(colour, table[j]);
                if (d < nearest) nearest = d;
            }
        }
        return nearest / 2;
    });
}

function colourIndexFromTable(rgb, table) {
    if (!isRgbTriple(rgb) || !Array.isArray(table) || table.length === 0) return -1;
    var best = -1;
    var nearest = Infinity;
    for (var i = 0; i < table.length; i++) {
        var delta = distance(rgb, table[i]);
        if (delta === 0) return i;
        if (delta < nearest) {
            nearest = delta;
            best = i;
        }
    }
    var lim = table.limits ? table.limits[best] : Infinity;
    return best !== -1 && nearest < lim ? best : -1;
}

function interpolateLutAt(segLut, u) {
    if (!Array.isArray(segLut) || segLut.length === 0) return null;
    var sorted = segLut.slice().sort(function (a, b) { return a.u - b.u; });
    if (u <= sorted[0].u) return sorted[0].rgb.slice();
    var last = sorted[sorted.length - 1];
    if (u >= last.u) return last.rgb.slice();
    for (var i = 0; i < sorted.length - 1; i++) {
        var cur = sorted[i];
        var next = sorted[i + 1];
        if (u >= cur.u && u <= next.u) {
            var span = next.u - cur.u;
            if (span <= 0) return cur.rgb.slice();
            var t = (u - cur.u) / span;
            return [
                cur.rgb[0] + (next.rgb[0] - cur.rgb[0]) * t,
                cur.rgb[1] + (next.rgb[1] - cur.rgb[1]) * t,
                cur.rgb[2] + (next.rgb[2] - cur.rgb[2]) * t
            ];
        }
    }
    return last.rgb.slice();
}

function bandHasStreamValue(band, streamType) {
    if (Number.isFinite(band.val) && band.val >= 0) return true;
    if (band.values && typeof band.values === 'object') {
        if (streamType === 'PM10' || streamType === 'PM25') {
            return Number.isFinite(band.values[streamType]) && band.values[streamType] >= 0;
        }
        return (Number.isFinite(band.values.PM10) && band.values.PM10 >= 0) ||
            (Number.isFinite(band.values.PM25) && band.values.PM25 >= 0);
    }
    return false;
}

function validateProfileStructure(profile) {
    if (!profile || typeof profile !== 'object' || profile.schemaVersion !== 1 ||
        (profile.source !== 'builtin' && profile.source !== 'llm-calibrated')) {
        throw invalid('invalid-dynamic-profile');
    }
    var canvas = profile.canvas;
    if (!canvas || !Number.isInteger(canvas.width) || canvas.width < 150 ||
        !Number.isInteger(canvas.height) || canvas.height < 150) {
        throw invalid('invalid-dynamic-profile');
    }
    var w = canvas.width, h = canvas.height;
    if (['ANY', 'PM10', 'PM25'].indexOf(profile.pollutant) === -1) {
        throw invalid('invalid-dynamic-profile');
    }
    var m = profile.mapArea;
    if (!m || !Number.isInteger(m.left) || !Number.isInteger(m.right) ||
        !Number.isInteger(m.top) || !Number.isInteger(m.bottom) ||
        m.left < 0 || m.top < 0 || m.right > w || m.bottom > h ||
        m.left >= m.right || m.top >= m.bottom) {
        throw invalid('invalid-dynamic-profile');
    }
    var proj = profile.projection;
    if (!proj || (proj.kind !== 'lcc_nier_09km' && proj.kind !== 'rect') || !proj.coordi) {
        throw invalid('invalid-dynamic-profile');
    }
    var c = proj.coordi;
    if (!Number.isFinite(c.top_lat) || !Number.isFinite(c.bottom_lat) ||
        !Number.isFinite(c.left_lon) || !Number.isFinite(c.right_lon) ||
        c.top_lat > 90 || c.bottom_lat < -90 || c.left_lon < -180 || c.right_lon > 180 ||
        c.top_lat <= c.bottom_lat || c.left_lon >= c.right_lon) {
        throw invalid('invalid-dynamic-profile');
    }
    if (proj.lcc !== null && proj.lcc !== undefined) {
        var lcc = proj.lcc;
        if (typeof lcc !== 'object' ||
            !Number.isFinite(lcc.lon0) || !Number.isFinite(lcc.lat1) || !Number.isFinite(lcc.lat2) ||
            !Number.isFinite(lcc.s) || lcc.s <= 0 ||
            !Number.isFinite(lcc.sx) || lcc.sx <= 0 ||
            !Number.isFinite(lcc.sy) || lcc.sy <= 0 ||
            !Number.isFinite(lcc.ox) || !Number.isFinite(lcc.oy) ||
            !Number.isFinite(lcc.dxNorm) || !Number.isFinite(lcc.dyNorm)) {
            throw invalid('invalid-dynamic-profile');
        }
    }

    var leg = profile.legend;
    if (!leg || typeof leg !== 'object' ||
        (leg.orientation !== 'horizontal' && leg.orientation !== 'vertical') ||
        (leg.direction !== 'low_to_high' && leg.direction !== 'high_to_low') ||
        (leg.style !== 'continuous' && leg.style !== 'discrete') ||
        !leg.bar || !Array.isArray(leg.segments) || leg.segments.length !== 4) {
        throw invalid('invalid-dynamic-legend');
    }
    var b = leg.bar;
    if (!Number.isInteger(b.xStart) || !Number.isInteger(b.xEnd) ||
        !Number.isInteger(b.yStart) || !Number.isInteger(b.yEnd) ||
        b.xStart < 0 || b.xEnd >= w || b.xStart > b.xEnd ||
        b.yStart < 0 || b.yEnd >= h || b.yStart > b.yEnd) {
        throw invalid('invalid-dynamic-legend');
    }
    var axisStart = leg.orientation === 'horizontal' ? b.xStart : b.yStart;
    var axisEnd = leg.orientation === 'horizontal' ? b.xEnd : b.yEnd;
    var seenHues = {};
    for (var si = 0; si < leg.segments.length; si++) {
        var seg = leg.segments[si];
        if (!seg || HUE_TO_GRADE[seg.hue] === undefined || seenHues[seg.hue] ||
            seg.gradeIndex !== HUE_TO_GRADE[seg.hue] ||
            !Number.isInteger(seg.posStart) || !Number.isInteger(seg.posEnd) ||
            seg.posStart < axisStart || seg.posEnd > axisEnd || seg.posEnd < seg.posStart) {
            throw invalid('invalid-dynamic-legend');
        }
        seenHues[seg.hue] = true;
    }
    var sortedSegs = leg.segments.slice().sort(function (a, bSeg) { return a.posStart - bSeg.posStart; });
    var expectedGrades = leg.direction === 'low_to_high' ? [0, 1, 2, 3] : [3, 2, 1, 0];
    for (var sgi = 0; sgi < 4; sgi++) {
        if (sortedSegs[sgi].gradeIndex !== expectedGrades[sgi]) {
            throw invalid('invalid-dynamic-legend');
        }
        if (sgi > 0 && sortedSegs[sgi - 1].posEnd >= sortedSegs[sgi].posStart) {
            throw invalid('invalid-dynamic-legend');
        }
    }

    var requiredStreams = profile.pollutant === 'ANY' ? ['PM10', 'PM25'] : [profile.pollutant];
    if (!leg.bounds || typeof leg.bounds !== 'object') {
        throw invalid('invalid-dynamic-legend');
    }
    for (var rdi = 0; rdi < requiredStreams.length; rdi++) {
        if (leg.bounds[requiredStreams[rdi]] === undefined) {
            throw invalid('invalid-dynamic-legend');
        }
    }
    ['PM10', 'PM25'].forEach(function (pk) {
        if (leg.bounds[pk] !== undefined && !isCanonicalBoundsForStream(leg.bounds[pk], pk, leg)) {
            throw invalid('invalid-dynamic-legend');
        }
    });

    if (profile.overlayFilter !== undefined && profile.overlayFilter !== null) {
        var ov = profile.overlayFilter;
        if (typeof ov !== 'object') throw invalid('invalid-dynamic-legend');
        if (ov.curveTolerance !== undefined &&
            (!Number.isFinite(ov.curveTolerance) || ov.curveTolerance < 1 || ov.curveTolerance > 25)) {
            throw invalid('invalid-dynamic-legend');
        }
        if (ov.maxSearchRadius !== undefined &&
            (!Number.isInteger(ov.maxSearchRadius) || ov.maxSearchRadius < 0 || ov.maxSearchRadius > 8)) {
            throw invalid('invalid-dynamic-legend');
        }
        if (ov.haloNeighborDarkMax !== undefined &&
            (!Number.isInteger(ov.haloNeighborDarkMax) || ov.haloNeighborDarkMax < 0 || ov.haloNeighborDarkMax > 220)) {
            throw invalid('invalid-dynamic-legend');
        }
    }

    if (leg.style === 'discrete' && Array.isArray(leg.bands) && leg.bands.length >= 2) {
        var bs = leg.bandSampling;
        if (!bs || typeof bs !== 'object' ||
            (bs.axis !== 'vertical' && bs.axis !== 'horizontal') ||
            !Number.isInteger(bs.start) || bs.start < 0 ||
            !Number.isInteger(bs.span) || bs.span < 1 ||
            !Number.isInteger(bs.halfWindow) || bs.halfWindow < 0) {
            throw invalid('invalid-dynamic-legend');
        }
        if (bs.axis === 'vertical') {
            if (!Number.isInteger(bs.xStart) || !Number.isInteger(bs.xEnd) ||
                bs.xStart < 0 || bs.xEnd >= w || bs.xStart > bs.xEnd ||
                bs.start + bs.span - 1 >= h) {
                throw invalid('invalid-dynamic-legend');
            }
        } else if (!Number.isInteger(bs.yStart) || !Number.isInteger(bs.yEnd) ||
            bs.yStart < 0 || bs.yEnd >= h || bs.yStart > bs.yEnd ||
            bs.start + bs.span - 1 >= w) {
            throw invalid('invalid-dynamic-legend');
        }
        var bandGradesSeen = [false, false, false, false];
        var bandGrades = [];
        for (var i = 0; i < leg.bands.length; i++) {
            var band = leg.bands[i];
            if (!band || !isRgbTriple(band.rgb) || !bandHasStreamValue(band)) {
                throw invalid('invalid-dynamic-legend');
            }
            var bh = classifyAirKoreaHue(band.rgb);
            var bg = HUE_TO_GRADE[bh];
            if (bg === undefined) throw invalid('invalid-dynamic-legend');
            bandGradesSeen[bg] = true;
            bandGrades.push(bg);
            if (i > 0) {
                if (leg.direction === 'high_to_low' && bandGrades[i] > bandGrades[i - 1]) {
                    throw invalid('invalid-dynamic-legend');
                }
                if (leg.direction === 'low_to_high' && bandGrades[i] < bandGrades[i - 1]) {
                    throw invalid('invalid-dynamic-legend');
                }
            }
        }
        if (!bandGradesSeen[0] || !bandGradesSeen[1] || !bandGradesSeen[2] || !bandGradesSeen[3]) {
            throw invalid('invalid-dynamic-legend');
        }
        requiredStreams.forEach(function (st) {
            if (!leg.bands.every(function (bnd) { return bandHasStreamValue(bnd, st); })) {
                throw invalid('invalid-dynamic-legend');
            }
        });
        ['PM10', 'PM25'].forEach(function (st) {
            if (!leg.bands.every(function (bnd) { return bandHasStreamValue(bnd, st); })) return;
            if (!leg.bounds[st]) throw invalid('invalid-dynamic-legend');
            var prevVal = null;
            for (var bi = 0; bi < leg.bands.length; bi++) {
                var bnd = leg.bands[bi];
                var v = Number.isFinite(bnd.val) ? bnd.val : bnd.values[st];
                var gRange = leg.bounds[st][bandGrades[bi]];
                if (!gRange || v < gRange[0] || v > gRange[1]) {
                    throw invalid('invalid-dynamic-legend');
                }
                if (prevVal !== null) {
                    if (leg.direction === 'high_to_low' && v > prevVal) throw invalid('invalid-dynamic-legend');
                    if (leg.direction === 'low_to_high' && v < prevVal) throw invalid('invalid-dynamic-legend');
                }
                prevVal = v;
            }
            var firstV = Number.isFinite(leg.bands[0].val) ? leg.bands[0].val : leg.bands[0].values[st];
            var lastV = Number.isFinite(leg.bands[leg.bands.length - 1].val)
                ? leg.bands[leg.bands.length - 1].val
                : leg.bands[leg.bands.length - 1].values[st];
            if (leg.direction === 'high_to_low' && !(firstV > lastV)) throw invalid('invalid-dynamic-legend');
            if (leg.direction === 'low_to_high' && !(lastV > firstV)) throw invalid('invalid-dynamic-legend');
        });
    } else {
        if (!Array.isArray(leg.lut) || leg.lut.length < 8) {
            throw invalid('invalid-dynamic-legend');
        }
        var lutStats = [
            { count: 0, minU: 1, maxU: 0 },
            { count: 0, minU: 1, maxU: 0 },
            { count: 0, minU: 1, maxU: 0 },
            { count: 0, minU: 1, maxU: 0 }
        ];
        for (var li = 0; li < leg.lut.length; li++) {
            var le = leg.lut[li];
            if (!le || !Number.isInteger(le.gradeIndex) || le.gradeIndex < 0 || le.gradeIndex > 3 ||
                !Number.isFinite(le.u) || le.u < 0 || le.u > 1 || !isRgbTriple(le.rgb)) {
                throw invalid('invalid-dynamic-legend');
            }
            if (classifyAirKoreaHue(le.rgb) !== GRADE_TO_HUE[le.gradeIndex]) {
                throw invalid('invalid-dynamic-legend');
            }
            var ls = lutStats[le.gradeIndex];
            ls.count += 1;
            if (le.u < ls.minU) ls.minU = le.u;
            if (le.u > ls.maxU) ls.maxU = le.u;
        }
        for (var gi = 0; gi < 4; gi++) {
            if (lutStats[gi].count < 2 || lutStats[gi].minU > 0.1 || lutStats[gi].maxU < 0.9) {
                throw invalid('invalid-dynamic-legend');
            }
        }
    }

    return true;
}

function validateWhiteMarginsForLegend(pixels, frameCount, bar, orientation, minFraction) {
    if (orientation !== 'horizontal' || !Number.isInteger(bar.marginOuter1) || !Number.isInteger(bar.marginOuter2)) {
        return;
    }
    var widthSpan = bar.xEnd - bar.xStart + 1;
    var needed = 2 * widthSpan * minFraction;
    var ys = [bar.marginOuter1, bar.marginOuter2];
    for (var f = 0; f < frameCount; f++) {
        var whiteOk = 0;
        for (var x = bar.xStart; x <= bar.xEnd; x++) {
            for (var m = 0; m < 2; m++) {
                var wy = ys[m];
                if (getPx(pixels, f, x, wy, 3) !== 255) throw invalid('legend-margin-alpha');
                var r = getPx(pixels, f, x, wy, 0);
                var g = getPx(pixels, f, x, wy, 1);
                var b = getPx(pixels, f, x, wy, 2);
                if (!isByte(r) || !isByte(g) || !isByte(b)) throw invalid('legend-margin-rgb');
                if (Math.min(r, g, b) >= 230) whiteOk += 1;
            }
        }
        if (whiteOk < needed) throw invalid('legend-missing-white-margin');
    }
}

function validateDiscreteBandsAllFrames(pixels, frameCount, legend) {
    var bands = legend.bands;
    var nominal = bands.map(function (b) { return b.rgb; });
    var nominalLimits = bandLimits(nominal);
    var bs = legend.bandSampling;
    var frameTables = [];

    for (var f = 0; f < frameCount; f++) {
        var table = [];
        for (var i = 0; i < bands.length; i++) {
            var center = Math.floor(bs.start + (i + 0.5) * bs.span / bands.length);
            var sr = 0, sg = 0, sb = 0, cnt = 0;
            for (var dOff = -bs.halfWindow; dOff <= bs.halfWindow; dOff++) {
                if (bs.axis === 'vertical') {
                    var py = center + dOff;
                    for (var px = bs.xStart; px <= bs.xEnd; px++) {
                        if (getPx(pixels, f, px, py, 3) !== 255) throw invalid('legend-band-alpha');
                        var r = getPx(pixels, f, px, py, 0);
                        var g = getPx(pixels, f, px, py, 1);
                        var b = getPx(pixels, f, px, py, 2);
                        if (!isByte(r) || !isByte(g) || !isByte(b)) throw invalid('legend-band-rgb');
                        sr += r; sg += g; sb += b; cnt += 1;
                    }
                } else {
                    var hx = center + dOff;
                    for (var hy = bs.yStart; hy <= bs.yEnd; hy++) {
                        if (getPx(pixels, f, hx, hy, 3) !== 255) throw invalid('legend-band-alpha');
                        var hr = getPx(pixels, f, hx, hy, 0);
                        var hg = getPx(pixels, f, hx, hy, 1);
                        var hb = getPx(pixels, f, hx, hy, 2);
                        if (!isByte(hr) || !isByte(hg) || !isByte(hb)) throw invalid('legend-band-rgb');
                        sr += hr; sg += hg; sb += hb; cnt += 1;
                    }
                }
            }
            var avgRgb = cnt === 1 ? [sr, sg, sb] : [Math.round(sr / cnt), Math.round(sg / cnt), Math.round(sb / cnt)];
            if (distance(avgRgb, nominal[i]) >= nominalLimits[i]) {
                throw invalid('legend-band-mismatch');
            }
            table.push(avgRgb);
        }
        table.limits = bandLimits(table);
        frameTables.push(table);
    }
    return frameTables;
}

function validateStrictContinuousFrame(cols, legend) {
    var bar = legend.bar;
    var orientation = legend.orientation;
    var direction = legend.direction;
    var offsetBase = orientation === 'horizontal' ? bar.xStart : bar.yStart;
    var lutByGrade = { 0: [], 1: [], 2: [], 3: [] };
    for (var li = 0; li < legend.lut.length; li++) {
        var entry = legend.lut[li];
        if (lutByGrade[entry.gradeIndex]) lutByGrade[entry.gradeIndex].push(entry);
    }

    for (var si = 0; si < legend.segments.length; si++) {
        var seg = legend.segments[si];
        var relStart = seg.posStart - offsetBase;
        var relEnd = seg.posEnd - offsetBase;
        var len = relEnd - relStart + 1;
        var denom = Math.max(1, len - 1);
        var segLut = lutByGrade[seg.gradeIndex] || [];
        var curveTol = Number.isFinite(seg.curveTolerance) ? seg.curveTolerance : null;

        if (seg.hue === 'blue') {
            var bStartRMax = -1, bEndRMin = 256;
            for (var bx = relStart; bx <= relEnd; bx++) {
                var bCol = cols[bx];
                if (!(bCol[2] > bCol[1] && bCol[1] > bCol[0] && bCol[2] >= 200)) throw invalid('legend-blue-order');
                if (curveTol !== null && segLut.length > 0) {
                    var bu = direction === 'low_to_high' ? (bx - relStart) / denom : 1 - (bx - relStart) / denom;
                    if (distance(bCol, interpolateLutAt(segLut, bu)) > curveTol) throw invalid('legend-curve-mismatch');
                }
                if (bx - relStart < 4 && bCol[0] > bStartRMax) bStartRMax = bCol[0];
                if (relEnd - bx < 4 && bCol[0] < bEndRMin) bEndRMin = bCol[0];
            }
            if (bStartRMax < 120 || bEndRMin > 75) throw invalid('legend-blue-endpoints');
        } else if (seg.hue === 'green') {
            var gStartRMax = -1, gPeakRMin = 256, gPeakGMax = -1, gEndGMax = -1;
            var greenSorted = segLut.slice().sort(function (a, b) { return a.u - b.u; });
            var peakU = greenSorted.length >= 3 ? greenSorted[1].u : (14 / 60);
            var peakRel = direction === 'low_to_high'
                ? relStart + Math.round(peakU * denom)
                : relEnd - Math.round(peakU * denom);
            for (var gx = relStart; gx <= relEnd; gx++) {
                var gCol = cols[gx];
                if (gCol[1] - Math.max(gCol[0], gCol[2]) < 40) throw invalid('legend-green-dominance');
                if (curveTol !== null && segLut.length > 0) {
                    var gu = direction === 'low_to_high' ? (gx - relStart) / denom : 1 - (gx - relStart) / denom;
                    if (distance(gCol, interpolateLutAt(segLut, gu)) > curveTol) throw invalid('legend-curve-mismatch');
                }
                if (gx - relStart < 3 && gCol[0] > gStartRMax) gStartRMax = gCol[0];
                if (gx >= peakRel - 2 && gx <= peakRel + 6) {
                    if (gCol[0] < gPeakRMin) gPeakRMin = gCol[0];
                    if (gCol[1] > gPeakGMax) gPeakGMax = gCol[1];
                }
                if (relEnd - gx < 4 && gCol[1] > gEndGMax) gEndGMax = gCol[1];
            }
            if (gStartRMax < 110 || gPeakRMin > 30 || gPeakGMax < 225 || gEndGMax > 155) {
                throw invalid('legend-green-endpoints');
            }
        } else if (seg.hue === 'yellow') {
            var yStartRMax = -1, yEndRMin = 256;
            for (var yx = relStart; yx <= relEnd; yx++) {
                var yCol = cols[yx];
                if (Math.abs(yCol[0] - yCol[1]) > 25 || yCol[2] > 35) throw invalid('legend-yellow-hue');
                if (curveTol !== null && segLut.length > 0) {
                    var yu = direction === 'low_to_high' ? (yx - relStart) / denom : 1 - (yx - relStart) / denom;
                    if (distance(yCol, interpolateLutAt(segLut, yu)) > curveTol) throw invalid('legend-curve-mismatch');
                }
                if (yx - relStart < 4 && yCol[0] > yStartRMax) yStartRMax = yCol[0];
                if (relEnd - yx < 4 && yCol[0] < yEndRMin) yEndRMin = yCol[0];
            }
            if (yStartRMax < 210 || yEndRMin > 135) throw invalid('legend-yellow-endpoints');
        } else if (seg.hue === 'red') {
            var rStartRMax = -1, rStartGMax = -1, rStartBMax = -1;
            var rMidRMax = -1, rMidGMin = 256, rEndRMin = 256, rEndGbMin = 256;
            var redSorted = segLut.slice().sort(function (a, b) { return a.u - b.u; });
            var midU = redSorted.length >= 3 ? redSorted[1].u : (28 / 61);
            var midRel = direction === 'low_to_high'
                ? relStart + Math.round(midU * denom)
                : relEnd - Math.round(midU * denom);
            for (var rx = relStart; rx <= relEnd; rx++) {
                var rCol = cols[rx];
                if (rCol[0] - Math.max(rCol[1], rCol[2]) < 40) throw invalid('legend-red-dominance');
                if (curveTol !== null && segLut.length > 0) {
                    var ru = direction === 'low_to_high' ? (rx - relStart) / denom : 1 - (rx - relStart) / denom;
                    if (distance(rCol, interpolateLutAt(segLut, ru)) > curveTol) throw invalid('legend-curve-mismatch');
                }
                if (rx - relStart < 4) {
                    if (rCol[0] > rStartRMax) rStartRMax = rCol[0];
                    if (rCol[1] > rStartGMax) rStartGMax = rCol[1];
                    if (rCol[2] > rStartBMax) rStartBMax = rCol[2];
                }
                if (rx >= midRel - 4 && rx <= midRel + 5) {
                    if (rCol[0] > rMidRMax) rMidRMax = rCol[0];
                    if (rCol[1] < rMidGMin) rMidGMin = rCol[1];
                }
                if (relEnd - rx < 4) {
                    if (rCol[0] < rEndRMin) rEndRMin = rCol[0];
                    var gb = Math.max(rCol[1], rCol[2]);
                    if (gb < rEndGbMin) rEndGbMin = gb;
                }
            }
            if (rStartRMax < 225 || rStartGMax < 115 || rStartBMax < 115 ||
                rMidRMax < 210 || rMidGMin > 35 ||
                rEndRMin > 135 || rEndGbMin > 45) {
                throw invalid('legend-red-endpoints');
            }
        }

        var cap = Number.isInteger(seg.maxFlatRunLimit) && seg.maxFlatRunLimit >= 1 ? seg.maxFlatRunLimit : 22;
        if (maxFlatRun(cols, relStart, relEnd, 8) > cap) {
            throw invalid('legend-flat-segment');
        }
    }
}

/**
 * Deterministically validate any static or dynamic AirKoreaLayoutProfile against incoming GIF pixels,
 * returning sampled discrete band tables when applicable. Fails closed on any deviation.
 */
function validateAndExtractDynamicProfile(pixels, profile, options) {
    var opts = options || {};
    var shape = pixels && pixels.shape;
    if (!shape || shape.length !== 4 || !Number.isInteger(shape[0]) || shape[0] <= 0 || shape[3] !== 4) {
        throw invalid('invalid-shape');
    }
    validateProfileStructure(profile);

    var frameCount = shape[0];
    var width = shape[1];
    var height = shape[2];
    if (profile.canvas.width !== width || profile.canvas.height !== height) {
        throw invalid('dynamic-canvas-mismatch');
    }
    if (opts.streamType && profile.pollutant !== 'ANY' && profile.pollutant !== opts.streamType) {
        throw invalid('dynamic-pollutant-mismatch');
    }

    var isTrustedSeed = Boolean(opts.isSeed && profile.source === 'builtin');
    if (Number.isFinite(opts.expectedStartMs) && opts.expectedStartMs >= PM25_MODERN_CUTOFF_MS &&
        (opts.streamType === 'PM25' ||
            (!opts.streamType && (profile.pollutant === 'PM25' || profile.pollutant === 'ANY')) ||
            (!isTrustedSeed && (profile.pollutant === 'PM25' || profile.pollutant === 'ANY'))) &&
        profile.legend && profile.legend.bounds &&
        sameBoundsTable(profile.legend.bounds.PM25, CANONICAL_PM25_PRE2018_BOUNDS)) {
        throw invalid('pm25-bounds-era-mismatch');
    }
    var rawVal = profile.validation || {};
    var vcfg = isTrustedSeed ? rawVal : {};
    var verifyMapBorder = isTrustedSeed ? Boolean(vcfg.verifyMapBorder) : !opts.skipCoastline;
    var verifyCoastline = isTrustedSeed ? Boolean(vcfg.verifyCoastline) : !opts.skipCoastline;
    var checkInterFrameDrift = isTrustedSeed ? Boolean(vcfg.checkInterFrameDrift) : true;
    var minCoverage = Math.max(
        MIN_MAP_LEGEND_COVERAGE,
        Number.isFinite(rawVal.minMapLegendCoverage) ? rawVal.minMapLegendCoverage : 0
    );
    var requireWhiteMargins = Boolean(rawVal.requireWhiteMargins);
    var minWhiteFrac = Number.isFinite(rawVal.minWhiteMarginFraction)
        ? Math.max(isTrustedSeed ? 0 : 0.95, rawVal.minWhiteMarginFraction)
        : 0.95;
    var enforceStrictEndpoints = isTrustedSeed && Boolean(rawVal.enforceStrictEndpoints);

    var isDiscreteBands = profile.legend.style === 'discrete' &&
        Array.isArray(profile.legend.bands) && profile.legend.bands.length >= 2;
    if (opts.streamType && isDiscreteBands) {
        if (!profile.legend.bands.every(function (b) { return bandHasStreamValue(b, opts.streamType); })) {
            throw invalid('dynamic-pollutant-mismatch');
        }
    }

    var frameTables = null;
    if (isDiscreteBands) {
        frameTables = validateDiscreteBandsAllFrames(pixels, frameCount, profile.legend);
    } else {
        var bar = profile.legend.bar;
        var orientation = profile.legend.orientation;
        var style = profile.legend.style;
        var segs = profile.legend.segments;
        if (requireWhiteMargins) {
            validateWhiteMarginsForLegend(pixels, frameCount, bar, orientation, minWhiteFrac);
        }
        var blankThresh = enforceStrictEndpoints ? 220 : 225;
        var f0Cols = sampleLegendLine(pixels, 0, bar, orientation, blankThresh);
        for (var f = 0; f < frameCount; f++) {
            var cols = f === 0 ? f0Cols : sampleLegendLine(pixels, f, bar, orientation, blankThresh);
            if (enforceStrictEndpoints) {
                validateStrictContinuousFrame(cols, profile.legend);
            } else {
                validateLegendFrame(cols, segs, orientation, bar, style);
            }
            if (checkInterFrameDrift && f > 0) {
                var sumDrift = 0;
                for (var p = 0; p < cols.length; p++) {
                    var d = distance(cols[p], f0Cols[p]);
                    if (d > 75) throw invalid('legend-frame-drift');
                    sumDrift += d;
                }
                if (sumDrift / cols.length > 25) throw invalid('legend-frame-drift');
            }
        }
        if (!enforceStrictEndpoints) {
            validateLegendAgainstLut(f0Cols, profile.legend);
        }
    }

    if ((verifyMapBorder || verifyCoastline) && !opts.skipCoastline && profile.mapArea) {
        if (verifyMapBorder) {
            var snappedArea = snapMapArea(pixels, [
                profile.mapArea.left,
                profile.mapArea.top,
                profile.mapArea.right,
                profile.mapArea.bottom
            ], width, height);
            if (!snappedArea ||
                Math.abs(snappedArea.left - profile.mapArea.left) > 4 ||
                Math.abs(snappedArea.right - profile.mapArea.right) > 4 ||
                Math.abs(snappedArea.top - profile.mapArea.top) > 4 ||
                Math.abs(snappedArea.bottom - profile.mapArea.bottom) > 4) {
                throw invalid('dynamic-map-area-mismatch');
            }
        }
        if (verifyCoastline) {
            if (profile.projection && profile.projection.kind === 'lcc_nier_09km' && profile.projection.lcc) {
                var verifyCal = coastlineCalibrator.verifyCoastlineTransform(
                    pixels,
                    profile.mapArea,
                    profile.legend.exclusionBox,
                    profile.projection.lcc
                );
                if (!verifyCal.ok) throw invalid(verifyCal.reason || 'coastline-transform-mismatch');
            } else {
                var cal = coastlineCalibrator.calibrateCoastline(pixels, profile.mapArea, profile.legend.exclusionBox);
                if (!cal.ok) throw invalid(cal.reason || 'coastline-calibration-failed');
                if (profile.projection && profile.projection.coordi && cal.projection && cal.projection.coordi) {
                    var c1 = profile.projection.coordi;
                    var c2 = cal.projection.coordi;
                    if (Math.abs(c1.top_lat - c2.top_lat) > 0.35 ||
                        Math.abs(c1.bottom_lat - c2.bottom_lat) > 0.35 ||
                        Math.abs(c1.left_lon - c2.left_lon) > 0.35 ||
                        Math.abs(c1.right_lon - c2.right_lon) > 0.35) {
                        throw invalid('coastline-transform-drift');
                    }
                }
            }
        }
    }

    if (minCoverage > 0) {
        for (var cf = 0; cf < frameCount; cf++) {
            var coverage = measureMapLegendCoverage(pixels, profile.mapArea, profile.legend.exclusionBox, profile.legend, cf);
            if (coverage < minCoverage) {
                throw invalid('map-legend-coverage-low');
            }
        }
    }

    return { ok: true, frameTables: frameTables };
}

function validateDynamicProfile(pixels, profile, options) {
    validateAndExtractDynamicProfile(pixels, profile, options);
    return true;
}

module.exports = {
    PM25_MODERN_CUTOFF_MS: PM25_MODERN_CUTOFF_MS,
    parseKstTimestamp: parseKstTimestamp,
    classifyAirKoreaHue: classifyAirKoreaHue,
    extractLegendBarProfile: extractLegendBarProfile,
    refineAndVerify: refineAndVerify,
    validateProfileStructure: validateProfileStructure,
    validateAndExtractDynamicProfile: validateAndExtractDynamicProfile,
    validateDynamicProfile: validateDynamicProfile,
    interpolateLutAt: interpolateLutAt,
    bandLimits: bandLimits,
    colourIndexFromTable: colourIndexFromTable,
    matchLutColor: matchLutColor,
    snapMapArea: snapMapArea,
    snapLegendBar: snapLegendBar,
    maxFlatRun: maxFlatRun
};
