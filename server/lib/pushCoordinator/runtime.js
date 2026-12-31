'use strict';
var navigation = require('../pushNavigation');
function call(target, method, args) {
    return new Promise(function (resolve, reject) {
        target[method].apply(
            target,
            args.concat(function (err, value) {
                if (err) reject(err);
                else resolve(value);
            })
        );
    });
}
function createWarning(options) {
    var readiness = options && options.warningStorage &&
        require('./warningReadiness').reader(options.warningStorage, options.now);
    return {
        warning: require('./warningContent').create(readiness ? readiness.read : options && options.readReadyWarningBundle),
        pollWarningReadiness: readiness && readiness.poll
    };
}
function create(options) {
    var Controller = require('../../controllers/controllerPush');
    var Alert = require('../../controllers/alert.push.controller');
    var push = new Controller();
    var providers = require('../pushProviders');
    var auth = new Map();
    // Distinct towns fan out to the service's own API at the same minute; bound those requests.
    var weatherSource = require('./weatherSource').create({
        concurrency: Number(process.env.PUSH_WEATHER_CONCURRENCY) || 16,
        now: options && options.now,
        normalize: function (body) {
            if (!body.units) body.units = require('../unitConverter').initUnits({});
            return body;
        }
    });
    var transport = require('./transport').create({
        concurrency: Number(process.env.PUSH_SEND_CONCURRENCY) || 128
    });
    var locale = require('../i18n/locale');
    function normalized(record) {
        var r = JSON.parse(JSON.stringify(record));
        r.units = require('../unitConverter').initUnits(r.units);
        r.source = r.country === 'KR' ? 'KMA' : r.country ? 'VC' : r.source || 'KMA';
        // Domestic requests share a resolved town; overseas requests keep exact coordinates.
        if (r.source === 'KMA' && r.town && r.town.first) delete r.geo;
        return r;
    }
    function weather(record, deadline) {
        var r = normalized(record),
            url = new Alert()._makeRequestUrl(r);
        return weatherSource.get(url, locale.fromPush(r).tag, deadline);
    }
    return Object.assign(createWarning(options), {
        resolve: function (loc, record) {
            return require('./region').resolveRegion(require('../../config/config').apiServer.url, loc, record);
        },
        alarm: async function (r, context) {
            var settings = normalized(r),
                body = JSON.parse(JSON.stringify(await weather(settings, context && context.deadline)));
            return settings.source === 'KMA'
                ? push._makeKmaPushMessage(settings, body)
                : push._makeDsfPushMessage(settings, body);
        },
        conditional: async function (r, state, date, context) {
            var worker = new Alert();
            worker.time = date.getUTCHours() * 3600 + date.getUTCMinutes() * 60;
            var body = JSON.parse(JSON.stringify(await weather(r, context && context.deadline)));
            var settings = Object.assign(normalized(r), state || {}),
                info = worker._parseWeatherAirData(settings, body);
            var send = worker._compareWithLastInfo(settings, info);
            worker._updateAlertPush(settings, info, send);
            var notification = send === 'none' ? null : worker._convertToNotification(settings, info);
            if (notification) notification.navigation = navigation.alert(send, info);
            return {state: {airAlerts: settings.airAlerts, precipAlerts: settings.precipAlerts}, notification: notification};
        },
        authorize: function (product) {
            var old = auth.get(product);
            if (old && old.until > Date.now()) return old.promise;
            var app = providers.firebase(product),
                entry = { until: Date.now() + 30000 },
                timer;
            entry.promise = Promise.race([
                app.options.credential.getAccessToken(),
                new Promise(function (resolve, reject) {
                    timer = setTimeout(function () {
                        reject(new Error('Push authorization timeout'));
                    }, 10000);
                })
            ]).then(
                function (token) {
                    clearTimeout(timer);
                    entry.until = Date.now() + Math.max(0, token.expires_in * 1000 - 60000);
                    if (!app.options.projectId) throw new Error('Firebase project ID is required');
                    return { projectId: app.options.projectId, token: token.access_token };
                },
                function () {
                    clearTimeout(timer);
                    entry.until = Infinity;
                    throw new Error('Push authorization failed');
                }
            );
            auth.set(product, entry);
            return entry.promise;
        },
        send: transport.send,
        close: transport.close
    });
}
module.exports = { create: create, call: call, createWarning: createWarning };
