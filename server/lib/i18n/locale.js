'use strict';

var catalogs = Object.freeze(['en', 'es', 'ja', 'de', 'pt', 'fr', 'ko']);
var regionPattern = /^(?:[A-Za-z]{2}|[0-9]{3})$/;

function info(language, region) {
    return {tag: region ? language + '-' + region : language, language: language, region: region, catalog: language};
}

function parseTag(value) {
    if (typeof value !== 'string') return null;
    var parts = value.trim().split('-');
    if (!/^[A-Za-z]{2}$/.test(parts[0]) || !parts.slice(1).every(function (part) {
        return /^[A-Za-z0-9]{1,8}$/.test(part);
    })) return null;
    var language = parts[0].toLowerCase();
    if (catalogs.indexOf(language) === -1) return null;
    var index = /^[A-Za-z]{4}$/.test(parts[1] || '') ? 2 : 1;
    var region = regionPattern.test(parts[index] || '') ? parts[index].toUpperCase() : null;
    return info(language, region);
}

function resolve(header) {
    if (typeof header !== 'string') return info('en', null);
    var candidates = header.split(',').map(function (entry, index) {
        var parts = entry.trim().split(';');
        var quality = parts.length === 1 ? 1 :
            (parts.length === 2 && /^q\s*=\s*(0(?:\.\d{0,3})?|1(?:\.0{0,3})?)$/i.exec(parts[1].trim()));
        return {locale: parseTag(parts[0]), q: quality === 1 ? 1 : quality && Number(quality[1]), index: index};
    }).filter(function (entry) {
        return entry.locale && entry.q > 0;
    }).sort(function (a, b) { return b.q - a.q || a.index - b.index; });
    return candidates.length ? candidates[0].locale : info('en', null);
}

function fromPush(record) {
    if (record.lang === undefined) return info('ko', null);
    var stored = parseTag(record.lang);
    if (!stored) return info('en', null);
    if (record.region === undefined) return stored;
    return info(stored.language, typeof record.region === 'string' && regionPattern.test(record.region)
        ? record.region.toUpperCase() : null);
}

function fromRequest(req) {
    return resolve(req.headers['accept-language'] || req.headers['Accept-Language']);
}

function setRegistrationLocale(record, locale) {
    record.lang = locale.language;
    record.region = locale.region;
    return record;
}

function formatNumber(value, locale) {
    var str = String(value);
    if (!locale || ['de', 'es', 'fr', 'pt'].indexOf(locale.language) === -1 ||
        ['es-MX', 'es-US', 'es-419', 'de-CH', 'de-LI'].indexOf(locale.tag) !== -1) return str;
    return str.replace('.', ',');
}

module.exports = {
    catalogs: catalogs, resolve: resolve, fromPush: fromPush, fromRequest: fromRequest,
    setRegistrationLocale: setRegistrationLocale, formatNumber: formatNumber
};
