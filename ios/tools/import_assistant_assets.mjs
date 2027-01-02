// Run after building services/weather-assistant. --check verifies the bundled snapshots.
import { readFileSync, writeFileSync } from 'node:fs';
import { builtInCatalog } from '../../services/weather-assistant/dist/locations/catalog.js';
import { presentationCatalogs } from '../../services/weather-assistant/dist/presentation/catalog.js';

const assets = new URL('../Core/Sources/TWDomain/Assistant/AssistantAssets/', import.meta.url);
const policy = new URL('../../services/weather-assistant/src/policy/policy-v1.json', import.meta.url);
const kotlin = new URL('../../android/assistant-domain/src/main/resources/tw-assistant/', import.meta.url);
const phrases = JSON.stringify(presentationCatalogs) + '\n';
const entries = [
  [new URL('places.json', assets), JSON.stringify(builtInCatalog) + '\n'],
  [new URL('phrases.json', assets), phrases],
  [new URL('phrases.json', kotlin), phrases],
  [new URL('policy-v1.json', assets), readFileSync(policy, 'utf8')],
];
for (const [destination, content] of entries) {
  if (process.argv.includes('--check')) {
    if (readFileSync(destination, 'utf8') !== content) throw new Error(`Outdated assistant asset: ${destination.pathname}`);
  } else {
    writeFileSync(destination, content);
  }
}
