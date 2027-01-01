import { createLocationAdapter, protectTerrainAdvice } from '../locations/index.js';
import { builtInCatalog } from '../locations/catalog.js';
import type { LocationAdapterOptions, TrustedLocationContext, WeatherTarget } from '../locations/types.js';
import { createDecisionEvaluator, createTimeResolver } from '../policy/index.js';
import type { PolicyApproval, TimeResolverOptions } from '../policy/index.js';
import { createPresentation } from '../presentation/index.js';
import type { PresentationOptions, PresentationPreferences } from '../presentation/index.js';
import { createWeatherAssistant } from '../service.js';
import { createWeatherReader, WEATHER_API_ORIGIN } from '../weather/index.js';
import type { WeatherFetch, WeatherReaderOptions } from '../weather/index.js';
import { integer, minuteBudget } from './limits.js';

export interface CompositionOptions<Evidence> {
  clock?: () => string;
  locations?: Omit<LocationAdapterOptions<Evidence>, 'clock'>;
  /** Source rights and the transport must both be supplied by the operator. */
  weather?: Omit<WeatherReaderOptions, 'clock' | 'fetch'> & { enabled: () => boolean; fetch: WeatherFetch };
  time?: TimeResolverOptions<ExecutionContext<Evidence>>;
  approvedPublicPoint?: PresentationOptions<TrustedLocationContext<Evidence>>['approvedPublicPoint'];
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

const maxPauseSeconds = 60;
const httpDate = /^(?:[A-Z][a-z]{2}, \d{2} [A-Z][a-z]{2} \d{4}|[A-Z][a-z]+, \d{2}-[A-Z][a-z]{2}-\d{2}) \d{2}:\d{2}:\d{2} GMT$/;
const asctimeDate = /^[A-Z][a-z]{2} [A-Z][a-z]{2} [ \d]\d \d{2}:\d{2}:\d{2} \d{4}$/;

function retryDelayMs(header: string | null, clock: () => string) {
  if (!header) return maxPauseSeconds * 1000;
  const deadline = httpDate.test(header) ? header : asctimeDate.test(header) ? header + ' GMT' : undefined;
  const seconds = /^\d+$/.test(header) ? Number(header)
    : deadline ? (Date.parse(deadline) - Date.parse(clock())) / 1000 : NaN;
  return (Number.isNaN(seconds) ? maxPauseSeconds : Math.min(maxPauseSeconds, Math.max(1, seconds))) * 1000;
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
  const pausedUntil = new Map<string, number>();

  function readerFor(caller: string, signal: AbortSignal, active: () => boolean) {
    let attempts = 0;
    const fetcher: WeatherReaderOptions['fetch'] = async (url, init, { endpoint, country }) => {
      if (!allowedWeatherUrl(url) || !weather || signal.aborted || !active() ||
        weather.enabled() !== true) return new Response(null, { status: 403 });
      const bucket = endpoint || (country === 'KR' ? 'KR' : country ? 'other' : 'unknown');
      if (performance.now() < (pausedUntil.get(bucket) ?? 0)) return new Response(null, { status: 429 });
      if (upstreamPending >= 16 || attempts >= 25 || !callerBudget(caller) || !globalBudget('weather')) {
        return new Response(null, { status: 429 });
      }
      attempts++;
      upstreamPending++;
      try {
        const reply = await weather.fetch(url, { ...init, signal: AbortSignal.any([init.signal, signal]) });
        const retryAfter = reply.headers.get('retry-after');
        if (reply.status === 429 || (reply.status === 503 && retryAfter !== null)) {
          const deadline = performance.now() + retryDelayMs(retryAfter, clock);
          pausedUntil.set(bucket, Math.max(pausedUntil.get(bucket) ?? 0, deadline));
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
    ...(options.approvedPublicPoint && { approvedPublicPoint: options.approvedPublicPoint }),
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
