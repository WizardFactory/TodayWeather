'use strict';

var hash = require('./registry').hash;
var targets = ['en', 'es', 'ja', 'de', 'pt', 'fr'];
var catalogs = {};
var area = '__KMA_AREA__';
var hex = /^[a-f0-9]{64}$/;
var unsafe = /[<>\x00-\x1f\x7f]/;

function versionedId(format, source, target) {
    return hash([format, source.sourceLanguage, target, source.hazard, source.level,
        source.title.normalize('NFC').trim(), source.text.normalize('NFC').trim()]);
}
function id(source, target) {
    return versionedId('warning-push-issued-v2', source, target);
}
function legacyId(source, target) {
    return versionedId('warning-push', source, target);
}

function issuedTitle(source, target) {
    var catalog = catalogs[target] || (catalogs[target] = require('../../locales/' + target + '.json'));
    var hazard = catalog['LOC_WARN_HAZARD_' + source.hazard];
    if (!hazard) return catalog.LOC_WARN_ACTIVE;
    var level = catalog['LOC_WARN_LEVEL_' + source.level];
    if (!level) return hazard;
    return catalog.LOC_WARN_NAME.replace(/\{(hazard|level)\}/g, function (match, slot) {
        return slot === 'hazard' ? hazard : level;
    });
}

function plain(text) {
    return typeof text === 'string' && text.trim() === text && text.length > 0 && !unsafe.test(text);
}

function valid(bundle, source, target) {
    // The compact body is the official area name. Any other claim, including a
    // cancellation with the correct hazard words, fails the exact issued title.
    return !!bundle && bundle.state === 'ready' && bundle.target === target && targets.indexOf(target) >= 0 &&
        bundle.sourceHash === source.sourceHash && bundle.bundleId === id(source, target) &&
        bundle.title === issuedTitle(source, target) && plain(bundle.body) &&
        bundle.body.normalize('NFC') === source.text.normalize('NFC') &&
        Buffer.byteLength(JSON.stringify({title: bundle.title, body: bundle.body}), 'utf8') <= 3584;
}

function fromResult(source, target, result) {
    if (!Array.isArray(result) || result.length !== 2 || typeof result[0] !== 'string' || result[1] !== area) return null;
    var value = {state: 'ready', bundleId: id(source, target), sourceHash: source.sourceHash,
        target: target, title: result[0].trim(), body: source.text};
    return valid(value, source, target) ? value : null;
}

function fromLegacy(source, target, old) {
    if (!old || old.bundleId !== legacyId(source, target)) return null;
    var value = {state: old.state, bundleId: id(source, target), target: old.target,
        sourceHash: old.sourceHash, title: old.title, body: old.body, migratedFrom: old.bundleId};
    return valid(value, source, target) ? value : null;
}

module.exports = {targets: targets, id: id, legacyId: legacyId, issuedTitle: issuedTitle,
    fromLegacy: fromLegacy, fromResult: fromResult, valid: valid, area: area, hex: hex};
