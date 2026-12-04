'use strict';

// Real v000903 KMA, nation and geocode redirect handlers with synthetic provider/DB boundaries.
const assert = require('assert');
const express = require('express');
const fs = require('fs');
const path = require('path');
const h = require('./harness');
const {send} = require('./push-harness');
const {createHarness, makeFixture, locations} = require('./rss-response-smoke');
const locale = require('../../lib/i18n/locale');
const translation = require('../../lib/i18n/translation');

const cases = [
    ['en-US', 'Rain', 'Rainfall 0.5mm, Rain', 'Air quality is good', 'Warning: Heavy rain'],
    ['es-MX', 'Lluvia', 'Lluvia 0.5mm, Lluvia', 'Aire de buena calidad', 'Alerta: Lluvia intensa'],
    ['es-ES', 'Lluvia', 'Lluvia 0,5mm, Lluvia', 'Aire de buena calidad', 'Alerta: Lluvia intensa'],
    ['pt-BR', 'Chuva', 'Chuva 0,5mm, Chuva', 'Qualidade do ar boa', 'Alerta: Chuva forte'],
    ['fr-CA', 'Pluie', 'Pluie 0,5mm, Pluie', 'Bonne qualité de l’air', 'Alerte : Fortes pluies'],
    ['de-DE', 'Regen', 'Niederschlag 0,5mm, Regen', 'Die Luftqualität wird als gut bewertet', 'Warnung: Starkregen'],
    ['ja-JP', '雨', '降水量 0.5mm, 雨', '大気の状態が良いです', '大雨警報'],
    ['ko-KR', '비', '강수량 0.5mm, 비', '대기상태가 좋아요', undefined],
    ['zh-TW', 'Rain', 'Rainfall 0.5mm, Rain', 'Air quality is good', 'Warning: Heavy rain'],
    ['it-IT', 'Rain', 'Rainfall 0.5mm, Rain', 'Air quality is good', 'Warning: Heavy rain']
];

function catalogs() {
    const directory = path.resolve(__dirname, '../../locales');
    const names = fs.readdirSync(directory).sort();
    assert.deepStrictEqual(names, ['de.json', 'en.json', 'es.json', 'fr.json', 'ja.json', 'ko.json', 'pt.json']);
    const bytes = () => names.map(name => fs.readFileSync(path.join(directory, name), 'utf8'));
    const snapshot = bytes();
    const en = JSON.parse(snapshot[1]);
    const slots = text => text.match(/%[sd]|\{(?:hazard|level|month|day|part)\}/g) || [];
    names.forEach((name, index) => {
        const catalog = JSON.parse(snapshot[index]);
        assert.deepStrictEqual(Object.keys(catalog).sort(), Object.keys(en).sort(), name);
        for (const key of Object.keys(en)) {
            const expected = slots(en[key]);
            const actual = slots(catalog[key]);
            assert.deepStrictEqual(key.startsWith('LOC_WARN_') ? actual.sort() : actual,
                key.startsWith('LOC_WARN_') ? expected.sort() : expected, name + ' ' + key);
        }
    });
    return () => assert.deepStrictEqual(bytes(), snapshot, 'runtime did not write catalog files');
}

function weather(header, version = '2.0', air = true, cookies) {
    const f = makeFixture(locations[0], 'newer');
    f.stnWeather = {weather: '비', rs1h: 0.5, t1h: 20};
    if (air) f.arpltnInfo = {arpltn: {pm25Value: 4, pm10Value: 12}, list: [], stnList: []};
    for (const row of f.current) {
        row.rn1 = 0.5;
        row.pty = 1;
    }
    return createHarness(version, f).request({temperatureUnit: 'C', precipitationUnit: 'mm', airUnit: 'airnow'},
        {headers: {'accept-language': header}, cookies});
}

// The native hourly and daily headers share this response contract.
function lines(current) {
    return [current.summaryWeather || current.summary, current.summaryAir].filter(Boolean);
}

const sourceBulletin = {
    announcement: '2026-09-24T09:00:00.000Z',
    title: '호우에 유의하세요',
    comment: '서울에 호우경보가 발표되었습니다.\n<원문>',
    situationList: [
        {weather: 3, weatherStr: '호우', level: 2, levelStr: '경보',
            info: [{timeStr: '9월24일아침', location: '서울'}, {timeStr: '곧 해제', location: '서울'}]},
        {weather: 0, weatherStr: '없음', level: 0, levelStr: '', info: []}
    ]
};

async function routes() {
    const nationHeader = [];
    const childByHeader = new Map();
    const geoHeader = [];
    const config = {apiServer: {url: 'https://fixture.invalid'}};
    const log = h.logger([]);
    const special = h.load('controllers/kma.specialweather.controller.js', {
        async: require('async'), '../models/modelKmaSpecialWeatherZone': {},
        '../lib/kmaWarningZones': require('../../lib/kmaWarningZones'),
        '../models/modelKmaSpecialWeatherSituation': {TYPE_WEATHER_FLASH: 4, find({type}) {
            const query = {sort: () => query, limit: () => query, lean: () => query, exec(callback) {
                callback(null, [{...JSON.parse(JSON.stringify(sourceBulletin)), type}]);
            }};
            return query;
        }}
    }, {log});
    const nation = h.load('routes/v000803/route.nation.js', {
        express, async: require('async'), '../../config/config': config,
        '../../controllers/controllerTown24h': function Controller() {
            this.checkQueryValidation = (req, res, next) => next();
        },
        '../../controllers/kecoController': {},
        '../../lib/air/nationAir': {getAir(callback) { callback(null, [], 'available'); }},
        '../../lib/kmaForecastNarrativeResponse': {attach(result, station, res, done) { done(); }},
        request(url, options, callback) {
            assert(url.startsWith(config.apiServer.url + '/v000901/kma/addr/'));
            const header = options.headers['Accept-Language'];
            nationHeader.push(header);
            if (!childByHeader.has(header)) childByHeader.set(header, weather(header));
            childByHeader.get(header).then(({body}) => callback(null, {statusCode: 200},
                JSON.parse(JSON.stringify(body))), callback);
        }
    }, {log});
    const geo = h.load('routes/v000903/route.geo.v000903.js', {
        express, async: require('async'), '../../config/config': config,
        request(url, options, callback) {
            assert.strictEqual(url, config.apiServer.url + '/geocode/v000903/coord/37.5,127');
            geoHeader.push(options.headers['Accept-Language']);
            callback(null, {statusCode: 200}, {country: 'KR', kmaAddress: {name1: '서울특별시'}});
        }
    }, {log});
    const app = express();
    app.use(translation.middleware);
    app.use('/v000903/nation', nation);
    app.use('/v000903/geo', geo);
    app.get('/v000903/kma/special', (req, res, next) =>
        new special().getCurrent(res, (err, body) => err ? next(err) : res.json(body)));
    const listener = app.listen(0, '127.0.0.1');
    try {
        await new Promise((resolve, reject) => listener.on('listening', resolve).on('error', reject));
        const get = (url, header) => send(listener.address().port, 'GET', '/v000903/' + url, undefined,
            {'Accept-Language': header});
        for (const [header, , weatherLine, airLine, warning] of cases) {
            const [national, geocode, special] = await Promise.all([
                get('nation/KR', header), get('geo/37.5,127', header), get('kma/special', header)
            ]);
            assert.equal(national.status, 200);
            const body = JSON.parse(national.body);
            assert.equal(body.nation, 'KR');
            assert.equal(body.weather.length, 15);
            body.weather.forEach(child => assert.deepStrictEqual(lines(child.current), [weatherLine, airLine]));
            assert.deepStrictEqual(nationHeader.splice(0), Array(15).fill(header));
            assert.equal(geocode.status, 302);
            assert.equal(geoHeader.shift(), header);
            assert.equal(special.status, 200);
            const bulletin = JSON.parse(special.body).find(item => item.type === 1);
            assert.equal(bulletin.title, sourceBulletin.title);
            assert.equal(bulletin.comment, '서울에 \n호우경보가 발표되었습니다.\n\n\n<원문>');
            assert.equal(bulletin.situationList[0].title, warning);
            assert.equal(bulletin.situationList[0].info[0].location, '서울');
            assert.equal(bulletin.situationList[0].info[1].timeStr, '곧 해제');
            if (header === 'ko-KR') assert.deepStrictEqual(bulletin.situationList, sourceBulletin.situationList);
        }
    } finally {
        await new Promise(resolve => listener.close(resolve));
    }
}

async function main() {
    const unchanged = catalogs();
    assert.deepStrictEqual(locale.resolve('en;q=0, *;q=1, zh-Hant-TW;q=1, fr-Latn-CA;q=0.8, de;q=0.8'),
        {tag: 'fr-CA', language: 'fr', region: 'CA', catalog: 'fr'});
    assert.deepStrictEqual(locale.resolve('es-419,es;q=0.9'), {tag: 'es-419', language: 'es', region: '419', catalog: 'es'});
    assert.strictEqual(locale.resolve('ko_KR, de-CH;q=1').tag, 'de-CH');
    assert.strictEqual(locale.resolve('fr-u,de;q=0.9').tag, 'de', 'S1-004 skip incomplete extension');
    assert.strictEqual(locale.fromPush({lang: 'ko-x'}).tag, 'en', 'S1-004 incomplete private use');
    assert.strictEqual(locale.resolve('fr-Latn-CA-u-nu-latn-x-test').tag, 'fr-CA');
    assert.strictEqual(locale.fromPush({lang: 'ko-KR-x-a-b'}).tag, 'ko-KR');
    assert.strictEqual(locale.resolve('fr-CA-CA,de;q=0.9').tag, 'de', 'reject a duplicate region');
    assert.strictEqual(locale.resolve('fr-u-ca-gregory-u-nu-latn,de;q=0.9').tag, 'de', 'reject duplicate extensions');
    assert.strictEqual(locale.resolve('ko;q=2, en;q=0, *').tag, 'en');
    for (const [version, responses] of await Promise.all(['1.0', '2.0'].map(async version =>
        [version, await Promise.all(cases.map(([header]) => weather(header, version)))]))) {
        responses.forEach(({body}, index) => {
            const [header, rain, weatherLine, airLine] = cases[index];
            assert.equal(body.current.weather, rain, version + ' ' + header);
            assert.strictEqual(body.current.rn1, 0.5, 'display formatting preserves numeric precipitation');
            assert.equal(body.units.temperatureUnit, 'C');
            assert.deepStrictEqual(lines(body.current), [weatherLine, airLine]);
        });
    }
    assert.deepStrictEqual(lines((await weather('fr-CA', '2.0', false)).body.current), ['Pluie 0,5mm, Pluie']);
    assert.deepStrictEqual(lines({summaryWeather: '', summary: 'legacy', summaryAir: 'air'}), ['legacy', 'air']);
    assert.deepStrictEqual(lines({summary: 'legacy'}), ['legacy']);
    assert.deepStrictEqual(lines((await weather('es-MX', '2.0', true, {twcookie: 'ja'})).body.current), cases[6].slice(2, 4));
    assert.deepStrictEqual(lines((await weather('es-MX', '2.0', true, {twcookie: 'zh-TW'})).body.current), cases[1].slice(2, 4));
    await routes();
    unchanged();
    console.log('PASS server1 localization: seven languages, both KMA storage versions, nation/geocode/special, two-line client contract');
}

main().catch(error => { console.error(error.stack); process.exitCode = 1; });
