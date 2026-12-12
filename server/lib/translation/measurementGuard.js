'use strict';

var context = require('./measurementContext');
var words = require('./measurementWords');
var MAX_LINE = 24040;
var MAX_FACTS = 128;

// Parse immutable weather facts, without converting units or rounding values.
// Sticky patterns consume each recognized span before looking for the next fact.
var NEXT = /[+\-−]?(?=\d)\d/g;
var NUMBER = /[+\-−]?(?:\d{1,3}(?:[ \u00a0\u2009\u202f]\d{3})+(?:[.,]\d+)?|\d+(?:[.,]\d+)*)/y;
var RANGE = /\s*(?:[-−–—~～〜]|에서|부터|내지|から|(?:to|bis|hasta|até|à|a)\s+)\s*/iy;
var BETWEEN = /\b(?:between|entre|zwischen)\s*$/i;
var AND = /\s+(?:and|et|y|e|und)\s+/iy;
var UNITS = /[ \t\u00a0\u2009\u202f]*(mmhg|inhg|mm|cm|km|mi|mph|kt|bft|hpa|kpa|mbar|mb|m|inch(?:es)?|in|pouces?|po|millim[eèé]tres?|mil[ií]metros?|millimeters?|centim[eèé]tres?|centimeters?|cent[ií]metros?|kilom[eèé]tres?|kilometers?|kil[oó]metros?|m[eèé]tres?|meters?|metros?|℃|℉|[°º˚]\s*[cf]|%|pour cent|percent|por ciento|밀리미터|센티미터|킬로미터|미터|퍼센트|도|hours?|heures?|horas?|stunden?|시간|時間|h|minutes?|minutos?|분간|min|seconds?|secondes?|segundos?|초간|secs?|days?|jours?|d[ií]as?|일간)(?![a-z\u00c0-\u024f])/iy;
var UNIT_NAMES = [
    [/^(?:millim|mil[ií]m|밀리)/, 'mm'],
    [/^(?:centim|센티)/, 'cm'],
    [/^(?:kilom|킬로)/, 'km'],
    [/^(?:m[eèé]tr|met[er]|미터)/, 'm'],
    [/^(?:inch|in$|pouce|po$)/, 'in'],
    [/^(?:pour cent|percent|por ciento|퍼센트)/, '%'],
    [/^(?:℃|°c)$/, '°c'],
    [/^도$/, '°'],
    [/^(?:℉|°f)$/, '°f'],
    [/^(?:mb|mbar|hpa)$/, 'hpa'],
    [/^(?:h|hours?|heures?|horas?|stunden?|시간|時間)$/, 'h'],
    [/^(?:min|분간)/, 'min'],
    [/^(?:sec|seg|초간)/, 's'],
    [/^(?:day|jour|d[ií]a|일간)/, 'day']
];
var RATES = /^\s*(?:\/\s*|(?:(?:de pluie|of rain|regen|de lluvia|de precipitación|de chuva)\s+)?(?:per|par|por|pro|je|each|every|a cada|cada|jede[nms]?|an|a)\s+)(?:(\d+)\s*)?(segundos?|seconds?|secondes?|sekunden?|secs?|seg|s|초|minutos?|minutes?|min|분|hours?|heures?|horas?|stunden?|hrs?|h|시간|days?|jours?|d[ií]as?|tage?|d|일)(?![a-z\u00c0-\u024f])/i;
var PREFIX_RATE = /((?:시간당|시속|毎時|hora a hora|hourly|stündlich|à\s+l[’']heure|(?:each|every|cada)\s+(?:hour|hora)|(?:한\s*시간\s*동안|一時間(?:の間|で))))\s*[:,]?\s*(?:강수량|풍속|순간풍속|강풍|돌풍|비|降水量|rain(?:fall)?|regen|pluie|lluvia|chuva)?\s*:?\s*$/i;
var UNKNOWN_RATE = /^\s*(?:\/|\^|[·⋅×÷]|(?:(?:de pluie|of rain)\s+)?(?:per|each|every|a cada|cada|pro|je|par(?!\s+endroits\b)|por(?!\s+la\b))\s+\S)/i;
var SUFFIX_BOUNDS = /^(?:이상|以下|이하|以上|초과|超|미만|未満|까지|가량|내외|or (?:more|higher|less|lower)\b|and (?:above|below)\b|\+(?!\s*\d))/i;
var BOUNDS = [
    [/(?:이상|以上|or more|or higher|and above|^\+$)/i, '>='],
    [/(?:이하|以下|까지|or less|or lower|and below)/i, '<='],
    [/(?:초과|超)/, '>'],
    [/(?:미만|未満)/, '<'],
    [/(?:가량|내외)/, '~']
];
var PREFIX_BOUNDS = [
    [/(?:\babout|\baround|\bapproximately|\benviron|\bungefähr|\bcerca de|\bcerca dos?|약|≈)\s*$/i, '~'],
    [/(?:\bat least|\bau moins|\bal menos|\bcomo m[ií]nimo|\bmindestens|\bpelo menos|≥|>=|최소)\s*$/i, '>='],
    [/(?:\bat most|\bup to|\bau plus|\bjusqu['’]\s*[àa]|\bhasta|\bcomo m[aá]ximo|\bhöchstens|\baté|≤|<=|최대)\s*$/i, '<='],
    [/(?:\bmore than|\bgreater than|\bover|\babove|\bplus de|\bau-dessus de|\bm[aá]s de|\büber|\bmais de|>)\s*$/i, '>'],
    [/(?:\bless than|\bunder|\bbelow|\bmoins de|\ben dessous de|\bmenos de|\bunter|<)\s*$/i, '<']
];

// Short grammatical words next to a bare numeral are not unit suffixes.
var AFTER_NUMBER = new Set([
    'a', 'à', 'and', 'as', 'at', 'auf', 'bis', 'de', 'del', 'des', 'do', 'dos', 'du', 'e', 'em', 'en',
    'et', 'for', 'from', 'hasta', 'hoy', 'le', 'les', 'mit', 'nach', 'of', 'on', 'or', 'ou',
    'par', 'por', 'to', 'und', 'until', 'vers', 'with', 'y'
]);

function matchAt(pattern, text, start) {
    pattern.lastIndex = start;
    return pattern.exec(text);
}

function languageBase(language) {
    return language.toLowerCase().split('-')[0];
}

function decimal(raw, language) {
    var comma = /^(fr|es|de|pt)$/.test(languageBase(language));
    var separator = comma ? ',' : '.';
    var group = comma ? '\\.' : ',';
    var sign = /^[−-]/.test(raw) ? '-' : '';
    var parts = raw.replace(/^[+−-]/, '').split(separator);
    if (parts.length > 2 || (parts.length === 2 && !/^\d+$/.test(parts[1]))) return null;
    var integer = parts[0];
    if (!/^\d+$/.test(integer)) {
        var grouped = new RegExp('^\\d{1,3}(' + group + '|[ \\u00a0\\u2009\\u202f])\\d{3}(?:\\1\\d{3})*$');
        if (!grouped.test(integer)) return null;
        integer = integer.replace(/[., \u00a0\u2009\u202f]/g, '');
    }
    integer = integer.replace(/^0+(?=\d)/, '');
    var fraction = (parts[1] || '').replace(/0+$/, '');
    return sign + integer + (fraction ? '.' + fraction : '');
}

function calendar(year, month, day) {
    if (month < 1 || month > 12 || day < 1) return null;
    var leap = !year || (year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0));
    var days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    return day <= days[month - 1] ? ['date', year || 0, month, day] : null;
}

function clock(text, start, end, hour, minute, second, afterRangeConnector) {
    var before = afterRangeConnector ? '' : text.slice(Math.max(0, start - 32), start);
    var tail = text.slice(end, end + 16);
    var qualifier = '';
    if (/(?:\bafter|\bfrom|\bsince|\baprès|\bà partir de|\bnach|\bab|\bdesde(?: las)?|\bapós(?: as)?)\s*$/i.test(before)) {
        qualifier = 'after';
    } else if (/(?:\bbefore|\buntil|\bavant|\bjusqu['’][àa]|\bvor|\bbis|\bantes de(?: las)?|\bhasta(?: las)?|\baté(?: as)?)\s*$/i.test(before)) {
        qualifier = 'before';
    }
    var suffix = /^\s*(이후|이전|까지|以降|以前|まで)/.exec(tail);
    if (suffix) {
        var direction = /^(이후|以降)$/.test(suffix[1]) ? 'after' : 'before';
        if (qualifier && qualifier !== direction) return {fact: null, end: end};
        qualifier = direction;
        end += suffix[0].length;
    }
    var valid = (hour < 24 || (hour === 24 && minute === 0 && second === 0)) && minute < 60 && second < 60;
    return {fact: valid ? ['clock', hour, minute, second, qualifier] : null, end: end};
}

function dateOrTime(text, start, language, afterRangeConnector) {
    var match = matchAt(/(\d{4})([.\/-])(\d{1,2})\2(\d{1,2})(?:\.(?!\d))?(?!\d)/y, text, start);
    if (match) return {fact: calendar(+match[1], +match[3], +match[4]), end: start + match[0].length};
    match = matchAt(/(\d{4})[년年]\s*(\d{1,2})[월月]\s*(\d{1,2})[일日]|(\d{1,2})([./-])(\d{1,2})\5(\d{4})(?!\d)/y, text, start);
    if (match) {
        var us = +match[6] > 12 || (+match[4] <= 12 && (language.toLowerCase() === 'en-us' ||
            (languageBase(language) === 'en' && language.toLowerCase() !== 'en-gb' && match[5] === '/')));
        return {fact: match[1] ? calendar(+match[1], +match[2], +match[3]) :
            (us ? calendar(+match[7], +match[4], +match[6]) : calendar(+match[7], +match[6], +match[4])),
            end: start + match[0].length};
    }
    match = matchAt(/(\d{1,2})[월月]\s*(\d{1,2})[일日]|(\d{1,2})([./])(\d{1,2})(?:\.(?!\d)|(?![\d.]))/y, text, start);
    if (match && (match[1] || match[4] === '/' || match[0].endsWith('.'))) {
        var monthFirst = +match[5] > 12 || (+match[3] <= 12 && language.toLowerCase() !== 'en-gb' &&
            /^(ko|ja|en)$/.test(languageBase(language)));
        var fact = match[1] ? calendar(0, +match[1], +match[2]) :
            (monthFirst ? calendar(0, +match[3], +match[5]) : calendar(0, +match[5], +match[3]));
        if (fact) return {fact: fact, end: start + match[0].length};
    }
    match = matchAt(/(\d{1,2})(?::(\d{2})(?::(\d{2}))?(?!\d)|[시時](?![간間속])(?:\s*(\d{1,2})[분分])?|\s+h\s+(\d{2})(?!\d))/iy, text, start);
    if (match) return clock(text, start, start + match[0].length, +match[1],
        +(match[2] || match[4] || match[5] || 0), +(match[3] || 0), afterRangeConnector);
    match = matchAt(/(\d{1,2})(?:[일日](?![간이])|(?:st|nd|rd|th)\b)/iy, text, start);
    if (!match && text.charAt(start - 1) === '(') match = matchAt(/(\d{1,2})(?=\))/y, text, start);
    if (match && +match[1] >= 1 && +match[1] <= 31) {
        return {fact: ['day', +match[1]], end: start + match[0].length};
    }
    return null;
}

function bound(prefix, suffix) {
    var before = PREFIX_BOUNDS.find(function (entry) { return entry[0].test(prefix); });
    var after = suffix && BOUNDS.find(function (entry) { return entry[0].test(suffix); });
    return before && after && before[1] !== after[1] ? null : (before || after || [])[1] || '';
}

function period(word) {
    if (/^(h|st|시간)/.test(word)) return 'h';
    if (/^(s|초)/.test(word)) return 's';
    if (/^(m|분)/.test(word)) return 'min';
    return 'day';
}

function numberPoint(text, start, language) {
    var number = matchAt(NUMBER, text, start);
    if (!number) return null;
    var end = start + number[0].length;
    var token = {start: start, numberEnd: end};
    var unit = matchAt(UNITS, text, end);
    var prefix = text.slice(Math.max(0, start - 60), start);
    var measure = '';
    if (unit) {
        measure = unit[1].toLowerCase().replace(/^[°º˚]\s*/, '°');
        var alias = UNIT_NAMES.find(function (entry) { return entry[0].test(measure); });
        if (alias) measure = alias[1];
        token.unitStart = end + unit[0].length - unit[1].length;
        end += unit[0].length;
        token.unitEnd = end;
    } else {
        var unknown = /^([ \t\u00a0\u2009\u202f]*)([a-z\u00c0-\u024f°º˚%]+)/i.exec(text.slice(end, end + 64));
        if (unknown && (!unknown[1] || !AFTER_NUMBER.has(unknown[2].toLowerCase()))) return null;
    }
    var temperature = /^°[cf]$/.test(measure);
    var signs = temperature && words.signWords(prefix, text.slice(end, end + 48));
    if (signs && signs.invalid) return null;
    if (signs && (signs.lead || signs.tail)) {
        if (/^[+−-]/.test(number[0])) return null;
        token.wordSign = true;
        if (signs.lead) token.leadStart = start - prefix.length + signs.lead.index;
        if (signs.tail) end += signs.tail[0].length;
    }
    var spacing = /^\s*/.exec(text.slice(end, end + 24))[0].length;
    var boundBeforeRate = SUFFIX_BOUNDS.exec(text.slice(end + spacing, end + spacing + 24));
    if (boundBeforeRate) end += spacing + boundBeforeRate[0].length;
    var lead = measure && PREFIX_RATE.exec(prefix);
    var leadPeriod = lead && (/동안|一時間/.test(lead[1]) ? 'over-h' : 'h');
    var suffix = text.slice(end, end + 80);
    var rate = measure && RATES.exec(suffix);
    var namedPeriod = measure && !rate && words.suffixPeriod(suffix);
    var denominator = rate ? (rate[1] || '') + period(rate[2].toLowerCase()) :
        namedPeriod ? namedPeriod.unit : leadPeriod;
    if (lead && denominator !== leadPeriod) return null;
    if (denominator) {
        measure += '/' + denominator;
        if (lead) {
            var leadStart = start - prefix.length + lead.index;
            token.periodLead = {start: leadStart, end: leadStart + lead[1].length};
        }
        if (rate || namedPeriod) {
            end += rate ? rate[0].length : namedPeriod.text.length;
            if (!boundBeforeRate) token.rateEnd = end;
        }
    }
    var tail = text.slice(end, end + 24);
    var boundAfterRate = !boundBeforeRate && SUFFIX_BOUNDS.exec(tail.replace(/^\s+/, ''));
    if (boundAfterRate) end += tail.search(/\S/) + boundAfterRate[0].length;
    var rest = text.slice(end, end + 80);
    var temperatureComparison = temperature && /^\s*(?:par rapport à|por (?:encima|debajo) de)\s/i.test(rest);
    if (measure && (RATES.test(rest) || words.suffixPeriod(rest) || (!temperatureComparison && UNKNOWN_RATE.test(rest)))) return null;
    var suffixBound = boundBeforeRate || boundAfterRate;
    var qualifier = bound(prefix, suffixBound && suffixBound[0]);
    var value = decimal(number[0], language);
    if (value === null || qualifier === null) return null;
    if (signs && signs.negative) value = '-' + value;
    token.unit = measure;
    token.value = value;
    return {fact: [measure ? 'quantity' : 'number', value, measure, qualifier], end: end, token: token};
}

function point(text, start, language, afterRangeConnector) {
    return dateOrTime(text, start, language, afterRangeConnector) || numberPoint(text, start, language);
}

function sharedDateOrTime(bare, typed) {
    if (bare[0] !== 'number' || bare[3] || !/^\d{1,2}$/.test(bare[1])) return bare;
    var value = +bare[1];
    if (typed[0] === 'clock' && value <= 24) return ['clock', value, 0, 0, ''];
    if (typed[0] === 'day' && value >= 1 && value <= 31) return ['day', value];
    if (typed[0] === 'date') return calendar(typed[1], typed[2], value) || bare;
    return bare;
}

function interval(left, right) {
    var a = left.fact, b = right.fact;
    if (!a || !b) return null;
    a = sharedDateOrTime(a, b);
    b = sharedDateOrTime(b, a);
    if (a[0] === 'quantity' || b[0] === 'quantity' || a[0] === 'number' || b[0] === 'number') {
        if (!/^(quantity|number)$/.test(a[0]) || !/^(quantity|number)$/.test(b[0]) || (a[2] && b[2] && a[2] !== b[2]) ||
            (a[3] && b[3] && a[3] !== b[3])) return null;
        return ['range', a[1], b[1], a[2] || b[2], a[3] || b[3]];
    }
    return a[0] === b[0] ? ['range', a, b] : null;
}

function scan(text, language, remaining) {
    if (text.length > MAX_LINE) return null;
    // Unsupported numeric scripts, superscripts and fractions must never be invisible.
    if (/\p{N}/u.test(text.replace(/[0-9]/g, ''))) return null;
    var entries = [];
    var finder = new RegExp(NEXT.source, 'g');
    var next;
    while ((next = finder.exec(text))) {
        if (entries.length >= MAX_FACTS || (remaining && !remaining())) return null;
        var start = next.index;
        var before = text.slice(Math.max(0, start - 60), start);
        if (/[.,]$/.test(before) || /[+−]\s+$/.test(before) || /[\u2010-\u2015\u207b\u208b\u2213\ufe63\uff0b\uff0d]\s*$/.test(before) ||
            (/-\s+$/.test(before) && !(start <= 60 && /^\s*-\s+$/.test(before)))) return null;
        var list = matchAt(/(\d{1,2}(?:,\s*\d{1,2})+)일(?![간이])/y, text, start);
        if (list) {
            var days = list[1].split(',').map(Number);
            if (entries.length + days.length > MAX_FACTS || days.some(function (day) { return day < 1 || day > 31; })) return null;
            days.forEach(function (day) { entries.push({fact: ['day', day], start: start, end: start + list[0].length}); });
            finder.lastIndex = start + list[0].length;
            continue;
        }
        var first = point(text, start, language);
        if (!first || !first.fact) return null;
        var connector = matchAt(RANGE, text, first.end);
        if (!connector && BETWEEN.test(before)) connector = matchAt(AND, text, first.end);
        var second = connector && point(text, first.end + connector[0].length, language, true);
        // A leading “from” expresses the first endpoint when a second endpoint follows.
        if (second && first.fact[0] === 'clock' && first.fact[4] === 'after' &&
            /(?:\bfrom|\bà partir de|\bab|\bdesde(?: las)?)\s*$/i.test(before)) first.fact[4] = '';
        var fact = second ? interval(first, second) : first.fact;
        if (!fact) return null;
        var end = second ? second.end : first.end;
        entries.push({fact: fact, start: first.token && first.token.leadStart !== undefined ? first.token.leadStart : start, end: end, tokens: second ? [first.token, second.token] : [first.token]});
        finder.lastIndex = end;
    }
    return entries;
}

function contextKey(entry) {
    if (!entry.context || entry.context[0] !== 'rain') return entry.context;
    // In a rain clause, "rain" may be elided next to an explicit depth and day.
    return [''].concat(entry.context.slice(1));
}

function match(source, target, sourceLanguage, targetLanguage, remaining) {
    var expected = scan(source, sourceLanguage, remaining);
    var actual = expected && scan(target, targetLanguage, remaining);
    if (!expected || !actual) return {error: 'ambiguous-number'};
    var counts = new Map();
    actual.forEach(function (entry) {
        var key = JSON.stringify(entry.fact);
        counts.set(key, (counts.get(key) || 0) + 1);
    });
    for (var entry of expected) {
        var key = JSON.stringify(entry.fact);
        var count = counts.get(key);
        if (!count) return {error: 'number-mismatch'};
        if (count === 1) counts.delete(key);
        else counts.set(key, count - 1);
    }
    if (counts.size) return {error: 'extra-measurement'};
    if (!context.bind(source, expected, remaining) || !context.bind(target, actual, remaining)) return {error: 'context-mismatch'};
    var byFact = new Map();
    expected.forEach(function (entry) {
        var key = JSON.stringify([entry.fact, contextKey(entry)]);
        if (!byFact.has(key)) byFact.set(key, []);
        byFact.get(key).push(entry);
    });
    var pairs = [];
    for (var observed of actual) {
        var candidates = byFact.get(JSON.stringify([observed.fact, contextKey(observed)]));
        if (!candidates || !candidates.length) return {error: 'context-mismatch'};
        pairs.push({source: candidates.pop(), target: observed});
    }
    return {pairs: pairs};
}

function compare(source, target, sourceLanguage, targetLanguage) {
    return match(source, target, sourceLanguage, targetLanguage).error || null;
}

function onlySeparators(text) {
    return !/[^\s,.;()[\]{}+*/~–—<>≤≥=-]/.test(text);
}

function isMeasurementOnly(text, language) {
    var entries = scan(text, language);
    if (!entries || !entries.length) return false;
    var end = 0;
    for (var entry of entries) {
        var lead = text.slice(end, entry.start);
        var qualifier = PREFIX_BOUNDS.map(function (bound) { return bound[0].exec(lead); }).find(Boolean);
        var prefix = qualifier || /(?:시간당|시속)\s*$/.exec(lead) || BETWEEN.exec(lead);
        if (!onlySeparators(lead.slice(0, prefix ? prefix.index : lead.length))) return false;
        end = entry.end;
    }
    return onlySeparators(text.slice(end));
}

module.exports = {compare: compare, match: match, isMeasurementOnly: isMeasurementOnly};
