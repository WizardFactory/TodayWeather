'use strict';

const WeatherDescription = require('../controllers/controller.weather.desc');
const {observation, observationKey} = require('./kmaWeatherText');
const {legacyKey} = require('./history/observations');
const history = require('./history/policy');
const forecast = require('./midForecastPolicy');
const {slotTime} = require('./kmaPrecipitationSummary');
const {precipitationTopics} = require('./solarTerms/summary');

const MINUTE = 60000;
const FRESHNESS = 75 * MINUTE;
const MAX_GAP = 5 * MINUTE;
const minutesByStationRead = new WeakMap();
const rain = new Set([13, 14, 15, 16, 18, 19, 20, 21, 22, 23, 24, 25, 26, 50, 51, 53, 65]);
const sleet = new Set([29, 30, 52, 64]);
const snow = new Set([32, 33, 34, 35, 36, 37, 38, 39, 42, 43, 44, 45, 46, 47, 54, 66]);
const visibility = new Set([4, 5, 6, 7, 8, 9, 10, 11]);
const ended = new Set([9, 17, 27, 28, 31, 40, 41, 57]);
const weatherPty = {rain: 1, sleet: 2, snow: 3};

function minuteTime(value) {
    // The Mongo Date carries a KST wall clock in its UTC fields.
    if (value && typeof value.getTime === 'function' && Number.isFinite(value.getTime())) {
        const iso = new Date(value.getTime()).toISOString();
        if (iso.slice(16) !== ':00.000Z') return NaN;
        return forecast.timestamp(iso.slice(0, 16).replace(/[-T:]/g, ''));
    }
    const parts = typeof value === 'string' &&
        /^(\d{4})([-.])(\d{2})\2(\d{2})[ .](\d{2}):(\d{2})$/.exec(value);
    return parts ? slotTime(parts[1] + parts[3] + parts[4], parts[5] + parts[6]) : NaN;
}

function cityTime(hourly) {
    const date = hourly && hourly.date;
    return date && typeof date.getTime === 'function' ? forecast.timestamp(legacyKey(date)) : NaN;
}

function fresh(at, now) {
    return at <= now && now < at + FRESHNESS;
}

function weatherState(raw) {
    if (typeof raw !== 'string' || !/[가-힣]/.test(raw)) return {};
    const type = WeatherDescription.makeWeatherType(raw);
    if (type < 0) return {};
    const key = observationKey(raw);
    const intensity = /^(약한|보통|강한)(비|눈|이슬비)(연속적|계속|단속적|단속)?$/.exec(key);
    let text = observation(raw, 'ko');
    if (intensity) {
        const [, strength, form, continuity] = intensity;
        const base = strength + ' ' + form;
        text = /^단속/.test(continuity) ? '가끔 ' + base : continuity ? base + ' 계속' : base;
    }
    const family = rain.has(type) ? 'rain' : sleet.has(type) ? 'sleet' : snow.has(type) ? 'snow' : undefined;
    const ice = type === 49 || type === 58;
    const sky = type <= 3 ? type + 1 : undefined;
    const wet = family || ice ? true : sky || type === 56 || [17, 27, 28, 31, 40, 41].includes(type) ? false : undefined;
    return {type, text, family, wet, sky, strength: intensity && intensity[1], ended: ended.has(type)};
}

function minuteState(row) {
    const state = weatherState(row.weather);
    const rns = typeof row.rns === 'boolean' ? row.rns : undefined;
    return {...state, at: minuteTime(row.date), station: history.station(row.stnId),
        inconsistent: rns !== undefined && state.wet !== undefined && rns !== state.wet,
        wet: rns === undefined ? state.wet : rns,
        rolling: Number.isFinite(row.rs15m) && row.rs15m >= 0 ? row.rs15m : undefined};
}

function rememberMinutes(stationRead, rows) {
    minutesByStationRead.set(stationRead, rows.map(minuteState));
}

function districtRows(rows, current, now) {
    const result = [];
    for (const row of [...(rows || []), current]) {
        if (!row || row.overwrite) continue;
        const at = slotTime(row.date, row.time);
        if (!fresh(at, now)) continue;
        const validPty = Number.isInteger(row.pty) && row.pty >= 0 && row.pty <= 7;
        const sky = Number.isInteger(row.sky) && row.sky >= 1 && row.sky <= 4 ? row.sky : undefined;
        if (validPty || sky) result.push({at, sky,
            wet: validPty ? row.pty > 0 : undefined, family: precipitationTopics[row.pty], pty: validPty ? row.pty : undefined});
    }
    return result;
}

function capture(stn, district) {
    const hourly = stn.cityHourAws;
    // A supplied hourly row with missing provenance must still shadow any
    // weather text that the legacy station merge copied out of that row.
    if (!hourly) return null;
    const city = {...weatherState(hourly.weather), at: cityTime(hourly), station: history.station(hourly.stnId)};
    return {city, district: district || [], minutes: minutesByStationRead.get(stn.cityMinAws) || [],
        local: stn.localMinAws && minuteState(stn.localMinAws)};
}

function contradicts(city, sample) {
    return (city.wet !== undefined && sample.wet !== undefined && city.wet !== sample.wet) ||
        (city.family && sample.family && city.family !== sample.family) ||
        (city.sky && sample.sky && city.sky !== sample.sky) ||
        (city.strength && sample.strength && city.strength !== sample.strength) ||
        (visibility.has(city.type) && sample.type !== undefined && city.type !== sample.type && !sample.family) ||
        (city.type === 12 && sample.type !== undefined && sample.type !== 12 && !sample.family) ||
        sample.inconsistent;
}

function continuous(city, samples, now) {
    let last = city.at;
    let minimum = Infinity;
    let maximum = -Infinity;
    for (const sample of samples) {
        if (sample.at - last > MAX_GAP || sample.wet !== city.wet || contradicts(city, sample)) return false;
        if (sample.rolling !== undefined) {
            minimum = Math.min(minimum, sample.rolling);
            maximum = Math.max(maximum, sample.rolling);
        }
        last = sample.at;
    }
    return samples.length > 0 && now - last <= MAX_GAP && maximum - minimum < 1;
}

function latestState(states, field) {
    let at = -Infinity;
    let values = new Set();
    for (const state of states) {
        if (state[field] === undefined || state.at < at) continue;
        if (state.at > at) {
            at = state.at;
            values = new Set();
        }
        values.add(state[field]);
    }
    return {at, value: values.size === 1 ? values.values().next().value : undefined};
}

function resolve(evidence, now) {
    const {city, district, minutes, local} = evidence;
    const comparableAt = city.at <= now ? city.at : -Infinity;
    const fromCity = district.filter(row => row.at >= comparableAt);
    const sameStation = city.station ? minutes.filter(sample => sample.station === city.station) : [];
    const usable = sameStation.filter(sample => fresh(sample.at, now) && !sample.inconsistent);
    const intervening = sameStation.filter(sample => sample.at >= city.at && sample.at <= now)
        .sort((a, b) => a.at - b.at);
    const latestCityMinute = usable.reduce((at, sample) => Math.max(at, sample.at), -Infinity);
    const localVeto = local && local.at > latestCityMinute &&
        local.at > comparableAt && fresh(local.at, now) && !local.inconsistent;
    const comparables = localVeto ? [...fromCity, local] : fromCity;
    const recentCity = fresh(city.at, now) && city.station;
    const wetClaim = city.wet === true;
    const badMinuteTime = sameStation.some(sample => !Number.isFinite(sample.at) || sample.at > now);
    const corroborated = recentCity && !badMinuteTime && city.type !== undefined &&
        !comparables.some(sample => contradicts(city, sample)) &&
        !intervening.some(sample => contradicts(city, sample)) &&
        (!wetClaim || continuous(city, intervening, now));
    const minuteCutoff = wetClaim ? latestCityMinute + MAX_GAP + 1000 : Infinity;
    const weather = corroborated ? {...city, until: Math.min(city.at + FRESHNESS, minuteCutoff)} : null;

    // Use fresh measurements for fallback. The legacy merged PTY may still
    // reflect the rejected city label or a 20-minute OR after rain stopped.
    const real = localVeto ? [...district, ...usable, local] : [...district, ...usable];
    const fallback = real.filter(sample => sample.at >= comparableAt);
    const wet = latestState(fallback, 'wet');
    const sky = latestState(fallback, 'sky');
    const dryAt = fallback.reduce((at, sample) => sample.wet === false ? Math.max(at, sample.at) : at, -Infinity);
    const wetFamily = latestState(fallback.filter(sample => sample.wet === true &&
        sample.at > dryAt && sample.at >= wet.at - MAX_GAP), 'family');
    const weatherSuppliesPty = weather && (weather.family || (wet.value === undefined && weather.wet === false));
    const pty = weather && weather.family ? weatherPty[weather.family] :
        wet.value === false || (wet.value === undefined && weather && weather.wet === false) ? 0 :
            wet.value === true ? weatherPty[wetFamily.value] : undefined;
    const untypedWet = wet.value === true && pty === undefined;
    const familyCutoff = wetFamily.value ? wetFamily.at + MAX_GAP + 1000 : Infinity;
    return {weather, pty, untypedWet, wetAt: wet.at,
        wetUntil: weatherSuppliesPty ? weather.until : Math.min(wet.at + FRESHNESS, familyCutoff),
        sky: weather && weather.sky || sky.value,
        skyUntil: weather && weather.sky ? weather.until : sky.at + FRESHNESS};
}

module.exports = {FRESHNESS, minuteTime, cityTime, fresh, rememberMinutes, districtRows, capture, resolve};
