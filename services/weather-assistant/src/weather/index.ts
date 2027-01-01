import { setTimeout as delay } from 'node:timers/promises';
import { compareInstant, validZone } from '../instants.js';
import { pollutants, precipitationMetrics } from '../schema.js';
import type { Activity, FactMetric } from '../schema.js';
import type { EvidenceBundle } from '../evidence.js';
import { airForecastWindow, hasAirCoverageGap, isAirPollutant } from '../validation.js';
import { Evidence, pointMatches, record, stamp } from './evidence.js';
import type { Request, SourceApprovals, WeatherSource, WeatherTarget, Wire } from './evidence.js';
import { readPrimary, readUnits } from './primary.js';
import {
  airForecastSources, pollenForecastSources, readAirForecast, readBaseAir, readPollenForecast,
  readWarnings, warningSource,
} from './supplemental.js';

export type { SourceApproval, SourceApprovals, WeatherSource, WeatherTarget } from './evidence.js';

export const WEATHER_API_ORIGIN = 'https://todayweather.wizardfactory.net';

export interface WeatherFetchInit {
  method: 'GET';
  headers: Record<string, string>;
  cache: 'no-store';
  redirect: 'error';
  credentials: 'omit';
  signal: AbortSignal;
}

export type WeatherFetch = (url: string, init: WeatherFetchInit) => Promise<Response>;

export interface WeatherReaderOptions {
  fetch: (url: string, init: WeatherFetchInit, scope: Readonly<WeatherFetchScope>) => Promise<Response>;
  clock: () => string;
  approvals?: SourceApprovals;
  timeoutMs?: number;
}

type Failure = { reason: 'offline' | 'provider_unavailable' | 'budget'; retryable?: boolean };
type Reply = { wire: Wire } | Failure;
type Endpoint = '' | '/air-forecast' | '/pollen-forecast' | '/warnings';
interface WeatherFetchScope {
  endpoint: Endpoint;
  country: string | undefined;
}

const airMetrics = [...pollutants, 'air_grade'] as const;
const weatherMetrics = ['temperature', 'feels_like', 'wind', 'sky', 'uv', 'warning', ...precipitationMetrics] as const;
const lifeMetrics = ['uv', 'pollen', 'food_safety'] as const;
const maxBodyBytes = 4 * 1024 * 1024;
const maxInFlight = 32;

function activityMetrics(activity: Activity): FactMetric[] {
  if (activity === 'umbrella') return ['precipitation_type'];
  if (activity === 'clothing') return ['feels_like', 'wind'];
  return ['temperature', 'feels_like', 'wind', 'precipitation_type', 'warning'];
}

function metricsFor({ query }: Request): FactMetric[] {
  switch (query.name) {
    case 'get_weather': {
      const { metrics, view } = query.arguments;
      if (metrics) return metrics.flatMap<FactMetric>(metric => metric === 'precipitation'
        ? [...precipitationMetrics] : metric === 'yesterday_delta' ? [metric, 'temperature'] : [metric]);
      if (view === 'life') return [...lifeMetrics];
      if (view === 'daily') return ['temperature', 'uv'];
      return [...weatherMetrics];
    }
    case 'get_precipitation': return [...precipitationMetrics, 'warning'];
    case 'get_air_quality': return [query.arguments.pollutant, 'air_grade'];
    case 'get_activity_advice': return activityMetrics(query.arguments.activity);
    case 'compare_locations': {
      const { criterion } = query.arguments;
      if (criterion === 'temperature') return ['temperature'];
      if (criterion === 'precipitation') return [...precipitationMetrics, 'warning'];
      if (criterion === 'air_quality') return ['aqi', 'air_grade'];
      return activityMetrics(criterion);
    }
  }
}

function targetValid(target: WeatherTarget | undefined): target is WeatherTarget {
  return !!target && typeof target.lat === 'number' && Math.abs(target.lat) <= 90 &&
    typeof target.lon === 'number' && Math.abs(target.lon) <= 180 &&
    typeof target.private === 'boolean' && (target.country === undefined || /^[A-Z]{2}$/.test(target.country));
}

function readUrl(target: WeatherTarget, endpoint: Endpoint, units: ReturnType<typeof readUnits>): string {
  const url = new URL(`/weather/v000903/coord/${target.lat},${target.lon}${endpoint}`, WEATHER_API_ORIGIN);
  if (!endpoint) url.search = new URLSearchParams({ ...units, pressureUnit: 'hPa', distanceUnit: 'km' }).toString();
  return url.href;
}

async function parseBody(response: Response): Promise<Wire> {
  const declared = response.headers.get('content-length');
  if (declared !== null && Number(declared) > maxBodyBytes) {
    void response.body?.cancel().catch(() => undefined);
    throw new Error('Weather response too large');
  }
  if (!response.body) throw new Error('Missing weather response');
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let bytes = 0;
  let json = '';
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > maxBodyBytes) {
        void reader.cancel().catch(() => undefined);
        throw new Error('Weather response too large');
      }
      json += decoder.decode(chunk.value, { stream: true });
    }
    const value = record(JSON.parse(json + decoder.decode()));
    if (!Object.keys(value).length) throw new Error('Empty weather response');
    return value;
  } finally {
    reader.releaseLock();
  }
}

function transport(options: WeatherReaderOptions) {
  const inFlight = new Map<string, Promise<Reply>>();
  const requestedTimeout = options.timeoutMs ?? 1_500;
  if (!Number.isFinite(requestedTimeout)) throw new Error('Invalid weather timeout');
  const timeout = Math.min(5_000, Math.max(1, Math.floor(requestedTimeout)));

  async function perform(url: string, language: string, scope: WeatherFetchScope): Promise<Reply> {
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<Failure>(resolve => {
      timer = setTimeout(() => {
        resolve({ reason: 'offline' });
        abort.abort();
      }, timeout);
    });
    const operation = async (): Promise<Reply> => {
      let response: Response;
      try {
        response = await options.fetch(url, {
          method: 'GET', headers: { Accept: 'application/json', 'Accept-Language': language, 'Cache-Control': 'no-store' },
          cache: 'no-store', redirect: 'error', credentials: 'omit', signal: abort.signal,
        }, scope);
      } catch {
        return { reason: 'offline', retryable: !abort.signal.aborted };
      }

      if (abort.signal.aborted || response.redirected || (response.url && response.url !== url) || !response.ok) {
        void response.body?.cancel().catch(() => undefined);
        return { reason: response.status === 429 ? 'budget' : 'provider_unavailable', retryable: !abort.signal.aborted && !response.redirected &&
          (!response.url || response.url === url) && [502, 503, 504].includes(response.status) &&
          !(response.status === 503 && response.headers.has('retry-after')) };
      }
      try {
        return { wire: await parseBody(response) };
      } catch {
        return { reason: 'provider_unavailable' };
      }
    };
    try {
      return await Promise.race([operation(), deadline]);
    } finally {
      clearTimeout(timer);
    }
  }

  return function read(url: string, language: string, scope: WeatherFetchScope): Promise<Reply> {
    const key = (scope.country ?? '') + '\n' + language + '\n' + url;
    const existing = inFlight.get(key);
    if (existing) return existing;
    if (inFlight.size >= maxInFlight) return Promise.resolve({ reason: 'budget' });
    const pending = perform(url, language, scope).then(async reply => {
      if (scope.endpoint || !('retryable' in reply) || !reply.retryable) return reply;
      await delay(100);
      return perform(url, language, scope);
    }).finally(() => { inFlight.delete(key); });
    inFlight.set(key, pending);
    return pending;
  };
}

function verifyPlace(raw: Wire, target: WeatherTarget): raw is Wire & { source: 'KMA' | 'VC' } {
  if (raw.source !== 'KMA' && raw.source !== 'VC') return false;
  if (!pointMatches(raw.location, target, true)) return false;
  const observedCountry = raw.country ?? record(raw.location).country;
  if (target.country && observedCountry != null && target.country !== observedCountry) return false;
  return raw.source !== 'KMA' || !target.country || target.country === 'KR';
}

function worldZone(raw: Wire, siteZone: string) {
  const id = record(raw.timezone).timezoneId;
  if (id === undefined) return 'absent';
  if (typeof id !== 'string' || !validZone(id)) return 'unknown_zone';
  const canonical = (zone: string) => new Intl.DateTimeFormat('en', { timeZone: zone }).resolvedOptions().timeZone;
  return canonical(id) === canonical(siteZone) ? 'matching' : 'coverage_mismatch';
}

function missing(e: Evidence) {
  const query = e.request.query;
  const futureAir = airForecastWindow(query.arguments.time, e.window, e.at);
  const semanticOnly = new Set<FactMetric>(['air_grade', 'ranked_summary', 'yesterday_delta']);
  for (const metric of e.metrics) {
    if (futureAir && isAirPollutant(metric)) {
      if (!e.facts.some(fact => fact.metric === metric && fact.basis === 'forecast') &&
        !hasAirCoverageGap(e.gaps, e.request.site.id, metric, futureAir)) e.gap('missing_field', metric);
      continue;
    }
    if (semanticOnly.has(metric) || e.facts.some(fact => fact.metric === metric) ||
      e.gaps.some(gap => gap.field === metric)) continue;
    e.gap('missing_field', metric, undefined, metric === 'warning' ? false : undefined);
  }
  if (query.name !== 'get_weather' || (query.arguments.view !== 'daily' && query.arguments.view !== 'life')) return;
  // The range belongs to the resolved request, including after local midnight.
  // Report uncovered spans for each requested daily metric independently.
  for (const metric of e.metrics) {
    const periods = e.facts.filter(fact => fact.metric === metric && fact.coverage === 'aggregate')
      .sort((a, b) => compareInstant(a.from, b.from));
    if (!periods.length) continue;
    let cursor = e.window.from;
    for (const fact of periods) {
      if (compareInstant(cursor, fact.from) < 0) e.gap('gap', metric, { from: cursor, until: fact.from });
      if (compareInstant(cursor, fact.until) < 0) cursor = fact.until;
    }
    if (compareInstant(cursor, e.window.until) < 0) e.gap('gap', metric, { from: cursor, until: e.window.until });
  }
}

/** The returned function implements WeatherAssistantDependencies.readWeather. */
export function createWeatherReader(options: WeatherReaderOptions) {
  const read = transport(options);
  const approvals: SourceApprovals = Object.fromEntries(Object.entries(options.approvals ?? {})
    .map(([source, approval]) => [source, { ...approval }]));

  return async function readWeather(input: Request): Promise<EvidenceBundle> {
    const at = stamp(input.requestAt);
    const started = stamp(options.clock());
    const from = stamp(input.site.window.from);
    const until = stamp(input.site.window.until);
    if (!at || !started || compareInstant(started, at) < 0 || !from || !until || compareInstant(from, until) >= 0 ||
      !validZone(input.site.zone)) return { gaps: [{ reason: 'coverage_mismatch', site: input.site.id }] };

    // A1 keeps all facts as-of the trusted request snapshot. The transport
    // clock independently checks expiry after network I/O.
    const request = {
      ...input, requestAt: at, site: { ...input.site, window: { ...input.site.window, from, until } },
    };
    const metrics = new Set(metricsFor(request));
    const target = request.target;
    const initial = new Evidence(request, started, approvals, metrics);
    if (!targetValid(target)) {
      initial.gap('unavailable_position');
      return initial.result();
    }
    const primarySources: WeatherSource[] = target.country === 'KR' ? ['KMA'] : target.country ? ['VC'] : ['KMA', 'VC'];
    const canReadPrimary = primarySources.some(source => initial.approved(source));
    const units = readUnits(initial);
    const language = request.query.arguments.language;
    const resolve = (endpoint: Endpoint) => read(readUrl(target, endpoint, units), language, { endpoint, country: target.country });
    const optional: Promise<(e: Evidence) => void>[] = [];

    function supplement(
      endpoint: Exclude<Endpoint, ''>, fields: readonly FactMetric[], sources: readonly WeatherSource[],
      decode: (e: Evidence, wire: Wire) => void,
    ) {
      const report = (reason: Failure['reason'] | 'approval_missing') => (e: Evidence) => {
        for (const field of fields) e.gap(reason, field, undefined, field === 'warning' ? false : true);
      };
      if (!sources.some(source => initial.approved(source))) {
        optional.push(Promise.resolve(report('approval_missing')));
        return;
      }
      optional.push(resolve(endpoint).then(reply => 'wire' in reply ? e => decode(e, reply.wire) : report(reply.reason)));
    }

    const initialWarning = warningSource(target.country);
    const supplementWarning = (issuer: 'AEMET' | 'meteo-france') => {
      supplement('/warnings', ['warning'], [issuer], (e, data) => readWarnings(e, data, target, issuer));
    };
    if (initial.wants('warning') && initialWarning) supplementWarning(initialWarning);

    const base: Reply = canReadPrimary ? await resolve('') : { reason: 'provider_unavailable' };
    const matchingPlace = 'wire' in base && verifyPlace(base.wire, target) ? base.wire : undefined;
    const zone = matchingPlace?.source === 'VC' ? worldZone(matchingPlace, request.site.zone) : 'matching';
    const zoneGap = zone === 'unknown_zone' || zone === 'coverage_mismatch' ? zone : undefined;
    const wire = zoneGap ? undefined : matchingPlace;
    const civilZone = zone === 'matching' ? request.site.zone : undefined;
    const countryValue = target.country ?? wire?.country ?? record(wire?.location).country;
    const country = typeof countryValue === 'string' && /^[A-Z]{2}$/.test(countryValue) ? countryValue : undefined;
    const wantsForecast = request.query.arguments.time.kind !== 'now';
    const air = [...metrics].filter(isAirPollutant);

    if (wire?.source === 'VC' && air.length && wantsForecast) {
      if (wire.airForecastAvailable === true) {
        supplement('/air-forecast', air, airForecastSources, (e, data) => readAirForecast(e, data, air));
      } else {
        optional.push(Promise.resolve(e => {
          for (const field of air) e.gap('unsupported_region', field);
        }));
      }
    }
    if (initial.wants('pollen') && wire?.pollenForecastAvailable === true) {
      supplement('/pollen-forecast', ['pollen'], pollenForecastSources, (e, data) => readPollenForecast(e, data, country));
    }
    if (initial.wants('warning') && !initialWarning) {
      const issuer = warningSource(country);
      if (issuer) supplementWarning(issuer);
      else if (wire?.source !== 'KMA') {
        optional.push(Promise.resolve(e => e.gap('unsupported_region', 'warning', undefined, false)));
      }
    }

    const apply = await Promise.all(optional);
    const checked = stamp(options.clock());
    if (!checked || compareInstant(checked, started) < 0) {
      initial.gap('missing_validity');
      return initial.result();
    }
    const evidence = new Evidence(request, checked, approvals, metrics);
    if (wire) {
      if (evidence.approved(wire.source)) {
        readPrimary(evidence, wire, wire.source, units, civilZone);
      } else {
        for (const metric of evidence.metrics) {
          if (metric !== 'warning' && !airMetrics.some(code => code === metric)) evidence.gap('approval_missing', metric);
        }
      }
      if (air.length) readBaseAir(evidence, wire, air, units.airUnit, wantsForecast, civilZone);
    } else {
      evidence.gap(!canReadPrimary ? 'approval_missing' : 'reason' in base ? base.reason : zoneGap ?? 'coverage_mismatch');
    }
    for (const decode of apply) decode(evidence);
    if (wire || evidence.facts.length || air.length && airForecastWindow(request.query.arguments.time, evidence.window, at)) {
      missing(evidence);
    }
    return evidence.result();
  };
}
