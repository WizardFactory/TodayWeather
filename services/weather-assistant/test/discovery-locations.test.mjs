import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createLocationAdapter } from '../dist/locations/index.js';
import { googleSnapshot } from '../dist/standalone.js';

const languages = ['en', 'es', 'ja', 'de', 'pt', 'fr', 'ko'];
const context = { callerId: 'fixture', selectionScope: 'fixture', channel: 'assistant' };
const clock = () => '2026-12-31T04:00:00Z';
const names = {
  seoul: ['Seoul', 'Seúl', 'ソウル', 'Seoul', 'Seul', 'Séoul', '서울'],
  busan: ['Busan', 'Busan', '釜山', 'Busan', 'Busan', 'Busan', '부산'],
  tokyo: ['Tokyo', 'Tokio', '東京', 'Tokio', 'Tóquio', 'Tokyo', '도쿄'],
  'paris-disneyland': [
    'Disneyland Paris', 'Disneyland París', 'ディズニーランド・パリ', 'Disneyland Paris',
    'Disneyland de Paris', 'Disneyland Paris', '파리 디즈니랜드',
  ],
  'tokyo-disneyland': [
    'Tokyo Disneyland', 'Tokyo Disneyland', '東京ディズニーランド', 'Tokyo Disneyland',
    'Tokyo Disneyland', 'Tokyo Disneyland', '도쿄 디즈니랜드',
  ],
};
const mcpPlaces = [
  ['paris-disneyland'], ['seoul'], ['seoul'], ['seoul'], ['seoul'], ['seoul', 'busan'],
];
const androidPlaces = [
  ['tokyo-disneyland'], ['seoul'], ['tokyo'], ['seoul'], ['seoul'], ['seoul', 'tokyo'],
];

const androidSource = new URL(
  '../../../android/app/src/assistant/kotlin/net/wizardfactory/todayweather/assistant/WeatherAppFunctions.kt',
  import.meta.url,
);

function adapterWithProvider(search) {
  return createLocationAdapter({
    clock,
    provider: {
      enabled: () => true,
      approval: {
        source: 'Fixture public place service', attribution: 'Fixture source', termsUrl: 'https://provider.example.test/terms',
        expiresAt: '2026-12-31T05:00:00Z', channels: ['assistant', 'native'], languages, requestsPerMinute: 100,
      },
      search,
    },
  });
}

for (const [surface, examples, places] of [
  ['MCP', googleSnapshot.tools.flatMap(({ description }) =>
    [...description.matchAll(/^([a-z]{2}): (.+)$/gm)].map(([, language, prompt]) => [language, prompt])), mcpPlaces],
  ['Android', [...readFileSync(androidSource, 'utf8').matchAll(/^\s+\* - ([a-z]{2}) — (.+)$/gm)]
    .map(([, language, prompt]) => [language, prompt]), androidPlaces],
]) {
  test(surface + ' discovery examples resolve every advertised place locally', async () => {
    const providerCalls = [];
    const adapter = adapterWithProvider(query => {
      providerCalls.push(query);
      return { status: 'ok', places: [] };
    });
    assert.deepEqual(examples.map(([language]) => language), places.flatMap(() => languages));
    for (const [index, [language, prompt]] of examples.entries()) {
      for (const id of places[Math.floor(index / languages.length)]) {
        const name = names[id][index % languages.length];
        assert.ok(prompt.includes(name), prompt + ' / ' + name);
        const result = await adapter.resolve({ name }, language, context);
        assert.equal(result.status, 'ok', language + ': ' + name);
        assert.equal(result.site.id, 'public_place_' + id, language + ': ' + name);
      }
    }
    assert.deepEqual(providerCalls, []);
  });
}

test('alternate city spellings and official names resolve to the same trusted places', async () => {
  const adapter = createLocationAdapter({ clock });
  for (const [name, want] of [
    ['서울특별시', 'seoul'], ['부산광역시', 'busan'], ['Busán', 'busan'], ['プサン', 'busan'],
    ['東京都', 'tokyo'], ['New York City', 'new-york'], ['NYC', 'new-york'],
    ['Nueva York', 'new-york'], ['Nova Iorque', 'new-york'], ['Nova York', 'new-york'],
  ]) {
    const result = await adapter.resolve({ name }, 'en', context);
    assert.equal(result.status, 'ok', name);
    assert.equal(result.site.id, 'public_place_' + want, name);
  }
});

test('private aliases in each language clarify locally in names and locality components', async () => {
  const calls = [];
  const adapter = adapterWithProvider(query => {
    calls.push(query);
    return { status: 'ok', places: [] };
  });
  const privateNames = {
    en: ['office', 'My school', 'ＯＦＦＩＣＥ', 'my  workplace'],
    es: ['casa', 'mi oficina', 'mi escuela', 'mi ubicación'],
    ja: ['事務所', 'オフィス', '学校', '私の学校'],
    de: ['BÜRO', 'mein Büro', 'Schule', 'mein Standort'],
    pt: ['casa', 'meu escritório', 'minha escola', 'localização atual'],
    fr: ['maison', 'mon bureau', 'mon école', 'ma position'],
    ko: ['사무실', '학교', '우리 집', '우리   학교'],
  };
  for (const channel of ['assistant', 'native']) {
    const localContext = { ...context, channel };
    for (const [language, aliases] of Object.entries(privateNames)) {
      for (const alias of aliases) {
        for (const query of [{ name: alias }, { name: 'Seoul', locality: alias },
          { name: 'Seoul', locality: 'Downtown， ' + alias }, { name: 'Seoul', locality: alias + '、Downtown' }]) {
          const result = await adapter.resolve(query, language, localContext);
          assert.equal(calls.length, 0, JSON.stringify({ channel, language, query }));
          assert.deepEqual(result, { status: 'needs_location', reason: 'unknown_name' },
            JSON.stringify({ channel, language, query }));
        }
      }
    }
    assert.equal(calls.length, 0);
  }

  // A proper name that contains a generic term is still an ordinary public query.
  const publicNames = [
    { name: 'École Polytechnique' }, { name: 'Office of Public Records', locality: 'Central Office District' },
    { name: 'Casa de la Música' },
  ];
  for (const query of publicNames) {
    assert.equal((await adapter.resolve(query, 'en', context)).reason, 'unknown_name');
  }
  assert.deepEqual(calls, publicNames);
  const city = await adapter.resolve({ name: 'Seoul', locality: '서울특별시' }, 'en', context);
  assert.equal(city.status, 'ok');
});
