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

test('pollen text uses the answer language and never displays unknown or malformed codes', () => {
  const base = {
    site: site.id, metric: 'pollen', unit: 'category', basis: 'forecast', source: 'Fixture',
    from: '2026-12-31T00:00:00Z', until: '2027-01-01T00:00:00Z',
  };
  for (const [value, expected] of [
    ['kma_oak_grade_2', 'Carvalho: Alto'],
    ['type_TREE_index_3', 'Árvores: Moderado'],
    ['plant_NOT_LISTED_index_1', 'Pólen: Muito baixo'],
    ['plant_OAK_index_6', 'Leitura indisponível'],
  ]) {
    const text = formatWeatherResult({ language: 'pt', status: 'ok', places: [site], facts: [{ ...base, value }] });
    assert.ok(text.includes(expected), text);
    assert.ok(!text.includes(value), text);
  }
});

test('Japanese cedar and cypress pollen have distinct names in all seven languages', () => {
  const readings = {
    en: ['Japanese cedar: Low', 'Japanese cypress: Moderate'],
    es: ['Cedro japonés: Bajo', 'Ciprés japonés: Moderado'],
    ja: ['スギ: 少ない', 'ヒノキ: 普通'],
    de: ['Japanische Sicheltanne: Niedrig', 'Hinoki-Scheinzypresse: Mäßig'],
    pt: ['Cedro-japonês: Baixo', 'Cipreste-japonês: Moderado'],
    fr: ['Cèdre du Japon: Faible', 'Cyprès du Japon: Modéré'],
    ko: ['삼나무: 낮음', '편백나무: 보통'],
  };
  const facts = ['plant_JAPANESE_CEDAR_index_2', 'plant_JAPANESE_CYPRESS_index_3'].map(value => ({
    site: site.id, metric: 'pollen', unit: 'category', basis: 'forecast', source: 'Fixture',
    from: '2026-12-31T00:00:00Z', until: '2027-01-01T00:00:00Z', value,
  }));
  for (const [language, names] of Object.entries(readings)) {
    const text = formatWeatherResult({ language, status: 'ok', places: [site], facts });
    for (const reading of names) assert.ok(text.includes(reading), `${language}: ${text}`);
  }
});

test('Portuguese pollutant text uses Brazilian names', () => {
  const base = {
    site: site.id, unit: 'ppb', basis: 'observed', source: 'Fixture', value: 1,
    from: '2026-12-31T04:00:00Z', until: '2026-12-31T04:00:00Z',
  };
  const text = formatWeatherResult({
    language: 'pt', status: 'ok', places: [site],
    facts: ['o3', 'no2', 'so2', 'co'].map(metric => ({ ...base, metric })),
  });
  for (const label of ['Ozônio', 'Dióxido de nitrogênio', 'Dióxido de enxofre', 'Monóxido de carbono']) {
    assert.ok(text.includes(label), text);
  }
});

test('long pollen answers preserve the summary budget in every language', () => {
  const facts = Array.from({ length: 30 }, (_, index) => ({
    site: site.id, metric: 'pollen', unit: 'category', basis: 'forecast', source: 'Fixture',
    from: new Date(Date.UTC(2027, 0, 1 + index)).toISOString(),
    until: new Date(Date.UTC(2027, 0, 2 + index)).toISOString(),
    value: 'plant_CYPRESS_PINE_index_5',
  }));
  for (const language of ['de', 'en', 'es', 'fr', 'ja', 'ko', 'pt']) {
    const text = formatWeatherResult({ language, status: 'ok', places: [site], facts });
    assert.ok(text.length <= 2048, language);
    assert.doesNotMatch(text, /plant_CYPRESS_PINE_index_5/, language);
  }
});
