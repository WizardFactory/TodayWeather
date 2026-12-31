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
function capCache(res, seconds, revalidate) {
    if (!res || !res.setHeader) { return; }
    var current = res.getHeader ? String(res.getHeader('Cache-Control') || '') : '';
    if (/(?:^|,)\s*no-store\s*(?:,|$)/i.test(current)) return;
    var cap = Math.min(300, seconds), parts = [];
    current.split(',').forEach(function (part) {
        part = part.trim();
        var age = /^(?:s-maxage|max-age)\s*=\s*"?(\d+)/i.exec(part);
        if (age) { cap = Math.min(cap, Number(age[1])); }
        else if (part && !/^stale-(?:while-revalidate|if-error)\s*=/i.test(part) &&
            !(revalidate && /^must-revalidate$/i.test(part))) { parts.push(part); }
    });
    parts.push('max-age='+cap);
    if (/(?:^|,)\s*s-maxage\s*=/i.test(current)) { parts.push('s-maxage='+cap); }
    if (revalidate) { parts.push('must-revalidate'); }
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
            var source = value.language || 'ko';
            var sourceBase = source.toLowerCase().split('-')[0];
            if (!target || target === sourceBase || typeof value.text !== 'string' || !value.text) {
                result.forecastNarrative = value;
                return finish();
            }
            var demand = require('./translation/demandTranslations');
            function render(hits) {
                if (settled) return;
                var field = demand.renderField(value.text, source, target, hits);
                result.forecastNarrative = field.coverage ? Object.assign({}, value, {
                    text: field.text,
                    translation: {sourceLanguage: source, targetLanguage: target, fields: {text: field.coverage}}
                }) : value;
                if (field.coverage && res.proseUnits && Object.keys(res.proseUnits).length && res.setHeader) {
                    res.setHeader('Cache-Control', 'private, no-store');
                }
                finish();
            }
            if (demand.sourceOnly()) return render();
            try {
                var tReader = translationReader !== undefined ? translationReader : demand.defaultReader();
                if (!tReader) return render();
                var scopeKey = String(value.stationId !== undefined && value.stationId !== null ? value.stationId : stationId);
                var pending = tReader.read(sourceBase, target, value.text.split('\n'), 'forecast-narrative', {scopeKey: scopeKey, units: res.proseUnits, locale: res.localeInfo}, render);
                if (pending && typeof pending.then === 'function') pending.then(render, function () { render(); });
            } catch (error) {
                render();
            }

        });
    } catch (err) { log.warn('kma narrative optional read failed'); finish(); }
}
module.exports = {attach:attach, capCache:capCache};
