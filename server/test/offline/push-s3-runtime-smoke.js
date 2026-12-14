'use strict';
// Real geocoder HTTP, legacy weather formatting and credential-cache contract; OAuth itself is synthetic.
var assert = require('assert'),
    http = require('http'),
    fs = require('fs'),
    path = require('path'),
    net = require('net'),
    h = require('./push-harness');
var connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function () {
    var o = net._normalizeArgs(Array.prototype.slice.call(arguments))[0];
    if (['127.0.0.1', 'localhost', '::1'].indexOf(o.host || 'localhost') < 0)
        throw new Error('Nonlocal test connection');
    return connect.apply(this, arguments);
};
var fixture = fs.readFileSync(path.join(__dirname, 'fixtures/push-kma-weather.json')),
    requests = 0,
    tokens = 0;
var server = http.createServer(function (req, res) {
    requests++;
    res.setHeader('content-type', 'application/json');
    if (req.url.indexOf('/geocode/') === 0)
        return res.end(
            JSON.stringify({
                country: 'KR',
                kmaAddress: { name1: '서울특별시', name2: '강남구', name3: '삼성동' }
            })
        );
    res.end(fixture);
});
server.listen(0, '127.0.0.1', async function () {
    var runtime;
    try {
        process.env.SERVICE_SERVER = process.env.API_SERVER = 'http://127.0.0.1:' + server.address().port;
        global.log = h.logger();
        global.manager = {
            leadingZeros: function (n, d) {
                return String(n).padStart(d, '0');
            }
        };
        require('mongoose').connect = function () {
            throw new Error('Unexpected MongoDB connection');
        };
        h.stubModules({
            'lib/pushProviders.js': {
                firebase: function () {
                    return {
                        options: {
                            projectId: 'synthetic-project',
                            credential: {
                                getAccessToken: async function () {
                                    tokens++;
                                    return { access_token: 'synthetic-token', expires_in: 3600 };
                                }
                            }
                        }
                    };
                }
            }
        });
        var bundle = require('../../lib/pushCoordinator/warningBundle');
        var warningFeed = require('../../lib/pushCoordinator/warningFeed');
        var warningContent = require('../../lib/pushCoordinator/warningContent');
        var warningObjects = new Map();
        runtime = require('../../lib/pushCoordinator/runtime').create({warningStorage: {
            get: async function (name) { return warningObjects.get(name); }
        }});
        var r = {
            type: 'android',
            cityIndex: 0,
            id: 0,
            geo: [126.5312, 33.4996],
            location: { lat: 33.4996, long: 126.5312 },
            name: 'Jeju',
            source: 'KMA',
            lang: 'ko',
            package: 'todayWeather',
            timezoneOffset: 540,
            units: {
                temperatureUnit: 'C',
                windSpeedUnit: 'm/s',
                pressureUnit: 'hPa',
                distanceUnit: 'km',
                precipitationUnit: 'mm',
                airUnit: 'airkorea'
            },
            airAlertsBreakPoint: 3
        };
        var region = await runtime.resolve(r.location, r);
        assert(region.zones.length > 0);
        assert.equal(region.town.first, '서울특별시');
        r.weatherKey = region.weatherKey;
        r.zoneIds = region.zones;
        r.town = region.town;
        r.country = region.country;
        var alarms = await Promise.all([
            runtime.alarm(r),
            runtime.alarm(Object.assign({}, r, { name: 'Nearby', geo: [126.532, 33.5] }))
        ]);
        assert(alarms[0].title);
        assert.equal(
            requests,
            2,
            'one registration geocode and shared weather request; no send-time geocoding'
        );
        var alert = await runtime.conditional(r, {}, new Date());
        assert(alert.state.precipAlerts);
        assert.equal(requests, 2, 'alarm and conditional evaluator share the raw weather response');
        assert(alert.notification && alert.notification.title);
        var event = {areaCode: r.zoneIds[0], warnVar: 2, warnStress: 1, command: '1', tmFc: 202610011700, tmSeq: 20};
        var eventId = warningFeed.eventId(event);
        var source = warningContent.source(event);
        var german = Object.assign({}, r, {lang: 'de'});
        assert.strictEqual(runtime.warning(event, r, eventId).title, '호우 경보');
        assert.strictEqual(runtime.warning(event, german, eventId), null);
        var ready = bundle.fromResult(source, 'de', ['Warnung: Starkregen', bundle.area]);
        assert(ready);
        warningObjects.set('warning-feed/translations/bundles/' + ready.bundleId + '.json', ready);
        warningObjects.set('warning-feed/translations/head.json', {schemaVersion: 1, entries: [{
            eventId: eventId, sourceHash: source.sourceHash, target: 'de', bundleId: ready.bundleId,
            expiresAt: Date.now() + 60000
        }]});
        await runtime.pollWarningReadiness();
        assert.deepStrictEqual(runtime.warning(event, german, eventId), {title: 'Warnung: Starkregen', text: source.text});
        var auth = await Promise.all([runtime.authorize('todayWeather'), runtime.authorize('todayWeather')]);
        assert.equal(tokens, 1);
        assert.equal(auth[0].projectId, 'synthetic-project');
        console.log(
            JSON.stringify({
                result: 'PASS',
                checks: [
                    'real runtime geocode mapping',
                    'shared legacy alarm formatter',
                    'conditional rain formatter',
                    'Korean source, waiting German and post-commit German readiness',
                    'single OAuth refresh'
                ],
                weatherAndGeocodeRequests: requests
            })
        );
    } catch (e) {
        console.error(e.stack);
        process.exitCode = 1;
    } finally {
        if (runtime) runtime.close();
        server.close();
    }
});
