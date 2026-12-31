/**
 * Visual Crossing Timeline body -> Dark Sky-format documents (#2585).
 * DsfController._parseData and the world merge/unit code keep their Dark Sky contract:
 * °F, mph, miles, hPa, in/h, humidity/cloud/probability as 0..1 fractions, English summaries.
 */

'use strict';

const HOUR_SEC = 3600;
const DAY_SEC = 86400;

function num(value) {
    return typeof value === 'number' && isFinite(value) ? value : undefined;
}

// 0 would become the -100 "missing" sentinel in DsfController._parseData; 0.01 °F shows as 0.0 °F / -17.8 °C.
function temperature(value) {
    const t = num(value);
    return t === 0 ? 0.01 : t;
}

function celsius(value) {
    if (Number.isFinite(value)) {
        return (value - 32) * (5 / 9);
    }
}

function fraction(percent) {
    const value = num(percent);
    return value === undefined ? undefined : value / 100;
}

/**
 * Dark Sky precipType from the Visual Crossing preciptype list.
 * @param {string[]|null} list e.g. ['rain'], ['rain', 'snow'], ['freezingrain']
 * @returns {string|undefined} 'rain', 'snow' or 'sleet'
 */
function precipType(list) {
    if (!Array.isArray(list) || list.length === 0) {
        return undefined;
    }
    const snow = list.indexOf('snow') >= 0;
    const icy = list.indexOf('freezingrain') >= 0 || list.indexOf('ice') >= 0;
    const rain = list.indexOf('rain') >= 0;
    if ((snow && (rain || icy)) || icy) {
        return 'sleet';
    }
    return snow ? 'snow' : rain ? 'rain' : undefined;
}

/**
 * English summary understood by ControllerWeatherDesc.makeWeatherType.
 * @param {Object} row Visual Crossing hour, day or currentConditions
 * @param {number} rate precipitation in inches per hour
 */
function summaryOf(row, rate) {
    const type = precipType(row.preciptype) || (row.icon === 'snow' ? 'snow' : 'rain');
    const observedWet = row.source !== 'fcst' && rate > 0;
    const wet = row.icon === 'rain' || row.icon === 'snow' || observedWet;
    if (wet && /thunder/i.test(row.conditions || '')) {
        return 'thundershowers';
    }
    if (wet) {
        if (rate <= 0 && row.source === 'fcst') {
            return type === 'sleet' ? 'light sleet' : 'possible light ' + type;
        }
        // 0.098 in/h = 2.5 mm/h, 0.3 in/h = 7.6 mm/h: the light/moderate/heavy rain bands.
        return rate < 0.098 ? 'light ' + type : rate < 0.3 ? type : 'heavy ' + type;
    }
    if (row.icon === 'fog' || (num(row.visibility) !== undefined && row.visibility < 0.62)) {
        return 'fog';
    }
    if (row.icon === 'wind') {
        return 'windy';
    }
    const cloud = num(row.cloudcover) || 0;
    return cloud <= 20 ? 'clear' : cloud <= 50 ? 'partly cloudy' : cloud <= 80 ? 'mostly cloudy' : 'overcast';
}

function iconOf(row, rate) {
    const type = precipType(row.preciptype);
    if (row.source !== 'fcst' && rate > 0) {
        return type || 'rain';
    }
    if ((row.icon === 'rain' || row.icon === 'snow') && type === 'sleet') {
        return 'sleet';
    }
    return row.icon;
}

/**
 * Dark Sky data point for a Visual Crossing hour or current conditions.
 * @param {Object} row
 * @param {number} [time] epoch seconds; defaults to row.datetimeEpoch
 */
function toDarkSkyHour(row, time) {
    const rate = num(row.precip) || 0;
    const point = {
        time: time === undefined ? row.datetimeEpoch : time,
        summary: summaryOf(row, rate),
        icon: iconOf(row, rate),
        precipIntensity: rate,
        precipProbability: fraction(row.precipprob),
        precipType: precipType(row.preciptype),
        temperature: temperature(row.temp),
        apparentTemperature: temperature(row.feelslike),
        humidity: fraction(row.humidity),
        windSpeed: num(row.windspeed),
        // 0 would become the -100 "missing" sentinel in DsfController._parseData; north is 360°.
        windBearing: num(row.winddir) === 0 ? 360 : num(row.winddir),
        visibility: num(row.visibility),
        cloudCover: fraction(row.cloudcover),
        pressure: num(row.pressure)
    };
    // Optional provider value: zero is valid; never coerce missing values to zero.
    if (num(row.uvindex) !== undefined && row.uvindex >= 0) {
        point.uvIndex = row.uvindex;
    }
    return point;
}

function toForecastHour(row, probabilityPeriodForHour) {
    const point = toDarkSkyHour(row);
    const atMs = Number.isSafeInteger(row.datetimeEpoch) ? row.datetimeEpoch * 1000 : NaN;
    if (!Number.isFinite(new Date(atMs).getTime())) {
        return point;
    }
    const details = {forecastAtMs: atMs};
    if (point.uvIndex !== undefined) {
        details.uvIndex = point.uvIndex;
    }
    const gust = num(row.windgust);
    if (gust !== undefined && gust >= 0) {
        details.windGustMps = Number((gust * 0.44704).toFixed(2));
    }
    const wbgt = num(row.wbgt);
    if (wbgt !== undefined) {
        details.wbgtC = Number(((wbgt - 32) * 5 / 9).toFixed(1));
    }
    const solarRadiation = num(row.solarradiation);
    if (solarRadiation !== undefined && solarRadiation >= 0) {
        details.solarRadiationWm2 = solarRadiation;
    }
    const solarEnergy = num(row.solarenergy);
    if (solarEnergy !== undefined && solarEnergy >= 0) {
        details.solarEnergyMjm2 = solarEnergy;
    }
    const severeRisk = num(row.severerisk);
    if (severeRisk !== undefined && severeRisk >= 0 && severeRisk <= 100) {
        details.severeRisk = severeRisk;
    }

    const temp = celsius(row.temp);
    const feelsLike = celsius(row.feelslike);
    if (temp !== undefined) {
        details.temperatureC = temp;
    }
    if (feelsLike !== undefined) {
        details.feelsLikeC = feelsLike;
    }

    // Visual Crossing Timeline hourly accumulations end at datetimeEpoch.
    const fromMs = atMs - HOUR_SEC * 1000;
    const amount = Number.isFinite(row.precip) && row.precip >= 0 ? row.precip * 25.4 : undefined;
    if (Number.isFinite(amount)) {
        details.precipAmountMm = amount;
    }
    // Timeline probability has no qualified interval in the current provider adapter.
    // An independent period can share the wire bounds only if it matches this hour.
    const probability = row.precipprob;
    if (probabilityPeriodForHour && Number.isFinite(probability) && probability >= 0 && probability <= 100) {
        const period = probabilityPeriodForHour(row);
        if (period && period.fromMs === fromMs && period.untilMs === atMs) {
            details.precipProbabilityPct = probability;
        }
    }
    if (details.precipAmountMm !== undefined || details.precipProbabilityPct !== undefined) {
        details.precipFromMs = fromMs;
        details.precipUntilMs = atMs;
    }
    point.details = details;
    return point;
}

function extreme(hours, field, pickMax) {
    let best;
    hours.forEach((hour) => {
        const value = num(hour[field]);
        if (value !== undefined && (best === undefined || (pickMax ? value > best.value : value < best.value))) {
            best = {value: value, time: hour.datetimeEpoch};
        }
    });
    return best || {};
}

/**
 * Dark Sky daily data point; times of extremes are taken from the day's hours.
 * @param {Object} day Visual Crossing day with hours
 * @param {number} time local midnight in epoch seconds
 */
function toDarkSkyDay(day, time) {
    const hours = day.hours || [];
    const total = num(day.precip) || 0;
    const wettest = extreme(hours, 'precip', true);
    const point = toDarkSkyHour(day, time);
    // Daily text uses the average hourly rate, as the hourly thresholds expect.
    point.summary = summaryOf(day, total / 24);
    point.icon = iconOf(day, total);
    point.precipIntensity = total / 24;
    point.precipIntensityMax = wettest.value === undefined ? 0 : wettest.value;
    point.precipIntensityMaxTime = wettest.time === undefined ? time : wettest.time;
    // null (not undefined) when the sun does not rise or set: no NaN dates, no Mongo defaults.
    point.sunriseTime = num(day.sunriseEpoch) === undefined ? null : day.sunriseEpoch;
    point.sunsetTime = num(day.sunsetEpoch) === undefined ? null : day.sunsetEpoch;
    point.moonPhase = num(day.moonphase);
    point.temperatureMax = temperature(day.tempmax);
    point.temperatureMaxTime = extreme(hours, 'temp', true).time;
    point.temperatureMin = temperature(day.tempmin);
    point.temperatureMinTime = extreme(hours, 'temp', false).time;
    point.apparentTemperatureMax = temperature(day.feelslikemax);
    point.apparentTemperatureMaxTime = extreme(hours, 'feelslike', true).time;
    point.apparentTemperatureMin = temperature(day.feelslikemin);
    point.apparentTemperatureMinTime = extreme(hours, 'feelslike', false).time;
    return point;
}

/**
 * UTC offset in hours at `nowSec`. The body's top-level tzoffset is the offset at the start of
 * the requested range, which differs after a daylight-saving change; each hour row carries its
 * local wall time and epoch, so the latest row at or before now gives the current offset.
 */
function offsetAt(vc, nowSec) {
    let best;
    (vc.days || []).forEach((day) => {
        (day.hours || []).forEach((hour) => {
            if (hour.datetimeEpoch <= nowSec && (!best || hour.datetimeEpoch > best.hour.datetimeEpoch)) {
                best = {day: day, hour: hour};
            }
        });
    });
    if (!best) {
        return vc.tzoffset;
    }
    return (Date.parse(best.day.datetime + 'T' + best.hour.datetime + 'Z') / 1000 - best.hour.datetimeEpoch) / HOUR_SEC;
}

function localDateString(epochSec, offsetHours) {
    return new Date((epochSec + offsetHours * HOUR_SEC) * 1000).toISOString().slice(0, 10);
}

/**
 * Split a Timeline body into the three DsfForecast record kinds.
 * Record times follow the local day of `now` at the UTC offset in effect at `now`, so
 * DsfController._findDataFromDB classifies them like the former Time Machine records.
 * @param {Object} vc Timeline body (unitGroup=us, include=days,hours,current)
 * @param {Date} now fetch time
 * @param {Function} [probabilityPeriodForHour] independently qualified UTC bounds in milliseconds
 * @returns {{timezone: string, offsetMin: number, yesterday: Object=, today: Object, current: Object}}
 */
function toDarkSkyDocs(vc, now, probabilityPeriodForHour) {
    const nowSec = Math.floor(now.getTime() / 1000);
    const offset = offsetAt(vc, nowSec);
    const todayStr = localDateString(nowSec, offset);
    const todayStart = Date.parse(todayStr + 'T00:00:00Z') / 1000 - offset * HOUR_SEC;
    const yesterdayStr = localDateString(todayStart - DAY_SEC, offset);
    const twoDaysAgoStr = localDateString(todayStart - 2 * DAY_SEC, offset);
    const days = vc.days || [];
    const todayIndex = days.findIndex((day) => day.datetime === todayStr);
    if (todayIndex < 0) {
        throw new Error('VC> response has no local today ' + todayStr + ' for ' + vc.timezone);
    }

    const make = (currently, hours, dailyPoints) => ({
        timezone: vc.timezone,
        offset: offset,
        currently: currently,
        hourly: {summary: '', data: hours.map(row => toForecastHour(row, probabilityPeriodForHour))},
        daily: {summary: '', data: dailyPoints}
    });
    const dayRecord = (day, start) => {
        const hours = day.hours || [];
        const first = hours.length > 0 ? toDarkSkyHour(hours[0], start) : toDarkSkyHour(day, start);
        // A daily maximum is not an observation at midnight.
        if (!hours.length) { delete first.uvIndex; }
        return make(first, hours, [toDarkSkyDay(day, start)]);
    };

    const docs = {timezone: vc.timezone, offsetMin: Math.round(offset * 60)};
    // The day before yesterday (range 'combined'): the hourly chart starts at yesterday 00:00 like the
    // domestic one, and the daily chart at the day before yesterday.
    const twoDaysAgo = days.find((day) => day.datetime === twoDaysAgoStr);
    if (twoDaysAgo) {
        docs.twoDaysAgo = dayRecord(twoDaysAgo, todayStart - 2 * DAY_SEC);
    }
    const yesterday = days.find((day) => day.datetime === yesterdayStr);
    if (yesterday) {
        docs.yesterday = dayRecord(yesterday, todayStart - DAY_SEC);
    }
    docs.today = dayRecord(days[todayIndex], todayStart);

    // Start of the current local hour: +5:30 or +5:45 zones start hours at :30 or :15 UTC.
    const offsetSec = Math.round(offset * HOUR_SEC);
    const hourStart = Math.floor((nowSec + offsetSec) / HOUR_SEC) * HOUR_SEC - offsetSec;
    const ahead = [];
    days.slice(todayIndex).forEach((day) => {
        (day.hours || []).forEach((hour) => {
            // Through the end of the day after tomorrow (its 24:00), like the domestic hourly forecast.
            if (hour.datetimeEpoch >= hourStart && hour.datetimeEpoch <= todayStart + 3 * DAY_SEC) {
                ahead.push(hour);
            }
        });
    });
    const dailyAhead = days.slice(todayIndex, todayIndex + 8).map((day, i) => toDarkSkyDay(day, todayStart + i * DAY_SEC));
    // Without currentConditions, the current local hour's row stands in.
    const current = vc.currentConditions || (ahead[0] && ahead[0].datetimeEpoch === hourStart ? ahead[0] : days[todayIndex]);
    // Records are keyed by time: a fetch at exactly local midnight must not replace today's record.
    const currentPoint = toDarkSkyHour(current, nowSec === todayStart ? nowSec + 1 : nowSec);
    if (current === days[todayIndex]) { delete currentPoint.uvIndex; }
    docs.current = make(currentPoint, ahead, dailyAhead);
    return docs;
}

module.exports = {
    toDarkSkyDocs: toDarkSkyDocs,
    toDarkSkyHour: toDarkSkyHour,
    toDarkSkyDay: toDarkSkyDay,
    precipType: precipType,
    summaryOf: summaryOf,
    offsetAt: offsetAt
};
