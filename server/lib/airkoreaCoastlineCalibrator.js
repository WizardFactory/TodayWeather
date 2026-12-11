/**
 * Deterministic Korean coastline & Jeju island chamfer matching calibrator.
 * Fits normalized scale + translation (sx, sy, dxNorm, dyNorm) onto static dark coastline
 * pixels inside mapArea and rejects noisy/blank/spoofed images fail-closed.
 */
'use strict';

var data = require('./airkoreaCoastlineData');

function sampleFrameIndices(frameCount, maxSamples) {
    if (frameCount <= 1) return [0];
    var target = Math.min(frameCount, maxSamples || 5);
    var idxs = [];
    var seen = {};
    for (var i = 0; i < target; i++) {
        var f = Math.round(i * (frameCount - 1) / (target - 1));
        if (!seen[f]) {
            seen[f] = true;
            idxs.push(f);
        }
    }
    return idxs;
}

function insideBox(x, y, box) {
    return !!box && x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
}

function buildStaticDarkMask(pixels, mapArea, exclusionBox, frameIndices) {
    var mw = mapArea.right - mapArea.left;
    var mh = mapArea.bottom - mapArea.top;
    var is4d = pixels.shape.length === 4;
    var multiFrame = frameIndices.length > 1;
    var maxBright = multiFrame ? 165 : 135;
    var mask = new Uint8Array(mw * mh);
    var darkCount = 0;
    var validCount = 0;

    for (var y = 0; y < mh; y++) {
        var ay = mapArea.top + y;
        var rowOff = y * mw;
        for (var x = 0; x < mw; x++) {
            var ax = mapArea.left + x;
            if (insideBox(ax, ay, exclusionBox)) continue;
            validCount += 1;

            var f0 = frameIndices[0];
            var a0 = is4d ? pixels.get(f0, ax, ay, 3) : pixels.get(ax, ay, 3);
            if (a0 !== 255) continue;
            var r0 = is4d ? pixels.get(f0, ax, ay, 0) : pixels.get(ax, ay, 0);
            var g0 = is4d ? pixels.get(f0, ax, ay, 1) : pixels.get(ax, ay, 1);
            var b0 = is4d ? pixels.get(f0, ax, ay, 2) : pixels.get(ax, ay, 2);
            var mx = Math.max(r0, g0, b0);
            var mn = Math.min(r0, g0, b0);
            if (mx >= maxBright || (mx - mn) >= 35) continue;

            var staticOk = true;
            for (var i = 1; i < frameIndices.length; i++) {
                var fi = frameIndices[i];
                if (pixels.get(fi, ax, ay, 3) !== 255) { staticOk = false; break; }
                var dr = Math.abs(pixels.get(fi, ax, ay, 0) - r0);
                var dg = Math.abs(pixels.get(fi, ax, ay, 1) - g0);
                var db = Math.abs(pixels.get(fi, ax, ay, 2) - b0);
                if (dr > 18 || dg > 18 || db > 18) { staticOk = false; break; }
            }
            if (staticOk) {
                mask[rowOff + x] = 1;
                darkCount += 1;
            }
        }
    }

    return {
        mw: mw,
        mh: mh,
        mask: mask,
        darkCount: darkCount,
        validCount: validCount,
        darkDensity: darkCount / Math.max(1, validCount)
    };
}

function manhattanDistanceTransform(mask, mw, mh, cap) {
    var inf = cap || 20;
    var dt = new Uint8Array(mw * mh);
    for (var k = 0; k < mask.length; k++) {
        dt[k] = mask[k] ? 0 : inf;
    }
    for (var y = 0; y < mh; y++) {
        var row = y * mw;
        for (var x = 0; x < mw; x++) {
            var idx = row + x;
            var v = dt[idx];
            if (v === 0) continue;
            if (x > 0 && dt[idx - 1] + 1 < v) v = dt[idx - 1] + 1;
            if (y > 0 && dt[idx - mw] + 1 < v) v = dt[idx - mw] + 1;
            dt[idx] = v;
        }
    }
    for (var y2 = mh - 1; y2 >= 0; y2--) {
        var row2 = y2 * mw;
        for (var x2 = mw - 1; x2 >= 0; x2--) {
            var idx2 = row2 + x2;
            var v2 = dt[idx2];
            if (v2 === 0) continue;
            if (x2 + 1 < mw && dt[idx2 + 1] + 1 < v2) v2 = dt[idx2 + 1] + 1;
            if (y2 + 1 < mh && dt[idx2 + mw] + 1 < v2) v2 = dt[idx2 + mw] + 1;
            dt[idx2] = v2;
        }
    }
    return dt;
}

function evaluateCandidate(dt, mw, mh, tol, sx, sy, dxNorm, dyNorm) {
    var mainPts = data.MAINLAND_POINTS;
    var jejuPts = data.JEJU_POINTS;
    var mainHits = 0;
    var jejuHits = 0;
    var distSum = 0;
    var cap = 20;

    for (var i = 0; i < mainPts.length; i++) {
        var px = Math.round((mainPts[i][0] * sx + dxNorm) * mw);
        var py = Math.round((mainPts[i][1] * sy + dyNorm) * mh);
        if (px >= 0 && px < mw && py >= 0 && py < mh) {
            var d = dt[py * mw + px];
            distSum += d;
            if (d <= tol) mainHits += 1;
        } else {
            distSum += cap;
        }
    }
    for (var j = 0; j < jejuPts.length; j++) {
        var jx = Math.round((jejuPts[j][0] * sx + dxNorm) * mw);
        var jy = Math.round((jejuPts[j][1] * sy + dyNorm) * mh);
        if (jx >= 0 && jx < mw && jy >= 0 && jy < mh) {
            var dj = dt[jy * mw + jx];
            distSum += dj;
            if (dj <= tol) jejuHits += 1;
        } else {
            distSum += cap;
        }
    }

    var mainScore = mainHits / mainPts.length;
    var jejuScore = jejuHits / jejuPts.length;
    var score = 0.75 * mainScore + 0.25 * jejuScore;
    var meanDist = distSum / (mainPts.length + jejuPts.length);
    var scalePenalty = Math.abs(sx - 1.0) + Math.abs(sy - 1.0);
    // Primary ranking maximizes hit rate; mean distance and identity bias resolve ties cleanly.
    var rank = score - meanDist * 0.015 - scalePenalty * 0.05;

    return {
        sx: Number(sx.toFixed(4)),
        sy: Number(sy.toFixed(4)),
        dxNorm: Number(dxNorm.toFixed(5)),
        dyNorm: Number(dyNorm.toFixed(5)),
        mainlandScore: Number(mainScore.toFixed(4)),
        jejuScore: Number(jejuScore.toFixed(4)),
        overallScore: Number(score.toFixed(4)),
        meanDist: Number(meanDist.toFixed(3)),
        rank: rank
    };
}

function searchBestTransform(dt, mw, mh, tol) {
    // Coarse search (includes exact 1.00 identity scale)
    var coarseScales = [0.85, 0.88, 0.91, 0.94, 0.97, 1.0, 1.03, 1.06, 1.09, 1.12, 1.15];
    var aspectSteps = [-0.04, 0.0, 0.04];
    var shifts = [-0.075, -0.06, -0.045, -0.03, -0.015, 0.0, 0.015, 0.03, 0.045, 0.06, 0.075];
    var top = [];

    function pushTop(cand) {
        if (top.length < 4) {
            top.push(cand);
            top.sort(function (a, b) { return b.rank - a.rank; });
            return;
        }
        if (cand.rank > top[top.length - 1].rank) {
            top[top.length - 1] = cand;
            top.sort(function (a, b) { return b.rank - a.rank; });
        }
    }

    for (var si = 0; si < coarseScales.length; si++) {
        var sx0 = coarseScales[si];
        for (var ai = 0; ai < aspectSteps.length; ai++) {
            var sy0 = sx0 * (1.0 + aspectSteps[ai]);
            for (var dxi = 0; dxi < shifts.length; dxi++) {
                for (var dyi = 0; dyi < shifts.length; dyi++) {
                    pushTop(evaluateCandidate(dt, mw, mh, tol, sx0, sy0, shifts[dxi], shifts[dyi]));
                }
            }
        }
    }

    // Also include explicit identity seed in top candidates
    pushTop(evaluateCandidate(dt, mw, mh, tol, 1.0, 1.0, 0.0, 0.0));

    // Fine search around top coarse candidates down to ~1-2 px shift
    var best = top[0];
    for (var ti = 0; ti < top.length; ti++) {
        var seed = top[ti];
        for (var dsx = -0.015; dsx <= 0.0151; dsx += 0.005) {
            for (var dsy = -0.015; dsy <= 0.0151; dsy += 0.005) {
                for (var pxOff = -8; pxOff <= 8; pxOff += 2) {
                    for (var pyOff = -8; pyOff <= 8; pyOff += 2) {
                        var cand = evaluateCandidate(
                            dt, mw, mh, tol,
                            seed.sx + dsx,
                            seed.sy + dsy,
                            seed.dxNorm + pxOff / mw,
                            seed.dyNorm + pyOff / mh
                        );
                        if (cand.rank > best.rank) {
                            best = cand;
                        }
                    }
                }
            }
        }
    }

    // 1-pixel micro-refinement around best shift
    var baseBest = best;
    for (var fx = -2; fx <= 2; fx++) {
        for (var fy = -2; fy <= 2; fy++) {
            var micro = evaluateCandidate(
                dt, mw, mh, tol,
                baseBest.sx, baseBest.sy,
                baseBest.dxNorm + fx / mw,
                baseBest.dyNorm + fy / mh
            );
            if (micro.rank > best.rank) {
                best = micro;
            }
        }
    }
    return best;
}

function landmarksInsideMap(mapArea, exclusionBox, transform) {
    for (var li = 0; li < data.CORE_LANDMARKS.length; li++) {
        var lm = data.CORE_LANDMARKS[li];
        var pt = data.projectNierLcc(lm.lat, lm.lon, mapArea, transform);
        if (pt.x < mapArea.left || pt.x >= mapArea.right || pt.y < mapArea.top || pt.y >= mapArea.bottom ||
            insideBox(pt.x, pt.y, exclusionBox)) {
            return false;
        }
    }
    return true;
}

/**
 * Calibrate Korean coastline transform for any mapArea and verify geodetic coverage.
 */
function calibrateCoastline(pixels, mapArea, exclusionBox, options) {
    var opts = options || {};
    if (!mapArea || mapArea.right - mapArea.left < 120 || mapArea.bottom - mapArea.top < 120) {
        return { ok: false, reason: 'coastline-invalid-map-area', mainlandScore: 0, jejuScore: 0, overallScore: 0, darkDensity: 0 };
    }
    var frameCount = pixels && pixels.shape && pixels.shape.length === 4 ? pixels.shape[0] : 1;
    var frameIndices = sampleFrameIndices(frameCount, opts.maxFrames || 5);
    var extracted = buildStaticDarkMask(pixels, mapArea, exclusionBox, frameIndices);

    if (extracted.darkDensity >= 0.25) {
        return {
            ok: false,
            reason: 'coastline-dense-noise',
            mainlandScore: 0,
            jejuScore: 0,
            overallScore: 0,
            darkDensity: Number(extracted.darkDensity.toFixed(4))
        };
    }
    if (extracted.darkDensity < 0.002) {
        return {
            ok: false,
            reason: 'coastline-missing',
            mainlandScore: 0,
            jejuScore: 0,
            overallScore: 0,
            darkDensity: Number(extracted.darkDensity.toFixed(4))
        };
    }

    var mw = extracted.mw;
    var mh = extracted.mh;
    var dt = manhattanDistanceTransform(extracted.mask, mw, mh, 20);
    var tol = Math.max(2, Math.round(Math.max(mw, mh) / 280));
    var best = searchBestTransform(dt, mw, mh, tol);

    if (best.mainlandScore < 0.55 || best.jejuScore < 0.45 || best.overallScore < 0.55) {
        return {
            ok: false,
            reason: best.jejuScore < 0.45 ? 'coastline-jeju-mismatch' : 'coastline-low-score',
            mainlandScore: best.mainlandScore,
            jejuScore: best.jejuScore,
            overallScore: best.overallScore,
            darkDensity: Number(extracted.darkDensity.toFixed(4))
        };
    }

    var transform = {
        sx: best.sx,
        sy: best.sy,
        dxNorm: best.dxNorm,
        dyNorm: best.dyNorm
    };

    // Verify all 4 core South Korean landmarks stay strictly inside mapArea and outside exclusionBox
    if (!landmarksInsideMap(mapArea, exclusionBox, transform)) {
        return {
            ok: false,
            reason: 'coastline-landmark-out-of-bounds',
            mainlandScore: best.mainlandScore,
            jejuScore: best.jejuScore,
            overallScore: best.overallScore,
            darkDensity: Number(extracted.darkDensity.toFixed(4))
        };
    }

    var base = data.LCC_NIER_BASE;
    var coordi = data.invertNierLccApproxCoordi(transform);

    return {
        ok: true,
        mainlandScore: best.mainlandScore,
        jejuScore: best.jejuScore,
        overallScore: best.overallScore,
        darkDensity: Number(extracted.darkDensity.toFixed(4)),
        transform: transform,
        projection: {
            kind: 'lcc_nier_09km',
            lcc: {
                lon0: base.lon0,
                lat1: base.lat1,
                lat2: base.lat2,
                s: base.s,
                sx: best.sx,
                sy: best.sy,
                ox: base.ox,
                oy: base.oy,
                dxNorm: best.dxNorm,
                dyNorm: best.dyNorm,
                coastlineScore: best.overallScore,
                jejuScore: best.jejuScore
            },
            coordi: coordi
        }
    };
}

/**
 * Verify that an already-calibrated LCC transform still fits the incoming image's
 * static coastline pixels and has not drifted relative to an unrestricted fit.
 */
function verifyCoastlineTransform(pixels, mapArea, exclusionBox, expectedLcc, options) {
    var opts = options || {};
    if (!mapArea || mapArea.right - mapArea.left < 120 || mapArea.bottom - mapArea.top < 120) {
        return { ok: false, reason: 'coastline-invalid-map-area', mainlandScore: 0, jejuScore: 0, overallScore: 0, darkDensity: 0 };
    }
    if (!expectedLcc || typeof expectedLcc !== 'object' ||
        !Number.isFinite(expectedLcc.sx) || expectedLcc.sx <= 0 ||
        !Number.isFinite(expectedLcc.sy) || expectedLcc.sy <= 0 ||
        !Number.isFinite(expectedLcc.dxNorm) || !Number.isFinite(expectedLcc.dyNorm)) {
        return { ok: false, reason: 'coastline-invalid-transform', mainlandScore: 0, jejuScore: 0, overallScore: 0, darkDensity: 0 };
    }

    var frameCount = pixels && pixels.shape && pixels.shape.length === 4 ? pixels.shape[0] : 1;
    var frameIndices = sampleFrameIndices(frameCount, opts.maxFrames || 5);
    var extracted = buildStaticDarkMask(pixels, mapArea, exclusionBox, frameIndices);

    if (extracted.darkDensity >= 0.25) {
        return {
            ok: false,
            reason: 'coastline-dense-noise',
            mainlandScore: 0,
            jejuScore: 0,
            overallScore: 0,
            darkDensity: Number(extracted.darkDensity.toFixed(4))
        };
    }
    if (extracted.darkDensity < 0.002) {
        return {
            ok: false,
            reason: 'coastline-missing',
            mainlandScore: 0,
            jejuScore: 0,
            overallScore: 0,
            darkDensity: Number(extracted.darkDensity.toFixed(4))
        };
    }

    var mw = extracted.mw;
    var mh = extracted.mh;
    var dt = manhattanDistanceTransform(extracted.mask, mw, mh, 20);
    var tol = Math.max(2, Math.round(Math.max(mw, mh) / 280));
    var cachedEval = evaluateCandidate(dt, mw, mh, tol, expectedLcc.sx, expectedLcc.sy, expectedLcc.dxNorm, expectedLcc.dyNorm);

    if (cachedEval.mainlandScore < 0.55 || cachedEval.jejuScore < 0.45 || cachedEval.overallScore < 0.55) {
        return {
            ok: false,
            reason: 'coastline-transform-mismatch',
            mainlandScore: cachedEval.mainlandScore,
            jejuScore: cachedEval.jejuScore,
            overallScore: cachedEval.overallScore,
            darkDensity: Number(extracted.darkDensity.toFixed(4))
        };
    }

    if (!landmarksInsideMap(mapArea, exclusionBox, expectedLcc)) {
        return {
            ok: false,
            reason: 'coastline-landmark-out-of-bounds',
            mainlandScore: cachedEval.mainlandScore,
            jejuScore: cachedEval.jejuScore,
            overallScore: cachedEval.overallScore,
            darkDensity: Number(extracted.darkDensity.toFixed(4))
        };
    }

    var best = searchBestTransform(dt, mw, mh, tol);
    if (best.mainlandScore < 0.55 || best.jejuScore < 0.45 || best.overallScore < 0.55) {
        return {
            ok: false,
            reason: best.jejuScore < 0.45 ? 'coastline-jeju-mismatch' : 'coastline-low-score',
            mainlandScore: best.mainlandScore,
            jejuScore: best.jejuScore,
            overallScore: best.overallScore,
            darkDensity: Number(extracted.darkDensity.toFixed(4))
        };
    }

    var maxLandmarkDriftPx = 0;
    for (var li = 0; li < data.CORE_LANDMARKS.length; li++) {
        var lm = data.CORE_LANDMARKS[li];
        var pCached = data.projectNierLcc(lm.lat, lm.lon, mapArea, expectedLcc);
        var pBest = data.projectNierLcc(lm.lat, lm.lon, mapArea, best);
        var dist = Math.hypot(pBest.x - pCached.x, pBest.y - pCached.y);
        if (dist > maxLandmarkDriftPx) maxLandmarkDriftPx = dist;
    }

    if (maxLandmarkDriftPx > 4.0 ||
        Math.abs(best.sx - expectedLcc.sx) > 0.015 ||
        Math.abs(best.sy - expectedLcc.sy) > 0.015) {
        return {
            ok: false,
            reason: 'coastline-transform-drift',
            mainlandScore: cachedEval.mainlandScore,
            jejuScore: cachedEval.jejuScore,
            overallScore: cachedEval.overallScore,
            maxLandmarkDriftPx: Number(maxLandmarkDriftPx.toFixed(2)),
            darkDensity: Number(extracted.darkDensity.toFixed(4))
        };
    }

    return {
        ok: true,
        mainlandScore: cachedEval.mainlandScore,
        jejuScore: cachedEval.jejuScore,
        overallScore: cachedEval.overallScore,
        maxLandmarkDriftPx: Number(maxLandmarkDriftPx.toFixed(2)),
        darkDensity: Number(extracted.darkDensity.toFixed(4))
    };
}

module.exports = Object.freeze({
    calibrateCoastline: calibrateCoastline,
    verifyCoastlineTransform: verifyCoastlineTransform,
    projectNierLcc: data.projectNierLcc,
    buildStaticDarkMask: buildStaticDarkMask
});
