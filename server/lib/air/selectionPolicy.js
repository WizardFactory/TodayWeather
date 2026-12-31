/**
 * Which explicitly requested air source (airProvider, #3534) this server may read, and where.
 *
 * Owned by the server and fixed in code: neither a request nor the environment of the automatic
 * chain (config/air.js) can enable a source here. Only the local AirKorea station records are
 * enabled, for Korean places. OpenWeather and Visual Crossing are recognized names that stay
 * disabled; enabling one is a separately reviewed change of this file.
 */
'use strict';

var AREAS = {airkorea: ['KR'], openweather: ['KR', 'world'], visualcrossing: ['KR', 'world']};

/** @param config exactly one own boolean per known source; anything else is a programming error */
function createPolicy(config) {
    var names = Object.keys(AREAS);
    var own = config && typeof config === 'object' ? Object.keys(config) : [];
    var valid = own.length === names.length && names.every(function (name) {
        return own.indexOf(name) !== -1 && typeof config[name] === 'boolean';
    });
    if (!valid) {
        throw new Error('Invalid air selection policy: expected a boolean for each of ' + names.join(', '));
    }
    var enabled = names.filter(function (name) { return config[name]; });
    return Object.freeze({
        /** @param area 'KR' (domestic path) or 'world' (overseas path) */
        allows: function (name, area) {
            return enabled.indexOf(name) !== -1 && AREAS[name].indexOf(area) !== -1;
        }
    });
}

module.exports = {
    createPolicy: createPolicy,
    policy: createPolicy({airkorea: true, openweather: false, visualcrossing: false}),
    // One selected read, station lookup included. It leaves time for the weather within one gateway attempt (3 s).
    DEADLINE_MS: 1500
};
