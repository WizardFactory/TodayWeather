'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {spawnSync} = require('node:child_process');
const {harness, observation} = require('./air-freshness-harness');

if (!process.env.TW_FRESHNESS_TZ_CHILD) {
    for (const zone of ['UTC', 'Asia/Seoul', 'America/Los_Angeles']) {
        test('AirKorea freshness under ' + zone, () => {
            const run = spawnSync(process.execPath, [__filename], {
                env: Object.assign({}, process.env, {TZ: zone, TW_FRESHNESS_TZ_CHILD: '1'}), encoding: 'utf8'
            });
            assert.equal(run.status, 0, run.stdout + run.stderr);
        });
    }
} else {
    test('KST ordinary and 24:00 timestamps use elapsed eight hours without mutating request time', () => {
        const {keco} = harness('2026-09-29T05:00:00Z');
        for (const [stamp, instant] of [
            ['2026-09-29 00:00', '2026-09-28T15:00:00Z'],
            ['2026-09-28 24:00', '2026-09-28T15:00:00Z'],
            ['2026-12-31 24:00', '2026-12-31T15:00:00Z'],
            ['2024-02-29 24:00', '2024-02-29T15:00:00Z'],
            ['2026-03-08 17:00', '2026-03-08T08:00:00Z'], // LA spring DST boundary
            ['2026-11-01 16:00', '2026-11-01T07:00:00Z']  // LA autumn DST boundary
        ]) {
            for (const [hours, expected] of [[7, true], [8, false], [9, false]]) {
                const now = new Date(Date.parse(instant) + hours * 3600000);
                const before = now.getTime();
                assert.equal(keco._checkDateTime(observation(stamp), now), expected, stamp + ' age=' + hours);
                assert.equal(now.getTime(), before);
            }
        }
        for (const value of [undefined, null, {}, {dataTime: 12}, observation('bad'), observation('2026-02-30 12:00'),
            observation('2026-09-28 24:01'), observation('2026-13-01 00:00')]) {
            assert.equal(keco._checkDateTime(value, new Date()), false);
        }
        assert.equal(keco._mergeArpltnList([[], [observation('2026-09-29 05:00', 'old')],
            [observation('2026-09-29 07:00', 'fresh')]], new Date('2026-09-29T05:00:00Z')).stationName, 'fresh');
    });

    test('detail middleware omits stale station values and handles empty station lists', () => {
        const {detail} = harness('2026-09-29T05:00:00Z'); // 14:00 KST
        const old = observation('2026-09-29 05:00');
        const fresh = observation('2026-09-29 07:00');
        const req = {params: {}, query: {}, arpltnList: [fresh, old], arpltnStnList: [[], [old], [fresh, old]]};
        let next = 0;
        detail.makeAirInfo(req, {}, () => next++);
        detail.makeAirInfoList(req, {}, () => next++);
        assert.equal(next, 2);
        assert.equal(req.airInfo.last.stationName, 'fresh');
        assert.equal(req.airInfoList.length, 1);
        for (const air of [req.airInfo, ...req.airInfoList]) {
            const values = air.pollutants.pm10.hourly.filter(x => x.val !== undefined);
            assert.deepEqual(Array.from(values, x => x.date), ['2026-09-29 05:00', '2026-09-29 07:00']);
        }
        const empty = {params: {}, query: {}, arpltnList: [old], arpltnStnList: [[old], []]};
        detail.makeAirInfo(empty, {}, () => {});
        detail.makeAirInfoList(empty, {}, () => {});
        assert.equal(empty.airInfo, undefined);
        assert.equal(empty.airInfoList, undefined);
    });

    test('detail builders skip invalid dates and retain partial older observations', () => {
        for (const method of ['makeAirInfo', 'makeAirInfoList']) {
            const {detail} = harness('2026-09-29T05:00:00Z');
            const rows = [{stationName: 'fresh'}, observation('2026-02-30 12:00'),
                observation(123), observation('2026-09-29 07:00'),
                {stationName: 'fresh', dataTime: '2026-09-29 05:00', pm25Value: 10, pm25Grade: 1}];
            const req = {params: {}, query: {}, arpltnList: rows, arpltnStnList: [rows]};
            assert.doesNotThrow(() => detail[method](req, {}, () => {}));
            const air = method === 'makeAirInfo' ? req.airInfo : req.airInfoList[0];
            assert.equal(air.last.dataTime, '2026-09-29 07:00');
            assert.equal(air.pollutants.pm10.hourly.find(x => x.date === '2026-09-29 05:00').val, undefined);
            assert.equal(air.pollutants.pm25.hourly.find(x => x.date === '2026-09-29 05:00').val, 10);
        }
    });

    test('retained history preserves sentinel and duplicate-slot behavior', () => {
        for (const method of ['makeAirInfo', 'makeAirInfoList']) {
            const {detail} = harness('2026-09-29T05:00:00Z');
            const rows = [observation('2026-09-29 07:00'),
                {stationName: 'fresh', dataTime: '2026-09-29 05:00', pm10Value: -1},
                {stationName: 'fresh', dataTime: '2026-09-29 04:00', pm10Value: -1, pm10Grade: 2},
                {...observation('2026-09-29 03:00'), pm10Value: 30},
                {...observation('2026-09-29 03:00'), pm10Value: 40}];
            const req = {params: {}, query: {}, arpltnList: rows, arpltnStnList: [rows]};
            detail[method](req, {}, () => {});
            const air = method === 'makeAirInfo' ? req.airInfo : req.airInfoList[0];
            const slot = date => air.pollutants.pm10.hourly.find(x => x.date === '2026-09-29 ' + date);
            assert.equal(slot('05:00').val, undefined);
            assert.equal(slot('04:00').val, -1);
            assert.equal(slot('04:00').grade, 2);
            assert.equal(slot('03:00').val, 40);
        }
    });

    test('station at the eight-hour boundary is omitted in both detail builders', () => {
        const {detail} = harness('2026-09-29T05:00:00Z');
        const rows = [observation('2026-09-29 06:00'), observation('2026-09-29 05:00')];
        const req = {params: {}, query: {}, arpltnList: rows, arpltnStnList: [rows]};
        detail.makeAirInfo(req, {}, () => {});
        detail.makeAirInfoList(req, {}, () => {});
        assert.equal(req.airInfo, undefined);
        assert.equal(req.airInfoList, undefined);
    });

    for (const method of ['makeAirInfo', 'makeAirInfoList']) {
        test('current station retains 24 hours across midnight: ' + method, () => {
            const {detail} = harness('2026-12-22T22:17:00Z'); // 07:17 KST
            const rows = Array.from({length: 24}, (_, i) => {
                const date = new Date(Date.parse('2026-12-22T22:00:00Z') - i * 3600000);
                const stamp = new Date(date.getTime() + 9 * 3600000).toISOString().slice(0, 16).replace('T', ' ');
                return observation(stamp === '2026-12-23 00:00' ? '2026-12-22 24:00' : stamp);
            });
            rows.push(observation('2026-12-22 06:00')); // outside 25 slots
            const req = {params: {}, query: {}, arpltnList: rows, arpltnStnList: [rows]};
            detail[method](req, {}, () => {});
            const air = method === 'makeAirInfo' ? req.airInfo : req.airInfoList[0];
            assert.equal(air.last.dataTime, '2026-12-23 07:00');
            const hourly = air.pollutants.pm10.hourly;
            assert.equal(hourly.length, 25);
            assert.equal(hourly.filter(x => x.val !== undefined).length, 24, method);
            assert.equal(hourly.find(x => x.date === '2026-12-23 00:00').val, 20);
            assert.equal(hourly[0].val, undefined);
        });
    }

    test('KST charts retain every hourly slot across host DST and normalize 24:00', () => {
        for (const [latest, earlier, instant, normalized] of [
            ['2026-03-08 05:00', '2026-03-08 02:00', '2026-03-07T21:00:00Z', '2026-03-08 05:00'],
            ['2026-11-01 05:00', '2026-11-01 01:00', '2026-10-31T21:00:00Z', '2026-11-01 05:00'],
            ['2024-02-29 24:00', '2024-02-29 23:00', '2024-02-29T16:00:00Z', '2024-03-01 00:00'],
            ['2026-12-31 24:00', '2026-12-31 23:00', '2026-12-31T16:00:00Z', '2027-01-01 00:00']
        ]) {
            const {detail} = harness(instant);
            for (const method of ['makeAirInfo', 'makeAirInfoList']) {
                const rows = [observation(latest), observation(earlier)];
                const req = {params: {}, query: {}, arpltnList: rows, arpltnStnList: [rows]};
                detail[method](req, {}, () => {});
                const air = method === 'makeAirInfo' ? req.airInfo : req.airInfoList[0];
                const hourly = Array.from(air.pollutants.pm10.hourly);
                assert.equal(hourly.length, 25);
                assert.equal(new Set(hourly.map(x => x.date)).size, 25);
                assert.equal(hourly[24].date, normalized);
                for (let i = 1; i < hourly.length; i++) {
                    const epoch = s => Date.parse(s.replace(' ', 'T') + ':00+09:00');
                    assert.equal(epoch(hourly[i].date) - epoch(hourly[i - 1].date), 3600000);
                }
                assert.deepEqual(hourly.filter(x => x.val !== undefined).map(x => [x.date, x.val]),
                    [[earlier, 20], [normalized, 20]], method + ': ' + latest);
            }
        }
    });

    test('getKeco asynchronous error without arpltnObj calls next once', async () => {
        const {keco, town} = harness('2026-09-29T05:00:00Z');
        town._getTownInfo = (r, c, t, cb) => setImmediate(() => cb(null, {gCoord: {lat: 37.5665, lon: 126.978}}));
        keco.getArpLtnInfo = (info, date, cb) => setImmediate(() => cb(new Error('synthetic DB failure')));
        let count = 0;
        const req = {params: {}, current: {}};
        await new Promise(resolve => town.getKeco(req, {}, () => { count++; setImmediate(resolve); }));
        assert.equal(count, 1);
        assert.equal(req.current.arpltn, undefined);
    });
}
