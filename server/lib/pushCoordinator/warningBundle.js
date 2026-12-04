'use strict';

var hash = require('./registry').hash;
var targets = ['en', 'es', 'ja', 'de', 'pt', 'fr'];
var catalogs = {};
var area = '__KMA_AREA__';
var hex = /^[a-f0-9]{64}$/;
var hangul = /[\u1100-\u11ff\u3130-\u318f\ua960-\ua97f\uac00-\ud7ff]/;
var unsafe = /[<>\x00-\x1f\x7f]/;

function id(source, target) {
    return hash(['warning-push', source.sourceLanguage, target, source.hazard, source.level,
        source.title.normalize('NFC').trim(), source.text.normalize('NFC').trim()]);
}

function terms(source, target) {
    var catalog = catalogFor(target);
    var hazard = catalog['LOC_WARN_HAZARD_' + source.hazard];
    if (!hazard) return [catalog.LOC_WARN_ACTIVE];
    var level = catalog['LOC_WARN_LEVEL_' + source.level];
    return level ? [hazard, level] : [hazard];
}
function catalogFor(target) {
    return catalogs[target] || (catalogs[target] = require('../../locales/' + target + '.json'));
}

function plain(text) {
    return typeof text === 'string' && text.trim() === text && text.length > 0 && !unsafe.test(text);
}

function valid(bundle, source, target) {
    if (!bundle || bundle.state !== 'ready' || bundle.target !== target || targets.indexOf(target) < 0 ||
        bundle.sourceHash !== source.sourceHash || bundle.bundleId !== id(source, target) ||
        !plain(bundle.title) || !plain(bundle.body) || hangul.test(bundle.title) || /\d/.test(bundle.title) ||
        bundle.body.normalize('NFC') !== source.text.normalize('NFC') ||
        bundle.title.length > 4 * source.title.length + 40) return false;
    var title = bundle.title.toLowerCase();
    var required = terms(source, target).map(function (word) { return word.toLowerCase(); });
    var catalog = catalogFor(target);
    var extra = Object.keys(catalog).filter(function (name) { return /^LOC_WARN_(?:HAZARD|LEVEL)_/.test(name); });
    return required.every(function (word) { return title.indexOf(word) >= 0; }) &&
        !extra.some(function (name) {
            var word = catalog[name].toLowerCase();
            return title.indexOf(word) >= 0 && !required.some(function (term) { return term.indexOf(word) >= 0; });
        }) && Buffer.byteLength(JSON.stringify({title: bundle.title, body: bundle.body}), 'utf8') <= 3584;
}

function fromResult(source, target, result) {
    if (!Array.isArray(result) || result.length !== 2 || typeof result[0] !== 'string' || result[1] !== area) return null;
    var value = {state: 'ready', bundleId: id(source, target), sourceHash: source.sourceHash,
        target: target, title: result[0].trim(), body: source.text};
    return valid(value, source, target) ? value : null;
}

module.exports = {targets: targets, id: id, terms: terms, fromResult: fromResult, valid: valid, area: area, hex: hex};
