/**
 * Unified JSON-driven deterministic NIER 09km AirKorea GIF validator and extractor.
 * Loads canonical v1 JSON seed profiles (`608x772`, `820x820`, `820x830`) and validates/decodes
 * both canonical seeds and external S3 or Vision-LLM-calibrated v1 JSON profiles through one path.
 */
'use strict';

var fs = require('fs');
var path = require('path');
var refiner = require('./airkoreaLayoutRefiner');
var coastlineData = require('./airkoreaCoastlineData');

var LAYOUT_SEED_DIR = path.join(__dirname, '../data/airkorea-layouts');
var SEED_FILES = ['608x772-ANY.json', '820x820-ANY.json', '820x830-ANY.json'];

function loadSeedProfile(fileName) {
    var raw = fs.readFileSync(path.join(LAYOUT_SEED_DIR, fileName), 'utf8');
    var parsed = JSON.parse(raw);
    refiner.validateProfileStructure(parsed);
    return parsed;
}

var SEED_PROFILES = {};
var PROFILES = {};

SEED_FILES.forEach(function (fileName) {
    var seed = loadSeedProfile(fileName);
    var id = seed.canvas.width + 'x' + seed.canvas.height;
    SEED_PROFILES[id] = seed;
    PROFILES[id] = {
        id: seed.profileId || id,
        width: seed.canvas.width,
        height: seed.canvas.height,
        defaultMap: Object.assign({}, seed.mapArea),
        defaultCoordi: Object.assign({}, seed.projection.coordi),
        legendBox: seed.legend.exclusionBox ? Object.assign({}, seed.legend.exclusionBox) : null,
        bar: Object.assign({}, seed.legend.bar)
    };
});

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

function isByte(v) {
    return Number.isInteger(v) && v >= 0 && v <= 255;
}

function distance(a, b) {
    return Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]));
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
    if (hasPosOverride && (ovRight > width || ovBottom > height)) {
        throw invalid('invalid-geometry');
    }

    return {
        cfgW: cfgW,
        cfgH: cfgH,
        explicitSizeLock: explicitSizeLock,
        hasPosOverride: hasPosOverride,
        hasCoordiOverride: hasCoordiOverride
    };
}

function getSeedProfile(width, height) {
    return SEED_PROFILES[width + 'x' + height] || null;
}

function validate(pixels, config, options) {
    var opts = options || {};
    var s = pixels && pixels.shape;
    if (!s || s.length !== 4 || !Number.isInteger(s[0]) || s[0] <= 0 || s[3] !== 4) {
        throw invalid('invalid-shape');
    }
    var compat = assertConfigCompatibleWithCanvas(s[1], s[2], config);
    var seedProfile = getSeedProfile(s[1], s[2]);
    var dynamicProfile = opts.dynamicProfile || null;
    if (!seedProfile && !dynamicProfile) {
        throw invalid('unsupported-canvas');
    }

    var activeProfile = dynamicProfile || seedProfile;
    var isSeed = !dynamicProfile;
    var targetPos = compat.hasPosOverride ? config.pixel_pos : activeProfile.mapArea;
    var targetGeo = compat.hasCoordiOverride ? config.coordi : activeProfile.projection.coordi;
    var geom = geometry(targetPos, targetGeo, {width: s[1], height: s[2]});

    var extracted = refiner.validateAndExtractDynamicProfile(pixels, activeProfile, {
        streamType: opts.streamType,
        skipCoastline: opts.skipCoastline,
        isSeed: isSeed,
        expectedStartMs: opts.expectedStartMs
    });

    var legends = new Array(s[0]);
    for (var fi = 0; fi < s[0]; fi++) {
        legends[fi] = extracted.frameTables ? extracted.frameTables[fi] : activeProfile.legend.lut;
    }

    legends.profile = activeProfile.profileId || (s[1] + 'x' + s[2]);
    legends.profileObj = activeProfile;
    legends.dynamicProfile = isSeed ? null : activeProfile;
    legends.geometry = geom;
    legends.projection = (!compat.hasCoordiOverride && activeProfile.projection &&
        activeProfile.projection.kind === 'lcc_nier_09km')
        ? 'lcc'
        : 'rect';
    legends.hasCoordiOverride = compat.hasCoordiOverride;
    return legends;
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

function cleanValueContinuous(pixels, f, px, py, mapArea, profile, boundsPairList) {
    var excl = profile.legend && profile.legend.exclusionBox;
    if (px < mapArea.left || px >= mapArea.right || py < mapArea.top || py >= mapArea.bottom ||
        inBox(px, py, excl)) {
        return null;
    }
    if (pixels.get(f, px, py, 3) !== 255) return null;
    var r = pixels.get(f, px, py, 0), g = pixels.get(f, px, py, 1), b = pixels.get(f, px, py, 2);
    if (!isByte(r) || !isByte(g) || !isByte(b)) return null;

    var ov = profile.overlayFilter || {};
    var rawTol = Number.isFinite(ov.curveTolerance) ? ov.curveTolerance : 16;
    var curveTol = Math.max(1, Math.min(25, rawTol));
    var lut = profile.legend.lut;
    var center = matchDynamicCurve(r, g, b, lut);
    if (center.linf > curveTol || center.seg < 0 || !boundsPairList[center.seg]) return null;

    if (ov.enabled !== false) {
        var rawDarkMax = Number.isFinite(ov.haloNeighborDarkMax) ? ov.haloNeighborDarkMax : 155;
        var darkMax = Math.max(0, Math.min(220, rawDarkMax));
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

function projectLcc608(lat, lon, mapArea) {
    return coastlineData.projectNierLcc(lat, lon, mapArea, SEED_PROFILES['608x772'].projection.lcc);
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

var RINGS_CACHE = {};
function getRings(maxRadius) {
    if (!RINGS_CACHE[maxRadius]) {
        RINGS_CACHE[maxRadius] = ringOffsets(maxRadius);
    }
    return RINGS_CACHE[maxRadius];
}

function frameStart(pathStr, type) {
    // Characterized six-hour cycles begin at cycle hour + 1 KST; count comes from the GIF.
    var m = typeof pathStr === 'string' && /^https?:\/\/www\.airkorea\.or\.kr\/dustImage\/(\d{4})\/(\d{2})\/(\d{2})\/(\d{2})\/09km\/AQF\.(\d{8})\.NIER_09_01\.(PM10|PM2P5)\.2days\.ani\.gif$/.exec(pathStr);
    if (!m || m[5] !== m[1] + m[2] + m[3] || (type === 'PM10' ? m[6] !== 'PM10' : type !== 'PM25' || m[6] !== 'PM2P5')) throw invalid('invalid-path');
    var hour = Number(m[4]);
    if (hour > 23 || (hour + 1) % 6 !== 0) throw invalid('invalid-cycle');
    var date = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
    if (date.toISOString().slice(0, 10) !== m[1] + '-' + m[2] + '-' + m[3]) throw invalid('invalid-date');
    date.setUTCHours(hour + 1);
    return date.getTime(); // Calendar arithmetic below uses UTC fields as KST wall-clock fields.
}

function extractBandValuesForType(bands, type) {
    var values = [];
    for (var i = 0; i < bands.length; i++) {
        var b = bands[i];
        var v = Number.isFinite(b.val) ? b.val : (b.values && Number.isFinite(b.values[type]) ? b.values[type] : null);
        if (!Number.isFinite(v)) throw invalid('invalid-type');
        values.push(v);
    }
    return values;
}

function discreteBandValueAt(pixels, f, px, py, mapArea, excl, table, bandValues, ov) {
    if (px < mapArea.left || px >= mapArea.right || py < mapArea.top || py >= mapArea.bottom ||
        inBox(px, py, excl) || pixels.get(f, px, py, 3) !== 255) {
        return null;
    }
    var rgb = [pixels.get(f, px, py, 0), pixels.get(f, px, py, 1), pixels.get(f, px, py, 2)];
    var match = refiner.colourIndexFromTable(rgb, table);
    if (match === -1) return null;

    if (ov && ov.enabled === true) {
        var rawDarkMax = Number.isFinite(ov.haloNeighborDarkMax) ? ov.haloNeighborDarkMax : 155;
        var darkMax = Math.max(0, Math.min(220, rawDarkMax));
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
                if (Math.max(nr, ng, nb) < darkMax && distance([nr, ng, nb], table[match]) > 20) return null;
            }
        }
    }
    return bandValues[match];
}

function resolveStationPixel(map, coordinate, lat, lon, profile) {
    if (!Number.isFinite(lat) || !Number.isFinite(lon) ||
        lat > 90 || lat < -90 || lon < -180 || lon > 180) {
        throw new Error('INVALID_STATION_COORDINATE');
    }
    if (map.legends && map.legends.projection === 'lcc' && profile.projection && profile.projection.lcc) {
        var pt = coastlineData.projectNierLcc(lat, lon, map.map_area, profile.projection.lcc);
        if (pt.x < map.map_area.left || pt.x >= map.map_area.right ||
            pt.y < map.map_area.top || pt.y >= map.map_area.bottom) {
            throw new Error('INVALID_STATION_COORDINATE');
        }
        return pt;
    }
    if (lat > coordinate.top_left.lat || lat <= coordinate.bottom_left.lat ||
        lon < coordinate.top_left.lon || lon >= coordinate.top_right.lon) {
        throw new Error('INVALID_STATION_COORDINATE');
    }
    return {
        x: Math.floor((lon - coordinate.top_left.lon) / map.map_pixel_distance_width) + map.map_area.left,
        y: Math.floor((coordinate.top_left.lat - lat) / map.map_pixel_distance_height) + map.map_area.top
    };
}

function stationFromProfile(map, coordinate, lat, lon, type, start, count, profile) {
    var isDiscrete = profile.legend && profile.legend.style === 'discrete' &&
        Array.isArray(profile.legend.bands) && profile.legend.bands.length >= 2;
    var bandValues = isDiscrete ? extractBandValuesForType(profile.legend.bands, type) : null;
    var boundsPairList = !isDiscrete ? (profile.legend && profile.legend.bounds && profile.legend.bounds[type]) : null;
    if (!isDiscrete && (!boundsPairList || boundsPairList.length !== 4)) {
        throw invalid('invalid-type');
    }

    var pt = resolveStationPixel(map, coordinate, lat, lon, profile);
    var ov = profile.overlayFilter || {};
    var defaultRadius = isDiscrete ? 3 : 6;
    var rawRadius = Number.isInteger(ov.maxSearchRadius) ? ov.maxSearchRadius : defaultRadius;
    var maxRadius = Math.max(0, Math.min(8, rawRadius));
    var rings = maxRadius > 0 ? getRings(maxRadius) : [];
    var excl = profile.legend && profile.legend.exclusionBox;

    var hourly = [];
    for (var f = 0; f < count; f++) {
        var row = {date: new Date(start + f * 3600000).toISOString().slice(0, 16).replace('T', ' ')};
        if (isDiscrete) {
            var table = map.legends[f];
            var v0 = discreteBandValueAt(map.pixels, f, pt.x, pt.y, map.map_area, excl, table, bandValues, ov);
            if (v0 !== null) {
                row.val = v0;
            } else {
                for (var r = 0; r < rings.length && row.val === undefined; r++) {
                    var ring = rings[r];
                    for (var j = 0; j < ring.length; j++) {
                        var vr = discreteBandValueAt(map.pixels, f, pt.x + ring[j][0], pt.y + ring[j][1],
                            map.map_area, excl, table, bandValues, ov);
                        if (vr !== null) {
                            row.val = vr;
                            break;
                        }
                    }
                }
            }
        } else {
            var c0 = cleanValueContinuous(map.pixels, f, pt.x, pt.y, map.map_area, profile, boundsPairList);
            if (c0 !== null) {
                row.val = c0;
            } else {
                for (var r2 = 0; r2 < rings.length; r2++) {
                    var ring2 = rings[r2];
                    var vals = [];
                    for (var j2 = 0; j2 < ring2.length; j2++) {
                        var cv = cleanValueContinuous(map.pixels, f, pt.x + ring2[j2][0], pt.y + ring2[j2][1],
                            map.map_area, profile, boundsPairList);
                        if (cv !== null) vals.push(cv);
                    }
                    if (vals.length > 0) {
                        vals.sort(function (a, b) { return a - b; });
                        row.val = vals[Math.floor((vals.length - 1) / 2)];
                        break;
                    }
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
    var profile = (map.legends && (map.legends.profileObj || map.legends.dynamicProfile)) ||
        getSeedProfile(map.image_width, map.image_height);
    if (!profile) throw invalid('unknown-profile');
    return stationFromProfile(map, effectiveCoord, lat, lon, type, start, count, profile);
}

module.exports = {
    PROFILES: PROFILES,
    SEED_PROFILES: SEED_PROFILES,
    getSeedProfile: getSeedProfile,
    isExplicitSizeLocked: isExplicitSizeLocked,
    assertConfigCompatibleWithCanvas: assertConfigCompatibleWithCanvas,
    projectLcc608: projectLcc608,
    validate: validate,
    frameStart: frameStart,
    station: station
};
