'use strict';
// Offline T0 contract & validator unit tests for the 97-city KMA verification suite (#3586).
// Passes explicit `now` timestamps so every test is immune to +400d clock-shift CI.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const async = require('async');
const h = require('./harness');
const managerHarness = require('./current-manager-harness');
const verifier = require('../../../scripts/verification/verify-97-cities');

const serverRoot = path.resolve(__dirname, '../..');
const manifest = verifier.loadManifest(path.join(__dirname, 'fixtures/kma-97-cities-manifest.json'));

function loadResolvers() {
    const {m} = managerHarness.load({
        fs: {readFileSync: file => fs.readFileSync(path.resolve(serverRoot, file))}
    });
    m.makeRegIdTable();

    const csvLines = fs.readFileSync(path.join(serverRoot, 'utils/data/kma_forecast_land_zones.csv'), 'utf8')
        .split(/\r?\n/)
        .filter(line => line && !line.startsWith('#') && !line.startsWith('REG_ID,'));
    const zoneRows = csvLines.map(line => {
        const [regId, regName] = line.split(',');
        return {regId, regName, regSp: 'C'};
    });
    const fakeZoneModel = {
        find(query) {
            const res = zoneRows.filter(row => Object.keys(query).every(k => k === 'retired' ? true : row[k] === query[k]));
            return {lean: () => ({exec: cb => cb(null, res)})};
        }
    };
    const ZoneController = h.load('controllers/kma/kma.forecast.zone.controller.js', {
        request: () => {},
        async,
        fs,
        path,
        '../../models/kma/kma.forecast.zone.model': fakeZoneModel,
        '../../lib/dataGoKrRejection': require('../../lib/dataGoKrRejection')
    }, {log: h.logger([]), setImmediate, __dirname: path.join(serverRoot, 'controllers/kma')});
    const zoneCtrl = new ZoneController([]);

    const Keco = h.load('lib/kecoRequester.js', {
        async: {},
        './airkoreaObservation': {create: () => ({})},
        '../models/arpltnKeco.js': {},
        '../models/modelMsrStnInfo.js': {},
        '../models/modelMinuDustFrcst': {},
        '../models/sido.arpltn.keco.model': {},
        '../controllers/airkorea.hourly.forecast.controller': function () {},
        '../lib/kmaTimeLib': {},
        '../config/config': {},
        '../s3/controller.s3': function () {},
        dnscache: () => ({})
    }, {log: h.logger([])});
    const kecoCtrl = h.load('controllers/kecoController.js', {
        async: {},
        '../models/sido.arpltn.keco.model': {},
        '../models/arpltnTownKeco': {},
        '../models/arpltnKeco.js': {},
        '../models/modelMsrStnInfo.js': {},
        '../models/modelMinuDustFrcst': {},
        '../lib/kecoRequester.js': Keco,
        '../lib/kmaTimeLib': {},
        '../lib/aqi.converter': {},
        '../utils/convertGeocode': {}
    }, {log: h.logger([])});

    const regions = require('../../lib/kmaForecastRegions');
    const warningZones = require('../../lib/kmaWarningZones');

    return {m, zoneCtrl, kecoCtrl, regions, warningZones};
}

// ------------------------------------------------------------------
// T0: Manifest integrity & 99-entry resolver regression
// ------------------------------------------------------------------
test('T0: manifest contains 97 unique KMA stnIds, 2 regression points, 14 tier1 cities, and 6 knownGap zones', () => {
    assert.equal(manifest.cities.length, 99);
    const kmaStations = manifest.cities.filter(c => c.stnId !== null);
    const regressionPoints = manifest.cities.filter(c => c.stnId === null);
    const tier1 = manifest.cities.filter(c => c.tier1 === true);
    const knownGaps = manifest.cities.filter(c => Boolean(c.knownGap));

    assert.equal(kmaStations.length, 97);
    assert.equal(new Set(kmaStations.map(c => c.stnId)).size, 97);
    assert.equal(regressionPoints.length, 2);
    assert.deepEqual(regressionPoints.map(c => c.name).sort(), ['대구 군위군', '인천 검단구']);
    assert.equal(tier1.length, 14);
    assert.deepEqual(
        knownGaps.map(c => c.stnId).sort(),
        ['100', '102', '135', '169', '185', '188']
    );
});

test('T0: all 99 manifest entries match getRegIdByTown (immutable), findForecastZoneByName, _convertDustFrcstRegion, kmaForecastRegions, and kmaWarningZones', () => {
    const {m, zoneCtrl, kecoCtrl, regions, warningZones} = loadResolvers();

    const resolveRegId = (region, city) => {
        let outErr, outVal;
        m.getRegIdByTown(region, city, (err, val) => { outErr = err; outVal = val; });
        return {err: outErr, val: outVal};
    };

    for (const entry of manifest.cities) {
        const label = `${entry.stnId || 'reg'}:${entry.name} (${entry.region} ${entry.city} ${entry.town})`;

        // 1. getRegIdByTown called twice + mutate first copy to verify immutability
        const first = resolveRegId(entry.region, entry.city);
        assert.equal(first.err, 0, 'getRegIdByTown #1 err for ' + label);
        assert.equal(String(first.val.pointNumber), entry.expectedPointNumber, 'pointNumber #1 for ' + label);
        assert.equal(String(first.val.cityCode), entry.expectedCityCode, 'cityCode #1 for ' + label);

        first.val.pointNumber = '999';
        first.val.cityCode = 'MUTATED';

        const second = resolveRegId(entry.region, entry.city);
        assert.equal(second.err, 0, 'getRegIdByTown #2 err for ' + label);
        assert.equal(String(second.val.pointNumber), entry.expectedPointNumber, 'pointNumber #2 immutability for ' + label);
        assert.equal(String(second.val.cityCode), entry.expectedCityCode, 'cityCode #2 immutability for ' + label);

        // 2. findForecastZoneByName(region, city, town)
        let zoneRows = [];
        zoneCtrl.findForecastZoneByName(entry.region, entry.city, entry.town).exec((err, rows) => {
            assert.ifError(err);
            zoneRows = rows || [];
        });
        assert.equal(zoneRows.length, 1, 'findForecastZoneByName count for ' + label);
        assert.equal(zoneRows[0].regId, entry.expectedMidTemp, 'expectedMidTemp for ' + label);

        // 3. _convertDustFrcstRegion
        const dust = kecoCtrl._convertDustFrcstRegion(entry.region, entry.city);
        assert.equal(dust, entry.expectedDustZone, 'expectedDustZone for ' + label);

        // 4. kmaForecastRegions.forProvince
        const office = regions.forProvince(entry.region);
        assert.ok(office, 'forProvince present for ' + label);
        assert.equal(office.stationId, entry.expectedNarrativeStationId, 'expectedNarrativeStationId for ' + label);

        // 5. kmaWarningZones.zonesForTown
        const zones = warningZones.zonesForTown({
            first: entry.region,
            second: entry.city,
            third: entry.town
        }).slice().sort();
        assert.deepEqual(zones, entry.expectedWarningZones, 'expectedWarningZones for ' + label);
    }
});

// ------------------------------------------------------------------
// Validator unit tests (explicit `now` — immune to +400d clock shift)
// ------------------------------------------------------------------
const FIXED_NOW = '2026-10-15T14:30:00+09:00'; // 14:30 KST
const FIXED_NOW_MS = Date.parse(FIXED_NOW);
const SEOUL = manifest.cities.find(c => c.stnId === '108');
const BUSAN = manifest.cities.find(c => c.stnId === '159');
const INCHEON = manifest.cities.find(c => c.stnId === '112');

function makeHealthyResponse(city, overrides) {
    const startMs = Date.parse('2026-10-15T12:00:00+09:00');
    const short = [];
    for (let i = 0; i < 41; i++) {
        const slotMs = startMs + i * 3 * 3600 * 1000;
        const kst = new Date(slotMs + 9 * 3600 * 1000);
        const y = kst.getUTCFullYear();
        const mo = String(kst.getUTCMonth() + 1).padStart(2, '0');
        const da = String(kst.getUTCDate()).padStart(2, '0');
        const hh = String(kst.getUTCHours()).padStart(2, '0');
        short.push({
            date: `${y}${mo}${da}`,
            time: `${hh}00`,
            t3h: 18 + (i % 5),
            tmn: -50, // Legitimate sentinel on non-extrema short slots; must NOT fail
            tmx: -50,
            currentIndex: i === 1
        });
    }

    const dailyData = [];
    const baseDayMs = Date.parse('2026-10-15T00:00:00+09:00');
    for (let offset = -7; offset <= 10; offset++) {
        const dMs = baseDayMs + offset * 24 * 3600 * 1000;
        const kst = new Date(dMs + 9 * 3600 * 1000);
        const y = kst.getUTCFullYear();
        const mo = String(kst.getUTCMonth() + 1).padStart(2, '0');
        const da = String(kst.getUTCDate()).padStart(2, '0');
        const row = {
            date: `${y}${mo}${da}`,
            fromToday: offset,
            tmn: 10 + (offset % 3),
            tmx: 22 + (offset % 4),
            sunrise: `${y}.${mo}.${da} 06:35`,
            sunset: `${y}.${mo}.${da} 17:55`
        };
        if (offset >= 0) {
            row.skyAm = 'sun';
            row.skyPm = 'cloud';
            if (offset <= 2) {
                row.ultrv = 5;
                row.fsn = 42;
                row.fsnGrade = 1;
                row.dustForecast = {sido: city.expectedDustZone, pm10Grade: 1, pm25Grade: 1};
            }
        }
        dailyData.push(row);
    }

    const body = {
        source: 'KMA',
        country: 'KR',
        units: Object.assign({}, verifier.DEFAULT_UNITS),
        location: {
            lat: Number(city.lat.toFixed(3)),
            long: Number(city.lon.toFixed(3))
        },
        currentPubDate: '202610151400',
        shortestPubDate: '2026-10-15 13:30',
        current: {
            date: '20261015',
            time: '1400',
            stnDateTime: '2026.10.15 14:00',
            t1h: 21.3,
            skyIcon: 'sun',
            yesterday: {
                date: '20261014',
                time: '1400',
                t1h: 20.1,
                comparisonAvailable: true
            },
            summary1st: '어제보다 1℃ 높음, 맑음',
            summary1stMeta: {
                kind: 'comparison',
                id: 'kr:20261015:comparison',
                validFrom: Math.floor(FIXED_NOW_MS / 1000) - 60,
                expiresAt: Math.floor(FIXED_NOW_MS / 1000) + 540
            },
            summary2nd: '최고 22℃, 최저 10℃',
            summary2ndMeta: {
                kind: 'range',
                id: 'kr:20261015:range',
                validFrom: Math.floor(FIXED_NOW_MS / 1000) - 60,
                expiresAt: Math.floor(FIXED_NOW_MS / 1000) + 540
            },
            arpltn: {
                dataTime: '2026-10-15 14:00',
                pm25Value: 18,
                pm25Grade: 2,
                pm25Value24: 16,
                pm25Grade24: 2,
                pm10Value: 32,
                pm10Grade: 2,
                pm10Value24: 30,
                pm10Grade24: 1,
                khaiValue: 55,
                khaiGrade: 2
            }
        },
        short,
        shortest: [
            {date: '20261015', time: '1500', pubDate: '2026-10-15 13:30'},
            {date: '20261015', time: '1600', pubDate: '2026-10-15 13:30'}
        ],
        midData: {
            landPubDate: '2026-10-15 06:00',
            tempPubDate: '2026-10-15 06:00',
            dailyStatus: {healthy: true, reasons: [], unavailableDates: []},
            dailyData
        },
        airInfoList: [
            {
                source: 'airkorea',
                last: {dataTime: '2026-10-15 14:00', stationName: '종로구'},
                forecastSource: 'kaq',
                forecastPubDate: '2026-10-15 11:00',
                pollutants: {
                    pm25: {
                        hourly: [
                            {date: '2026-10-15 15:00', val: 19, grade: 2, pubDate: '2026-10-15 11:00'},
                            {date: '2026-10-15 16:00', val: 20, grade: 2, pubDate: '2026-10-15 11:00'}
                        ]
                    }
                }
            }
        ],
        forecastNarrative: {
            stationId: city.expectedNarrativeStationId,
            text: '맑은 날씨가 이어지겠습니다.'
        }
    };

    if (typeof overrides === 'function') {
        overrides(body);
    }
    return {
        statusCode: 200,
        latencyMs: 420,
        body
    };
}

test('validator: healthy response passes all axes and computes 6-day midTempSignature', () => {
    const res = verifier.validateCityResponse(SEOUL, makeHealthyResponse(SEOUL), {
        now: FIXED_NOW,
        airkoreaProbe: true
    });
    assert.equal(res.status, 'PASS', JSON.stringify(res.axes, null, 2));
    assert.ok(typeof res.midTempSignature === 'string' && res.midTempSignature.includes('5:') && res.midTempSignature.includes('10:'));
});

test('validator: parseKstTimestamp treats timezone-less strings as KST (+09:00) and supports 24:00 rollover', () => {
    assert.equal(verifier.parseKstTimestamp('2026-10-15 14:00'), Date.parse('2026-10-15T05:00:00Z'));
    assert.equal(verifier.parseKstTimestamp('2026.10.15 14:00'), Date.parse('2026-10-15T05:00:00Z'));
    assert.equal(verifier.parseKstTimestamp('202610151400'), Date.parse('2026-10-15T05:00:00Z'));
    assert.equal(verifier.parseKstTimestamp('2026-10-15 24:00'), Date.parse('2026-10-15T15:00:00Z'));
    assert.equal(verifier.parseKstTimestamp('2026-10-15T05:00:00Z'), Date.parse('2026-10-15T05:00:00Z'));
});

test('validator: -50 sentinel fails on current.t1h, yesterday.t1h, short[].t3h, and dailyData[].tmn', () => {
    const rCurrent = verifier.validateCityResponse(SEOUL, makeHealthyResponse(SEOUL, b => { b.current.t1h = -50; }), {now: FIXED_NOW});
    assert.equal(rCurrent.axes.current.status, 'FAIL');
    assert.ok(rCurrent.axes.current.findings.some(f => f.code === 'CURRENT_T1H_INVALID'));

    const rYest = verifier.validateCityResponse(SEOUL, makeHealthyResponse(SEOUL, b => { b.current.yesterday.t1h = -50; }), {now: FIXED_NOW});
    assert.equal(rYest.axes.current.status, 'FAIL');
    assert.ok(rYest.axes.current.findings.some(f => f.code === 'YESTERDAY_T1H_INVALID'));

    const rShort = verifier.validateCityResponse(SEOUL, makeHealthyResponse(SEOUL, b => { b.short[3].t3h = -50; }), {now: FIXED_NOW});
    assert.equal(rShort.axes.short.status, 'FAIL');
    assert.ok(rShort.axes.short.findings.some(f => f.code === 'SHORT_T3H_INVALID'));

    const rDaily = verifier.validateCityResponse(SEOUL, makeHealthyResponse(SEOUL, b => {
        b.midData.dailyData.find(d => d.fromToday === 6).tmn = -50;
    }), {now: FIXED_NOW});
    assert.equal(rDaily.axes.daily.status, 'FAIL');
    assert.equal(rDaily.midTempSignature, null);
});

test('validator: truncated +3d daily fails and is excluded from collision hash', () => {
    const r = verifier.validateCityResponse(SEOUL, makeHealthyResponse(SEOUL, b => {
        b.midData.dailyData = b.midData.dailyData.filter(d => d.fromToday <= 3);
    }), {now: FIXED_NOW});
    assert.equal(r.status, 'FAIL');
    assert.equal(r.axes.daily.status, 'FAIL');
    assert.ok(r.axes.daily.findings.some(f => f.code === 'DAILY_HORIZON_TRUNCATED'));
    assert.equal(r.midTempSignature, null);

    const col = verifier.detectCrossCityCollisions([r]);
    assert.equal(col.status, 'NOT_RUN');
    assert.equal(col.eligibleCount, 0);
});

test('validator: 00-06 KST +9d horizon passes daily check and yields NOT_RUN for 6-day collision check', () => {
    const earlyNow = '2026-10-15T03:30:00+09:00';
    const r = verifier.validateCityResponse(SEOUL, makeHealthyResponse(SEOUL, b => {
        b.current.stnDateTime = '2026.10.15 03:00';
        b.shortestPubDate = '2026-10-15 02:30';
        b.shortest.forEach(s => { s.pubDate = '2026-10-15 02:30'; });
        b.current.arpltn.dataTime = '2026-10-15 03:00';
        b.airInfoList[0].last.dataTime = '2026-10-15 03:00';
        b.airInfoList[0].forecastPubDate = '2026-10-14 23:00';
        b.airInfoList[0].pollutants.pm25.hourly.forEach(s => { s.pubDate = '2026-10-14 23:00'; });
        b.midData.landPubDate = '2026-10-14 18:00';
        b.midData.tempPubDate = '2026-10-14 18:00';
        b.midData.dailyData = b.midData.dailyData.filter(d => d.fromToday <= 9);
    }), {now: earlyNow});
    assert.equal(r.axes.daily.status, 'PASS');
    assert.equal(r.midTempSignature, null);

    const col = verifier.detectCrossCityCollisions([r]);
    assert.equal(col.status, 'NOT_RUN');
    assert.equal(col.eligibleCount, 0);
});

test('validator: valid 6-day cross-city collision across different expectedMidTemp warns; same expectedMidTemp passes', () => {
    const rSeoul = verifier.validateCityResponse(SEOUL, makeHealthyResponse(SEOUL), {now: FIXED_NOW});
    const rBusan = verifier.validateCityResponse(BUSAN, makeHealthyResponse(BUSAN), {now: FIXED_NOW});
    // Both fixtures have identical +5..+10d temperatures while expectedMidTemp differs (11B10101 vs 11H20201)
    const warnCol = verifier.detectCrossCityCollisions([rSeoul, rBusan]);
    assert.equal(warnCol.status, 'WARN');
    assert.equal(warnCol.eligibleCount, 2);
    assert.equal(warnCol.collisions.length, 1);
    assert.deepEqual(warnCol.collisions[0].midTemps, [SEOUL.expectedMidTemp, BUSAN.expectedMidTemp].sort());

    // Distinct temperatures across Seoul & Busan -> PASS
    const rBusanDistinct = verifier.validateCityResponse(BUSAN, makeHealthyResponse(BUSAN, b => {
        b.midData.dailyData.filter(d => d.fromToday >= 5).forEach(d => { d.tmx += 5; });
    }), {now: FIXED_NOW});
    const passCol = verifier.detectCrossCityCollisions([rSeoul, rBusanDistinct]);
    assert.equal(passCol.status, 'PASS');
    assert.equal(passCol.collisions.length, 0);

    // Same expectedMidTemp (인천 112 and 검단구 both 11B20201) -> PASS even with identical temperatures
    const geomdan = manifest.cities.find(c => c.name === '인천 검단구');
    const rIncheon = verifier.validateCityResponse(INCHEON, makeHealthyResponse(INCHEON), {now: FIXED_NOW});
    const rGeomdan = verifier.validateCityResponse(geomdan, makeHealthyResponse(geomdan), {now: FIXED_NOW});
    const sameZoneCol = verifier.detectCrossCityCollisions([rIncheon, rGeomdan]);
    assert.equal(sameZoneCol.status, 'PASS');
});

test('validator: stale arpltn.dataTime (>=8h) fails; mixed per-station forecast pubDate warns; stale newest (>15h) fails', () => {
    const rStaleObs = verifier.validateCityResponse(SEOUL, makeHealthyResponse(SEOUL, b => {
        b.current.arpltn.dataTime = '2026-10-15 06:00'; // 8.5h old
    }), {now: FIXED_NOW});
    assert.equal(rStaleObs.axes.air.status, 'FAIL');
    assert.ok(rStaleObs.axes.air.findings.some(f => f.code === 'ARPLTN_STALE'));

    const rMixedPub = verifier.validateCityResponse(SEOUL, makeHealthyResponse(SEOUL, b => {
        b.airInfoList[0].pollutants.pm25.hourly[0].pubDate = '2026-10-15 11:00'; // 3.5h old (newest <= 15h)
        b.airInfoList[0].pollutants.pm25.hourly[1].pubDate = '2026-10-15 05:00'; // older trailing row
    }), {now: FIXED_NOW});
    assert.equal(rMixedPub.axes.air.status, 'WARN');
    assert.ok(rMixedPub.axes.air.findings.some(f => f.code === 'AIR_FORECAST_MIXED_PUBDATE'));

    const rStaleForecast = verifier.validateCityResponse(SEOUL, makeHealthyResponse(SEOUL, b => {
        b.airInfoList[0].forecastPubDate = '2026-10-14 22:00'; // 16.5h old
        b.airInfoList[0].pollutants.pm25.hourly.forEach(s => { s.pubDate = '2026-10-14 22:00'; });
    }), {now: FIXED_NOW});
    assert.equal(rStaleForecast.axes.air.status, 'FAIL');
    assert.ok(rStaleForecast.axes.air.findings.some(f => f.code === 'AIR_FORECAST_STALE'));
});

test('validator: string AQI grade fails, comparisonAvailable:false warns, and empty airInfoList fails', () => {
    const rStringGrade = verifier.validateCityResponse(SEOUL, makeHealthyResponse(SEOUL, b => {
        b.current.arpltn.pm25Grade = '2';
    }), {now: FIXED_NOW});
    assert.equal(rStringGrade.axes.air.status, 'FAIL');
    assert.ok(rStringGrade.axes.air.findings.some(f => f.code === 'AQI_GRADE_NOT_NUMERIC'));

    const rCompFalse = verifier.validateCityResponse(SEOUL, makeHealthyResponse(SEOUL, b => {
        b.current.yesterday = {missing: true, comparisonAvailable: false};
    }), {now: FIXED_NOW});
    assert.equal(rCompFalse.status, 'WARN');
    assert.equal(rCompFalse.axes.current.status, 'WARN');
    assert.ok(rCompFalse.axes.current.findings.some(f => f.code === 'YESTERDAY_COMPARISON_UNAVAILABLE'));

    const rEmptyAir = verifier.validateCityResponse(SEOUL, makeHealthyResponse(SEOUL, b => {
        b.airInfoList = [];
    }), {now: FIXED_NOW});
    assert.equal(rEmptyAir.axes.air.status, 'FAIL');
    assert.ok(rEmptyAir.axes.air.findings.some(f => f.code === 'AIR_INFO_LIST_EMPTY'));
});

test('validator: summarizeRun aggregates counts, overallStatus, and markdown output', () => {
    const rPass = verifier.validateCityResponse(SEOUL, makeHealthyResponse(SEOUL), {now: FIXED_NOW});
    const rWarn = verifier.validateCityResponse(BUSAN, makeHealthyResponse(BUSAN, b => {
        b.current.yesterday = {missing: true, comparisonAvailable: false};
        b.midData.dailyData.filter(d => d.fromToday >= 5).forEach(d => { d.tmx += 3; });
    }), {now: FIXED_NOW});
    const summary = verifier.summarizeRun([rPass, rWarn], null, {tier: 't1', baseUrl: 'https://example.test'});
    assert.equal(summary.overallStatus, 'WARN');
    assert.deepEqual(summary.counts, {total: 2, pass: 1, warn: 1, fail: 0});
    assert.equal(summary.crossCityCollisions.status, 'PASS');
    const md = verifier.formatSummaryMarkdown(summary);
    assert.ok(md.includes('97-City KMA Verification Summary'));
    assert.ok(md.includes('YESTERDAY_COMPARISON_UNAVAILABLE'));
});
