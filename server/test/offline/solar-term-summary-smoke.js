// Exercise both domestic DB adapters with the fixed September 24 weather fixture.
// Move a synthetic calendar date around the observation to exercise both day types.
'use strict';
process.env.TZ = 'UTC';
process.env.TW_SMOKE_NOW = '2026-09-24T00:10:00.000Z';
const assert = require('node:assert/strict');
const {createHarness, makeFixture, locations} = require('./rss-response-smoke');

async function rankedAcceptance(criterion) {
    const ko = require('../../locales/ko.json');
    for (const db of ['1.0', '2.0']) {
        const fixture = makeFixture(locations[0], 'newer');
        fixture.zoneRows = [];
        fixture.arpltnInfo = {stnList: []};
        const env = createHarness(db, fixture, {translate: key => ko[key] || key,
            modules: {'./solarTerms/calendar': {readYear: () => null}}});
        // Station minute observations use a dot before the hour on the wire.
        const route = env.router.stack.find(layer => layer.route && layer.route.path === '/coord/:loc').route;
        const conversion = route.stack[env.methods.indexOf('convertUnits')];
        const convert = conversion.handle;
        conversion.handle = (req, res, next) => {
            req.current.stnDateTime = '2026.09.24.09:05';
            req.current.liveTime = '0905';
            convert(req, res, next);
        };
        const {body: {current}} = await env.request({temperatureUnit: 'C'}, {locale: 'ko'});
        if (criterion === 'AC1') {
            assert.equal(current.summary1st, '어제와 비슷, 맑음', db + ' quiet fallback');
            assert.equal(current.summary2nd, '최고 28℃, 최저 18℃', db + ' quiet range');
        } else {
            const validFrom = Date.parse(process.env.TW_SMOKE_NOW) / 1000;
            assert.deepEqual(current.summary1stMeta, {
                kind: 'comparison', id: 'kr:20260924:comparison', validFrom, expiresAt: validFrom + 600
            }, db + ' typed expiring row');
            assert.equal(current.summary, '어제와 비슷, 맑음');
            assert.equal(current.summary2ndMeta.validFrom, validFrom);
            assert.equal(current.summary2ndMeta.expiresAt, current.summary1stMeta.expiresAt);
            assert.equal(Object.hasOwn(current, 'summaryForDate'), false);
        }
    }
    console.log(criterion + ' ranked summary acceptance passed in both DB modes');
}

function directRequest(router, {version = 'v000903', locale = 'ko', path = '/coord/37.5665,126.978'} = {}) {
    return new Promise((resolve, reject) => {
        const req = {method: 'GET', url: path, originalUrl: '/' + version + '/kma' + path, baseUrl: '/' + version + '/kma',
            headers: {}, query: {temperatureUnit: 'C'}, sessionID: 'synthetic-smoke'};
        const headers = {'cache-control': 'max-age=120, s-maxage=200, stale-if-error=60', vary: 'Origin'};
        const res = {
            __: key => require('../../locales/ko.json')[key] || key,
            getLocale: () => locale,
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
        let calendarFails = false;
        const calendar = {readYear(year) {
            annualReads++;
            if (calendarFails) throw new Error('annual calendar unavailable');
            return {year, terms: [{id: 'solar-315', nameKo: '입춘', date: termDate}]};
        }};
        const modules = {'./solarTerms/calendar': calendar};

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
            assert.equal(current.summary1st, day === '2026-09-24' ? '입춘' : '어제와 비슷, 맑음');
            assert.equal(current.summary2nd, '최고 28℃, 최저 18℃');
        }
        termDate = '2026-09-24';
        const english = (await request('en', 'C')).current;
        assert.equal(english.summary, 'Similar to yesterday, Clear');
        assert.equal(english.summaryWeather, 'Similar to yesterday, Clear');
        assert.equal(Object.hasOwn(english, 'summary1st'), false);
        assert.equal(annualReads, 2, 'non-Korean request skips the calendar');
        const fahrenheit = await request('ko', 'F', true);
        assert.equal(fahrenheit.units.temperatureUnit, 'F');
        assert.equal(fahrenheit.current.t1h, 68);
        assert.equal(fahrenheit.current.summary, '어제와 비슷, 맑음');
        assert.equal(Object.hasOwn(fahrenheit.current, 'summaryForDate'), false);
        assert.equal(fahrenheit.current.summary1st, '입춘');
        assert.equal(fahrenheit.current.summary2nd, '최고 82℉, 최저 64℉');

        calendarFails = true;
        const unavailableCalendar = (await request('ko', 'C')).current;
        assert.equal(unavailableCalendar.summary1st, '어제와 비슷, 맑음');
        assert.equal(unavailableCalendar.summary2nd, '최고 28℃, 최저 18℃');
        calendarFails = false;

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
            assert.equal(current.summary1st, '서울 한파주의보');
            assert.equal(current.summary2nd, '초미세먼지 매우나쁨');
            assert.equal(current.summary1stMeta.kind, 'warning');
            assert.equal(current.summary2ndMeta.kind, 'air');
        }

        const env = createHarness(db, fixture, {modules});
        const route = env.router.stack.find(layer => layer.route && layer.route.path === '/coord/:loc').route;
        const summaryLayer = route.stack[env.methods.indexOf('getSummaryAfterUnitConverter')];
        const makeSummary = summaryLayer.handle;
        let missingList = false;
        summaryLayer.handle = (req, res, next) => {
            req.current.summaryForDate = '2001-03-20';
            req.current.summary1st = 'stale';
            req.current.summary1stMeta = {kind: 'warning'};
            req.current.summary2nd = 'stale';
            req.current.summary2ndMeta = {kind: 'weather'};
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
        for (const key of ['summary1st', 'summary2nd', 'summary1stMeta', 'summary2ndMeta']) {
            assert.equal(Object.hasOwn(empty.body.current, key), false);
        }

        missingList = false;
        const unsupported = await directRequest(env.router, {version: 'v000902'});
        assert.equal(unsupported.body.current.summary, '한파주의보, 초미세먼지 매우나쁨');
        assert.equal(Object.hasOwn(unsupported.body.current, 'summary1st'), false);
        fixture.country = 'JP';
        const foreign = await directRequest(env.router);
        assert.equal(foreign.body.current.summary, '한파주의보, 초미세먼지 매우나쁨');
        assert.equal(Object.hasOwn(foreign.body.current, 'summaryForDate'), false);
        assert.equal(Object.hasOwn(foreign.body.current, 'summary1st'), false);
        assert.equal(foreign.headers['cache-control'], 'max-age=120, s-maxage=200, stale-if-error=60');
        assert.equal(annualReads, 7, 'only eligible Korean requests with verified warning coverage read the calendar');
    }
    console.log('Both domestic DB modes preserve legacy summaries, units, locale and response headers');
}

async function timedRoutes() {
    for (const db of ['1.0', '2.0']) {
        const fixture = makeFixture(locations[0], 'newer');
        fixture.zoneRows = [];
        fixture.arpltnInfo = {stnList: []};
        const modules = {'./solarTerms/calendar': {readYear: () => null}};

        // A rainy hourly slot after an adjacent dry slot earns an onset row.
        fixture.shortest.find(row => row.time === '1100').pty = 1;
        fixture.shortest.find(row => row.time === '1200').pty = 1;
        const scheduled = await directRequest(createHarness(db, fixture, {modules}).router);
        assert.equal(scheduled.body.current.summary1st, '11시부터 비');
        assert.equal(scheduled.body.current.summary2nd, '최고 28℃, 최저 18℃');

        // Compare real direct responses just before and after midnight. The
        // second model read uses a midnight observation stored at 00:00.
        const midnightFixture = makeFixture(locations[0], 'newer');
        midnightFixture.zoneRows = [];
        midnightFixture.arpltnInfo = {stnList: []};
        const prior = midnightFixture.current.at(-1);
        midnightFixture.current.push({...prior, date: '20260924', time: '2300'});
        midnightFixture.currentPub = '202609242300';
        midnightFixture.stnWeather = {stnDateTime: '2026-09-24 23:00'};
        const lateNow = '2026-09-24T14:59:30Z';
        const late = await directRequest(createHarness(db, midnightFixture, {now: lateNow, modules}).router);
        assert.match(late.body.current.summary1st, /맑음$/);
        assert.match(late.body.current.summary2nd, /^최고 /);
        const midnight = Date.parse('2026-09-24T15:00:00Z') / 1000;
        assert.equal(late.body.current.summary1stMeta.expiresAt, midnight);
        assert.equal(late.body.current.summary2ndMeta.expiresAt, midnight);
        assert.equal(late.headers['cache-control'], 'max-age=30, s-maxage=30, must-revalidate');

        midnightFixture.current.push({...prior, date: '20260925', time: '0000'});
        midnightFixture.currentPub = '202609250000';
        const nextDay = await directRequest(createHarness(db, midnightFixture, {
            now: '2026-09-24T15:01:00Z', modules
        }).router);
        assert.equal(nextDay.body.current.time, 24);
        assert.equal(nextDay.body.current.date, '20260924');
        assert.match(nextDay.body.current.summary1stMeta.id, /^kr:20260925:/);
        assert.match(nextDay.body.current.summary2nd, /^최고 /);
    }
    console.log('Hourly onset and KST midnight rollover passed through both direct KMA DB adapters');
}

async function thermalInputs() {
    for (const db of ['1.0', '2.0']) {
        const fixture = makeFixture(locations[0], 'newer');
        fixture.zoneRows = [];
        fixture.arpltnInfo = {stnList: []};
        const env = createHarness(db, fixture, {modules: {'./solarTerms/calendar': {readYear: () => null}}});
        const route = env.router.stack.find(layer => layer.route && layer.route.path === '/coord/:loc').route;
        const indexLayer = route.stack[env.methods.indexOf('insertIndex')];
        const insertIndex = indexLayer.handle;
        indexLayer.handle = (req, res, next) => {
            // Inject the sentinel at the index calculation boundary after upstream merges.
            req.current.reh = -1;
            insertIndex(req, res, next);
        };
        const {body: {current}} = await directRequest(env.router);
        assert.equal(current.heatIndex, -1);
        assert.equal(current.sensorytem, -1, 'legacy calculation still folds in the heat-index sentinel');
        assert.equal(current.summary1st, '어제와 비슷, 맑음', db + ' suppresses the derived thermal artifact');
        assert.equal(current.summary2nd, '최고 28℃, 최저 18℃');
    }
    console.log('Both domestic DB modes preserve the legacy humidity sentinel and exclude its ranked effect');
}

const criterion = process.argv[2];
(criterion === 'thermal' ? thermalInputs() : criterion ? rankedAcceptance(criterion) : run().then(async () => {
    await rankedAcceptance('AC1');
    await rankedAcceptance('AC2');
    await timedRoutes();
    await thermalInputs();
})).catch(err => { console.error(err); process.exitCode = 1; });
