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
    assert.deepEqual(textRows(newRows({...quietInput, pty: pty + 1})), [label + ', 어제보다 -1℃', '최고 9℃, 최저 3℃']);
}
assert.deepEqual(textRows(newRows({...quietInput, pty: -1, pop: 99, rn1: 10})), textRows(quiet));

const partial = [
    [{delta: undefined}, ['흐림', '최고 9℃, 최저 3℃'], 'weather'],
    [{sky: -1}, ['어제보다 -1℃', '최고 9℃, 최저 3℃'], 'comparison'],
    [{delta: undefined, sky: -1}, ['최고 9℃, 최저 3℃', undefined], 'range'],
    [{range: null, pty: 1}, ['비, 어제보다 -1℃', undefined], 'weather']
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
assert.deepEqual(textRows(warned), ['호우경보 외 1건', '최고 9℃, 최저 3℃']);
assert.equal(warned.summary2ndMeta.expiresAt, warningEnd);
assert.deepEqual(textRows(newRows({...quietInput, pty: 1, warnings, weather: '뇌우', weatherType: 50})),
    ['호우경보 외 1건', '뇌우, 어제보다 -1℃']);
assert.deepEqual(textRows(newRows({...quietInput, pty: 1, warnings: [
    {...warnings[1], expiresAt: quietNow / 1000}
]})), ['비, 어제보다 -1℃', '최고 9℃, 최저 3℃']);
assert.deepEqual(textRows(newRows({...quietInput, pty: 2, weather: '강한눈계속', weatherType: 43})),
    ['강한눈계속, 어제보다 -1℃', '최고 9℃, 최저 3℃']);

for (const [airUnit, grade, label, severe] of [
    ['airkorea', 3, '나쁨', false], ['airkorea_who', 4, '매우나쁨', true],
    ['airnow', 4, '나쁨', false], ['aqicn', 5, '매우나쁨', true], ['airnow', 6, '위험', true]
]) {
    const air = {pm25Value: -1, pm25Grade: grade, o3Value: 0.2, o3Grade: grade, aqiValue: 200, aqiGrade: grade};
    const out = newRows({...quietInput, t1h: -12, feels: -10}, {airUnit, air});
    assert.deepEqual(textRows(out), severe ? ['오존 ' + label + ', 어제보다 -1℃', '체감온도 -10℃, 흐림'] :
        ['체감온도 -10℃, 어제보다 -1℃', '오존 ' + label + ', 흐림']);
    assert.equal(out[severe ? 'summary1stMeta' : 'summary2ndMeta'].kind, 'air');
}
for (const air of [{pm25Value: 25, pm25Grade: 3}, {pm25Value: 150, pm25Grade: 6, dataTime: '2026-04-15 13:01'},
    {pm25Value: 150, pm25Grade: 6, dataTime: '2026-04-15 05:00'}, {pm25Value: NaN, pm25Grade: 5}]) {
    assert.deepEqual(textRows(newRows(quietInput, {airUnit: 'airnow', air})), textRows(quiet));
}
assert.deepEqual(textRows(newRows({...quietInput, wsd: 9, feels: 5, dspls: 82, dsplsGrade: 3, reh: 70,
    t1h: 8, delta: 4, range: {min: 3, max: 16}})), ['체감온도 5℃, 어제보다 +4℃', '바람강함, 흐림']);
assert.deepEqual(textRows(newRows({...quietInput, wsd: NaN, feels: -12, dspls: 82, dsplsGrade: 3, reh: 101})),
    textRows(quiet));
assert.equal(newRows({...quietInput, feels: -9.9, t1h: -8, delta: -1}, {temperatureUnit: 'F'}).summary1stMeta.kind,
    'comparison', 'rounding Fahrenheit must not trigger the Celsius threshold');

const rainAt = Date.parse('2026-04-15T06:00:00Z');
const shortest = [{at: rainAt - 3600000, pty: 0}, {at: rainAt, pty: 1}];
const rainInput = {...quietInput, shortestPublication: '202604151230', shortest};
assert.deepEqual(textRows(newRows(rainInput)), ['15시부터 비, 어제보다 -1℃', '최고 9℃, 최저 3℃']);
for (const rejected of [[shortest[1]], [shortest[0], {...shortest[1], issue: '202604151130'}],
    [shortest[0], shortest[1], {...shortest[1], pty: 0}], [{...shortest[0], pty: -1}, shortest[1]]]) {
    assert.deepEqual(textRows(newRows({...rainInput, shortest: rejected})), textRows(quiet));
}
const wetThenDry = [...shortest.map(slot => ({...slot, pty: 1 - slot.pty})), {at: rainAt + 3600000, pty: 0}];
const ending = newRows({...rainInput, pty: 1, shortest: wetThenDry},
    {now: rainAt - 36000});
assert.deepEqual(textRows(ending), ['비, 15시까지', '최고 9℃, 최저 3℃']);
assert.equal(ending.summary2ndMeta.expiresAt, rainAt / 1000);
const nightNow = Date.parse('2026-04-15T12:00:00Z');
const morning = Date.parse('2026-04-15T22:00:00Z');
const nextMorning = newRows({...quietInput, observedAt: nightNow, shortestPublication: '202604152030',
    shortest: [{at: morning - 3600000, pty: 0, issue: '202604152030'},
        {at: morning, pty: 3, issue: '202604152030'}]}, {now: nightNow});
assert.deepEqual(textRows(nextMorning), ['내일 7시부터 눈, 어제보다 -1℃', '최고 9℃, 최저 3℃']);

const springHour = hour => Date.parse('2026-04-15T00:00:00+09:00') + hour * 3600000;
function precipRows(hour, pty, values, options = {}) {
    const now = springHour(hour);
    const issue = new Date(now - 1800000);
    const shortest = values.map((pty, index) => ({pty, at: springHour(hour + index), issue}));
    return newRows({...quietInput, observedAt: now, pty, shortestPublication: issue, shortest, ...options}, {now});
}
const shortRow = (time, pty, pubDate = '202604150500') => ({date: '20260415', time, pty, pubDate});
const shortRain = [shortRow('1500', 1), shortRow('1800', 1), shortRow('2100', 1)];
const precipCases = [
    [8, 1, [1, 1, 1, 0, 5, 1], {}, '비, 11시쯤 잠시 그침'],
    [8, 1, [1, 1, 1, 0, 0, 0], {}, '비, 11시까지'],
    [8, 1, [1, 1, 1, 0], {}, '비, 어제보다 -1℃'],
    [8, 1, [1, 1, 1, 0, -1, 1], {}, '비, 어제보다 -1℃'],
    [8, 1, [1, 1, 1, 0, 0, 0, 1], {}, '11시 그침, 14시 다시 비'],
    [8, 1, [1, 0, 1, 0, 5], {}, '비가 오락가락, 어제보다 -1℃'],
    [8, 3, [3, 0, 3, 0, 7], {}, '눈이 오락가락, 어제보다 -1℃'],
    [8, 3, [3, 0, 3, 0, 1], {}, '오전 눈, 오후 비'],
    [8, 1, [1, 1, 1, 1, 1, 5, 1], {dailyShort: shortRain}, '종일 비, 어제보다 -1℃'],
    [8, 1, [1, 1, 1, 1, 1, 5, 1], {dailyShort: shortRain.slice(0, 2)}, '비, 어제보다 -1℃'],
    [8, 1, [1, 1, 1, 1, 1, 5, 1], {dailyShort: [shortRain[0], shortRain[2]]}, '비, 어제보다 -1℃'],
    [8, 1, [1, 1, 1, 0, 0, 0], {dailyShort: [shortRow('1800', 1)]}, '오전 비, 퇴근길 다시 비'],
    [8, 1, [1, 1, 1, 0, 0, 0], {dailyShort: [shortRow('1800', 3)]}, '오전 비, 퇴근길 눈'],
    [7, 2, [2, 2, 0, 0, 0, 0], {dailyShort: [shortRow('1800', 6)]}, '출근길 비/눈, 퇴근길 빗방울/눈날림'],
    [8, 2, [2, 2, 2, 0, 0, 0], {dailyShort: [shortRow('1500', 6)]}, '오전 비/눈, 오후 빗방울/눈날림'],
    [17, 0, [0, 0], {dailyShort: [shortRow('2100', 1, '202604151400')]}, '밤 비, 어제보다 -1℃'],
    [19, 0, [0, 0], {dailyShort: [{date: '20260416', time: '0600', pty: 1, pubDate: '202604151700'}]}, '내일 출근길 비, 어제보다 -1℃'],
    [21, 0, [0, 0], {dailyShort: [shortRow('2400', 1, '202604151700')]}, '내일 새벽 비, 어제보다 -1℃'],
    [8, 0, [0, 0], {dailyShort: [shortRow('1800', 1, '202604150200')]}, quiet.summary1st],
    [8, 0, [0, 0], {dailyShort: [shortRow('1800', 1, '202604150801')]}, quiet.summary1st],
    [8, 0, [0, 0], {dailyShort: [shortRow('1500', 1), shortRow('1500', 0, '202604150700')]}, quiet.summary1st],
    [8, 0, [0, 0], {dailyShort: [shortRow('1500', 1), shortRow('1500', 0)]}, quiet.summary1st],
    [8, 0, [0, 0], {dailyShort: [shortRow('0900', 1), shortRow('1800', 0)]}, quiet.summary1st],
    [8, 0, [0, 1, 0, 1], {}, '9시부터 비, 어제보다 -1℃'],
    [8, 0, [0, 1, 0, 1], {shortestPublication: '202604150500'}, quiet.summary1st],
    [8, 0, [0, 1, 0, 1], {shortestPublication: '202604150830'}, quiet.summary1st],
    [8, 0, [1, 1, 0, 1], {}, quiet.summary1st],
    [8, 0, [1, 0, 1], {}, quiet.summary1st],
    [21, 1, [1, 1, 0, 0, 1], {}, '23시 그침, 내일 1시 다시 비'],
    [23, 2, [2, 2, 0, 0, 2, 2], {}, '내일 1시 그침, 3시 다시 비/눈']
];
assert.equal(Array.from('출근길 비/눈, 퇴근길 빗방울/눈날림').length, 20);
assert.equal(Array.from('오전 비/눈, 오후 다시 빗방울/눈날림').length, 21);
for (const [hour, pty, values, options, expected] of precipCases) {
    assert.equal(precipRows(hour, pty, values, options).summary1st, expected, JSON.stringify([hour, pty, values, options]));
}
const sameIssue = new Date(springHour(8) - 1800000);
const conflicting = [1, 1, 0, 0].map((pty, index) => ({pty, at: springHour(8 + index), issue: sameIssue}));
conflicting.push({at: springHour(10), pty: 1, issue: sameIssue});
assert.equal(precipRows(8, 1, [], {shortest: conflicting}).summary1st, '비, 어제보다 -1℃');
const uncertainOnset = [0, 1, 0, 1].map((pty, index) => ({pty, at: springHour(8 + index), issue: sameIssue}));
uncertainOnset.push({at: springHour(9), pty: 0, issue: sameIssue});
assert.equal(precipRows(8, 0, [], {shortest: uncertainOnset}).summary1st, quiet.summary1st);
assert.equal(precipRows(8, 1, [1, 1, 1, 0, 0, 0], {
    dailyShort: [shortRow('1800', 1), shortRow('1800', 0)]
}).summary1st, '비, 어제보다 -1℃', 'a possibly wet later slot should not become a final stop');
const almostExpired = precipRows(8, 0, [], {dailyShort: [shortRow('1800', 1, new Date(springHour(2) + 10000))]});
assert.equal(almostExpired.summary1stMeta.expiresAt - almostExpired.summary1stMeta.validFrom, 10);
const timedAroundIssueExpiry = newRows({...quietInput, observedAt: springHour(8), shortestPublication: '202604150530',
    shortest: [{at: springHour(9), pty: 0}, {at: springHour(10), pty: 1}]}, {now: springHour(8.49)});
assert.equal(timedAroundIssueExpiry.summary1stMeta.expiresAt, springHour(8.5) / 1000);
const hiddenTiming = newRows({...quietInput, observedAt: springHour(8), shortestPublication: '202604150530',
    shortest: [{at: springHour(9), pty: 0}, {at: springHour(10), pty: 1}], warnings: [rainWarning]}, {now: springHour(8.49)});
assert.equal(hiddenTiming.summary1stMeta.expiresAt - hiddenTiming.summary1stMeta.validFrom, 600);

const weatherText = require('../../lib/kmaWeatherText');
const sampledTypes = {
    '맑음': 0, '흐림': 3, '구름많음': 2, '박무': 4, '약한 비 연속적': 19, '비 끝': 28,
    '약한 비 단속적': 18, '안개 변화없음': 6, '안개 짙어짐': 8, '안개 끝': 9, '연무': 5, '진눈깨비 끝': 31,
    '약한 눈 연속적': 33, '강한 진눈깨비': 30, '이슬비 끝': 17, '약한 소낙눈': 38, '소낙눈 끝': 40,
    '약한 눈 단속적': 32, '보통 눈 연속적': 35, '약한 진눈깨비': 29, '눈 끝': 41, '약한 싸락눈': 42,
    '황사': 12, '강한 소낙눈': 39, '안개 엷어짐': 7, '강한 이슬비 연속적': 16, '약한 이슬비 단속적': 14,
    '강한 이슬비 단속적': 16, '약한 이슬비 연속적': 14, '보통 비 연속적': 21, '보통 이슬비 단속적': 15,
    '보통 비 단속적': 20, '약한 천둥번개, 비': 50, '천둥번개 끝, 강한 비': 23, '천둥번개 끝': 57,
    '천둥번개 끝, 약한 비': 53, '소나기 끝': 27, '보통 이슬비 연속적': 15, '약한 소나기': 24,
    '강한 비 연속적': 23, '보통 소나기': 25, '천둥번개, 강수없음': 56, '강한 비 단속적': 22,
    '강한 소나기': 26, '얼음싸라기': 58
};
const tomorrowLabels = {ko: '내일', en: 'tomorrow', es: 'mañana', ja: '明日', de: 'morgen', pt: 'amanhã', fr: 'demain'};
const at = {hour: 1, tomorrow: true};
for (const [raw, type] of Object.entries(sampledTypes)) {
    const unspaced = raw.replace(/\s/g, '');
    assert.equal(descriptions.makeWeatherType(raw), type, raw);
    assert.equal(descriptions.makeWeatherType(unspaced), type, raw);
    for (const locale of Object.keys(tomorrowLabels)) {
        const text = weatherText.observation(raw, locale);
        assert.ok(text && !text.includes('undefined'), raw + '/' + locale);
        assert.equal(weatherText.observation('\t' + unspaced + ' ', locale + '-KR'), text);
        if (locale === 'ko') assert.equal(text, raw);
        else assert.doesNotMatch(text, /[가-힣]/);
    }
}
for (const [locale, tomorrow] of Object.entries(tomorrowLabels)) {
    for (let pty = 1; pty <= 7; pty++) {
        for (const kind of ['ongoing', 'start', 'end', 'pause', 'intermittent', 'resumption', 'period', 'allDay']) {
            const result = weatherText.pattern(kind, {pty, at, resume: at}, locale);
            assert.ok(result, locale + '/' + kind + '/' + pty);
            assert.doesNotMatch(result, /오늘|undefined|null|\$\{|[{}]/);
            if (['start', 'end', 'pause', 'resumption', 'period'].includes(kind)) assert.ok(result.includes(tomorrow), result);
        }
    }
    assert.equal(new Set(Array.from({length: 24}, (_, hour) =>
        weatherText.pattern('period', {pty: 1, at: {hour}}, locale))).size, 6);
}
assert.deepEqual(Array.from({length: 24}, (_, hour) => weatherText.periodForHour(hour)),
    [...Array(6).fill('dawn'), ...Array(4).fill('morningCommute'), ...Array(2).fill('morning'),
        ...Array(5).fill('afternoon'), ...Array(3).fill('eveningCommute'), ...Array(4).fill('night')]);
assert.equal(weatherText.pattern('intermittent', {pty: 4}, 'ko'), '소나기가 오락가락');
assert.equal(weatherText.pattern('period', {pty: 1, at: {hour: 7, tomorrow: true}}, 'en'),
    'Rain during the morning commute tomorrow');
assert.equal(weatherText.pattern('period', {pty: 1, at: {hour: 7, tomorrow: true}}, 'ja'), '明日朝の通勤時間帯は雨');
assert.equal(weatherText.pattern('resumption', {pty: 4, at: {hour: 23}, resume: at}, 'en'),
    'Dry from 23:00, showers again at 01:00 tomorrow');
assert.equal(weatherText.pattern('period', {pty: 4, at: {hour: 18}, first: {hour: 8, pty: 4}, again: true}, 'fr'),
    'Averses sur le trajet du matin. Averses de retour sur le trajet du retour');
assert.equal(weatherText.observation('박무', 'zh-CN'), null);
assert.equal(weatherText.observation('알 수 없음', 'ko'), null);
assert.equal(weatherText.observation('', 'ko'), null);
assert.equal(weatherText.observation('맑음', 'ko-???'), null);
assert.equal(weatherText.pattern('start', {pty: 1, at}, 'zh-TW'), null);
assert.equal(weatherText.pattern('start', {pty: 1, at: {hour: 24}}, 'ko'), null);
assert.equal(weatherText.pattern('unknown', {pty: 1, at}, 'ko'), null);
assert.equal(weatherText.pattern('end', {pty: 8, at, label: '비'}, 'ko'), null);

const observedWeather = require('../../lib/kmaObservedWeather');
const legacySpring = (hour, minute = 0) => new Date(Date.UTC(2026, 3, 15, hour, minute));
const cityAt = springHour(13);
const observedNow = cityAt + 9 * 60000;
const timedMinuteRows = (times, extra = () => ({})) => times.map(minute => ({
    stnId: 108, date: legacySpring(13, minute), rns: true, rs15m: 0, ...extra(minute)
}));
function observedInput(raw, minutes, options = {}) {
    const cityMinAws = {};
    observedWeather.rememberMinutes(cityMinAws, minutes);
    return observedWeather.capture({cityHourAws: {date: legacySpring(13), stnId: 108, weather: raw, ...options.city},
        cityMinAws, localMinAws: options.local, nearStnId: options.near}, options.district || []);
}
const stable = timedMinuteRows([0, 2, 4, 6]);
const cityWet = observedInput('약한비연속적', stable);
assert.equal(observedWeather.resolve(cityWet, observedNow).weather.text, '약한 비 계속');
assert.equal(observedWeather.minuteTime(legacySpring(13, 6)), cityAt + 6 * 60000);
assert.equal(observedWeather.minuteTime('2026.04.15.13:06'), cityAt + 6 * 60000);
assert.ok(Number.isNaN(observedWeather.minuteTime(legacySpring(13, 6.5).toISOString())));
assert.ok(Number.isNaN(observedWeather.minuteTime('2026.04.31.13:06')));
assert.ok(Number.isNaN(observedWeather.minuteTime(new Date('2026-04-15T13:06:01Z'))));

const brokenSeries = [
    ['absent', []],
    ['starts after 5 minutes', timedMinuteRows([6, 7])],
    ['gap of 6 minutes', timedMinuteRows([0, 6, 7])],
    ['tail older than 5 minutes', timedMinuteRows([0, 3])],
    ['future', timedMinuteRows([0, 4, 8, 10])],
    ['malformed', [...stable, {stnId: 108, date: 'invalid', rns: true}]],
    ['different station', timedMinuteRows([0, 2, 4, 6], () => ({stnId: 419}))],
    ['dry then wet again', timedMinuteRows([0, 2, 4, 6], minute => ({rns: minute !== 4}))],
    ['explicit intensity change', timedMinuteRows([0, 2, 4, 6], minute => ({weather: minute === 4 ? '강한 비' : undefined}))],
    ['actual snow', timedMinuteRows([0, 2, 4, 6], minute => ({weather: minute === 6 ? '눈' : undefined}))]
];
for (const [name, minutes] of brokenSeries) {
    assert.equal(observedWeather.resolve(observedInput('약한 비 연속적', minutes), observedNow).weather, null, name);
}
assert.ok(observedWeather.resolve(observedInput('약한 비 연속적', timedMinuteRows([0, 5])), cityAt + 10 * 60000).weather);
const latestDry = observedWeather.resolve(observedInput('강한 비 연속적',
    timedMinuteRows([0, 2, 4, 6], minute => ({rns: minute < 6, rs15m: 0.5}))), observedNow);
assert.equal(latestDry.pty, 0, 'a positive rolling amount does not resurrect rain after an actual dry minute');
const snowAfterRain = observedWeather.resolve(observedInput('약한 비 연속적',
    timedMinuteRows([0, 2, 4, 6], minute => ({weather: minute === 6 ? '눈' : undefined}))), observedNow);
assert.equal(snowAfterRain.pty, 3);
const oldDistrictSnow = observedWeather.resolve(observedInput('약한 비 연속적',
    timedMinuteRows([0, 6]), {district: [{at: cityAt, wet: true, family: 'snow'}]}), observedNow);
assert.equal(oldDistrictSnow.pty, undefined, 'a fresh wet flag does not extend the older district snow type');
assert.equal(oldDistrictSnow.untypedWet, true);
const localDry = {stnId: 419, date: legacySpring(13, 7), rns: false, rs15m: 0};
assert.equal(observedWeather.resolve(observedInput('약한 비 연속적', stable, {local: localDry}), observedNow).weather, null);
assert.ok(observedWeather.resolve(observedInput('약한 비 연속적', stable,
    {local: {...localDry, date: legacySpring(13, 5)}}), observedNow).weather);
assert.equal(observedWeather.resolve(observedInput('약한 비 연속적', [],
    {local: {...localDry, rns: true}}), observedNow).weather, null);
assert.ok(observedWeather.resolve(observedInput('약한 비 연속적', stable,
    {district: [{at: springHour(12), wet: false}]}), observedNow).weather);

const realDistrict = observedWeather.districtRows([{date: '20260415', time: '1300', pty: 0, sky: 4},
    {date: '20260415', time: '1300', pty: 1, sky: 2, overwrite: true}], null, observedNow);
assert.equal(realDistrict.length, 1, 'a synthesized current row carries no evidence');
assert.deepEqual(observedWeather.resolve(observedInput('맑음', [], {district: realDistrict}), observedNow).sky, 4);
for (const raw of ['박무', '연무', '안개 짙어짐', '황사', '천둥번개, 강수없음', '비 끝']) {
    const drySource = observedInput(raw, timedMinuteRows([0, 2, 4, 6], () => ({rns: false})));
    assert.ok(observedWeather.resolve(drySource, observedNow).weather, raw);
    assert.ok(observedWeather.resolve(drySource, cityAt + 75 * 60000 - 1).weather, raw + ' just fresh');
    assert.equal(observedWeather.resolve(drySource, cityAt + 75 * 60000).weather, null, raw + ' exact cutoff');
}
assert.equal(observedWeather.resolve(observedInput('안개 짙어짐', [], {city: {date: '2026.04.15.13:00'}}), observedNow).weather, null);
assert.equal(observedWeather.resolve(observedInput('약한언비', stable), observedNow).weather.text, null);
const warm = {...quietInput, observedAt: cityAt, delta: 0.7, observedWeather: cityWet};
const observedWarm = newRows(warm, {now: observedNow});
assert.equal(observedWarm.summary1st, '약한 비 계속, 어제보다 +1℃');
assert.equal(newRows({...warm, delta: 0.2}, {now: observedNow}).summary1st, '약한 비 계속, 어제와 비슷');
assert.equal(newRows({...warm, delta: 0.2}, {now: observedNow, temperatureUnit: 'F'}).summary1st, '약한 비 계속, 어제와 비슷');
const termSecond = newRows(warm, {now: observedNow, term: {id: 'solar-0', nameKo: '절기', date: '2026-04-15'}});
assert.deepEqual(textRows(termSecond), ['약한 비 계속, 어제보다 +1℃', '절기']);
const cut = [1, 1, 0, 0].map((pty, index) => ({at: springHour(13 + index), pty}));
const forecastFrom = '202604151230';
assert.deepEqual(textRows(newRows({...warm, shortest: cut, shortestPublication: forecastFrom}, {now: observedNow})),
    ['약한 비, 15시까지', '최고 9℃, 최저 3℃']);
const pauses = cut.map(row => row.at === springHour(16) ? {...row, pty: 5} : row);
assert.equal(newRows({...warm, shortest: pauses, shortestPublication: forecastFrom}, {now: observedNow}).summary1st, '비, 15시쯤 잠시 그침');
const daylight = [9, 10, 11, 12, 13, 14].map(hour => ({at: springHour(hour), pty: 1}));
const dayInput = {...quietInput, observedAt: springHour(9), pty: 1, shortest: daylight, shortestPublication: '202604150830',
    dailyShort: shortRain};
assert.equal(newRows(dayInput, {now: springHour(9)}).summary1st, '종일 비, 어제보다 -1℃');
assert.equal(newRows(dayInput, {now: springHour(9) + 1000}).summary1st, '비, 어제보다 -1℃');

const featured = new Set([0, 90, 150, 180, 270, 315]);
const spareIds = new Set([15, 45, 105, 120, 135, 225, 300, 330, 345]);
for (let degree = 0; degree < 360; degree += 15) {
    const term = {id: 'solar-' + degree, nameKo: '절기', date: '2026-04-15'};
    const out = newRows({...quietInput, pty: 1}, {term});
    const termAllowed = featured.has(degree) || spareIds.has(degree);
    assert.deepEqual(textRows(out), ['비, 어제보다 -1℃', termAllowed ? '절기' : '최고 9℃, 최저 3℃'], term.id);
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
                kmaRankedDistrictWeather: [{at: Date.parse('2026-' + month + '-15T' + time.slice(0, 2) + ':00:00+09:00'), sky: 4}],
                currentList: [current], midData: {dailyData: [{date, taMax: 9, taMin: 3, ultrv: 8, ...riseSet}]}};
            const out = newRows(rankedSummary.capture(req, labelsKo), {now});
            assert.deepEqual(textRows(out), [time === '13:00' ? '예상 최고 자외선 매우 높음, 흐림' : quiet.summary1st, quiet.summary2nd],
                [region, city, month, time].join('/'));
            cases++;
        }
    }
}
assert.equal(cases, 300);

// Synthetic seasonal suitability checks, independent of the measured KMA
// city vocabulary and the two-adapter Seoul observation replay.
function seasonalCase(month, hour, now) {
    if (month >= 3 && month <= 5) {
        const air = {pm10Grade: 3, pm10Value: 110};
        if (hour % 2) return {input: {weather: '황사', weatherType: 12}, air, expected: /황사/,
            warning: {weather: 11, weatherStr: '황사'}};
        return {input: {}, air, expected: /미세먼지/, warning: {weather: 11, weatherStr: '황사'}};
    }
    if (month >= 6 && month <= 8) {
        const warning = {weather: 12, weatherStr: '폭염'};
        if (hour % 3 === 0) return {input: {t1h: 35, feels: 38, reh: 70}, expected: /체감온도 38℃/, warning};
        if (hour % 3 === 1) return {input: {uv: 9},
            expected: hour >= 9 && hour < 16 ? /예상 최고 자외선 매우 높음/ : /맑음/, warning};
        return {input: {t1h: 29, dspls: 85, dsplsGrade: 3, reh: 80}, expected: /불쾌지수/, warning};
    }
    if (month >= 9 && month <= 11) {
        const input = {range: {min: 5, max: 20}};
        if (hour % 2) input.stationWeather = {type: 4, text: '박무', at: now};
        return {input, expected: hour % 2 ? /박무/ : /일교차 15℃/, warning: {weather: 1, weatherStr: '강풍'}};
    }
    const warning = {weather: 4, weatherStr: '대설'};
    if (hour % 3 === 0) return {input: {weather: '강한 눈', weatherType: 37, pty: 3}, expected: /강한 눈/, warning};
    if (hour % 3 === 1) return {input: {t1h: -11, feels: -16, reh: 60, wsd: 9}, expected: /체감온도 -16℃/, warning};
    return {input: {wsd: 10}, air: {pm25Grade: 4, pm25Value: 100}, expected: /초미세먼지/, warning};
}

let seasonalCases = 0;
for (const [region, city, lat, lon] of [...cities, ['경기도', '수원시장안구', 37.298, 127.011]]) {
    for (let month = 1; month <= 12; month++) {
        const mm = String(month).padStart(2, '0');
        const date = '2026' + mm + '15';
        const riseSet = sun.compute(lat, lon, date);
        for (let hour = 0; hour < 24; hour++) {
            const time = String(hour).padStart(2, '0') + '00';
            const now = Date.parse('2026-' + mm + '-15T' + time.slice(0, 2) + ':00:00+09:00');
            const current = {date, time, t1h: 20, sky: 1, pty: 0, wsd: 2};
            const req = {version: 'v000903', gCoord: {lat, lon}, params: {region, city}, current,
                currentList: [current], kmaRankedDistrictWeather: [{at: now, sky: 1}],
                midData: {dailyData: [{date, taMax: 24, taMin: 18, ...riseSet}]}};
            const sample = seasonalCase(month, hour, now);
            for (const alert of [false, true]) {
                const warnings = alert ? [{...sample.warning, level: 2, levelStr: '경보'}] : [];
                const out = newRows({...rankedSummary.capture(req, labelsKo), ...sample.input,
                    warnings, warningCoverage: true}, {now, air: sample.air});
                const context = [region, city, mm, time, String(alert)].join('/');
                const {summary1stMeta: first, summary2ndMeta: second} = out;
                assert.ok(first && second, context);
                assert.equal(first.kind === 'warning', alert, context);
                if (alert) assert.ok(out.summary1st.includes(sample.warning.weatherStr + '경보'), context);
                else assert.match(out.summary1st, sample.expected, context);
                assert.notEqual(first.id, second.id, context);
                assert.notEqual(out.summary1st, out.summary2nd, context);
                assert.equal(first.validFrom, now / 1000, context);
                assert.equal(first.expiresAt, second.expiresAt, context);
                assert.ok(first.expiresAt > first.validFrom && first.expiresAt - first.validFrom <= 600, context);
                assert.doesNotMatch(JSON.stringify(out), /오늘|undefined|kmaRanked|observedWeather|districtRows/);
                for (const text of textRows(out)) {
                    assert.ok(text.split(', ').length <= 2, context);
                    assert.ok(text.includes('경보') || Array.from(text).length <= 20, context);
                }
                seasonalCases++;
            }
        }
    }
}
assert.equal(seasonalCases, 9216);
console.log('Ranked rows passed 9,216 synthetic city/month/hour/alert cases');

const nearSunset = Date.parse('2026-04-15T06:59:30Z');
const uvInput = {...quietInput, observedAt: nearSunset, uv: 11, sunrise: '2026.04.15 08:00', sunset: '2026.04.15 16:00'};
const uv = newRows(uvInput, {now: nearSunset});
assert.equal(uv.summary1st, '예상 최고 자외선 위험, 흐림');
assert.equal(uv.summary2ndMeta.expiresAt - uv.summary1stMeta.validFrom, 30);
for (const change of [{sunset: undefined}, {sunset: '2026.04.14 16:00'}, {sunset: '2026.04.15 15:59'}, {pty: 1}]) {
    assert.notEqual(newRows({...uvInput, ...change}, {now: nearSunset}).summary1stMeta.kind, 'uv');
}
console.log('Ranked rows passed 300 nationwide city/season/time cases, all 24 term groups and targeted edge cases');

const test = require('node:test');

test('B4: only the raw snow observation supplies strength and duration', () => {
    for (const [raw, expected] of [
        ['눈', '눈'], ['눈 연속적', '눈 계속'], ['눈계속', '눈 계속'], ['눈 단속적', '가끔 눈'], ['눈단속', '가끔 눈'],
        ['약한 눈', '약한 눈'], ['약한눈 연속적', '약한 눈 계속'], ['약한 눈단속', '가끔 약한 눈'],
        ['보통 눈', '보통 눈'], ['보통 눈 계속', '보통 눈 계속'], ['보통 눈단속적', '가끔 보통 눈'],
        ['강한눈', '강한 눈'], ['강한 눈 연속적', '강한 눈 계속'], ['강한 눈 단속적', '가끔 강한 눈'],
        ['강한 눈보라', '강한 눈보라'], ['소낙눈/강', '강한 소낙눈']
    ]) {
        const output = newRows({...warm, delta: undefined, observedWeather: observedInput(raw, stable)}, {now: observedNow});
        assert.equal(output.summary1st, expected, raw);
    }
    assert.equal(newRows({...quietInput, delta: undefined, pty: 3, rn1: 30, rns: true}).summary1st, '눈');
    const old = observedInput('강한 눈 계속', timedMinuteRows([74, 75], () => ({weather: '눈'})));
    const afterExpiry = newRows({...warm, delta: undefined, observedWeather: old}, {now: cityAt + 76 * 60000});
    assert.equal(afterExpiry.summary1st, '눈');
    const changed = timedMinuteRows([0, 2, 4, 6], minute => ({
        weather: minute === 6 ? '눈 단속적' : undefined
    }));
    const afterChange = newRows({...warm, delta: undefined, observedWeather: observedInput('강한 눈 계속', changed)},
        {now: observedNow});
    assert.equal(afterChange.summary1st, '눈');
});

test('B4: specific snow wins over an all-day forecast but preserves compatible timing and priority', () => {
    const hour = springHour(8);
    const dailyShort = ['1500', '1800', '2100'].map(time => shortRow(time, 3));
    const shortest = [9, 10, 11, 12, 13, 14].map(when => ({at: springHour(when), pty: 3}));
    const station = {};
    observedWeather.rememberMinutes(station, [0, 2, 4, 6].map(minute => ({
        date: legacySpring(8, minute), stnId: 108, rns: true, rs15m: 0.1
    })));
    const observedWeatherInput = observedWeather.capture({cityHourAws: {
        date: legacySpring(8), stnId: 108, weather: '약한 눈 계속'
    }, cityMinAws: station});
    const day = newRows({...quietInput, delta: undefined, observedAt: hour, observedWeather: observedWeatherInput,
        shortestPublication: '202604150800', shortest, dailyShort}, {now: hour + 9 * 60000});
    assert.equal(day.summary1st, '약한 눈 계속');
    const event = (raw, codes, extra = {}) => newRows({...warm, observedWeather: observedInput(raw, stable),
        shortest: codes.map((pty, index) => ({at: springHour(13 + index), pty})),
        shortestPublication: forecastFrom, ...extra}, {now: observedNow});
    assert.deepEqual(textRows(event('약한 눈 계속', [3, 3, 0, 0])), ['약한 눈, 15시까지', '최고 9℃, 최저 3℃']);
    assert.deepEqual(textRows(event('보통 눈 단속적', [3, 3, 0, 7])), ['보통 눈, 15시쯤 잠시 그침', '최고 9℃, 최저 3℃']);
    const heavy = event('강한 눈 계속', [3, 3, 0, 7]);
    assert.deepEqual(textRows(heavy), ['강한 눈, 15시쯤 잠시 그침', '최고 9℃, 최저 3℃']);
    assert.equal(heavy.summary1stMeta.id, event('강한 눈 계속', [3, 3, 3]).summary1stMeta.id);
    assert.equal(heavy.summary1stMeta.kind, 'weather');
    const warned = event('강한 눈 계속', [3, 3, 0, 7], {warnings: [snowWarning]});
    assert.equal(warned.summary1stMeta.kind, 'warning');
    assert.doesNotMatch(warned.summary1st, /강한 눈|그침/);
    assert.equal(event('강한 눈 계속', [3, 3, 0, 0, 3]).summary1st, '강한 눈 15시 그침, 17시 재개');
    assert.equal(event('강한 눈 계속', [3, 3, 3, 3, 1]).summary1st, '강한 눈, 퇴근길 비');
    const rainWarned = event('강한 눈 계속', [3, 3, 3, 3, 1], {warnings: [rainWarning]});
    assert.equal(rainWarned.summary1stMeta.kind, 'warning');
    assert.equal(rainWarned.summary2nd, '강한 눈');
});

test('B4: snow timing expires at the transition without erasing the independently fresh hazard', () => {
    const station = {};
    observedWeather.rememberMinutes(station, [...Array.from({length: 12}, (_, index) => index * 5), 59]
        .map(minute => ({date: legacySpring(14, minute), stnId: 108, rns: true, rs15m: 0.1})));
    const snow = observedWeather.capture({cityHourAws: {date: legacySpring(14), stnId: 108, weather: '강한 눈 계속'},
        cityMinAws: station});
    const input = {...warm, delta: undefined, observedWeather: snow, shortestPublication: '202604151330',
        shortest: [3, 0, 0].map((pty, index) => ({at: springHour(14 + index), pty}))};
    const transition = springHour(15);
    const timed = newRows(input, {now: transition - 30000});
    assert.equal(timed.summary1st, '강한 눈, 15시까지');
    assert.equal(timed.summary1stMeta.expiresAt, transition / 1000);
    const staleForecast = newRows({...input, shortestPublication: new Date(springHour(12) - 500)},
        {now: transition - 900});
    assert.equal(staleForecast.summary1st, '강한 눈 계속');
    assert.ok(staleForecast.summary1stMeta.expiresAt > transition / 1000);
});

test('B4: Korean fog trend and ending words require explicit descriptions', () => {
    const dry = timedMinuteRows([0, 2, 4, 6], () => ({rns: false}));
    for (const [raw, expected] of [
        ['안개', '안개'], ['안개 짙어짐', '안개 짙어짐'], ['안개강해짐', '안개 짙어짐'],
        ['안개엷어짐', '안개 엷어짐'], ['안개 옅어짐', '안개 엷어짐'],
        ['안개 변화없음', '안개 변화없음'], ['안개변화무', '안개 변화없음'],
        ['안개끝', '안개 끝'], ['짙은 안개', '짙은 안개']
    ]) {
        const output = newRows({...warm, delta: undefined, observedWeather: observedInput(raw, dry)}, {now: observedNow});
        assert.equal(output.summary1st, expected, raw);
    }
    assert.equal(newRows({...quietInput, delta: undefined, weatherType: 8, weather: '안개강해짐'}).summary1st, '짙은 안개');
    assert.deepEqual(textRows(newRows({...quietInput, weatherType: 8, weather: ''})), textRows(quiet));
    const disagrees = timedMinuteRows([0, 2, 4, 6], minute => ({
        rns: false, weather: minute === 6 ? '안개 엷어짐' : undefined
    }));
    const invalidated = newRows({...warm, delta: undefined,
        observedWeather: observedInput('안개 짙어짐', disagrees)}, {now: observedNow});
    assert.doesNotMatch(invalidated.summary1st, /짙어짐/);
});

test('B3: a single dust warning uses a distinct comparison without repeating the header or replacing the range', () => {
    const expiresAt = quietNow / 1000 + 73;
    const dust = {weather: 11, level: 2, weatherStr: '황사', levelStr: '경보', expiresAt};
    const input = {...quietInput, delta: 0.7, warnings: [dust], weatherType: 12, weather: '황사'};
    for (const [temperatureUnit, label, range] of [
        ['C', '황사경보, 어제보다 +1℃', '최고 9℃, 최저 3℃'],
        ['F', '황사경보, 어제보다 +1℉', '최고 48℉, 최저 37℉']
    ]) {
        const out = newRows(input, {temperatureUnit});
        assert.deepEqual(textRows(out), [label, range]);
        assert.deepEqual(out.summary1stMeta, {
            kind: 'warning', id: 'kr:20260415:warning:11-2', validFrom: quietNow / 1000, expiresAt
        });
        assert.equal(out.summary2ndMeta.expiresAt, expiresAt);
    }
    assert.equal(newRows({...input, warningCoverage: false}).summary1stMeta.kind, 'weather');
    assert.equal(newRows({...input, warnings: [dust, rainWarning]}).summary1st, '황사경보 외 1건');
});

test('B3: heat and cold warnings prefer valid feels-like and avoid unsuitable sky', () => {
    for (const [warning, t1h, feels, expected] of [
        [{weather: 12, level: 2, weatherStr: '폭염', levelStr: '경보'}, 34, 39, '폭염경보, 체감온도 39℃'],
        [{weather: 9, level: 2, weatherStr: '한파', levelStr: '경보'}, -7, -16, '한파경보, 체감온도 -16℃']
    ]) {
        const input = {...quietInput, warnings: [warning], t1h, feels, delta: 0.7, reh: 70};
        const out = newRows(input);
        assert.deepEqual(textRows(out), [expected, '최고 9℃, 최저 3℃']);
        assert.equal(out.summary1stMeta.kind, 'warning');
        assert.equal(newRows({...input, reh: -1}).summary1st, warning.weatherStr + '경보, 어제보다 +1℃');
        assert.equal(newRows({...input, delta: undefined, reh: -1}).summary1st, warning.weatherStr + '경보');
    }
});

test('B3: both selected primaries can take distinct compatible facts', () => {
    const input = {...quietInput, feels: 4, delta: 0.7};
    const air = {pm25Value: 200, pm25Grade: 4};
    const out = newRows(input, {air});
    assert.deepEqual(textRows(out), ['초미세먼지 매우나쁨, 어제보다 +1℃', '체감온도 4℃, 흐림']);
    assert.deepEqual([out.summary1stMeta.kind, out.summary2ndMeta.kind], ['air', 'thermal']);
    assert.deepEqual([out.summary1stMeta.id, out.summary2ndMeta.id],
        ['kr:20260415:air:pm25', 'kr:20260415:temperature-risk:feels']);
    const twoFactsAlready = newRows({...input, weather: '약한 천둥번개, 비', weatherType: 50}, {air});
    assert.equal(twoFactsAlready.summary2nd, '약한 천둥번개, 비');
    const selectedDelta = newRows({...quietInput, delta: 4}, {air});
    assert.deepEqual(textRows(selectedDelta), ['초미세먼지 매우나쁨, 흐림', '어제보다 +4℃']);
});

test('B3: a signed temperature change pairs with feels-like or swing', () => {
    const storm = {...quietInput, weatherType: 50, weather: '약한 천둥번개, 비', feels: 4, delta: 0.7};
    assert.deepEqual(textRows(newRows(storm)), ['약한 천둥번개, 비', '체감온도 4℃, 어제보다 +1℃']);
    assert.deepEqual(textRows(newRows(storm, {temperatureUnit: 'F'})), ['약한 천둥번개, 비', '체감온도 39℉, 어제보다 +1℉']);
    const uvAndSwing = {...quietInput, uv: 9, sunrise: '2026.04.15 06:05', sunset: '2026.04.15 19:05',
        range: {min: 3, max: 20}, delta: 0.7};
    assert.deepEqual(textRows(newRows(uvAndSwing)), ['예상 최고 자외선 매우 높음, 흐림', '일교차 17℃, 어제보다 +1℃']);
});

test('B3: a filler counts against 20 characters and cannot shorten the selected rows', () => {
    const dust = {weather: 11, level: 2, weatherStr: '황사', levelStr: '경보'};
    const long = {...quietInput, delta: 0.7, warnings: [{...dust, weatherStr: '황'.repeat(17)}]};
    assert.equal(newRows(long).summary1st, '황'.repeat(17) + '경보');
    const near = cityAt + 75 * 60000 - 10000;
    const current = {...quietInput, delta: undefined, observedWeather: observedInput('', [], {city: {cloud: 0}})};
    const result = newRows(current, {now: near, air: {pm25Value: 200, pm25Grade: 4}});
    assert.equal(result.summary1st, '초미세먼지 매우나쁨');
    assert.equal(result.summary1stMeta.expiresAt - result.summary1stMeta.validFrom, 600);
    const assumedSky = newRows({...quietInput, districtSky: null, delta: undefined},
        {air: {pm25Value: 200, pm25Grade: 4}});
    assert.equal(assumedSky.summary1st, '초미세먼지 매우나쁨', 'a forecast-filled or blank observed sky adds no fact');
});

test('A1-R1 keeps observed severe precipitation when only rolling accumulation changes', () => {
    const amounts = timedMinuteRows([0, 2, 4, 6], minute => ({rs15m: minute === 4 ? 4.2 : 3}));
    for (const [raw, label] of [['강한 비 연속적', '강한 비 관측'], ['강한 소낙눈', '강한 소낙눈 관측']]) {
        const observedWeather = observedInput(raw, amounts);
        const out = newRows({...warm, observedWeather}, {
            now: observedNow, air: {pm25Grade: 3, pm25Value: 60}
        });
        assert.equal(out.summary1st, label + ', 어제보다 +1℃');
        assert.equal(out.summary2ndMeta.kind, 'air');
    }
    assert.equal(newRows({...warm, observedWeather: observedInput('약한 비 연속적', amounts)},
        {now: observedNow}).summary1st, '비, 어제보다 +1℃');
});

test('A1-R1 permits short dry intervals for explicit intermittent observations', () => {
    const brief = timedMinuteRows([0, 2, 4, 6], minute => ({rns: minute !== 4}));
    const result = (raw, minutes, now = observedNow) => newRows({...warm,
        observedWeather: observedInput(raw, minutes)}, {now}).summary1st;
    assert.equal(result('약한 비 단속적', brief), '가끔 약한 비, 어제보다 +1℃');
    assert.equal(result('강한 비 연속적', brief), '강수, 어제보다 +1℃');
    for (const [resumeAt, expected] of [[14, '가끔 약한 비, 어제보다 +1℃'], [15, '강수, 어제보다 +1℃']]) {
        const minutes = timedMinuteRows([0, 1, 5, 9, 13, resumeAt],
            minute => ({rns: minute === 0 || minute === resumeAt}));
        assert.equal(result('약한 비 단속적', minutes, cityAt + (resumeAt + 2) * 60000), expected);
    }
    const finished = timedMinuteRows([0, 2, 4, 6], minute => ({rns: minute < 4}));
    assert.doesNotMatch(result('약한 비 단속적', finished), /비|강수/);
});

test('A1-R1 rejects earlier intermittent intensity when both a dry gap and a rolling swing occur', () => {
    const unstable = timedMinuteRows([0, 2, 4, 6], minute => ({
        rns: minute !== 4, rs15m: minute === 6 ? 1.2 : 0.1
    }));
    for (const raw of ['약한 비 단속적', '강한 비 단속적']) {
        const out = newRows({...warm, observedWeather: observedInput(raw, unstable)}, {now: observedNow});
        assert.equal(out.summary1st, '강수, 어제보다 +1℃', raw);
    }
});

test('G1-1 expires the inherited precipitation family without erasing a warning', () => {
    const observedWeather = observedInput('', timedMinuteRows([0, 1, 2, 3, 4, 5]),
        {district: [{at: cityAt, wet: true, family: 'rain'}]});
    const warnings = [{weather: 1, level: 2, weatherStr: '강풍', levelStr: '경보'}];
    const rainThenGeneric = [300999, 301000, 360000].map(offset =>
        newRows({...warm, observedWeather, warnings}, {now: cityAt + offset}));
    assert.equal(rainThenGeneric[0].summary2nd, '비');
    for (const out of rainThenGeneric.slice(1)) {
        assert.equal(out.summary1stMeta.kind, 'warning');
        assert.equal(out.summary2nd, '강수');
    }
});

test('G1-2 keeps a wet hazard, a distinct forecast change or the daily range', () => {
    for (const raw of ['우박', '약한 천둥번개, 비', '뇌우,우박', '뇌우,눈/비', '얼음싸라기']) {
        const out = newRows({...warm, observedWeather: observedInput(raw, stable)}, {now: observedNow});
        assert.equal(out.summary2ndMeta.kind, 'range', raw);
        assert.notEqual(out.summary1st, out.summary2nd, raw);
        assert.notEqual(out.summary1stMeta.id, out.summary2ndMeta.id, raw);
    }
    const timed = newRows({...warm, observedWeather: observedInput('약한 천둥번개, 비', stable),
        shortest: cut, shortestPublication: forecastFrom}, {now: observedNow});
    assert.deepEqual(textRows(timed), ['약한 천둥번개, 비', '비, 15시까지']);
});

test('G1-3 blank station text uses observed cloud or district sky', () => {
    const dry = timedMinuteRows([0, 2, 4, 6], () => ({rns: false}));
    const shown = (options, now = observedNow) => newRows({...warm, delta: 0, sky: 3,
        observedWeather: observedInput('', dry, options)}, {now}).summary1st;
    assert.equal(shown({city: {cloud: 0}}), '맑음, 어제와 비슷');
    assert.equal(shown({city: {cloud: 10}}), '흐림, 어제와 비슷');
    assert.equal(shown({city: {cloud: 11}, district: [{at: springHour(12), sky: 4}]}), '흐림, 어제와 비슷');
    assert.equal(shown({city: {cloud: 0}}, cityAt + 75 * 60000), '어제와 비슷');
});

test('G1-4 all-day wording expires at the end of the 09:00:00 wire second', () => {
    for (const now of [springHour(9) - 10000, springHour(9)]) {
        const out = newRows({...dayInput, observedAt: springHour(8)}, {now});
        assert.equal(out.summary1st, '종일 비, 어제보다 -1℃');
        assert.equal(out.summary1stMeta.expiresAt, springHour(9) / 1000 + 1);
    }
});

test('G1-5 a conflicting earlier short slot blocks a later dry-to-wet period', () => {
    const out = precipRows(8, 0, [0, 0], {dailyShort: [
        shortRow('1500', 1), shortRow('1500', 0), shortRow('1800', 1)
    ]});
    assert.equal(out.summary1st, quiet.summary1st);
});

test('A1-N1 exact tomorrow clocks use native Spanish and Portuguese forms', () => {
    const later = {hour: 9, tomorrow: true};
    const phrase = (locale, kind, when, resume = later) =>
        weatherText.pattern(kind, {pty: 1, at: when, resume}, locale);
    assert.equal(phrase('es', 'start', later), 'Lluvia desde mañana a las 09:00');
    assert.equal(phrase('es', 'end', at), 'Lluvia hasta mañana a la 1:00');
    assert.equal(phrase('es', 'pause', at), 'Lluvia, breve pausa mañana hacia la 1:00');
    assert.equal(phrase('es', 'resumption', at), 'Cese mañana a la 1:00, lluvia de nuevo mañana a las 09:00');
    assert.equal(phrase('pt', 'start', later), 'Chuva a partir das 09:00 de amanhã');
    assert.equal(phrase('pt', 'end', at), 'Chuva até à 1:00 de amanhã');
    assert.equal(phrase('pt', 'pause', later), 'Chuva, breve pausa por volta das 09:00 de amanhã');
    assert.equal(phrase('pt', 'resumption', at), 'Pausa a partir da 1:00 de amanhã, chuva de novo a partir das 09:00 de amanhã');
});

test('G1-6 two periods use sentence punctuation and preserve German nouns', () => {
    const values = {pty: 1, at: {hour: 18}, first: {hour: 10, pty: 1}, again: true};
    assert.equal(weatherText.pattern('period', values, 'en'), 'Rain in the morning. Rain again during the evening commute');
    assert.equal(weatherText.pattern('period', values, 'de'), 'Regen am Vormittag. Erneut Regen im Feierabendverkehr');
    assert.equal(weatherText.pattern('period', values, 'ko'), '오전 비, 퇴근길 다시 비');
    assert.equal(weatherText.pattern('period', values, 'ja'), '午前は雨、夕方の帰宅時間帯は再び雨');
});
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
    assert.deepEqual(textRows(mixed), ['강풍중대경보 외 2건', '최고 9℃, 최저 3℃']);
    assert.equal(mixed.summary1stMeta.id, 'kr:20260415:warning:1-4');
    assert.equal(mixed.summary1stMeta.expiresAt, until);
    assert.equal(mixed.summary2ndMeta.expiresAt, until);
    assert.equal(rankedSummary.remainingSeconds(mixed, quietNow + 46500), 0);
    assert.deepEqual(textRows(newRows({...quietInput, warnings: major})), ['강풍중대경보, 어제보다 -1℃', '최고 9℃, 최저 3℃']);
});

test('ANT-2: a typhoon suppresses redundant land wind and retains distinct facts', () => {
    const typhoon = {weather: 10, level: 2, weatherStr: '태풍', levelStr: '경보'};
    const wave = {weather: 2, level: 2, weatherStr: '풍랑', levelStr: '경보'};
    const surge = {weather: 7, level: 2, weatherStr: '폭풍해일', levelStr: '경보'};
    const windy = {...quietInput, place: '부산', wsd: 16};
    assert.deepEqual(textRows(newRows({...windy, warnings: [typhoon]})), ['태풍경보, 어제보다 -1℃', '최고 9℃, 최저 3℃']);
    const dangerousWind = {...windy, weatherType: descriptions.makeWeatherType('dangerously windy'), weather: '바람매우강함'};
    assert.equal(dangerousWind.weatherType, 63);
    assert.deepEqual(textRows(newRows({...dangerousWind, warnings: [typhoon]})), ['태풍경보, 어제보다 -1℃', '최고 9℃, 최저 3℃']);
    assert.deepEqual(textRows(newRows({...dangerousWind, warnings: [wave, surge]})), ['폭풍해일경보 외 1건', '바람매우강함, 어제보다 -1℃']);

    for (const [pty, label] of [[1, '비'], [3, '눈']]) {
        const now = rainAt - 30000;
        const out = newRows({...rainInput, observedAt: now, warnings: [typhoon, wave, surge],
            place: '부산', wsd: 16, shortest: [shortest[0], {...shortest[1], pty}]}, {now});
        assert.deepEqual(textRows(out), ['태풍경보 외 2건', '15시부터 ' + label + ', 어제보다 -1℃']);
        assert.equal(out.summary1stMeta.expiresAt, rainAt / 1000);
        assert.equal(out.summary2ndMeta.expiresAt, rainAt / 1000);
    }
    assert.deepEqual(textRows(newRows({...windy, warnings: [typhoon], weatherType: 50, weather: '뇌우'})),
        ['태풍경보, 어제보다 -1℃', '뇌우']);
    assert.deepEqual(textRows(newRows({...windy, warnings: [{...typhoon, expiresAt: quietNow / 1000}]})),
        ['바람매우강함, 어제보다 -1℃', '최고 9℃, 최저 3℃']);
});

test('ANT-3: ranked warning labels omit city and district names', () => {
    for (const city of ['수원시장안구', '성남시 분당구', '시흥시', '군포시', '연천군']) {
        const current = {date: '20260415', time: '1300', t1h: 8, pty: 0, sky: 4, specialInfo: [warnings[1]]};
        const req = {version: 'v000903', params: {region: '경기도', city}, gCoord: {lat: 37.3, lon: 127.0},
            current, currentList: [current], solarTermWarningsCovered: true};
        const out = newRows(rankedSummary.capture(req, labelsKo));
        assert.equal(out.summary1st, '호우경보', city);
    }
});

test('ANT-4: thermal source IDs remain stable across units and distinct across facts', () => {
    for (const [data, key, text] of [
        [{feels: -11}, 'feels', '체감온도 -11℃, 어제보다 -1℃'],
        [{t1h: 34}, 't1h', '기온 34℃, 어제보다 -1℃'],
        [{t1h: 29, reh: 75, dspls: 81, dsplsGrade: 3}, 'dspls', '불쾌지수 매우 높음, 어제보다 -1℃'],
        [{feels: 4}, 'feels', '체감온도 4℃, 어제보다 -1℃']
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
        ['기온 34℃, 어제보다 -1℃', '최고 9℃, 최저 3℃']);
    assert.deepEqual(textRows(newRows({...quietInput, reh: undefined, feels: 4})),
        ['체감온도 4℃, 어제보다 -1℃', '최고 9℃, 최저 3℃']);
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

test('B3: complementary rows work without Array.prototype.flatMap', () => {
    const selector = rankedInVm('delete Array.prototype.flatMap;');
    const input = {...quietInput, warnings: [{weather: 11, level: 2, weatherStr: '황사', levelStr: '경보'}]};
    assert.deepEqual(textRows(selector.select(input, null, {temperatureUnit: 'C'}, null, quietNow, labelsKo)),
        ['황사경보, 어제보다 -1℃', '최고 9℃, 최저 3℃']);
});

test('GEM-1: preliminary notices are neither active nor counted', () => {
    const preliminary = {weather: 1, level: 3, weatherStr: '강풍', levelStr: '예비특보'};
    const active = warnings[1];
    const out = newRows({...quietInput, wsd: 9, warnings: [preliminary, {...preliminary, level: 5}, active]});
    assert.deepEqual(textRows(out), ['호우경보, 어제보다 -1℃', '바람강함']);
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
        assert.deepEqual(textRows(out), [firstRow + ', 어제보다 -1℃', '최고 9℃, 최저 3℃']);
        assert.equal(rankedSummary.remainingSeconds(out, now), 23);
        assert.equal(rankedSummary.remainingSeconds(out, quietNow), 0);
        assert.notEqual(newRows(input, {now: quietNow}).summary1st, firstRow);
    });
}
test('GEM-5: an unselected forecast issue does not shorten the pair', () => {
    const now = quietNow - 23000;
    const out = newRows({...rainInput, observedAt: quietNow - 3600000, shortestPublication: '202604151000',
        warnings: [warnings[0]], weatherType: 50, weather: '뇌우'}, {now});
    assert.deepEqual(textRows(out), ['한파주의보, 어제보다 -1℃', '뇌우']);
    assert.equal(rankedSummary.remainingSeconds(out, now), 600);
});

test('GEM-6: a combined province retains ranked warnings without a location prefix', () => {
    for (const city of ['북구', '목포시', '신안군', '']) {
        const current = {date: '20260415', time: '1300', t1h: 8, pty: 0, sky: 4, specialInfo: [warnings[1]]};
        const req = {version: 'v000903', params: {region: '전남광주통합특별시', city}, gCoord: {lat: 35.15, lon: 126.85},
            current, currentList: [current], solarTermWarningsCovered: true};
        assert.equal(newRows(rankedSummary.capture(req, labelsKo)).summary1st, '호우경보', city);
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
    assert.deepEqual(textRows(out), ['바람강함, 어제보다 -1℃', '예상 최고 자외선 매우 높음, 흐림']);
});

test('#3481 a break invalidates the entire continuous hourly report', () => {
    // 20:00–20:25 KST on Dec 16. Replay the dry positions with synthetic amounts and times.
    const times = Array.from({length: 26}, (_, i) => i);
    const now = cityAt + 28 * 60000;
    for (const [place, dry] of [['Seoul', [1, 16, 19, 21, 24]], ['Busan', [0]], ['Daejeon', [9]],
        ['Cheongju', [0, 3, 4, 5, 6, 7, 10, 12, 13, 14, 15, 16, 17, 18]], ['Incheon/Ulsan', []]]) {
        const minutes = timedMinuteRows(times, m => ({rns: !dry.includes(m)}));
        for (const [raw, family] of [['약한비연속적', '비'], ['강한 눈 계속', '눈']]) {
            const out = newRows({...warm, observedWeather: observedInput(raw, minutes)}, {now});
            const label = dry.length ? '강수' : family === '비' ? '약한 비 계속' : '강한 눈 계속';
            assert.equal(out.summary1st, label + ', 어제보다 +1℃', place + raw);
            assert.equal(out.summary1stMeta.expiresAt, cityAt / 1000 + 30 * 60 + 1);
            assert.equal(out.summary2nd, '최고 9℃, 최저 3℃');
        }
    }
});

test('#3481 a remote wet flag alone cannot override a dry district or supply local timing', () => {
    const now = cityAt + 4 * 60000;
    const district = [{at: springHour(12), sky: 4, wet: false, pty: 0}];
    const minutes = timedMinuteRows([0, 1, 2, 3]);
    const input = {...warm, pty: 0, delta: 0.4, shortestPublication: forecastFrom,
        shortest: [0, 0, 5, 1].map((pty, i) => ({at: springHour(13 + i), pty}))};
    function run(options, extra = {}, when = now) {
        return newRows({...input, observedWeather: observedInput('', minutes, {district, ...options}), ...extra}, {now: when});
    }
    const remote = {near: '526'};
    const out = run(remote);
    assert.deepEqual(textRows(out), ['흐림, 15시부터 빗방울', '최고 9℃, 최저 3℃']);
    assert.match(out.summary1stMeta.id, /rain:start/);
    assert.equal(out.summary1stMeta.expiresAt, now / 1000 + 600);
    assert.equal(run(remote, {delta: 2}).summary1st, '흐림, 15시부터 빗방울');
    assert.equal(run({...remote, district: [{...district[0], sky: undefined}]}).summary1st, '15시부터 빗방울, 어제와 비슷');
    assert.doesNotMatch(run(remote, {}, cityAt + 15 * 60000).summary1st || '', /강수|부터|흐림/);
    for (const near of [108, '108', undefined]) assert.equal(run({near}).summary1st, '강수 감지, 15시 빗방울 예보');
    assert.equal(run({...remote, local: {stnId: 526, date: legacySpring(13, 3), rns: true}}).summary1st, '강수 감지, 15시 빗방울 예보');
    assert.equal(run({...remote, district: [{at: cityAt, wet: true, family: 'snow', pty: 3}]},
        {pty: 3, shortest: []}).summary1st, '눈, 어제와 비슷');
    assert.equal(run(remote, {warnings: [rainWarning]}).summary1stMeta.kind, 'warning');
});

test('#3481 neutral hourly observations cannot establish precipitation or onset', () => {
    const district = [{at: springHour(12), sky: 4, wet: false, pty: 0}];
    const dry = timedMinuteRows([0, 2, 4, 6], () => ({rns: false}));
    const shortest = [0, 1].map((pty, i) => ({at: springHour(13 + i), pty}));
    const run = evidence => newRows({...warm, pty: 0, delta: undefined, observedWeather: evidence,
        shortest, shortestPublication: forecastFrom}, {now: observedNow});
    for (const raw of ['박무', '안개']) {
        const wetFlag = observedInput(raw, stable, {near: 526, district});
        assert.deepEqual(textRows(run(wetFlag)), ['14시부터 비', raw]);
        const dryFlag = observedInput(raw, dry, {near: 526});
        assert.deepEqual(textRows(run(dryFlag)), ['14시 비 예보', raw]);
    }
});

test('#3481 only a fresh consistent local reading can bypass remote gauge isolation', () => {
    const local = {stnId: 526, date: legacySpring(13, 7), rns: true};
    const district = [{at: springHour(12), wet: false, pty: 0}];
    const resolve = reading => observedWeather.resolve(observedInput('', stable,
        {near: 526, district, local: reading}), observedNow, 0);
    for (const reading of [
        {...local, date: legacySpring(11, 54)}, // Exactly 75 minutes old.
        {...local, date: legacySpring(13, 10)},
        {...local, date: 'invalid'},
        {...local, weather: '맑음'}
    ]) {
        assert.equal(resolve(reading).pty, 0);
        assert.equal(resolve(reading).untypedWet, false);
    }
    assert.equal(resolve(local).untypedWet, true);
});

test('#3481 a dry header can retain UV without establishing local precipitation timing or sky', () => {
    const input = {...warm, pty: 0, delta: undefined, uv: 9,
        sunrise: '2026.04.15.06:00', sunset: '2026.04.15.19:00',
        shortestPublication: forecastFrom, shortest: [0, 1].map((pty, i) => ({at: springHour(13 + i), pty}))};
    const dry = timedMinuteRows([0, 2, 4, 6], () => ({rns: false}));
    const remote = observedInput('', dry, {near: 526, city: {cloud: 0}});
    const run = (evidence, extra = {}, now = observedNow) =>
        newRows({...input, observedWeather: evidence, ...extra}, {now});
    const out = run(remote);
    assert.deepEqual(textRows(out), ['14시 비 예보', '예상 최고 자외선 매우 높음']);
    assert.equal(out.summary2ndMeta.kind, 'uv');
    assert.equal(out.summary2ndMeta.expiresAt, observedNow / 1000 + 600);
    const sunset = '2026.04.15.13:10';
    assert.equal(run(remote, {sunset}).summary2ndMeta.expiresAt, (observedNow + 60000) / 1000);
    assert.equal(run(remote, {sunset}, observedNow + 60000).summary2ndMeta.kind, 'range');
    const district = [{at: cityAt, wet: true, pty: 1, family: 'rain'}];
    for (const wet of [observedInput('', stable, {near: 108}), observedInput('', dry, {near: 526, district})]) {
        assert.doesNotMatch(textRows(run(wet)).join(' '), /자외선/);
    }
});

test('#3481 a minute flag expires five minutes after the measurement even without a type', () => {
    const observed = observedInput('', timedMinuteRows([0, 1]));
    const run = offset => newRows({...warm, observedWeather: observed}, {now: cityAt + offset});
    const out = run(360000);
    assert.equal(out.summary1st, '강수, 어제보다 +1℃');
    assert.equal(out.summary1stMeta.expiresAt, cityAt / 1000 + 361);
    assert.doesNotMatch(run(361000).summary1st || '', /강수/);
});

test('#3481 a missing flag invalidates the hourly family even across a bounded gap', () => {
    const run = (minutes, now = observedNow) => observedWeather.resolve(observedInput('약한비연속적', minutes), now);
    // Yeosu had an empty sensor field at 01 and 03–06 and wet readings from 07.
    const missing = timedMinuteRows([0, 1, 2, 3, 4, 5, 6, 7, 8], m =>
        ({rns: m >= 7 ? true : m === 0 || m === 2 ? false : undefined}));
    assert.equal(run(missing).pty, undefined);
    assert.equal(run(missing).weather, null);
    assert.equal(run(missing.filter((_, i) => i !== 2)).untypedWet, true);
    assert.equal(run([...stable, ...timedMinuteRows([8], () => ({rns: undefined}))]).weather, null);
    const expired = run(timedMinuteRows([0, 3]));
    assert.equal(expired.untypedWet, false);
    assert.equal(expired.pty, undefined);
});

test('#3481 all seven-minute binary sequences respect current state, family and safety', () => {
    for (const [raw, pty, label] of [['강한 비 연속적', 1, '비'], ['강한 눈 계속', 3, '눈']]) {
        for (let mask = 0; mask < 128; mask++) {
            const minutes = timedMinuteRows([0, 1, 2, 3, 4, 5, 6], m => ({rns: Boolean(mask & (1 << m))}));
            const evidence = observedInput(raw, minutes);
            const state = observedWeather.resolve(evidence, observedNow);
            assert.equal(state.pty, mask === 127 ? pty : mask & 64 ? undefined : 0, raw + mask);
            const out = newRows({...warm, delta: 0, observedWeather: evidence}, {now: observedNow});
            if (mask === 127) assert.equal(out.summary1st, '강한 ' + label + ' 계속, 어제와 비슷');
            else if (mask & 64) assert.equal(out.summary1st, '강수, 어제와 비슷');
            else assert.doesNotMatch(out.summary1st || '', /강한|강수|계속|눈|비(?!슷)/);
            const warning = {weather: 1, level: 2, weatherStr: '강풍', levelStr: '경보'};
            const rows = newRows({...warm, observedWeather: evidence, warnings: [warning]}, {now: observedNow});
            assert.equal(rows.summary1stMeta.kind, 'warning');
            assert.ok(rows.summary1stMeta.expiresAt > rows.summary1stMeta.validFrom);
            assert.notEqual(rows.summary1stMeta.id, rows.summary2ndMeta.id);
            assert.ok(textRows(rows).every(row => Array.from(row).length <= 20));
        }
    }
});

test('#3481 interrupted reports reject long breaks, explicit endings and conflicting types', () => {
    function run(minutes, now = observedNow, options) {
        return observedWeather.resolve(observedInput('강한 비 연속적', minutes, options), now);
    }
    for (const gap of [14, 15]) {
        const rows = timedMinuteRows([0, 1, 5, 9, 13, gap], m => ({rns: m === 0 || m === gap}));
        assert.equal(run(rows, cityAt + (gap + 1) * 60000).pty, undefined);
    }
    for (const weather of ['비 끝', '맑음', '눈']) {
        const rows = timedMinuteRows([0, 2, 4, 6], m => m === 2 ? {rns: false, weather} : {});
        assert.equal(run(rows).pty, undefined, weather);
    }
    const interrupted = timedMinuteRows([0, 2, 4, 6], m => ({rns: m !== 2}));
    assert.equal(run(interrupted, observedNow, {local: localDry}).pty, 0);
    const changed = timedMinuteRows([0, 2, 4, 6], m => ({rns: m !== 2, weather: m === 6 ? '눈' : undefined}));
    assert.equal(run(changed).pty, 3);
    assert.equal(run(changed).weather, null);
    const contradictory = interrupted.concat(timedMinuteRows([2]));
    assert.equal(run(contradictory).pty, undefined);
    assert.equal(run(contradictory.reverse()).pty, undefined);
});

test('#3481 describe a future slot as a forecast when the observed precipitation has no type', () => {
    const slots = [0, 1, 1, 0].map((pty, i) => ({at: springHour(13 + i), pty}));
    const gauge = observedInput('', stable);
    const run = extra => newRows({...warm, observedWeather: gauge, shortest: slots,
        shortestPublication: forecastFrom, ...extra}, {now: observedNow});
    const out = run({});
    assert.deepEqual(textRows(out), ['강수 감지, 14시 비 예보', '최고 9℃, 최저 3℃']);
    assert.equal(out.summary1stMeta.expiresAt, cityAt / 1000 + 661);
    assert.match(out.summary1stMeta.id, /precipitation:/);
    const remote = observedInput('', stable, {near: '526'});
    const pc = run({observedWeather: remote, pty: 0, delta: 0.4});
    assert.equal(pc.summary1st, '14시 비 예보, 어제와 비슷');
    assert.match(pc.summary1stMeta.id, /rain:forecast/);
    for (const extra of [{shortestPublication: '202604151000'}, {shortestPublication: '202604151400'},
        {shortest: slots.concat({...slots[1], pty: 0})}, {shortest: slots.map(row => ({...row, issue: '202604151130'}))},
        {shortest: [{...slots[1], pty: 99}]}]) {
        assert.equal(run(extra).summary1st, '강수, 어제보다 +1℃');
        assert.doesNotMatch(run({...extra, observedWeather: remote}).summary1st || '', /강수|예보/);
    }
    const warning = run({warnings: [rainWarning]});
    assert.equal(warning.summary1stMeta.kind, 'warning');
    assert.equal(warning.summary2ndMeta.kind, 'range');
    const midnight = springHour(23);
    const night = newRows({...warm, delta: 0, observedAt: midnight,
        shortest: [{at: springHour(24), pty: 3}], shortestPublication: '202604152230',
        observedWeather: observedInput('', [{stnId: 108, date: legacySpring(23, 58), rns: true}],
            {city: {date: legacySpring(23)}})}, {now: midnight + 59 * 60000});
    assert.equal(night.summary1st, '강수 감지, 내일 0시 눈 예보');
    assert.equal(night.summary1stMeta.expiresAt, springHour(24) / 1000);
});

test('#3481 a mixed forecast over 20 characters falls back to generic precipitation', () => {
    const run = pty => newRows({...warm, delta: undefined, observedWeather: observedInput('', stable),
        shortestPublication: forecastFrom, shortest: [{at: springHour(14), pty}]}, {now: observedNow});
    assert.deepEqual(textRows(run(6)), ['강수', '최고 9℃, 최저 3℃']);
    assert.deepEqual(textRows(run(7)), ['강수 감지, 14시 눈날림 예보', '최고 9℃, 최저 3℃']);
});

test('#3481 missing sensor values cannot mask a rolling swing or create strength from totals', () => {
    const rows = timedMinuteRows([0, 2, 4, 6], m => ({
        rns: m === 2 ? undefined : m !== 4, rs15m: m === 2 ? 1.2 : 0.1
    }));
    const state = observedWeather.resolve(observedInput('강한 눈 계속', rows), observedNow);
    assert.equal(state.weather, null);
    assert.equal(state.untypedWet, true);
    assert.equal(state.pty, undefined);
});

test('#3481 observed sky must expire with the evidence and may not come from a filled forecast', () => {
    for (const [sky, expected] of [[1, '맑음'], [2, '구름적음'], [3, '구름많음'], [4, '흐림']]) {
        const now = cityAt + 14 * 60000 + 50000;
        const district = [{at: springHour(12), sky, pty: 0, wet: false}];
        const input = {...warm, delta: 0, observedWeather: observedInput('', stable, {district, near: 526}),
            shortestPublication: forecastFrom, shortest: [0, 1].map((pty, i) => ({at: springHour(13 + i), pty}))};
        const out = newRows(input, {now});
        assert.equal(out.summary1st, expected + ', 14시부터 비');
        assert.equal(out.summary1stMeta.expiresAt, (now + 10000) / 1000);
        assert.equal(out.summary2ndMeta.expiresAt, out.summary1stMeta.expiresAt);
        assert.equal(newRows(input, {now: now + 10000}).summary1st, '14시 비 예보, 어제와 비슷');
    }
});

test('#3481 interrupted strong snow and light rain cannot supply a conflicting future type', () => {
    const minutes = timedMinuteRows([0, 2, 4, 6], minute => ({rns: minute !== 2}));
    for (const [raw, pty, forecastLabel] of [['강한 눈 계속', 1, '비'], ['약한 비 연속적', 3, '눈']]) {
        const evidence = observedInput(raw, minutes);
        const out = newRows({...warm, observedWeather: evidence, shortestPublication: forecastFrom,
            shortest: [{at: springHour(14), pty}]}, {now: observedNow});
        assert.deepEqual(textRows(out), ['강수 감지, 14시 ' + forecastLabel + ' 예보', '최고 9℃, 최저 3℃'], raw);
        assert.equal(out.summary1stMeta.expiresAt, cityAt / 1000 + 661);
    }
});

test('#3481 rejected or expired hourly text cannot determine the next forecast or current type', () => {
    const now = cityAt + 76 * 60000;
    const minutes = timedMinuteRows([72, 74, 75]);
    for (const raw of ['', '강한 눈 계속', '약한 비 연속적']) {
        const evidence = observedInput(raw, minutes);
        const state = observedWeather.resolve(evidence, now);
        assert.equal(state.weather, null);
        assert.equal(state.pty, undefined);
        const out = newRows({...warm, observedAt: springHour(14), observedWeather: evidence,
            shortestPublication: '202604151400', shortest: [{at: springHour(15), pty: 5}]}, {now});
        assert.equal(out.summary1st, '강수 감지, 15시 빗방울 예보');
    }
});

// Night outlook uses the spare row only. Compare with exactly the same
// observations without temperature forecasts to detect displaced content.
function nightCase(hour, value, step = 1, date = '20261231') {
    const origin = Date.parse(date.slice(0,4)+'-'+date.slice(4,6)+'-'+date.slice(6)+'T00:00:00+09:00');
    const stamp = h => new Date(origin + (h + 9)*3600000).toISOString().replace(/\D/g,'').slice(0,12);
    const now = origin + hour*3600000;
    const dailyShort = [];
    for (let h = hour+1; h <= (hour >= 16 ? 33 : 9); h++) {
        if (h % step) continue;
        dailyShort.push({date:stamp(h).slice(0,8), time:stamp(h).slice(8), pubDate:stamp(hour-1),
            t3h: typeof value === 'function' ? value(h) : value, pty:0});
    }
    return {...quietInput, date, observedAt:now, dailyShort, delta:0};
}
function atNight(i, options = {}) { return newRows(i,{now:i.observedAt,...options}); }
test('Night: a same-date high supplements a bare morning cold point', () => {
    const base = {...nightCase(2, h => h === 6 ? -4 : 1), t1h: 3, delta: 1,
        range: {min: -4, max: 5}};
    assert.equal(atNight(base).summary2nd, '6시 -4℃ 예상, 최고 5℃');
});
test('Night high: date, bounds, labels and protected facts', () => {
    const early = {...nightCase(2, h => h === 6 ? -2 : 1), t1h: 3, delta: 1,
        range: {min: -4, max: 6}};
    const c = atNight(early), f = atNight(early, {temperatureUnit: 'F'});
    assert.equal(c.summary2nd, '6시 -2℃ 예상, 최고 6℃');
    assert.equal(f.summary2nd, '6시 28℉ 예상, 최고 43℉');
    assert.deepEqual(c.summary2ndMeta, f.summary2ndMeta);
    for (const range of [null, {min: -4, max: -50}, {min: 5, max: 4},
        {min: -4, max: -2}, {min: -4, max: -3}, {min: -4, max: -1.6}]) {
        assert.equal(atNight({...early, range}).summary2nd, '6시 -2℃ 예상');
    }
    const duplicate = {...early, delta: undefined, sky: -1};
    assert.match(atNight(duplicate).summary1st, /^최고/);
    assert.equal(atNight(duplicate).summary2nd, '6시 -2℃ 예상');
    const late = {...nightCase(21, h => h === 30 ? -12 : 1, 3), t1h: 3, delta: 1,
        range: {min: -5, max: 3}, tomorrowRange: {min: -12, max: 27}};
    const result = atNight(late);
    assert.equal(result.summary2nd, '내일 6시 -12℃ 예상, 최고27℃');
    assert.equal(Array.from(result.summary2nd).length, 20);
    assert.equal(Array.from('내일 6시 -12℃ 예상, 최고 27℃').length, 21);
    const distinctDates = {...late, delta: undefined, sky: -1, tomorrowRange: {min: -12, max: 3}};
    assert.match(atNight(distinctDates).summary1st, /^최고 3℃/);
    assert.equal(atNight(distinctDates).summary2nd, '내일 6시 -12℃ 예상, 최고 3℃');
    assert.equal(atNight({...late, tomorrowRange: null}).summary2nd, '내일 6시 -12℃ 예상');
    assert.equal(atNight({...late, tomorrowRange: {min: 9, max: 8}}).summary2nd, '내일 6시 -12℃ 예상');
    const midnight = {...nightCase(23, h => h === 24 ? -12 : 1, 1), t1h: 3, delta: 1,
        range: {min: -5, max: 3}, tomorrowRange: {min: -12, max: 6}};
    midnight.dailyShort = midnight.dailyShort.map(row => row.date === '20270101' && row.time === '0000' ?
        {...row, date: '20261231', time: '2400'} : row);
    assert.equal(atNight(midnight).summary2nd, '내일 0시 -12℃ 예상, 최고 6℃');
    const long = {...nightCase(21, h => h === 30 ? -49 : 1, 3), t1h: 3, delta: 1,
        tomorrowRange: {min: -49, max: -48}};
    assert.equal(atNight(long).summary2nd, '내일 6시 -49℃ 예상');
    const drop = {...nightCase(2, h => h === 6 ? 1 : 4), t1h: 8, delta: 0, range: {min: 1, max: 9}};
    assert.equal(atNight(drop).summary2nd, '6시 1℃, 7℃ 하락');
    assert.equal(atNight({...early, observedAt: early.observedAt + 4 * 3600000}).summary2nd, '최고 6℃, 최저 -4℃');
});
test('Night high: capture matches the exact next KST daily row before conversion', () => {
    const input = nightCase(21, -12, 3);
    const current = {date: input.date, time: '2100', t1h: 3, pty: 0, sky: 4};
    const rows = [{date: input.date, taMin: -4, taMax: 5},
        {date: '20270101', taMin: -12, taMax: 6}, {date: '20270102', taMin: -8, taMax: 9}];
    const req = {version: 'v000903', params: {region: '경기도'}, gCoord: {lat: 37.3, lon: 127},
        current, currentList: [current], _dailyShort: input.dailyShort, midData: {dailyData: rows}};
    assert.deepEqual(rankedSummary.capture(req, labelsKo).tomorrowRange, {min: -12, max: 6});
    req.midData.dailyData = [rows[0], rows[2]];
    assert.equal(rankedSummary.capture(req, labelsKo).tomorrowRange, null);
    req.midData.dailyData = [rows[0], {...rows[1], taMax: -50}, rows[2]];
    assert.equal(rankedSummary.capture(req, labelsKo).tomorrowRange, null);
});
test('Night: tropical possibility requires the full hourly night, partial nights use scoped wording', () => {
    const hot = {...nightCase(17,25,1,'20260731'),t1h:29};
    assert.equal(atNight(hot).summary2nd,'열대야 가능성, 최저 25℃');
    assert.equal(atNight(hot,{temperatureUnit:'F'}).summary2nd,'열대야 가능성, 최저 77℉');
    for (const i of [nightCase(17,24.9),nightCase(17,25,3),nightCase(17,h=>h===26?24:25),
        {...hot,dailyShort:hot.dailyShort.slice(2)}]) assert.match(atNight({...i,t1h:29}).summary2nd,/^최고/);
    assert.equal(atNight({...nightCase(21,26),t1h:27}).summary2nd,'아침까지 26℃ 이상 예상');
    assert.equal(atNight({...nightCase(2,25),t1h:27}).summary2nd,'아침까지 25℃ 이상 예상');
});
test('Night: exact KST window and wording transitions', () => {
    const minute = 60000;
    const evening = {...nightCase(16, 27), t1h: 24.9};
    const morning = {...nightCase(5, 27), t1h: 27};
    for (const [input, offset, expected] of [
        [evening, -1, /^최고/], [evening, 0, /^열대야 가능성, 최저 27℃$/],
        [evening, 119, /^열대야 가능성, 최저 27℃$/],
        [morning, 59, /^아침까지 27℃ 이상 예상$/], [morning, 60, /^최고/]
    ]) {
        const now = input.observedAt + offset * minute;
        assert.match(atNight({...input, observedAt: Math.min(input.observedAt, now)}, {now}).summary2nd, expected);
    }
    const after = {...nightCase(18, hour => hour === 19 ? 24 : 27), t1h: 27};
    const now = after.observedAt + 60 * minute;
    assert.equal(atNight({...after, observedAt: now}).summary2nd, '아침까지 27℃ 이상 예상');
});

test('Night: 18:00 hour requires a qualifying observation from that hour', () => {
    const base = nightCase(18, 27);
    const opening = {...base.dailyShort[0], time: '1800', t3h: 24};
    const input = {...base, dailyShort: [opening, ...base.dailyShort]};
    const at = input.observedAt;
    for (const minute of [0, 30, 59]) {
        const now = at + minute * 60000;
        assert.match(atNight({...input, temperatureReadings: [{at, value: 24.9}]}, {now}).summary2nd, /^최고/);
        assert.equal(atNight({...input, temperatureReadings: [{at, value: 25}]}, {now}).summary2nd,
            '열대야 가능성, 최저 25℃');
    }
    for (const temperatureReadings of [[], [{at: at - 1, value: 27}], [{at: at + 1, value: 27}], [{at, value: -50}]]) {
        assert.match(atNight({...input, t1h: 27, temperatureReadings}).summary2nd, /^최고/);
    }
    assert.equal(atNight({...input, temperatureReadings: [{at: at + 1, value: 27}, {at, value: 25}]}).summary2nd,
        '열대야 가능성, 최저 25℃');
});

test('Night: a forecast-overwritten district cannot supply the 18:00 temperature', () => {
    const input = nightCase(18, 27);
    const grid = {date: input.date, time: '1800', t1h: 27, pty: 0, sky: 4};
    const current = {...grid, dongnae: {...grid, overwrite: true}, liveTime: '1803', stnDateTime: '2026.12.31.18:03'};
    const req = {version: 'v000903', params: {region: '경기도'}, gCoord: {lat: 37.3, lon: 127},
        current, currentList: [grid], _dailyShort: input.dailyShort,
        kmaRankedDistrictWeather: [{at: input.observedAt, sky: 4}], midData: {dailyData: [{date: input.date, taMin: 18, taMax: 27}]}};
    const now = input.observedAt + 5 * 60000;
    assert.match(atNight(rankedSummary.capture(req, labelsKo), {now}).summary2nd, /^최고/);
    const measured = {...current, t1h: 25, cityMinAws: {date: current.stnDateTime, t1h: 25},
        fieldObservations: {t1h: {source: 'KMA_STATION_LIVE'}}};
    assert.equal(atNight(rankedSummary.capture({...req, current: measured}, labelsKo), {now}).summary2nd,
        '열대야 가능성, 최저 25℃');
});

test('Night: before 18:00 a known cool 18:00 forecast rules out full-night warmth', () => {
    const input = {...nightCase(17, hour => hour === 18 ? 24.9 : 27), t1h: 27};
    assert.match(atNight(input).summary2nd, /^최고/);
    const [first, ...remaining] = input.dailyShort;
    assert.equal(atNight({...input, dailyShort: remaining}).summary2nd, '열대야 가능성, 최저 27℃');
    assert.equal(atNight({...input, dailyShort: [{...first, t3h: 25}, ...remaining]}).summary2nd,
        '열대야 가능성, 최저 25℃');
    assert.match(atNight({...input, dailyShort: [{...first, t3h: null}, ...remaining]}).summary2nd, /^최고/);
    assert.match(atNight({...input, dailyShort: [first, {...first, t3h: 27}, ...remaining]}).summary2nd, /^최고/);
    assert.equal(atNight({...input, dailyShort: [{...first, pubDate: '202612311500'}, ...remaining]}).summary2nd,
        '열대야 가능성, 최저 27℃');
});

test('Night: direct calls reject clocks outside the input date', () => {
    const outlook = require('../../lib/kmaNightOutlook');
    const after = nightCase(0, -11, 3, '20270101');
    after.dailyShort.unshift({...after.dailyShort[0], time: '0000'});
    const before = nightCase(23, -11, 3);
    assert.equal(outlook(after, after.observedAt - 3600000, String, Math.round, '℃'), null);
    assert.equal(outlook(before, before.observedAt + 3600000, String, Math.round, '℃'), null);
});

test('Night: Fahrenheit comparison suppresses a second baseline', () => {
    const input = {...nightCase(21, 1, 3), delta: 0.4};
    assert.equal(atNight(input).summary2nd, '내일 0시 1℃, 7℃ 하락');
    const imperial = atNight(input, {temperatureUnit: 'F'});
    assert.match(imperial.summary1st, /어제보다 \+1℉/);
    assert.equal(imperial.summary2nd, '내일 0시 34℉ 예상');
});

test('Night: floor the warm lower bound in the displayed unit', () => {
    const input = {...nightCase(21, 26), t1h: 27};
    assert.equal(atNight(input, {temperatureUnit: 'F'}).summary2nd, '아침까지 78℉ 이상 예상');
});

test('Night: freezing, deep cold and drop respect KST date, slot, units and thresholds', () => {
    const cold = nightCase(21,h=>h===30?-12:1,3);
    assert.equal(atNight(cold).summary2nd,'내일 6시 -12℃ 예상');
    assert.equal(atNight(cold,{temperatureUnit:'F'}).summary2nd,'내일 6시 10℉ 예상');
    assert.equal(atNight(nightCase(21, -10, 3)).summary2nd, '내일 0시 -10℃ 예상');
    assert.equal(atNight(nightCase(1,-11,3)).summary2nd,'3시 -11℃ 예상, 최고 9℃');
    assert.equal(atNight({...nightCase(21,-1,3),t1h:2}).summary2nd,'내일 0시 -1℃ 예상');
    assert.equal(atNight(nightCase(21,1,3)).summary2nd,'내일 0시 1℃, 7℃ 하락');
    assert.equal(atNight(nightCase(21,1,3),{temperatureUnit:'F'}).summary2nd,'내일 0시 34℉, 13℉ 하락');
    for (const i of [nightCase(21,2),nightCase(8,-12),{...nightCase(21,0),t1h:2}])
        assert.match(atNight(i).summary2nd,/^최고/);
});
test('Night: reject gaps, sentinels, conflicts, stale and mixed cycles and expire together', () => {
    const i=nightCase(21,-11,3), rows=i.dailyShort;
    const change = patch => [{...rows[0],...patch},...rows.slice(1)];
    for(const dailyShort of [rows.slice(1),change({t3h:-99}),change({t3h:null}),change({t3h:'-11'}),
        change({pubDate:'202612311700'}),rows.map(r=>({...r,pubDate:'202612311500'})),
        rows.map(r=>({...r,pubDate:'202612312200'})),[...rows,{...rows[0],t3h:5}]])
        assert.match(atNight({...i,dailyShort}).summary2nd,/^최고/);
    const midnight = change({date:i.date,time:'2400'});
    const out=atNight({...i,dailyShort:midnight.map(r=>({...r,pubDate:'202612311505'}))});
    assert.equal(out.summary2nd,'내일 0시 -11℃ 예상');
    assert.equal(out.summary2ndMeta.expiresAt,i.observedAt/1000+300);
    assert.equal(out.summary1stMeta.expiresAt,out.summary2ndMeta.expiresAt);
});

test('Night: canonical midnight aliases deduplicate or fail closed across the year boundary', () => {
    const halfMinute = 30000;
    const input = nightCase(23, hour => hour === 24 ? -12 : hour === 30 ? -10 : 1);
    const midnight = input.observedAt + 3600000;
    const [point, ...remaining] = input.dailyShort;
    const alias = {...point, date: input.date, time: '2400'};
    const select = dailyShort => atNight({...input, dailyShort}, {now: midnight - halfMinute});
    const expected = select(input.dailyShort);
    assert.equal(expected.summary2nd, '내일 0시 -12℃ 예상');
    assert.equal(expected.summary1stMeta.expiresAt, midnight / 1000);
    assert.equal(expected.summary2ndMeta.expiresAt, midnight / 1000);
    assert.deepEqual(select([alias, ...remaining]), expected);
    assert.deepEqual(select([point, alias, ...remaining]), expected);
    const conflict = {...alias, t3h: 20};
    const older = {...point, pubDate: '202612312100'};
    for (const pair of [[point, conflict], [conflict, point]]) {
        assert.deepEqual(select([...pair, older, ...remaining]), select([]));
    }
    assert.deepEqual(atNight(input, {now: midnight}), {});
    const next = atNight({...input, date: '20270101', observedAt: midnight,
        dailyShort: [point, conflict, ...remaining]});
    assert.equal(next.summary2nd, '6시 -10℃ 예상, 최고 9℃');
    assert.match(next.summary2ndMeta.id, /^kr:20270101:night:/);
});

test('Night: newest eligible publication and observation deadlines cap both rows', () => {
    const input = nightCase(21, -11, 3);
    const issue = input.observedAt - 6 * 3600000 + 1000;
    const recent = input.dailyShort.map(row => ({...row, pubDate: new Date(issue)}));
    const older = recent.map(row => ({...row, pubDate: '202612311459', t3h: -12}));
    const future = recent.map(row => ({...row, pubDate: '202612312200', t3h: -13}));
    for (const dailyShort of [[...older, ...recent, ...future], [...future, ...recent, ...older]]) {
        const eligible = {...input, dailyShort};
        const out = atNight(eligible);
        assert.equal(out.summary2nd, '내일 0시 -11℃ 예상');
        assert.equal(out.summary1stMeta.expiresAt, input.observedAt / 1000 + 1);
        assert.equal(out.summary2ndMeta.expiresAt, out.summary1stMeta.expiresAt);
        assert.match(atNight(eligible, {now: input.observedAt + 1000}).summary2nd, /^최고/);
    }
    const newer = {...recent[0], pubDate: '202612312100'};
    assert.match(atNight({...input, dailyShort: [...recent, newer]}).summary2nd, /^최고/);
    const eligibleOlder = older.map(row => ({...row, pubDate: '202612311600'}));
    const eligibleNewer = recent.map(row => ({...row, pubDate: new Date('2026-12-31T20:00:00+09:00')}));
    for (const dailyShort of [[...eligibleOlder, ...eligibleNewer], [...eligibleNewer, ...eligibleOlder]]) {
        assert.equal(atNight({...input, dailyShort}).summary2nd, '내일 0시 -11℃ 예상');
    }
    const now = input.observedAt + 59 * 60000;
    const normal = atNight(input, {now});
    assert.equal(normal.summary1stMeta.expiresAt, now / 1000 + 60);
    assert.equal(normal.summary2ndMeta.expiresAt, normal.summary1stMeta.expiresAt);
    const observation = atNight({...input, observedAt: now - (3 * 3600000 - 2000)}, {now});
    assert.equal(observation.summary2ndMeta.kind, 'thermal');
    assert.equal(observation.summary1stMeta.expiresAt, now / 1000 + 2);
    assert.equal(observation.summary2ndMeta.expiresAt, observation.summary1stMeta.expiresAt);
});

test('Night: thermal warnings, discomfort and large daily swings keep the default range', () => {
    const base = nightCase(21, -12);
    for (const change of [
        {warnings: [{weather: 9, weatherStr: '한파', level: 2, levelStr: '경보'}]},
        {warnings: [{weather: 12, weatherStr: '폭염', level: 2, levelStr: '경보'}]},
        {feels: -15}, {dspls: 88, dsplsGrade: 3, reh: 85}, {range: {min: 1, max: 18}}
    ]) {
        const input = {...base, ...change};
        const withoutForecast = atNight({...input, dailyShort: []});
        assert.match(withoutForecast.summary2ndMeta.id, /:range$/);
        assert.deepEqual(atNight(input), withoutForecast);
    }
});

test('Night: real observation vocabulary never repeats or displaces existing ranked facts', () => {
    const terms = {id:'solar-0',nameKo:'춘분',date:'2026-04-15'};
    const air = {pm25Value:200,pm25Grade:4};
    const stamp = minute => new Date(Date.UTC(2026,3,15,21,minute));
    const minutes = [0,2,4,6].map(m=>({stnId:108,date:stamp(m),rns:true,rs15m:0.1}));
    const now = springHour(21)+9*60000;
    for (const raw of [...Object.keys(sampledTypes), '강한눈연속적', '번개']) {
        const wet = /비|눈|소나기|얼음싸라기/.test(raw) && !raw.endsWith('끝');
        const cityMinAws = {};
        observedWeather.rememberMinutes(cityMinAws,minutes.map(m=>({...m,rns:wet})));
        const evidence = observedWeather.capture({cityHourAws:{date:stamp(0),stnId:108,weather:raw},cityMinAws},[]);
        const input = {...nightCase(21,h=>h>=24?-12:2,1,'20260415'),observedAt:now,observedWeather:evidence};
        for (const opts of [{},{air},{term:terms}]) {
            const before = atNight({...input,dailyShort:[]},opts);
            const after = atNight(input,opts);
            assert.equal(after.summary1st,before.summary1st,raw);
            assert.deepEqual(after.summary1stMeta,before.summary1stMeta);
            if (before.summary2ndMeta?.id.endsWith(':range')) {
                assert.equal(after.summary2nd,'내일 0시 -12℃ 예상');
            } else assert.deepEqual(after,before);
            assert.notEqual(after.summary1st,after.summary2nd);
        }
    }
});
test('Night: all months, hours, units and priority combinations preserve primary and protected rows', () => {
    let cases=0, changes=0;
    for (let month=1; month<=12; month++) for (let hour=0; hour<24; hour++) {
        const date='2026'+String(month).padStart(2,'0')+'15';
        const summer=month>=6 && month<=8;
        const base={...nightCase(hour,summer?26:-12,1,date),t1h:summer?27:3};
        for (const temperatureUnit of ['C','F']) for (const variant of [
            {}, {pty:1}, {pty:3}, {wsd:15}, {delta:-4}, {range:{min:1,max:18}},
            {warnings:[rainWarning]}, {warnings:[snowWarning],pty:1},
            {warnings:[{weather:12,weatherStr:'폭염',level:2,levelStr:'경보'}]},
            {warnings:[rainWarning,snowWarning],wsd:15}, {feels:-15}, {pty:1,wsd:15},
            {uv:11}, {dspls:88,dsplsGrade:3,reh:85}, {range:null}, {delta:1,pty:2}
        ]) for (const air of [null,{pm25Value:200,pm25Grade:4}]) {
            const i={...base,...variant}, opts={temperatureUnit,air};
            const old=atNight({...i,dailyShort:[]},opts), out=atNight(i,opts);
            assert.equal(out.summary1st,old.summary1st);
            assert.deepEqual(out.summary1stMeta,old.summary1stMeta);
            for (const row of [out.summary1st, out.summary2nd]) {
                if (row !== undefined) assert.doesNotMatch(row, /오늘/);
            }
            if (old.summary2nd !== out.summary2nd) {
                changes++;
                assert.ok(!old.summary2nd || old.summary2ndMeta.id.endsWith(':range'));
                assert.ok(hour<6 || hour>=16);
                assert.equal(out.summary2ndMeta.kind,'thermal');
                assert.equal(out.summary2ndMeta.expiresAt,out.summary1stMeta.expiresAt);
                assert.ok(Array.from(out.summary2nd).length<=20);
                assert.doesNotMatch(out.summary2nd,/오늘|해요|비|안개|눈|황사|흐림|어제/);
                assert.ok(!variant.feels && !variant.dspls && !variant.warnings?.some(w=>w.weather===12));
            } else assert.deepEqual(out,old);
            cases++;
        }
    }
    assert.equal(cases,18432);
    assert.ok(changes>1000);
});

test('Night: an earlier forecast expiry never unlocks a new first-row sky or repeats comparison', () => {
    const i = nightCase(21,1,3);
    const districtSky = {sky:4, at:i.observedAt-69*60000};
    const input = {...i, districtSky, delta:1, dailyShort:i.dailyShort.map(r=>({...r,pubDate:'202612311505'}))};
    const before = atNight({...input,dailyShort:[]});
    const out = atNight(input);
    assert.equal(out.summary1st,before.summary1st);
    assert.equal(out.summary2nd,'내일 0시 1℃ 예상');
    assert.deepEqual(out.summary1stMeta, {...before.summary1stMeta, expiresAt: i.observedAt / 1000 + 300});
});

test('Fallback complements: single-item rows prefer feels-like (>=2C diff) then similar-to-yesterday', () => {
    const rainBase = {...warm, pty: 1, sky: 4, t1h: 4, wsd: 3, reh: 60, delta: 0};
    // 1. Feels-like differs by 2C (below primary 3C threshold) -> appended first
    assert.equal(newRows({...rainBase, feels: 2}).summary1st, '강수, 체감온도 2℃');
    // 2. Feels-like within 1C -> falls back to 어제와 비슷
    assert.equal(newRows({...rainBase, feels: 3}).summary1st, '강수, 어제와 비슷');
    assert.equal(newRows({...rainBase, feels: undefined}).summary1st, '강수, 어제와 비슷');
    // 3. Feels-like already selected as primary (>=3C diff) -> rain row falls back to 어제와 비슷
    const split = newRows({...rainBase, feels: 1});
    assert.equal(split.summary1st, '강수, 어제와 비슷');
    assert.equal(split.summary2nd, '체감온도 1℃');
    // 4. Warning row must not be diluted with 어제와 비슷 or fallback feels-like
    assert.equal(newRows({...rainBase, feels: 2, warnings: [rainWarning]}).summary1st, '호우경보');
    assert.equal(newRows({...rainBase, feels: 3, warnings: [rainWarning]}).summary1st, '호우경보');
    // 5. Primary complements (delta != 0) still win over fallback feels-like, and sky stays blocked on rain
    assert.equal(newRows({...rainBase, feels: 2, delta: 1}).summary1st, '강수, 어제보다 +1℃');
    assert.equal(newRows({...rainBase, feels: 3, delta: undefined, sky: 1}).summary1st, '강수');
    // 6. Fahrenheit unit formatting (including 0.4C -> +1F without dead zone)
    assert.equal(newRows({...rainBase, feels: 2}, {temperatureUnit: 'F'}).summary1st, '강수, 체감온도 36℉');
    assert.equal(newRows({...rainBase, feels: 3.5}, {temperatureUnit: 'F'}).summary1st, '강수, 어제와 비슷');
    assert.equal(newRows({...rainBase, feels: 3.5, delta: 0.4}, {temperatureUnit: 'F'}).summary1st, '강수, 어제보다 +1℉');
    // 7. Signed comparison pairs with feels-like without a redundant label.
    assert.equal(newRows({...quietInput, sky: undefined, t1h: 8, feels: 6, wsd: 3, reh: 60, delta: -4}).summary1st,
        '어제보다 -4℃, 체감온도 6℃');
});

const pairingInput = {...quietInput, wsd: 3, reh: 60.6, sky: undefined, districtSky: null,
    humidityTimes: [quietNow]};
const pairingWind = {weather: 1, level: 1, weatherStr: '강풍', levelStr: '주의보', expiresAt: quietNow / 1000 + 81};

test('#3514 pairs the seven city fixtures and retains ranked identity, range and expiry', () => {
    const air = {stationName: '중구', dataTime: '2026-04-15 13:00', pm25Value: 20, pm25Grade: 2};
    const cases = [
        ['Suwon', {t1h: 1.4, feels: -2, delta: -4, range: {max: 6, min: -2}},
            ['체감온도 -2℃, 어제보다 -4℃', '최고 6℃, 최저 -2℃'], ['체감온도 28℉, 어제보다 -7℉', '최고 43℉, 최저 28℉'], ['temperature-risk:feels', 'range'], ['thermal', 'range']],
        ['Chuncheon', {t1h: 1.5, delta: -2, range: {max: 5, min: -3}},
            ['어제보다 -2℃, 습도 61%', '최고 5℃, 최저 -3℃'], ['어제보다 -4℉, 습도 61%', '최고 41℉, 최저 27℉'], ['comparison', 'range'], ['comparison', 'range']],
        ['Daegu', {t1h: 2, delta: -4, range: {max: 8, min: 0}},
            ['어제보다 -4℃, 습도 61%', '최고 8℃, 최저 0℃'], ['어제보다 -7℉, 습도 61%', '최고 46℉, 최저 32℉'], ['comparison', 'range'], ['comparison', 'range']],
        ['Changwon', {t1h: 1.5, delta: -5, range: {max: 10, min: 1}},
            ['어제보다 -5℃, 습도 61%', '최고 10℃, 최저 1℃'], ['어제보다 -9℉, 습도 61%', '최고 50℉, 최저 34℉'], ['comparison', 'range'], ['comparison', 'range']],
        ['Gangneung', {t1h: 5, feels: 2, delta: 0, districtSky: {sky: 1, at: quietNow}, warnings: [pairingWind]},
            ['강풍주의보, 맑음', '체감온도 2℃, 어제와 비슷'], ['강풍주의보, 맑음', '체감온도 36℉, 어제와 비슷'], ['warning:1-1', 'temperature-risk:feels'], ['warning', 'thermal']]
    ];
    for (const [city, hour, t1h] of [['Jeonju', 9, 2.6], ['Gwangju', 8, 2]]) {
        const date = h => '2026-04-15 ' + String(h).padStart(2, '0') + ':00';
        const now = springHour(hour) - 15 * 60000;
        const airForecast = require('../../lib/kmaAirForecastSummary').capture([{
            forecastSource: 'airkorea', forecastStationName: air.stationName,
            pollutants: {pm25: {hourly: [hour, hour + 1].map(h => ({date: date(h),
                grade: 3, val: 40, pubDate: date(5)}))}}
        }]);
        const input = {...pairingInput, t1h, delta: -4, observedAt: now, humidityTimes: [now],
            districtSky: {sky: 3, at: now}, airForecast};
        for (const [temperatureUnit, comparison] of [['C', '-4℃'], ['F', '-7℉']]) {
            const out = newRows(input, {now, air: {...air, dataTime: date(hour - 1)}, temperatureUnit});
            assert.deepEqual(textRows(out), [hour + '시부터 초미세먼지 나쁨', '어제보다 ' + comparison + ', 구름많음'], city);
            for (const [key, kind, id] of [['summary1st', 'air', 'air'], ['summary2nd', 'comparison', 'comparison']]) {
                assert.equal(out[key + 'Meta'].kind, kind, city);
                assert.ok(out[key + 'Meta'].id.startsWith('kr:20260415:' + id), city);
                assert.equal(out[key + 'Meta'].expiresAt, now / 1000 + 600, city);
                assert.ok(Array.from(out[key]).length <= 20, city);
            }
        }
    }
    for (const [city, fields, celsius, fahrenheit, ids, kinds] of cases) {
        for (const [temperatureUnit, expected] of [['C', celsius], ['F', fahrenheit]]) {
            const out = newRows({...pairingInput, ...fields}, {temperatureUnit});
            assert.deepEqual(textRows(out), expected, city + '/' + temperatureUnit);
            for (const [index, key] of ['summary1st', 'summary2nd'].entries()) {
                assert.ok(Array.from(out[key]).length <= 20, city);
                assert.deepEqual(out[key + 'Meta'], {kind: kinds[index], id: 'kr:20260415:' + ids[index],
                    validFrom: quietNow / 1000, expiresAt: fields.warnings ? pairingWind.expiresAt : quietNow / 1000 + 600}, city);
            }
        }
    }
});

test('#3514 audit spare facts and measured sky provenance', () => {
    const input = {...pairingInput, t1h: 5.5, feels: 2, delta: -2, range: null,
        reh: 55, districtSky: {sky: 1, at: quietNow}};
    assert.deepEqual(textRows(newRows(input)), ['체감온도 2℃, 어제보다 -2℃', '맑음, 습도 55%']);
    const noSky = {...input, delta: undefined, districtSky: null, sky: 1, range: {min: 5, max: 7}, feels: 3};
    assert.deepEqual(textRows(newRows(noSky)), ['최고 7℃, 최저 5℃', '체감온도 3℃, 습도 55%']);
    const missing = {...noSky, feels: undefined, humidityTimes: []};
    assert.deepEqual(textRows(newRows(missing)), ['최고 7℃, 최저 5℃', undefined]);
});

test('#3514 spare pairs require distinct observations even without humidity', () => {
    const base = {...pairingInput, t1h: 5.5, feels: 3, delta: -1, range: null,
        reh: undefined, humidityTimes: [], districtSky: {sky: 1, at: quietNow}};
    const air = {pm25Value: 42, pm25Grade: 3};
    assert.deepEqual(textRows(newRows(base, {air})), ['초미세먼지 나쁨, 어제보다 -1℃', '맑음, 체감온도 3℃']);
    const noSky = {...base, delta: undefined, districtSky: null, reh: 55, humidityTimes: [quietNow]};
    assert.deepEqual(textRows(newRows(noSky)), ['체감온도 3℃, 습도 55%', undefined]);
    assert.equal(newRows({...noSky, feels: undefined, delta: 0, reh: 23, range: {min: 5, max: 7}}).summary1st,
        '습도 23%, 어제와 비슷');
    const zero = {...noSky, feels: 2, delta: 0};
    assert.deepEqual(textRows(newRows(zero, {air})), ['초미세먼지 나쁨, 어제와 비슷', '체감온도 2℃, 습도 55%']);
});

test('#3514 shorter signed comparison fits before fallback', () => {
    const input = {...pairingInput, t1h: 8, feels: 6, delta: -4};
    assert.equal(newRows(input).summary1st, '어제보다 -4℃, 체감온도 6℃');
    assert.equal(newRows(input, {temperatureUnit: 'F'}).summary1st, '어제보다 -7℉, 체감온도 43℉');
    assert.equal(newRows({...input, districtSky: {sky: 1, at: quietNow}}).summary1st, '어제보다 -4℃, 맑음');
});

test('#3514 uses only observed, fresh and distinct pairing facts', () => {
    const input = {...pairingInput, delta: -2};
    assert.equal(newRows({...input, sky: 1}).summary1st, '어제보다 -2℃, 습도 61%', 'merged forecast sky');
    assert.equal(newRows({...input, sky: 1, delta: undefined, humidityTimes: []}).summary1st, '최고 9℃, 최저 3℃', 'no measured sky');
    assert.equal(newRows({...input, delta: -4, districtSky: {sky: 1, at: quietNow - 70 * 60000}}).summary1st,
        '어제보다 -4℃, 습도 61%', 'sky would expire during the pair');
    assert.equal(newRows({...input, districtSky: {sky: 1, at: quietNow - 76 * 60000}}).summary1st,
        '어제보다 -2℃, 습도 61%', 'stale measured sky');
    const aging = {sky: 1, at: quietNow - 70 * 60000};
    const lateDistrict = newRows({...input, districtSky: aging});
    assert.equal(lateDistrict.summary1st, '어제보다 -2℃, 습도 61%', 'district sky cannot shorten a comparison pair');
    assert.equal(lateDistrict.summary1stMeta.expiresAt, quietNow / 1000 + 600);
    const legacyEvidence = observedInput('', [], {district: [{...aging, wet: false}]});
    const legacySky = newRows({...input, observedWeather: legacyEvidence});
    assert.equal(legacySky.summary1st, '어제보다 -2℃, 맑음');
    assert.equal(legacySky.summary1stMeta.expiresAt, quietNow / 1000 + 300);
    for (const reh of [undefined, null, -1, -999, 101, Infinity, '61']) {
        assert.equal(newRows({...input, reh}).summary1st, '어제보다 -2℃', String(reh));
    }
    for (const humidityTimes of [[], [NaN], [quietNow + 1], [quietNow - 76 * 60000], [quietNow - 70 * 60000]]) {
        assert.equal(newRows({...input, humidityTimes}).summary1st, '어제보다 -2℃', String(humidityTimes));
    }
    const missing = newRows({...input, delta: undefined, districtSky: {sky: 1, at: quietNow}, sky: 1, wsd: 12},
        {air: {pm25Value: 200, pm25Grade: 4}});
    assert.equal(textRows(missing).join().match(/맑음/g).length, 1, 'only one sky fact');
    const skyPrimary = newRows({...input, delta: undefined, sky: 1, districtSky: {sky: 1, at: quietNow}});
    assert.deepEqual(textRows(skyPrimary), ['맑음, 습도 61%', '최고 9℃, 최저 3℃']);
    for (const hazard of [{pty: 1}, {stationWeather: {at: quietNow, type: 4, text: '박무'}}, {weather: '뇌우', weatherType: 50}]) {
        assert.doesNotMatch(textRows(newRows({...input, ...hazard})).join(), /습도/);
    }
});

test('#3514 admits a wind warning sky only with compatible dry evidence', () => {
    const input = {...pairingInput, delta: 0, districtSky: {sky: 1, at: quietNow}, warnings: [pairingWind]};
    for (const [level, levelStr] of [[1, '주의보'], [2, '경보'], [4, '중대경보']]) {
        assert.equal(newRows({...input, warnings: [{...pairingWind, level, levelStr}]}).summary1st, '강풍' + levelStr + ', 맑음');
    }
    assert.equal(newRows({...input, delta: 1}).summary1st, '강풍주의보, 어제보다 +1℃');
    assert.equal(newRows({...input, sky: 1, districtSky: null}).summary1st, '강풍주의보, 습도 61%');
    assert.equal(newRows({...input, warnings: [pairingWind, rainWarning]}).summary1st, '호우경보 외 1건');
    for (const hazard of [{pty: 1}, {pty: -1}, {stationWeather: {at: quietNow, type: 4, text: '박무'}}, {weather: '뇌우', weatherType: 50},
        {shortestPublication: '202604151300', shortest: [{at: springHour(13), pty: 0}, {at: springHour(14), pty: 1}]}]) {
        assert.equal(newRows({...input, ...hazard}).summary1st, '강풍주의보', JSON.stringify(hazard));
    }
    const conflict = observedInput('', [], {city: {cloud: 0}, district: [{at: quietNow, wet: false, sky: 4}]});
    assert.equal(newRows({...input, observedWeather: conflict}).summary1st, '강풍주의보, 습도 61%');
});

test('#3514 capture corroborates displayed humidity against measurements with their own clocks', () => {
    const grid = {date: '20260415', time: '1300', pty: 0, sky: 1, t1h: 8, reh: 61};
    const current = {...grid, yesterday: {date: '20260414', time: '1300', t1h: 10}};
    const req = {version: 'v000903', params: {region: '경기도'}, gCoord: {lat: 37.3, lon: 127},
        currentList: [grid]};
    const capture = extra => rankedSummary.capture({...req, current: {...current, ...extra}}, labelsKo);
    const overwritten = {dongnae: {...grid, overwrite: true}, stnDateTime: '2026.04.15.13:04', liveTime: '1304'};
    const now = quietNow + 5 * 60000;
    assert.equal(capture().districtSky, null);
    assert.equal(newRows(capture(), {now}).summary1st, '어제보다 -2℃, 습도 61%');
    for (const source of [
        {cityMinAws: {reh: 61, date: legacySpring(13, 4)}},
        {cityHourAws: {reh: 61, date: legacySpring(13)}}
    ]) {
        assert.equal(newRows(capture({...overwritten, ...source}), {now}).summary1st, '어제보다 -2℃, 습도 61%');
    }
    for (const source of [
        {}, {cityMinAws: {reh: 60, date: legacySpring(13, 4)}}, {cityMinAws: {reh: 61}},
        {cityMinAws: {reh: 61, date: legacySpring(13, 6)}}, {cityHourAws: {reh: 61, date: legacySpring(11)}},
        {cityMinAws: {reh: 61, date: 'invalid'}}
    ]) {
        assert.equal(newRows(capture({...overwritten, ...source}), {now}).summary1st, '어제보다 -2℃');
    }
});

test('Hourly air forecast: 2-hour continuity, priority 4.5/3.5, combination, sliding guard and freshness', () => {
    const airForecast = require('../../lib/kmaAirForecastSummary');
    const baseNow = springHour(11) + 30 * 60000; // 2026-04-15 11:30 KST
    const goodAir = {
        stationName: '중구', dataTime: '2026-04-15 11:00',
        pm25Value: 20, pm25Grade: 2, pm10Value: 40, pm10Grade: 2
    };
    const mkInfo = (hourlyPm25, hourlyPm10 = [], {source = 'airkorea', stationName = '중구', pub = '2026-04-15 05:00'} = {}) => [{
        forecastSource: source,
        forecastStationName: stationName,
        pollutants: {
            pm25: {hourly: hourlyPm25.map(([date, grade, val = 40, pubDate = pub]) => ({date, grade, val, pubDate}))},
            pm10: {hourly: hourlyPm10.map(([date, grade, val = 90, pubDate = pub]) => ({date, grade, val, pubDate}))}
        }
    }];
    const runAir = (airInfoList, {air = goodAir, extra = {}, now = baseNow, airUnit = 'airkorea'} = {}) =>
        newRows({...quietInput, observedAt: springHour(11), delta: 0, sky: undefined,
            airForecast: airForecast.capture(airInfoList), ...extra}, {now, air, airUnit});

    // 1. 1-hour spike at 12:00 is suppressed; 2 consecutive hours trigger onset and cap expiresAt
    const spike = runAir(mkInfo([['2026-04-15 12:00', 3, 36], ['2026-04-15 13:00', 2, 31]]));
    assert.equal(spike.summary1st, '어제와 비슷');
    const twoHours = runAir(mkInfo([['2026-04-15 12:00', 3, 36], ['2026-04-15 13:00', 3, 40]]));
    assert.equal(twoHours.summary1st, '12시부터 초미세먼지 나쁨');
    assert.equal(twoHours.summary1stMeta.kind, 'air');
    assert.equal(twoHours.summary1stMeta.expiresAt, springHour(11) / 1000 + 30 * 60 + 600);
    const nearOnset = runAir(mkInfo([['2026-04-15 12:00', 3, 36], ['2026-04-15 13:00', 3, 40]]),
        {now: springHour(11) + 55 * 60000});
    assert.equal(nearOnset.summary1stMeta.expiresAt, springHour(12) / 1000);
    // Gap breaks continuity
    const gapped = runAir(mkInfo([['2026-04-15 12:00', 3], ['2026-04-15 14:00', 3]]));
    assert.equal(gapped.summary1st, '어제와 비슷');

    // 2. Highest grade -> earliest onset -> pm25 > pm10, and per-grade 2-hour check
    const highWins = runAir(mkInfo(
        [['2026-04-15 12:00', 2], ['2026-04-15 13:00', 2], ['2026-04-15 14:00', 2], ['2026-04-15 15:00', 4], ['2026-04-15 16:00', 4]],
        [['2026-04-15 12:00', 3], ['2026-04-15 13:00', 3]]
    ));
    assert.equal(highWins.summary1st, '15시부터 초미세먼지 매우나쁨');
    const earlierWins = runAir(mkInfo(
        [['2026-04-15 12:00', 2], ['2026-04-15 13:00', 2], ['2026-04-15 14:00', 2], ['2026-04-15 15:00', 3], ['2026-04-15 16:00', 3]],
        [['2026-04-15 12:00', 3], ['2026-04-15 13:00', 3]]
    ));
    assert.equal(earlierWins.summary1st, '12시부터 미세먼지 나쁨');
    const pm25Tie = runAir(mkInfo(
        [['2026-04-15 12:00', 3], ['2026-04-15 13:00', 3]],
        [['2026-04-15 12:00', 3], ['2026-04-15 13:00', 3]]
    ));
    assert.equal(pm25Tie.summary1st, '12시부터 초미세먼지 나쁨');
    // 12:00 bad -> 13:00 very bad -> 14:00 moderate => very bad is only 1h, so choose 12:00 bad
    const singlePeak = runAir(mkInfo([['2026-04-15 12:00', 3], ['2026-04-15 13:00', 4], ['2026-04-15 14:00', 2]]));
    assert.equal(singlePeak.summary1st, '12시부터 초미세먼지 나쁨');

    // 3. Priority: severe forecast (4.5) > strong wind (4) > bad forecast (3.5) > large delta (3); rain (5) > 4.5
    const vsWindBad = runAir(mkInfo([['2026-04-15 12:00', 3], ['2026-04-15 13:00', 3]]),
        {extra: {wsd: 10, delta: -4}});
    assert.deepEqual(textRows(vsWindBad), ['바람강함, 어제보다 -4℃', '12시부터 초미세먼지 나쁨']);
    const vsWindSevere = runAir(mkInfo([['2026-04-15 12:00', 4], ['2026-04-15 13:00', 4]]),
        {extra: {wsd: 10}});
    assert.equal(vsWindSevere.summary1st, '12시부터 초미세먼지 매우나쁨');
    assert.equal(vsWindSevere.summary2nd, '바람강함, 어제와 비슷');
    const vsRainSevere = runAir(mkInfo([['2026-04-15 12:00', 4], ['2026-04-15 13:00', 4]]),
        {extra: {pty: 1}});
    assert.equal(vsRainSevere.summary1st, '비, 어제와 비슷');
    assert.equal(vsRainSevere.summary2nd, '12시부터 초미세먼지 매우나쁨');
    // Dust warning suppresses air forecast
    const dustWarning = {weather: 11, level: 1, weatherStr: '황사', levelStr: '주의보', expiresAt: springHour(20)};
    const blocked = runAir(mkInfo([['2026-04-15 12:00', 4], ['2026-04-15 13:00', 4]]),
        {extra: {warnings: [dustWarning]}});
    assert.equal(blocked.summary1st, '황사주의보');
    assert.equal(blocked.summary2nd, '최고 9℃, 최저 3℃');

    // 4. Current bad + same-pollutant severe worsening combines onto current row; mismatch/different pollutant stays separate
    const badAir = {...goodAir, pm25Value: 45, pm25Grade: 3};
    const combined = runAir(mkInfo(
        [['2026-04-15 12:00', 3], ['2026-04-15 13:00', 4], ['2026-04-15 14:00', 4]]
    ), {air: badAir});
    assert.equal(combined.summary1st, '초미세먼지 나쁨, 13시 매우나쁨');
    assert.equal(combined.summary1stMeta.kind, 'air');
    const stationMismatch = runAir(mkInfo(
        [['2026-04-15 12:00', 3], ['2026-04-15 13:00', 4], ['2026-04-15 14:00', 4]], [], {stationName: '종로구'}
    ), {air: badAir});
    assert.equal(stationMismatch.summary1st, '초미세먼지 나쁨, 어제와 비슷');
    const diffPollutant = runAir(mkInfo(
        [['2026-04-15 12:00', 3], ['2026-04-15 13:00', 4], ['2026-04-15 14:00', 4]]
    ), {air: {...goodAir, pm10Value: 95, pm10Grade: 3}});
    assert.equal(diffPollutant.summary1st, '미세먼지 나쁨, 어제와 비슷');

    // 5. Delayed observation cannot slide 12:00 onset to 13:00; 24:00 renders as 내일 0시; >12h lookahead suppressed
    const delayed = runAir(mkInfo([['2026-04-15 13:00', 3], ['2026-04-15 14:00', 3]]),
        {now: springHour(12) + 5 * 60000, extra: {observedAt: springHour(12)}});
    assert.equal(delayed.summary1st, '어제와 비슷');
    const freshAfter = runAir(mkInfo([['2026-04-15 13:00', 3], ['2026-04-15 14:00', 3]]),
        {now: springHour(12) + 20 * 60000, extra: {observedAt: springHour(12)}, air: {...goodAir, dataTime: '2026-04-15 12:00'}});
    assert.equal(freshAfter.summary1st, '13시부터 초미세먼지 나쁨');
    const midnightRow = runAir(mkInfo([['2026-04-15 24:00', 3], ['2026-04-16 01:00', 3]], [], {pub: '2026-04-15 17:00'}),
        {now: springHour(23) + 10 * 60000, extra: {observedAt: springHour(23)}, air: {...goodAir, dataTime: '2026-04-15 23:00'}});
    assert.equal(midnightRow.summary1st, '내일 0시부터 초미세먼지 나쁨');
    const tooFar = runAir(mkInfo([['2026-04-15 23:00', 2], ['2026-04-15 24:00', 3], ['2026-04-16 01:00', 3]]));
    assert.equal(tooFar.summary1st, '어제와 비슷');

    // 6. Freshness (AirKorea <=9h, KAQ <=15h), AirNow grade 6 (위험), and airInfoList[0]-only rule
    const staleAirkorea = runAir(mkInfo([['2026-04-15 12:00', 3], ['2026-04-15 13:00', 3]], [], {pub: '2026-04-15 02:00'}));
    assert.equal(staleAirkorea.summary1st, '어제와 비슷');
    const freshKaq = runAir(mkInfo([['2026-04-15 12:00', 3], ['2026-04-15 13:00', 3]], [], {source: 'kaq', pub: '2026-04-14 21:00'}));
    assert.equal(freshKaq.summary1st, '12시부터 초미세먼지 나쁨');
    const staleKaq = runAir(mkInfo([['2026-04-15 12:00', 3], ['2026-04-15 13:00', 3]], [], {source: 'kaq', pub: '2026-04-14 20:00'}));
    assert.equal(staleKaq.summary1st, '어제와 비슷');
    const hazardous = runAir(mkInfo([['2026-04-15 12:00', 6, 300], ['2026-04-15 13:00', 6, 320]]),
        {air: {...goodAir, pm25Grade: 2}, airUnit: 'airnow', extra: {wsd: 10}});
    assert.equal(hazardous.summary1st, '12시부터 초미세먼지 위험');
    assert.equal(airForecast.capture([{pollutants: {}}, mkInfo([['2026-04-15 12:00', 3], ['2026-04-15 13:00', 3]])[0]]), null);

    // 7. Review fixes: merged cross-station PM2.5, stationless fallback, conflicting duplicates and no sky suffix
    const mergedCrossStation = runAir(mkInfo([['2026-04-15 12:00', 3], ['2026-04-15 13:00', 3]], [], {stationName: '종로구'}),
        {air: {...goodAir, stationName: '종로구', pm25StationName: '중구'}});
    assert.equal(mergedCrossStation.summary1st, '어제와 비슷');
    const stationlessCombine = runAir(mkInfo(
        [['2026-04-15 12:00', 3], ['2026-04-15 13:00', 4], ['2026-04-15 14:00', 4]]
    ), {air: {...badAir, stationName: undefined}});
    assert.equal(stationlessCombine.summary1st, '초미세먼지 나쁨, 어제와 비슷');
    const conflictingRows = runAir(mkInfo([
        ['2026-04-15 12:00', 2, 20],
        ['2026-04-15 12:00', 3, 45],
        ['2026-04-15 13:00', 3, 45]
    ]));
    assert.equal(conflictingRows.summary1st, '어제와 비슷');
    const noSkyAfterFuture = runAir(mkInfo([['2026-04-15 12:00', 3], ['2026-04-15 13:00', 3]]),
        {extra: {sky: 1, delta: 1}});
    assert.equal(noSkyAfterFuture.summary1st, '12시부터 초미세먼지 나쁨');

    // 8. Time-of-day lookahead: daytime 6h (bad & severe), evening up to tomorrow 09:00 (max 12h), early morning max(6h, 09:00)
    const dayFarSevere = runAir(mkInfo(
        [['2026-04-15 20:00', 2], ['2026-04-15 21:00', 4], ['2026-04-15 22:00', 4]], [], {pub: '2026-04-15 11:00'}
    ), {now: springHour(13) + 30 * 60000, extra: {observedAt: springHour(13)}, air: {...goodAir, dataTime: '2026-04-15 13:00'}});
    assert.equal(dayFarSevere.summary1st, '어제와 비슷');
    const dayNear = runAir(mkInfo(
        [['2026-04-15 17:00', 2], ['2026-04-15 18:00', 3], ['2026-04-15 19:00', 3]], [], {pub: '2026-04-15 11:00'}
    ), {now: springHour(13) + 30 * 60000, extra: {observedAt: springHour(13)}, air: {...goodAir, dataTime: '2026-04-15 13:00'}});
    assert.equal(dayNear.summary1st, '18시부터 초미세먼지 나쁨');
    const eveningTomorrow = runAir(mkInfo(
        [['2026-04-16 08:00', 2], ['2026-04-16 09:00', 3], ['2026-04-16 10:00', 3]], [], {pub: '2026-04-15 17:00'}
    ), {now: springHour(21) + 30 * 60000, extra: {observedAt: springHour(21)}, air: {...goodAir, dataTime: '2026-04-15 21:00'}});
    assert.equal(eveningTomorrow.summary1st, '내일 9시부터 초미세먼지 나쁨');
    const eveningPast9 = runAir(mkInfo(
        [['2026-04-16 09:00', 2], ['2026-04-16 10:00', 3], ['2026-04-16 11:00', 3]], [], {pub: '2026-04-15 17:00'}
    ), {now: springHour(23) + 10 * 60000, extra: {observedAt: springHour(23)}, air: {...goodAir, dataTime: '2026-04-15 23:00'}});
    assert.equal(eveningPast9.summary1st, '어제와 비슷');
    const dawnMorning = runAir(mkInfo(
        [['2026-04-15 08:00', 2], ['2026-04-15 09:00', 3], ['2026-04-15 10:00', 3]], [], {pub: '2026-04-14 23:00'}
    ), {now: springHour(1) + 10 * 60000, extra: {observedAt: springHour(1)}, air: {...goodAir, dataTime: '2026-04-15 01:00'}});
    assert.equal(dawnMorning.summary1st, '9시부터 초미세먼지 나쁨');
    const dawnSmooth = runAir(mkInfo(
        [['2026-04-15 10:00', 2], ['2026-04-15 11:00', 3], ['2026-04-15 12:00', 3]], [], {pub: '2026-04-15 05:00'}
    ), {now: springHour(5) + 10 * 60000, extra: {observedAt: springHour(5)}, air: {...goodAir, dataTime: '2026-04-15 05:00'}});
    assert.equal(dawnSmooth.summary1st, '11시부터 초미세먼지 나쁨');
});

test('#3514 zero comparison follows current temperature beside forecast onsets', () => {
    const now = Date.parse('2026-12-19T09:09:00+09:00');
    const at = now - 9 * 60000;
    const hour = 3600000;
    const base = {date: '20261219', observedAt: at, t1h: 5.5, feels: 2, delta: 0, wsd: 3, reh: 55,
        humidityTimes: [], pty: 0, sky: 1, districtSky: null, warningCoverage: true,
        range: {min: 0, max: 7}, shortestPublication: '202612190830', shortest: []};
    const select = (input, options = {}) => newRows(input, {now, ...options});
    const dailyShort = [12, 15, 18, 21].map(h => ({date: '20261219', time: h + '00',
        pty: h === 18 ? 1 : 0, t3h: 5, pubDate: '202612190500'}));
    const unknown = require('../../lib/kmaObservedWeather').capture({
        cityHourAws: {weather: '', cloud: -1, date: new Date(at + 9 * hour), stnId: 108},
        nearStnId: 999, cityMinAws: {}
    }, []);
    const forecast = {...base, observedWeather: unknown,
        shortest: [1, 2, 3, 4, 5, 6].map(k => ({at: at + k * hour, pty: k === 3 ? 1 : 0}))};
    const start = {...base, shortest: [1, 2, 3, 4, 5, 6].map(k => ({at: at + k * hour, pty: k >= 2 ? 1 : 0}))};
    const airAt = Date.parse('2026-12-19T08:00:00+09:00');
    const airNow = airAt + 9 * 60000;
    const airInput = {...base, observedAt: airAt, shortestPublication: '202612190730',
        airForecast: {source: 'airkorea', stationName: '중구', rows: [9, 10].map(h => ({code: 'pm10',
            at: airAt + (h - 8) * hour, pubAt: airAt - hour, val: 400, grade: 6}))}};
    const air = {stationName: '중구', dataTime: '2026-12-19 08:00', pm10Value: 40, pm10Grade: 2};
    for (const [temperatureUnit, temp] of [['C', '2℃'], ['F', '36℉']]) {
        for (const [input, first] of [[{...base, dailyShort}, '퇴근길 비'],
            [forecast, '12시 비 예보'], [start, '11시부터 비']]) {
            const result = select(input, {temperatureUnit});
            assert.deepEqual(textRows(result), [first, '체감온도 ' + temp + ', 어제와 비슷']);
            assert.equal(result.summary1stMeta.expiresAt, result.summary2ndMeta.expiresAt);
        }
        const options = {now: airNow, air, airUnit: 'airnow', temperatureUnit};
        assert.deepEqual(textRows(newRows(airInput, options)),
            ['9시부터 미세먼지 위험', '체감온도 ' + temp + ', 어제와 비슷']);
        const both = newRows({...airInput, humidityTimes: [airAt]}, options);
        assert.deepEqual(textRows(both), ['9시부터 미세먼지 위험, 어제와 비슷', '체감온도 ' + temp + ', 습도 55%']);
    }
    assert.deepEqual(textRows(select({...base, delta: -1, dailyShort})),
        ['퇴근길 비, 어제보다 -1℃', '체감온도 2℃']);
    const compound = {...base, pty: 1, shortest: [1, 1, 0, 0, 1, 1].map((pty, k) =>
        ({at: at + k * hour, pty}))};
    const protectedRows = select(compound);
    assert.match(protectedRows.summary1st, /그침.*다시/);
    assert.doesNotMatch(protectedRows.summary1st, /어제와 비슷/);
});

test('#3514 measured humidity accompanies current temperature before future rain', () => {
    const now = quietNow, hour = 3600000;
    const input = {...quietInput, t1h: 7, feels: 3, delta: -2, reh: 54,
        humidityTimes: [now], districtSky: null, sky: -1,
        shortestPublication: '202604151230', shortest: [1, 2, 3].map(n => ({at: now + n * hour, pty: n === 1 ? 0 : 5}))};
    for (const [temperatureUnit, expected] of [['C', '체감온도 3℃, 습도 54%'], ['F', '체감온도 37℉, 습도 54%']]) {
        const out = newRows(input, {now, temperatureUnit});
        assert.equal(out.summary2nd, expected);
        assert.equal(out.summary1stMeta.expiresAt, out.summary2ndMeta.expiresAt);
    }
    assert.equal(newRows({...input, delta: 0}).summary2nd, '체감온도 3℃, 습도 54%');
    assert.doesNotMatch(newRows({...input, pty: 1}).summary2nd || '', /습도/);
    assert.doesNotMatch(newRows({...input, humidityTimes: []}).summary2nd || '', /습도/);
    for (const changes of [{warnings: [pairingWind]}, {weatherType: 50, weather: '뇌우'},
        {stationWeather: {at: now, type: 4, text: '박무'}}, {humidityTimes: [now - 76 * 60000]}]) {
        assert.doesNotMatch(textRows(newRows({...input, ...changes})).join('|'), /습도/);
    }
    const period = {...input, shortest: [], dailyShort: [{date: '20260415', time: '1800', pty: 1, pubDate: '202604151100'}]};
    assert.equal(newRows(period).summary2nd, '체감온도 3℃, 습도 54%');
});
