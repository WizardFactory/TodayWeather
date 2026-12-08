'use strict';
const {createLoader, logger} = require('./air-harness');
const async = require('async');

// Legacy 820x820 nominal 36-band palette
const nominal = [[105,0,0],[130,0,0],[155,0,0],[180,0,0],[205,0,0],[230,0,0],[255,0,0],
    [255,60,60],[255,90,90],[255,120,120],[255,150,150],[100,100,0],[115,115,0],[131,131,0],
    [146,146,0],[162,162,0],[177,177,0],[193,193,0],[208,208,0],[224,224,0],[240,240,0],
    [0,118,0],[0,138,0],[0,157,0],[0,177,0],[0,195,0],[0,216,0],[0,234,0],[0,254,0],
    [100,254,100],[149,254,149],[53,150,249],[76,162,244],[100,175,240],[135,192,232],[152,201,228]];

const LEGACY_820_ENV = {
    AIRKOREA_KOREA_IMAGE_SIZE_WIDTH: '820',
    AIRKOREA_KOREA_IMAGE_SIZE_HEIGHT: '820',
    AIRKOREA_KOREA_IMAGE_MAP_LEFT: '77',
    AIRKOREA_KOREA_IMAGE_MAP_RIGHT: '663',
    AIRKOREA_KOREA_IMAGE_MAP_TOP: '75',
    AIRKOREA_KOREA_IMAGE_MAP_BOTTOM: '794',
    AIRKOREA_KOREA_IMAGE_COORDI_TOP_LAT: '39.3769',
    AIRKOREA_KOREA_IMAGE_COORDI_BOTTOM_LAT: '32.6942',
    AIRKOREA_KOREA_IMAGE_COORDI_LEFT_LON: '123.9523',
    AIRKOREA_KOREA_IMAGE_COORDI_RIGHT_LON: '130.6741'
};

function lerpRgb(a, b, t) {
    return [
        Math.round(a[0] + (b[0] - a[0]) * t),
        Math.round(a[1] + (b[1] - a[1]) * t),
        Math.round(a[2] + (b[2] - a[2]) * t)
    ];
}

function legend608Color(x) {
    if (x <= 383) return lerpRgb([152, 201, 228], [53, 150, 249], (x - 354) / 29);
    if (x <= 398) return lerpRgb([150, 255, 150], [0, 254, 0], (x - 384) / 14);
    if (x <= 444) return lerpRgb([0, 254, 0], [0, 118, 0], (x - 398) / 46);
    if (x <= 505) return lerpRgb([240, 240, 0], [100, 100, 0], (x - 445) / 60);
    if (x <= 534) return lerpRgb([255, 150, 150], [255, 0, 0], (x - 506) / 28);
    return lerpRgb([255, 0, 0], [80, 0, 0], (x - 534) / 33);
}

function pixels(options = {}) {
    const shape = options.shape || [48, 608, 772, 4];
    const frames = shape[0];
    const barTop = options.shiftedLegend ? 704 : 714;
    const barBottom = options.shiftedLegend ? 716 : 726;
    const defaultBg = options.bg || (options.legendX !== undefined ? legend608Color(options.legendX) : [117, 184, 231]);
    return {
        shape,
        get(frame, x, y, channel) {
            if (options.alphaOverride) {
                const a = options.alphaOverride(frame, x, y, channel);
                if (a !== undefined) return a;
            }
            if (channel === 3) return 255;
            if (options.pixelFn) {
                const custom = options.pixelFn(frame, x, y, channel, defaultBg);
                if (custom !== undefined) return custom;
            }
            // White legend box at bottom right (339..588 x 680..751)
            if (x >= 339 && x <= 588 && y >= 680 && y <= 751) {
                if (x >= 354 && x <= 567 && y >= barTop && y <= barBottom) {
                    if (options.badLegend && frame === frames - 1 && x >= 445 && x <= 505) return 255;
                    let lx = x;
                    if (options.swappedLegend) {
                        if (x >= 354 && x <= 383) lx = 506 + (x - 354);
                        else if (x >= 506 && x <= 535) lx = 354 + (x - 506);
                    }
                    if (options.coarseUnusedRed && x >= 522 && x <= 527) {
                        return [205, 40, 74][channel];
                    }
                    if (options.coarseUnusedRed && x >= 528 && x <= 540) {
                        return [225, 19, 23][channel];
                    }
                    return legend608Color(lx)[channel];
                }
                if (options.noWhiteMargin && (y === 711 || y === 729) && x >= 354 && x <= 567) {
                    return [51, 52, 52][channel];
                }
                return 255;
            }
            // Outer map border on 608x772
            if (x < 11 || x >= 597 || y < 42 || y >= 761) {
                if (x >= 10 && x <= 597 && y >= 40 && y <= 761) return [51, 52, 52][channel];
                return 255;
            }
            if (options.unknown) return 0;
            if (options.overlayAt) {
                const ov = options.overlayAt;
                const d = Math.max(Math.abs(x - ov.cx), Math.abs(y - ov.cy));
                if (d === 0) return (ov.core || [51, 52, 52])[channel];
                if (d <= (ov.rHalo || 1)) return (ov.halo || [11, 135, 11])[channel];
                if (ov.radius && d <= ov.radius) return (ov.core || [51, 52, 52])[channel];
            }
            return defaultBg[channel];
        }
    };
}

function pixels820(options = {}) {
    return {shape: options.shape || [48,820,820,4], get(frame,x,y,channel) {
        if (channel === 3) return 255;
        if (x === 680 && y >= 74 && y < 775) {
            const band = Math.min(35, Math.floor((y-74)*36/701));
            if (options.badLegend && frame === 47 && band === 10) return 255;
            return nominal[band][channel]+(options.paletteDelta && band === 21 && channel === 1 ? options.paletteDelta : 0);
        }
        if (options.unknown) return 0;
        const band = options.band === undefined ? 31 : options.band;
        return nominal[band][channel]+(options.paletteDelta && band === 21 && channel === 1 ? options.paletteDelta : 0);
    }};
}

function imagePath(code = 'pm10', day = '2026/12/08', hour = '23') {
    return 'https://www.airkorea.or.kr/dustImage/' + day + '/' + hour + '/09km/AQF.' + day.replace(/\//g,'') +
        '.NIER_09_01.' + (code === 'pm25' ? 'PM2P5' : 'PM10') + '.2days.ani.gif';
}

function harness(options = {}) {
    const rows = [], logs = [];
    const model = {
        find(query) {
            const q = {lean: () => q, sort: () => q, exec(cb) {
                cb(null, rows.filter(row => Object.keys(query).every(k => row[k] === query[k])));
            }}; return q;
        },
        update(query,row,opts,cb) {rows.push(row); cb();},
        remove(query,cb) {if (cb) cb();}
    };
    const original = options.original || ['PM10','PM25'].map(code => {
        const urls = []; urls[code === 'PM10' ? 6 : 7] = imagePath(code.toLowerCase());
        return {dataTime:'2026-12-09 11시 발표',informCode:code,imageUrl:urls};
    });
    function queryModel(rows) {return {find(q) {
        const query = {lean: () => query, exec(cb) {cb(null,rows.filter(row => Object.keys(q).every(k => row[k] === q[k])));}};
        return query;
    }};}
    const loader = createLoader({log: logger(logs), allowNodeModules: ['url'], globals: {process: {env: options.env || {}}}, overrides: {
        async, 'get-pixels': options.getPixels || ((path,type,cb) => cb(null, options.pixels || pixels())),
        'models/modelMinuDustFrcst.js': queryModel(original), 'models/arpltn.hourly.forecast.js': model,
        'models/modelMsrStnInfo.js': queryModel([{stationName:'synthetic-seoul',geo:[126.978,37.5665]}]),
        'lib/kmaTimeLib.js': {convertYYYY_MM_DD_HHStr2YYYY_MM_DD_HHoZZ: str => str.slice(0,13)+':00',
            toTimeZone: () => new Date('2030-01-01T23:30:00Z')}
    }});
    const config = loader.load('config/config.js');
    if (options.config) Object.assign(config.image.airkorea_korea_image, options.config);
    const Parser = loader.load('lib/airkorea.finedust.image.parser.js');
    const Dust = loader.load('controllers/airkorea.dust.image.controller.js');
    const Hourly = loader.load('controllers/airkorea.hourly.forecast.controller.js');
    return {loader, config, Parser, Dust, Hourly, parser: new Parser(), dust: new Dust(), hourly: new Hourly(), rows, logs};
}

function invoke(obj, method, ...args) {
    return new Promise((resolve,reject) => obj[method](...args,(err,value) => err ? reject(err) : resolve(value)));
}

async function pipeline(h, paths, stations) {
    await invoke(h.dust, 'getDustImage', paths || {pubDate:'2026-12-09 11:00',pm10:imagePath(),pm25:imagePath('pm25')});
    h.hourly.airkoreaDustImageMgr = h.dust;
    await invoke(h.hourly, '_updateHourlyForecast', ['pm10','pm25'], stations || [{stationName:'synthetic-seoul',geo:[126.978,37.5665]}]);
    return invoke(h.hourly, 'getForecast', (stations && stations[0] && stations[0].stationName) || 'synthetic-seoul');
}

module.exports = {nominal, LEGACY_820_ENV, legend608Color, pixels, pixels820, imagePath, harness, invoke, pipeline};
