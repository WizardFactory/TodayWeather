import { createLocationAdapter, protectTerrainAdvice } from '../locations/index.js';
import { builtInCatalog } from '../locations/catalog.js';
import type { LocationAdapterOptions, TrustedLocationContext, WeatherTarget } from '../locations/types.js';
import { createDecisionEvaluator, createTimeResolver } from '../policy/index.js';
import type { PolicyApproval, TimeResolverOptions } from '../policy/index.js';
import { createPresentation } from '../presentation/index.js';
import type { PresentationPreferences } from '../presentation/index.js';
import { createWeatherAssistant } from '../service.js';
import { createWeatherReader, WEATHER_API_ORIGIN } from '../weather/index.js';
import type { WeatherFetch, WeatherReaderOptions } from '../weather/index.js';
import { integer, minuteBudget } from './limits.js';

export interface CompositionOptions<Evidence> {
  clock?: () => string;
  locations?: Omit<LocationAdapterOptions<Evidence>, 'clock'>;
  /** Source rights and the transport must both be supplied by the operator. */
  weather?: Omit<WeatherReaderOptions, 'clock'> & { enabled: () => boolean };
  time?: TimeResolverOptions<ExecutionContext<Evidence>>;
  /** This policy revision contains conformance thresholds. Available only to fixture runners. */
  fixturePolicy?: PolicyApproval;
  mode?: 'fixture';
  upstreamRequestsPerMinute?: number;
  upstreamPerCallerPerMinute?: number;
}

export interface ExecutionContext<Evidence> extends TrustedLocationContext<Evidence> {
  preferences?: PresentationPreferences;
  active: () => boolean;
  signal: AbortSignal;
  read: ReturnType<typeof createWeatherReader>;
}

function allowedWeatherUrl(value: string) {
  const url = new URL(value);
  return url.origin === WEATHER_API_ORIGIN && !url.username && !url.password && !url.hash &&
    /^\/weather\/v000903\/coord\/-?\d+(?:\.\d+)?,-?\d+(?:\.\d+)?(?:\/(?:air-forecast|pollen-forecast|warnings))?$/.test(url.pathname);
}

export function composeWeather<Evidence>(options: CompositionOptions<Evidence>) {
  const clock = options.clock ?? (() => new Date().toISOString());
  const catalog = options.locations?.catalog ?? builtInCatalog;
  const locations = createLocationAdapter({ ...options.locations, clock });
  const decide = createDecisionEvaluator(options.mode === 'fixture' && options.fixturePolicy
    ? { approval: options.fixturePolicy } : {});
  const weather = options.weather;
  const globalBudget = minuteBudget(integer(options.upstreamRequestsPerMinute ?? 120, 600));
  const callerBudget = minuteBudget(integer(options.upstreamPerCallerPerMinute ?? 30, 120));
  let upstreamPending = 0;
  let pausedUntil = 0;

  function readerFor(caller: string, signal: AbortSignal, active: () => boolean) {
    let attempts = 0;
    const fetcher: WeatherFetch = async (url, init) => {
      if (!allowedWeatherUrl(url) || !weather || signal.aborted || !active() ||
        weather.enabled() !== true) return new Response(null, { status: 403 });
      if (performance.now() < pausedUntil) return new Response(null, { status: 429 });
      if (upstreamPending >= 16 || attempts >= 25 || !callerBudget(caller) || !globalBudget('weather')) {
        return new Response(null, { status: 429 });
      }
      attempts++;
      upstreamPending++;
      try {
        const reply = await weather.fetch(url, { ...init, signal: AbortSignal.any([init.signal, signal]) });
        if (reply.status === 429 || reply.status === 503 && reply.headers.has('retry-after')) {
          const header = reply.headers.get('retry-after');
          const parsed = header && /^\d+$/.test(header) ? Number(header) * 1000 : Date.parse(header ?? '') - Date.now();
          const delay = Number.isFinite(parsed) ? Math.max(1_000, Number(parsed)) : 60_000;
          pausedUntil = Math.max(pausedUntil, performance.now() + delay);
        }
        return reply;
      } finally {
        upstreamPending--;
      }
    };
    const enabled = weather?.enabled() === true;
    return createWeatherReader({
      clock, fetch: fetcher,
      ...(enabled && weather?.approvals && { approvals: weather.approvals }),
      ...(weather?.timeoutMs !== undefined && { timeoutMs: weather.timeoutMs }),
    });
  }

  const presentation = createPresentation<ExecutionContext<Evidence>>({
    catalog: catalog.flatMap(({ slug, lat, lon }) => slug ? [{ id: slug, lat, lon }] : []),
    preferences: context => context?.preferences ?? {},
  });
  const assistant = createWeatherAssistant<ExecutionContext<Evidence>, WeatherTarget>({
    clock,
    resolve: (place, language, context) => locations.resolve(place, language, context),
    authorizePoint: (point, context, at) => locations.authorizePoint(point, context, at),
    resolveTime: createTimeResolver(options.time),
    readWeather: protectTerrainAdvice((request, context) => context?.active() && !context.signal.aborted
      ? context.read(request)
      : { gaps: [{ reason: 'approval_missing', site: request.site.id }] }),
    decide,
    ...presentation,
  });

  return { assistant, locations, readerFor, clock };
}
