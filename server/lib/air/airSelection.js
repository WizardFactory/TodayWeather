/**
 * One explicit air source per request (#3534): the airProvider query parameter of the v000903
 * weather routes, and the answer built for it. A request without the parameter never gets here
 * beyond selectionGuard and keeps the automatic behaviour.
 *
 * An explicit answer holds the weather without any air data, airSelection {requested, source}
 * and, only when the requested source itself answered, currentAir. It is never cached.
 */
'use strict';

var selection = require('./selectionPolicy');

var PARAMETER = 'airProvider';
var NAMES = ['none', 'airkorea', 'openweather', 'visualcrossing'];
var SOURCES = {
    airkorea: {
        credit: 'Ministry of Environment / Korea Environment Corporation (AirKorea)',
        sourceUrl: 'https://www.airkorea.or.kr/',
        notices: ['Real-time measurements are unverified and may change.']
    },
    openweather: {credit: 'OpenWeather', sourceUrl: 'https://openweathermap.org/', notices: []},
    visualcrossing: {credit: 'Visual Crossing', sourceUrl: 'https://www.visualcrossing.com/', notices: []}
};

function decode(text) {
    try {
        return decodeURIComponent(text.replace(/\+/g, ' '));
    }
    catch (e) {
        return undefined;
    }
}

/** Query pairs of a raw URL in order; an undecodable half is undefined. */
function pairsOf(url) {
    var index = url.indexOf('?');
    return (index < 0 ? '' : url.slice(index + 1)).split('&').filter(Boolean).map(function (pair) {
        var eq = pair.indexOf('=');
        return {key: decode(eq < 0 ? pair : pair.slice(0, eq)), value: decode(eq < 0 ? '' : pair.slice(eq + 1))};
    });
}

/** A key that does not decode is not a selector; its pair keeps the handling it always had. */
function isSelector(pair) {
    return pair.key === PARAMETER || (pair.key !== undefined && pair.key.indexOf(PARAMETER + '[') === 0);
}

/**
 * Reads the selection from the raw URL, before a query parser can merge or drop pairs.
 * @returns {{kind: 'auto'}|{kind: 'explicit', requested: string}|{kind: 'invalid'}} frozen
 */
function fromUrl(url) {
    var found = pairsOf(url).filter(isSelector);
    if (!found.length) {
        return Object.freeze({kind: 'auto'});
    }
    if (found.length === 1 && found[0].key === PARAMETER && NAMES.indexOf(found[0].value) !== -1) {
        return Object.freeze({kind: 'explicit', requested: found[0].value});
    }
    return Object.freeze({kind: 'invalid'});
}

/**
 * Runs work(done, isExpired) and calls back once: with its value, or with undefined when it fails,
 * throws or takes longer than ms. A later result is dropped.
 */
function within(ms, work, callback) {
    var settled = false;
    function settle(value) {
        if (settled) {
            return;
        }
        settled = true;
        clearTimeout(timer);
        callback(value);
    }
    var timer = setTimeout(function () {
        log.warn('selected air: no answer within ' + ms + ' ms');
        settle();
    }, ms);
    try {
        work(function (err, value) {
            if (err && !settled) {
                log.warn('selected air: read failed ' + err.message);
            }
            settle(err ? undefined : value);
        }, function () { return settled; });
    }
    catch (err) {
        if (settled) {
            // thrown by the caller's callback, not by the read
            throw err;
        }
        log.warn('selected air: read failed ' + err.message);
        settle();
    }
}

/**
 * Reads the requested source, if the policy allows it in this area, and nothing else.
 * @param area 'KR' or 'world'
 * @param readers {local, external}: function (done(err, observation), isExpired)
 * @param callback (observation|undefined) of the requested source
 */
function read(req, area, readers, callback) {
    var requested = req.airSelection.requested;
    if (!selection.policy.allows(requested, area)) {
        return callback();
    }
    within(selection.DEADLINE_MS, requested === 'airkorea' ? readers.local : readers.external, function (observation) {
        callback(observation && observation.provider === requested ? observation : undefined);
    });
}

/** The response's currentAir, or undefined when the observation cannot be attributed, timed or measured. */
function currentAir(observation) {
    var source = observation && Object.keys(SOURCES).indexOf(observation.provider) !== -1 ? observation.provider : undefined;
    // an ISO string only: Date would read null, false or 0 as 1970
    var observedAt = new Date(source && typeof observation.observedAt === 'string' ? observation.observedAt : NaN);
    if (isNaN(observedAt.getTime())) {
        return undefined;
    }
    var air = {source: source, observedAt: observedAt.toISOString()};
    var measured = false;
    ['pm10', 'pm25'].forEach(function (code) {
        var value = observation.pollutants && observation.pollutants[code];
        if (typeof value === 'number' && isFinite(value) && value >= 0) {
            air[code] = {value: value, unit: 'µg/m³', source: source};
            measured = true;
        }
    });
    if (!measured) {
        return undefined;
    }
    air.credit = SOURCES[source].credit;
    air.sourceUrl = SOURCES[source].sourceUrl;
    air.notices = SOURCES[source].notices.slice();
    return air;
}

// Air data, text that may be derived from it, and the fields respond() adds itself.
var AIR_KEYS = ['arpltn', 'airInfo', 'airInfoList', 'airStatus', 'airForecastAvailable', 'airSource', 'airAttribution', 'dustForecast',
    'dailySummary', 'summary', 'summaryAir', 'summary1st', 'summary1stMeta', 'summary2nd', 'summary2ndMeta', 'summaryForDate',
    'mTime', 'mCity', 'aqi', 'oz', 'airSelection', 'currentAir', 'summaryWeather',
    // KMA prose, short and mid term: no field or upstream rule says that it is about weather alone
    'forecastNarrative', 'wfsv'];
var AIR_VALUE_KEY = /^(?:pm10|pm25|o3|no2|so2|co|aqi|khai)(?:Value|Value24|Grade|Grade24|Grade1h|Str|Index|StationName|ActionGuide)$/;

/** Copy without air data. Plain objects and arrays are copied, never changed: they may be cached rows. */
function weatherOnly(value) {
    if (Array.isArray(value)) {
        return value.map(weatherOnly);
    }
    // by tag, not by class: driver and test values can come from another realm
    if (Object.prototype.toString.call(value) !== '[object Object]' || typeof value.toJSON === 'function') {
        return value;
    }
    var copy = {};
    Object.keys(value).forEach(function (key) {
        if (AIR_KEYS.indexOf(key) === -1 && !AIR_VALUE_KEY.test(key)) {
            copy[key] = weatherOnly(value[key]);
        }
    });
    return copy;
}

/**
 * The complete explicit answer for an assembled weather result.
 * req.weatherSummary is the summary this request made from weather codes and values; a stored one is not used.
 */
function respond(req, result) {
    var answer = weatherOnly(result);
    var current = answer.current || (answer.thisTime && answer.thisTime[1]);
    if (current && req.weatherSummary) {
        current.summaryWeather = req.weatherSummary;
    }
    var air = currentAir(req.selectedAir);
    answer.airSelection = {requested: req.airSelection.requested, source: air ? air.source : null};
    if (air) {
        answer.currentAir = air;
    }
    return answer;
}

/**
 * Query for a redirect of an explicit request: every other pair encoded again, defaults for names that
 * are missing or '(null)', and exactly one selector.
 * @param defaults {name: value}
 */
function redirectQuery(req, defaults) {
    // a set, because a query may use any name, hasOwnProperty and __proto__ included
    var seen = new Set();
    var names = Object.keys(defaults);
    var pairs = pairsOf(req.originalUrl).filter(function (pair) {
        return pair.key !== undefined && pair.value !== undefined && !isSelector(pair);
    }).map(function (pair) {
        seen.add(pair.key);
        return [pair.key, pair.value === '(null)' && names.indexOf(pair.key) !== -1 ? defaults[pair.key] : pair.value];
    });
    names.forEach(function (name) {
        if (!seen.has(name)) {
            pairs.push([name, defaults[name]]);
        }
    });
    pairs.push([PARAMETER, req.airSelection.requested]);
    return '?' + pairs.map(function (pair) {
        return encodeURIComponent(pair[0]) + '=' + encodeURIComponent(pair[1]);
    }).join('&');
}

module.exports = {
    fromUrl: fromUrl,
    within: within,
    read: read,
    respond: respond,
    redirectQuery: redirectQuery
};
