// Offline reference for daily exports. Inputs are synthetic in the test suite.
const APP = 'net.wizardfactory.todayweather';
const DAY_MS = 86_400_000;
const INACTIVITY_US = 30 * 60 * 1_000_000;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

const midnight = day => Date.parse(day + 'T00:00:00+09:00');
const kstDay = milliseconds => new Date(milliseconds + 9 * 3_600_000).toISOString().slice(0, 10);
const shiftDay = (day, offset) => kstDay(midnight(day) + offset * DAY_MS);
const positiveInteger = value => Number.isSafeInteger(value) && value > 0;
const flag = value => value === true || value === 1 ? 'positive' :
    value === false || value === 0 ? 'negative' : undefined;

function reduceValues(values, normalize) {
    if (!values.length) return 'missing';
    const distinct = new Set(values.map(normalize));
    return distinct.size === 1 && !distinct.has(undefined) ? distinct.values().next().value : 'malformed';
}

function valuesOf(params, ...keys) {
    return (params ?? []).filter(param => keys.includes(param.key)).map(({value}) =>
        value?.int_value ?? value?.string_value ?? value?.double_value ?? value?.float_value ?? value?.boolean_value);
}

function sessionField(params, key) {
    return reduceValues(valuesOf(params, key), value => positiveInteger(value) ? value : undefined);
}

function normalize(row) {
    const params = row.event_params;
    return {
        app: row.app_info?.id,
        version: row.app_info?.version,
        platform: row.platform,
        stream: row.stream_id,
        installation: row.user_pseudo_id,
        name: row.event_name,
        t: row.event_timestamp,
        day: row.event_date?.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3'),
        id: sessionField(params, 'ga_session_id'),
        number: sessionField(params, 'ga_session_number'),
        traffic: valuesOf(params, 'traffic_type'),
        debug: valuesOf(params, 'debug_mode'),
        update: reduceValues(valuesOf(params, 'update_with_analytics', 'updated_with_analytics'), flag),
        prior: reduceValues(valuesOf(params, 'previous_first_open_count'), value =>
            Number.isSafeInteger(value) && value >= 0 ? value : undefined),
        // Keep literal causes (including "missing" and "malformed") distinct from reducer states and codes.
        reset: reduceValues(valuesOf(params, 'reset_analytics_cause'), value =>
            typeof value === 'string' && value.trim() ? 'cause:' + value : Number.isSafeInteger(value) ? value : undefined),
        deferred: valuesOf(params, 'deferred_analytics_collection'),
    };
}

function linkedSession(anchor, events) {
    if (anchor.id === 'malformed' || (anchor.number !== 'missing' && anchor.number !== 1)) return 'ambiguous';
    const starts = events.filter(row => row.name === 'session_start');
    const exact = starts.filter(row => row.t === anchor.t);
    const ids = new Set(exact.map(row => row.id).filter(positiveInteger));
    if (positiveInteger(anchor.id)) ids.add(anchor.id);
    if (ids.size > 1 || exact.some(row => row.number > 1)) return 'ambiguous';
    const id = anchor.id === 'missing'
        ? exact.find(row => row.number === 1 && positiveInteger(row.id))?.id
        : anchor.id;
    if (starts.some(row => row.t <= anchor.t && (row.id === 'malformed' || row.number === 'malformed'))) {
        return 'ambiguous';
    }
    if (starts.some(row => row.t < anchor.t && (row.number > 1 ||
        (id !== undefined && positiveInteger(row.id) && row.id !== id)))) return 'prior';
    if (id === undefined) return 'unlinked';
    if (events.some(row => (row.number === 1 && row.id !== 'missing' && row.id !== id) ||
        (row.id === id && row.number !== 'missing' && row.number !== 1))) return 'ambiguous';
    return id;
}

function summarizeFirstWeather({dailyTables, exportStart, reportStart, reportEnd, asOf, releaseDates, supported}) {
    const lastMature = shiftDay(asOf, -4);
    const cutoff = midnight(shiftDay(lastMature, 1)) * 1000;
    const result = {
        numerator: 0, denominator: 0, rate: null, withheld: null,
        buckets: {displayed: 0, missing: 0, team: 0, unsupported: 0, outside: 0, flagged: 0,
            ambiguous: 0, unlinked: 0, incomplete: 0},
        missingKeyOpens: 0,
        reasons: {update: 0, prior: 0, reset: 0},
        unknown: {update: 0, prior: 0, reset: 0},
        deferred: {positive: 0, negative: 0, missing: 0, malformed: 0},
    };
    if (reportStart < exportStart || exportStart > lastMature) {
        return {...result, withheld: 'truncated'};
    }
    for (let day = exportStart; day <= lastMature; day = shiftDay(day, 1)) {
        if (!dailyTables.has(day)) return {...result, withheld: 'daily-gap'};
    }

    const team = new Set();
    const byInstall = new Map();
    for (const [day, rawRows] of dailyTables) {
        if (!ISO_DAY.test(day) || day < exportStart) continue;
        for (const raw of rawRows) {
            const row = normalize(raw);
            if (row.app !== APP) continue;
            const version = row.platform + '/' + row.version;
            const release = releaseDates.get(version);
            if (row.installation && (row.traffic.some(value => value === 'development' || value === 'internal') ||
                row.debug.includes(1) ||
                (releaseDates.has(version) && (release === null || row.t < release || row.day < kstDay(release / 1000))))) {
                team.add(row.installation);
            }
            if (day > lastMature || row.t >= cutoff) continue;
            if (row.platform !== 'IOS' && row.platform !== 'ANDROID') continue;
            if (!row.stream || !row.installation || !positiveInteger(row.t) || !ISO_DAY.test(row.day ?? '')) {
                if (row.name === 'first_open') result.missingKeyOpens++;
                continue;
            }
            const key = JSON.stringify([row.app, row.platform, row.stream, row.installation]);
            if (!byInstall.has(key)) byInstall.set(key, []);
            byInstall.get(key).push(row);
        }
    }

    const count = bucket => { result.buckets[bucket]++; };
    for (const events of byInstall.values()) {
        const opens = events.filter(row => row.name === 'first_open').sort((a, b) => a.t - b.t);
        if (!opens.length) continue;
        const anchor = opens[0];
        if (team.has(anchor.installation)) { count('team'); continue; }
        const tied = opens.filter(row => row.t === anchor.t);
        const eligibility = row => JSON.stringify([row.day, row.version, row.update, row.prior, row.reset, row.id, row.number]);
        if (tied.some(row => eligibility(row) !== eligibility(anchor))) { count('ambiguous'); continue; }
        const version = anchor.platform + '/' + anchor.version;
        if (releaseDates.get(version) == null || !supported.has(version)) { count('unsupported'); continue; }
        if (anchor.day < reportStart || anchor.day > reportEnd) { count('outside'); continue; }
        if (['update', 'prior', 'reset'].some(marker => anchor[marker] === 'malformed')) {
            count('ambiguous');
            continue;
        }
        for (const marker of ['update', 'prior', 'reset']) {
            if (anchor[marker] === 'missing') result.unknown[marker]++;
        }
        const flags = [
            ['update', anchor.update === 'positive'],
            ['prior', typeof anchor.prior === 'number' && anchor.prior > 0],
            ['reset', anchor.reset !== 'missing' && anchor.reset !== 0],
        ].filter(([, active]) => active);
        if (flags.length) {
            for (const [marker] of flags) result.reasons[marker]++;
            count('flagged');
            continue;
        }
        const id = linkedSession(anchor, events);
        if (id === 'prior') {
            result.reasons.prior++;
            count('flagged');
            continue;
        }
        if (typeof id !== 'number') { count(id); continue; }
        const activity = events.filter(row => row.id === id && row.t >= anchor.t);
        const last = activity.reduce((max, row) => Math.max(max, row.t), anchor.t);
        if (shiftDay(anchor.day, 1) > lastMature || last + INACTIVITY_US >= cutoff) {
            count('incomplete');
            continue;
        }
        result.deferred[reduceValues(tied.flatMap(row => row.deferred), flag)]++;
        count(activity.some(row => row.name === 'weather_display') ? 'displayed' : 'missing');
    }
    result.numerator = result.buckets.displayed;
    result.denominator = result.numerator + result.buckets.missing;
    if (result.denominator) result.rate = result.numerator / result.denominator;
    return result;
}

module.exports = {summarizeFirstWeather};
