// Run after building services/weather-assistant. --check verifies the bundled snapshots.
import { readFileSync, writeFileSync } from 'node:fs';
import { builtInCatalog } from '../../services/weather-assistant/dist/locations/catalog.js';
import { presentationCatalogs } from '../../services/weather-assistant/dist/presentation/catalog.js';

const assets = new URL('../Core/Sources/TWDomain/Assistant/AssistantAssets/', import.meta.url);
const policy = new URL('../../services/weather-assistant/src/policy/policy-v1.json', import.meta.url);
const entries = {
  'places.json': JSON.stringify(builtInCatalog) + '\n',
  'phrases.json': JSON.stringify(presentationCatalogs) + '\n',
  'policy-v1.json': readFileSync(policy, 'utf8'),
};
for (const [name, content] of Object.entries(entries)) {
  const destination = new URL(name, assets);
  if (process.argv.includes('--check')) {
    if (readFileSync(destination, 'utf8') !== content) throw new Error(`Outdated assistant asset: ${name}`);
  } else {
    writeFileSync(destination, content);
  }
}
