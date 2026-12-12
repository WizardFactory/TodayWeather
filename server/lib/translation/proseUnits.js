'use strict';

var formatNumber = require('../i18n/locale').formatNumber;
var OPTIONS = {
    temperatureUnit: ['C', 'F'],
    windSpeedUnit: ['m/s', 'km/h', 'mph', 'kt', 'bft'],
    pressureUnit: ['hPa', 'mb', 'mmHg', 'inHg'],
    distanceUnit: ['km', 'mi'],
    precipitationUnit: ['mm', 'in']
};

function choices(url) {
    var values = Object.create(null);
    var index = url.indexOf('?');
    if (index === -1) return values;
    url.slice(index + 1).split('&').forEach(function (pair) {
        var equal = pair.indexOf('=');
        var key;
        try {
            key = decodeURIComponent((equal < 0 ? pair : pair.slice(0, equal)).replace(/\+/g, ' '));
        } catch (error) {
            return;
        }
        if (!Object.prototype.hasOwnProperty.call(OPTIONS, key)) return;
        var value = '';
        try {
            if (equal >= 0) value = decodeURIComponent(pair.slice(equal + 1).replace(/\+/g, ' '));
        } catch (error) { /* An undecodable occurrence still counts as a choice. */ }
        if (!values[key]) values[key] = [];
        values[key].push(value);
    });
    return values;
}

function preferences(req) {
    var values = choices(req.originalUrl || req.url || '');
    var accepted = {};
    Object.keys(values).forEach(function (key) {
        if (values[key].length === 1 && OPTIONS[key].indexOf(values[key][0]) !== -1) accepted[key] = values[key][0];
    });
    return Object.freeze(accepted);
}

function hasPreferences(req) {
    return Object.keys(preferences(req)).length !== 0;
}

function childQuery(req) {
    var query = Object.assign({}, req.query);
    var original = choices(req.originalUrl || req.url || '');
    Object.keys(OPTIONS).forEach(function (key) {
        delete query[key];
        if (original[key]) query[key] = original[key];
    });
    return query;
}

var WIND = {'m/s': [1, 1], 'km/h': [5, 18], mph: [1397, 3125], kt: [463, 900]};
var PRESSURE = {hpa: [1, 1], kpa: [10, 1], inhg: [338638866667, 10000000000],
    mmhg: [1693194333335, 1270000000000]};
var LENGTH = {m: [1, 1], km: [1000, 1], mi: [201168, 125]};
var DEPTH = {mm: [1, 1], cm: [10, 1], in: [127, 5]};
var BEAUFORT = [3, 15, 33, 55, 80, 108, 139, 172, 207, 245, 284, 326];
var LABEL = {'°c': '°C', '°f': '°F', bft: 'Bft', hpa: 'hPa', mb: 'mb', inhg: 'inHg', mmhg: 'mmHg'};

function gcd(left, right) {
    left = Math.abs(left);
    while (right) {
        var rest = left % right;
        left = right;
        right = rest;
    }
    return left || 1;
}

function rational(numerator, denominator) {
    if (!Number.isSafeInteger(numerator) || !Number.isSafeInteger(denominator)) return null;
    var divisor = gcd(numerator, denominator);
    return [numerator / divisor, denominator / divisor];
}

function decimal(text) {
    if (!/^-?\d{1,12}(?:\.\d{1,8})?$/.test(text)) return null;
    var parts = text.split('.');
    return rational(Number(parts.join('')), Math.pow(10, (parts[1] || '').length));
}

function multiply(value, ratio) {
    var left = gcd(value[0], ratio[1]);
    var right = gcd(ratio[0], value[1]);
    return rational((value[0] / left) * (ratio[0] / right), (value[1] / right) * (ratio[1] / left));
}

function add(value, whole) {
    return rational(value[0] + whole * value[1], value[1]);
}

function transform(unit, role, units) {
    var target, factors;
    if (unit === '°c' || unit === '°f') {
        var delta = /(?:^|:)delta-|^spread$/.test(role);
        if (!units.temperatureUnit || (!delta && !/^(?:reading|low|high)$|(?:^|:)point-/.test(role))) return null;
        return {unit: '°' + units.temperatureUnit.toLowerCase(), delta: delta};
    }
    if (WIND[unit]) { target = units.windSpeedUnit; factors = WIND; }
    else if (PRESSURE[unit]) { target = units.pressureUnit; factors = PRESSURE; }
    else if (LENGTH[unit] && /^(?:visibility|distance)$/.test(role)) {
        target = units.distanceUnit;
        if (unit === 'm' && target === 'km') return null;
        factors = LENGTH;
    } else if (DEPTH[unit.split('/')[0]] && /^(?:rain|snow)$/.test(role)) {
        target = units.precipitationUnit;
        if (unit.split('/')[0] === 'cm' && target === 'mm') return null;
        factors = DEPTH;
    }
    if (!target) return null;
    return {unit: target.toLowerCase(), factors: factors};
}

function convert(value, from, to, mode) {
    if (from === '°c') {
        var scaled = multiply(value, [9, 5]);
        return scaled && (mode.delta ? scaled : add(scaled, 32));
    }
    if (from === '°f') {
        var shifted = mode.delta ? value : add(value, -32);
        return shifted && multiply(shifted, [5, 9]);
    }
    var base = multiply(value, mode.factors[from]);
    if (!base) return null;
    if (to === 'bft') {
        if (base[0] < 0) return null;
        var speed = multiply(base, [10, 1]);
        if (!speed) return null;
        for (var index = 0; index < BEAUFORT.length; index++) {
            var edge = BEAUFORT[index] * speed[1];
            if (!Number.isSafeInteger(edge)) return null;
            if (speed[0] < edge) return [index, 1];
        }
        return [12, 1];
    }
    var ratio = mode.factors[to === 'mb' ? 'hpa' : to];
    return multiply(base, [ratio[1], ratio[0]]);
}

function rounded(value, digits, exact) {
    var scale = Math.pow(10, digits);
    var scaled = multiply(value, [scale, 1]);
    if (!scaled) return null;
    var magnitude = Math.abs(scaled[0]);
    var residue = magnitude % scaled[1];
    var whole = (magnitude - residue) / scaled[1];
    if (exact && residue) return null;
    if (residue >= scaled[1] - residue) whole++;
    if (whole === 0 && value[0] !== 0) return null;
    return (value[0] < 0 ? -whole : whole) / scale;
}

function editsFor(pair, text, units, locale) {
    var fact = pair.source.fact;
    if (!pair.source.context || pair.target.tokens.some(function (token) { return token.wordSign; })) return [];
    var range = fact[0] === 'range';
    var fullUnit = range ? fact[3] : fact[2];
    var bound = range ? fact[4] : fact[3];
    var [base, denominator] = /^(mm|cm|in)(\/|$)/.test(fullUnit) ? fullUnit.split('/') : [fullUnit];
    var mode = transform(fullUnit, pair.source.context[0], units);
    if (!mode) return [];
    if (base === 'hpa' && (mode.unit === 'hpa' || mode.unit === 'mb')) {
        // Millibars and hectopascals are exact aliases. Keep all source digits.
        var pressureLabel = LABEL[mode.unit];
        return pair.target.tokens.filter(function (token) {
            return token.unitStart !== undefined && text.slice(token.unitStart, token.unitEnd) !== pressureLabel;
        }).map(function (token) { return [token.unitStart, token.unitEnd, pressureLabel]; });
    }
    if (mode.unit === base) return [];
    if (mode.unit === 'bft' && (bound || range)) return [];
    var digits = mode.unit === 'inhg' || mode.unit === 'in' ? 2 : mode.unit === 'bft' ? 0 : 1;
    var values = range ? fact.slice(1, 3) : [fact[1]];
    var numbers = values.map(function (value) {
        var original = decimal(value);
        var converted = original && convert(original, base, mode.unit, mode);
        return converted && rounded(converted, digits, !!bound);
    });
    if (numbers.indexOf(null) !== -1 || (range && values[0] !== values[1] && numbers[0] === numbers[1])) return [];
    var label = LABEL[mode.unit] || mode.unit;
    var edits = [];
    pair.target.tokens.forEach(function (token, index) {
        var formatted = formatNumber(numbers[index], locale);
        if (token.unitStart === undefined) {
            edits.push([token.start, token.numberEnd, formatted]);
        } else {
            var stop = mode.factors === WIND && /^(m\/s|km\/h)$/.test(base) ? token.rateEnd : token.unitEnd;
            if (!stop) return;
            var separator = text.slice(token.numberEnd, token.unitStart);
            if (!separator && label.charAt(0) !== '°') separator = ' ';
            edits.push([token.start, stop, formatted + separator + label]);
        }
    });
    return edits.length === values.length ? edits : [];
}

function render(text, pairs, units, locale) {
    if (!units || !Object.keys(units).length) return text;
    var edits = [];
    pairs.forEach(function (pair) { edits.push.apply(edits, editsFor(pair, text, units, locale)); });
    edits.sort(function (a, b) { return b[0] - a[0]; }).forEach(function (edit) {
        text = text.slice(0, edit[0]) + edit[2] + text.slice(edit[1]);
    });
    return text;
}

module.exports = {OPTIONS: OPTIONS, choices: choices, preferences: preferences, hasPreferences: hasPreferences,
    childQuery: childQuery, render: render};
