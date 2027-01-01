import type { WeatherAssistantDependencies } from '../service.js';
import type { WeatherTarget } from './types.js';

const terrainSensitive = new Set(['hiking', 'camping', 'outdoors', 'travel', 'golf']);

/** Preserve lowland facts and prevent recommendations that need the requested terrain. */
export function protectTerrainAdvice<Context>(
  readWeather: WeatherAssistantDependencies<Context, WeatherTarget>['readWeather'],
): WeatherAssistantDependencies<Context, WeatherTarget>['readWeather'] {
  return async (request, context) => {
    const bundle = await readWeather(request, context);
    const { query, site } = request;
    const activity = query.name === 'get_activity_advice' ? query.arguments.activity
      : query.name === 'compare_locations' ? query.arguments.criterion : undefined;
    if (site.resolution === 'exact' || !activity || !terrainSensitive.has(activity) ||
      bundle.gaps?.some(gap => gap.reason === 'unsuitable_terrain' && gap.essential !== false)) return bundle;
    return { ...bundle, gaps: [...bundle.gaps ?? [], { site: site.id, reason: 'unsuitable_terrain' }] };
  };
}
