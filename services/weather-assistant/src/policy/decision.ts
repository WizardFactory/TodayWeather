import { asInstant, compareInstant } from '../instants.js';
import type { Fact, FactMetric, Gap, ReasonId, ResolvedWindow, ResultSite } from '../schema.js';
import type { DecisionInput, DecisionOutcome } from '../service.js';
import { hasSourceTimes, overlaps } from '../validation.js';
import { policyTable } from './table.js';
import type { ActivityRule, Criterion, CriterionPolicy, PolicyInput } from './table.js';

export interface PolicyApproval {
  readonly policyVersion: string;
  readonly scope: 'conformance';
  readonly criteria: readonly Criterion[];
}

export interface DecisionEvaluatorOptions {
  readonly approval?: PolicyApproval;
}

interface Measurement {
  fact: Fact;
  value: number;
  start: bigint;
  end: bigint;
}

interface QualifiedSite {
  site: ResultSite;
  series: Map<FactMetric, Measurement[]>;
}

const nanoseconds = (seconds: number) => BigInt(seconds) * 1_000_000_000n;
const length = (window: ResolvedWindow) => asInstant(window.until).epochNanoseconds - asInstant(window.from).epochNanoseconds;

function abstain(reason: ReasonId, gap: Gap = { reason: 'insufficient' }): DecisionOutcome {
  return { policyVersion: policyTable.version, decision: { kind: 'abstain', action: 'abstain', reasons: [reason] }, gaps: [gap] };
}

function gapAt(site: ResultSite, reason: Gap['reason'], field?: FactMetric): Gap {
  return { site: site.id, reason, ...(field && { field }) };
}

function normalized(fact: Fact): number | undefined {
  if (fact.metric === 'warning') {
    return fact.value === policyTable.warningValue.clear ? policyTable.warningValue.clearScore : policyTable.warningValue.alertScore;
  }
  if (fact.metric === 'precipitation_type') {
    return typeof fact.value === 'string' && Object.hasOwn(policyTable.precipitationType, fact.value)
      ? policyTable.precipitationType[fact.value] : undefined;
  }
  const unit = policyTable.normalization[fact.unit];
  if (unit && typeof fact.value === 'number') {
    const value = (fact.value + unit.offset) * unit.scale;
    if (Number.isFinite(value)) return value;
  }
}

function usability(fact: Fact, at: string): Gap['reason'] | undefined {
  if (!hasSourceTimes(fact)) return fact.basis === 'observed' ? 'unknown_observation' : 'unknown_issue';
  if (policyTable.requiresCredit && !fact.credit) return 'approval_missing';
  const stamp = fact.basis === 'forecast' ? fact.issuedAt : fact.observedAt ?? fact.issuedAt;
  const limit = fact.basis === 'forecast' ? policyTable.maxForecastAgeSeconds : policyTable.maxObservationAgeSeconds;
  const clock = asInstant(at);
  if (compareInstant(fact.retrievedAt, at) > 0 || compareInstant(fact.expiresAt, at) <= 0 ||
    !stamp || compareInstant(stamp, at) > 0 ||
    clock.epochNanoseconds - asInstant(stamp).epochNanoseconds > nanoseconds(limit)) return 'expired';
}

function selectFacts(facts: Fact[], input: PolicyInput, window: ResolvedWindow, now: boolean, point: boolean): Fact[] {
  if (input.coverage === 'instant' && now) {
    const observed = facts.filter(fact => fact.basis === 'observed' && fact.coverage === 'instant' &&
      compareInstant(fact.from, window.from) <= 0);
    if (observed.length) {
      const latest = observed.reduce((left, right) => compareInstant(left.from, right.from) >= 0 ? left : right);
      return observed.filter(fact => compareInstant(fact.from, latest.from) === 0);
    }
  }
  return facts.filter(fact => {
    if (!overlaps(fact, window)) return false;
    if (input.coverage === 'instant') return fact.coverage === 'instant' && fact.basis === 'forecast';
    if (input.coverage === 'period-or-point' && point && fact.coverage === 'instant') return fact.basis === 'derived';
    return fact.coverage === 'period' && (fact.basis === 'forecast' ||
      input.coverage === 'period-or-point' && fact.basis === 'derived');
  });
}

function covers(samples: Measurement[], window: ResolvedWindow, point: boolean): boolean {
  const first = samples[0];
  if (!first) return false;
  if (point) {
    if (samples.length !== 1) return false;
    return first.fact.coverage === 'instant'
      ? first.start === 0n || first.fact.basis === 'observed' && first.start < 0n
      : first.start <= 0n && first.end >= length(window);
  }
  const cadence = nanoseconds(policyTable.sampleSeconds);
  const span = length(window);
  if (first.fact.coverage === 'instant') {
    return span % cadence === 0n && BigInt(samples.length) * cadence === span &&
      samples.every((sample, index) => sample.start === BigInt(index) * cadence);
  }
  let cursor = 0n;
  for (const sample of samples) {
    if (sample.start !== cursor || sample.end <= sample.start) return false;
    cursor = sample.end;
  }
  return cursor === span;
}

function compatible(left: Fact, right: Fact): boolean {
  return left.metric === right.metric && left.unit === right.unit && left.coverage === right.coverage &&
    left.basis === right.basis && left.standard === right.standard && left.statistic === right.statistic;
}

function qualify(
  site: ResultSite, window: ResolvedWindow, input: PolicyInput, decision: DecisionInput,
): Measurement[] | Gap {
  // An optional reader gap can still affect a mandatory policy measurement.
  const uncertain = decision.gaps.find(gap => (!gap.site || gap.site === site.id) && gap.field === input.metric);
  if (uncertain) return { ...uncertain, essential: true };
  const candidates = decision.facts.filter(fact => fact.site === site.id && fact.metric === input.metric);
  const time = decision.query.arguments.time;
  const point = time.kind === 'now' || time.kind === 'instant';
  const selected = selectFacts(candidates, input, window, time.kind === 'now', point);
  const first = selected[0];
  if (!first) return gapAt(site, candidates.length ? 'coverage_mismatch' : 'missing_field', input.metric);
  const origin = asInstant(window.from).epochNanoseconds;
  const samples: Measurement[] = [];
  for (const fact of selected) {
    const issue = usability(fact, decision.requestAt);
    if (issue) return gapAt(site, issue, input.metric);
    const value = normalized(fact);
    if (value === undefined || !compatible(first, fact) || first.source !== fact.source || first.credit !== fact.credit ||
      (first.issuedAt !== undefined && fact.issuedAt !== undefined && compareInstant(first.issuedAt, fact.issuedAt) !== 0)) {
      return gapAt(site, 'coverage_mismatch', input.metric);
    }
    samples.push({
      fact, value, start: asInstant(fact.from).epochNanoseconds - origin, end: asInstant(fact.until).epochNanoseconds - origin,
    });
  }
  samples.sort((left, right) => left.start < right.start ? -1 : left.start > right.start ? 1 : 0);
  return covers(samples, window, point) ? samples : gapAt(site, 'coverage_mismatch', input.metric);
}

function seriesMatch(left: readonly Measurement[], right: readonly Measurement[]): boolean {
  return left.length === right.length && left.every((sample, index) => {
    const other = right[index];
    if (!other || !compatible(sample.fact, other.fact)) return false;
    if (sample.fact.basis === 'observed') {
      const skew = sample.start - other.start;
      return skew <= nanoseconds(policyTable.maxObservationSkewSeconds) &&
        skew >= -nanoseconds(policyTable.maxObservationSkewSeconds);
    }
    return sample.start === other.start && sample.end === other.end;
  });
}

function aligned(sites: QualifiedSite[]): boolean {
  return sites.every((site, index) => sites.slice(index + 1).every(other =>
    [...site.series].every(([metric, samples]) => seriesMatch(samples, other.series.get(metric) ?? []))));
}

function reduce(samples: readonly Measurement[], method: 'maximum' | 'minimum' | 'sum' | 'mean'): number {
  const values = samples.map(sample => sample.value);
  switch (method) {
    case 'maximum': return Math.max(...values);
    case 'minimum': return Math.min(...values);
    case 'sum': return values.reduce((total, value) => total + value, 0);
    case 'mean': return values.reduce((total, value) => total + value / values.length, 0);
  }
}

function activityRule(site: QualifiedSite, policy: Extract<CriterionPolicy, { kind: 'activity' }>): ActivityRule | undefined {
  return policy.rules.find(rule => !rule.anyOf.length || rule.anyOf.some(condition => {
    const samples = site.series.get(condition.metric);
    if (!samples?.length) return false;
    const delta = reduce(samples, condition.reduce) - condition.threshold;
    const tolerance = policyTable.thresholdTolerance;
    return condition.comparison === 'gte' ? delta >= -tolerance : delta <= tolerance;
  }));
}

function recommendation(input: DecisionInput, policy: CriterionPolicy, sites: QualifiedSite[]): DecisionOutcome {
  const facts = [...new Set(sites.flatMap(({ series }) =>
    [...series.values()].flatMap(samples => samples.map(sample => sample.fact.id))))].sort();
  if (facts.length > policyTable.maxSupportingFacts) return abstain('insufficient');
  const scores: { site: ResultSite; score: number; rule?: ActivityRule }[] = [];
  const direction = input.query.name === 'compare_locations' ? input.query.arguments.direction : undefined;
  for (const site of sites) {
    if (policy.kind === 'numeric') {
      const measurements = [...site.series.values()][0];
      if (!measurements) return abstain('insufficient_weather');
      const value = reduce(measurements, policy.reduce);
      if (!Number.isFinite(value)) return abstain('coverage_mismatch', { reason: 'coverage_mismatch' });
      scores.push({ site: site.site, score: direction === 'higher' ? value : -value });
    } else {
      const rule = activityRule(site, policy);
      if (!rule) return abstain('insufficient_weather');
      scores.push({ site: site.site, score: rule.rank, rule });
    }
  }
  const best = Math.max(...scores.map(item => item.score));
  const tolerance = policy.kind === 'numeric' ? policy.tieTolerance : 0;
  const leaders = scores.filter(item => best - item.score <= tolerance);
  const [winner] = leaders;
  if (!winner) return abstain('insufficient');
  const comparing = input.query.name === 'compare_locations';
  const { rule } = winner;
  if (rule?.action === 'abstain' || (comparing && rule?.action === 'avoid')) {
    return abstain(comparing ? policyTable.ranking.unsafeBestReason : rule.reason);
  }
  if (leaders.length > 1) {
    // The wire tie covers all compared sites. Withhold a winner when only
    // a subset ties for first.
    if (leaders.length !== sites.length) return abstain(policyTable.ranking.tiedSubsetReason);
    return { policyVersion: policyTable.version, decision: { kind: 'tie', facts, reasons: [policyTable.ranking.tieReason] } };
  }
  const reason = rule?.reason ?? (direction === 'higher' ? 'higher_value' : 'lower_value');
  return { policyVersion: policyTable.version, decision: {
    kind: 'recommend', site: winner.site.id, facts, reasons: [reason],
    ...(rule && { action: rule.action }),
  } };
}

export function createDecisionEvaluator({ approval }: DecisionEvaluatorOptions = {}): (input: DecisionInput) => DecisionOutcome {
  const approved = new Set(approval?.policyVersion === policyTable.version && approval.scope === policyTable.scope
    ? approval.criteria : []);
  return input => {
    const query = input.query;
    const comparing = query.name === 'compare_locations';
    const criterion = comparing ? query.arguments.criterion : query.arguments.activity;
    const policy = policyTable.criteria[criterion];
    if (!policy || !approved.has(criterion) || comparing && policy.kind === 'activity' && !policy.compare) {
      return abstain('approval_missing', { reason: 'approval_missing' });
    }
    if (policy.kind === 'numeric' && (!comparing || !query.arguments.direction)) {
      return abstain('direction_required', { reason: 'direction_required' });
    }
    const blocking = input.gaps.find(gap => gap.essential !== false);
    if (blocking) return abstain(blocking.reason, blocking);
    const required = comparing ? 2 : 1;
    if (input.sites.length < required || input.sites.length > (comparing ? 5 : 1)) return abstain('insufficient');
    const now = asInstant(input.requestAt).epochNanoseconds;
    const sites: QualifiedSite[] = [];
    let duration: bigint | undefined;
    for (const site of input.sites) {
      if (site.resolution !== policyTable.geographicFit) {
        return abstain('unsuitable_terrain', gapAt(site, 'unsuitable_terrain'));
      }
      const window = site.window;
      if (!window) return abstain('coverage_mismatch', gapAt(site, 'coverage_mismatch'));
      const span = length(window);
      const start = asInstant(window.from).epochNanoseconds;
      if (span <= 0n || span > nanoseconds(policy.maxWindowSeconds) || start < now ||
        asInstant(window.until).epochNanoseconds - now > nanoseconds(policyTable.maxLeadSeconds) ||
        (duration !== undefined && span !== duration)) {
        return abstain('coverage_mismatch', gapAt(site, 'coverage_mismatch'));
      }
      duration = span;
      const series = new Map<FactMetric, Measurement[]>();
      for (const metric of policy.inputs) {
        const qualified = qualify(site, window, metric, input);
        if (!Array.isArray(qualified)) return abstain(qualified.reason, qualified);
        series.set(metric.metric, qualified);
      }
      sites.push({ site, series });
    }
    if (comparing && !aligned(sites)) return abstain('coverage_mismatch', { reason: 'coverage_mismatch' });
    return recommendation(input, policy, sites);
  };
}
