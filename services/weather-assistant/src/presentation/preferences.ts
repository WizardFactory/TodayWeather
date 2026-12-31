import type { Language, Units } from '../schema.js';
import { presentationCatalogs } from './catalog.js';

export interface PresentationPreferences {
  region?: string;
  savedUnits?: Units;
}

const international = {
  temperature: 'C', precipitation: 'mm', speed: 'm/s', air: 'airnow',
} satisfies Required<Units>;
const regional: ReadonlyMap<string, Partial<Units>> = new Map([
  ['KR', { air: 'airkorea' }],
  ['US', { temperature: 'F', precipitation: 'in', speed: 'mph' }],
  ['GB', { speed: 'mph' }],
]);
const kilometersPerHour = new Set([
  'DE', 'CA', 'AU', 'FR', 'BR', 'ES', 'MX', 'CH', 'AT', 'BE',
  'IE', 'NZ', 'PT', 'AR', 'CL', 'CO', 'UY',
]);

export function presentationUnits(
  explicit?: Units, { region, savedUnits }: PresentationPreferences = {},
): Required<Units> {
  const country = region?.toUpperCase() ?? '';
  const defaults = regional.get(country) ?? (kilometersPerHour.has(country) ? { speed: 'km/h' } : {});
  return { ...international, ...defaults, ...savedUnits, ...explicit };
}

/** Choose a supported UI language and a device region independently. */
export function resolvePresentationPreferences(
  tags: readonly string[],
  savedUnits?: Units,
  explicit?: Units,
  deviceRegion?: string,
): { language: Language; region: string | undefined; units: Required<Units> } {
  const locales = tags.flatMap(tag => {
    try {
      return [new Intl.Locale(tag.replaceAll('_', '-'))];
    } catch {
      return [];
    }
  });
  const language = (locales.find(locale => Object.hasOwn(presentationCatalogs, locale.language))?.language ?? 'en') as Language;
  const region = deviceRegion && /^[A-Z]{2}$/i.test(deviceRegion)
    ? deviceRegion.toUpperCase()
    : locales.find(locale => locale.region)?.region ?? (language === 'ko' ? 'KR' : language === 'ja' ? 'JP' : undefined);
  return {
    language, region,
    units: presentationUnits(explicit, { ...(region && { region }), ...(savedUnits && { savedUnits }) }),
  };
}
