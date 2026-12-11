'use strict';
const os = require('os');
const path = require('path');
const {createLoader, logger} = require('./air-harness');
const coastlineData = require('../../lib/airkoreaCoastlineData');
const pngEncoder = require('../../lib/airkoreaPngEncoder');
const coastlineCalibrator = require('../../lib/airkoreaCoastlineCalibrator');
const async = require('async');

// Legacy 820x820 nominal 36-band palette
const nominal = [[105,0,0],[130,0,0],[155,0,0],[180,0,0],[205,0,0],[230,0,0],[255,0,0],
    [255,60,60],[255,90,90],[255,120,120],[255,150,150],[100,100,0],[115,115,0],[131,131,0],
    [146,146,0],[162,162,0],[177,177,0],[193,193,0],[208,208,0],[224,224,0],[240,240,0],
    [0,118,0],[0,138,0],[0,157,0],[0,177,0],[0,195,0],[0,216,0],[0,234,0],[0,254,0],
    [100,254,100],[149,254,149],[53,150,249],[76,162,244],[100,175,240],[135,192,232],[152,201,228]];

// Historical 2017 820x830 nominal 37-band palette
const nominal830 = [[104,1,1],[129,0,0],[155,0,0],[179,0,0],[205,0,0],[230,0,0],[248,0,0],
    [255,59,59],[255,90,90],[255,120,120],[255,150,150],[100,100,3],[115,115,0],[131,131,0],
    [146,146,0],[162,162,0],[177,177,0],[193,193,0],[208,208,0],[224,224,0],[239,239,0],
    [0,119,0],[0,138,0],[0,158,0],[0,177,0],[0,196,0],[0,216,0],[0,235,0],[0,255,0],
    [100,255,100],[150,255,150],[53,151,250],[76,163,245],[100,175,240],[135,192,232],[152,201,228],[170,210,225]];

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

const LEGACY_830_ENV = {
    AIRKOREA_KOREA_IMAGE_SIZE_WIDTH: '820',
    AIRKOREA_KOREA_IMAGE_SIZE_HEIGHT: '830',
    AIRKOREA_KOREA_IMAGE_MAP_LEFT: '77',
    AIRKOREA_KOREA_IMAGE_MAP_RIGHT: '663',
    AIRKOREA_KOREA_IMAGE_MAP_TOP: '80',
    AIRKOREA_KOREA_IMAGE_MAP_BOTTOM: '798',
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

function headerInkValue(frame, x, y) {
    if (y < 14 || y > 23) return null;
    if (x >= 60 && x <= 79) return 25;
    if (x >= 130 && x < 202) {
        const bit = Math.floor((x - 130) / 6);
        if (((frame >> bit) & 1) === 1) return 25;
    }
    return null;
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
                if (options.headerTimestamp && !options.unknown) {
                    const ink = headerInkValue(frame, x, y);
                    if (ink !== null) return ink;
                }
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

function pixels830(options = {}) {
    const frames = (options.shape && options.shape[0]) || 48;
    return {shape: options.shape || [frames, 820, 830, 4], get(frame, x, y, channel) {
        if (channel === 3) return 255;
        if (x >= 675 && x <= 698 && y >= 79 && y <= 798) {
            const band = Math.min(36, Math.floor((y - 79) * 37 / 720));
            if (options.badLegend && frame === frames - 1 && band === 10) return 255;
            return nominal830[band][channel];
        }
        if (options.unknown) return 0;
        const band = options.band === undefined ? 31 : options.band;
        return nominal830[band][channel];
    }};
}

/**
 * Construct a synthetic unseen 740x890 GIF pixels object embedding real NIER 09km Korean
 * coastline points and a shifted horizontal legend inside mapArea={44..696, 68..856}.
 */
function pixelsUnseen740(options = {}) {
    const shape = options.shape || [4, 740, 890, 4];
    const frames = shape[0];
    const width = shape[1];
    const height = shape[2];
    const mapArea = {left: 44, right: 696, top: 68, bottom: 856};
    const mw = mapArea.right - mapArea.left;
    const mh = mapArea.bottom - mapArea.top;
    const bar = {xStart: 430, xEnd: 643, yStart: 806, yEnd: 820};
    const box = {left: 414, right: 665, top: 774, bottom: 846};
    const bg = options.bg || legend608Color(420); // ~green Good/Moderate (~56)

    // Precompute dark static Korean coastline mask inside mapArea for fast lookup
    const coastSet = new Set();
    if (!options.omitCoastline) {
        const pts = coastlineData.MAINLAND_POINTS.concat(options.omitJeju ? [] : coastlineData.JEJU_POINTS);
        for (const [nx, ny] of pts) {
            const cx = mapArea.left + Math.round(nx * mw);
            const cy = mapArea.top + Math.round(ny * mh);
            for (let dx = -1; dx <= 1; dx++) {
                for (let dy = -1; dy <= 1; dy++) {
                    const px = cx + dx, py = cy + dy;
                    if (px >= mapArea.left && px < mapArea.right && py >= mapArea.top && py < mapArea.bottom) {
                        coastSet.add(py * width + px);
                    }
                }
            }
        }
    }

    return {
        shape,
        mapArea,
        bar,
        box,
        get(frame, x, y, channel) {
            if (options.alphaOverride) {
                const a = options.alphaOverride(frame, x, y, channel);
                if (a !== undefined) return a;
            }
            if (channel === 3) return 255;
            if (options.allBlack) return 0;
            if (options.blankMap) return 255;

            if (x >= box.left && x <= box.right && y >= box.top && y <= box.bottom) {
                if (x >= bar.xStart && x <= bar.xEnd && y >= bar.yStart && y <= bar.yEnd) {
                    if (options.badLastFrame && frame === frames - 1 && x >= bar.xStart + 150) {
                        return [225, 19, 23][channel];
                    }
                    const mx = Math.min(567, Math.max(354, 354 + (x - bar.xStart)));
                    let lx = mx;
                    if (options.swappedLegend) {
                        if (mx >= 354 && mx <= 383) lx = 506 + (mx - 354);
                        else if (mx >= 506 && mx <= 535) lx = 354 + (mx - 506);
                    }
                    return legend608Color(lx)[channel];
                }
                return 255;
            }

            if (x < mapArea.left || x >= mapArea.right || y < mapArea.top || y >= mapArea.bottom) {
                if (x >= mapArea.left - 1 && x <= mapArea.right && y >= mapArea.top - 1 && y <= mapArea.bottom) {
                    return [48, 48, 48][channel];
                }
                if (!options.omitHeader) {
                    const ink = headerInkValue(frame, x, y);
                    if (ink !== null) return ink;
                }
                return 255;
            }

            if (coastSet.has(y * width + x)) {
                return [42, 42, 42][channel];
            }

            if (options.pixelFn) {
                const custom = options.pixelFn(frame, x, y, channel, bg);
                if (custom !== undefined) return custom;
            }
            return bg[channel];
        }
    };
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

    const defaultEnv = {
        AIRKOREA_LLM_AUTO_CALIBRATE: 'false',
        AIRKOREA_LAYOUT_CACHE_PATH: path.join(os.tmpdir(), 'tw-nonexistent-cache-' + process.pid + '.json'),
        AIRKOREA_LAYOUT_S3_BUCKET: ''
    };
    const env = Object.assign(defaultEnv, options.env || {});

    const overrides = {
        async, 'get-pixels': options.getPixels || ((path,type,cb) => cb(null, options.pixels || pixels())),
        'models/modelMinuDustFrcst.js': queryModel(original), 'models/arpltn.hourly.forecast.js': model,
        'models/modelMsrStnInfo.js': queryModel([{stationName:'synthetic-seoul',geo:[126.978,37.5665]}]),
        'lib/airkoreaPngEncoder.js': pngEncoder,
        'lib/airkoreaCoastlineData.js': coastlineData,
        'lib/airkoreaCoastlineCalibrator.js': coastlineCalibrator,
        'lib/kmaTimeLib.js': {convertYYYY_MM_DD_HHStr2YYYY_MM_DD_HHoZZ: str => str.slice(0,13)+':00',
            toTimeZone: () => new Date('2030-01-01T23:30:00Z')}
    };
    if (options.https) {
        overrides.https = options.https;
    }
    if (options.s3Client) {
        overrides['aws-sdk'] = { S3: function () { return options.s3Client; } };
    }

    const loader = createLoader({
        log: logger(logs),
        allowNodeModules: ['url', 'fs', 'path', 'https', 'zlib', 'crypto'],
        globals: {process: {env, pid: process.pid, nextTick: process.nextTick}},
        overrides
    });
    const config = loader.load('config/config.js');
    if (options.config) Object.assign(config.image.airkorea_korea_image, options.config);
    const Parser = loader.load('lib/airkorea.finedust.image.parser.js');
    const Dust = loader.load('controllers/airkorea.dust.image.controller.js');
    const Hourly = loader.load('controllers/airkorea.hourly.forecast.controller.js');
    const Calibrator = loader.load('lib/airkoreaLlmCalibrator.js');
    const Store = loader.load('lib/airkoreaLayoutStore.js');
    return {loader, config, Parser, Dust, Hourly, Calibrator, Store, parser: new Parser(), dust: new Dust(), hourly: new Hourly(), rows, logs};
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

module.exports = {
    nominal,
    nominal830,
    LEGACY_820_ENV,
    LEGACY_830_ENV,
    legend608Color,
    pixels,
    pixels820,
    pixels830,
    pixelsUnseen740,
    imagePath,
    harness,
    invoke,
    pipeline
};
