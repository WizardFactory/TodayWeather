'use strict';
// AirKorea sido & dust forecast region normalization (#3572).
// Exercises real kecoRequester.js and kecoController.js with repository region.csv in isolation.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const h = require('./harness');

function loadCodeTable() {
    const csv = fs.readFileSync(path.join(__dirname, '../../utils/data/region.csv'), 'utf8');
    return csv.split(/\r?\n/).filter(Boolean).map(line => {
        const cols = line.split(',');
        return {first: cols[0], second: cols[1], regionName: cols[2]};
    });
}

function loadKeco() {
    const logs = [];
    const log = h.logger(logs);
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
    }, {log});
    const controller = h.load('controllers/kecoController.js', {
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
    }, {log, manager: {codeTable: loadCodeTable()}});
    return {keco: new Keco(), controller, logs};
}

test('convertRegionToSido normalizes renamed and merged provinces identically to legacy names', () => {
    const {keco} = loadKeco();
    assert.equal(keco.convertRegionToSido('강원특별자치도'), '강원');
    assert.equal(keco.convertRegionToSido('강원도'), '강원');
    assert.equal(keco.convertRegionToSido('강원'), '강원');

    assert.equal(keco.convertRegionToSido('전북특별자치도'), '전북');
    assert.equal(keco.convertRegionToSido('전북자치도'), '전북');
    assert.equal(keco.convertRegionToSido('전라북도'), '전북');
    assert.equal(keco.convertRegionToSido('전북'), '전북');

    for (const district of ['동구', '서구', '남구', '북구', '광산구']) {
        assert.equal(keco.convertRegionToSido('전남광주통합특별시', district), '광주', district);
    }
    for (const city of ['목포시', '여수시', '순천시', '', undefined]) {
        assert.equal(keco.convertRegionToSido('전남광주통합특별시', city), '전남', String(city));
    }

    assert.equal(keco.convertRegionToSido('광주광역시'), '광주');
    assert.equal(keco.convertRegionToSido('전라남도'), '전남');
    assert.equal(keco.convertRegionToSido('경기도'), '경기');
    assert.equal(keco.convertRegionToSido('서울특별시'), '서울');
    assert.equal(keco.convertRegionToSido('제주특별자치도'), '제주');
    assert.equal(keco.convertRegionToSido('세종특별자치시'), '세종');

    assert.equal(keco.convertRegionToSido(''), '');
    assert.equal(keco.convertRegionToSido('알수없는도'), '');
    assert.equal(keco.convertRegionToSido(undefined), '');
});

test('_convertDustFrcstRegion resolves Gangwon Yeongdong/Yeongseo, Jeonbuk, and Jeonnam-Gwangju', () => {
    const {controller} = loadKeco();
    assert.equal(controller._convertDustFrcstRegion('강원특별자치도', '강릉시'), '영동');
    assert.equal(controller._convertDustFrcstRegion('강원도', '강릉시'), '영동');
    assert.equal(controller._convertDustFrcstRegion('강원특별자치도', '평창군'), '영서');
    assert.equal(controller._convertDustFrcstRegion('강원특별자치도', '춘천시'), '영서');
    assert.equal(controller._convertDustFrcstRegion('강원도', '춘천시'), '영서');

    assert.equal(controller._convertDustFrcstRegion('전북특별자치도', '전주시완산구'), '전북');
    assert.equal(controller._convertDustFrcstRegion('전북자치도', '전주시완산구'), '전북');
    assert.equal(controller._convertDustFrcstRegion('전라북도', '전주시완산구'), '전북');

    for (const district of ['동구', '서구', '남구', '북구', '광산구']) {
        assert.equal(controller._convertDustFrcstRegion('전남광주통합특별시', district), '광주', district);
    }
    for (const city of ['목포시', '여수시', '']) {
        assert.equal(controller._convertDustFrcstRegion('전남광주통합특별시', city), '전남', city);
    }

    assert.equal(controller._convertDustFrcstRegion('경기도', '수원시팔달구'), '경기남부');
    assert.equal(controller._convertDustFrcstRegion('경기도', '의정부시'), '경기북부');
    assert.equal(controller._convertDustFrcstRegion('알수없는도', '없음시'), '');
});
