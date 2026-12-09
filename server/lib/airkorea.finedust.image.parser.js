/**
 * Created by Peter on 2017. 11. 3..
 */
"use strict";

var getPixels = require('get-pixels');
var layout = require('./airkoreaImageLayout');
var layoutStore = require('./airkoreaLayoutStore');
var llmCalibrator = require('./airkoreaLlmCalibrator');
//var fs = require('fs');
var airkoreaDustImage = require('../config/config').image.airkorea_korea_image;

// Worker-process diagnostic state shared across scheduled AirkoreaHourlyForecastCtrl().do() runs.
var consecutiveInvalidByKey = {};
var warnedRectFallback = false;

function AirkoreaImageParser(){
    return this;
}

AirkoreaImageParser.prototype.layoutCounterKey = function(path, explicitType){
    if (explicitType === 'PM10' || explicitType === 'PM25') {
        return explicitType;
    }
    if (typeof path === 'string') {
        if (/PM2P?5/i.test(path)) return 'PM25';
        if (/PM10/i.test(path)) return 'PM10';
    }
    return 'default';
};

AirkoreaImageParser.prototype.recordValidLayout = function(key){
    consecutiveInvalidByKey[key || 'default'] = 0;
};

AirkoreaImageParser.prototype.recordInvalidLayout = function(key, reason, observed){
    var stream = key || 'default';
    var count = (consecutiveInvalidByKey[stream] || 0) + 1;
    consecutiveInvalidByKey[stream] = count;
    var configured = (airkoreaDustImage && airkoreaDustImage.size)
        ? (airkoreaDustImage.size.width + 'x' + airkoreaDustImage.size.height)
        : 'unknown';
    log.error('ImgParser> Unsupported AirKorea image layout (stream=' + stream +
        ', reason=' + (reason || 'invalid-layout') +
        ', observed=' + (observed || 'unknown') + ', configured=' + configured +
        ', consecutive=' + count + ')');
    if (count >= 2) {
        log.error('ImgParser> ALERT repeated AirKorea image layout failure: ' +
            count + ' consecutive INVALID_IMAGE (stream=' + stream +
            ', observed=' + (observed || 'unknown') + ', configured=' + configured + ')');
    }
    return count;
};

AirkoreaImageParser.prototype.getImagePos = function(){
    var pos = airkoreaDustImage.pixel_pos;
    return{
        left: Number(pos.left),
        right: Number(pos.right),
        top: Number(pos.top),
        bottom: Number(pos.bottom)
    };
};

AirkoreaImageParser.prototype.getDefaultCoordi = function(){
    var coordi = airkoreaDustImage.coordi;
    return {
        top_left:{
            lat: Number(coordi.top_lat),
            lon: Number(coordi.left_lon)
        },
        top_right:{
            lat: Number(coordi.top_lat),
            lon: Number(coordi.right_lon)
        },
        bottom_left:{
            lat: Number(coordi.bottom_lat),
            lon: Number(coordi.left_lon)
        },
        bottom_right:{
            lat: Number(coordi.bottom_lat),
            lon: Number(coordi.right_lon)
        }
    };
};

AirkoreaImageParser.prototype._buildResult = function(path, pixels, coordnate, legends, streamKey){
    var self = this;
    self.recordValidLayout(streamKey);

    if (legends && (legends.profile === '608x772' || legends.dynamicProfile) &&
        legends.hasCoordiOverride && legends.projection === 'rect' && !warnedRectFallback) {
        warnedRectFallback = true;
        log.warn('ImgParser> ' + legends.profile + ' using rectangular interpolation for custom COORDI_* override instead of NIER LCC');
    }

    var map_area = (legends && legends.geometry && legends.geometry.pos)
        ? Object.assign({}, legends.geometry.pos)
        : self.getImagePos();

    var effective_coordinate;
    if (legends && legends.geometry && legends.geometry.geo) {
        var g = legends.geometry.geo;
        effective_coordinate = {
            top_left: {lat: g.top_lat, lon: g.left_lon},
            top_right: {lat: g.top_lat, lon: g.right_lon},
            bottom_left: {lat: g.bottom_lat, lon: g.left_lon},
            bottom_right: {lat: g.bottom_lat, lon: g.right_lon}
        };
    } else {
        effective_coordinate = self.getDefaultCoordi();
    }

    var result = {
        image_count: pixels.shape[0],
        image_width: pixels.shape[1],
        image_height: pixels.shape[2],
        layout: legends.profile,
        map_width: 0,
        map_height: 0,
        map_pixel_distance_width: 0.0,
        map_pixel_distance_height: 0.0,
        map_area: map_area,
        coordinate: effective_coordinate,
        pixels: pixels,
        legends: legends,
        sourcePath: path
    };

    log.info('image count : ', pixels.shape[0]);

    var geoForDistance = effective_coordinate || coordnate;
    if (coordnate !== null && legends && legends.hasCoordiOverride) {
        geoForDistance = coordnate;
    }

    result.map_width = map_area.right - map_area.left;
    result.map_height = map_area.bottom - map_area.top;
    result.map_pixel_distance_width = parseFloat((geoForDistance.top_right.lon - geoForDistance.top_left.lon) / result.map_width);
    result.map_pixel_distance_height = parseFloat((geoForDistance.top_left.lat - geoForDistance.bottom_left.lat) / result.map_height);

    log.info('Image W: ', result.image_width, 'H: ', result.image_height);
    log.info('Map W: ', result.map_width, 'H: ', result.map_height);
    log.info('One pixel size W: ', result.map_pixel_distance_width, 'H: ', result.map_pixel_distance_height);
    return result;
};

AirkoreaImageParser.prototype.getPixelMap = function(path, type, coordnate, cb){
    var self = this;
    var streamKey = self.layoutCounterKey(path);
    var streamArg = (streamKey === 'PM10' || streamKey === 'PM25') ? streamKey : undefined;

    function tryValidatedProfile(pixels, profile, logLabel, expectedStartMs) {
        var result = null;
        var valErr = null;
        try {
            var dynLegends = layout.validate(pixels, airkoreaDustImage, {
                dynamicProfile: profile,
                streamType: streamArg,
                expectedStartMs: Number.isFinite(expectedStartMs) ? expectedStartMs : undefined
            });
            if (logLabel) {
                log.info(logLabel);
            }
            result = self._buildResult(path, pixels, coordnate, dynLegends, streamKey);
        } catch (err) {
            valErr = err;
        }
        return { result: result, error: valErr };
    }

    function finishInvalid(reason, observed, errObj) {
        self.recordInvalidLayout(streamKey, reason, observed);
        if (cb) cb(errObj);
    }

    getPixels(path, type, function(err, pixels){
        if(err){
            log.error('ImgParser> Fail to get pixels info : ', err);
            if(cb){
                cb(err);
            }
            return;
        }

        var s = pixels && pixels.shape;
        var hasShape = Boolean(s && s.length === 4 && Number.isInteger(s[0]) && s[0] > 0 && s[3] === 4);
        if (!hasShape) {
            var shapeObserved = (s && s.length >= 3) ? (s[1] + 'x' + s[2]) : 'unknown';
            var shapeErr = new Error('INVALID_IMAGE');
            shapeErr.reason = 'invalid-shape';
            finishInvalid('invalid-shape', shapeObserved, shapeErr);
            return;
        }

        var w = s[1], h = s[2];
        var observed = w + 'x' + h;
        if (!Number.isInteger(w) || w < 150 || !Number.isInteger(h) || h < 150) {
            var smallErr = new Error('INVALID_IMAGE');
            smallErr.reason = 'invalid-shape';
            finishInvalid('invalid-shape', observed, smallErr);
            return;
        }
        var compat;
        try {
            compat = layout.assertConfigCompatibleWithCanvas(w, h, airkoreaDustImage);
        } catch (cfgErr) {
            var cfgReason = (cfgErr && cfgErr.reason) ? cfgErr.reason : 'invalid-layout';
            finishInvalid(cfgReason, observed, cfgErr);
            return;
        }

        var explicitSizeLock = compat.explicitSizeLock;
        var expectedStartMs = NaN;
        try {
            if (streamArg && typeof path === 'string') {
                expectedStartMs = layout.frameStart(path, streamArg);
            }
        } catch (_pathErr) {
            // Local test paths are not full AirKorea URLs
        }

        function runSeedOrLlm() {
            var seedProfile = layout.getSeedProfile(w, h);
            if (seedProfile) {
                var legends;
                var okResult = null;
                try {
                    legends = layout.validate(pixels, airkoreaDustImage, {
                        streamType: streamArg,
                        expectedStartMs: Number.isFinite(expectedStartMs) ? expectedStartMs : undefined
                    });
                    okResult = self._buildResult(path, pixels, coordnate, legends, streamKey);
                } catch (seedErr) {
                    var seedReason = (seedErr && seedErr.reason) ? seedErr.reason : 'invalid-layout';
                    finishInvalid(seedReason, observed, seedErr);
                    return;
                }
                if (cb) cb(null, okResult);
                return;
            }

            if (explicitSizeLock) {
                var lockErr = new Error('INVALID_IMAGE');
                lockErr.reason = 'unsupported-canvas';
                finishInvalid('unsupported-canvas', observed, lockErr);
                return;
            }

            if (!llmCalibrator.isAutoCalibrateEnabled(airkoreaDustImage)) {
                var unsupErr = new Error('INVALID_IMAGE');
                unsupErr.reason = 'unsupported-canvas';
                finishInvalid('unsupported-canvas', observed, unsupErr);
                return;
            }

            var reason = 'unsupported-canvas';
            llmCalibrator.calibrateAsync(pixels, {
                streamType: streamArg,
                expectedStartMs: Number.isFinite(expectedStartMs) ? expectedStartMs : undefined,
                config: airkoreaDustImage,
                saveCache: false
            }, function (_calErr, calRes) {
                if (calRes && calRes.ok && calRes.profile) {
                    var calAttempt = tryValidatedProfile(pixels, calRes.profile, null, expectedStartMs);
                    if (calAttempt.result) {
                        layoutStore.saveProfileAsync(calRes.profile, streamArg || 'ANY', airkoreaDustImage, {}, function (saveErr, saveInfo) {
                            if (saveErr || (saveInfo && saveInfo.s3Error)) {
                                var warnMsg = saveErr ? (saveErr.message || saveErr) : saveInfo.s3Error;
                                log.warn('ImgParser> Failed to persist calibrated layout cache: ' +
                                    llmCalibrator.redactSecrets(warnMsg));
                            }
                            log.info('ImgParser> Calibrated new AirKorea layout via ' + calRes.provider +
                                ' (' + calRes.model + ') for ' + observed + ' (stream=' + streamKey +
                                (saveInfo && saveInfo.s3Uploaded && saveInfo.key ? (', s3=' + saveInfo.key) : '') + ')');
                            if (cb) cb(null, calAttempt.result);
                        });
                        return;
                    }
                    if (calAttempt.error && calAttempt.error.reason) {
                        reason = calAttempt.error.reason;
                    }
                } else if (calRes && calRes.reason) {
                    reason = calRes.reason;
                }
                var failErr = new Error('INVALID_IMAGE');
                failErr.reason = reason;
                finishInvalid(reason, observed, failErr);
            });
        }

        if (!explicitSizeLock) {
            layoutStore.getProfileAsync(w, h, streamArg || 'ANY', airkoreaDustImage, {}, function (storeErr, stored) {
                if (storeErr) {
                    var storeReason = (storeErr && storeErr.reason) ? storeErr.reason : 'invalid-dynamic-profile';
                    finishInvalid(storeReason, observed, storeErr);
                    return;
                }
                if (stored && (stored.source !== 'builtin' || !layout.getSeedProfile(w, h))) {
                    var storedAttempt = tryValidatedProfile(pixels, stored,
                        'ImgParser> Matched stored dynamic layout for ' + observed + ' (stream=' + streamKey + ')', expectedStartMs);
                    if (storedAttempt.error) {
                        var cacheReason = (storedAttempt.error && storedAttempt.error.reason) ? storedAttempt.error.reason : 'invalid-dynamic-profile';
                        finishInvalid(cacheReason, observed, storedAttempt.error);
                        return;
                    }
                    if (cb) cb(null, storedAttempt.result);
                    return;
                }
                runSeedOrLlm();
            });
            return;
        }

        runSeedOrLlm();
    });
};

module.exports = AirkoreaImageParser;
