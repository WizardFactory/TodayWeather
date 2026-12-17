/**
 * Created by aleckim on 2018. 2. 2..
 */

var async = require('async');
var express = require('express');
var router = express.Router();
// S3 mode forwards the complete mutation to its single state owner before legacy controllers run.
router.use(function (req, res, next) {
    if (process.env.PUSH_STORE !== 's3') { return next(); }
    return require('../../lib/pushCoordinator/ipc').middleware(true)(req, res, next);
});
var ControllerPush = require('../../controllers/controllerPush');
var AlertPushController = require('../../controllers/alert.push.controller');
var UnitConverter = require('../../lib/unitConverter');

function updatePushInfoList(language, pushList, callback) {
    if (!Array.isArray(pushList)) {
        var err = new Error('Invalid push info list');
        err.statusCode = 403;
        return callback(err);
    }

    async.map(pushList,
        function (pushInfo, callback) {
            try {
                pushInfo.lang = language;
                if (pushInfo.location && pushInfo.location.hasOwnProperty('lat')) {
                    pushInfo.geo = [pushInfo.location.long, pushInfo.location.lat];
                }
                if (pushInfo.source == undefined) {
                    log.warn('Push registration source missing');
                }
                if (pushInfo.category == undefined) {
                    log.warn('Push registration category defaulted');
                    pushInfo.category = 'alarm';
                }
                if (pushInfo.package == undefined) {
                    log.warn('Push registration package defaulted');
                    pushInfo.package = 'todayWeather';
                }

                pushInfo.units = UnitConverter.initUnits(pushInfo.units);

            }
            catch (err) {
                return callback (err);
            }
            if (pushInfo.category === 'alarm') {
                var co = new ControllerPush();
                co.updatePushInfo(pushInfo, function (err, result) {
                    if (err) {
                        log.error('Push request failed');
                    }
                    callback(undefined, result);
                });
            }
            else if (pushInfo.category === 'alert') {
                var ca = new AlertPushController();
                ca.updateAlertPush(pushInfo, function (err, result) {
                    if (err) {
                        log.error('Push request failed');
                    }
                   callback(undefined, result) ;
                })
            }
        },
        function (err, results) {
            if (err) {
                err.statusCode = 500;
                return callback(err);
            }
            callback(null, results);
        });
}

router.post('/', function(req, res) {

    var language = req.headers['accept-language'] || req.headers['Accept-Language'];

    if (language == undefined) {
        log.warn("accept-language is undefined");
        language = 'en';
    }
    else {
        language = language.split(',')[0];
        if (language) {
            if ( language.indexOf('ko') >= 0 ||
                language.indexOf('en') >= 0 ||
                language.indexOf('ja') >= 0 ||
                language.indexOf('de') >= 0 )
            {
                language = language.substr(0, 2);
            }
        }
        else {
            log.error('Push request failed');
            language = 'en';
        }
    }

    var pushList = req.body;
    try {
        pushList.forEach(function (obj) {
           if (!obj.hasOwnProperty('type') || obj.type.length === 0)
           {
               throw new Error('invalid push info type');
           }

           if (!obj.hasOwnProperty('fcmToken') || obj.fcmToken.length === 0)
           {
               if (!obj.hasOwnProperty('registrationId') || obj.registrationId.length === 0) 
               {
                   throw new Error('invalid push info registrationId and fcmToken');
               }
           }

           if (!obj.hasOwnProperty('location') && !obj.hasOwnProperty('town')) {
               throw new Error('invalid push info location or town is empty');
           }

           if (obj.category !== undefined && obj.category !== 'alarm' && obj.category !== 'alert') {
               throw new Error('invalid push info category');
           }
        });
    }
    catch (err) {
        log.error('Push request failed');
        return res.status(403).send(err.message.startsWith("invalid push info ") ? err.message : "Invalid push registration");
    }

    updatePushInfoList(language, pushList, function (err, result) {
        if (err) {
            log.error('Push request failed');
            if (err.statusCode) {
                return res.status(err.statusCode).send("Push registration failed");
            }
            else {
                return res.status(501).send('Push registration failed');
            }
        }
        return res.send(result);
    });
});

module.exports = router;
