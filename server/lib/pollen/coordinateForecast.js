'use strict';

var google = require('./googleForecast');
var http = require('../air/httpClient');

// Focus-market subset of the provider coverage table. CO and UY are absent.
var supportedCountries = new Set(['AR', 'AT', 'AU', 'BE', 'BR', 'CA', 'CH', 'CL', 'DE',
    'ES', 'FR', 'GB', 'IE', 'JP', 'KR', 'MX', 'NZ', 'PT', 'US']);

function createCoordinateForecast(options) {
    var camsEurope = options.camsEurope;
    var hasGoogleKey = http.isValidKey(options.keyString && options.keyString.google_key);
    var googleEnabled = options.googleEnabled !== undefined ? Boolean(options.googleEnabled) :
        (typeof options.reserve === 'function' && hasGoogleKey);
    return {
        supports: function (country, location) {
            var camsOk = Boolean(camsEurope && camsEurope.supports(country) &&
                (!location || camsEurope.inBounds(location)));
            return camsOk || Boolean(googleEnabled && supportedCountries.has(country));
        },
        fetch: function (location, country, now, callback) {
            var useCams = Boolean(camsEurope && camsEurope.supports(country) && camsEurope.inBounds(location));
            var useGoogle = Boolean(googleEnabled && supportedCountries.has(country) && hasGoogleKey);
            if (!useCams && !useGoogle) {
                return callback();
            }
            var settled = false;
            var camsDone = !useCams;
            var googleStarted = false;
            var googleDone = !useGoogle;
            var totalDeadlineMs = options.deadlineMs || (useCams ? 4500 : 1800);
            var googleReserveRoom = options.timeoutMs || 1400;
            var camsDeadlineMs = (useCams && useGoogle) ?
                (options.camsDeadlineMs || Math.min(2500, Math.max(1, totalDeadlineMs - googleReserveRoom))) : 0;
            var timer = setTimeout(finish, totalDeadlineMs);
            var camsTimer = camsDeadlineMs > 0 ? setTimeout(fetchGoogle, camsDeadlineMs) : null;
            function finish(result) {
                if (!settled) {
                    settled = true;
                    clearTimeout(timer);
                    if (camsTimer) {
                        clearTimeout(camsTimer);
                        camsTimer = null;
                    }
                    callback(result);
                }
            }
            function maybeFinishEmpty() {
                if (camsDone && (!useGoogle || (googleStarted && googleDone))) {
                    finish();
                }
            }
            function fetchGoogle() {
                if (settled || googleStarted) {
                    return;
                }
                googleStarted = true;
                if (camsTimer) {
                    clearTimeout(camsTimer);
                    camsTimer = null;
                }
                if (!useGoogle) {
                    googleDone = true;
                    return maybeFinishEmpty();
                }
                options.reserve(now, function (admitted) {
                    if (settled) {
                        return;
                    }
                    if (!admitted) {
                        googleDone = true;
                        return maybeFinishEmpty();
                    }
                    google.fetch(location, options, function (result) {
                        if (settled) {
                            return;
                        }
                        googleDone = true;
                        if (result.outcome !== 'ok' || result.region !== country) {
                            return maybeFinishEmpty();
                        }
                        finish({
                            source: result.source,
                            attribution: result.attribution,
                            region: result.region,
                            retrievedAt: now.toISOString(),
                            days: result.days
                        });
                    });
                });
            }
            if (useCams) {
                camsEurope.fetch(location, country, now, function (result) {
                    camsDone = true;
                    if (settled) {
                        return;
                    }
                    if (camsTimer) {
                        clearTimeout(camsTimer);
                        camsTimer = null;
                    }
                    if (result && result.outcome === 'ok') {
                        return finish({
                            source: result.source,
                            attribution: result.attribution,
                            region: result.region,
                            timeZone: result.timeZone,
                            unit: result.unit,
                            aggregation: result.aggregation,
                            referenceTime: result.referenceTime,
                            retrievedAt: now.toISOString(),
                            days: result.days
                        });
                    }
                    if (!googleStarted) {
                        return fetchGoogle();
                    }
                    maybeFinishEmpty();
                });
                return;
            }
            fetchGoogle();
        },
        dispose: function () {
            if (camsEurope && typeof camsEurope.dispose === 'function') {
                camsEurope.dispose();
            }
        }
    };
}

module.exports = createCoordinateForecast;

module.exports.defaultService = function (capOrOptions) {
    var cfg = typeof capOrOptions === 'object' && capOrOptions !== null ?
        capOrOptions : {googleMonthlyCap: capOrOptions};
    var cap = cfg.googleMonthlyCap || 0;
    var keyString = require('../../config/config').keyString;
    var googleOn = cap > 0 && http.isValidKey(keyString && keyString.google_key);
    return createCoordinateForecast({
        axios: googleOn ? require('axios') : undefined,
        googleEnabled: googleOn,
        keyString: keyString,
        reserve: googleOn ? require('./monthlyBudget')(require('../../models/air.provider.usage.model'), cap) : undefined,
        camsEurope: cfg.camsEuropeEnabled ? require('./camsEuropeForecast').defaultService() : undefined,
        timeoutMs: 1400
    });
};
