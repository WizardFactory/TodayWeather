import { asInstant, civilInstants, compareInstant, localDate } from './instants.js';
import { precipitationEvidence, isPrecedingDry } from './precipitation.js';
import { precipitationMetrics } from './schema.js';
import type { Call, Fact, FactMetric, Gap, Precipitation, ResolvedWindow, ResultSite, Units } from './schema.js';
import {
  airEvidenceInScope, airForecastWindow, ContractError, hasAirCoverageGap, isAirMetric, overlaps,
  requiredAirMetric, validateFact,
} from './validation.js';

export type EvidenceFact = Omit<Fact, 'expiresAt'> & { expiresAt?: string };

export interface RankedRow {
  id: string;
  text: string;
  validFrom: string;
  expiresAt: string;
  retrievedAt: string;
  source: string;
  credit?: string;
  observedAt?: string;
}

export interface EvidenceBundle {
  facts?: readonly EvidenceFact[];
  gaps?: readonly Gap[];
  rankedRows?: readonly RankedRow[];
}

/** Named KMA samples for the reference fixture. Adapters provide verified timing separately. */
export function readKmaPrecipitationType(row: { pty?: unknown }): 'dry' | 'rain' | 'sleet' | 'snow' | undefined {
  const values = ['dry', 'rain', 'sleet', 'snow', 'rain', 'rain', 'sleet', 'snow'] as const;
  return typeof row.pty === 'number' && Number.isInteger(row.pty) ? values[row.pty] : undefined;
}

export function readKmaCelsius(row: { t1h?: unknown }): number | undefined {
  return typeof row.t1h === 'number' && Number.isFinite(row.t1h) && row.t1h >= -50 && row.t1h <= 60
    ? row.t1h : undefined;
}

function gapFor(fact: EvidenceFact, reason: Gap['reason']): Gap {
  return { reason, site: fact.site, field: fact.metric, from: fact.from, until: fact.until };
}

function targetMetrics(call: Call): readonly FactMetric[] | undefined {
  switch (call.name) {
    case 'resolve_location': return [];
    case 'get_precipitation': return precipitationMetrics;
    case 'get_air_quality': return [call.arguments.pollutant, 'air_grade'];
    case 'get_weather':
      return call.arguments.metrics?.flatMap(metric => metric === 'precipitation' ? [...precipitationMetrics] : [metric])
        ?? (call.arguments.view === 'life' ? ['uv', 'pollen', 'food_safety']
          : call.arguments.view === 'daily' ? ['temperature', 'uv'] : undefined);
    case 'get_activity_advice': return undefined;
    case 'compare_locations': {
      switch (call.arguments.criterion) {
        case 'temperature': return ['temperature'];
        case 'precipitation': return precipitationMetrics;
        case 'air_quality': return ['aqi', 'pm25', 'pm10', 'o3', 'co', 'no2', 'so2', 'air_grade'];
        default: return undefined;
      }
    }
  }
}

function deriveYesterday(current: Fact, observations: Fact[], zone: string): Fact | undefined {
  if (!current.observedAt || current.coverage !== 'instant' || typeof current.value !== 'number') return undefined;
  const local = asInstant(current.observedAt).toZonedDateTimeISO(zone);
  const priorDate = local.toPlainDate().subtract({ days: 1 }).toString();
  const wall = local.toPlainTime().toString();
  const candidates = civilInstants(priorDate, wall, zone);
  const priorAt = candidates.length === 1 ? candidates[0]?.toInstant().toString() : undefined;
  if (!priorAt) return undefined;
  const prior = observations.filter(fact => fact.observedAt && fact.coverage === 'instant' &&
    fact.source === current.source && fact.credit === current.credit && fact.unit === current.unit &&
    compareInstant(fact.observedAt, priorAt) === 0);
  const [match] = prior;
  if (prior.length !== 1 || !match || typeof match.value !== 'number') return undefined;
  return {
    ...current,
    id: 'delta_' + current.id.slice(0, 122),
    metric: 'yesterday_delta',
    value: current.value - match.value,
    basis: 'derived',
    retrievedAt: compareInstant(current.retrievedAt, match.retrievedAt) >= 0 ? current.retrievedAt : match.retrievedAt,
    expiresAt: compareInstant(current.expiresAt, match.expiresAt) <= 0 ? current.expiresAt : match.expiresAt,
  };
}

function celsiusToFahrenheit(value: number, difference: boolean): number {
  return value * 9 / 5 + (difference ? 0 : 32);
}

function convert(fact: Fact, units?: Units): Fact {
  if (typeof fact.value !== 'number' || !units) return fact;
  if ((fact.unit === 'C' || fact.unit === 'F') && units.temperature && units.temperature !== fact.unit) {
    const difference = fact.metric === 'yesterday_delta';
    const value = fact.unit === 'C' ? celsiusToFahrenheit(fact.value, difference)
      : (fact.value - (difference ? 0 : 32)) * 5 / 9;
    return { ...fact, unit: units.temperature, value };
  }
  if ((fact.unit === 'mm' || fact.unit === 'in') && units.precipitation && units.precipitation !== fact.unit) {
    return { ...fact, unit: units.precipitation, value: fact.unit === 'mm' ? fact.value / 25.4 : fact.value * 25.4 };
  }
  if ((fact.unit === 'm/s' || fact.unit === 'km/h' || fact.unit === 'mph') && units.speed && units.speed !== fact.unit) {
    const metersPerSecond = { 'm/s': 1, 'km/h': 1 / 3.6, mph: 0.44704 };
    return { ...fact, unit: units.speed, value: fact.value * metersPerSecond[fact.unit] / metersPerSecond[units.speed] };
  }
  return fact;
}

function rankedFacts(rows: readonly RankedRow[], site: ResultSite, now: string, gaps: Gap[]): Fact[] {
  const first = rows[0];
  if (!first) return [];
  const valid = rows.length <= 2 && rows.every(row => {
    return row.validFrom === first.validFrom && row.expiresAt === first.expiresAt &&
      compareInstant(row.validFrom, now) <= 0 && compareInstant(row.retrievedAt, now) <= 0 &&
      compareInstant(now, row.expiresAt) < 0 &&
      localDate(row.validFrom, site.zone) === localDate(now, site.zone) &&
      asInstant(row.expiresAt).epochNanoseconds - asInstant(row.validFrom).epochNanoseconds <= 600_000_000_000n;
  });
  if (!valid) {
    gaps.push({ reason: 'expired', site: site.id, field: 'ranked_summary', essential: false });
    return [];
  }
  return rows.map(row => ({
    id: row.id, site: site.id, metric: 'ranked_summary', unit: 'text', value: row.text,
    source: row.source, basis: 'derived', coverage: 'period', retrievedAt: row.retrievedAt,
    expiresAt: row.expiresAt, from: row.validFrom, until: row.expiresAt,
    ...(row.credit ? { credit: row.credit } : {}),
    ...(row.observedAt ? { observedAt: row.observedAt } : {}),
  }));
}

export interface EvaluatedEvidence {
  facts: Fact[];
  gaps: Gap[];
  precipitation?: Precipitation;
}

type TimedCall = Exclude<Call, { name: 'resolve_location' }>;

export function evaluateEvidence(
  call: TimedCall, site: ResultSite & { window: ResolvedWindow }, bundle: EvidenceBundle, now: string,
): EvaluatedEvidence {
  const gaps: Gap[] = [];
  for (const gap of bundle.gaps ?? []) {
    if (gap.site && gap.site !== site.id) throw new ContractError('dependency', 'Foreign gap site');
    gaps.push({ ...gap, site: site.id });
  }
  const observations: Fact[] = [];
  const visible: Fact[] = [];
  const targets = targetMetrics(call);
  const yesterday = call.name === 'get_weather' && call.arguments.metrics?.includes('yesterday_delta');
  const requestedGrade = call.arguments.units?.air;
  const air = requiredAirMetric(call);
  const futureAir = air && airForecastWindow(call.arguments.time, site.window, now);
  for (const fact of bundle.facts ?? []) {
    if (fact.site !== site.id) throw new ContractError('dependency', 'Foreign evidence site');
    if (targets && !targets.includes(fact.metric) && !(yesterday && fact.metric === 'temperature')) continue;
    if (fact.metric === 'ranked_summary' || fact.metric === 'yesterday_delta') continue;
    const isAir = isAirMetric(fact.metric);
    if (isAir && !airEvidenceInScope(fact, call.arguments.time, site.window, now, call.name === 'compare_locations')) continue;
    const airContext = futureAir && isAir && fact.basis === 'observed' ? { essential: false } : {};
    if (fact.basis === 'forecast' && !overlaps(fact, site.window) &&
      !(call.name === 'get_precipitation' && isPrecedingDry(fact, site.window))) continue;
    if (!fact.expiresAt) {
      gaps.push({ ...gapFor(fact, 'missing_validity'), ...airContext });
      continue;
    }
    validateFact(fact);
    if (compareInstant(fact.retrievedAt, now) > 0) throw new ContractError('dependency', 'Future retrieval time');
    if (compareInstant(now, fact.expiresAt) >= 0) {
      gaps.push({ ...gapFor(fact, 'expired'), ...airContext });
      continue;
    }
    if (call.name === 'get_air_quality' && fact.metric === 'air_grade' && fact.pollutant !== call.arguments.pollutant) continue;
    if ((fact.metric === 'aqi' || fact.metric === 'air_grade') && requestedGrade && fact.standard !== requestedGrade) {
      gaps.push({ ...gapFor(fact, 'coverage_mismatch'), ...airContext });
      continue;
    }
    if (fact.basis === 'forecast' && !fact.issuedAt) gaps.push(gapFor(fact, 'unknown_issue'));
    if (fact.basis === 'observed' && !fact.observedAt) {
      gaps.push({ ...gapFor(fact, 'unknown_observation'), ...airContext });
      if (futureAir && isAir) continue;
    }
    if (yesterday && fact.metric === 'temperature' && fact.basis === 'observed') observations.push(fact);
    else if (targets?.includes(fact.metric) !== false) visible.push(fact);
  }
  if (yesterday) {
    const today = localDate(now, site.zone);
    const current = observations.filter(fact => !fact.observedAt || localDate(fact.observedAt, site.zone) === today)
      .sort((left, right) => compareInstant(right.observedAt ?? right.from, left.observedAt ?? left.from))[0];
    const delta = current && deriveYesterday(current, observations, site.zone);
    if (current && !visible.some(fact => fact.id === current.id)) visible.push(current);
    if (delta) visible.push(delta);
    else gaps.push({ reason: 'missing_field', site: site.id, field: 'yesterday_delta' });
  }
  if (call.name === 'get_weather' && call.arguments.view === 'briefing' && call.arguments.time.kind === 'now') {
    visible.push(...rankedFacts(bundle.rankedRows ?? [], site, now, gaps));
  }
  if (futureAir && !visible.some(fact => fact.metric === air && fact.basis === 'forecast') &&
    !hasAirCoverageGap(gaps, site.id, air, futureAir)) {
    gaps.push({ reason: 'missing_field', field: air, site: site.id });
  }
  if (call.name === 'get_air_quality' && !visible.some(fact => fact.metric === call.arguments.pollutant)) {
    // An unmatched grade does not answer a concentration or index question.
    if (!futureAir) gaps.push({ reason: 'missing_field', field: call.arguments.pollutant, site: site.id });
    return { facts: [], gaps };
  }
  if (call.name === 'get_weather') {
    for (const metric of call.arguments.metrics ?? []) {
      if (metric === 'yesterday_delta') continue;
      const hasMetric = visible.some(fact => metric === 'precipitation'
        ? precipitationMetrics.some(item => item === fact.metric) : fact.metric === metric);
      if (!hasMetric) {
        gaps.push({ reason: 'missing_field', field: metric === 'precipitation' ? 'precipitation_type' : metric,
          site: site.id, ...(metric === 'warning' && visible.length ? { essential: false } : {}) });
      }
    }
  }

  let precipitation: Precipitation | undefined;
  if (call.name === 'get_precipitation') {
    const evaluated = precipitationEvidence(visible, site.window, site.id);
    precipitation = evaluated.precipitation;
    gaps.push(...evaluated.gaps);
    // A predecessor is evidence for the claimed transition, not stand-alone
    // evidence about the requested window.
    for (let index = visible.length - 1; index >= 0; index--) {
      const fact = visible[index];
      if (fact && isPrecedingDry(fact, site.window) && !precipitation.onsetAt) visible.splice(index, 1);
    }
  }

  return {
    facts: visible.map(fact => convert(fact, call.arguments.units)),
    gaps,
    ...(precipitation ? { precipitation } : {}),
  };
}
