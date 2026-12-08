/**
 * Created by Peter on 2017. 11. 3..
 */
"use strict";

var getPixels = require('get-pixels');
var layout = require('./airkoreaImageLayout');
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

AirkoreaImageParser.prototype.getPixelMap = function(path, type, coordnate, cb){
    var self = this;
    var streamKey = self.layoutCounterKey(path);

    getPixels(path, type, function(err, pixels){
        if(err){
            log.error('ImgParser> Fail to get pixels info : ', err);
            if(cb){
                cb(err);
            }
            return;
        }

        var legends;
        try {
            legends = layout.validate(pixels, airkoreaDustImage);
            self.recordValidLayout(streamKey);
        }
        catch (error) {
            var reason = (error && error.reason) ? error.reason : 'invalid-layout';
            var observed = (pixels && Array.isArray(pixels.shape) && pixels.shape.length >= 3)
                ? (pixels.shape[1] + 'x' + pixels.shape[2])
                : 'unknown';
            self.recordInvalidLayout(streamKey, reason, observed);
            if (cb) {
                cb(error);
            }
            return;
        }

        if (legends && legends.profile === '608x772' && legends.projection === 'rect' && !warnedRectFallback) {
            warnedRectFallback = true;
            log.warn('ImgParser> 608x772 using rectangular interpolation for custom COORDI_* override instead of NIER LCC');
        }

        var map_area = (legends && legends.geometry && legends.geometry.pos)
            ? Object.assign({}, legends.geometry.pos)
            : self.getImagePos();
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
            pixels: pixels,
            legends: legends,
            sourcePath: path
        };

        log.info('image count : ', pixels.shape[0]);

        var default_coordinate;
        if (legends && legends.geometry && legends.geometry.geo) {
            var g = legends.geometry.geo;
            default_coordinate = {
                top_left: {lat: g.top_lat, lon: g.left_lon},
                top_right: {lat: g.top_lat, lon: g.right_lon},
                bottom_left: {lat: g.bottom_lat, lon: g.left_lon},
                bottom_right: {lat: g.bottom_lat, lon: g.right_lon}
            };
        } else {
            default_coordinate = self.getDefaultCoordi();
        }
        // map's width&height (count of pixels)
        result.map_width = map_area.right - map_area.left;
        result.map_height = map_area.bottom - map_area.top;
        if(coordnate === null){
            result.map_pixel_distance_width = parseFloat((default_coordinate.top_right.lon - default_coordinate.top_left.lon) / result.map_width);
            result.map_pixel_distance_height = parseFloat((default_coordinate.top_left.lat - default_coordinate.bottom_left.lat) / result.map_height);
        }else{
            result.map_pixel_distance_width = parseFloat((coordnate.top_right.lon - coordnate.top_left.lon) / result.map_width);
            result.map_pixel_distance_height = parseFloat((coordnate.top_left.lat - coordnate.bottom_left.lat) / result.map_height);
        }

        if(cb){
            log.info('Image W: ', result.image_width, 'H: ', result.image_height);
            log.info('Map W: ', result.map_width, 'H: ', result.map_height);
            log.info('One pixel size W: ', result.map_pixel_distance_width, 'H: ', result.map_pixel_distance_height);
            cb(null, result);
        }
    });
};

module.exports = AirkoreaImageParser;
