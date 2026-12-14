// Exercise both domestic DB adapters with the fixed September 24 weather fixture.
// Move a synthetic calendar date around the observation to exercise both day types.
'use strict';
process.env.TZ = 'UTC';
process.env.TW_SMOKE_NOW = '2026-09-24T00:10:00.000Z';
const assert = require('node:assert/strict');
const {createHarness, makeFixture, locations} = require('./rss-response-smoke');

function directRequest(router) {
    return new Promise((resolve, reject) => {
        const url = '/coord/37.5665,126.978';
        const req = {method: 'GET', url, originalUrl: '/v000903/kma' + url, baseUrl: '/v000903/kma',
            headers: {}, query: {temperatureUnit: 'C'}, sessionID: 'synthetic-smoke'};
        const headers = {'cache-control': 'max-age=120, s-maxage=200, stale-if-error=60', vary: 'Origin'};
        const res = {
            __: key => require('../../locales/ko.json')[key] || key,
            getLocale: () => 'ko',
            setHeader(name, value) { headers[name.toLowerCase()] = value; },
            getHeader(name) { return headers[name.toLowerCase()]; },
            vary(name) { headers.vary += ', ' + name; },
            json(body) { resolve({body, headers}); }
        };
        router.handle(req, res, err => reject(err || new Error('No JSON response')));
    });
}

async function run() {
    for (const db of ['1.0', '2.0']) {
        const fixture = makeFixture(locations[0], 'newer');
        fixture.zoneRows = [];
        fixture.arpltnInfo = {arpltn: undefined, list: undefined, stnList: []};
        let termDate = '2026-09-24';
        let annualReads = 0;
        const calendar = {readYear(year) {
            annualReads++;
            return {year, terms: [{id: 'solar-315', nameKo: '입춘', date: termDate}]};
        }};
        const modules = {'./calendar': calendar};

        async function request(locale, temperatureUnit, addr = false) {
            const strings = require('../../locales/' + locale + '.json');
            const env = createHarness(db, fixture, {modules, translate: key => strings[key] || key});
            return (await env.request({temperatureUnit}, {locale, addr})).body;
        }

        for (const day of ['2026-09-24', '2026-09-25']) {
            termDate = day;
            const {current} = await request('ko', 'C');
            assert.equal(current.summary, '어제와 비슷, 맑음', db + '/' + day);
            assert.equal(current.summaryWeather, '어제와 비슷, 맑음');
            assert.equal(Object.hasOwn(current, 'summaryAir'), false);
            assert.equal(Object.hasOwn(current, 'arpltn'), false);
            assert.equal(Object.hasOwn(current, 'summaryForDate'), false);
        }
        termDate = '2026-09-24';
        const english = (await request('en', 'C')).current;
        assert.equal(english.summary, 'Similar to yesterday, Clear');
        assert.equal(english.summaryWeather, 'Similar to yesterday, Clear');
        const fahrenheit = await request('ko', 'F', true);
        assert.equal(fahrenheit.units.temperatureUnit, 'F');
        assert.equal(fahrenheit.current.t1h, 68);
        assert.equal(fahrenheit.current.summary, '어제와 비슷, 맑음');
        assert.equal(Object.hasOwn(fahrenheit.current, 'summaryForDate'), false);

        const areaCode = require('../../lib/kmaWarningZones').zonesForTown(fixture.place.town)[0];
        fixture.zoneRows.push({active: true, areaCode, warnVar: 3, warnStress: 0});
        const air = {stationName: '중구', dataTime: '2026-09-24 09:00', pm25Value: 200, pm25Grade: 4};
        fixture.arpltnInfo = {arpltn: air, list: [air], stnList: [[air]]};
        for (const day of ['2026-09-24', '2026-09-25']) {
            termDate = day;
            const {current} = await request('ko', 'C');
            assert.equal(current.summary, '한파주의보, 초미세먼지 매우나쁨', db + '/' + day);
            assert.equal(current.summaryWeather, '한파주의보, 어제와 비슷');
            assert.equal(current.summaryAir, '초미세먼지 200 매우나쁨');
            assert.equal(Object.hasOwn(current, 'summaryForDate'), false);
        }

        const env = createHarness(db, fixture, {modules});
        const route = env.router.stack.find(layer => layer.route && layer.route.path === '/coord/:loc').route;
        const summaryLayer = route.stack[env.methods.indexOf('getSummaryAfterUnitConverter')];
        const makeSummary = summaryLayer.handle;
        let missingList = false;
        summaryLayer.handle = (req, res, next) => {
            req.current.summaryForDate = '2001-03-20';
            if (missingList) delete req.currentList;
            makeSummary(req, res, next);
        };
        const dated = await directRequest(env.router);
        assert.equal(Object.hasOwn(dated.body.current, 'summaryForDate'), false);
        assert.equal(dated.headers.vary, 'Origin, Accept-Language, Cookie');
        assert.equal(dated.headers['cache-control'], 'max-age=120, s-maxage=120, must-revalidate');

        missingList = true;
        const empty = await directRequest(env.router);
        assert.equal(Object.hasOwn(empty.body.current, 'summaryForDate'), false);
        assert.equal(empty.headers.vary, 'Origin, Accept-Language, Cookie');
        assert.equal(empty.headers['cache-control'], 'max-age=120, s-maxage=200, stale-if-error=60');

        missingList = false;
        fixture.country = 'JP';
        const foreign = await directRequest(env.router);
        assert.equal(foreign.body.current.summary, '한파주의보, 초미세먼지 매우나쁨');
        assert.equal(Object.hasOwn(foreign.body.current, 'summaryForDate'), false);
        assert.equal(foreign.headers['cache-control'], 'max-age=120, s-maxage=200, stale-if-error=60');
        assert.equal(annualReads, 0, 'weather summary never consults the annual calendar');
    }
    console.log('Both domestic DB modes preserve legacy summaries, units, locale and response headers');
}
run().catch(err => { console.error(err); process.exitCode = 1; });
