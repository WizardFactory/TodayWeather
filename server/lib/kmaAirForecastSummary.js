'use strict';

const UnitConverter = require('./unitConverter');
const forecast = require('./midForecastPolicy');
const history = require('./history/policy');

const HOUR = 3600000;
const AIR_FRESHNESS = 8 * HOUR;
const DAY_LOOKAHEAD = 6 * HOUR;
const NIGHT_LOOKAHEAD = 12 * HOUR;
const MAX_ROW_LENGTH = 20;
const CODES = ['pm25', 'pm10'];
const SOURCE_MAX_AGE = {airkorea: 9 * HOUR, kaq: 15 * HOUR};

function kstTime(value) {
    if (typeof value !== 'string') return NaN;
    const match = /^(\d{4})[-.](\d{2})[-.](\d{2})[ T.](\d{2}):(\d{2})$/.exec(value.trim());
    if (!match) return forecast.timestamp(value);
    const [, y, mo, d, h, mi] = match;
    const year = Number(y);
    const month = Number(mo);
    const day = Number(d);
    const hour = Number(h);
    const minute = Number(mi);
    if (month < 1 || month > 12 || day < 1 || day > 31 || minute < 0 || minute > 59) return NaN;
    if (hour === 24 && minute === 0) {
        const base = Date.UTC(year, month - 1, day, 0, 0) - 9 * HOUR;
        const check = new Date(base + 9 * HOUR);
        if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) {
            return NaN;
        }
        return base + 24 * HOUR;
    }
    if (hour < 0 || hour > 23) return NaN;
    const ms = Date.UTC(year, month - 1, day, hour, minute) - 9 * HOUR;
    const check = new Date(ms + 9 * HOUR);
    if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) {
        return NaN;
    }
    return ms;
}

function capture(airInfoList) {
    const info = Array.isArray(airInfoList) ? airInfoList[0] : null;
    if (!info || !info.pollutants) return null;
    const source = info.forecastSource;
    const stationName = typeof info.forecastStationName === 'string' ? info.forecastStationName.trim() : '';
    if (!SOURCE_MAX_AGE[source] || !stationName) return null;
    const rows = [];
    function pushRow(code, row) {
        if (!row || row.pubDate == null) return;
        const at = kstTime(row.date);
        const pubAt = kstTime(row.pubDate);
        const val = forecast.number(row.val);
        if (!Number.isFinite(at) || !Number.isFinite(pubAt) || !(val >= 0) ||
            !Number.isInteger(row.grade) || row.grade < 1 || row.grade > 6) return;
        rows.push({code, at, pubAt, val, grade: row.grade});
    }
    for (const code of CODES) {
        const hourly = info.pollutants[code] && info.pollutants[code].hourly;
        if (!Array.isArray(hourly)) continue;
        for (const row of hourly) {
            pushRow(code, row);
            if (row && Array.isArray(row._altForecasts)) {
                for (const alt of row._altForecasts) pushRow(code, alt);
            }
        }
    }
    return rows.length ? {source, stationName, rows} : null;
}

function latestSeries(rows, code, maxGrade, maxAge, now) {
    let issued = -Infinity;
    const slots = new Map();
    for (const row of rows) {
        if (!row || row.code !== code || !Number.isInteger(row.grade) || row.grade < 1 || row.grade > maxGrade) continue;
        if (row.val != null && !(forecast.number(row.val) >= 0)) continue;
        if (!Number.isFinite(row.at) || row.at % HOUR !== 0) continue;
        if (!Number.isFinite(row.pubAt) || !(row.pubAt <= now && now < row.pubAt + maxAge)) continue;
        if (row.pubAt < issued) continue;
        if (row.pubAt > issued) {
            slots.clear();
            issued = row.pubAt;
        }
        const valid = !slots.has(row.at) || slots.get(row.at) === row.grade;
        slots.set(row.at, valid ? row.grade : null);
    }
    return Number.isFinite(issued) ? {issued, slots} : null;
}

function lookaheadEnd(midnight, now) {
    const hour = Math.floor((now - midnight) / HOUR);
    if (hour >= 18) return Math.min(now + NIGHT_LOOKAHEAD, midnight + 33 * HOUR);
    if (hour < 6) return Math.max(now + DAY_LOOKAHEAD, midnight + 9 * HOUR);
    return now + DAY_LOOKAHEAD;
}

function findOnset(series, targetGrade, observedAt, currentGrade, now, endAt) {
    const times = [...series.slots.keys()].filter(at => at > now && at <= endAt).sort((a, b) => a - b);
    for (const at of times) {
        const g1 = series.slots.get(at);
        const g2 = series.slots.get(at + HOUR);
        if (!Number.isInteger(g1) || g1 < targetGrade || !Number.isInteger(g2) || g2 < targetGrade) continue;
        const prev = at - HOUR;
        if (series.slots.has(prev)) {
            const g0 = series.slots.get(prev);
            if (!Number.isInteger(g0) || g0 >= targetGrade) continue;
        } else if (!(prev === observedAt && Number.isInteger(currentGrade) && currentGrade < targetGrade)) {
            continue;
        }
        return at;
    }
    return null;
}

function select(airForecast, air, currentFact, scale, date, now, res) {
    if (!airForecast || !air || !SOURCE_MAX_AGE[airForecast.source] ||
        typeof airForecast.stationName !== 'string' || !airForecast.stationName.trim() ||
        !Array.isArray(airForecast.rows) || !airForecast.rows.length) return null;

    const koreaScale = scale === 'airkorea' || scale === 'airkorea_who';
    if (!koreaScale && scale !== 'airnow' && scale !== 'aqicn') return null;

    const observedAt = kstTime(air.dataTime);
    const observedUntil = observedAt + AIR_FRESHNESS;
    if (!Number.isFinite(observedAt) || !(observedAt <= now && now < observedUntil)) return null;

    const midnight = forecast.timestamp(date + '0000');
    if (!Number.isFinite(midnight)) return null;

    const bad = koreaScale ? 3 : 4;
    const max = koreaScale ? 4 : 6;
    const maxAge = SOURCE_MAX_AGE[airForecast.source];
    const endAt = lookaheadEnd(midnight, now);
    const forecastStation = airForecast.stationName.trim();
    const primaryStation = typeof air.stationName === 'string' ? air.stationName.trim() : '';

    function stationProven(code) {
        const specific = typeof air[code + 'StationName'] === 'string' ? air[code + 'StationName'].trim() : '';
        const obsStation = specific || primaryStation;
        return Boolean(obsStation && obsStation === forecastStation && (!specific || specific === primaryStation));
    }

    if (currentFact) {
        const code = currentFact.key;
        if (!CODES.includes(code) || !Number.isInteger(currentFact.grade) || currentFact.grade >= max) return null;
        if (!stationProven(code)) return null;
        const series = latestSeries(airForecast.rows, code, max, maxAge, now);
        if (!series) return null;
        const base = currentFact.render();
        for (let targetGrade = max; targetGrade > currentFact.grade; targetGrade--) {
            const onsetAt = findOnset(series, targetGrade, observedAt, currentFact.grade, now, endAt);
            if (onsetAt == null) continue;
            const clock = (onsetAt - midnight) / HOUR;
            if (!(clock >= 0 && clock < 48)) continue;
            const nextLabel = (clock >= 24 ? '내일 ' : '') + (clock % 24) + '시 ' +
                UnitConverter.airGrade2Str(scale, targetGrade, res);
            const text = base + ', ' + nextLabel;
            if (Array.from(text).length > MAX_ROW_LENGTH) continue;
            return {
                ...currentFact,
                key: code + '-forecast-' + targetGrade + '-' + history.key(onsetAt),
                compound: true,
                until: Math.min(currentFact.until, onsetAt, series.issued + maxAge, observedUntil),
                render: () => text
            };
        }
        return null;
    }

    const candidates = [];
    for (const code of CODES) {
        const currentGrade = air[code + 'Grade'];
        const currentValue = forecast.number(air[code + 'Value']);
        if (!Number.isInteger(currentGrade) || currentGrade < 1 || currentGrade >= bad || !(currentValue >= 0)) continue;
        const series = latestSeries(airForecast.rows, code, max, maxAge, now);
        if (!series) continue;
        const provenObservedAt = stationProven(code) ? observedAt : NaN;
        for (let targetGrade = max; targetGrade >= bad; targetGrade--) {
            const onsetAt = findOnset(series, targetGrade, provenObservedAt, currentGrade, now, endAt);
            if (onsetAt == null) continue;
            candidates.push({
                code, targetGrade, onsetAt,
                until: Math.min(onsetAt, series.issued + maxAge, observedUntil)
            });
            break;
        }
    }
    candidates.sort((a, b) => b.targetGrade - a.targetGrade ||
        a.onsetAt - b.onsetAt || CODES.indexOf(a.code) - CODES.indexOf(b.code));

    for (const pick of candidates) {
        const clock = (pick.onsetAt - midnight) / HOUR;
        if (!(clock >= 0 && clock < 48)) continue;
        const text = (clock >= 24 ? '내일 ' : '') + (clock % 24) + '시부터 ' +
            res.__('LOC_' + pick.code.toUpperCase()) + ' ' +
            UnitConverter.airGrade2Str(scale, pick.targetGrade, res);
        if (Array.from(text).length > MAX_ROW_LENGTH) continue;
        return {
            kind: 'air', topic: 'air',
            key: 'forecast-' + pick.code + '-' + pick.targetGrade + '-' + history.key(pick.onsetAt),
            priority: pick.targetGrade > bad ? 4.5 : 3.5,
            seasonal: 'pm',
            noSkyComplement: true,
            until: pick.until,
            render: () => text
        };
    }
    return null;
}

module.exports = {kstTime, capture, select};
