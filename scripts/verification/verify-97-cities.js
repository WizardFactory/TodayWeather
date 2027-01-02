#!/usr/bin/env node
'use strict';

/**
 * TodayWeather 97-city KMA verification suite (Issue #3586).
 *
 * Zero external npm dependencies; Node 16+ compatible (built-in http/https only).
 * Never calls /gather/* or /push*.
 *
 * Exports:
 *   - validateCityResponse(city, response, options)
 *   - detectCrossCityCollisions(cityResults)
 *   - summarizeRun(cityResults, collisionReportOrMeta, meta)
 *   - parseKstTimestamp(value)
 *   - loadManifest(manifestPath)
 *   - validateRequestUrl(urlString)
 *   - buildCoordWeatherUrl(baseUrl, city, airForecastSource)
 *   - httpGetJson(urlString, timeoutMs)
 *   - formatSummaryMarkdown(summary)
 *
 * CLI usage:
 *   node scripts/verification/verify-97-cities.js --tier t1|t2 \
 *     [--base-url https://todayweather.wizardfactory.net] \
 *     [--airkorea-probe] \
 *     [--out reports/97-city-audit/<run>]
 */

const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const {URL} = require('url');

const DEFAULT_BASE_URL = 'https://todayweather.wizardfactory.net';
const DEFAULT_MANIFEST_PATH = path.resolve(
    __dirname,
    '../../server/test/offline/fixtures/kma-97-cities-manifest.json'
);
const DEFAULT_UNITS = {
    temperatureUnit: 'C',
    windSpeedUnit: 'm/s',
    pressureUnit: 'hPa',
    distanceUnit: 'km',
    precipitationUnit: 'mm',
    airUnit: 'airkorea'
};
const VALID_RANKED_KINDS = new Set([
    'air',
    'warning',
    'weather',
    'thermal',
    'uv',
    'term',
    'range',
    'comparison'
]);
const KST_OFFSET_MS = 9 * 3600 * 1000;
const MAX_PAYLOAD_BYTES = 2 * 1024 * 1024;
const HOUR_MS = 3600 * 1000;
const MINUTE_MS = 60 * 1000;
const MAX_FUTURE_SKEW_MS = 5 * MINUTE_MS;

const FORBIDDEN_ROUTE_RE = /\/(?:gather|push)(?:[^/?#]*)(?:\/|$)/i;
const COORD_WEATHER_PATH_RE = /\/weather\/v000903\/coord\/-?\d+(?:\.\d+)?,-?\d+(?:\.\d+)?$/;

/**
 * Parse a KMA/AirKorea timestamp string into epoch milliseconds.
 * - Strings with an explicit timezone (Z or +/-HH:MM or +/-HHMM) are parsed as-is.
 * - Timezone-less strings are ALWAYS interpreted as KST (+09:00), regardless of host TZ.
 * - Supports "24:00" / "2400" rollover to next day 00:00 KST.
 */
function parseKstTimestamp(value) {
    if (value instanceof Date) {
        return Number.isFinite(value.getTime()) ? value.getTime() : NaN;
    }
    if (typeof value === 'number') {
        return Number.isFinite(value) ? value : NaN;
    }
    if (typeof value !== 'string') {
        return NaN;
    }
    const raw = value.trim();
    if (!raw) {
        return NaN;
    }

    // Explicit timezone suffix: Z, +09:00, -05:00, +0900
    if (/(?:Z|[+-]\d{2}:?\d{2})$/i.test(raw)) {
        const parsed = Date.parse(raw);
        return Number.isFinite(parsed) ? parsed : NaN;
    }

    let y, m, d, hh = 0, mm = 0, ss = 0;

    // Separated format: YYYY-MM-DD[ T.]HH:mm(:ss)? or YYYY.MM.DD HH:mm(:ss)? or YYYY/MM/DD ...
    const sepMatch = /^(\d{4})[-./](\d{2})[-./](\d{2})(?:[ T.](\d{2}):(\d{2})(?::(\d{2}))?)?$/.exec(raw);
    if (sepMatch) {
        y = Number(sepMatch[1]);
        m = Number(sepMatch[2]);
        d = Number(sepMatch[3]);
        hh = sepMatch[4] !== undefined ? Number(sepMatch[4]) : 0;
        mm = sepMatch[5] !== undefined ? Number(sepMatch[5]) : 0;
        ss = sepMatch[6] !== undefined ? Number(sepMatch[6]) : 0;
    } else {
        // Compact digit format: YYYYMMDD, YYYYMMDDHH, YYYYMMDDHHmm, YYYYMMDDHHmmss
        const compactMatch = /^(\d{4})(\d{2})(\d{2})(?:(\d{2})(?:(\d{2})(?:(\d{2}))?)?)?$/.exec(raw);
        if (!compactMatch) {
            return NaN;
        }
        y = Number(compactMatch[1]);
        m = Number(compactMatch[2]);
        d = Number(compactMatch[3]);
        hh = compactMatch[4] !== undefined ? Number(compactMatch[4]) : 0;
        mm = compactMatch[5] !== undefined ? Number(compactMatch[5]) : 0;
        ss = compactMatch[6] !== undefined ? Number(compactMatch[6]) : 0;
    }

    // Validate calendar date and handle 24:00 rollover
    let dayRollover = 0;
    if (hh === 24 && mm === 0 && ss === 0) {
        hh = 0;
        dayRollover = 1;
    }
    if (m < 1 || m > 12 || d < 1 || d > 31 || hh < 0 || hh > 23 || mm < 0 || mm > 59 || ss < 0 || ss > 59) {
        return NaN;
    }
    const check = new Date(Date.UTC(y, m - 1, d));
    if (check.getUTCFullYear() !== y || check.getUTCMonth() !== m - 1 || check.getUTCDate() !== d) {
        return NaN;
    }

    return Date.UTC(y, m - 1, d + dayRollover, hh, mm, ss) - KST_OFFSET_MS;
}

function parseDateAndTimeKst(dateStr, timeStr) {
    if (!dateStr || typeof dateStr !== 'string') {
        return NaN;
    }
    const cleanDate = dateStr.trim().replace(/[-./]/g, '');
    if (!/^\d{8}$/.test(cleanDate)) {
        return NaN;
    }
    if (timeStr === undefined || timeStr === null || timeStr === '') {
        return parseKstTimestamp(cleanDate);
    }
    let cleanTime = String(timeStr).trim().replace(/:/g, '');
    if (/^\d{1,2}$/.test(cleanTime)) {
        cleanTime = cleanTime.padStart(2, '0') + '00';
    } else if (/^\d{3}$/.test(cleanTime)) {
        cleanTime = '0' + cleanTime;
    }
    if (!/^\d{4}$/.test(cleanTime)) {
        return NaN;
    }
    return parseKstTimestamp(cleanDate + cleanTime);
}

function toKstDateString(epochMs) {
    const kst = new Date(epochMs + KST_OFFSET_MS);
    const y = kst.getUTCFullYear();
    const m = String(kst.getUTCMonth() + 1).padStart(2, '0');
    const d = String(kst.getUTCDate()).padStart(2, '0');
    return `${y}${m}${d}`;
}

function kstHourOf(epochMs) {
    return new Date(epochMs + KST_OFFSET_MS).getUTCHours();
}

function loadManifest(manifestPath) {
    const target = manifestPath || DEFAULT_MANIFEST_PATH;
    return JSON.parse(fs.readFileSync(target, 'utf8'));
}

function makeAxis() {
    return {
        status: 'PASS',
        findings: []
    };
}

function addFinding(axis, level, code, message) {
    axis.findings.push({level, code, message});
    if (level === 'FAIL') {
        axis.status = 'FAIL';
    } else if (level === 'WARN' && axis.status === 'PASS') {
        axis.status = 'WARN';
    }
}

function isFiniteNumber(v) {
    return typeof v === 'number' && Number.isFinite(v);
}

function isValidTempC(v) {
    return isFiniteNumber(v) && v > -50 && v < 60;
}

function hasAtMost3Decimals(n) {
    if (!isFiniteNumber(n)) {
        return false;
    }
    return Math.abs(n - Number(n.toFixed(3))) < 1e-9;
}

/**
 * Strictly validate an outbound request URL before any HTTP call.
 * - Protocol must be http: or https:
 * - Pathname must end with /weather/v000903/coord/<lat>,<lon>
 * - Neither pathname nor search may contain /gather or /push anywhere
 */
function validateRequestUrl(urlString) {
    let parsed;
    try {
        parsed = new URL(urlString);
    } catch (err) {
        throw new Error('Invalid request URL: ' + String(urlString));
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new Error('Unsupported URL protocol: ' + parsed.protocol);
    }
    const decodedPath = decodeURIComponent(parsed.pathname);
    const decodedSearch = decodeURIComponent(parsed.search || '');
    if (FORBIDDEN_ROUTE_RE.test(decodedPath) || /\/(?:gather|push)/i.test(decodedPath) || /\/(?:gather|push)/i.test(decodedSearch)) {
        throw new Error('Refusing to call forbidden /gather or /push route: ' + parsed.pathname + parsed.search);
    }
    if (!COORD_WEATHER_PATH_RE.test(decodedPath)) {
        throw new Error('Refusing to call non-coord-weather pathname: ' + parsed.pathname);
    }
    return parsed;
}

function validateBaseUrl(baseUrl) {
    let parsed;
    try {
        parsed = new URL(baseUrl);
    } catch (err) {
        throw new Error('Invalid --base-url: ' + String(baseUrl));
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new Error('--base-url must use http: or https:');
    }
    if (parsed.search || parsed.hash) {
        throw new Error('--base-url must not contain query string or hash: ' + baseUrl);
    }
    const decodedPath = decodeURIComponent(parsed.pathname);
    if (FORBIDDEN_ROUTE_RE.test(decodedPath) || /\/(?:gather|push)/i.test(decodedPath)) {
        throw new Error('--base-url must not contain forbidden /gather or /push path: ' + baseUrl);
    }
    return parsed;
}

function normalizeResponseInput(response) {
    if (!response || typeof response !== 'object') {
        return {statusCode: 0, body: null, rawBytes: 0, latencyMs: 0, error: null};
    }
    const isWrapper = Object.prototype.hasOwnProperty.call(response, 'body') && (
        Object.prototype.hasOwnProperty.call(response, 'statusCode') ||
        Object.prototype.hasOwnProperty.call(response, 'rawBytes') ||
        Object.prototype.hasOwnProperty.call(response, 'latencyMs') ||
        Object.prototype.hasOwnProperty.call(response, 'error')
    );
    if (isWrapper) {
        const rawBytes = isFiniteNumber(response.rawBytes)
            ? response.rawBytes
            : (response.body ? Buffer.byteLength(JSON.stringify(response.body), 'utf8') : 0);
        return {
            statusCode: response.statusCode !== undefined ? response.statusCode : 200,
            body: response.body,
            rawBytes,
            latencyMs: isFiniteNumber(response.latencyMs) ? response.latencyMs : 0,
            error: response.error || null,
            airkoreaProbeBody: response.airkoreaProbeBody
        };
    }
    return {
        statusCode: 200,
        body: response,
        rawBytes: Buffer.byteLength(JSON.stringify(response), 'utf8'),
        latencyMs: 0,
        error: null
    };
}

/**
 * Validate one city response across all 7 axes.
 */
function validateCityResponse(city, response, options) {
    const opts = options || {};
    const nowMs = opts.now !== undefined ? parseKstTimestamp(opts.now) : Date.now();
    if (!Number.isFinite(nowMs)) {
        throw new Error('Invalid options.now value: ' + String(opts.now));
    }
    const expectedUnits = opts.expectedUnits || DEFAULT_UNITS;
    const resp = normalizeResponseInput(response);
    const body = resp.body;

    const axes = {
        envelope: makeAxis(),
        current: makeAxis(),
        short: makeAxis(),
        daily: makeAxis(),
        air: makeAxis(),
        extras: makeAxis()
    };

    let midTempSignature = null;

    // ------------------------------------------------------------------
    // Axis 1: Envelope
    // ------------------------------------------------------------------
    if (resp.error) {
        addFinding(axes.envelope, 'FAIL', 'HTTP_ERROR', `HTTP request error (status=${resp.statusCode}): ${resp.error}`);
    } else if (resp.statusCode !== 200) {
        addFinding(axes.envelope, 'FAIL', 'HTTP_STATUS', `Expected HTTP 200, got ${resp.statusCode}`);
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
        addFinding(axes.envelope, 'FAIL', 'INVALID_BODY', resp.error ? `No JSON body (${resp.error})` : 'Response body is not a JSON object');
        return finalizeCityResult(city, axes, midTempSignature, resp.latencyMs, resp.rawBytes);
    }
    if (resp.rawBytes >= MAX_PAYLOAD_BYTES) {
        addFinding(axes.envelope, 'FAIL', 'PAYLOAD_TOO_LARGE', `Payload ${resp.rawBytes} bytes >= 2MB`);
    }
    if (body.source !== 'KMA') {
        addFinding(axes.envelope, 'FAIL', 'SOURCE_MISMATCH', `Expected source='KMA', got ${JSON.stringify(body.source)}`);
    }
    if (body.country !== 'KR') {
        addFinding(axes.envelope, 'FAIL', 'COUNTRY_MISMATCH', `Expected country='KR', got ${JSON.stringify(body.country)}`);
    }
    if (!body.units || typeof body.units !== 'object') {
        addFinding(axes.envelope, 'FAIL', 'UNITS_MISSING', 'Missing units object');
    } else {
        for (const [k, expectedVal] of Object.entries(expectedUnits)) {
            if (body.units[k] !== expectedVal) {
                addFinding(axes.envelope, 'FAIL', 'UNIT_MISMATCH', `units.${k} expected ${expectedVal}, got ${body.units[k]}`);
            }
        }
    }
    const loc = body.location;
    const locLat = loc && loc.lat;
    const locLon = loc && (loc.long !== undefined ? loc.long : loc.lon);
    if (!isFiniteNumber(locLat) || !isFiniteNumber(locLon)) {
        addFinding(axes.envelope, 'FAIL', 'COORDS_MISSING', 'Missing or non-finite location coordinates');
    } else if (!hasAtMost3Decimals(locLat) || !hasAtMost3Decimals(locLon)) {
        addFinding(axes.envelope, 'FAIL', 'COORDS_PRECISION', `Coordinates not rounded to 3 decimals: (${locLat}, ${locLon})`);
    }
    if (resp.latencyMs > 9000) {
        addFinding(axes.envelope, 'FAIL', 'LATENCY_FAIL', `Latency ${resp.latencyMs}ms > 9000ms`);
    } else if (resp.latencyMs > 3000) {
        addFinding(axes.envelope, 'WARN', 'LATENCY_WARN', `Latency ${resp.latencyMs}ms > 3000ms`);
    }

    // ------------------------------------------------------------------
    // Axis 2: current & current.yesterday
    // ------------------------------------------------------------------
    const current = body.current;
    if (!current || typeof current !== 'object') {
        addFinding(axes.current, 'FAIL', 'CURRENT_MISSING', 'Missing current object');
    } else {
        if (!isValidTempC(current.t1h)) {
            addFinding(axes.current, 'FAIL', 'CURRENT_T1H_INVALID', `Invalid current.t1h: ${JSON.stringify(current.t1h)}`);
        }
        const yesterday = current.yesterday;
        if (yesterday && yesterday.comparisonAvailable === false) {
            addFinding(axes.current, 'WARN', 'YESTERDAY_COMPARISON_UNAVAILABLE', 'current.yesterday.comparisonAvailable is false');
        } else if (!yesterday || typeof yesterday !== 'object') {
            addFinding(axes.current, 'FAIL', 'YESTERDAY_MISSING', 'Missing current.yesterday');
        } else if (!isValidTempC(yesterday.t1h)) {
            addFinding(axes.current, 'FAIL', 'YESTERDAY_T1H_INVALID', `Invalid current.yesterday.t1h: ${JSON.stringify(yesterday.t1h)}`);
        }

        if (typeof current.skyIcon !== 'string' || !current.skyIcon.trim()) {
            addFinding(axes.current, 'FAIL', 'SKY_ICON_MISSING', 'Missing current.skyIcon');
        }

        let obsMs = NaN;
        if (current.stnDateTime) {
            obsMs = parseKstTimestamp(current.stnDateTime);
        }
        if (!Number.isFinite(obsMs) && current.date) {
            obsMs = parseDateAndTimeKst(current.date, current.time);
        }
        if (!Number.isFinite(obsMs) && body.currentPubDate) {
            obsMs = parseKstTimestamp(body.currentPubDate);
        }
        if (!Number.isFinite(obsMs)) {
            addFinding(axes.current, 'FAIL', 'CURRENT_OBS_TIME_INVALID', 'Unable to parse current observation timestamp');
        } else if ((obsMs - nowMs) > MAX_FUTURE_SKEW_MS) {
            addFinding(axes.current, 'FAIL', 'CURRENT_OBS_FUTURE', `Observation timestamp is ${Math.round((obsMs - nowMs) / MINUTE_MS)}m in the future`);
        } else {
            const ageMin = (nowMs - obsMs) / MINUTE_MS;
            if (ageMin > 180) {
                addFinding(axes.current, 'FAIL', 'CURRENT_OBS_STALE', `Observation age ${Math.round(ageMin)}m > 180m`);
            } else if (ageMin > 90) {
                addFinding(axes.current, 'WARN', 'CURRENT_OBS_AGING', `Observation age ${Math.round(ageMin)}m > 90m`);
            }
        }
    }

    // ------------------------------------------------------------------
    // Axis 3: short & shortest
    // ------------------------------------------------------------------
    const shortList = body.short;
    if (!Array.isArray(shortList) || shortList.length < 33) {
        addFinding(axes.short, 'FAIL', 'SHORT_TOO_SHORT', `Expected short.length >= 33, got ${Array.isArray(shortList) ? shortList.length : 'non-array'}`);
    } else {
        let currentIndexCount = 0;
        let prevMs = NaN;
        let spacingBad = false;
        let t3hBad = false;
        for (let i = 0; i < shortList.length; i++) {
            const row = shortList[i];
            if (!row || typeof row !== 'object') {
                addFinding(axes.short, 'FAIL', 'SHORT_ROW_INVALID', `short[${i}] is not an object`);
                continue;
            }
            if (row.currentIndex === true) {
                currentIndexCount++;
            }
            // Only validate t3h (NOT short[].tmn / short[].tmx which legitimately carry -50 when absent)
            if (!isValidTempC(row.t3h)) {
                t3hBad = true;
            }
            const rowMs = row.date
                ? parseDateAndTimeKst(row.date, row.time)
                : parseKstTimestamp(row.dateObj);
            if (!Number.isFinite(rowMs)) {
                spacingBad = true;
            } else {
                if (Number.isFinite(prevMs) && (rowMs - prevMs) !== 3 * HOUR_MS) {
                    spacingBad = true;
                }
                prevMs = rowMs;
            }
        }
        if (currentIndexCount !== 1) {
            addFinding(axes.short, 'FAIL', 'SHORT_CURRENT_INDEX', `Expected exactly 1 currentIndex=true row, got ${currentIndexCount}`);
        }
        if (spacingBad) {
            addFinding(axes.short, 'FAIL', 'SHORT_SPACING', 'short rows do not have strict 3-hour spacing');
        }
        if (t3hBad) {
            addFinding(axes.short, 'FAIL', 'SHORT_T3H_INVALID', 'One or more short[].t3h values are invalid or -50 sentinel');
        }
    }

    const shortestList = body.shortest;
    if (!Array.isArray(shortestList) || shortestList.length === 0) {
        addFinding(axes.short, 'FAIL', 'SHORTEST_MISSING', 'Missing or empty shortest array');
    } else {
        const pubDates = new Set();
        for (const row of shortestList) {
            if (row && typeof row.pubDate === 'string' && row.pubDate.trim()) {
                pubDates.add(row.pubDate.trim());
            }
        }
        if (pubDates.size > 1) {
            addFinding(axes.short, 'FAIL', 'SHORTEST_MIXED_PUBDATE', `Multiple shortest pubDates found: ${Array.from(pubDates).join(', ')}`);
        }

        const hasTopPub = body.shortestPubDate !== undefined && body.shortestPubDate !== null;
        if (hasTopPub && typeof body.shortestPubDate !== 'string') {
            addFinding(axes.short, 'FAIL', 'SHORTEST_PUBDATE_INVALID', `shortestPubDate must be a string, got ${typeof body.shortestPubDate}`);
        } else {
            const topPubTrimmed = (typeof body.shortestPubDate === 'string' && body.shortestPubDate.trim())
                ? body.shortestPubDate.trim()
                : null;
            const shortestPubStr = topPubTrimmed || (pubDates.size === 1 ? Array.from(pubDates)[0] : null);
            if (pubDates.size === 1 && topPubTrimmed && Array.from(pubDates)[0] !== topPubTrimmed) {
                addFinding(axes.short, 'FAIL', 'SHORTEST_PUBDATE_MISMATCH', `shortest[].pubDate (${Array.from(pubDates)[0]}) !== shortestPubDate (${topPubTrimmed})`);
            }
            const shortestPubMs = parseKstTimestamp(shortestPubStr);
            if (!Number.isFinite(shortestPubMs)) {
                addFinding(axes.short, 'FAIL', 'SHORTEST_PUBDATE_INVALID', 'Missing or invalid shortestPubDate');
            } else if ((shortestPubMs - nowMs) > MAX_FUTURE_SKEW_MS) {
                addFinding(axes.short, 'FAIL', 'SHORTEST_PUBDATE_FUTURE', `shortestPubDate is ${Math.round((shortestPubMs - nowMs) / MINUTE_MS)}m in the future`);
            } else if ((nowMs - shortestPubMs) > 3 * HOUR_MS) {
                addFinding(axes.short, 'FAIL', 'SHORTEST_STALE', `shortestPubDate age ${((nowMs - shortestPubMs) / HOUR_MS).toFixed(1)}h > 3h`);
            }
        }
    }

    // ------------------------------------------------------------------
    // Axis 4: midData.dailyData & midData.dailyStatus
    // ------------------------------------------------------------------
    const midData = body.midData;
    if (!midData || typeof midData !== 'object') {
        addFinding(axes.daily, 'FAIL', 'MID_DATA_MISSING', 'Missing midData object');
    } else {
        if (!midData.dailyStatus || midData.dailyStatus.healthy !== true) {
            addFinding(axes.daily, 'FAIL', 'DAILY_STATUS_UNHEALTHY', `midData.dailyStatus.healthy is not true (${JSON.stringify(midData.dailyStatus)})`);
        }

        for (const pubField of ['landPubDate', 'tempPubDate']) {
            const pubMs = parseKstTimestamp(midData[pubField]);
            if (!Number.isFinite(pubMs)) {
                addFinding(axes.daily, 'FAIL', `MID_${pubField.toUpperCase()}_INVALID`, `Missing or invalid midData.${pubField}`);
            } else if ((pubMs - nowMs) > MAX_FUTURE_SKEW_MS) {
                addFinding(axes.daily, 'FAIL', `MID_${pubField.toUpperCase()}_FUTURE`, `midData.${pubField} is ${Math.round((pubMs - nowMs) / MINUTE_MS)}m in the future`);
            } else if ((nowMs - pubMs) > 36 * HOUR_MS) {
                addFinding(axes.daily, 'FAIL', `MID_${pubField.toUpperCase()}_STALE`, `midData.${pubField} age ${((nowMs - pubMs) / HOUR_MS).toFixed(1)}h > 36h`);
            }
        }

        const dailyData = midData.dailyData;
        if (!Array.isArray(dailyData) || dailyData.length === 0) {
            addFinding(axes.daily, 'FAIL', 'DAILY_DATA_MISSING', 'Missing or empty midData.dailyData');
        } else {
            const requiredMaxFromToday = kstHourOf(nowMs) < 6 ? 9 : 10;
            const todayKstMs = parseKstTimestamp(toKstDateString(nowMs));
            const byOffset = new Map();

            for (const row of dailyData) {
                if (!row || typeof row !== 'object') {
                    continue;
                }
                let offset = isFiniteNumber(row.fromToday) ? row.fromToday : NaN;
                if (!Number.isFinite(offset) && row.date) {
                    const rowDayMs = parseKstTimestamp(String(row.date).replace(/[-./]/g, ''));
                    if (Number.isFinite(rowDayMs) && Number.isFinite(todayKstMs)) {
                        offset = Math.round((rowDayMs - todayKstMs) / (24 * HOUR_MS));
                    }
                }
                if (Number.isFinite(offset)) {
                    byOffset.set(offset, row);
                }
            }

            let maxOffset = -Infinity;
            for (const k of byOffset.keys()) {
                if (k > maxOffset) {
                    maxOffset = k;
                }
            }
            if (maxOffset < requiredMaxFromToday) {
                addFinding(axes.daily, 'FAIL', 'DAILY_HORIZON_TRUNCATED', `Max daily fromToday=${maxOffset} < required +${requiredMaxFromToday}d`);
            }

            const missingHistoryDays = [];
            const missingForecastDays = [];
            const dateMismatches = [];
            let badTempOrder = false;
            let badTempSentinel = false;
            let badSkyAmPm = false;

            for (let d = -7; d <= requiredMaxFromToday; d++) {
                const row = byOffset.get(d);
                if (!row) {
                    if (d < 0) {
                        missingHistoryDays.push(d);
                    } else {
                        missingForecastDays.push(d);
                    }
                    continue;
                }
                const expectedDate = toKstDateString(todayKstMs + d * 24 * HOUR_MS);
                const actualDate = typeof row.date === 'string' ? row.date.trim().replace(/[-./]/g, '') : '';
                if (actualDate !== expectedDate) {
                    dateMismatches.push(`D${d >= 0 ? '+' : ''}${d}: expected ${expectedDate}, got ${JSON.stringify(row.date)}`);
                }
                if (!isValidTempC(row.tmn) || !isValidTempC(row.tmx)) {
                    badTempSentinel = true;
                } else if (row.tmn > row.tmx) {
                    badTempOrder = true;
                }
                if (d >= 0) {
                    if (typeof row.skyAm !== 'string' || !row.skyAm.trim() || typeof row.skyPm !== 'string' || !row.skyPm.trim()) {
                        badSkyAmPm = true;
                    }
                }
            }

            if (missingHistoryDays.length > 0) {
                addFinding(axes.daily, 'FAIL', 'DAILY_HISTORY_MISSING', `Missing D-7..D-1 history days: ${missingHistoryDays.join(', ')}`);
            }
            if (missingForecastDays.length > 0 && maxOffset >= requiredMaxFromToday) {
                addFinding(axes.daily, 'FAIL', 'DAILY_GAPS', `Missing forecast days: ${missingForecastDays.join(', ')}`);
            }
            if (dateMismatches.length > 0) {
                addFinding(axes.daily, 'FAIL', 'DAILY_DATE_MISMATCH', `KST date mismatch in dailyData: ${dateMismatches.slice(0, 3).join('; ')}`);
            }
            if (badTempSentinel) {
                addFinding(axes.daily, 'FAIL', 'DAILY_TEMP_INVALID', 'One or more dailyData tmn/tmx values are invalid or -50 sentinel');
            }
            if (badTempOrder) {
                addFinding(axes.daily, 'FAIL', 'DAILY_TEMP_ORDER', 'One or more dailyData rows have tmn > tmx');
            }
            if (badSkyAmPm) {
                addFinding(axes.daily, 'FAIL', 'DAILY_SKY_MISSING', 'One or more forecast dailyData rows are missing skyAm/skyPm');
            }

            // Build 6-day (+5..+10d) temperature signature ONLY when all 6 days are present, date-matched & valid
            const parts = [];
            let all6Valid = true;
            for (let d = 5; d <= 10; d++) {
                const row = byOffset.get(d);
                const expectedDate = toKstDateString(todayKstMs + d * 24 * HOUR_MS);
                const actualDate = row && typeof row.date === 'string' ? row.date.trim().replace(/[-./]/g, '') : '';
                if (!row || actualDate !== expectedDate || !isValidTempC(row.tmn) || !isValidTempC(row.tmx) || row.tmn > row.tmx) {
                    all6Valid = false;
                    break;
                }
                parts.push(`${d}:${row.tmn}/${row.tmx}`);
            }
            if (all6Valid) {
                midTempSignature = parts.join('|');
            }
        }
    }

    // ------------------------------------------------------------------
    // Axis 6: arpltn & airInfoList
    // ------------------------------------------------------------------
    const arpltn = current && current.arpltn;
    if (!arpltn || typeof arpltn !== 'object') {
        addFinding(axes.air, 'FAIL', 'ARPLTN_MISSING', 'Missing current.arpltn');
    } else {
        // Observation freshness applies ONLY to arpltn.dataTime / last.dataTime
        const arpltnMs = parseKstTimestamp(arpltn.dataTime);
        if (!Number.isFinite(arpltnMs)) {
            addFinding(axes.air, 'FAIL', 'ARPLTN_TIME_INVALID', `Invalid arpltn.dataTime: ${JSON.stringify(arpltn.dataTime)}`);
        } else if ((arpltnMs - nowMs) > MAX_FUTURE_SKEW_MS) {
            addFinding(axes.air, 'FAIL', 'ARPLTN_TIME_FUTURE', `arpltn.dataTime is ${Math.round((arpltnMs - nowMs) / MINUTE_MS)}m in the future`);
        } else {
            const ageHours = (nowMs - arpltnMs) / HOUR_MS;
            if (ageHours >= 8) {
                addFinding(axes.air, 'FAIL', 'ARPLTN_STALE', `arpltn.dataTime age ${ageHours.toFixed(1)}h >= 8h`);
            } else if (ageHours > 2) {
                addFinding(axes.air, 'WARN', 'ARPLTN_AGING', `arpltn.dataTime age ${ageHours.toFixed(1)}h > 2h`);
            }
        }

        // Exact Value <-> Grade pairs; grades must be numeric; at least one valid pair required
        const pairs = [
            ['pm25Value', 'pm25Grade'],
            ['pm25Value24', 'pm25Grade24'],
            ['pm10Value', 'pm10Grade'],
            ['pm10Value24', 'pm10Grade24'],
            ['khaiValue', 'khaiGrade']
        ];
        let validMetricPairs = 0;
        for (const [valKey, gradeKey] of pairs) {
            const hasVal = arpltn[valKey] !== undefined && arpltn[valKey] !== null;
            const hasGrade = arpltn[gradeKey] !== undefined && arpltn[gradeKey] !== null;
            if (hasGrade && !isFiniteNumber(arpltn[gradeKey])) {
                addFinding(axes.air, 'FAIL', 'AQI_GRADE_NOT_NUMERIC', `arpltn.${gradeKey} must be a finite number, got ${typeof arpltn[gradeKey]} (${JSON.stringify(arpltn[gradeKey])})`);
                continue;
            }
            if (hasGrade && isFiniteNumber(arpltn[gradeKey])) {
                if (!hasVal || !isFiniteNumber(arpltn[valKey]) || arpltn[valKey] < 0) {
                    addFinding(axes.air, 'FAIL', 'AQI_PAIR_MISMATCH', `arpltn.${gradeKey} present without valid numeric ${valKey}`);
                } else {
                    validMetricPairs++;
                }
            } else if (hasVal && isFiniteNumber(arpltn[valKey]) && arpltn[valKey] >= 0 && !hasGrade) {
                addFinding(axes.air, 'FAIL', 'AQI_PAIR_MISMATCH', `arpltn.${valKey} present without ${gradeKey}`);
            }
        }
        if (validMetricPairs === 0) {
            addFinding(axes.air, 'FAIL', 'ARPLTN_NO_VALID_METRICS', 'current.arpltn has no valid numeric value+grade pair (pm10, pm25, or khai)');
        }
    }

    const airInfoList = body.airInfoList;
    if (!Array.isArray(airInfoList) || airInfoList.length === 0) {
        addFinding(axes.air, 'FAIL', 'AIR_INFO_LIST_EMPTY', 'airInfoList is missing or empty');
    } else {
        for (let i = 0; i < airInfoList.length; i++) {
            const entry = airInfoList[i];
            if (!entry || typeof entry !== 'object') {
                addFinding(axes.air, 'FAIL', 'AIR_INFO_INVALID', `airInfoList[${i}] is not an object`);
                continue;
            }
            if (entry.last && entry.last.dataTime !== undefined) {
                const lastMs = parseKstTimestamp(entry.last.dataTime);
                if (!Number.isFinite(lastMs)) {
                    addFinding(axes.air, 'FAIL', 'AIR_LAST_TIME_INVALID', `airInfoList[${i}].last.dataTime invalid`);
                } else if ((lastMs - nowMs) > MAX_FUTURE_SKEW_MS) {
                    addFinding(axes.air, 'FAIL', 'AIR_LAST_TIME_FUTURE', `airInfoList[${i}].last.dataTime is in the future`);
                } else {
                    const ageHours = (nowMs - lastMs) / HOUR_MS;
                    if (ageHours >= 8) {
                        addFinding(axes.air, 'FAIL', 'AIR_LAST_STALE', `airInfoList[${i}].last.dataTime age ${ageHours.toFixed(1)}h >= 8h`);
                    } else if (ageHours > 2) {
                        addFinding(axes.air, 'WARN', 'AIR_LAST_AGING', `airInfoList[${i}].last.dataTime age ${ageHours.toFixed(1)}h > 2h`);
                    }
                }
            }

            // Per-entry forecast pubDate checks:
            // - Inspect entry.pubDate, entry.forecastPubDate, and pollutants[*].hourly[*].pubDate
            // - Missing all forecast pubDates -> FAIL
            // - Newest pubDate > 15h old or > 5m in the future -> FAIL
            // - Mixed multiple distinct pubDates -> WARN
            const distinctPubs = new Set();
            for (const topField of ['pubDate', 'forecastPubDate']) {
                if (typeof entry[topField] === 'string' && entry[topField].trim()) {
                    distinctPubs.add(entry[topField].trim());
                }
            }
            if (entry.pollutants && typeof entry.pollutants === 'object') {
                for (const pol of Object.values(entry.pollutants)) {
                    if (pol && Array.isArray(pol.hourly)) {
                        for (const slot of pol.hourly) {
                            if (slot && typeof slot.pubDate === 'string' && slot.pubDate.trim()) {
                                distinctPubs.add(slot.pubDate.trim());
                            }
                        }
                    }
                }
            }
            if (distinctPubs.size === 0) {
                addFinding(axes.air, 'FAIL', 'AIR_FORECAST_PUBDATE_MISSING', `airInfoList[${i}] has no forecast pubDate`);
            } else {
                let newestMs = -Infinity;
                let anyInvalid = false;
                let anyFuture = false;
                for (const s of distinctPubs) {
                    const ms = parseKstTimestamp(s);
                    if (!Number.isFinite(ms)) {
                        anyInvalid = true;
                    } else {
                        if ((ms - nowMs) > MAX_FUTURE_SKEW_MS) {
                            anyFuture = true;
                        }
                        if (ms > newestMs) {
                            newestMs = ms;
                        }
                    }
                }
                if (anyInvalid || !Number.isFinite(newestMs)) {
                    addFinding(axes.air, 'FAIL', 'AIR_FORECAST_PUBDATE_INVALID', `airInfoList[${i}] has invalid forecast pubDate`);
                } else {
                    if (anyFuture) {
                        addFinding(axes.air, 'FAIL', 'AIR_FORECAST_PUBDATE_FUTURE', `airInfoList[${i}] has forecast pubDate >5m in the future`);
                    }
                    const newestAgeHours = (nowMs - newestMs) / HOUR_MS;
                    if (newestAgeHours > 15) {
                        addFinding(axes.air, 'FAIL', 'AIR_FORECAST_STALE', `airInfoList[${i}] newest forecast pubDate age ${newestAgeHours.toFixed(1)}h > 15h`);
                    }
                    if (distinctPubs.size > 1) {
                        addFinding(axes.air, 'WARN', 'AIR_FORECAST_MIXED_PUBDATE', `airInfoList[${i}] has mixed forecast pubDates (${Array.from(distinctPubs).join(', ')})`);
                    }
                }
            }
        }
    }

    // Optional --airkorea-probe: check dustForecast.sido === expectedDustZone
    if (opts.airkoreaProbe && city && city.expectedDustZone) {
        const probeBody = opts.airkoreaProbeBody || resp.airkoreaProbeBody || null;
        if (opts.airkoreaProbeError) {
            addFinding(axes.air, 'FAIL', 'AIRKOREA_PROBE_ERROR', `airkorea-probe request failed: ${opts.airkoreaProbeError}`);
        } else {
            const dustSidos = new Set();
            const collectDustSidos = targetBody => {
                if (!targetBody || typeof targetBody !== 'object') {
                    return;
                }
                if (targetBody.dustForecast && typeof targetBody.dustForecast.sido === 'string') {
                    dustSidos.add(targetBody.dustForecast.sido);
                }
                const targetDaily = targetBody.midData && Array.isArray(targetBody.midData.dailyData)
                    ? targetBody.midData.dailyData
                    : null;
                if (targetDaily) {
                    for (const row of targetDaily) {
                        if (row && row.dustForecast && typeof row.dustForecast.sido === 'string') {
                            dustSidos.add(row.dustForecast.sido);
                        }
                    }
                }
            };
            if (probeBody) {
                collectDustSidos(probeBody);
            } else {
                collectDustSidos(body);
            }

            if (dustSidos.size === 0) {
                addFinding(axes.air, 'WARN', 'DUST_ZONE_ABSENT', `airkorea-probe enabled but no dustForecast.sido present (expected ${city.expectedDustZone})`);
            } else if (!dustSidos.has(city.expectedDustZone) || dustSidos.size > 1) {
                addFinding(axes.air, 'FAIL', 'DUST_ZONE_MISMATCH', `Expected dustForecast.sido='${city.expectedDustZone}', got ${Array.from(dustSidos).join(', ')}`);
            }
        }
    }

    // ------------------------------------------------------------------
    // Axis 7: Life index (ultrv, fsn), sunrise/sunset, ranked summary, narrative
    // ------------------------------------------------------------------
    if (midData && Array.isArray(midData.dailyData)) {
        const todayKstMs = parseKstTimestamp(toKstDateString(nowMs));
        const byOffset = new Map();
        for (const row of midData.dailyData) {
            if (!row || typeof row !== 'object') {
                continue;
            }
            let offset = isFiniteNumber(row.fromToday) ? row.fromToday : NaN;
            if (!Number.isFinite(offset) && row.date) {
                const rowDayMs = parseKstTimestamp(String(row.date).replace(/[-./]/g, ''));
                if (Number.isFinite(rowDayMs) && Number.isFinite(todayKstMs)) {
                    offset = Math.round((rowDayMs - todayKstMs) / (24 * HOUR_MS));
                }
            }
            if (Number.isFinite(offset)) {
                byOffset.set(offset, row);
            }
        }

        // ultrv on D0..D+2 (>= 0)
        for (let d = 0; d <= 2; d++) {
            const row = byOffset.get(d);
            if (!row || !isFiniteNumber(row.ultrv) || row.ultrv < 0) {
                addFinding(axes.extras, 'FAIL', 'ULTRV_INVALID', `D+${d} missing or invalid ultrv: ${row ? JSON.stringify(row.ultrv) : 'missing row'}`);
            }
        }

        // fsn when present: 0..100 AND fsnGrade must be integer 0..3; sunrise < sunset
        let d0RiseSetOk = false;
        for (const [offset, row] of byOffset.entries()) {
            if (row.fsn !== undefined && row.fsn !== null) {
                if (!isFiniteNumber(row.fsn) || row.fsn < 0 || row.fsn > 100) {
                    addFinding(axes.extras, 'FAIL', 'FSN_INVALID', `D${offset >= 0 ? '+' : ''}${offset} fsn out of 0..100: ${row.fsn}`);
                }
                if (!Number.isInteger(row.fsnGrade) || row.fsnGrade < 0 || row.fsnGrade > 3) {
                    addFinding(axes.extras, 'FAIL', 'FSN_GRADE_INVALID', `D${offset >= 0 ? '+' : ''}${offset} fsn present without valid integer fsnGrade in 0..3: ${JSON.stringify(row.fsnGrade)}`);
                }
            }
            if (row.sunrise !== undefined || row.sunset !== undefined) {
                const riseMs = parseKstTimestamp(row.sunrise);
                const setMs = parseKstTimestamp(row.sunset);
                if (!Number.isFinite(riseMs) || !Number.isFinite(setMs) || riseMs >= setMs) {
                    addFinding(axes.extras, 'FAIL', 'SUNRISE_SUNSET_INVALID', `D${offset >= 0 ? '+' : ''}${offset} invalid sunrise/sunset (${row.sunrise} / ${row.sunset})`);
                } else if (offset === 0) {
                    d0RiseSetOk = true;
                }
            }
        }
        if (!d0RiseSetOk) {
            addFinding(axes.extras, 'FAIL', 'SUNRISE_SUNSET_MISSING', 'D0 missing valid sunrise < sunset');
        }
    }

    // Ranked summary: summary1st / summary2nd + Meta
    if (current) {
        const has1stText = typeof current.summary1st === 'string' && current.summary1st.trim().length > 0;
        const has1stMeta = current.summary1stMeta !== undefined && current.summary1stMeta !== null;
        const has2ndText = typeof current.summary2nd === 'string' && current.summary2nd.trim().length > 0;
        const has2ndMeta = current.summary2ndMeta !== undefined && current.summary2ndMeta !== null;

        if (!has1stText && !has1stMeta && !has2ndText && !has2ndMeta) {
            addFinding(axes.extras, 'WARN', 'SUMMARY_ABSENT', 'Both summary1st and summary2nd are absent');
        }
        if (has1stText !== has1stMeta) {
            addFinding(axes.extras, 'FAIL', 'SUMMARY1ST_PAIR', 'summary1st and summary1stMeta must appear together');
        }
        if (has2ndText !== has2ndMeta) {
            addFinding(axes.extras, 'FAIL', 'SUMMARY2ND_PAIR', 'summary2nd and summary2ndMeta must appear together');
        }
        if ((has2ndText || has2ndMeta) && !(has1stText && has1stMeta)) {
            addFinding(axes.extras, 'FAIL', 'SUMMARY2ND_WITHOUT_1ST', 'summary2nd present without summary1st');
        }
        for (const [label, meta] of [['summary1stMeta', current.summary1stMeta], ['summary2ndMeta', current.summary2ndMeta]]) {
            if (!meta) {
                continue;
            }
            if (typeof meta !== 'object') {
                addFinding(axes.extras, 'FAIL', 'SUMMARY_META_INVALID', `${label} is not an object`);
                continue;
            }
            if (!VALID_RANKED_KINDS.has(meta.kind)) {
                addFinding(axes.extras, 'FAIL', 'SUMMARY_META_KIND', `${label}.kind invalid: ${JSON.stringify(meta.kind)}`);
            }
            if (typeof meta.id !== 'string' || !meta.id.trim()) {
                addFinding(axes.extras, 'FAIL', 'SUMMARY_META_ID', `${label}.id missing or empty`);
            }
            if (!isFiniteNumber(meta.validFrom) || !isFiniteNumber(meta.expiresAt) || meta.validFrom >= meta.expiresAt) {
                addFinding(axes.extras, 'FAIL', 'SUMMARY_META_WINDOW', `${label} requires validFrom < expiresAt`);
            }
        }
    }

    // Forecast narrative stationId
    if (city && city.expectedNarrativeStationId !== undefined && city.expectedNarrativeStationId !== null) {
        if (!body.forecastNarrative) {
            addFinding(axes.extras, 'WARN', 'NARRATIVE_MISSING', `forecastNarrative absent (expected stationId=${city.expectedNarrativeStationId})`);
        } else if (Number(body.forecastNarrative.stationId) !== Number(city.expectedNarrativeStationId)) {
            addFinding(axes.extras, 'FAIL', 'NARRATIVE_STATION_MISMATCH', `forecastNarrative.stationId=${body.forecastNarrative.stationId} !== expected ${city.expectedNarrativeStationId}`);
        }
    }

    return finalizeCityResult(city, axes, midTempSignature, resp.latencyMs, resp.rawBytes);
}

function finalizeCityResult(city, axes, midTempSignature, latencyMs, rawBytes) {
    let status = 'PASS';
    for (const axis of Object.values(axes)) {
        if (axis.status === 'FAIL') {
            status = 'FAIL';
            break;
        }
        if (axis.status === 'WARN') {
            status = 'WARN';
        }
    }
    return {
        stnId: city ? city.stnId : null,
        name: city ? city.name : 'unknown',
        region: city ? city.region : null,
        city: city ? city.city : null,
        expectedMidTemp: city ? city.expectedMidTemp : null,
        status,
        latencyMs,
        rawBytes,
        midTempSignature,
        axes
    };
}

/**
 * Axis 5: Cross-city 6-day (+5..+10d) temperature hash collision check.
 * - Only compares cities with a complete, valid 6-day signature (excluding truncated cities).
 * - If 0 cities qualify (e.g. 00-06 KST +9d horizon), returns status 'NOT_RUN'.
 * - Pairs/groups sharing an identical 6-day signature across different expectedMidTemp -> 'WARN'.
 */
function detectCrossCityCollisions(cityResults) {
    const eligible = (Array.isArray(cityResults) ? cityResults : []).filter(
        r => r && typeof r.midTempSignature === 'string' && r.midTempSignature.length > 0
    );
    if (eligible.length === 0) {
        return {
            status: 'NOT_RUN',
            eligibleCount: 0,
            collisions: [],
            reason: 'No eligible cities with complete +5..+10d temperature forecast'
        };
    }

    const bySig = new Map();
    for (const r of eligible) {
        if (!bySig.has(r.midTempSignature)) {
            bySig.set(r.midTempSignature, []);
        }
        bySig.get(r.midTempSignature).push(r);
    }

    const collisions = [];
    for (const [signature, group] of bySig.entries()) {
        if (group.length < 2) {
            continue;
        }
        const midTemps = Array.from(new Set(group.map(r => r.expectedMidTemp).filter(Boolean))).sort();
        if (midTemps.length > 1) {
            collisions.push({
                signature,
                midTemps,
                cities: group.map(r => ({
                    stnId: r.stnId,
                    name: r.name,
                    expectedMidTemp: r.expectedMidTemp
                }))
            });
        }
    }

    return {
        status: collisions.length > 0 ? 'WARN' : 'PASS',
        eligibleCount: eligible.length,
        collisions
    };
}

/**
 * Summarize a verification run into structured JSON and Markdown-ready totals.
 * Supports both summarizeRun(results, collisionReport, meta) and summarizeRun(results, meta).
 */
function summarizeRun(cityResults, collisionReportOrMeta, metaArg) {
    const results = Array.isArray(cityResults) ? cityResults : [];
    let collisionReport = null;
    let meta = metaArg || {};

    if (collisionReportOrMeta && typeof collisionReportOrMeta === 'object') {
        const isCollisionObj = Object.prototype.hasOwnProperty.call(collisionReportOrMeta, 'collisions') &&
            Object.prototype.hasOwnProperty.call(collisionReportOrMeta, 'eligibleCount');
        if (isCollisionObj) {
            collisionReport = collisionReportOrMeta;
        } else if (!metaArg) {
            meta = collisionReportOrMeta;
        }
    }

    const counts = {total: results.length, pass: 0, warn: 0, fail: 0};
    for (const r of results) {
        if (r.status === 'FAIL') counts.fail++;
        else if (r.status === 'WARN') counts.warn++;
        else counts.pass++;
    }
    const collision = collisionReport || detectCrossCityCollisions(results);
    let overallStatus = 'PASS';
    if (counts.fail > 0) {
        overallStatus = 'FAIL';
    } else if (counts.warn > 0 || collision.status === 'WARN') {
        overallStatus = 'WARN';
    }
    return {
        meta: Object.assign({
            generatedAt: meta.generatedAt || new Date().toISOString()
        }, meta),
        overallStatus,
        counts,
        crossCityCollisions: collision,
        cities: results
    };
}

function formatSummaryMarkdown(summary) {
    const lines = [];
    lines.push('# 97-City KMA Verification Summary');
    lines.push('');
    lines.push(`- **Overall Status**: \`${summary.overallStatus}\``);
    lines.push(`- **Tier**: \`${summary.meta.tier || 'custom'}\``);
    lines.push(`- **Base URL**: \`${summary.meta.baseUrl || ''}\``);
    lines.push(`- **Generated At**: ${summary.meta.generatedAt}`);
    lines.push(`- **Cities**: ${summary.counts.total} total — ${summary.counts.pass} PASS, ${summary.counts.warn} WARN, ${summary.counts.fail} FAIL`);
    lines.push(`- **Cross-City 6-Day Collision**: \`${summary.crossCityCollisions.status}\` (eligible=${summary.crossCityCollisions.eligibleCount}, collisions=${summary.crossCityCollisions.collisions.length})`);
    lines.push('');

    if (summary.crossCityCollisions.collisions.length > 0) {
        lines.push('## Cross-City 6-Day Temperature Collisions (WARN)');
        lines.push('');
        for (const col of summary.crossCityCollisions.collisions) {
            const names = col.cities.map(c => `${c.name}(${c.expectedMidTemp})`).join(', ');
            lines.push(`- Zones [${col.midTemps.join(', ')}]: ${names}`);
        }
        lines.push('');
    }

    const nonPass = summary.cities.filter(c => c.status !== 'PASS');
    if (nonPass.length > 0) {
        lines.push('## Non-PASS Cities');
        lines.push('');
        lines.push('| stnId | Name | Status | Latency (ms) | Findings |');
        lines.push('| --- | --- | --- | ---: | --- |');
        for (const c of nonPass) {
            const findings = [];
            for (const [axisName, axis] of Object.entries(c.axes)) {
                for (const f of axis.findings) {
                    findings.push(`[${axisName}:${f.level}] ${f.code}: ${f.message}`);
                }
            }
            lines.push(`| ${c.stnId || 'reg'} | ${c.name} | ${c.status} | ${c.latencyMs} | ${findings.join('; ').replace(/\|/g, '/')} |`);
        }
        lines.push('');
    }

    return lines.join('\n');
}

// ------------------------------------------------------------------
// HTTP client (Node 16+ built-in http/https, no global fetch)
// ------------------------------------------------------------------
function httpGetJson(urlString, timeoutMs) {
    return new Promise((resolve, reject) => {
        let parsed;
        try {
            parsed = validateRequestUrl(urlString);
        } catch (err) {
            return reject(err);
        }

        const deadlineMs = timeoutMs || 15000;
        const transport = parsed.protocol === 'https:' ? https : http;
        const start = Date.now();
        let settled = false;
        let deadlineTimer = null;

        function finish(result) {
            if (settled) {
                return;
            }
            settled = true;
            if (deadlineTimer) {
                clearTimeout(deadlineTimer);
                deadlineTimer = null;
            }
            resolve(result);
        }

        const req = transport.request({
            protocol: parsed.protocol,
            hostname: parsed.hostname,
            port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
            path: parsed.pathname + parsed.search,
            method: 'GET',
            headers: {
                'Accept': 'application/json',
                'Accept-Language': 'ko-KR,ko;q=0.9',
                'User-Agent': 'TodayWeather-Verify97/1.0'
            },
            timeout: deadlineMs
        }, res => {
            const chunks = [];
            res.on('data', chunk => chunks.push(chunk));
            res.on('aborted', () => {
                finish({
                    statusCode: res.statusCode || 0,
                    rawBytes: Buffer.concat(chunks).length,
                    latencyMs: Date.now() - start,
                    body: null,
                    error: 'Response aborted mid-body'
                });
            });
            res.on('error', err => {
                finish({
                    statusCode: res.statusCode || 0,
                    rawBytes: Buffer.concat(chunks).length,
                    latencyMs: Date.now() - start,
                    body: null,
                    error: 'Response stream error: ' + (err && err.message ? err.message : String(err))
                });
            });
            res.on('close', () => {
                if (!res.complete) {
                    finish({
                        statusCode: res.statusCode || 0,
                        rawBytes: Buffer.concat(chunks).length,
                        latencyMs: Date.now() - start,
                        body: null,
                        error: 'Response closed before completion'
                    });
                }
            });
            res.on('end', () => {
                const buf = Buffer.concat(chunks);
                if (!res.complete) {
                    finish({
                        statusCode: res.statusCode || 0,
                        rawBytes: buf.length,
                        latencyMs: Date.now() - start,
                        body: null,
                        error: 'Response ended before completion'
                    });
                    return;
                }
                let body = null;
                let parseError = null;
                try {
                    body = JSON.parse(buf.toString('utf8'));
                } catch (err) {
                    body = null;
                    parseError = 'Invalid JSON body: ' + err.message;
                }
                finish({
                    statusCode: res.statusCode || 0,
                    rawBytes: buf.length,
                    latencyMs: Date.now() - start,
                    body,
                    error: parseError
                });
            });
        });

        deadlineTimer = setTimeout(() => {
            req.destroy();
            finish({
                statusCode: 0,
                rawBytes: 0,
                latencyMs: Date.now() - start,
                body: null,
                error: `Overall request deadline exceeded (${deadlineMs}ms)`
            });
        }, deadlineMs);
        if (typeof deadlineTimer.unref === 'function') {
            deadlineTimer.unref();
        }

        req.on('timeout', () => {
            req.destroy(new Error(`Request socket timed out after ${deadlineMs}ms`));
        });
        req.on('error', err => {
            finish({
                statusCode: 0,
                rawBytes: 0,
                latencyMs: Date.now() - start,
                body: null,
                error: err && err.message ? err.message : String(err)
            });
        });
        req.end();
    });
}

function buildCoordWeatherUrl(baseUrl, city, airForecastSource) {
    validateBaseUrl(baseUrl);
    const cleanBase = baseUrl.replace(/\/+$/, '');
    const params = new URLSearchParams(Object.assign({}, DEFAULT_UNITS, {
        airForecastSource: airForecastSource || 'kaq'
    }));
    const fullUrl = `${cleanBase}/weather/v000903/coord/${city.lat},${city.lon}?${params.toString()}`;
    validateRequestUrl(fullUrl);
    return fullUrl;
}

function printHelp() {
    console.log([
        'Usage: node scripts/verification/verify-97-cities.js [options]',
        '',
        'Options:',
        '  --tier <t1|t2>        Target set: t1 (14 representative cities) or t2 (all 97 KMA stations + 2 regression points). Default: t1',
        `  --base-url <url>      Base server URL. Default: ${DEFAULT_BASE_URL}`,
        '  --airkorea-probe      Also send an airForecastSource=airkorea request and verify dustForecast.sido matches manifest expectedDustZone',
        '  --concurrency <n>     Concurrent requests (1..8). Default: 4',
        '  --out <dir>           Output directory for summary.json and summary.md. Default: reports/97-city-audit/<timestamp>',
        '  --manifest <path>     Override manifest JSON path',
        '  --help, -h            Show this help message'
    ].join('\n'));
}

function parseCliArgs(argv) {
    const args = {
        tier: 't1',
        baseUrl: DEFAULT_BASE_URL,
        airkoreaProbe: false,
        concurrency: 4,
        out: null,
        manifest: DEFAULT_MANIFEST_PATH,
        help: false
    };
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (a === '--help' || a === '-h') {
            args.help = true;
        } else if (a === '--tier' && argv[i + 1]) {
            args.tier = argv[++i].toLowerCase();
        } else if (a === '--base-url' && argv[i + 1]) {
            args.baseUrl = argv[++i];
        } else if (a === '--airkorea-probe') {
            args.airkoreaProbe = true;
        } else if (a === '--concurrency' && argv[i + 1]) {
            args.concurrency = Math.max(1, Math.min(8, Number(argv[++i]) || 4));
        } else if (a === '--out' && argv[i + 1]) {
            args.out = argv[++i];
        } else if (a === '--manifest' && argv[i + 1]) {
            args.manifest = argv[++i];
        } else {
            throw new Error('Unknown argument: ' + a);
        }
    }
    if (!args.help) {
        if (args.tier !== 't1' && args.tier !== 't2') {
            throw new Error('--tier must be t1 or t2, got: ' + args.tier);
        }
        validateBaseUrl(args.baseUrl);
    }
    return args;
}

async function runCli(argv, cliOpts) {
    const args = parseCliArgs(argv);
    if (args.help) {
        printHelp();
        return 0;
    }
    const runNow = (cliOpts && cliOpts.now !== undefined) ? cliOpts.now : new Date();

    const manifest = loadManifest(args.manifest);
    const targets = args.tier === 't1'
        ? manifest.cities.filter(c => c.tier1)
        : manifest.cities.slice();

    const runStamp = new Date().toISOString().replace(/[:.]/g, '-');
    const outDir = path.resolve(args.out || path.join('reports/97-city-audit', runStamp));
    fs.mkdirSync(outDir, {recursive: true});

    const results = new Array(targets.length);
    let cursor = 0;

    async function worker() {
        while (cursor < targets.length) {
            const idx = cursor++;
            const city = targets[idx];
            const url = buildCoordWeatherUrl(args.baseUrl, city, 'kaq');
            const resp = await httpGetJson(url, 15000);
            const validateOpts = {
                now: runNow,
                expectedUnits: DEFAULT_UNITS,
                airkoreaProbe: args.airkoreaProbe
            };
            if (args.airkoreaProbe) {
                const probeUrl = buildCoordWeatherUrl(args.baseUrl, city, 'airkorea');
                const probeResp = await httpGetJson(probeUrl, 15000);
                if (probeResp.error || probeResp.statusCode !== 200 || !probeResp.body) {
                    validateOpts.airkoreaProbeError = probeResp.error || `HTTP ${probeResp.statusCode}`;
                } else {
                    validateOpts.airkoreaProbeBody = probeResp.body;
                }
            }
            results[idx] = validateCityResponse(city, resp, validateOpts);
        }
    }

    const workers = [];
    for (let i = 0; i < Math.min(args.concurrency, targets.length); i++) {
        workers.push(worker());
    }
    await Promise.all(workers);

    const collisionReport = detectCrossCityCollisions(results);
    const summary = summarizeRun(results, collisionReport, {
        tier: args.tier,
        baseUrl: args.baseUrl,
        airkoreaProbe: args.airkoreaProbe,
        outDir
    });

    fs.writeFileSync(path.join(outDir, 'summary.json'), JSON.stringify(summary, null, 2) + '\n', 'utf8');
    fs.writeFileSync(path.join(outDir, 'summary.md'), formatSummaryMarkdown(summary), 'utf8');

    console.log(
        `[verify-97-cities] tier=${args.tier} status=${summary.overallStatus} ` +
        `pass=${summary.counts.pass} warn=${summary.counts.warn} fail=${summary.counts.fail} ` +
        `collisions=${collisionReport.status} out=${outDir}`
    );

    return summary.overallStatus === 'FAIL' ? 1 : 0;
}

if (require.main === module) {
    runCli(process.argv.slice(2)).then(
        code => process.exit(code),
        err => {
            console.error('[verify-97-cities] Error:', err && err.message ? err.message : err);
            process.exit(2);
        }
    );
}

module.exports = {
    validateCityResponse,
    detectCrossCityCollisions,
    summarizeRun,
    parseKstTimestamp,
    loadManifest,
    validateRequestUrl,
    validateBaseUrl,
    buildCoordWeatherUrl,
    httpGetJson,
    parseCliArgs,
    runCli,
    formatSummaryMarkdown,
    DEFAULT_UNITS,
    VALID_RANKED_KINDS
};
