import assert from 'node:assert/strict';
import test from 'node:test';
import { formatWeatherResult } from '../dist/index.js';

const site = {
  id: 'seoul', inputIndex: 0, label: 'Seoul', zone: 'Asia/Seoul', resolution: 'exact',
  window: {
    zone: 'Asia/Seoul', from: '2026-12-31T04:10:00Z', until: '2026-12-31T04:10:00.001Z',
    localDate: '2026-12-31', endLocalDate: '2026-12-31',
  },
};

test('text numbers actual choices and distinguishes input groups', () => {
  const choices = [
    { inputIndex: 0, label: 'Park A' }, { inputIndex: 0, label: 'Park B' },
    { inputIndex: 1, label: 'Park C' },
  ];
  const text = formatWeatherResult({ language: 'en', status: 'needs_location', choices }, { placeCount: 2 });
  assert.match(text, /Location 1.*Options · 1 · Park A.*Options · 2 · Park B.*Location 2.*Options · 3 · Park C/);
});

test('current Korean text localizes the sky, shows one request time and prioritizes measurements', () => {
  const fact = {
    site: 'seoul', basis: 'observed', source: 'KMA', credit: 'Korea Meteorological Administration',
    from: '2026-12-31T04:00:00Z', until: '2026-12-31T04:00:00Z', metric: 'sky', value: 'clear', unit: 'category',
  };
  const text = formatWeatherResult({
    language: 'ko', status: 'partial', places: [site], facts: [fact, { ...fact, metric: 'temperature', value: 2, unit: 'C' }],
    gaps: [
      { site: 'seoul', field: 'uv', reason: 'unknown_issue' },
      { site: 'seoul', field: 'uv', reason: 'unknown_issue', from: site.window.from, until: '2026-12-31T05:00:00Z' },
    ],
  }, { current: true });
  assert.doesNotMatch(text, /clear|\.001|undefined/);
  assert.match(text, /맑음/);
  assert.match(text, /온도|기온/);
  assert.match(text, /Korea Meteorological Administration/);
  assert.match(text, /2026-12-31.*14:00/);
  assert.equal(text.match(/자외선 지수/g)?.length, 1);
  assert.ok(text.indexOf('2 °C') < text.indexOf('자외선 지수'));
});
