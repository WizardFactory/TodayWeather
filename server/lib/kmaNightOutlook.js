'use strict';

const forecast = require('./midForecastPolicy');
const {slotTime} = require('./kmaPrecipitationSummary');
const HOUR = 3600000;

// Never splice an older forecast into the newest cycle. A 3-hour product
// supports a point prediction, but cannot establish sustained overnight heat.
function nightOutlook(input, now, degrees, difference, symbol) {
    const midnight = forecast.timestamp(input.date + '0000');
    const hour = Math.floor((now - midnight) / HOUR);
    if (!(hour >= 0 && hour < 24) || (hour >= 6 && hour < 16) || !Array.isArray(input.dailyShort)) return null;
    const morning = midnight + (hour >= 16 ? 33 : 9) * HOUR;
    const next = midnight + (hour + 1) * HOUR;
    const slots = new Map();
    let issued = -Infinity;
    for (const row of input.dailyShort) {
        if (!row) continue;
        const issue = forecast.timestamp(row.pubDate);
        if (!(issue <= now && now < issue + 6 * HOUR) || issue < issued) continue;
        if (issue > issued) {
            slots.clear();
            issued = issue;
        }
        const at = slotTime(row.date, row.time);
        if (!(at >= next && at <= morning && at % HOUR === 0)) continue;
        const valid = forecast.temperature(row.t3h) && (!slots.has(at) || slots.get(at) === row.t3h);
        slots.set(at, valid ? row.t3h : null);
    }
    const hourly = [...slots.keys()].some(at => at % (3 * HOUR) !== 0);
    const step = hourly ? HOUR : 3 * HOUR;
    const start = Math.max(next, morning - 14 * HOUR); // 19:00 through 09:00 KST
    let low = Infinity;
    let atLow;
    for (let at = Math.ceil(start / step) * step; at <= morning; at += step) {
        const t = slots.get(at);
        if (!forecast.temperature(t)) return null;
        if (t < low) {
            low = t;
            atLow = at;
        }
    }
    const until = Math.min(next, issued + 6 * HOUR);
    const current = forecast.temperature(input.t1h) ? input.t1h : undefined;
    const opening = midnight + 18 * HOUR;
    let warmStart = current;
    if (hour >= 16 && hour < 18) {
        // A missing opening slot permits the 19:00–09:00 series. A present slot must qualify.
        warmStart = slots.has(opening) ? slots.get(opening) : low;
    } else if (hour === 18) {
        const observation = input.temperatureReadings &&
            input.temperatureReadings.find(({at}) => at >= opening && at <= now);
        warmStart = observation && observation.value;
    }
    if (hourly && forecast.temperature(warmStart) && warmStart >= 25 && low >= 25) {
        const min = Math.min(warmStart, low);
        if (hour >= 16 && hour < 19) return {text: '열대야 가능성, 최저 ' + degrees(min), until, key: 'tropical'};
        return {text: '아침까지 ' + degrees(min, Math.floor) + ' 이상 예상', until, key: 'warm'};
    }
    const drop = current - low;
    const cold = low <= -10;
    const freezing = current > 0 && low < 0;
    if (!cold && !freezing && !(drop >= 7)) return null;
    const clock = (atLow - midnight) / HOUR;
    const point = (clock >= 24 ? '내일 ' : '') + clock % 24 + '시 ' + degrees(low);
    let text = point + ' 예상';
    // Avoid a second comparison with a different reference temperature.
    if (!cold && !freezing && !(Number.isFinite(input.delta) && difference(input.delta))) {
        const detail = point + ', ' + difference(drop) + symbol + ' 하락';
        if (Array.from(detail).length <= 20) return {text: detail, until, key: 'point-' + atLow / HOUR};
    }
    return {text, until, key: 'point-' + atLow / HOUR, point: {date: forecast.date(atLow), low}};
}

module.exports = nightOutlook;
