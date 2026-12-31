'use strict';

var zones = require('./kmaWarningZones');
var fields = ['navVersion', 'placeKey', 'currentLocationVersion'];
var metrics = ['pm25', 'pm10', 'o3', 'no2', 'so2', 'co'];
var key = /^[0-9a-f]{32}$/;

function registration(row) {
    if (row.navVersion !== '1' || typeof row.placeKey !== 'string' || !key.test(row.placeKey)) return {};
    if (typeof row.cityIndex !== 'number' && typeof row.cityIndex !== 'string' ||
        !/^[0-9]{1,10}$/.test(String(row.cityIndex))) return {};
    var moving = Number(row.cityIndex) === 0;
    if (moving ? typeof row.currentLocationVersion !== 'string' || !key.test(row.currentLocationVersion)
        : row.currentLocationVersion !== undefined) return {};
    var identity = {navVersion: '1', placeKey: row.placeKey};
    if (moving) identity.currentLocationVersion = row.currentLocationVersion;
    return identity;
}

function replaceRegistration(target, incoming) {
    var identity = registration(incoming);
    fields.forEach(function (field) { delete target[field]; });
    return Object.assign(target, identity);
}

function cleanRegistration(row) {
    return replaceRegistration(row, row);
}

function alert(cause, parsed) {
    return cause === 'air' || cause === 'all'
        ? {navKind: 'air', navMetric: parsed.air && parsed.air.name}
        : {navKind: 'weather'};
}

function minute(value) {
    var text = String(value);
    if (!/^[0-9]{12}$/.test(text) || Number(text.slice(0, 4)) < 1900) return undefined;
    var iso = text.slice(0, 4) + '-' + text.slice(4, 6) + '-' + text.slice(6, 8) + 'T' +
        text.slice(8, 10) + ':' + text.slice(10) + ':00Z';
    var timestamp = Date.parse(iso);
    if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString().slice(0, 16) !== iso.slice(0, 16)) return undefined;
    return text;
}

function warning(event, areaCode) {
    var issue = minute(event.tmFc);
    var sequence = String(event.tmSeq);
    var variable = String(event.warnVar);
    var stress = String(event.warnStress);
    var command = String(event.command);
    if (typeof areaCode !== 'string' || !/^[a-zA-Z0-9-]{1,16}$/.test(areaCode) || !issue || !/^[0-9]{1,10}$/.test(sequence) ||
        !/^[0-9]{1,3}$/.test(variable) || !zones.weatherOf(variable).weather ||
        !/^[0-9]{1,3}$/.test(stress) || !zones.levelOf(stress).level ||
        ['1', '3', '6', '7'].indexOf(command) < 0) return null;
    var result = {navKind: 'warning', issuer: 'KMA', areaCode: areaCode, tmFc: issue, tmSeq: sequence,
        warnVar: variable, warnStress: stress, command: command};
    // The two fields can differ and arrive in either order: the event ends at the earlier valid one. An end
    // before the issue or off the calendar is not an end, and no delivery cutoff stands in for a missing one.
    var end = [minute(event.endTime), minute(event.allEndTime)]
        .filter(function (value) { return value && value >= issue; }).sort()[0];
    if (end) result.endTime = end;
    return result;
}

/** Keep room for notification text and platform overhead. Drop the extension as a group. */
function data(row, navigation, notification, eventId) {
    var legacy = {cityIndex: String(row.cityIndex)};
    if (eventId !== undefined) legacy.eventId = eventId;
    var identity = registration(row);
    if (!identity.placeKey || navigation === null) return legacy;
    if (!navigation || !navigation.navKind) navigation = {navKind: 'weather'};
    if (navigation.navKind === 'air' && metrics.indexOf(navigation.navMetric) < 0) return legacy;
    if (eventId !== undefined && (typeof eventId !== 'string' || !/^[a-zA-Z0-9_.:-]{1,128}$/.test(eventId))) return legacy;
    var extended = Object.assign({}, legacy, identity, navigation);
    if (navigation.navKind === 'warning') {
        // FCM's Android system tap forwards data extras, while iOS receives the notification text in aps.alert.
        extended.notification_title = notification.title;
        extended.notification_body = notification.body;
    }
    var bytes = Buffer.byteLength(JSON.stringify(notification)) + Buffer.byteLength(JSON.stringify(extended));
    return bytes <= 3800 ? extended : legacy;
}

module.exports = {fields: fields, registration: registration, cleanRegistration: cleanRegistration,
    replaceRegistration: replaceRegistration, alert: alert, warning: warning, data: data};
