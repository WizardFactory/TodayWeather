import type { Call } from '../schema.js';
import type { WeatherAssistantDependencies } from '../service.js';
import { isSafeDetailUrl } from '../validation.js';
import { formatWeatherResult } from './format.js';
import { presentationUnits } from './preferences.js';
import type { PresentationPreferences } from './preferences.js';

export { presentationCatalogs } from './catalog.js';
export { formatWeatherResult } from './format.js';
export { resolvePresentationPreferences } from './preferences.js';
export type { PresentationPreferences } from './preferences.js';

export interface PresentationTarget {
  lat: number;
  lon: number;
  country?: string;
  private: boolean;
  slug?: string;
}

interface Point {
  lat: number;
  lon: number;
}

export interface PresentationOptions<TrustedContext> {
  /** The real WebApp public-city catalog supplied by the adapter. */
  catalog: readonly (Point & { id: string })[];
  /** Verify an exact point against trusted public-landmark data. */
  approvedPublicPoint?: (point: Readonly<Point>, context: TrustedContext | undefined) => boolean;
  preferences?: (context: TrustedContext | undefined) => PresentationPreferences;
}

const origin = 'https://link.todayweather.ai';
const slugPattern = /^[a-z0-9-]{1,64}$/;

function validPoint(point: Point) {
  return Number.isFinite(point.lat) && Math.abs(point.lat) <= 90 &&
    Number.isFinite(point.lon) && Math.abs(point.lon) <= 180;
}

function previewView(call: Readonly<Call>) {
  switch (call.name) {
    case 'get_weather':
      return call.arguments.view === 'life' ? undefined : call.arguments.view === 'daily' ? 'daily' : 'hourly';
    case 'get_air_quality':
      return 'air';
    case 'resolve_location':
    case 'get_precipitation':
      return 'hourly';
    case 'get_activity_advice':
    case 'compare_locations':
      return undefined;
  }
}

function coordinate(value: number) {
  return Math.round(value * 1000) / 1000;
}

/** Compose the production presentation hooks into createWeatherAssistant. */
export function createPresentation<TrustedContext = unknown>(options: PresentationOptions<TrustedContext>): Pick<
  WeatherAssistantDependencies<TrustedContext, PresentationTarget>, 'format' | 'detailUrl' | 'unitsFor'
> {
  const catalog = new Map(options.catalog.map(({ id, lat, lon }) => [id, { lat, lon }]));

  return {
    format: formatWeatherResult,
    unitsFor: (explicit, context) => presentationUnits(explicit, options.preferences?.(context)),
    detailUrl(call, location, context) {
      const target = location.target;
      const view = previewView(call);
      if (!view || !target || target.private !== false || !validPoint(target) || location.site.resolution !== 'exact') return;
      const pollutant = call.name === 'get_air_quality' && call.arguments.pollutant !== 'aqi'
        ? call.arguments.pollutant : undefined;
      const point = { lat: target.lat, lon: target.lon };
      if (target.slug !== undefined) {
        const city = catalog.get(target.slug);
        if (!slugPattern.test(target.slug) || !city || point.lat !== city.lat || point.lon !== city.lon) return;
        const base = origin + (view === 'air' ? '/air/' : '/place/') + target.slug;
        const url = base + (view === 'daily' ? '?view=daily' : pollutant ? '?pollutant=' + pollutant : '');
        return isSafeDetailUrl(url) ? { url } : undefined;
      }
      if (options.approvedPublicPoint?.(point, context) !== true) return;
      const url = origin + '/loc?lat=' + coordinate(point.lat) + '&lon=' + coordinate(point.lon) +
        (view !== 'hourly' ? '&view=' + view : '') + (pollutant ? '&pollutant=' + pollutant : '');
      return isSafeDetailUrl(url, url) ? { url, approvedPublicPointUrl: url } : undefined;
    },
  };
}
