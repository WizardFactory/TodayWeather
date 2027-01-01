import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { isPrecedingDry, precipitationEvidence } from './precipitation.js';
import { asInstant, civilInstants, compareInstant, localDate, validZone } from './instants.js';
import {
  callSchema, detailUrlPattern, factSchema, numericCriteria, pollutants, precipitationMetrics, resultSchema, siteSchema, windowSchema,
} from './schema.js';
import type { Call, Fact, Gap, ResolvedWindow, Result, ResultSite, Site, Time, TimeChoice } from './schema.js';

const ajv = new Ajv2020.default({ strict: true, strictRequired: false, ownProperties: true });
addFormats.default(ajv);
const isCall = ajv.compile<Call>(callSchema);
const isResult = ajv.compile<Result>(resultSchema);
const isFact = ajv.compile<Fact>(factSchema);
const isSite = ajv.compile<Site>(siteSchema);
const isWindow = ajv.compile<ResolvedWindow>(windowSchema);
const detailUrl = new RegExp(detailUrlPattern);

export class ContractError extends Error {
  constructor(readonly boundary: 'request' | 'result' | 'dependency', message: string) {
    super(message);
    this.name = 'ContractError';
  }
}

function requireContract(
  condition: unknown, boundary: ContractError['boundary'], message: string,
): asserts condition {
  if (!condition) throw new ContractError(boundary, message);
}

// No messages include caller arguments, adapter payloads, reference values or paths.
function safeText(value: string): boolean {
  return value.trim().length > 0 && !/[\p{Cc}]|(?:\b[a-z][a-z0-9+.-]*:\/\/)|\b(?:https?|file|data|javascript):/iu.test(value);
}

function queryText(value: string): boolean {
  return safeText(value) && !/^\s*\/\//.test(value) &&
    !/^\s*[+-]?\d+(?:\.\d+)?\s*,\s*[+-]?\d+(?:\.\d+)?\s*$/.test(value);
}

export function parseCall(value: unknown): Call {
  requireContract(isCall(value), 'request', 'Invalid read operation or arguments');
  const args = value.arguments;
  for (const place of 'places' in args ? args.places : [args.place]) {
    if ('name' in place) {
      requireContract(queryText(place.name) && (!place.locality || queryText(place.locality)),
        'request', 'Place query must be a public name');
    }
  }
  if ('direction' in args) {
    requireContract('criterion' in args && numericCriteria.some(criterion => criterion === args.criterion),
      'request', 'Direction is only defined for numeric criteria');
  }
  if ('time' in args) validateTime(args.time);
  return value;
}

function isDate(day: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(day);
}

// Verify requirements that can be checked before resolving a site, and finish
// contextual checks once the actual site zone and request clock are available.
export function validateTime(time: Time, siteZone?: string, now?: string): void {
  if (time.kind === 'instant' || time.kind === 'interval') {
    try {
      const valid = time.kind === 'instant'
        ? Boolean(asInstant(time.at))
        : compareInstant(time.from, time.until) < 0;
      requireContract(valid, 'request', 'Time interval must increase');
    } catch {
      throw new ContractError('request', 'Invalid or reversed instant interval');
    }
  }
  if (time.kind !== 'civil') return;
  requireContract(time.day !== 'weekend' || (!time.clock && !time.endDay),
    'request', 'A weekend request covers the whole weekend');
  requireContract(time.endDay !== 'weekend', 'request', 'Specify an exclusive end date');
  const zone = time.zone ?? siteZone;
  requireContract(!zone || validZone(zone), 'request', 'Invalid IANA zone');
  const dateFor = (day: string) => {
    if (isDate(day)) return day;
    if (!zone || !now || day === 'weekend') return undefined;
    const today = asInstant(now).toZonedDateTimeISO(zone).toPlainDate();
    return (day === 'tomorrow' ? today.add({ days: 1 }) : today).toString();
  };
  const start = dateFor(time.day);
  const end = time.endDay && dateFor(time.endDay);
  if (zone && start && time.fold && time.clock) {
    requireContract(civilInstants(start, time.clock, zone).length === 2,
      'request', 'Fold requires a repeated local clock time');
  }
  if (start && end) {
    const startKey = start + 'T' + (time.clock ?? '00:00');
    const endKey = end + 'T' + (time.endClock ?? '00:00');
    requireContract(startKey < endKey, 'request', 'Civil interval must increase');
  }
}

function orderedSpan(from: string, until: string, equal = false): boolean {
  try {
    const order = compareInstant(from, until);
    return equal ? order === 0 : order < 0;
  } catch {
    return false;
  }
}

export function validateWindow(window: unknown): asserts window is ResolvedWindow {
  requireContract(isWindow(window), 'result', 'Malformed resolved window');
  requireContract(validZone(window.zone) && orderedSpan(window.from, window.until),
    'result', 'Invalid resolved window');
  const last = asInstant(window.until).subtract({ nanoseconds: 1 }).toZonedDateTimeISO(window.zone);
  requireContract(window.localDate === localDate(window.from, window.zone) &&
    window.endLocalDate === last.toPlainDate().toString(), 'result', 'Window and local dates disagree');
}

function validateTimeChoice(choice: TimeChoice): void {
  requireContract(validZone(choice.zone), 'result', 'Invalid time choice zone');
  const expected = civilInstants(choice.localDate, choice.clock, choice.zone);
  requireContract(expected.length === 2 && expected.every((item, index) => {
    const actual = choice.options[index];
    return actual && compareInstant(actual.at, item.toInstant().toString()) === 0 &&
      actual.offset === item.offset && actual.at.endsWith(actual.offset);
  }), 'result', 'Time choices must represent the two offset-bearing fold instants');
}

function validateSite(site: Site): void {
  requireContract(validZone(site.zone) && safeText(site.label) &&
    site.limitations?.every(safeText) !== false, 'result', 'Invalid site label or zone');
  requireContract(site.resolution === 'exact' || site.limitations?.length,
    'result', 'A substitute site needs a limitation');
}

export function validateResolvedSite(site: unknown): asserts site is Site {
  requireContract(isSite(site), 'dependency', 'Malformed resolved site');
  validateSite(site);
}

const temperatureUnits = ['C', 'F'];
const concentrationUnits = ['µg/m³', 'mg/m³', 'ppm', 'ppb'];
const wetTypes = ['dry', 'rain', 'sleet', 'snow', 'ice'];
function numeric(fact: Fact, units: string[], min = 0, max = Infinity) {
  return units.includes(fact.unit) && typeof fact.value === 'number' &&
    fact.value >= min && fact.value <= max;
}

function factValueValid(fact: Fact): boolean {
  switch (fact.metric) {
    case 'temperature':
    case 'feels_like':
      return numeric(fact, temperatureUnits, fact.unit === 'F' ? -459.67 : -273.15);
    case 'yesterday_delta':
      return fact.basis === 'derived' && numeric(fact, temperatureUnits, -500, 500);
    case 'wind':
      return numeric(fact, ['m/s', 'km/h', 'mph']);
    case 'precipitation_amount':
      return fact.coverage !== 'instant' && numeric(fact, ['mm', 'in']);
    case 'precipitation_probability':
      return fact.basis === 'forecast' && fact.coverage === 'period' && numeric(fact, ['%'], 0, 100);
    case 'precipitation_type':
      return fact.unit === 'category' && typeof fact.value === 'string' && wetTypes.includes(fact.value);
    case 'air_grade':
      return !!fact.standard && !!fact.pollutant && Number.isInteger(fact.value) &&
        numeric(fact, ['grade'], 1, fact.standard.startsWith('airkorea') ? 4 : 6);
    case 'aqi':
      return !!fact.standard && numeric(fact, ['index']);
    case 'pm25':
    case 'pm10':
    case 'o3':
    case 'co':
    case 'no2':
    case 'so2':
      return numeric(fact, concentrationUnits);
    case 'uv':
      return numeric(fact, ['index']);
    case 'food_safety':
    case 'pollen':
      return numeric(fact, ['index', 'grade']) || fact.unit === 'category' && typeof fact.value === 'string';
    case 'sky':
    case 'warning':
      return fact.unit === 'category' && typeof fact.value === 'string';
    case 'ranked_summary':
      return fact.basis === 'derived' && fact.unit === 'text' && typeof fact.value === 'string';
  }
}

export function validateFact(fact: unknown): asserts fact is Fact {
  requireContract(isFact(fact), 'result', 'Malformed evidence fact');
  requireContract(factValueValid(fact) && safeText(fact.source) && (!fact.credit || safeText(fact.credit)) &&
    (typeof fact.value !== 'string' || safeText(fact.value)), 'result', 'Invalid metric, value or unit');
  requireContract(!fact.pollutant || fact.metric === 'air_grade', 'result', 'Grade pollutant belongs only on a grade');
  requireContract(!fact.standard || fact.metric === 'air_grade' || pollutants.some(value => value === fact.metric),
    'result', 'Air standard belongs only on air evidence');
  requireContract(orderedSpan(fact.from, fact.until, fact.coverage === 'instant'),
    'result', 'Fact span and coverage disagree');
  requireContract(compareInstant(fact.retrievedAt, fact.expiresAt) <= 0 &&
    (!fact.issuedAt || compareInstant(fact.issuedAt, fact.retrievedAt) <= 0) &&
    (!fact.observedAt || compareInstant(fact.observedAt, fact.retrievedAt) <= 0),
    'result', 'Fact time stamps disagree');
  requireContract(fact.basis !== 'observed' || fact.coverage !== 'instant' ||
    !fact.observedAt || compareInstant(fact.observedAt, fact.from) === 0,
    'result', 'Instant observation must match its span');
}

function requiresGap(fact: Fact, gaps: Gap[] | undefined): void {
  const reason = fact.basis === 'forecast' && !fact.issuedAt ? 'unknown_issue'
    : fact.basis === 'observed' && !fact.observedAt ? 'unknown_observation' : undefined;
  requireContract(!reason || gaps?.some(gap =>
    gap.reason === reason && gap.field === fact.metric && gap.site === fact.site &&
    (!gap.from || compareInstant(gap.from, fact.from) === 0 && gap.until && compareInstant(gap.until, fact.until) === 0)
  ), 'result', 'A missing source stamp requires a typed evidence gap');
}

export function hasSourceTimes(fact: Fact): boolean {
  if (fact.basis === 'forecast') return fact.issuedAt !== undefined;
  if (fact.basis === 'observed') return fact.observedAt !== undefined;
  return fact.issuedAt !== undefined || fact.observedAt !== undefined;
}

function uniqueBy<Item>(items: Item[], key: (item: Item) => string | number): boolean {
  return new Set(items.map(key)).size === items.length;
}

function validateDecision(result: Result, facts: Fact[], sites: ResultSite[], call?: Call, at?: string): void {
  const decision = result.decision;
  if (!decision) return;
  requireContract(!call || call.name === 'get_activity_advice' || call.name === 'compare_locations',
    'result', 'Only advice and comparison can carry a decision');
  if (decision.kind === 'abstain') {
    requireContract(result.status === 'partial' || result.status === 'unavailable' || result.status === 'unsupported',
      'result', 'Abstention requires an incomplete or unavailable result');
    return;
  }
  requireContract(result.status === 'ok' ||
    (result.status === 'partial' && result.gaps?.every(gap => gap.essential === false)),
    'result', 'Decision requires complete essential evidence');
  const support = decision.facts.map(id => facts.find(fact => fact.id === id));
  requireContract(support.every(fact => fact && fact.metric !== 'ranked_summary' && hasSourceTimes(fact)),
    'result', 'Decision requires attributable, timestamped evidence');
  if (call?.name === 'compare_locations' && call.arguments.criterion === 'air_quality') {
    requireContract(support.every(fact => {
      const window = sites.find(site => site.id === fact?.site)?.window;
      return !window || !airForecastWindow(call.arguments.time, window, at) || fact?.basis === 'forecast';
    }), 'result', 'Future air comparisons require forecast decision evidence');
  }
  if (decision.kind === 'recommend') {
    requireContract(sites.some(site => site.id === decision.site) && support.some(fact => fact?.site === decision.site),
      'result', 'Recommendation must reference evidence at its selected site');
    if (call?.name === 'get_activity_advice') {
      requireContract(decision.action !== undefined, 'result', 'Advice requires an action code');
    }
  }
  const comparison = call?.name === 'compare_locations' || sites.length > 1;
  if (comparison || decision.kind === 'tie') {
    requireContract(sites.length >= 2 && sites.every(site => support.some(fact => fact?.site === site.id)),
      'result', 'Comparison requires evidence at each site');
    const temperatureStatistics = new Set(support.filter(fact => fact?.metric === 'temperature')
      .map(fact => fact?.statistic));
    requireContract(temperatureStatistics.size <= 1, 'result', 'Comparison cannot mix temperature statistics');
    for (const base of support) {
      if (!base) continue;
      const duration = asInstant(base.until).epochNanoseconds - asInstant(base.from).epochNanoseconds;
      requireContract(sites.every(site => support.some(fact => fact && fact.site === site.id &&
        fact.metric === base.metric && fact.unit === base.unit && fact.basis === base.basis &&
        fact.coverage === base.coverage && fact.standard === base.standard && fact.statistic === base.statistic &&
        asInstant(fact.until).epochNanoseconds - asInstant(fact.from).epochNanoseconds === duration)),
      'result', 'Comparison needs compatible measurements at each site');
    }
    if (call?.name === 'compare_locations' && numericCriteria.some(criterion => criterion === call.arguments.criterion)) {
      requireContract(decision.kind !== 'recommend' || call.arguments.direction,
        'result', 'Numeric preference needs a direction');
      const numericMetrics: Record<string, readonly Fact['metric'][]> = {
        temperature: ['temperature'], precipitation: ['precipitation_amount', 'precipitation_probability'],
        air_quality: pollutants,
      };
      const metrics = numericMetrics[call.arguments.criterion];
      requireContract(support.every(fact => fact && typeof fact.value === 'number' && metrics?.includes(fact.metric)),
        'result', 'Numeric comparison evidence must match the selected criterion');
    }
  }
}

function isSet<T>(value: T | undefined): value is T {
  return value !== undefined;
}

export interface ResultContext {
  call?: Call;
  at?: string;
  /** Exact canonical coordinate preview approved independently by trusted presentation policy. */
  approvedPublicPointUrl?: string;
}

export function isSafeDetailUrl(url: string, approvedPublicPointUrl?: string): boolean {
  if (!detailUrl.test(url)) return false;
  const point = /^https:\/\/link\.todayweather\.ai\/loc\?lat=([^&]+)&lon=([^&]+)/.exec(url);
  return !point || url === approvedPublicPointUrl &&
    Math.abs(Number(point[1])) <= 90 && Math.abs(Number(point[2])) <= 180;
}

/** Validates structural schema, relationships and, when supplied, the original call and clock. */
export function parseResult(value: unknown, { call, at, approvedPublicPointUrl }: ResultContext = {}): Result {
  requireContract(isResult(value), 'result', 'Malformed assistant result');
  const { status, places = [], facts = [], gaps = [], choices, timeChoices } = value;
  if (call) requireContract(call.arguments.language === value.language, 'result', 'Result language disagrees with request');
  requireContract(safeText(value.summary), 'result', 'Invalid result summary');
  const successful = status === 'ok' || status === 'partial';
  const timed = call ? call.name !== 'resolve_location' : Boolean(facts.length);
  requireContract(!successful || places.length, 'result', 'Success requires a site');
  requireContract(status !== 'partial' || facts.length, 'result', 'Partial success needs usable evidence');
  requireContract(status === 'ok' ? gaps.length === 0 : gaps.length > 0, 'result', 'Status and gaps disagree');
  requireContract(successful || (!facts.length && !value.precipitation && !value.detailUrl),
    'result', 'Unresolved or unavailable results cannot expose evidence or links');
  requireContract(!(choices && status !== 'needs_location') && !(timeChoices && status !== 'needs_time'),
    'result', 'Choice kind and status disagree');
  requireContract(status !== 'needs_time' || !gaps.some(gap => gap.reason === 'time_fold') || timeChoices,
    'result', 'Fold clarification needs its time choices');
  requireContract(!value.detailUrl || isSafeDetailUrl(value.detailUrl, approvedPublicPointUrl),
    'result', 'Unsupported or unapproved detail URL');

  const count = call?.name === 'compare_locations' ? call.arguments.places.length : call ? 1 : 5;
  requireContract(uniqueBy(places, site => site.id) && places.length <= count &&
    (!call || !successful || places.length === count),
    'result', 'Result sites disagree with request');
  const indexed = count > 1 && (call !== undefined || places.length > 1);
  requireContract(uniqueBy(places.map(site => site.inputIndex).filter(isSet), index => index),
    'result', 'Duplicate site input index');
  for (const site of places) {
    validateSite(site);
    requireContract(!indexed && site.inputIndex === undefined ||
      site.inputIndex !== undefined && site.inputIndex < count, 'result', 'Invalid site input index');
    requireContract(!successful || (timed ? site.window : !site.window), 'result', 'Missing or unexpected timed window');
    if (site.window) {
      validateWindow(site.window);
      if (call && 'time' in call.arguments) {
        verifyRequestedWindow(call.arguments.time, site, site.window, at);
      }
    }
    requireContract(!at || !site.expiresAt || compareInstant(at, site.expiresAt) < 0,
      'result', 'Expired site reference');
  }
  if (choices) {
    requireContract(uniqueBy(choices, choice => choice.inputIndex + ':' + choice.ref), 'result', 'Duplicate location choice');
    for (const choice of choices) {
      requireContract(choice.inputIndex < count && safeText(choice.label) &&
        (!choice.locality || safeText(choice.locality)) && (!at || compareInstant(at, choice.expiresAt) < 0),
      'result', 'Invalid or expired location choice');
    }
  }
  if (timeChoices) {
    requireContract(uniqueBy(timeChoices, choice => choice.inputIndex), 'result', 'Duplicate time choice group');
    for (const choice of timeChoices) {
      requireContract(choice.inputIndex < count, 'result', 'Invalid time choice input index');
      validateTimeChoice(choice);
    }
  }

  const sites = new Map(places.map(site => [site.id, site]));
  for (const gap of gaps) {
    requireContract(!gap.site || sites.has(gap.site), 'result', 'Gap refers to a different site');
    requireContract(Boolean(gap.from) === Boolean(gap.until) &&
      (!gap.from || !gap.until || orderedSpan(gap.from, gap.until) || orderedSpan(gap.from, gap.until, true)),
    'result', 'Invalid gap span');
  }
  requireContract(uniqueBy(facts, fact => fact.id), 'result', 'Duplicate evidence id');
  for (const fact of facts) {
    validateFact(fact);
    const site = sites.get(fact.site);
    requireContract(site, 'result', 'Fact refers to a different site');
    requireContract(!at || compareInstant(fact.retrievedAt, at) <= 0 && compareInstant(at, fact.expiresAt) < 0,
      'result', 'Evidence is stale or retrieved in the future');
    requireContract(fact.basis !== 'forecast' || !site.window || overlaps(fact, site.window) ||
      Boolean(value.precipitation?.onsetAt) && isPrecedingDry(fact, site.window),
      'result', 'Forecast is outside its resolved window');
    if (call && 'time' in call.arguments && site.window && isAirMetric(fact.metric)) {
      requireContract(airEvidenceInScope(fact, call.arguments.time, site.window, at, call.name === 'compare_locations'),
        'result', 'Air evidence is outside its requested scope');
      requireContract(fact.basis !== 'observed' || fact.observedAt || !airForecastWindow(call.arguments.time, site.window, at),
        'result', 'Future air observation context requires its observation time');
    }
    requiresGap(fact, gaps);
  }
  if (call?.name === 'resolve_location') {
    requireContract(!facts.length && !value.precipitation, 'result', 'Location result cannot carry weather evidence');
  } else if (call && successful) {
    requireContract(facts.length, 'result', 'Weather success needs usable evidence');
  }
  if (call?.name === 'get_air_quality' && successful) {
    const { pollutant, units } = call.arguments;
    requireContract(facts.some(fact => fact.metric === pollutant) && facts.every(fact =>
      fact.metric === pollutant || fact.metric === 'air_grade' && fact.pollutant === pollutant),
    'result', 'Air evidence must match the requested pollutant');
    requireContract(!units?.air || facts.every(fact =>
      (fact.metric !== 'air_grade' && fact.metric !== 'aqi') || fact.standard === units.air),
    'result', 'Air evidence must use the requested standard');
  }
  const air = call && requiredAirMetric(call);
  if (air && call && 'time' in call.arguments && successful) {
    for (const site of places) {
      const future = site.window && airForecastWindow(call.arguments.time, site.window, at);
      if (!future) continue;
      requireContract(facts.some(fact => fact.site === site.id && fact.metric === air && fact.basis === 'forecast') ||
        (status === 'partial' && hasAirCoverageGap(gaps, site.id, air, future)),
      'result', 'Future air result requires forecast evidence or an essential field gap');
    }
  }
  if (call?.name === 'get_precipitation' && successful) {
    requireContract(value.precipitation && facts.every(fact =>
      precipitationMetrics.some(metric => metric === fact.metric)),
    'result', 'Precipitation success needs matching facts and a precipitation state');
  }
  if (value.precipitation) {
    const [site] = places;
    requireContract((!call || call.name === 'get_precipitation') && places.length === 1 && site?.window,
      'result', 'Precipitation state requires one resolved window');
    const { precipitation } = precipitationEvidence(facts, site.window, site.id);
    const sameTime = (actual?: string, expected?: string) => expected && actual
      ? compareInstant(expected, actual) === 0 : expected === actual;
    requireContract(value.precipitation.state === precipitation.state &&
      sameTime(value.precipitation.firstWetAt, precipitation.firstWetAt) &&
      sameTime(value.precipitation.onsetAt, precipitation.onsetAt),
    'result', 'Precipitation claim is unsupported by the supplied evidence');
  }
  if (!successful && value.decision) {
    requireContract(value.decision.kind === 'abstain' && (status === 'unavailable' || status === 'unsupported'),
      'result', 'This outcome cannot carry a decision');
  }
  validateDecision(value, facts, places, call, at);
  return value;
}

type Bounds = Pick<ResolvedWindow, 'from' | 'until'>;

export function overlaps(span: Bounds, window: Bounds): boolean {
  return compareInstant(span.from, window.until) < 0 && (
    compareInstant(span.from, span.until) === 0
      ? compareInstant(span.from, window.from) >= 0
      : compareInstant(span.until, window.from) > 0
  );
}

type AirPollutant = typeof pollutants[number];

export function isAirPollutant(metric: Fact['metric']): metric is AirPollutant {
  return pollutants.some(pollutant => pollutant === metric);
}

export function isAirMetric(metric: Fact['metric']): boolean {
  return metric === 'air_grade' || isAirPollutant(metric);
}

export function requiredAirMetric(call: Call): AirPollutant | undefined {
  if (call.name === 'get_air_quality') return call.arguments.pollutant;
  if (call.name === 'compare_locations' && call.arguments.criterion === 'air_quality') return 'aqi';
}

export function airForecastWindow(time: Time, window: Bounds, at?: string): Bounds | undefined {
  if (time.kind === 'now' || !at || compareInstant(window.until, at) <= 0) return;
  return { from: compareInstant(window.from, at) < 0 ? at : window.from, until: window.until };
}

export function airEvidenceInScope(
  fact: Bounds & Pick<Fact, 'basis'>, time: Time, window: Bounds, at?: string, comparison = false,
): boolean {
  if (time.kind === 'now') return fact.basis === 'observed';
  const future = airForecastWindow(time, window, at);
  if (fact.basis === 'observed' && !comparison && (future || !at)) return true;
  return overlaps(fact, fact.basis === 'forecast' && future ? future : window);
}

const airCoverageReasons: ReadonlySet<Gap['reason']> = new Set([
  'missing_field', 'coverage_mismatch', 'unsupported_region', 'expired', 'offline',
  'budget', 'provider_unavailable', 'approval_missing', 'missing_validity', 'gap',
]);

export function hasAirCoverageGap(gaps: readonly Gap[], site: string, field: AirPollutant, future: Bounds): boolean {
  return gaps.some(gap => gap.site === site && gap.field === field && gap.essential !== false &&
    airCoverageReasons.has(gap.reason) &&
    (!gap.from || !gap.until || overlaps({ from: gap.from, until: gap.until }, future)));
}

export function verifyRequestedWindow(time: Time, site: Site, window: ResolvedWindow, at?: string): void {
  const expectedZone = (time.kind === 'civil' && time.zone) || site.zone;
  // Explicit-zone requests are interpreted in that zone. The result may
  // disclose the converted window on the destination's local calendar.
  requireContract(window.zone === site.zone || window.zone === expectedZone, 'result', 'Resolved window uses the wrong zone');
  if (time.kind === 'interval') {
    requireContract(compareInstant(time.from, window.from) === 0 && compareInstant(time.until, window.until) === 0,
      'result', 'Resolved window must match the requested interval');
  }
  const point = time.kind === 'instant' ? time.at : time.kind === 'now' ? at : undefined;
  if (point) {
    requireContract(compareInstant(point, window.from) === 0 &&
      compareInstant(asInstant(point).add({ milliseconds: 1 }).toString(), window.until) === 0,
      'result', 'Resolved point must preserve the request instant');
  }
  if (time.kind === 'civil') {
    const start = asInstant(window.from).toZonedDateTimeISO(expectedZone);
    const end = asInstant(window.until).toZonedDateTimeISO(expectedZone);
    const dayAt = (day: string) => {
      if (isDate(day)) return day;
      if (!at || day === 'weekend') return undefined;
      const today = asInstant(at).toZonedDateTimeISO(expectedZone).toPlainDate();
      return (day === 'tomorrow' ? today.add({ days: 1 }) : today).toString();
    };
    const startDay = dayAt(time.day);
    requireContract(!startDay || start.toPlainDate().toString() === startDay,
      'result', 'Resolved window changed the requested local date');
    requireContract(start.toPlainTime().toString({ smallestUnit: 'minute' }) === (time.clock ?? '00:00') &&
      start.second === 0 && start.millisecond === 0 && start.microsecond === 0 && start.nanosecond === 0,
    'result', 'Resolved window changed the requested local clock');
    const candidates = civilInstants(start.toPlainDate().toString(), time.clock ?? '00:00', expectedZone);
    requireContract(candidates.length === (time.fold ? 2 : 1) &&
      candidates[time.fold === 'later' ? 1 : 0]?.equals(start), 'result', 'Resolved start lacks an explicit valid fold');
    if (time.endDay) {
      const endDay = dayAt(time.endDay);
      requireContract(!endDay || end.toPlainDate().toString() === endDay,
        'result', 'Resolved window changed the requested end date');
      const endCandidates = civilInstants(end.toPlainDate().toString(), time.endClock ?? '00:00', expectedZone);
      requireContract(endCandidates.length === 1 && endCandidates[0]?.equals(end),
        'result', 'Resolved end changed the requested local clock');
    } else if (time.clock) {
      requireContract(start.add({ hours: 1 }).equals(end), 'result', 'Resolved clock window must cover one elapsed hour');
    } else if (time.day === 'weekend') {
      const saturday = start.toPlainDate();
      requireContract(saturday.dayOfWeek === 6 && start.add({ days: 2 }).equals(end),
        'result', 'Weekend window must run from Saturday midnight to Monday midnight');
      if (at) {
        const today = asInstant(at).toZonedDateTimeISO(expectedZone).toPlainDate();
        requireContract(today.add({ days: 6 - today.dayOfWeek }).equals(saturday),
          'result', 'Weekend window must be upcoming or in progress');
      }
    } else {
      requireContract(start.add({ days: 1 }).equals(end), 'result', 'Resolved day must end at the next midnight');
    }
  }
}
