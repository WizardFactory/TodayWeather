'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const {createHarness, setNow} = require('./vc-weather-smoke');
const {syntheticTimeline} = require('./vc-synthetic');
const Model = require('../../models/worldWeather/dsf.model');
const converter = require('../../lib/VC/vcConverter');
const responses = require('./fixtures/overseas-hourly-evidence.json');

const place = {name: 'New York', lat: 40.71, lon: -74.01, zone: 'America/New_York'};
const now = Date.parse('2026-11-01T04:31:00Z');
const stamp = hour => '2026-11-01T' + String(hour).padStart(2, '0') + ':00:00.000Z';
const ms = hour => Date.parse(stamp(hour));

function timeline() {
    const samples = {
        [ms(5)]: {temp: 32, feelslike: 14, precip: 0.125, precipprob: 35},
        [ms(6)]: {temp: 0, feelslike: null, precip: null, precipprob: 35},
        [ms(7)]: {temp: null, feelslike: false, precip: 0, precipprob: 0},
        [ms(8)]: {temp: 50, feelslike: '32', precip: undefined, precipprob: 110},
        [ms(9)]: {temp: NaN, feelslike: Infinity, precip: -1, precipprob: -1},
        [ms(10)]: {temp: 32, feelslike: undefined, uvindex: 0, precip: '0.125', precipprob: '35'},
        [ms(11)]: {temp: '32', feelslike: -40, precip: Infinity, precipprob: null},
        [ms(12)]: {temp: null, feelslike: null, precip: false, precipprob: false},
        [ms(13)]: {temp: undefined, feelslike: undefined, precip: undefined, precipprob: 60}
    };
    return syntheticTimeline(place.zone, '2026-10-30', 10, {
        now,
        hour: row => samples[row.datetimeEpoch * 1000] || {}
    });
}

function rowsByHour(result) {
    return new Map((result.hourlyDetails || []).map(row => [row.at, row]));
}

function withoutDetails(result) {
    const {hourlyDetails, ...legacy} = result;
    return legacy;
}

function responseSample(result) {
    const {source, location, timezone, pubDate, units, thisTime, hourly, daily} = result;
    const sample = {source, location, timezone, pubDate, units, thisTime, hourly: hourly.slice(0, 2),
        daily: daily.slice(0, 3)};
    if (result.hourlyDetails) sample.hourlyDetails = result.hourlyDetails.slice(0, 6);
    return sample;
}

function probabilityPeriod(hour) {
    const at = hour.datetimeEpoch * 1000;
    if (at === ms(6)) return {fromMs: at, untilMs: at + 3600000};
    return {fromMs: at - 3600000, untilMs: at};
}

const extensionFields = ['temperatureC', 'feelsLikeC', 'precipAmountMm', 'precipProbabilityPct',
    'precipFromMs', 'precipUntilMs'];
function storeThroughMongoose(harness, transform = () => {}) {
    for (const [key, input] of harness.dsfRows) {
        const doc = new Model(input);
        assert.ifError(doc.validateSync());
        const stored = doc.toObject({minimize: false});
        stored.data.hourly.data.forEach(transform);
        harness.dsfRows.set(key, stored);
    }
}

test('original hourly values preserve zero, omissions and both repeated local hours across cache reads', async () => {
    setNow(now);
    const harness = createHarness(timeline);
    const live = await harness.request('v000903', place, {});
    const rows = rowsByHour(live);
    assert.deepEqual(rows.get(stamp(5)), {
        at: stamp(5), temperatureC: 0, feelsLikeC: -10, precipAmountMm: 3.175,
        precipFrom: stamp(4), precipUntil: stamp(5)
    });
    assert.deepEqual(rows.get(stamp(6)), {at: stamp(6), temperatureC: -160 / 9});
    assert.deepEqual(rows.get(stamp(7)), {
        at: stamp(7), precipAmountMm: 0, precipFrom: stamp(6), precipUntil: stamp(7)
    });
    assert.deepEqual(rows.get(stamp(8)), {at: stamp(8), temperatureC: 10});
    assert.equal(rows.has(stamp(9)), false);
    assert.deepEqual(rows.get(stamp(10)), {at: stamp(10), temperatureC: 0, uvIndex: 0});
    assert.deepEqual(rows.get(stamp(11)), {at: stamp(11), feelsLikeC: -40});
    assert.equal(rows.has(stamp(12)), false);
    assert.equal(rows.has(stamp(13)), false);
    const stamps = live.hourlyDetails.map(row => row.at);
    assert.deepEqual(stamps, [...new Set(stamps)].sort());
    assert(live.hourlyDetails.every(row => !Object.hasOwn(row, 'precipProbabilityPct')));
    assert.equal(live.timezone.timezoneId, place.zone);
    assert.deepEqual(responseSample(live), responses.default);
    assert.deepEqual(harness.providerCalls.map(call => call.range), ['combined']);

    storeThroughMongoose(harness);
    const cached = await harness.request('v000903', place, {temperatureUnit: 'F'});
    assert.deepEqual(cached.hourlyDetails, live.hourlyDetails);
    assert.equal(harness.providerCalls.length, 1);
    for (const kind of ['v000902', 'v000901', 'ww']) {
        assert.equal((await harness.request(kind, place, {})).hourlyDetails, undefined);
    }
    assert.equal(harness.providerCalls.length, 1);
});

test('qualified probability requires independent matching bounds and invalid cache periods retain instant readings', async () => {
    setNow(now);
    const harness = createHarness(timeline, {
        stubs: {
            vcConverter: {
                toDarkSkyDocs: (body, clock) => converter.toDarkSkyDocs(body, clock, probabilityPeriod)
            }
        }
    });
    const found = await harness.request('v000903', place, {});
    const rows = rowsByHour(found);
    assert.equal(rows.get(stamp(5)).precipProbabilityPct, 35);
    assert.equal(rows.get(stamp(6)).precipProbabilityPct, undefined);
    assert.equal(rows.get(stamp(7)).precipProbabilityPct, 0);
    assert.equal(rows.get(stamp(8)).precipProbabilityPct, undefined);
    assert.equal(rows.get(stamp(10)).precipProbabilityPct, undefined);
    assert.deepEqual(rows.get(stamp(13)), {
        at: stamp(13), precipProbabilityPct: 60, precipFrom: stamp(12), precipUntil: stamp(13)
    });
    assert.deepEqual(responseSample(found), responses.qualified);

    storeThroughMongoose(harness);
    assert.deepEqual((await harness.request('v000903', place, {})).hourlyDetails, found.hourlyDetails);

    storeThroughMongoose(harness, row => {
        if (row.forecastAtMs === ms(5)) row.precipFromMs -= 2 * 3600000;
        if (row.forecastAtMs === ms(7)) delete row.precipUntilMs;
        if (row.forecastAtMs === ms(8)) row.precipFromMs = ms(7); // Orphan bound.
    });
    const damaged = rowsByHour(await harness.request('v000903', place, {}));
    assert.deepEqual(damaged.get(stamp(5)), {at: stamp(5), temperatureC: 0, feelsLikeC: -10});
    assert.equal(damaged.has(stamp(7)), false);
    assert.deepEqual(damaged.get(stamp(8)), {at: stamp(8), temperatureC: 10});
    assert.equal(harness.providerCalls.length, 1);
});

test('old cache and producer rollback preserve the legacy response and make no new request', async () => {
    setNow(now);
    const harness = createHarness(timeline);
    const fresh = await harness.request('v000903', place, {});
    storeThroughMongoose(harness, row => {
        for (const field of extensionFields) delete row[field];
    });
    const rolledBack = await harness.request('v000903', place, {});
    assert.deepEqual(rolledBack.hourlyDetails, [{at: stamp(10), uvIndex: 0}]);
    assert.deepEqual(withoutDetails(rolledBack), withoutDetails(fresh));

    for (const record of harness.dsfRows.values()) {
        for (const row of record.data.hourly.data) delete row.forecastAtMs;
    }
    const old = await harness.request('v000903', place, {});
    assert.equal(old.hourlyDetails, undefined);
    assert.deepEqual(responseSample(old), responses.legacy);
    assert.deepEqual(withoutDetails(old), withoutDetails(fresh));
    assert.equal(harness.providerCalls.length, 1);
});

test('non-integral offsets and invalid timestamps or time-zone identifiers stay distinct', async () => {
    const kathmandu = {name: 'Kathmandu', lat: 27.71, lon: 85.32, zone: 'Asia/Kathmandu'};
    const start = Date.parse('2026-11-01T04:01:00Z');
    setNow(start);
    const body = syntheticTimeline(kathmandu.zone, '2026-10-30', 10, {now: start});
    const harness = createHarness(() => body);
    const fresh = await harness.request('v000903', kathmandu, {});
    assert.equal(fresh.timezone.timezoneId, kathmandu.zone);
    assert.equal(fresh.hourlyDetails?.[0]?.at, '2026-11-01T04:15:00.000Z');
    assert.deepEqual(responseSample(fresh), responses.fractionalOffset);
    for (const record of harness.dsfRows.values()) {
        record.address.country = 'Invalid/Zone';
        record.data.hourly.data.push({dateObj: new Date(start + 3600000), forecastAtMs: '2026-11-01T05:01:00Z',
            temperatureC: 25});
    }
    const cached = await harness.request('v000903', kathmandu, {});
    assert.equal(cached.timezone.timezoneId, undefined);
    assert.equal(cached.timezone.min, 345);
    assert.deepEqual(cached.hourlyDetails, fresh.hourlyDetails);
    assert.equal(harness.providerCalls.length, 1);
});

test('a newer record can revoke measurements at the same UTC instant', async () => {
    setNow(now);
    const harness = createHarness(timeline);
    const fresh = await harness.request('v000903', place, {});
    const matching = [...harness.dsfRows.values()]
        .filter(record => record.data.hourly.data.some(row => row.forecastAtMs === ms(5)))
        .sort((a, b) => a.dateObj - b.dateObj);
    assert.equal(matching.length, 2);
    const newest = matching[1].data.hourly.data.find(row => row.forecastAtMs === ms(5));
    for (const field of extensionFields) delete newest[field];

    const cached = await harness.request('v000903', place, {});
    assert.equal(rowsByHour(cached).has(stamp(5)), false);
    assert.deepEqual(rowsByHour(cached).get(stamp(6)), rowsByHour(fresh).get(stamp(6)));
    assert.equal(harness.providerCalls.length, 1);
});
