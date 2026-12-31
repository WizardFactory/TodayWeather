/**
 * Middleware of the v000903 mount for one explicit air source (#3534). It reads the raw query, so it runs
 * before anything that decodes the URL: an invalid airProvider gets 400 before any work, a valid one is
 * fixed on req.airSelection and makes every answer of the request no-store. Anything else passes unchanged.
 */
'use strict';

var airSelection = require('./airSelection');

/** Weather requests below the version mount; /kma/ and /kma/special carry no air selection. */
var WEATHER_PATH = /^\/(?:kma\/(?:addr(?:\/[^\/]+){1,3}|coord\/[^\/]+)|dsf\/coord\/[^\/]+)\/?$/i;

module.exports = function selectionGuard(req, res, next) {
    if ((req.method !== 'GET' && req.method !== 'HEAD') || !WEATHER_PATH.test(req.path)) {
        return next();
    }
    var selected = airSelection.fromUrl(req.originalUrl);
    if (selected.kind === 'auto') {
        return next();
    }
    res.setHeader('Cache-Control', 'no-store');
    if (selected.kind === 'invalid') {
        return res.status(400).type('text/plain').send('Bad Request');
    }
    Object.defineProperty(req, 'airSelection', {value: selected, enumerable: true});
    next();
};
