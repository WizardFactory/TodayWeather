/** Additive JSON only; future clients must render text literally, never as trusted HTML. */
'use strict';
var Narrative = require('./kmaForecastNarrative');
function addVary(res) {
    if (!res) { return; }
    if (typeof res.vary === 'function') {
        res.vary('Accept-Language');
        return;
    }
    if (!res.setHeader) { return; }
    var existing = res.getHeader ? String(res.getHeader('Vary') || '') : '';
    if (!existing) {
        res.setHeader('Vary', 'Accept-Language');
    } else if (!/(?:^|,)\s*Accept-Language\s*(?:,|$)/i.test(existing)) {
        res.setHeader('Vary', existing + ', Accept-Language');
    }
}
function capCache(res, seconds) {
    if (!res || !res.setHeader) { return; }
    var current = res.getHeader ? String(res.getHeader('Cache-Control') || '') : '';
    var cap = Math.min(300, seconds), parts = [];
    current.split(',').forEach(function (part) {
        part = part.trim();
        var age = /^(?:s-maxage|max-age)\s*=\s*"?(\d+)/i.exec(part);
        if (age) { cap = Math.min(cap, Number(age[1])); }
        else if (part && !/^stale-(?:while-revalidate|if-error)\s*=/i.test(part)) { parts.push(part); }
    });
    parts.push('max-age='+cap);
    if (/(?:^|,)\s*s-maxage\s*=/i.test(current)) { parts.push('s-maxage='+cap); }
    res.setHeader('Cache-Control', parts.join(', '));
}
function attach(result, stationId, res, done, reader, translationReader) {
    if (!result || typeof result !== 'object' || Array.isArray(result)) { return done(); }
    delete result.forecastNarrative;
    if (!stationId) { return done(); }
    var settled = false;
    function finish() { if (!settled) { settled = true; done(); } }
    try {
        reader = reader || new Narrative();
        reader.read(stationId, function (err, value) {
            if (settled) { return; }
            var remaining = value && new Date(value.expiresAt).getTime()-Date.now();
            if (err || !(remaining > 0)) { return finish(); }
            capCache(res, Math.floor(remaining/1000));
            addVary(res);
            var target = res && res.localeInfo && res.localeInfo.language;
            // Korean (or absent localeInfo) skips translation.cache and stays byte-identical.
            if (!target || target === 'ko' || typeof value.text !== 'string' || !value.text) {
                result.forecastNarrative = value;
                return finish();
            }
            var demand;
            var tReader;
            try {
                demand = require('./translation/demandTranslations');
                tReader = translationReader !== undefined ? translationReader : demand.defaultReader();
            } catch (loadErr) {
                tReader = null;
            }
            if (!tReader) {
                result.forecastNarrative = value;
                return finish();
            }
            var scopeKey = String(value.stationId !== undefined && value.stationId !== null ? value.stationId : stationId);
            tReader.read('ko', target, value.text.split('\n'), 'forecast-narrative', {scopeKey: scopeKey}, function (translated) {
                if (settled) { return; }
                result.forecastNarrative = translated && translated.size ?
                    Object.assign({}, value, {text: demand.translateLines(value.text, translated)}) : value;
                finish();
            });
        });
    } catch (err) { log.warn('kma narrative optional read failed'); finish(); }
}
module.exports = {attach:attach, capCache:capCache};
