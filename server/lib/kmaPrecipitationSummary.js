'use strict';

const forecast = require('./midForecastPolicy');
const {precipitationTopics} = require('./solarTerms/summary');
const {periodForHour} = require('./kmaWeatherText');
const HOUR = 3600000;
const DAY = 24 * HOUR;
const hourlyFreshness = 3 * HOUR;
const shortFreshness = 6 * HOUR;
const familyPty = {rain: 1, sleet: 2, snow: 3};

function validPty(pty) {
    return Number.isInteger(pty) && pty >= 0 && pty <= 7;
}

function slotTime(date, time) {
    if (typeof date !== 'string' || !/^\d{8}$/.test(date) ||
        typeof time !== 'string' || !/^\d{4}$/.test(time)) return NaN;
    return time === '2400' ? forecast.timestamp(date + '0000') + DAY : forecast.timestamp(date + time);
}

function publicationTime(value) {
    return typeof value === 'string' && /^\d{12}$/.test(value) ?
        slotTime(value.slice(0, 8), value.slice(8)) : forecast.timestamp(value);
}

function putSlot(slots, at, pty) {
    const previous = slots.get(at);
    slots.set(at, validPty(pty) && (previous === undefined || previous === pty) ? pty : null);
}

function ordered(slots) {
    return Array.from(slots, ([at, pty]) => ({at, pty})).sort((a, b) => a.at - b.at);
}

function hourlySlots(input, now, limit) {
    const issued = publicationTime(input.shortestPublication);
    const until = issued + hourlyFreshness;
    const slots = new Map();
    const wetTimes = [];
    if (!(issued <= now && now < until)) return {slots, wetTimes, through: -Infinity, until};
    const nativeEnd = Math.floor(issued / HOUR) * HOUR + 6 * HOUR;
    let through = -Infinity;
    for (const slot of input.shortest || []) {
        // DB 1.0 stores the issue on the document and retains earlier rows.
        // Only its six native forecast hours are attributable to that issue.
        const sameIssue = slot.issue == null ? slot.at <= nativeEnd : publicationTime(slot.issue) === issued;
        if (sameIssue && slot.at > issued && slot.at <= limit && slot.at % HOUR === 0) {
            putSlot(slots, slot.at, slot.pty);
            if (validPty(slot.pty) && slot.pty > 0) wetTimes.push(slot.at);
            through = Math.max(through, slot.at);
        }
    }
    return {slots, wetTimes, through, until};
}

function shortSlots(rows, now, after, limit) {
    let issued = -Infinity;
    const eligible = [];
    for (const row of rows || []) {
        if (!row) continue;
        const at = slotTime(row.date, row.time);
        const pub = row.pubDate;
        const issue = (typeof pub === 'string' && /^\d{12}$/.test(pub)) ||
            (pub && typeof pub.getTime === 'function') ? publicationTime(pub) : NaN;
        if (!(at > issue && at % HOUR === 0 && issue <= now && now < issue + shortFreshness)) continue;
        if (validPty(row.pty)) issued = Math.max(issued, issue);
        eligible.push({at, issue, pty: row.pty});
    }
    const selected = eligible.filter(row => row.issue === issued);
    const cadence = selected.some(row => row.at % (3 * HOUR) !== 0) ? HOUR : 3 * HOUR;
    const slots = new Map();
    let firstPossibleWet = Infinity;
    for (const row of selected) {
        if (row.at > after && row.at <= limit) {
            putSlot(slots, row.at, row.pty);
            if (validPty(row.pty) && row.pty > 0) firstPossibleWet = Math.min(firstPossibleWet, row.at);
        }
    }
    return {rows: ordered(slots), firstPossibleWet, cadence, until: issued + shortFreshness};
}

function timeOf(at, today) {
    return {hour: Math.floor((at - today) / HOUR) % 24, tomorrow: at >= today + DAY};
}

function wetFamily(pty) {
    return precipitationTopics[pty];
}

function daylightCoverage(hourly, short, last, family, until) {
    if (last >= until) return {until: hourly.until};
    // A gap inside existing hourly data stays a gap even when short covers
    // some of the same hours.
    if (last !== hourly.through) return null;
    for (const row of short.rows) {
        if (row.at - last > short.cadence || wetFamily(row.pty) !== family) return null;
        if (row.at >= until) return {until: Math.min(hourly.until, short.until)};
        last = row.at;
    }
    return null;
}

// Unknown local state permits a dated forecast, never a claim about
// when precipitation begins, ends, or how long it has been falling.
function nextWetForecast(input, now) {
    const hourly = hourlySlots(input, now, now + 6 * HOUR);
    const at = Math.min(...hourly.wetTimes.filter(time => time > now));
    const pty = hourly.slots.get(at);
    if (!pty) return null;
    return {kind: 'forecast', pty, eventAt: at, at: timeOf(at, forecast.timestamp(input.date + '0000')),
        until: Math.min(at, hourly.until)};
}

function describe(input, now) {
    if (!validPty(input.pty)) return null;
    const today = forecast.timestamp(input.date + '0000');
    const hourStart = Math.floor(now / HOUR) * HOUR;
    const currentHour = timeOf(hourStart, today).hour;
    const limit = Math.max(now + 6 * HOUR, today + (currentHour >= 18 ? 33 : 22) * HOUR);
    const hourly = hourlySlots(input, now, limit);
    const {slots} = hourly;
    const future = ordered(slots).filter(row => row.at > now && row.pty > 0);
    const short = shortSlots(input.dailyShort, now, Math.max(hourly.through, now), limit);
    const distantWet = short.rows.find(row => row.pty > 0);
    const currentFamily = wetFamily(input.pty);

    function fact(kind, pty, at, until, extra) {
        return {...extra, kind, pty, eventAt: at, at: timeOf(at, today), until};
    }

    if (!currentFamily) {
        const firstPossible = Math.min(...hourly.wetTimes.filter(at => at >= hourStart));
        const firstWet = future[0];
        if (Number.isFinite(firstPossible)) {
            return firstWet && firstWet.at === firstPossible && slots.get(firstWet.at - HOUR) === 0 ?
                fact('start', firstWet.pty, firstWet.at, Math.min(firstWet.at, hourly.until)) : null;
        }
        if (distantWet && distantWet.at === short.firstPossibleWet) {
            return fact('period', distantWet.pty, distantWet.at, Math.min(distantWet.at, short.until));
        }
        return null;
    }

    const ongoing = fact('ongoing', input.pty, input.observedAt, Infinity);
    const pty = familyPty[currentFamily];
    const inCurrentHour = slots.get(hourStart);
    const contiguous = [];
    if (inCurrentHour === undefined || wetFamily(inCurrentHour) === currentFamily) {
        for (let at = hourStart + HOUR; validPty(slots.get(at)); at += HOUR) {
            contiguous.push({at, pty: slots.get(at)});
        }
    }
    const first = contiguous[0];
    if (!first || (inCurrentHour === undefined && !first.pty)) return ongoing;

    const firstDry = contiguous.find(row => row.pty === 0);
    const changed = contiguous.find(row => row.pty > 0 && wetFamily(row.pty) !== currentFamily);
    const resume = firstDry && contiguous.find(row => row.at > firstDry.at && row.pty > 0);
    const dryConfirmed = firstDry && slots.get(firstDry.at + HOUR) === 0;
    const possibleHourlyReturn = firstDry && hourly.wetTimes.some(at => at > firstDry.at);
    const last = contiguous[contiguous.length - 1].at;

    function twoPeriods(later, fromShort) {
        const before = {...timeOf(hourStart, today), pty};
        const earlierWet = contiguous.filter(row => row.at < later.at && wetFamily(row.pty) === currentFamily);
        if (currentHour >= 6 && currentHour <= 9 &&
            earlierWet.some(row => timeOf(row.at, today).hour === 10 && row.at < today + DAY)) {
            before.period = 'morning';
        }
        const after = timeOf(later.at, today);
        if (!after.tomorrow && (before.period || periodForHour(before.hour)) === periodForHour(after.hour)) return ongoing;
        const transition = firstDry && firstDry.at < later.at ? firstDry.at : later.at;
        const until = Math.min(transition, hourly.until, fromShort ? short.until : Infinity);
        return fact('period', later.pty, later.at, until, {
            first: before, firstEventAt: transition, again: wetFamily(later.pty) === currentFamily
        });
    }

    if (changed) return twoPeriods(changed, false);
    if (distantWet && dryConfirmed && !possibleHourlyReturn) {
        return twoPeriods(distantWet, true);
    }

    // Only adjacent, single-family wet/dry changes form one intermittent event.
    if (firstDry && !future.some(row => wetFamily(row.pty) !== currentFamily) &&
        !short.rows.some(row => row.pty > 0 && wetFamily(row.pty) !== currentFamily)) {
        let flips = 0;
        let wet = true;
        for (const row of contiguous) {
            if (Boolean(row.pty) !== wet) flips++;
            wet = Boolean(row.pty);
        }
        const until = Math.min(firstDry.at, hourly.until);
        if (flips >= 3) return fact('intermittent', pty, firstDry.at, until);
        if (resume && !dryConfirmed) return fact('pause', pty, firstDry.at, until, {resumeAt: resume.at});
        if (resume) return fact('resumption', pty, firstDry.at, until, {
            resumeAt: resume.at, resume: timeOf(resume.at, today)
        });
        if (dryConfirmed && !possibleHourlyReturn && !Number.isFinite(short.firstPossibleWet)) {
            return fact('end', pty, firstDry.at, Math.min(until, short.rows.length ? short.until : Infinity));
        }
    }

    const allDayCutoff = today + 9 * HOUR;
    if (now <= allDayCutoff && !firstDry) {
        const coverage = daylightCoverage(hourly, short, last, currentFamily, today + 21 * HOUR);
        // The exact cutoff still belongs to this fact at wire-second precision.
        if (coverage) return fact('allDay', pty, hourStart, Math.min(coverage.until, allDayCutoff + 1000));
    }
    return ongoing;
}

module.exports = {describe, nextWetForecast, slotTime};
