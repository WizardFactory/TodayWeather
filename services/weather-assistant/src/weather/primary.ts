import { readKmaPrecipitationType } from '../evidence.js';
import { asInstant, compareInstant, localDate } from '../instants.js';
import type { Fact, FactMetric } from '../schema.js';
import { overlaps } from '../validation.js';
import {
  add, calendarSpan, day, earlier, hour, isCivilStamp, KST, label, number, record, rows,
  secondsStamp, slot, stamp, wall,
} from './evidence.js';
import type { Evidence, Span, WeatherSource, Wire } from './evidence.js';

type PrimarySource = 'KMA' | 'VC';
type PrimaryUnit = 'temperatureUnit' | 'precipitationUnit' | 'windSpeedUnit';
export type WireUnits = {
  temperatureUnit: 'C' | 'F';
  precipitationUnit: 'mm' | 'in';
  windSpeedUnit: 'm/s' | 'km/h' | 'mph';
  airUnit: NonNullable<Fact['standard']>;
};

export function readUnits(evidence: Evidence): WireUnits {
  const units = evidence.request.query.arguments.units;
  return {
    // Domestic server conversion floors Fahrenheit before the reader could
    // subtract the two observations. The evaluator converts the delta.
    temperatureUnit: evidence.wants('yesterday_delta') ? 'C' : units?.temperature ?? 'C',
    precipitationUnit: units?.precipitation ?? 'mm',
    windSpeedUnit: units?.speed ?? 'm/s',
    airUnit: units?.air ?? 'airkorea',
  };
}

function timely(value: string | undefined, evidence: Evidence): value is string {
  return !!value && compareInstant(value, evidence.at) <= 0;
}

function instant(at: string): Span {
  return { from: at, until: at };
}

function convertedTemperature(value: unknown, unit: 'C' | 'F', source: PrimarySource): number | undefined {
  if (source === 'KMA' && value === -50) return;
  if (source === 'KMA') return unit === 'C' ? number(value, -50, 60) : number(value, -58, 140);
  return unit === 'C' ? number(value, -90, 60) : number(value, -130, 140);
}

function matchUnit(
  evidence: Evidence, raw: Wire, units: WireUnits, key: PrimaryUnit, metric: FactMetric,
) {
  if (record(raw.units)[key] === units[key]) return true;
  if (evidence.wants(metric)) evidence.gap('coverage_mismatch', metric);
  return false;
}

function forecast(
  e: Evidence, source: WeatherSource, metric: FactMetric, value: Fact['value'] | undefined, unit: Fact['unit'],
  span: Span, coverage: Fact['coverage'], expiresAt: string | undefined, issuedAt?: string,
  options?: { allowOutside?: boolean; variant?: string },
) {
  if (value === undefined) return;
  e.add(source, {
    metric, value, unit, coverage, source, basis: 'forecast', ...span,
    ...(expiresAt ? { expiresAt } : {}), ...(issuedAt ? { issuedAt } : {}),
  }, options);
}

function sourceForKma(row: Wire, field: string, assumedAt: string | undefined) {
  const provenance = record(record(row.fieldObservations)[field]);
  if (!Object.keys(provenance).length) {
    return assumedAt ? { name: 'KMA', at: assumedAt, station: undefined } : undefined;
  }
  const name = provenance.source;
  const station = provenance.stationId;
  const at = wall(provenance.key, KST);
  return typeof name === 'string' && /^KMA_(?:ASOS|STATION_(?:HOURLY|LIVE))$/.test(name) &&
    (typeof station === 'number' || typeof station === 'string') && at
    ? { name, station, at } : undefined;
}

function observedWeather(e: Evidence, raw: Wire, source: PrimarySource, units: WireUnits, civilZone: string | undefined) {
  const world = rows(raw.thisTime);
  // World wire is ordered with the selected current row last.
  const current = source === 'KMA' ? record(raw.current) : world.at(-1) ?? {};
  const primaryAt = source === 'KMA'
    ? slot(current, KST)
    : civilZone ? wall(current.stnDateTime ?? current.dateObj, civilZone)
      : stamp(current.stnDateTime) ?? stamp(current.dateObj);
  const missingTime = source === 'VC' && !civilZone && [current.stnDateTime, current.dateObj].some(isCivilStamp)
    ? 'unknown_zone' : 'unknown_observation';
  const publication = source === 'KMA' ? wall(raw.currentPubDate, KST) : undefined;
  const knownGridAt = primaryAt && primaryAt === publication ? primaryAt : undefined;
  const observationAge = source === 'KMA' ? 3 * hour : 15 * 60;

  function value(
    metric: FactMetric, value: Fact['value'] | undefined, unit: Fact['unit'], field: string,
  ) {
    if (!e.wants(metric) || value === undefined) return;
    const input = source === 'KMA'
      ? sourceForKma(current, field, knownGridAt)
      : primaryAt && { name: 'VC', at: primaryAt, station: undefined };
    if (!input || !timely(input.at, e)) return e.gap(input ? 'unknown_observation' : missingTime, metric);
    const expiresAt = add(input.at, observationAge);
    e.add(source, {
      metric, value, unit, basis: 'observed', coverage: 'instant', source: input.name,
      ...instant(input.at), observedAt: input.at, expiresAt,
    });
    if (metric !== 'temperature' || source !== 'KMA' || !e.wants('yesterday_delta')) return;

    const yesterday = record(current.yesterday);
    const slotTime = slot(yesterday, KST);
    const prior = sourceForKma(yesterday, field, slotTime);
    const priorValue = convertedTemperature(yesterday.t1h, units.temperatureUnit, source);
    if (yesterday.comparisonAvailable !== true || yesterday.missing === true || !prior || priorValue === undefined ||
      prior.name !== input.name || prior.station !== input.station || add(prior.at, day) !== input.at) {
      e.gap('missing_field', 'yesterday_delta');
      return;
    }
    // The historical pair is eligible only while the current observation remains fresh.
    e.add(source, {
      metric, value: priorValue, unit, basis: 'observed', coverage: 'instant', source: prior.name,
      ...instant(prior.at), observedAt: prior.at, expiresAt,
    }, { allowOutside: true });
  }

  if (matchUnit(e, raw, units, 'temperatureUnit', 'temperature')) {
    value('temperature', convertedTemperature(current.t1h, units.temperatureUnit, source), units.temperatureUnit, 't1h');
  }
  if (matchUnit(e, raw, units, 'temperatureUnit', 'feels_like')) {
    value('feels_like', convertedTemperature(current.sensorytem, units.temperatureUnit, source), units.temperatureUnit, 't1h');
  }
  if (matchUnit(e, raw, units, 'windSpeedUnit', 'wind')) value('wind', number(current.wsd), units.windSpeedUnit, 'wsd');
  if (source === 'KMA') {
    const sky = number(record(current.dongnae).sky ?? current.sky, 1, 4);
    if (sky === 1 || sky === 3 || sky === 4) {
      const date = typeof current.dongnae === 'object' ? slot(record(current.dongnae), KST) : knownGridAt;
      if (date && date === knownGridAt && timely(date, e)) {
        e.add('KMA', {
          metric: 'sky', value: sky === 1 ? 'clear' : sky === 3 ? 'partly_cloudy' : 'overcast',
          unit: 'category', source: 'KMA', basis: 'observed', coverage: 'instant',
          ...instant(date), observedAt: date, expiresAt: add(date, 3 * hour),
        });
      }
    }
  } else {
    // Classify the numeric current cloud cover with the world reader's
    // thresholds. Its presentation icon can include unrelated precipitation.
    const cloud = number(current.cloud, 0, 100);
    if (cloud !== undefined) {
      const sky = cloud <= 20 ? 'clear' : cloud <= 50 ? 'partly_cloudy' : cloud <= 80 ? 'mostly_cloudy' : 'overcast';
      value('sky', sky, 'category', 'cloud');
    }
    value('uv', number(current.uvIndex), 'index', 'uvIndex');
    if (e.wants('yesterday_delta')) e.gap('missing_field', 'yesterday_delta');
  }
}

function ranked(e: Evidence, current: Wire) {
  const first = record(current.summary1stMeta);
  if (!current.summary1st && !Object.keys(first).length) return;
  const from = secondsStamp(first.validFrom);
  const until = secondsStamp(first.expiresAt);
  const text = label(current.summary1st);
  if (!from || !until || !text || typeof first.id !== 'string' || !first.id ||
    compareInstant(from, e.at) > 0 || compareInstant(until, from) <= 0 ||
    compareInstant(until, add(from, 600)) > 0) {
    e.gap('missing_validity', 'ranked_summary', undefined, false);
    return;
  }
  const midnight = calendarSpan(localDate(from, KST), KST)?.until ?? until;
  const expiresAt = earlier(until, midnight);
  if (compareInstant(expiresAt, e.now) <= 0) {
    e.gap('expired', 'ranked_summary', undefined, false);
    return;
  }
  const row = {
    id: e.key('ranked_1:' + first.id), text, validFrom: from, expiresAt, retrievedAt: e.at,
    source: 'KMA', credit: 'Korea Meteorological Administration',
  };
  e.rankedRows.push(row);
  const second = record(current.summary2ndMeta);
  const secondText = label(current.summary2nd);
  if (secondText && secondText !== text && typeof second.id === 'string' && second.id && second.id !== first.id &&
    second.validFrom === first.validFrom && second.expiresAt === first.expiresAt) {
    e.rankedRows.push({ ...row, id: e.key('ranked_2:' + second.id), text: secondText });
  }
}

function kmaHours(e: Evidence, raw: Wire, units: WireUnits) {
  const issued = wall(raw.shortestPubDate, KST);
  const validIssue = timely(issued, e) ? issued : undefined;
  if (!validIssue && rows(raw.shortest).length) e.gap('missing_validity', 'precipitation_type');
  const temperatureOk = matchUnit(e, raw, units, 'temperatureUnit', 'temperature');
  const precipitationOk = matchUnit(e, raw, units, 'precipitationUnit', 'precipitation_amount');
  const windOk = matchUnit(e, raw, units, 'windSpeedUnit', 'wind');

  for (const row of rows(raw.shortest)) {
    const at = slot(row, KST);
    if (!at || !validIssue || compareInstant(at, validIssue) <= 0) continue;
    // The source's hourly grid includes the first valid instant of a day that skips midnight.
    const local = asInstant(at).toZonedDateTimeISO(KST);
    if (local.minute !== 0 && !local.equals(local.startOfDay())) continue;
    const nativeEnd = add(validIssue.slice(0, 13) + ':00:00Z', 6 * hour);
    if (row.pubDate === undefined ? compareInstant(at, nativeEnd) > 0 : wall(row.pubDate, KST) !== validIssue) continue;
    const span = { from: at, until: add(at, hour) };
    const expires = add(validIssue, 3 * hour);
    const antecedent = e.request.query.name === 'get_precipitation' && span.until === e.window.from;
    const pty = readKmaPrecipitationType(row);
    forecast(e, 'KMA', 'precipitation_type', pty, 'category', span, 'period', expires, validIssue,
      { allowOutside: antecedent && pty === 'dry' });
    forecast(e, 'KMA', 'precipitation_probability', number(row.pop, 0, 100), '%', span, 'period', expires, validIssue);
    // RN1 describes an amount for the hour ending at the target time.
    if (precipitationOk && row.rn1Hours === 1 && row.rn1Approx === false) {
      forecast(e, 'KMA', 'precipitation_amount', number(row.rn1), units.precipitationUnit,
        { from: add(at, -hour), until: at }, 'period', expires, validIssue);
    }
    if (temperatureOk) {
      forecast(e, 'KMA', 'temperature', convertedTemperature(row.t1h, units.temperatureUnit, 'KMA'),
        units.temperatureUnit, instant(at), 'instant', expires, validIssue);
      forecast(e, 'KMA', 'feels_like', convertedTemperature(row.sensorytem, units.temperatureUnit, 'KMA'),
        units.temperatureUnit, instant(at), 'instant', expires, validIssue);
    }
    if (windOk) forecast(e, 'KMA', 'wind', number(row.wsd), units.windSpeedUnit, instant(at), 'instant', expires, validIssue);
    const sky = row.sky === 1 ? 'clear' : row.sky === 3 ? 'partly_cloudy' : row.sky === 4 ? 'overcast' : undefined;
    forecast(e, 'KMA', 'sky', sky, 'category', instant(at), 'instant', expires, validIssue);
  }
}

function worldFreshness(e: Evidence, raw: Wire, civilZone: string | undefined) {
  // Despite its name, the server's pubDate.VC carries record/current time.
  // The overseas API can serve stored records for up to six hours.
  const anchor = wall(record(raw.pubDate).VC, civilZone);
  return timely(anchor, e) ? add(anchor, 6 * hour) : undefined;
}

function worldHours(e: Evidence, raw: Wire, civilZone: string | undefined) {
  const expires = worldFreshness(e, raw, civilZone);
  for (const row of rows(raw.hourlyDetails)) {
    const at = stamp(row.at);
    if (!at) continue;
    forecast(e, 'VC', 'temperature', convertedTemperature(row.temperatureC, 'C', 'VC'), 'C', instant(at), 'instant', expires);
    forecast(e, 'VC', 'feels_like', number(row.feelsLikeC, -273.15, 90), 'C', instant(at), 'instant', expires);
    forecast(e, 'VC', 'uv', number(row.uvIndex), 'index', instant(at), 'instant', expires);
    const from = stamp(row.precipFrom);
    const until = stamp(row.precipUntil);
    const amount = number(row.precipAmountMm);
    const probability = number(row.precipProbabilityPct, 0, 100);
    if (from === add(at, -hour) && until === at) {
      const period = { from, until };
      forecast(e, 'VC', 'precipitation_amount', amount, 'mm', period, 'period', expires);
      forecast(e, 'VC', 'precipitation_probability', probability, '%', period, 'period', expires);
    } else if (overlaps(instant(at), e.window)) {
      if (amount !== undefined && e.wants('precipitation_amount')) e.gap('coverage_mismatch', 'precipitation_amount');
      if (probability !== undefined && e.wants('precipitation_probability')) e.gap('coverage_mismatch', 'precipitation_probability');
    }
  }
}

// The domestic reply can overlay mid, short and RSS fields on the same
// date. Its public metadata provides upper freshness bounds, not a per-extreme issue.
function domesticDailyExpiry(e: Evidence, raw: Wire, span: Span): string | undefined {
  const mid = record(raw.midData);
  const anchors = [[mid.tempPubDate, 36 * hour, 3, 10],
    [raw.shortPubDate, day, 0, 4], [raw.shortRssPubDate, day, 0, 4]] as const;
  const date = localDate(span.from, KST);
  const candidates = anchors.flatMap(([value, age, first, last]) => {
    const issued = wall(value, KST);
    if (!timely(issued, e)) return [];
    if (date < localDate(add(issued, first * day), KST) || date > localDate(add(issued, last * day), KST)) return [];
    return [add(issued, age)];
  });
  const viable = candidates.filter(expiry => compareInstant(e.at, expiry) < 0);
  const bounds = viable.length ? viable : candidates;
  return bounds[0] ? bounds.reduce(earlier) : undefined;
}

function extrema(
  e: Evidence, row: Wire, source: PrimarySource, span: Span, units: WireUnits, expiresAt: string | undefined,
) {
  const min = convertedTemperature(row.tmn, units.temperatureUnit, source);
  const max = convertedTemperature(row.tmx, units.temperatureUnit, source);
  if (min !== undefined && max !== undefined && min > max) {
    e.gap('coverage_mismatch', 'temperature', span);
    return;
  }
  if (min === undefined || max === undefined) e.gap('missing_field', 'temperature', span);
  for (const [statistic, value] of [['min', min], ['max', max]] as const) {
    if (value === undefined) continue;
    e.add(source, {
      metric: 'temperature', statistic, value, unit: units.temperatureUnit, basis: 'forecast', coverage: 'aggregate',
      source, ...span, ...(expiresAt ? { expiresAt: earlier(expiresAt, span.until) } : {}),
    });
  }
}

function daily(
  e: Evidence, raw: Wire, source: PrimarySource, units: WireUnits, includeExtrema: boolean, civilZone: string | undefined,
) {
  const domainZone = source === 'KMA' ? KST : civilZone;
  if (!domainZone) {
    if (includeExtrema && e.wants('temperature')) e.gap('unknown_zone', 'temperature');
    if (e.wants('uv')) e.gap('unknown_zone', 'uv');
    if (e.wants('wind') && e.request.query.name === 'get_weather' && e.request.query.arguments.view !== 'briefing') {
      e.gap('unknown_zone', 'wind');
    }
    return;
  }
  const currentDay = localDate(e.at, domainZone);
  const mid = record(raw.midData);
  const status = record(mid.dailyStatus);
  const missingDates = Array.isArray(status.unavailableDates) ? status.unavailableDates : [];
  const days = source === 'KMA' ? rows(mid.dailyData) : rows(raw.daily);
  const extremeUnitsOk = includeExtrema && e.wants('temperature') &&
    matchUnit(e, raw, units, 'temperatureUnit', 'temperature');
  const dateCounts = new Map<unknown, number>();
  for (const row of days) dateCounts.set(row.date, (dateCounts.get(row.date) ?? 0) + 1);
  for (const row of days) {
    const span = calendarSpan(row.date, domainZone);
    if (!span || !overlaps(span, e.window) || localDate(span.from, domainZone) < currentDay) continue;
    if (extremeUnitsOk) {
      if ((dateCounts.get(row.date) ?? 0) > 1 || missingDates.includes(row.date)) {
        e.gap('coverage_mismatch', 'temperature', span);
      } else {
        extrema(e, row, source, span, units, source === 'KMA' ? domesticDailyExpiry(e, raw, span) : worldFreshness(e, raw, civilZone));
      }
    }
    const uv = number(source === 'KMA' ? row.ultrv : row.uvIndex);
    const expires = source === 'KMA' ? span.until : worldFreshness(e, raw, civilZone);
    forecast(e, source, 'uv', uv, 'index', span, 'aggregate', expires);

    if (source !== 'KMA') {
      // This field keeps the API's daily maximum wind semantics. The aggregate
      // coverage keeps it distinct from an instantaneous wind reading.
      if (matchUnit(e, raw, units, 'windSpeedUnit', 'wind')) {
        forecast(e, 'VC', 'wind', number(row.wsd), units.windSpeedUnit, span, 'aggregate', expires);
      }
      continue;
    }
    const food = number(row.fsnGrade, 0, 3);
    if (food !== undefined && Number.isInteger(food) && number(row.fsn, 0, 100) !== undefined) {
      forecast(e, 'MFDS', 'food_safety', food, 'grade', span, 'aggregate', span.until);
    }
    for (const [field, name] of [['flowerWoody', 'oak'], ['flowerPine', 'pine'], ['flowerWeeds', 'weeds']] as const) {
      const grade = number(row[field + 'Grade'], 0, 3);
      if (grade !== undefined && Number.isInteger(grade) && number(row[field]) !== undefined) {
        forecast(e, 'KMA', 'pollen', 'kma_' + name + '_grade_' + grade, 'category', span, 'aggregate', span.until,
          undefined, { variant: name });
      }
    }
  }
}

export function readPrimary(e: Evidence, raw: Wire, source: PrimarySource, units: WireUnits, civilZone: string | undefined) {
  const { query } = e.request;
  const { time } = query.arguments;
  const isWeather = query.name === 'get_weather';
  const dailyOnly = isWeather && (query.arguments.view === 'daily' || query.arguments.view === 'life');
  const briefing = isWeather && query.arguments.view === 'briefing';
  if (time.kind === 'now' && !dailyOnly && query.name !== 'get_precipitation') observedWeather(e, raw, source, units, civilZone);
  if (time.kind !== 'now' || query.name === 'get_precipitation' || query.name === 'get_activity_advice' ||
    (isWeather && query.arguments.view === 'hourly')) {
    if (!dailyOnly && source === 'KMA') kmaHours(e, raw, units);
    if (!dailyOnly && source === 'VC') worldHours(e, raw, civilZone);
  }
  if (dailyOnly || briefing) daily(e, raw, source, units, isWeather && query.arguments.view === 'daily', civilZone);
  if (source === 'KMA' && briefing && time.kind === 'now' && !query.arguments.metrics) ranked(e, record(raw.current));
  if (source === 'KMA' && e.wants('warning')) {
    const hasWarnings = rows(record(raw.current).specialInfo).length > 0;
    e.gap(hasWarnings ? 'missing_validity' : 'missing_field', 'warning', undefined, false);
  }
}
