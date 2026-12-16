'use strict';

const WeatherDescription = require('../controllers/controller.weather.desc');
const {observation, observationKey} = require('./kmaWeatherText');
const {legacyKey} = require('./history/observations');
const history = require('./history/policy');
const forecast = require('./midForecastPolicy');
const {slotTime} = require('./kmaPrecipitationSummary');
const {precipitationTopics, weatherRisks} = require('./solarTerms/summary');

const MINUTE = 60000;
const FRESHNESS = 75 * MINUTE;
const MAX_GAP = 5 * MINUTE;
const MAX_DRY_INTERVAL = 15 * MINUTE;
const minutesByStationRead = new WeakMap();
const rain = new Set([13, 14, 15, 16, 18, 19, 20, 21, 22, 23, 24, 25, 26, 50, 51, 53, 65]);
const sleet = new Set([29, 30, 52, 64]);
const snow = new Set([32, 33, 34, 35, 36, 37, 38, 39, 42, 43, 44, 45, 46, 47, 54, 66]);
const visibility = new Set([4, 5, 6, 7, 8, 9, 10, 11]);
const ended = new Set([9, 17, 27, 28, 31, 40, 41, 57]);
const weatherPty = {rain: 1, sleet: 2, snow: 3};
const fogDescriptions = new Map([
    ['안개', {type: 6, text: '안개'}],
    ['안개변화없음', {type: 6, text: '안개 변화없음'}],
    ['안개변화무', {type: 6, text: '안개 변화없음'}],
    ['안개엷어짐', {type: 7, text: '안개 엷어짐'}],
    ['안개옅어짐', {type: 7, text: '안개 엷어짐'}],
    ['옅은안개', {type: 7, text: '옅은 안개'}],
    ['안개짙어짐', {type: 8, text: '안개 짙어짐'}],
    ['안개강해짐', {type: 8, text: '안개 짙어짐'}],
    ['짙은안개', {type: 8, text: '짙은 안개'}],
    ['안개끝', {type: 9, text: '안개 끝'}]
]);
const snowAliases = new Map([
    ['소낙눈/약', '약한소낙눈'], ['소낙눈/강', '강한소낙눈'],
    ['싸락눈/약', '약한싸락눈'], ['싸락눈/강', '강한싸락눈']
]);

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

function fogLabel(type, raw, fallback) {
    if (typeof fallback !== 'string' || !fallback.trim()) return fallback;
    const description = fogDescriptions.get(observationKey(raw));
    if (description && description.type === type) return description.text;
    // The legacy density code can also come from a non-trending report.
    if (type === 6) return '안개';
    if (type === 7) return '옅은 안개';
    if (type === 8) return '짙은 안개';
    return fallback;
}

function weatherState(raw) {
    if (typeof raw !== 'string' || !/[가-힣]/.test(raw)) return {};
    const key = observationKey(raw);
    const fog = fogDescriptions.get(key);
    const type = fog ? fog.type : WeatherDescription.makeWeatherType(raw);
    if (type < 0) return {};
    const canonical = snowAliases.get(key) || key;
    const snowPhrase = /^(약한|보통|강한)?(눈|소낙눈|싸락눈|눈보라|가루눈)(연속적|계속|단속적|단속)?$/.exec(canonical);
    const intensity = snowPhrase || /^(약한|보통|강한)(비|이슬비)(연속적|계속|단속적|단속)?$/.exec(key);
    const intermittent = /단속(?:적)?$/.test(key);
    let text = fog ? fog.text : observation(raw, 'ko');
    let snowBase;
    let snowDuration;
    if (intensity) {
        const [, strength, form, continuity] = intensity;
        const base = strength ? strength + ' ' + form : form;
        if (snowPhrase) {
            snowBase = base;
            if (continuity) snowDuration = intermittent ? 'intermittent' : 'continuous';
        }
        text = intermittent ? '가끔 ' + base : continuity ? base + ' 계속' : base;
    }
    const family = rain.has(type) ? 'rain' : sleet.has(type) ? 'sleet' : snow.has(type) ? 'snow' : undefined;
    const ice = type === 49 || type === 58;
    const sky = type <= 3 ? type + 1 : undefined;
    const wet = family || ice ? true : sky || type === 56 || [17, 27, 28, 31, 40, 41].includes(type) ? false : undefined;
    const strength = /^(약한|보통|강한)/.exec(canonical);
    return {type, text, family, wet, sky, intermittent, snowBase, snowDuration,
        strength: strength && strength[1], ended: ended.has(type)};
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
    const cloud = hourly.cloud;
    const cloudSky = Number.isFinite(cloud) && cloud >= 0 && cloud <= 10 ?
        (cloud <= 2 ? 1 : cloud <= 5 ? 2 : cloud <= 8 ? 3 : 4) : undefined;
    const city = {...weatherState(hourly.weather), at: cityTime(hourly), station: history.station(hourly.stnId), cloudSky};
    return {city, nearest: history.station(stn.nearStnId), district: district || [],
        minutes: minutesByStationRead.get(stn.cityMinAws) || [],
        local: stn.localMinAws && minuteState(stn.localMinAws)};
}

function contradicts(city, sample, allowDryMinute = false) {
    return (!allowDryMinute && city.wet !== undefined && sample.wet !== undefined && city.wet !== sample.wet) ||
        (city.family && sample.family && city.family !== sample.family) ||
        (city.sky && sample.sky && city.sky !== sample.sky) ||
        (city.strength && sample.strength && city.strength !== sample.strength) ||
        (city.snowDuration && sample.snowDuration && city.snowDuration !== sample.snowDuration) ||
        (visibility.has(city.type) && sample.type !== undefined && city.type !== sample.type && !sample.family) ||
        (city.type === 12 && sample.type !== undefined && sample.type !== 12 && !sample.family) ||
        sample.inconsistent;
}

function wetEvidence(city, samples, now) {
    if (!samples.length || !samples[samples.length - 1].wet || now - samples[samples.length - 1].at > MAX_GAP) return null;
    let last = city.at;
    let previous;
    let lastWet = city.at;
    let sawDry = false;
    let minimum = Infinity;
    let maximum = -Infinity;
    for (const sample of samples) {
        const shortDryAllowed = city.intermittent && sample.wet === false && !sample.ended;
        if (sample.at - last > MAX_GAP || (previous && sample.at === last && sample.wet !== previous.wet) ||
            (sample.wet !== true && !shortDryAllowed) || contradicts(city, sample, shortDryAllowed)) return null;
        if (sample.wet) {
            // The two wet readings bound the dry interval even when a sensor
            // only sampled the dry state after it began.
            if (previous && !previous.wet && sample.at - lastWet >= MAX_DRY_INTERVAL) return null;
            lastWet = sample.at;
        } else {
            sawDry = true;
        }
        if (sample.rolling !== undefined) {
            minimum = Math.min(minimum, sample.rolling);
            maximum = Math.max(maximum, sample.rolling);
        }
        last = sample.at;
        previous = sample;
    }
    const rollingChanged = maximum - minimum >= 1;
    if (sawDry && rollingChanged) return null;
    return {rollingOnly: rollingChanged};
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

function resolve(evidence, now, headerPty) {
    const {city, district, minutes, local} = evidence;
    const comparableAt = city.at <= now ? city.at : -Infinity;
    const fromCity = district.filter(row => row.at >= comparableAt);
    const sameStation = city.station ? minutes.filter(sample => sample.station === city.station) : [];
    const usable = sameStation.filter(sample => fresh(sample.at, now) && !sample.inconsistent);
    const intervening = sameStation.filter(sample => sample.at >= city.at && sample.at <= now)
        .sort((a, b) => a.at - b.at);
    const latestCityMinute = usable.reduce((at, sample) => Math.max(at, sample.at), -Infinity);
    const usableLocal = local && fresh(local.at, now) && !local.inconsistent;
    const localVeto = usableLocal && local.at > latestCityMinute && local.at > comparableAt;
    const comparables = localVeto ? [...fromCity, local] : fromCity;
    const recentCity = fresh(city.at, now) && city.station;
    const wetClaim = city.wet === true;
    const badMinuteTime = sameStation.some(sample => !Number.isFinite(sample.at) || sample.at > now);
    const series = wetClaim ? wetEvidence(city, intervening, now) : null;
    const corroborated = recentCity && !badMinuteTime && city.type !== undefined &&
        !comparables.some(sample => contradicts(city, sample)) &&
        (wetClaim ? Boolean(series) : !intervening.some(sample => contradicts(city, sample)));
    const rollingOnly = Boolean(corroborated && series && series.rollingOnly);
    const minuteCutoff = wetClaim ? latestCityMinute + MAX_GAP + 1000 : Infinity;
    const cityUntil = Math.min(city.at + FRESHNESS, minuteCutoff);
    const weather = corroborated && (!rollingOnly || weatherRisks.has(city.type)) ?
        {...city, observedOnly: rollingOnly, until: cityUntil} : null;

    // Use fresh measurements for fallback. The legacy merged PTY may still
    // reflect the rejected city label or a 20-minute OR after rain stopped.
    const real = (localVeto ? [...district, ...usable, local] : [...district, ...usable])
        .filter(sample => fresh(sample.at, now));
    // A visibility report can be corroborated without establishing wetness.
    const corroboratedWetState = corroborated && city.wet !== undefined;
    const remoteOnly = headerPty === 0 && evidence.nearest && city.station &&
        evidence.nearest !== city.station && !usableLocal && !corroboratedWetState;
    const fallback = remoteOnly ? district.filter(row => fresh(row.at, now)) :
        real.filter(sample => sample.at >= comparableAt);
    const wet = latestState(fallback, 'wet');
    // A blank hourly text cell can still have measured cloud cover. For sky
    // alone, an empty city record imposes no lower bound on real district data.
    const skyEvidence = recentCity && city.cloudSky ? [...real, {at: city.at, sky: city.cloudSky}] : real;
    const sky = latestState(skyEvidence, 'sky');
    const dryAt = fallback.reduce((at, sample) => sample.wet === false ? Math.max(at, sample.at) : at, -Infinity);
    const wetFamily = latestState(fallback.filter(sample => sample.wet === true &&
        sample.at > dryAt && sample.at >= wet.at - MAX_GAP && now < sample.at + MAX_GAP + 1000), 'family');
    const cityFamily = corroborated && city.family;
    const weatherSuppliesPty = cityFamily || (weather && wet.value === undefined && weather.wet === false);
    const pty = cityFamily ? weatherPty[cityFamily] :
        wet.value === false || (wet.value === undefined && weather && weather.wet === false) ? 0 :
            wet.value === true ? weatherPty[wetFamily.value] : undefined;
    // A binary sensor cannot keep a wet claim alive for the hourly TTL.
    const minuteWet = wet.value === true && !district.some(row => row.at === wet.at && row.wet);
    const wetCutoff = wet.at + (minuteWet ? MAX_GAP + 1000 : FRESHNESS);
    const untypedWet = wet.value === true && pty === undefined && now < wetCutoff;
    const familyCutoff = wetFamily.value ? wetFamily.at + MAX_GAP + 1000 : Infinity;
    const forecastOnly = untypedWet || (remoteOnly && !Number.isFinite(wet.at));
    return {weather, pty, untypedWet, forecastOnly, wetAt: wet.at,
        wetUntil: weatherSuppliesPty ? cityUntil : Math.min(wetCutoff, familyCutoff),
        sky: weather && weather.sky || sky.value,
        skyUntil: weather && weather.sky ? weather.until : sky.at + FRESHNESS};
}

module.exports = {FRESHNESS, minuteTime, cityTime, fresh, fogLabel, rememberMinutes, districtRows, capture, resolve};
