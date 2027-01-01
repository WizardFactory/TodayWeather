import { asInstant, compareInstant } from './instants.js';
import type { Fact, Gap, Precipitation, ResolvedWindow } from './schema.js';

function inWindow(fact: Fact, window: ResolvedWindow): boolean {
  return compareInstant(fact.from, window.until) < 0 && compareInstant(fact.until, window.from) > 0;
}

export function isPrecedingDry(fact: Pick<Fact, 'metric' | 'coverage' | 'value' | 'until'>, window: ResolvedWindow): boolean {
  return fact.metric === 'precipitation_type' && fact.coverage === 'period' && fact.value === 'dry' &&
    compareInstant(fact.until, window.from) === 0;
}

export function conflicts(left: Fact, right: Fact): boolean {
  return left.metric === 'precipitation_type' && right.metric === left.metric &&
    left.value !== right.value &&
    compareInstant(left.from, right.until) < 0 && compareInstant(right.from, left.until) < 0;
}

function onset(firstWet: Fact, periods: Fact[], window: ResolvedWindow): string | undefined {
  if (compareInstant(firstWet.from, window.from) < 0 || !firstWet.issuedAt) return undefined;
  const preceding = periods.filter(period => compareInstant(period.until, firstWet.from) === 0);
  if (preceding.length !== 1) return undefined;
  const dry = preceding[0];
  if (!dry || dry.value !== 'dry' || dry.source !== firstWet.source || !dry.issuedAt ||
    compareInstant(dry.issuedAt, firstWet.issuedAt) !== 0) return undefined;
  const ns = (value: string) => asInstant(value).epochNanoseconds;
  return ns(dry.until) - ns(dry.from) === ns(firstWet.until) - ns(firstWet.from) ? firstWet.from : undefined;
}

/** Only confirmed forecast periods can establish a continuous dry window or onset. */
export function precipitationEvidence(
  facts: Fact[], window: ResolvedWindow, site: string,
): { precipitation: Precipitation; gaps: Gap[] } {
  const periods = facts.filter(fact =>
    fact.site === site && fact.metric === 'precipitation_type' &&
    fact.basis === 'forecast' && fact.coverage === 'period',
  ).sort((left, right) => compareInstant(left.from, right.from));
  const inScope = periods.filter(period => inWindow(period, window));
  const conflict = inScope.some((left, index) => inScope.slice(index + 1).some(right => conflicts(left, right)));
  if (conflict) {
    return { precipitation: { state: 'unknown' }, gaps: [{
      reason: 'coverage_mismatch', site, field: 'precipitation_type', from: window.from, until: window.until,
    }] };
  }

  const gaps: Gap[] = [];
  function addGap(from: string, until: string) {
    gaps.push({ reason: 'gap', site, field: 'precipitation_type', from, until });
  }
  let covered = window.from;
  for (const period of inScope) {
    if (compareInstant(period.from, covered) > 0) addGap(covered, period.from);
    if (compareInstant(period.until, covered) > 0) covered = period.until;
  }
  if (compareInstant(covered, window.until) < 0) addGap(covered, window.until);

  const firstWet = inScope.find(period => period.value !== 'dry');
  if (!firstWet) return { precipitation: { state: gaps.length ? 'unknown' : 'dry' }, gaps };
  const onsetAt = onset(firstWet, periods, window);
  const firstWetAt = compareInstant(firstWet.from, window.from) < 0 ? window.from : firstWet.from;
  return { precipitation: { state: 'wet', firstWetAt, ...(onsetAt ? { onsetAt } : {}) }, gaps };
}
