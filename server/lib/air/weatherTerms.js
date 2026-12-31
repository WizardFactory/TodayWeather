/**
 * The two weather terms of an explicit answer's summary (#3534) that could also be about air: the observed
 * phenomenon and the KMA warning. Both are chosen by reviewed codes and named by the server's own tables, never
 * from observed, provider or stored text. A code that is not listed here is left out.
 */
'use strict';

var WeatherDesc = require('../../controllers/controller.weather.desc');
var warningZones = require('../kmaWarningZones');

// Codes of WeatherDesc.getWeatherStr; haze and yellow dust are particles in the air.
var LAST_TYPE = 66;
var HAZE = 5, YELLOW_DUST = 12;
// getPwnCd warnVar codes without 9, yellow dust, and all warning levels
var WARN_VARS = [1, 2, 3, 4, 5, 6, 7, 8, 12, 13];
var WARN_STRESSES = [0, 1, 2];

/** The label of a weatherType, or '' */
function phenomenon(weatherType, ts) {
    if (!Number.isInteger(weatherType) || weatherType < 0 || weatherType > LAST_TYPE ||
        weatherType === HAZE || weatherType === YELLOW_DUST) {
        return '';
    }
    return WeatherDesc.getWeatherStr(weatherType, ts);
}

/**
 * @param specialInfo warnings of the place, most important first
 * @returns {{weather: number, text: string}|undefined} the first one about weather
 */
function warning(specialInfo) {
    var found;
    (Array.isArray(specialInfo) ? specialInfo : []).some(function (info) {
        var kind = info && WARN_VARS.map(warningZones.weatherOf).find(function (known) { return known.weather === info.weather; });
        var level = info && WARN_STRESSES.map(warningZones.levelOf).find(function (known) { return known.level === info.level; });
        if (kind && level) {
            found = {weather: kind.weather, text: kind.weatherStr + level.levelStr};
        }
        return !!found;
    });
    return found;
}

module.exports = {phenomenon: phenomenon, warning: warning};
