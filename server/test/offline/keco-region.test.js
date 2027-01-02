'use strict';
// AirKorea sido & dust forecast region normalization (#3572, #3577).
// Exercises real kecoRequester.js and kecoController.js in isolation without region.csv.
const test = require('node:test');
const assert = require('node:assert/strict');
const h = require('./harness');

function loadKeco(dustFrcstList = []) {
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
        '../models/modelMinuDustFrcst': {
            find: () => ({
                lean: () => ({
                    exec: cb => cb(null, dustFrcstList)
                })
            })
        },
        '../lib/kecoRequester.js': Keco,
        '../lib/kmaTimeLib': {
            convertYYYYMMDDtoYYYY_MM_DD: d => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`,
            convertYYYY_MM_DDtoYYYYMMDD: d => d.replace(/-/g, '')
        },
        '../lib/aqi.converter': {},
        '../utils/convertGeocode': {}
    }, {log});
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

test('_convertDustFrcstRegion maps all 49 Gangwon/Gyeonggi cities to official AirKorea zones (#3577)', () => {
    const {controller, logs} = loadKeco();

    const yeongdong = ['강릉시', '동해시', '삼척시', '속초시', '태백시', '고성군', '양양군'];
    const yeongseo = [
        '춘천시', '원주시', '홍천군', '횡성군', '영월군', '평창군',
        '정선군', '철원군', '화천군', '양구군', '인제군'
    ];
    for (const province of ['강원도', '강원특별자치도', '강원']) {
        for (const city of yeongdong) {
            assert.equal(controller._convertDustFrcstRegion(province, city), '영동', `${province} ${city}`);
        }
        for (const city of yeongseo) {
            assert.equal(controller._convertDustFrcstRegion(province, city), '영서', `${province} ${city}`);
        }
        assert.equal(controller._convertDustFrcstRegion(province, ''), '영서', `${province} empty`);
    }

    const gyeonggiNorth = [
        '고양시', '고양시덕양구', '구리시', '김포시', '남양주시', '동두천시',
        '양주시', '의정부시', '파주시', '포천시', '가평군', '연천군'
    ];
    const gyeonggiSouth = [
        '수원시', '수원시팔달구', '성남시', '안양시', '부천시', '광명시',
        '평택시', '안산시', '과천시', '오산시', '시흥시', '군포시',
        '의왕시', '하남시', '용인시', '이천시', '안성시', '화성시',
        '광주시', '여주시', '여주군', '양평군'
    ];
    for (const province of ['경기도', '경기']) {
        for (const city of gyeonggiNorth) {
            assert.equal(controller._convertDustFrcstRegion(province, city), '경기북부', `${province} ${city}`);
        }
        for (const city of gyeonggiSouth) {
            assert.equal(controller._convertDustFrcstRegion(province, city), '경기남부', `${province} ${city}`);
        }
        assert.equal(controller._convertDustFrcstRegion(province, ''), '경기남부', `${province} empty`);
    }

    assert.equal(controller._convertDustFrcstRegion('강원특별자치도', '없는시'), '강원');
    assert.equal(controller._convertDustFrcstRegion('경기도', '없는시'), '경기');
    assert.ok(logs.some(line => line.includes('Fail to find region sido=강원')));
    assert.ok(logs.some(line => line.includes('Fail to find region sido=경기')));
});

test('getDustFrcst selects distinct official zone grades for all 5 previously mismatched cities (#3577)', () => {
    const fixture = [
        {
            informData: '2026-10-15',
            informCode: 'PM10',
            informGrade: [
                {region: '영동', grade: '좋음'},
                {region: '영서', grade: '보통'},
                {region: '경기북부', grade: '나쁨'},
                {region: '경기남부', grade: '매우나쁨'}
            ]
        },
        {
            informData: '2026-10-15',
            informCode: 'PM25',
            informGrade: [
                {region: '영동', grade: '좋음'},
                {region: '영서', grade: '보통'},
                {region: '경기북부', grade: '나쁨'},
                {region: '경기남부', grade: '매우나쁨'}
            ]
        }
    ];
    const {controller} = loadKeco(fixture);

    const cases = [
        {town: {region: '강원특별자치도', city: '태백시'}, sido: '영동', grade: 0, str: '좋음'},
        {town: {region: '강원도', city: '태백시'}, sido: '영동', grade: 0, str: '좋음'},
        {town: {region: '경기도', city: '구리시'}, sido: '경기북부', grade: 2, str: '나쁨'},
        {town: {region: '경기도', city: '김포시'}, sido: '경기북부', grade: 2, str: '나쁨'},
        {town: {region: '경기도', city: '양평군'}, sido: '경기남부', grade: 3, str: '매우나쁨'},
        {town: {region: '경기도', city: '하남시'}, sido: '경기남부', grade: 3, str: '매우나쁨'}
    ];

    for (const c of cases) {
        let gotErr;
        let gotList;
        controller.getDustFrcst(c.town, '20261015', (err, list) => {
            gotErr = err;
            gotList = list;
        });
        assert.ifError(gotErr);
        assert.equal(gotList.length, 1);
        assert.equal(gotList[0].date, '20261015');
        assert.deepEqual({...gotList[0].dustForecast}, {
            sido: c.sido,
            PM10Grade: c.grade,
            PM10Str: c.str,
            PM25Grade: c.grade,
            PM25Str: c.str
        }, `${c.town.region} ${c.town.city}`);
    }
});
