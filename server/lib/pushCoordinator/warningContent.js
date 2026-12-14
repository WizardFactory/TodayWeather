'use strict';

var zones = require('../kmaWarningZones');
var hash = require('./registry').hash;
var fromPush = require('../i18n/locale').fromPush;
var korean = require('../../locales/ko.json');

function source(event) {
    var weather = zones.weatherOf(event.warnVar);
    var level = zones.levelOf(event.warnStress);
    var title = weather.weather === 0 ? korean.LOC_WARN_ACTIVE : (weather.weatherStr + ' ' + level.levelStr).trim();
    var text = zones.zoneName(event.areaCode) || event.areaName || '';
    return {
        sourceLanguage: 'ko',
        hazard: weather.weather || ['unmapped', event.warnVar],
        level: level.level,
        title: title,
        text: text,
        sourceHash: hash(['ko', weather.weather || ['unmapped', event.warnVar], level.level,
            title.normalize('NFC').trim(), text.normalize('NFC').trim()])
    };
}

function create(readReadyBundle) {
    return function (event, record, eventId) {
        var original = source(event);
        var target = fromPush(record).language;
        if (target === 'ko') return {title: original.title, text: original.text};
        if (event.warningSourceHash !== undefined && event.warningSourceHash !== original.sourceHash) return null;
        // A shared in-memory snapshot populated by the independent readiness poller.
        var bundle;
        try {
            bundle = readReadyBundle && readReadyBundle(original.sourceHash, target, eventId, original);
        } catch (error) {
            // An unreadable snapshot is equivalent to unavailable content for this catalog.
            return null;
        }
        if (!bundle || bundle.state !== 'ready' || bundle.sourceHash !== original.sourceHash ||
            bundle.target !== target || typeof bundle.title !== 'string' || !bundle.title.trim() ||
            typeof bundle.body !== 'string' || !bundle.body.trim()) return null;
        return {title: bundle.title, text: bundle.body};
    };
}

module.exports = {source: source, create: create};
