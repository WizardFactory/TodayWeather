import assert from 'node:assert/strict';
import test from 'node:test';
import { createLocationAdapter } from '../dist/locations/index.js';

const clock = () => '2026-04-15T04:00:00Z';
const context = { callerId: 'catalog_test', selectionScope: 'disneyland_trip', channel: 'assistant' };

const parks = [
  { locality: 'Urayasu, Chiba', country: 'JP', zone: 'Asia/Tokyo', lat: 35.632777777778, lon: 139.88055555556 },
  { locality: 'Anaheim, California', country: 'US', zone: 'America/Los_Angeles', lat: 33.809, lon: -117.919 },
  { locality: 'Chessy, Île-de-France', country: 'FR', zone: 'Europe/Paris', lat: 48.872608, lon: 2.776747 },
  { locality: 'Hong Kong', country: 'HK', zone: 'Asia/Hong_Kong', lat: 22.313333333333, lon: 114.04333333333 },
  { locality: 'Shanghai', country: 'CN', zone: 'Asia/Shanghai', lat: 31.144, lon: 121.657 },
];

test('unqualified Disneyland offers all five park choices and each selection uses its own point and zone', async () => {
  const adapter = createLocationAdapter({ clock });
  const result = await adapter.resolve({ name: 'Disneyland' }, 'en', context);
  assert.equal(result.status, 'needs_location');
  assert.equal(result.reason, 'ambiguous');
  assert.equal(result.choices.length, parks.length);
  for (const { locality, country, zone, lat, lon } of parks) {
    const choice = result.choices.find(item => item.locality === locality);
    assert.equal(choice?.country, country);
    const match = await adapter.resolve({ ref: choice.ref }, 'en', context);
    assert.equal(match.site.zone, zone);
    assert.deepEqual(match.target, { lat, lon, country, private: false });
    assert.equal(match.publicPreview, undefined);
  }
});

test('Tokyo context resolves the Urayasu park across the seven supported languages', async () => {
  const adapter = createLocationAdapter({ clock });
  for (const [language, name, locality, label] of [
    ['en', 'Disneyland', 'Tokyo', 'Tokyo Disneyland'],
    ['es', 'Disneyland', 'Tokio', 'Tokyo Disneyland'],
    ['ja', 'ディズニーランド', '千葉県浦安市', '東京ディズニーランド'],
    ['de', 'Disneyland', 'Tokio', 'Tokyo Disneyland'],
    ['pt', 'Disneyland', 'Tóquio', 'Tokyo Disneyland'],
    ['fr', 'Disneyland', 'Urayasu, Chiba', 'Tokyo Disneyland'],
    ['ko', '디즈니랜드', '도쿄', '도쿄 디즈니랜드'],
  ]) {
    const loose = await adapter.resolve({ name }, language, context);
    assert.equal(loose.choices?.length, 5, language);
    const match = await adapter.resolve({ name, locality }, language, context);
    assert.equal(match.status, 'ok', language);
    assert.equal(match.site.label, label, language);
    assert.equal(match.target.lon, 139.88055555556, language);
  }
});

test('a park catalog entry cannot authorize an explicit private share', async () => {
  const adapter = createLocationAdapter({ clock });
  const { lat, lon } = parks[0];
  const result = await adapter.resolve({ lat, lon, origin: 'explicit_share' }, 'en', context);
  assert.equal(result.status, 'permission_required');
  assert.equal(result.target, undefined);
});
