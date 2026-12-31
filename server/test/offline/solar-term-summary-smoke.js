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
            assert.equal(current.summary1st, '맑음, 어제와 비슷', db + ' quiet fallback');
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

function directRequest(router, {version = 'v000903', locale = 'ko', path = '/coord/37.5665,126.978', temperatureUnit = 'C'} = {}) {
    return new Promise((resolve, reject) => {
        const req = {method: 'GET', url: path, originalUrl: '/' + version + '/kma' + path, baseUrl: '/' + version + '/kma',
            headers: {}, query: {temperatureUnit}, sessionID: 'synthetic-smoke'};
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
            assert.equal(current.summary1st, day === '2026-09-24' ? '입춘, 맑음' : '맑음, 어제와 비슷');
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
        assert.equal(fahrenheit.current.summary1st, '입춘, 맑음');
        assert.equal(fahrenheit.current.summary2nd, '최고 82℉, 최저 64℉');

        calendarFails = true;
        const unavailableCalendar = (await request('ko', 'C')).current;
        assert.equal(unavailableCalendar.summary1st, '맑음, 어제와 비슷');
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
            assert.equal(current.summary1st, '한파주의보, 체감온도 20℃');
            assert.equal(current.summary2nd, '초미세먼지 매우나쁨, 어제와 비슷');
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
        assert.equal(scheduled.body.current.summary1st, '11시부터 비, 어제와 비슷');
        assert.equal(scheduled.body.current.summary2nd, '최고 28℃, 최저 18℃');

        // Hourly samples for the entire night support a possibility, never a confirmed observation.
        const hot = makeFixture(locations[0], 'newer');
        hot.zoneRows = [];
        hot.arpltnInfo = {stnList: []};
        hot.current.push({...hot.current.at(-1), time: '1700'});
        hot.currentPub = '202609241700';
        hot.stnWeather = {stnDateTime: '2026-09-24 17:00'};
        hot.basePub = '202609241400';
        hot.short = Array.from({length: 15}, (_, n) => ({...hot.short[0],
            date: n < 5 ? '20260924' : '20260925',
            time: String((19 + n) % 24).padStart(2, '0') + '00', t3h: 25}));
        hot.dailySource = {pubDate: hot.basePub, rows: hot.short};
        const eveningRouter = (fixture, now = '2026-09-24T08:15:00Z') => createHarness(db, fixture, {now, modules}).router;
        const evening = await directRequest(eveningRouter(hot));
        assert.equal(evening.body.current.summary2nd, '열대야 가능성, 최저 25℃', db);
        const warmF = await directRequest(eveningRouter(hot), {temperatureUnit: 'F'});
        assert.equal(warmF.body.current.summary2nd, '열대야 가능성, 최저 77℉', db);
        assert.deepEqual({...warmF.body.current.summary2ndMeta}, {...evening.body.current.summary2ndMeta});

        const invalid = {...hot};
        if (db === '1.0') delete invalid.dailySource;
        else invalid.shortPublications = {'20260925': '202609241500'};
        const fallback = await directRequest(eveningRouter(invalid));
        const controlShort = hot.short.map(row => ({...row, t3h: 24.9}));
        const control = await directRequest(eveningRouter({...hot, short: controlShort,
            dailySource: {pubDate: hot.basePub, rows: controlShort}}));
        assert.match(fallback.body.current.summary2nd, /^최고 /, db);
        for (const key of ['summary', 'summary1st', 'summary2nd', 'summary1stMeta', 'summary2ndMeta']) {
            assert.equal(JSON.stringify(fallback.body.current[key]), JSON.stringify(control.body.current[key]), `${db} ${key}`);
        }
        assert.equal(fallback.headers['cache-control'], control.headers['cache-control']);
        assert.deepEqual(Object.keys(evening.body).sort(), Object.keys(control.body).sort());
        assert.deepEqual(Object.keys(evening.body.current).sort(), Object.keys(control.body.current).sort());
        assert.doesNotMatch(JSON.stringify(evening.body), /"(?:_dailyShort|dailyRows|dailySource)"/);

        const earlyCutoff = {...hot, basePub: '202609241158', dailySource: {...hot.dailySource, pubDate: '202609241158'}};
        const capped = await directRequest(eveningRouter(earlyCutoff, '2026-09-24T08:57:30Z'));
        const cutoff = Date.parse('2026-09-24T08:58:00Z') / 1000;
        assert.equal(capped.body.current.summary2nd, '열대야 가능성, 최저 25℃', db);
        assert.equal(capped.body.current.summary1stMeta.expiresAt, cutoff);
        assert.equal(capped.body.current.summary2ndMeta.expiresAt, cutoff);
        assert.equal(capped.headers['cache-control'], 'max-age=30, s-maxage=30, must-revalidate');
        const atCutoff = await directRequest(eveningRouter(earlyCutoff, '2026-09-24T08:58:00Z'));
        assert.match(atCutoff.body.current.summary2nd, /^최고 /, db);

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
        assert.equal(late.body.current.summary1st, '맑음, 어제와 비슷');
        assert.match(late.body.current.summary2nd, /^최고 /);
        const midnight = Date.parse('2026-09-24T15:00:00Z') / 1000;
        assert.equal(late.body.current.summary1stMeta.expiresAt, midnight);
        assert.equal(late.body.current.summary2ndMeta.expiresAt, midnight);
        assert.equal(late.headers['cache-control'], 'max-age=30, s-maxage=30, must-revalidate');

        const night = {...midnightFixture, basePub: '202609242000',
            short: midnightFixture.short.map(row => row.date === '20260925' && row.time === '0600' ?
                {...row, t3h: -12} : row)};
        night.dailySource = {pubDate: night.basePub, rows: night.short};
        const overnight = await directRequest(createHarness(db, night, {now: lateNow, modules}).router);
        const forecast = overnight.body.current;
        assert.equal(forecast.summary1st, late.body.current.summary1st, db);
        assert.equal(forecast.summary2nd, '내일 6시 -12℃ 예상, 최고27℃', db);
        assert.equal(Array.from(forecast.summary2nd).length, 20);
        assert.equal(forecast.summary2ndMeta.kind, 'thermal');
        assert.equal(forecast.summary2ndMeta.expiresAt, midnight);
        const imperial = await directRequest(createHarness(db, night, {now: lateNow, modules}).router,
            {temperatureUnit: 'F'});
        assert.equal(imperial.body.current.summary2nd, '내일 6시 10℉ 예상, 최고 81℉', db);
        assert.deepEqual({...imperial.body.current.summary2ndMeta}, {...forecast.summary2ndMeta});
        assert.equal(overnight.headers['cache-control'], late.headers['cache-control']);

        midnightFixture.current.push({...prior, date: '20260925', time: '0000'});
        midnightFixture.currentPub = '202609250000';
        const nextDay = await directRequest(createHarness(db, midnightFixture, {
            now: '2026-09-24T15:01:00Z', modules
        }).router);
        assert.equal(nextDay.body.current.time, 24);
        assert.equal(nextDay.body.current.date, '20260924');
        assert.match(nextDay.body.current.summary1stMeta.id, /^kr:20260925:/);
        assert.match(nextDay.body.current.summary2nd, /^최고 /);
        const nextShort = night.short.map(row => row.date === '20260925' ?
            {...row, t3h: row.time === '0600' ? 17 : 22, tmn: 17} : row);
        const nextCurrent = midnightFixture.current.map(row => row.time === '0000' &&
            ['20260924', '20260925'].includes(row.date) ? {...row, t1h: 24} : row);
        const nextNight = {...midnightFixture, basePub: night.basePub, short: nextShort,
            current: nextCurrent, dailySource: {...night.dailySource, rows: nextShort}};
        const nextForecast = await directRequest(createHarness(db, nextNight, {
            now: '2026-09-24T15:00:00Z', modules
        }).router);
        assert.equal(nextForecast.body.current.summary1st, nextDay.body.current.summary1st, db);
        assert.equal(nextForecast.body.current.summary2nd, '6시 17℃, 7℃ 하락', db);
        assert.match(nextForecast.body.current.summary2ndMeta.id, /^kr:20260925:night:/);

        // The daily row may include a maximum already observed before daylight.
        const earlyShort = night.short.map(row => ({...row,
            t3h: row.date === '20260925' ? (row.time === '0600' ? -4 : 1) : row.t3h}));
        const early = {...midnightFixture, basePub: '202609250000', short: earlyShort,
            current: [...midnightFixture.current, {...prior, date: '20260925', time: '0200', t1h: 3, wsd: 0}],
            currentPub: '202609250200', stnWeather: {stnDateTime: '2026-09-25 02:00'},
            dailySource: {pubDate: '202609250000', rows: earlyShort}};
        const earlyEnv = createHarness(db, early, {now: '2026-09-24T17:53:00Z', modules});
        const route = earlyEnv.router.stack.find(layer => layer.route && layer.route.path === '/coord/:loc').route;
        const conversion = route.stack[earlyEnv.methods.indexOf('convertUnits')];
        const convert = conversion.handle;
        conversion.handle = (req, res, next) => {
            const daily = req.midData.dailyData.find(row => row.date === '20260925');
            Object.assign(daily, {taMin: -4, taMax: 5, observationType: 'hourly-summary'});
            convert(req, res, next);
        };
        const earlyC = await directRequest(earlyEnv.router);
        const earlyF = await directRequest(earlyEnv.router, {temperatureUnit: 'F'});
        assert.equal(earlyC.body.current.summary2nd, '6시 -4℃ 예상, 최고 5℃', db);
        assert.equal(earlyF.body.current.summary2nd, '6시 25℉ 예상, 최고 41℉', db);
        assert.deepEqual(earlyC.body.current.summary2ndMeta, earlyF.body.current.summary2ndMeta);

    }
    await openingTemperatureRoutes();
    console.log('Hourly onset, overnight temperatures and midnight rollover passed through both direct KMA DB adapters');
}

async function openingTemperatureRoutes() {
    const ranges = [];
    const expected = [];
    const cases = [
        {name: 'stale district'},
        {name: 'stale inherited hourly', hourly: 17, displayed: 27},
        {name: 'invalid minute shadows hourly', hourly: 18, minute: -50},
        {name: 'future inherited hourly', hourly: 19, displayed: 27},
        {name: 'current hourly', hourly: 18, displayed: 27, minimum: 27},
        {name: 'current district', district: 18, minimum: 26},
        {name: 'warm minute', hourly: 17, minute: 25, displayed: 25, minimum: 25},
        {name: 'cool minute', district: 18, minute: 24, displayed: 24},
        {name: 'current district behind stale hourly', district: 18, hourly: 17, displayed: 27, minimum: 26},
        {name: 'cool district behind stale hourly', district: 18, districtTemp: 24, hourly: 17, displayed: 27}
    ];

    for (const db of ['1.0', '2.0']) {
        for (const {name, district = 17, districtTemp = 26, hourly, minute, displayed = districtTemp, minimum} of cases) {
            const fixture = makeFixture(locations[0], 'newer');
            fixture.zoneRows = [];
            fixture.arpltnInfo = {stnList: []};
            fixture.current = fixture.current.map(row => ({...row, t1h: districtTemp}));
            fixture.currentPub = '20260924' + district + '00';
            fixture.current.push({...fixture.current.at(-1), time: district + '00'});
            fixture.basePub = '202609241400';
            fixture.short = Array.from({length: 15}, (_, i) => ({...fixture.short[0],
                date: i < 5 ? '20260924' : '20260925',
                time: String((19 + i) % 24).padStart(2, '0') + '00', t3h: 27}));
            fixture.dailySource = {pubDate: fixture.basePub, rows: fixture.short};

            const stn = {stnId: 108, stnName: 'Fixture Seoul', vec: 315, wsd: 2.9};
            const minuteRow = {...stn, date: new Date(Date.UTC(2026, 8, 24, 18, 3)), rns: false, rs15m: 0};
            if (minute !== undefined) minuteRow.t1h = minute;
            const stationModels = {
                modelKmaStnInfo: stationModel(() => [{...stn}]),
                modelKmaStnHourly2: stationModel(() => hourly === undefined ? [] : [{...stn,
                    date: new Date(Date.UTC(2026, 8, 24, hourly)), weather: '맑음', cloud: 1, t1h: 27}]),
                modelKmaStnMinute2: stationModel(() => [{...minuteRow}])
            };
            const options = {now: '2026-09-24T09:05:00Z', realStationObservation: true, stationModels,
                modules: {'./solarTerms/calendar': {readYear: () => null}}};
            const {body} = await directRequest(createHarness(db, fixture, options).router);
            const current = body.current;
            const label = `${db} ${name}`;
            assert.equal(current.t1h, displayed, label);
            assert.equal(current.liveTime, '1803', label);
            assert.doesNotMatch(JSON.stringify(body), /"temperatureReadings"/);

            const withoutOutlook = {...fixture, basePub: '202609241200',
                dailySource: {...fixture.dailySource, pubDate: '202609241200'}};
            const {body: baseline} = await directRequest(createHarness(db, withoutOutlook, options).router);
            assert.equal(current.summary, baseline.current.summary, label);
            assert.equal(current.summary1st, baseline.current.summary1st, label);
            assert.deepEqual(Object.keys(body).sort(), Object.keys(baseline).sort(), label);
            assert.deepEqual(Object.keys(current).sort(), Object.keys(baseline.current).sort(), label);
            ranges.push([label, current.summary2nd]);
            expected.push([label, minimum === undefined ? baseline.current.summary2nd : `열대야 가능성, 최저 ${minimum}℃`]);
        }
    }
    assert.deepEqual(ranges, expected);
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
        assert.equal(current.summary1st, '맑음, 어제와 비슷', db + ' suppresses the derived thermal artifact');
        assert.equal(current.summary2nd, '최고 28℃, 최저 18℃');
    }
    console.log('Both domestic DB modes preserve the legacy humidity sentinel and exclude its ranked effect');
}

async function weatherScenario(scenario) {
    const ko = require('../../locales/ko.json');
    for (const db of ['1.0', '2.0']) {
        async function request(weather, pty, hourly, {stnDateTime = '2026.09.24.09:05', eveningRain, dailySource} = {}) {
            const fixture = makeFixture(locations[0], 'newer');
            fixture.zoneRows = [];
            fixture.arpltnInfo = {stnList: []};
            fixture.stnWeather = {weather, stnDateTime, rns: Boolean(pty), rs1h: pty ? 1 : 0};
            Object.assign(fixture.current.at(-1), {pty, rn1: pty ? 1 : 0});
            fixture.shortest = hourly.map((value, i) => ({...fixture.shortest[0],
                time: String((10 + i) * 100), pty: value}));
            if (eveningRain) fixture.short.find(row => row.date === '20260924' && row.time === '1800').pty = 1;
            if (dailySource) fixture.dailySource = {pubDate: fixture.basePub, rows: fixture.short};
            const env = createHarness(db, fixture, {translate: key => ko[key] || key,
                modules: {'./solarTerms/calendar': {readYear: () => null}}});
            return (await env.request({temperatureUnit: 'C'}, {locale: 'ko'})).body.current;
        }
        if (scenario === 'S1') {
            const paused = await request('비', 1, [1, 0, 5, 1]);
            assert.equal(paused.summary1st, '비, 11시쯤 잠시 그침', db + ' one-hour Seoul rain pause');
            const returning = await request('비', 1, [1, 0, 0, 0], {eveningRain: true, dailySource: true});
            assert.equal(returning.summary1st, '오전 비, 퇴근길 다시 비', db + ' short forecast after hourly dry slots');
            const historical = await request('비', 1, [1, 0, 0, 0], {eveningRain: true});
            assert.equal(historical.summary1st, db === '1.0' ? '비, 11시까지' : '오전 비, 퇴근길 다시 비');
        } else {
            const heavy = await request('천둥번개끝,강한비', 1, [1, 1, 1]);
            assert.equal(heavy.weather, '천둥번개 끝, 강한 비', db + ' continuing heavy rain after thunder');
            assert.equal(heavy.weatherType, 23);
            assert.equal(heavy.pty, 1);
            assert.equal(heavy.lgt, 0);
            const snow = await request('뇌우 끝, 눈', 3, [3, 3, 3]);
            assert.equal(snow.weatherType, 54);
            assert.equal(snow.pty, 3);
            assert.equal(snow.lgt, 0);
            const thunder = await request('천둥번개,강수없음', 0, [0, 0, 0]);
            assert.equal(thunder.weather, '천둥번개, 강수없음');
            assert.equal(thunder.weatherType, 56);
            assert.equal(thunder.pty, 0);
            const fog = await request('안개짙어짐', 0, [0, 1, 1]);
            assert.equal(fog.weather, '안개 짙어짐');
            assert.equal(fog.weatherType, 8);
            assert.equal(fog.summary1st, '안개 짙어짐');
            assert.equal(fog.summary2nd, '11시부터 비');
            const wetFog = await request('안개 짙어짐', 1, [1, 0, 5, 1]);
            assert.equal(wetFog.weatherType, 65);
            assert.equal(wetFog.summary1st, '안개 짙어짐');
            assert.equal(wetFog.summary2nd, '비, 11시쯤 잠시 그침');
            assert.equal(Object.hasOwn(wetFog, 'kmaRankedStationWeather'), false);
            const mist = await request('박무', 0, [0, 0, 0]);
            assert.equal(mist.summary1st, '박무');
            const staleMist = await request('박무', 0, [0, 0, 0], {stnDateTime: '2026-09-24 06:00'});
            assert.doesNotMatch(staleMist.summary1st, /박무/);
        }
    }
    console.log(scenario + ' KMA weather scenario passed in both DB modes');
}

const seoulNow = '2026-12-16T00:09:00Z';
const legacyDate = (hour, minute = 0) => new Date(Date.UTC(2026, 11, 16, hour, minute));
const koLabels = require('../../locales/ko.json');

function stationModel(read) {
    return {find(query) {
        const chain = {setOptions: () => chain, sort: () => chain, limit: () => chain, lean: () => chain,
            exec: callback => callback(null, read(query))};
        return chain;
    }};
}

function seoulObservation(db, options = {}) {
    const original = makeFixture(locations[0], 'newer');
    const fixture = JSON.parse(JSON.stringify(original).replace(/202609(\d{2})/g, (match, day) =>
        new Date(Date.UTC(2026, 8, Number(day) + 83)).toISOString().slice(0, 10).replace(/-/g, '')));
    fixture.zoneRows = [];
    fixture.arpltnInfo = options.arpltnInfo || {stnList: []};
    if (options.airkoreaForecasts) fixture.airkoreaForecasts = options.airkoreaForecasts;
    fixture.current.pop(); // The captured pre-correction 08:00 district row was dry.
    fixture.currentPub = '202612160800';
    fixture.current.filter(row => row.date === '20261216').forEach(row => { row.t1h = 5.5; });
    fixture.current.find(row => row.date === '20261215' && row.time === '0900').t1h = options.yesterdayTemp ?? 4.8;
    if (options.district) {
        fixture.current.push({...fixture.current.at(-1), time: '0900', ...options.district});
        fixture.currentPub = '202612160900';
    }
    if (options.warningVar) {
        const areaCode = require('../../lib/kmaWarningZones').zonesForTown(fixture.place.town)[0];
        fixture.zoneRows.push({active: true, areaCode, warnVar: options.warningVar, warnStress: 1});
    }
    fixture.short.forEach(row => Object.assign(row, {tmn: 5, tmx: 7, t3h: 6,
        pty: row.date === '20261216' && row.time >= '1200' ? options.shortPty ?? 1 : 0}));
    fixture.dailySource = {pubDate: fixture.basePub, rows: fixture.short};
    fixture.rss.forEach(row => Object.assign(row, {tmn: 5, tmx: 7, temp: 6}));
    fixture.shortestPub = '202612160800';
    fixture.shortest = (options.hourlyPty || [1, 1, 1, 5, 1, 1]).map((pty, index) => ({...fixture.shortest[0],
        pubDate: fixture.shortestPub, time: String((9 + index) * 100).padStart(4, '0'), t1h: 6, pty}));

    const stn = {stnId: 108, stnName: 'Fixture Seoul', t1h: 5.5, vec: 315, wsd: 2.9};
    const city = {...stn, date: legacyDate(9), weather: '약한비연속적', cloud: 10, ...options.city};
    // Individual minute rows were absent from the saved response. These are
    // synthetic stable inputs ending at the captured 09:06 station time.
    const minutes = options.minutes ? options.minutes(stn) : Array.from({length: 7}, (_, minute) =>
        ({...stn, date: legacyDate(9, minute), rns: true, rs15m: 0.1}));
    const minuteQueries = [];
    const stationModels = {
        modelKmaStnInfo: stationModel(query => options.near && !query.isCityWeather ?
            [{...stn, stnId: options.near}] : [stn]),
        modelKmaStnHourly2: stationModel(() => [{...city}]),
        modelKmaStnMinute2: stationModel(query => {
            minuteQueries.push(query);
            return minutes.filter(row => row.date > query.date.$gt &&
                (!query.date.$lte || row.date <= query.date.$lte)).map(row => ({...row}));
        })
    };
    const env = createHarness(db, fixture, {now: options.now || seoulNow, realStationObservation: true, stationModels,
        translate: key => koLabels[key] || key, modules: {'./solarTerms/calendar': {readYear: () => null}}});
    if (options.uv !== undefined) {
        const route = env.router.stack.find(layer => layer.route && layer.route.path === '/coord/:loc').route;
        const conversion = route.stack[env.methods.indexOf('convertUnits')];
        const convert = conversion.handle;
        conversion.handle = (req, res, next) => {
            const daily = req.midData.dailyData.find(row => row.date === '20261216');
            Object.assign(daily, {ultrv: options.uv, sunrise: '2026.12.16.07:00', sunset: '2026.12.16.17:00'});
            convert(req, res, next);
        };
    }
    return {env, minuteQueries};
}

async function observedRoutes() {
    for (const db of ['1.0', '2.0']) {
        const {env, minuteQueries} = seoulObservation(db);
        const {body, headers} = await directRequest(env.router);
        const {current} = body;
        assert.deepEqual([current.summary1st, current.summary2nd, current.yesterday && current.yesterday.t1h],
            ['약한 비 계속, 어제보다 +1℃', '최고 7℃, 최저 5℃', 4.8],
            db + ' Seoul 09:09 with synthetic stable minutes');
        assert.equal(current.weatherType, 19);
        assert.equal(current.pty, 1);
        assert.equal(body.currentPubDate, '202612160800');
        assert.equal(current.liveTime, '0906');
        assert.equal(current.dongnae.pty, 0);
        assert.equal(current.summary1stMeta.kind, 'weather');
        assert.equal(current.summary2ndMeta.kind, 'range');
        assert.equal(current.summary1stMeta.expiresAt, Date.parse('2026-12-16T00:11:01Z') / 1000);
        assert.equal(headers['cache-control'], 'max-age=120, s-maxage=120, must-revalidate');
        assert.deepEqual(minuteQueries.map(query => query.date.$gt.toISOString()), ['2026-12-16T07:54:00.000Z']);
        assert.equal(minuteQueries[0].date.$lte.toISOString(), '2026-12-16T09:09:00.000Z');
        const privateName = /kmaRankedObservation|kmaRankedDistrictWeather|kmaRankedStationWeather|minutesByStationRead/;
        for (const record of [current, current.cityMinAws, current.cityHourAws, current.dongnae]) {
            assert.ok(record);
            assert.doesNotMatch(Object.getOwnPropertyNames(record).join(' '), privateName);
        }
        assert.doesNotMatch(JSON.stringify(body), privateName);

        const fahrenheit = (await directRequest(seoulObservation(db).env.router, {temperatureUnit: 'F'})).body.current;
        assert.equal(fahrenheit.summary1st, '약한 비 계속, 어제보다 +1℉');
        assert.equal(fahrenheit.summary2nd, '최고 45℉, 최저 41℉');
        assert.deepEqual({...fahrenheit.summary1stMeta}, {...current.summary1stMeta});
        const intermittent = seoulObservation(db, {city: {weather: '약한비단속적'}});
        assert.equal((await directRequest(intermittent.env.router)).body.current.summary1st, '가끔 약한 비, 어제보다 +1℃');

        function longMinutes(stn) {
            const rows = [];
            for (let minute = 0; minute <= 74; minute += 2) {
                rows.push({...stn, date: legacyDate(9, minute), rns: true, rs15m: 0.1});
            }
            return rows;
        }
        const near = seoulObservation(db, {now: '2026-12-16T01:14:50Z', minutes: longMinutes,
            city: {weather: '강한 비 연속적'}});
        const nearResult = await directRequest(near.env.router);
        assert.equal(nearResult.body.current.summary1st, '강한 비 계속, 체감온도 3℃');
        assert.equal(nearResult.body.current.summary1stMeta.expiresAt, Date.parse('2026-12-16T01:15:00Z') / 1000);
        assert.equal(nearResult.headers['cache-control'], 'max-age=10, s-maxage=10, must-revalidate');
        assert.deepEqual(near.minuteQueries.map(query => query.date.$gt.toISOString()), ['2026-12-16T08:59:00.000Z']);
        const expired = seoulObservation(db, {now: '2026-12-16T01:15:00Z', minutes: longMinutes,
            city: {weather: '강한 비 연속적'}});
        const expiredCurrent = (await directRequest(expired.env.router)).body.current;
        assert.equal(expiredCurrent.weatherType, 23, 'legacy display is still sourced as before');
        assert.equal(expiredCurrent.summary1st, '강수 감지, 11시 비 예보', 'the ranked danger expires with its actual hourly source');
        assert.deepEqual(expired.minuteQueries.map(query => query.date.$gt.toISOString()), ['2026-12-16T09:55:00.000Z']);

        const restarted = seoulObservation(db, {minutes: stn => [0, 2, 4, 6].map(minute =>
            ({...stn, date: legacyDate(9, minute), rns: minute !== 4, rs15m: 0.1}))});
        assert.equal((await directRequest(restarted.env.router)).body.current.summary1st, '강수 감지, 10시 비 예보');
        const legacyWindow = seoulObservation(db, {city: {weather: '맑음'}, minutes: stn => [
            {...stn, date: legacyDate(8, 49), rns: true, rs15m: 0.1},
            {...stn, date: legacyDate(9, 6), rns: false, rs15m: 0}
        ]});
        assert.equal((await directRequest(legacyWindow.env.router)).body.current.rns, false,
            'the extra minute at exactly now minus 20 minutes must not affect legacy OR');
        const noRecentMinute = seoulObservation(db, {minutes: stn => [
            {...stn, date: legacyDate(8, 49), rns: true, rs15m: 0.1}
        ]});
        const noRecent = (await directRequest(noRecentMinute.env.router)).body.current;
        assert.equal(noRecent.cityMinAws, undefined);
        assert.equal(noRecent.cityHourAws, undefined, 'the widened read preserves the no-result behavior of the legacy path');
        const english = seoulObservation(db);
        const en = (await directRequest(english.env.router, {locale: 'en'})).body.current;
        assert.equal(en.summary1st, undefined);
        assert.equal(en.weather, 'Persistent light rain');
        assert.deepEqual(english.minuteQueries.map(query => query.date.$gt.toISOString()), ['2026-12-16T08:49:00.000Z']);
    }
    console.log('Supplemental Seoul observed rain scenario passed in both DB modes');
}

async function reviewRoutes() {
    for (const db of ['1.0', '2.0']) {
        async function current(options) {
            return (await directRequest(seoulObservation(db, options).env.router)).body.current;
        }
        const minutes = (wet, rolling, times = [0, 2, 4, 6]) => stn => times.map(minute => ({
            ...stn, date: legacyDate(9, minute), rns: wet(minute), rs15m: rolling(minute)
        }));
        for (const [weather, expected] of [['강한 비 연속적', '강한 비 관측'], ['강한 소낙눈', '강한 소낙눈 관측']]) {
            const out = await current({city: {weather}, minutes: minutes(() => true, m => m === 4 ? 4.2 : 3)});
            assert.equal(out.summary1st, expected + ', 어제보다 +1℃', db + ' retains the observed hazard through a rolling swing');
        }
        const interrupted = minutes(m => m !== 4, () => 0.1);
        assert.equal((await current({city: {weather: '약한 비 단속적'}, minutes: interrupted})).summary1st,
            '가끔 약한 비, 어제보다 +1℃');
        assert.equal((await current({city: {weather: '강한 비 연속적'}, minutes: interrupted})).summary1st, '강수 감지, 10시 비 예보');
        const unstable = minutes(m => m !== 4, m => m === 6 ? 1.2 : 0.1);
        assert.equal((await current({city: {weather: '강한 비 단속적'}, minutes: unstable})).summary1st, '강수 감지, 10시 비 예보');
        const warning = await current({now: '2026-12-16T00:06:00Z', city: {weather: '', cloud: -1},
            district: {pty: 1, sky: 4}, minutes: minutes(() => true, () => 0.2, [0, 1, 2, 3, 4, 5]), warningVar: 1});
        assert.match(warning.summary1st, /강풍/);
        assert.equal(warning.summary1stMeta.kind, 'warning');
        assert.equal(warning.summary2nd, '강수 감지, 10시 비 예보');
        const quiet = await current({city: {weather: '', cloud: 0}, yesterdayTemp: 5.5, minutes: minutes(() => false, () => 0)});
        assert.equal(quiet.summary1st, '맑음, 어제와 비슷');
        for (const weather of ['약한 천둥번개, 비', '얼음싸라기', '우박']) {
            const hazard = await current({city: {weather}});
            assert.equal(hazard.summary1st, weather.includes(',') ? weather : weather + ', 어제보다 +1℃');
            assert.equal(hazard.summary2nd, '최고 7℃, 최저 5℃');
        }
        for (const [weather, finalType] of [['안개 끝', 65], ['천둥번개 끝', 57]]) {
            const ended = await current({city: {weather}, district: {pty: 1, sky: 4}});
            assert.equal(ended.pty, 1, db + ' retains the district PTY after ' + weather);
            assert.equal(ended.weatherType, finalType);
            if (finalType === 57) assert.equal(ended.lgt, 0);
        }
    }
    console.log('Review corrections passed through both domestic DB modes');
}

async function compositionRoutes() {
    for (const db of ['1.0', '2.0']) {
        for (const [temperatureUnit, unit, range] of [['C', '℃', '최고 7℃, 최저 5℃'], ['F', '℉', '최고 45℉, 최저 41℉']]) {
            const {env} = seoulObservation(db, {warningVar: 9, city: {weather: '황사'},
                minutes: stn => [0, 2, 4, 6].map(minute => ({...stn, date: legacyDate(9, minute), rns: false, rs15m: 0}))});
            const {body: {current}} = await directRequest(env.router, {temperatureUnit});
            assert.equal(current.summary1st, '황사경보, 어제보다 +1' + unit);
            assert.equal(current.summary2nd, range);
            assert.equal(current.summary1stMeta.kind, 'warning');
            assert.equal(current.summary1stMeta.id, 'kr:20261216:warning:11-2');
            assert.equal(current.summary2ndMeta.kind, 'range');
            assert.match(current.summary, /^황사경보/);
            const raw = current.specialInfo.find(warning => warning.weather === 11);
            assert.equal(raw.weatherStr, '황사');
            assert.equal(raw.levelStr, '경보');
            assert.ok(raw.locationName, 'the raw warning retains its location');
        }
    }
    console.log('B3 ranked composition preserves warnings, raw location and range in both DB modes and units');
}

async function snowAndFogRoutes() {
    for (const db of ['1.0', '2.0']) {
        async function current(options) {
            return (await directRequest(seoulObservation(db, {yesterdayTemp: 5.5, shortPty: 0,
                ...options}).env.router)).body.current;
        }
        for (const [weather, expected, type] of [
            ['눈', '눈', 66], ['눈 연속적', '눈 계속', 35], ['눈단속', '가끔 눈', 34],
            ['약한 눈', '약한 눈', 33], ['보통 눈 계속', '보통 눈 계속', 35],
            ['강한 눈', '강한 눈', 37], ['강한 눈 단속적', '가끔 강한 눈', 36]
        ]) {
            const out = await current({city: {weather}, hourlyPty: [3, 3, 3, 3, 3, 3], shortPty: 3});
            assert.equal(out.summary1st, expected + ', 체감온도 3℃', db + ' raw snow: ' + weather);
            assert.equal(out.weatherType, type);
            assert.equal(out.pty, 3);
            if (weather === '눈 연속적') assert.equal(out.weather, '눈', 'legacy label remains generic');
        }
        const pause = await current({city: {weather: '강한 눈 계속'}, hourlyPty: [3, 3, 0, 7]});
        assert.equal(pause.summary1st, '강한 눈, 11시쯤 잠시 그침');
        assert.equal(pause.summary2nd, '최고 7℃, 최저 5℃');
        const stop = await current({city: {weather: '약한 눈 단속적'}, hourlyPty: [3, 3, 0, 0]});
        assert.equal(stop.summary1st, '약한 눈, 11시까지');
        for (const [weather, expected, type] of [
            ['안개', '안개', 6], ['안개강해짐', '안개 짙어짐', 8], ['안개 엷어짐', '안개 엷어짐', 7],
            ['안개변화무', '안개 변화없음', 6], ['안개 끝', '안개 끝, 흐림', 9]
        ]) {
            const out = await current({city: {weather}, hourlyPty: [0, 0, 0, 0], minutes: stn =>
                [0, 2, 4, 6].map(minute => ({...stn, date: legacyDate(9, minute), rns: false, rs15m: 0}))});
            assert.equal(out.summary1st, expected.includes(',') ? expected : expected + ', 체감온도 3℃', db + ' raw fog: ' + weather);
            assert.equal(out.weatherType, type);
            if (weather === '안개강해짐') assert.equal(out.weather, '안개강해짐', 'legacy label is untouched');
        }
    }
    console.log('B4 snow and fog observation wording passed in both domestic DB modes');
}

async function precipitationEvidenceRoutes() {
    for (const db of ['1.0', '2.0']) {
        for (const temperatureUnit of ['C', 'F']) {
            const request = async options => directRequest(seoulObservation(db, options).env.router, {temperatureUnit});
            const unit = temperatureUnit === 'C' ? '℃' : '℉';
            const range = temperatureUnit === 'C' ? '최고 7℃, 최저 5℃' : '최고 45℉, 최저 41℉';
            for (const dry of [[1, 16, 19, 21, 24], [0], []]) {
                const response = await request({now: '2026-12-16T00:28:00Z',
                    minutes: stn => Array.from({length: 26}, (_, m) =>
                        ({...stn, date: legacyDate(9, m), rns: !dry.includes(m), rs15m: 0.1}))});
                const c = response.body.current;
                assert.equal(c.summary1st, dry.length ? '강수 감지, 10시 비 예보' : '약한 비 계속, 어제보다 +1' + unit);
                assert.equal(c.summary2nd, range);
                assert.equal(c.weatherType, 19);
                assert.equal(c.pty, 1);
                assert.equal(c.summary1stMeta.expiresAt, Date.parse('2026-12-16T00:30:01Z') / 1000);
                assert.equal(c.summary2ndMeta.expiresAt, c.summary1stMeta.expiresAt);
                assert.equal(response.headers['cache-control'], 'max-age=120, s-maxage=120, must-revalidate');
            }
            // One nearby AWS, separate city station. The local list has no consensus.
            const remote = {near: 526, city: {weather: '', cloud: -1}, district: {pty: 0, sky: 4},
                hourlyPty: [0, 0, 5, 1, 1, 1]};
            const pc = (await request(remote)).body.current;
            assert.equal(pc.nearStnId, 526);
            assert.equal(pc.localMinAws, undefined);
            assert.equal(pc.pty, 0);
            assert.equal(pc.summary1st, '흐림, 11시부터 빗방울');
            assert.equal(pc.summary2nd, range);
            assert.match(pc.summary1stMeta.id, /rain:start/);
            const feels = temperatureUnit === 'F' ? '체감온도 37℉' : '체감온도 3℃';
            const missing = (await request({...remote, now: '2026-12-16T00:28:00Z', district: undefined,
                yesterdayTemp: 5.5, minutes: stn => [{...stn, date: legacyDate(9, 25), rns: true}]})).body.current;
            assert.equal(missing.summary1st, '11시 빗방울 예보, ' + feels);
            assert.equal(missing.summary2nd, range);
            const gap = {...remote, now: '2026-12-16T00:28:00Z', district: undefined, yesterdayTemp: 5.5,
                minutes: stn => [{...stn, date: legacyDate(9, 25), rns: false, rs15m: 0}]};
            const uv = (await request({...gap, uv: 9, city: {weather: '', cloud: 0}})).body.current;
            assert.equal(uv.pty, 0);
            assert.equal(uv.summary1st, '11시 빗방울 예보, ' + feels);
            assert.equal(uv.summary2nd, '예상 최고 자외선 매우 높음');
            assert.equal(uv.summary2ndMeta.kind, 'uv');
            const mist = {weather: '박무', cloud: 10};
            const fogStart = (await request({...remote, city: mist, yesterdayTemp: 5.5})).body.current;
            assert.equal(fogStart.pty, 0);
            assert.deepEqual([fogStart.summary1st, fogStart.summary2nd], ['11시부터 빗방울, ' + feels, '박무, 어제와 비슷']);
            const fogForecast = (await request({...gap, city: mist})).body.current;
            assert.deepEqual([fogForecast.summary1st, fogForecast.summary2nd], ['11시 빗방울 예보, ' + feels, '박무, 어제와 비슷']);
            const untyped = (await request({...remote, near: 108})).body.current;
            assert.equal(untyped.summary1st, '강수 감지, 11시 빗방울 예보');
            assert.equal(untyped.summary1stMeta.expiresAt, Date.parse('2026-12-16T00:11:01Z') / 1000);
            const warning = (await request({...remote, warningVar: 1})).body.current;
            assert.equal(warning.summary1stMeta.kind, 'warning');
            assert.equal(warning.summary2nd, '11시부터 빗방울, ' + feels);
            const cleared = (await request({
                now: '2026-12-16T00:28:00Z',
                city: {weather: '약한비연속적', cloud: 10},
                district: {pty: 0, sky: 4},
                minutes: stn => [20, 22, 24, 26].map(m => ({...stn, date: legacyDate(9, m), rns: false, rs15m: 0}))
            })).body.current;
            assert.equal(cleared.pty, 0);
            assert.equal(cleared.ptyStr, undefined);
            assert.equal(cleared.rn1Str, undefined);
            assert.equal(cleared.skyIcon, 'cloud');
            assert.equal(cleared.weather, '흐림');
            assert.equal(cleared.weatherType, 3);
            const clearedThunder = (await request({
                now: '2026-12-16T00:28:00Z',
                city: {weather: '천둥번개, 비', cloud: 10},
                district: {pty: 0, sky: 4, lgt: 0},
                minutes: stn => [20, 22, 24, 26].map(m => ({...stn, date: legacyDate(9, m), rns: false, rs15m: 0}))
            })).body.current;
            assert.equal(clearedThunder.pty, 0);
            assert.equal(clearedThunder.ptyStr, undefined);
            assert.equal(clearedThunder.lgt, 0);
            assert.equal(clearedThunder.skyIcon, 'cloud');
            assert.equal(clearedThunder.weather, '흐림');
            for (const [raw, expectedType, expectedWeather, expectedLgt, expectedIcon] of [
                ['황사', 12, '황사', 0, 'cloud'],
                ['안개강해짐', 8, '안개 짙어짐', 0, 'cloud'],
                ['박무', 4, '박무', 0, 'cloud'],
                ['안개 끝', 9, '안개 끝', 0, 'cloud'],
                ['번개', 55, '번개', 1, 'cloud_lightning'],
                ['천둥번개 끝', 57, '천둥번개 끝', 0, 'cloud']
            ]) {
                const preserved = (await request({
                    now: '2026-12-16T00:28:00Z',
                    city: {weather: raw, cloud: 10},
                    district: {pty: 1, sky: 4, lgt: 0, rn1: 0},
                    minutes: stn => [20, 22, 24, 26].map(m => ({...stn, date: legacyDate(9, m), rns: false, rs15m: 0}))
                })).body.current;
                assert.equal(preserved.pty, 0, db + '/' + raw + ' pty');
                assert.equal(preserved.ptyStr, undefined, db + '/' + raw + ' ptyStr');
                assert.equal(preserved.rn1Str, undefined, db + '/' + raw + ' rn1Str');
                assert.equal(preserved.lgt, expectedLgt, db + '/' + raw + ' lgt');
                assert.equal(preserved.weatherType, expectedType, db + '/' + raw + ' weatherType');
                assert.equal(preserved.weather, expectedWeather, db + '/' + raw + ' weather');
                assert.equal(preserved.skyIcon, expectedIcon, db + '/' + raw + ' skyIcon');
            }
            // Route-level hourly air forecast through real AirForecastList & _insertForecastPollutants
            async function runAirRoute(airkoreaForecasts, arpltnOverride = {}) {
                const air = {
                    stationName: '중구', dataTime: '2026-12-16 09:00',
                    pm25Value: 18, pm25Grade: 2, pm10Value: 35, pm10Grade: 2,
                    ...arpltnOverride
                };
                const airEnv = seoulObservation(db, {
                    now: '2026-12-16T00:28:00Z',
                    city: {weather: '', cloud: 0},
                    district: {pty: 0, sky: 1, lgt: 0, rn1: 0},
                    hourlyPty: [0, 0, 0, 0, 0, 0],
                    shortPty: 0,
                    arpltnInfo: {arpltn: air, list: [air], stnList: [[air]]},
                    airkoreaForecasts,
                    minutes: stn => [20, 22, 24, 26].map(m => ({...stn, date: legacyDate(9, m), rns: false, rs15m: 0}))
                });
                return (await directRequest(airEnv.env.router, {temperatureUnit})).body;
            }
            const airBody = await runAirRoute([
                {code: 'pm25', dataTime: '2026-12-16 10:00', val: 42, pubDate: '2026-12-16 05:00'},
                {code: 'pm25', dataTime: '2026-12-16 11:00', val: 48, pubDate: '2026-12-16 05:00'}
            ]);
            assert.equal(airBody.current.summary1st, '10시부터 초미세먼지 나쁨', db + '/' + temperatureUnit + ' hourly air onset');
            assert.equal(airBody.current.summary1stMeta.kind, 'air');
            // Conflicting rows for 10:00 suppress onset regardless of input order and never leak _altForecasts
            for (const pair of [
                [{code: 'pm25', dataTime: '2026-12-16 10:00', val: 20, pubDate: '2026-12-16 05:00'},
                 {code: 'pm25', dataTime: '2026-12-16 10:00', val: 42, pubDate: '2026-12-16 05:00'}],
                [{code: 'pm25', dataTime: '2026-12-16 10:00', val: 42, pubDate: '2026-12-16 05:00'},
                 {code: 'pm25', dataTime: '2026-12-16 10:00', val: 20, pubDate: '2026-12-16 05:00'}]
            ]) {
                const conflictBody = await runAirRoute([...pair,
                    {code: 'pm25', dataTime: '2026-12-16 11:00', val: 48, pubDate: '2026-12-16 05:00'}]);
                assert.doesNotMatch(conflictBody.current.summary1st || '', /초미세먼지/);
                assert.equal(JSON.stringify(conflictBody).includes('_altForecasts'), false);
                assert.equal(JSON.stringify(conflictBody).includes('_isForecast'), false);
            }
            // A pubDate:null duplicate at 12:00 must not hide a newer 08:00 publication regardless of input order
            for (const dup12 of [
                [{code: 'pm25', dataTime: '2026-12-16 12:00', val: 20, pubDate: null},
                 {code: 'pm25', dataTime: '2026-12-16 12:00', val: 20, pubDate: '2026-12-16 08:00'}],
                [{code: 'pm25', dataTime: '2026-12-16 12:00', val: 20, pubDate: '2026-12-16 08:00'},
                 {code: 'pm25', dataTime: '2026-12-16 12:00', val: 20, pubDate: null}]
            ]) {
                const pubOrderBody = await runAirRoute([
                    {code: 'pm25', dataTime: '2026-12-16 10:00', val: 42, pubDate: '2026-12-16 05:00'},
                    {code: 'pm25', dataTime: '2026-12-16 11:00', val: 48, pubDate: '2026-12-16 05:00'},
                    ...dup12
                ]);
                assert.doesNotMatch(pubOrderBody.current.summary1st || '', /초미세먼지/);
            }
        }
    }
    console.log('#3481 precipitation evidence passed in both DB modes and units');
}

async function pairedRowsRoutes() {
    const observed = {stationName: '중구', dataTime: '2026-12-16 09:00', pm25Value: 18, pm25Grade: 2};
    const validFrom = Date.parse(seoulNow) / 1000;
    const expiresAt = validFrom + 600;
    const mismatches = [];
    for (const db of ['1.0', '2.0']) {
        for (const [temperatureUnit, comparison, range] of [
            ['C', '어제보다 -4℃', '최고 7℃, 최저 5℃'], ['F', '어제보다 -7℉', '최고 45℉, 최저 41℉']
        ]) {
            const dry = {yesterdayTemp: 9.5, city: {weather: '', cloud: -1, wsd: 1},
                district: {pty: 0, sky: -1, reh: 61, wsd: 1}, hourlyPty: Array(6).fill(0), shortPty: 0,
                minutes: stn => [0, 2, 4, 6].map(m => ({...stn, date: legacyDate(9, m), rns: false, rs15m: 0, wsd: 1}))};
            const noMaxEnv = seoulObservation(db, {...dry, yesterdayTemp: 7.5, city: {...dry.city, weather: '맑음', cloud: 0}, district: {...dry.district, sky: 1}}).env;
            const noMaxRoute = noMaxEnv.router.stack.find(layer => layer.route && layer.route.path === '/coord/:loc').route;
            const noMaxConvert = noMaxRoute.stack[noMaxEnv.methods.indexOf('convertUnits')];
            const originalConvert = noMaxConvert.handle;
            noMaxConvert.handle = (req, res, next) => {
                delete req.midData.dailyData.find(row => row.date === '20261216').taMax;
                req.current.sensorytem = 2;
                originalConvert(req, res, next);
            };
            const spare = (await directRequest(noMaxEnv.router, {temperatureUnit})).body.current;
            assert.deepEqual([spare.summary1st, spare.summary2nd],
                [temperatureUnit === 'C' ? '체감온도 2℃, 어제보다 -2℃' : '체감온도 36℉, 어제보다 -4℉', '맑음, 습도 61%']);
            const env = seoulObservation(db, dry).env;
            const route = env.router.stack.find(layer => layer.route && layer.route.path === '/coord/:loc').route;
            const conversion = route.stack[env.methods.indexOf('convertUnits')];
            const convert = conversion.handle;
            conversion.handle = (req, res, next) => { req.current.sensorytem = 3; convert(req, res, next); };
            const paired = (await directRequest(env.router, {temperatureUnit})).body.current;
            assert.equal(paired.summary1st, comparison + (temperatureUnit === 'C' ? ', 체감온도 3℃' : ', 체감온도 37℉'));
            const future = seoulObservation(db, {...dry, yesterdayTemp: 7.5,
                hourlyPty: [0, 0, 5, 5, 0, 0], district: {...dry.district, reh: 54},
                minutes: stn => [0, 2, 4, 6].map(m => ({...stn, date: legacyDate(9, m),
                    rns: false, rs15m: 0, wsd: 1, reh: 54}))}).env;
            const futureRoute = future.router.stack.find(layer => layer.route && layer.route.path === '/coord/:loc').route;
            const futureConversion = futureRoute.stack[future.methods.indexOf('convertUnits')];
            const originalFuture = futureConversion.handle;
            futureConversion.handle = (req, res, next) => {
                req.current.sensorytem = 2;
                req.kmaRankedObservation.district = req.kmaRankedObservation.district.map(({sky, ...row}) => row);
                originalFuture(req, res, next);
            };
            const futureCurrent = (await directRequest(future.router, {temperatureUnit})).body.current;
            assert.equal(futureCurrent.summary2nd, temperatureUnit === 'C' ?
                '체감온도 2℃, 습도 54%' : '체감온도 36℉, 습도 54%');
            const clear = {...dry, city: {...dry.city, cloud: 0}, district: {...dry.district, sky: 1}};
            const wind = {...clear, warningVar: 1, yesterdayTemp: 5.5};
            const stationRh = {...dry, district: {...dry.district, reh: -1}, city: {...dry.city, reh: 61}};
            const futureAir = {...clear,
                arpltnInfo: {arpltn: observed, list: [observed], stnList: [[observed]]},
                airkoreaForecasts: ['10:00', '11:00'].map(time => ({code: 'pm25', dataTime: '2026-12-16 ' + time,
                    val: 42, pubDate: '2026-12-16 05:00'}))};
            for (const [name, fixture, first, second, kind, id] of [
                ['wind', wind, '강풍경보, 맑음', range, 'warning', 'warning:1-2'],
                ['forecast sky / grid RH', dry, comparison + ', 습도 61%', range, 'comparison', 'comparison'],
                ['forecast sky / station RH', stationRh, comparison + ', 습도 61%', range, 'comparison', 'comparison'],
                ['measured sky', clear, comparison + ', 맑음', range, 'comparison', 'comparison'],
                ['future air', futureAir, '10시부터 초미세먼지 나쁨', comparison + ', 맑음', 'air', 'air:forecast-pm25-3-202612161000']
            ]) {
                const {body: {current}, headers} = await directRequest(seoulObservation(db, fixture).env.router, {temperatureUnit});
                const label = [db, temperatureUnit, name].join('/');
                try {
                    assert.equal(current.sky, 1, label + ' displayed sky');
                    assert.equal(current.reh, 61, label + ' displayed RH');
                    assert.deepEqual({...current.summary1stMeta}, {kind, id: 'kr:20261216:' + id, validFrom, expiresAt}, label);
                    assert.deepEqual({...current.summary2ndMeta}, {kind: kind === 'air' ? 'comparison' : 'range',
                        id: 'kr:20261216:' + (kind === 'air' ? 'comparison' : 'range'), validFrom, expiresAt}, label);
                    assert.equal(headers['cache-control'], 'max-age=120, s-maxage=120, must-revalidate', label);
                    assert.deepEqual([current.summary1st, current.summary2nd], [first, second], label);
                } catch (err) {
                    mismatches.push(err.message);
                }
            }
        }
    }
    assert.deepEqual(mismatches, [], '#3514 paired route rows');
    console.log('#3514 paired rows passed in both DB modes and units');
}

// One response combines master's ranked rows and dry observation with the localized warning, air and number text (#2613).
async function localizedRoutes() {
    const locale = require('../../lib/i18n/locale');
    const calendar = {readYear: () => null};
    for (const db of ['1.0', '2.0']) {
        for (const tag of ['ko', 'en', 'fr', 'de', 'es', 'ja', 'pt']) {
            const label = db + '/' + tag;
            const strings = require('../../locales/' + tag + '.json');
            const fixture = makeFixture(locations[0], 'newer');
            const areaCode = require('../../lib/kmaWarningZones').zonesForTown(fixture.place.town)[0];
            fixture.zoneRows = [{active: true, areaCode, warnVar: 3, warnStress: 0}];
            const air = {stationName: '중구', dataTime: '2026-09-24 09:00', pm25Value: 35.5, pm25Grade: 3};
            fixture.arpltnInfo = {arpltn: air, list: [air], stnList: [[air]]};
            // The station reports dry thunder while the district row still says rain.
            fixture.stnWeather = {weather: '천둥번개,강수없음', stnDateTime: '2026.09.24.09:05', rns: false, rs1h: 0};
            Object.assign(fixture.current.at(-1), {pty: 1, rn1: 1});
            const env = createHarness(db, fixture, {modules: {'./solarTerms/calendar': calendar}, translate: key => strings[key] || key});
            const headers = {'cache-control': 'private, no-store'};
            const {current} = await new Promise((resolve, reject) => {
                const path = '/coord/37.5665,126.978';
                const translate = key => strings[key] || key;
                env.router.handle({method: 'GET', url: path, originalUrl: '/v000903/kma' + path + '?temperatureUnit=C',
                    baseUrl: '/v000903/kma', headers: {}, query: {temperatureUnit: 'C'}, sessionID: 'synthetic-smoke'}, {
                    __: translate, getLocale: () => tag, localeInfo: locale.resolve(tag),
                    setHeader(name, value) { headers[name.toLowerCase()] = value; },
                    getHeader: name => headers[name.toLowerCase()], vary() {}, json: resolve
                }, err => reject(err || new Error('No JSON response')));
            });
            assert.equal(headers['cache-control'], 'private, no-store', label + ' personal prose stays private');
            assert.equal(current.pty, 0, label + ' dry observation wins');
            assert.equal(current.weatherType, 56, label);
            assert.ok(current.weather && current.summary && current.summaryWeather, label);
            if (tag === 'ko') {
                assert.equal(current.weather, '천둥번개, 강수없음', label);
                assert.equal(current.summary1stMeta.kind, 'warning', label);
                assert.match(current.summary1st, /^한파주의보/, label);
            } else {
                assert.equal(Object.keys(current).some(key => /^summary(?:1st|2nd)/.test(key)), false, label + ' has no ranked rows');
                for (const field of ['weather', 'summary', 'summaryWeather', 'summaryAir']) {
                    assert.doesNotMatch(current[field], /[\uAC00-\uD7AF]|LOC_/, label + ' ' + field + ' ' + current[field]);
                }
                assert.ok(current.summaryAir.includes(['en', 'ja'].includes(tag) ? '35.5' : '35,5'), label + ' ' + current.summaryAir);
            }
        }
    }
    console.log('Ranked rows, dry observations and seven-language text combine in both DB modes');
}

const criterion = process.argv[2];
(criterion === 'localized' ? localizedRoutes() : criterion === 'pairs' ? pairedRowsRoutes() : criterion === 'night' ? timedRoutes() : criterion === 'precipitation' ? precipitationEvidenceRoutes() : criterion === 'snow-fog' ? snowAndFogRoutes() : criterion === 'composition' ? compositionRoutes() :
    criterion === 'review' ? reviewRoutes() : criterion === 'observed' ? observedRoutes() :
    criterion === 'S1' || criterion === 'S2' ? weatherScenario(criterion) :
    criterion === 'thermal' ? thermalInputs() : criterion ? rankedAcceptance(criterion) : run().then(async () => {
    await rankedAcceptance('AC1');
    await rankedAcceptance('AC2');
    await timedRoutes();
    await thermalInputs();
    await weatherScenario('S1');
    await weatherScenario('S2');
    await observedRoutes();
    await reviewRoutes();
    await compositionRoutes();
    await snowAndFogRoutes();
    await precipitationEvidenceRoutes();
    await pairedRowsRoutes();
    await localizedRoutes();
})).catch(err => { console.error(err); process.exitCode = 1; });
