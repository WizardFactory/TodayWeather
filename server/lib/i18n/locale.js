'use strict';

var catalogs = Object.freeze(['en', 'es', 'ja', 'de', 'pt', 'fr', 'ko']);
var regionPattern = /^(?:[A-Za-z]{2}|[0-9]{3})$/;

function info(language, region) {
    return {tag: region ? language + '-' + region : language, language: language, region: region, catalog: language};
}

// language, optional script/region, variants, extensions, then private use.
var tagPattern = /^([a-z]{2})(?:-[a-z]{4})?(?:-([a-z]{2}|[0-9]{3}))?((?:-(?:[a-z0-9]{5,8}|[0-9][a-z0-9]{3}))*)((?:-[0-9a-wy-z](?:-[a-z0-9]{2,8})+)*)(?:-x(?:-[a-z0-9]{1,8})+)?$/i;

function uniqueParts(parts) {
    return new Set(parts).size === parts.length;
}

function parseTag(value) {
    if (typeof value !== 'string') return null;
    var match = tagPattern.exec(value.trim());
    if (!match) return null;
    var language = match[1].toLowerCase();
    if (catalogs.indexOf(language) === -1) return null;
    var variants = match[3].toLowerCase().split('-');
    var singletons = match[4].toLowerCase().split('-').filter(function (part) { return part.length === 1; });
    if (!uniqueParts(variants) || !uniqueParts(singletons)) return null;
    return info(language, match[2] ? match[2].toUpperCase() : null);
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
