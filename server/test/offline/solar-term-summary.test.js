'use strict';
const assert = require('assert');
const summary = require('../../lib/solarTerms/summary');
const config = require('../../config/solar-terms/kr.json');

const input = {id:'solar-315', nameKo:'입춘', date:'2026-02-04'};
const current = {date:'20260204', time:10, t1h:2};
const ranked = items => summary.select(items, current, {temperatureUnit:'C'}, input, null, {__:x=>x});
const clear = {kind:'weather', str:'맑음', grade:2.5};
const breeze = {kind:'wind', str:'약한 바람', grade:2};
assert.equal(ranked([clear,breeze]), '입춘, 맑음');
assert(summary.activate(config));

function copyConfig() { return JSON.parse(JSON.stringify(config)); }
for (const mutate of [p => p.terms.pop(), p => { p.terms[0].id = 'solar-500'; },
    p => {p.terms[0] = p.terms[1];}, p => {p.terms[0].group = 'none';}]) {
    const bad = copyConfig();
    mutate(bad);
    assert.strictEqual(summary.activate(bad), false);
    assert.equal(ranked([clear]),'입춘, 맑음');
}
const spare = {id:'solar-345', nameKo:'경칩'};
const excluded = {id:'solar-30', nameKo:'곡우'};
const labels = {__:s=>s};
function choose(term, items, reported = {}, range = null) {
    return summary.select(items, Object.assign({},current,reported), {temperatureUnit:'C'},term,range,labels);
}
assert.equal(choose(spare,[clear]), '맑음, 경칩');
assert.equal(choose(spare,[clear,breeze]), '맑음, 약한 바람');
assert.equal(choose(excluded,[clear]),'맑음');
const alternate = copyConfig();
alternate.terms.find(row=>row.id==='solar-30').group = 'featured';
assert(summary.activate(alternate));
assert.equal(choose(excluded,[clear]),'곡우, 맑음');
assert(summary.activate(config));
const warning = {weather:9, weatherStr:'한파', level:1, levelStr:'주의보'};
const hazards = [{kind:'air', str:'미세먼지 매우 나쁨', grade:4},
    {kind:'feels', str:'체감온도 -25˚', grade:8}];
assert.equal(choose(input,hazards,{specialInfo:[warning,warning],sensorytem:-25}), '한파주의보, 미세먼지 매우 나쁨');
assert.equal(choose(input,[clear,{kind:'uv',str:'자외선 높음',grade:2}],{ultrvGrade:2}),
    '자외선 높음, 입춘');
// Use the actual KMA text-to-code mapping so different hazards cannot silently share a slot.
const descriptions = require('../../controllers/controller.weather.desc');
const rainWarning = {weather:3, weatherStr:'호우', level:2, levelStr:'경보'};
const snowWarning = {weather:4, weatherStr:'대설', level:2, levelStr:'경보'};
function storm(warnings, text, pty) {
    return choose(input,[{kind:'weather',str:text,grade:3},{kind:'precipitation',str:'관측 강수량',grade:4}],{
        specialInfo:warnings,weatherType:descriptions.makeWeatherType(text),pty,rn1:1
    });
}
for (const text of ['번개','마른뇌전','뇌우','뇌우,우박','우박','얼음싸라기','용오름']) {
    assert.equal(storm([rainWarning],text,1),'호우경보, '+text);
}
assert.equal(storm([rainWarning,rainWarning],'강한비계속',1),'호우경보, 입춘');
assert.equal(storm([snowWarning,snowWarning],'강한눈계속',3),'대설경보, 입춘');
assert.equal(storm([rainWarning],'강한눈계속',3),'호우경보, 강한눈계속');
assert.equal(storm([snowWarning],'강한비계속',1),'대설경보, 강한비계속');
assert.equal(storm([rainWarning,snowWarning],'강한비계속',1),'호우경보, 대설경보');

const {remainingSeconds} = require('../../lib/solarTerms/summaryCache');
assert.equal(remainingSeconds('2026-02-04', Date.parse('2026-02-04T14:59:58.900Z')),1);
assert.equal(remainingSeconds('2026-02-04', Date.parse('2026-02-04T15:00:00Z')),0);
assert.equal(remainingSeconds('2026-02-05', Date.parse('2026-02-04T14:59:59Z')),0);
console.log('solar-term summary priorities, KST expiry and policy validation passed');

const rankedSummary = require('../../lib/kmaRankedSummary');
const korean = require('../../locales/ko.json');
const labelsKo = {__: key => korean[key] || key, getLocale: () => 'ko'};
const sun = require('../../lib/sunRiseSet');
const quietNow = Date.parse('2026-04-15T04:00:00Z');
const quietInput = {
    date: '20260415', observedAt: quietNow, t1h: 8, delta: -1, sky: 4, pty: 0, wsd: 2,
    range: {min: 3, max: 9}, shortest: [], warningCoverage: true, place: '수원시'
};
function newRows(input, {now = quietNow, air, airUnit = 'airkorea', temperatureUnit = 'C', term} = {}) {
    return rankedSummary.select(input, air, {temperatureUnit, airUnit}, term, now, labelsKo);
}
function textRows(rows) { return [rows.summary1st, rows.summary2nd]; }

const quiet = newRows(quietInput);
assert.deepEqual(textRows(quiet), ['어제보다 -1℃, 흐림', '최고 9℃, 최저 3℃']);
assert.equal(quiet.summary1stMeta.kind, 'comparison');
const fahrenheit = newRows(quietInput, {temperatureUnit: 'F'});
assert.deepEqual(textRows(fahrenheit), ['어제보다 -2℉, 흐림', '최고 48℉, 최저 37℉']);
assert.deepEqual(fahrenheit.summary1stMeta, quiet.summary1stMeta);

for (const [pty, label] of ['비', '비/눈', '눈', '소나기', '빗방울', '빗방울/눈날림', '눈날림'].entries()) {
    assert.deepEqual(textRows(newRows({...quietInput, pty: pty + 1})), [label, '최고 9℃, 최저 3℃']);
}
assert.deepEqual(textRows(newRows({...quietInput, pty: -1, pop: 99, rn1: 10})), textRows(quiet));

const partial = [
    [{delta: undefined}, ['흐림', '최고 9℃, 최저 3℃'], 'weather'],
    [{sky: -1}, ['어제보다 -1℃', '최고 9℃, 최저 3℃'], 'comparison'],
    [{delta: undefined, sky: -1}, ['최고 9℃, 최저 3℃', undefined], 'range'],
    [{range: null, pty: 1}, ['비', undefined], 'weather']
];
for (const [change, texts, kind] of partial) {
    const out = newRows({...quietInput, ...change});
    assert.deepEqual(textRows(out), texts);
    assert.equal(out.summary1stMeta.kind, kind);
    assert.equal(Boolean(out.summary2nd), Object.hasOwn(out, 'summary2ndMeta'));
}
assert.deepEqual(newRows({...quietInput, delta: undefined, sky: -1, range: null}), {});
for (const observedAt of [quietNow - 3 * 3600000, quietNow + 1, Date.parse('2026-04-14T14:59:00Z')]) {
    assert.deepEqual(newRows({...quietInput, observedAt}), {});
}
const shortlyStale = newRows({...quietInput, observedAt: quietNow - 3 * 3600000 + 42000});
assert.equal(shortlyStale.summary1stMeta.expiresAt - shortlyStale.summary1stMeta.validFrom, 42);
assert.deepEqual(newRows({...quietInput, currentPublication: '202604151400'}), {});

const warningEnd = quietNow / 1000 + 81;
const warnings = [
    {weather: 9, level: 1, weatherStr: '한파', levelStr: '주의보'},
    {weather: 3, level: 2, weatherStr: '호우', levelStr: '경보', expiresAt: warningEnd},
    {weather: 3, level: 1, weatherStr: '호우', levelStr: '주의보'}
];
const warned = newRows({...quietInput, pty: 1, warnings});
assert.deepEqual(textRows(warned), ['수원시 호우경보 외 1건', '최고 9℃, 최저 3℃']);
assert.equal(warned.summary2ndMeta.expiresAt, warningEnd);
assert.deepEqual(textRows(newRows({...quietInput, pty: 1, warnings, weather: '뇌우', weatherType: 50})),
    ['수원시 호우경보 외 1건', '뇌우']);
assert.deepEqual(textRows(newRows({...quietInput, pty: 1, warnings: [
    {...warnings[1], expiresAt: quietNow / 1000}
]})), ['비', '최고 9℃, 최저 3℃']);
assert.deepEqual(textRows(newRows({...quietInput, pty: 2, weather: '강한눈계속', weatherType: 43})),
    ['강한눈계속', '최고 9℃, 최저 3℃']);

for (const [airUnit, grade, label, severe] of [
    ['airkorea', 3, '나쁨', false], ['airkorea_who', 4, '매우나쁨', true],
    ['airnow', 4, '나쁨', false], ['aqicn', 5, '매우나쁨', true], ['airnow', 6, '위험', true]
]) {
    const air = {pm25Value: -1, pm25Grade: grade, o3Value: 0.2, o3Grade: grade, aqiValue: 200, aqiGrade: grade};
    const out = newRows({...quietInput, t1h: -12, feels: -10}, {airUnit, air});
    assert.deepEqual(textRows(out), severe ? ['오존 ' + label, '체감온도 -10℃'] : ['체감온도 -10℃', '오존 ' + label]);
    assert.equal(out[severe ? 'summary1stMeta' : 'summary2ndMeta'].kind, 'air');
}
for (const air of [{pm25Value: 25, pm25Grade: 3}, {pm25Value: 150, pm25Grade: 6, dataTime: '2026-04-15 13:01'},
    {pm25Value: 150, pm25Grade: 6, dataTime: '2026-04-15 05:00'}, {pm25Value: NaN, pm25Grade: 5}]) {
    assert.deepEqual(textRows(newRows(quietInput, {airUnit: 'airnow', air})), textRows(quiet));
}
assert.deepEqual(textRows(newRows({...quietInput, wsd: 9, feels: 5, dspls: 82, dsplsGrade: 3, reh: 70,
    t1h: 8, delta: 4, range: {min: 3, max: 16}})), ['체감온도 5℃', '바람강함']);
assert.deepEqual(textRows(newRows({...quietInput, wsd: NaN, feels: -12, dspls: 82, dsplsGrade: 3, reh: 101})),
    textRows(quiet));
assert.equal(newRows({...quietInput, feels: -9.9, t1h: -8, delta: -1}, {temperatureUnit: 'F'}).summary1stMeta.kind,
    'comparison', 'rounding Fahrenheit must not trigger the Celsius threshold');

const rainAt = Date.parse('2026-04-15T06:00:00Z');
const shortest = [{at: rainAt - 3600000, pty: 0}, {at: rainAt, pty: 1}];
const rainInput = {...quietInput, shortestPublication: '202604151230', shortest};
assert.deepEqual(textRows(newRows(rainInput)), ['15시부터 비', '최고 9℃, 최저 3℃']);
for (const rejected of [[shortest[1]], [shortest[0], {...shortest[1], issue: '202604151130'}],
    [shortest[0], shortest[1], {...shortest[1], pty: 0}], [{...shortest[0], pty: -1}, shortest[1]]]) {
    assert.deepEqual(textRows(newRows({...rainInput, shortest: rejected})), textRows(quiet));
}
const ending = newRows({...rainInput, pty: 1, shortest: shortest.map(slot => ({...slot, pty: 1 - slot.pty}))},
    {now: rainAt - 36000});
assert.deepEqual(textRows(ending), ['비, 15시까지', '최고 9℃, 최저 3℃']);
assert.equal(ending.summary2ndMeta.expiresAt, rainAt / 1000);
const nightNow = Date.parse('2026-04-15T12:00:00Z');
const morning = Date.parse('2026-04-15T22:00:00Z');
const nextMorning = newRows({...quietInput, observedAt: nightNow, shortestPublication: '202604152030',
    shortest: [{at: morning - 3600000, pty: 0}, {at: morning, pty: 3}]}, {now: nightNow});
assert.deepEqual(textRows(nextMorning), ['내일 7시부터 눈', '최고 9℃, 최저 3℃']);

const featured = new Set([0, 90, 150, 180, 270, 315]);
const spareIds = new Set([15, 45, 105, 120, 135, 225, 300, 330, 345]);
for (let degree = 0; degree < 360; degree += 15) {
    const term = {id: 'solar-' + degree, nameKo: '절기', date: '2026-04-15'};
    const out = newRows({...quietInput, pty: 1}, {term});
    const termAllowed = featured.has(degree) || spareIds.has(degree);
    assert.deepEqual(textRows(out), ['비', termAllowed ? '절기' : '최고 9℃, 최저 3℃'], term.id);
    assert.equal(out.summary2ndMeta.kind, termAllowed ? 'term' : 'range');
    assert.deepEqual(textRows(newRows({...quietInput, warningCoverage: false}, {term})), textRows(quiet));
}

// The nationwide city coordinates are rounded reference grid centers. Use
// synthetic weather at each point so the matrix stays deterministic and offline.
const cities = [
    ['서울특별시', '', 37.564, 126.980], ['강원도', '춘천시', 37.879, 127.732],
    ['강원도', '강릉시', 37.749, 128.878], ['대전광역시', '', 36.347, 127.387],
    ['충청북도', '청주시', 36.642, 127.489], ['전라북도', '전주시', 35.824, 127.148],
    ['광주광역시', '', 35.157, 126.853], ['대구광역시', '', 35.869, 128.604],
    ['부산광역시', '', 35.177, 129.077], ['제주특별자치도', '제주시', 33.496, 126.533],
    ['인천광역시', '', 37.453, 126.707], ['전라남도', '목포시', 34.809, 126.394],
    ['전라남도', '여수시', 34.757, 127.664], ['경상북도', '안동시', 36.565, 128.732],
    ['울산광역시', '', 35.535, 129.314]
];
let cases = 0;
for (const [region, city, lat, lon] of cities) {
    for (const month of ['04', '07', '10', '12']) {
        const date = '2026' + month + '15';
        const riseSet = sun.compute(lat, lon, date);
        assert.ok(riseSet.sunrise && riseSet.sunset);
        for (const time of ['02:00', '08:00', '13:00', '17:15', '21:00']) {
            const now = Date.parse('2026-' + month + '-15T' + time + ':00+09:00');
            const current = {date, time: time.slice(0, 2) + '00', t1h: 8, sky: 4, pty: 0,
                wsd: 2, yesterday: {date: '2026' + month + '14', time: time.slice(0, 2) + '00', t1h: 9}};
            const req = {version: 'v000903', gCoord: {lat, lon}, params: {region, city}, current,
                currentList: [current], midData: {dailyData: [{date, taMax: 9, taMin: 3, ultrv: 8, ...riseSet}]}};
            const out = newRows(rankedSummary.capture(req, labelsKo), {now});
            assert.deepEqual(textRows(out), [time === '13:00' ? '예상 최고 자외선 매우 높음' : quiet.summary1st, quiet.summary2nd],
                [region, city, month, time].join('/'));
            cases++;
        }
    }
}
assert.equal(cases, 300);

const nearSunset = Date.parse('2026-04-15T06:59:30Z');
const uvInput = {...quietInput, observedAt: nearSunset, uv: 11, sunrise: '2026.04.15 08:00', sunset: '2026.04.15 16:00'};
const uv = newRows(uvInput, {now: nearSunset});
assert.equal(uv.summary1st, '예상 최고 자외선 위험');
assert.equal(uv.summary2ndMeta.expiresAt - uv.summary1stMeta.validFrom, 30);
for (const change of [{sunset: undefined}, {sunset: '2026.04.14 16:00'}, {sunset: '2026.04.15 15:59'}, {pty: 1}]) {
    assert.notEqual(newRows({...uvInput, ...change}, {now: nearSunset}).summary1stMeta.kind, 'uv');
}
console.log('Ranked rows passed 300 nationwide city/season/time cases, all 24 term groups and targeted edge cases');

const test = require('node:test');
const warningZones = require('../../lib/kmaWarningZones');

test('ANT-1: the KMA major warning leads and repeated zones count once per hazard', () => {
    const areaCodes = ['L1011900', 'L1010000']; // Suwon and its province.
    const active = warningZones.specialInfoFor([
        {active: true, areaCode: areaCodes[0], warnVar: 1, warnStress: 2},
        {active: true, areaCode: areaCodes[1], warnVar: 1, warnStress: 2},
        {active: true, areaCode: areaCodes[1], warnVar: 2, warnStress: 0},
        {active: true, areaCode: areaCodes[0], warnVar: 2, warnStress: 1},
        {active: true, areaCode: areaCodes[1], warnVar: 3, warnStress: 0}
    ], areaCodes);
    const major = active.filter(warning => warning.level === 4);
    assert.equal(major.length, 2, 'the real KMA adapter retains both matched zones');
    const until = quietNow / 1000 + 47;
    const mixed = newRows({...quietInput, warnings: active.map(warning => warning.level === 4 ?
        {...warning, expiresAt: until} : warning)});
    assert.deepEqual(textRows(mixed), ['수원시 강풍중대경보 외 2건', '최고 9℃, 최저 3℃']);
    assert.equal(mixed.summary1stMeta.id, 'kr:20260415:warning:1-4');
    assert.equal(mixed.summary1stMeta.expiresAt, until);
    assert.equal(mixed.summary2ndMeta.expiresAt, until);
    assert.equal(rankedSummary.remainingSeconds(mixed, quietNow + 46500), 0);
    assert.deepEqual(textRows(newRows({...quietInput, warnings: major})), ['수원시 강풍중대경보', '최고 9℃, 최저 3℃']);
});

test('ANT-2: a typhoon suppresses redundant land wind and retains distinct facts', () => {
    const typhoon = {weather: 10, level: 2, weatherStr: '태풍', levelStr: '경보'};
    const wave = {weather: 2, level: 2, weatherStr: '풍랑', levelStr: '경보'};
    const surge = {weather: 7, level: 2, weatherStr: '폭풍해일', levelStr: '경보'};
    const windy = {...quietInput, place: '부산', wsd: 16};
    assert.deepEqual(textRows(newRows({...windy, warnings: [typhoon]})), ['부산 태풍경보', '최고 9℃, 최저 3℃']);
    const dangerousWind = {...windy, weatherType: descriptions.makeWeatherType('dangerously windy'), weather: '바람매우강함'};
    assert.equal(dangerousWind.weatherType, 63);
    assert.deepEqual(textRows(newRows({...dangerousWind, warnings: [typhoon]})), ['부산 태풍경보', '최고 9℃, 최저 3℃']);
    assert.deepEqual(textRows(newRows({...dangerousWind, warnings: [wave, surge]})), ['부산 폭풍해일경보 외 1건', '바람매우강함']);

    for (const [pty, label] of [[1, '비'], [3, '눈']]) {
        const now = rainAt - 30000;
        const out = newRows({...rainInput, observedAt: now, warnings: [typhoon, wave, surge],
            place: '부산', wsd: 16, shortest: [shortest[0], {...shortest[1], pty}]}, {now});
        assert.deepEqual(textRows(out), ['부산 태풍경보 외 2건', '15시부터 ' + label]);
        assert.equal(out.summary1stMeta.expiresAt, rainAt / 1000);
        assert.equal(out.summary2ndMeta.expiresAt, rainAt / 1000);
    }
    assert.deepEqual(textRows(newRows({...windy, warnings: [typhoon], weatherType: 50, weather: '뇌우'})),
        ['부산 태풍경보', '뇌우']);
    assert.deepEqual(textRows(newRows({...windy, warnings: [{...typhoon, expiresAt: quietNow / 1000}]})),
        ['바람매우강함', '최고 9℃, 최저 3℃']);
});

test('ANT-3: warning labels strip city district suffixes and keep ordinary city names', () => {
    for (const [city, label] of [
        ['수원시장안구', '수원시'], ['성남시 분당구', '성남시'], ['시흥시', '시흥시'], ['군포시', '군포시'], ['연천군', '연천군']
    ]) {
        const current = {date: '20260415', time: '1300', t1h: 8, pty: 0, sky: 4, specialInfo: [warnings[1]]};
        const req = {version: 'v000903', params: {region: '경기도', city}, gCoord: {lat: 37.3, lon: 127.0},
            current, currentList: [current], solarTermWarningsCovered: true};
        const out = newRows(rankedSummary.capture(req, labelsKo));
        assert.equal(out.summary1st, label + ' 호우경보', city);
    }
});

test('ANT-4: thermal source IDs remain stable across units and distinct across facts', () => {
    for (const [data, key, text] of [
        [{feels: -11}, 'feels', '체감온도 -11℃'],
        [{t1h: 34}, 't1h', '기온 34℃'],
        [{t1h: 29, reh: 75, dspls: 81, dsplsGrade: 3}, 'dspls', '불쾌지수 매우 높음'],
        [{feels: 4}, 'feels', '체감온도 4℃']
    ]) {
        const input = {...quietInput, ...data};
        const celsius = newRows(input);
        const fahrenheit = newRows(input, {temperatureUnit: 'F'});
        assert.deepEqual(textRows(celsius), [text, '최고 9℃, 최저 3℃']);
        assert.equal(celsius.summary1stMeta.id, 'kr:20260415:temperature-risk:' + key);
        assert.deepEqual(fahrenheit.summary1stMeta, celsius.summary1stMeta);
        assert.equal(celsius.summary1stMeta.expiresAt, quietNow / 1000 + 600);
        assert.equal(celsius.summary2ndMeta.expiresAt, celsius.summary1stMeta.expiresAt);
    }
});

test('apparent temperature requires valid canonical temperature and supplied humidity', () => {
    for (const reh of [-1, 101, NaN, null, '80']) {
        assert.deepEqual(textRows(newRows({...quietInput, reh, feels: -11})), textRows(quiet), String(reh));
    }
    for (const t1h of [undefined, -50, 60, NaN]) {
        assert.deepEqual(textRows(newRows({...quietInput, t1h, delta: undefined, feels: -11})),
            ['흐림', '최고 9℃, 최저 3℃'], String(t1h));
    }
    assert.deepEqual(textRows(newRows({...quietInput, t1h: 34, reh: -1, feels: -11})),
        ['기온 34℃', '최고 9℃, 최저 3℃']);
    assert.deepEqual(textRows(newRows({...quietInput, reh: undefined, feels: 4})),
        ['체감온도 4℃', '최고 9℃, 최저 3℃']);
});

function rankedInVm(prime) {
    const filename = require.resolve('../../lib/kmaRankedSummary');
    const source = require('node:fs').readFileSync(filename, 'utf8');
    const module = {exports: {}};
    require('node:vm').runInNewContext(prime + '\n' + source, {
        module, require: require('node:module').createRequire(filename)
    }, {filename});
    return module.exports;
}

test('GEM-1: preliminary notices are neither active nor counted', () => {
    const preliminary = {weather: 1, level: 3, weatherStr: '강풍', levelStr: '예비특보'};
    const active = warnings[1];
    const out = newRows({...quietInput, wsd: 9, warnings: [preliminary, {...preliminary, level: 5}, active]});
    assert.deepEqual(textRows(out), ['수원시 호우경보', '바람강함']);
    assert.deepEqual(textRows(newRows({...quietInput, warnings: [preliminary]})), textRows(quiet));
});

test('GEM-3: cache validation uses own keys without relying on Object.hasOwn', () => {
    const cache = rankedInVm('delete Object.hasOwn;');
    assert.equal(cache.remainingSeconds(Object.create(quiet), quietNow), undefined);
    assert.equal(cache.remainingSeconds(Object.assign(Object.create(null), quiet), quietNow), 600);
    assert.equal(cache.remainingSeconds({summary2nd: '고립된 두 번째 줄'}, quietNow), 0);
});

const deadlineCases = [
    [{...quietInput, hasStationDate: true, stationSelected: false, stationAt: quietNow - 3 * 3600000,
        weather: '뇌우', weatherType: 50}, '뇌우'],
    [{...rainInput, shortestPublication: '202604151000'}, '15시부터 비']
];
for (const [fixture, firstRow] of deadlineCases) {
    test('GEM-5: the pair uses the source cutoff for ' + firstRow, () => {
        const input = {...fixture, observedAt: quietNow - 3600000};
        const now = quietNow - 23000;
        const out = newRows(input, {now});
        assert.deepEqual(textRows(out), [firstRow, '최고 9℃, 최저 3℃']);
        assert.equal(rankedSummary.remainingSeconds(out, now), 23);
        assert.equal(rankedSummary.remainingSeconds(out, quietNow), 0);
        assert.notEqual(newRows(input, {now: quietNow}).summary1st, firstRow);
    });
}
test('GEM-5: an unselected forecast issue does not shorten the pair', () => {
    const now = quietNow - 23000;
    const out = newRows({...rainInput, observedAt: quietNow - 3600000, shortestPublication: '202604151000',
        warnings: [warnings[0]], weatherType: 50, weather: '뇌우'}, {now});
    assert.deepEqual(textRows(out), ['수원시 한파주의보', '뇌우']);
    assert.equal(rankedSummary.remainingSeconds(out, now), 600);
});

test('GEM-6: a combined province displays the resolved city label', () => {
    for (const [city, warning] of [
        ['북구', '광주 호우경보'], ['목포시', '목포시 호우경보'], ['신안군', '신안군 호우경보'], ['', '호우경보']
    ]) {
        const current = {date: '20260415', time: '1300', t1h: 8, pty: 0, sky: 4, specialInfo: [warnings[1]]};
        const req = {version: 'v000903', params: {region: '전남광주통합특별시', city}, gCoord: {lat: 35.15, lon: 126.85},
            current, currentList: [current], solarTermWarningsCovered: true};
        assert.equal(newRows(rankedSummary.capture(req, labelsKo)).summary1st, warning, city);
    }
});

test('GEM-7: equal candidates retain policy order even under an unstable sort', () => {
    const selector = rankedInVm(`
        const stableSort = Array.prototype.sort;
        Array.prototype.sort = function (compare) {
            // Equal items can arrive in reverse order on an unstable sort.
            return stableSort.call(this.reverse(), compare);
        };
    `);
    const input = {...quietInput, wsd: 9, uv: 8, sunrise: '2026.04.15 06:05', sunset: '2026.04.15 19:05'};
    const out = selector.select(input, null, {temperatureUnit: 'C'}, null, quietNow, labelsKo);
    assert.deepEqual(textRows(out), ['바람강함', '예상 최고 자외선 매우 높음']);
});
