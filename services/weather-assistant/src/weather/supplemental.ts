import { compareInstant } from '../instants.js';
import { pollutants } from '../schema.js';
import type { AirStandard, Fact, FactMetric } from '../schema.js';
import { overlaps } from '../validation.js';
import { add, calendarSpan, day, earlier, hour, isCivilStamp, KST, label, number, pointMatches, record, rows, stamp, wall } from './evidence.js';
import type { Evidence, WeatherSource, WeatherTarget, Wire } from './evidence.js';

export type Pollutant = typeof pollutants[number];

const airSources = {
  airkorea: 'airkorea', kaq: 'kaq', google: 'google_air', openweather: 'openweather',
  visualcrossing: 'visualcrossing', waqi: 'waqi',
} as const;
const pollenSources = { google: 'google_pollen', cams_europe: 'cams_europe' } as const;

export const airForecastSources = ['google_air', 'openweather'] as const;
export const pollenForecastSources = Object.values(pollenSources);

function knownSource<T extends Readonly<Record<string, WeatherSource>>>(sources: T, value: unknown) {
  return typeof value === 'string' && Object.hasOwn(sources, value) ? sources[value] : undefined;
}

function airUnit(pollutant: Pollutant): Fact['unit'] {
  return pollutant === 'aqi' ? 'index' : pollutant === 'pm25' || pollutant === 'pm10' ? 'µg/m³' : 'ppm';
}

function pollutantNeeded(e: Evidence, code: Pollutant) {
  const query = e.request.query;
  return e.wants(code) && (query.name !== 'get_air_quality' || query.arguments.pollutant === code);
}

export function readBaseAir(e: Evidence, raw: Wire, standard: AirStandard, forecastNeeded: boolean, civilZone: string | undefined) {
  const selected = rows(raw.airInfoList)[0] ?? record(raw.airInfo);
  const unitsValid = record(raw.units).airUnit === standard;
  if (!unitsValid) e.gap('coverage_mismatch', 'air_grade');
  for (const code of pollutants.filter(code => pollutantNeeded(e, code))) {
    // AirKorea results are ordered by the server's station selection. Do not
    // merge a farther station's grade or AQI with a selected concentration.
    if (!Object.keys(selected).length) continue;
    const last = record(selected.last);
    const provider = last.source ?? selected.source;
    const source = knownSource(airSources, provider);
    if (!source || typeof provider !== 'string') {
      e.gap('unsupported_region', code);
      continue;
    }
    if (last.source !== undefined && selected.source !== undefined && last.source !== selected.source) {
      e.gap('coverage_mismatch', code);
      continue;
    }
    const reading = number(last[code + 'Value']);
    const credit = label(last.attribution ?? selected.attribution);
    // Converted legacy indices and modeled values never become concentrations.
    // WAQI concentration recovery from an index is intentionally unsupported.
    const concentrationsVerified = provider !== 'waqi';
    if (reading !== undefined && (code === 'aqi' ? unitsValid : concentrationsVerified)) {
      const at = raw.source === 'KMA' && provider === 'airkorea'
        ? wall(last.dataTime, KST)
        : stamp(last.observedAt) ?? wall(last.dataTime, raw.source === 'KMA' ? KST : civilZone);
      if (!at || compareInstant(at, e.at) > 0) {
        e.gap(!at && raw.source === 'VC' && !civilZone && isCivilStamp(last.dataTime) ? 'unknown_zone' : 'unknown_observation', code);
      } else if (provider === 'waqi' && !credit) {
        e.gap('approval_missing', code);
      } else {
        const observed = {
          basis: 'observed' as const, coverage: 'instant' as const, source: provider,
          from: at, until: at, observedAt: at, expiresAt: add(at, 8 * hour),
        };
        e.add(source, {
          ...observed, metric: code, value: reading, unit: airUnit(code), ...(code === 'aqi' ? { standard } : {}),
        }, credit ? { credit } : {});
        const grade = number(last[code + 'Grade'], 1, standard.startsWith('airkorea') ? 4 : 6);
        if (unitsValid && grade !== undefined && Number.isInteger(grade)) {
          e.add(source, { ...observed, metric: 'air_grade', pollutant: code, standard, value: grade, unit: 'grade' },
            credit ? { credit } : {});
        }
      }
    }
    if (!forecastNeeded || raw.source !== 'KMA') continue;
    const forecastSource = selected.forecastSource;
    if (forecastSource !== 'kaq' && forecastSource !== 'airkorea') continue;
    if (!label(selected.forecastStationName)) {
      e.gap('coverage_mismatch', code);
      continue;
    }
    // The AQI chart merges pollutant indices. That is not an independent
    // concentration or a verified standalone integrated-index forecast.
    if (code !== 'pm25' && code !== 'pm10') continue;
    for (const row of rows(record(record(selected.pollutants)[code]).hourly)) {
      const issued = wall(row.pubDate, KST);
      const valid = wall(row.date, KST);
      if (!valid || compareInstant(valid, e.at) < 0 || !overlaps({ from: valid, until: valid }, e.window)) continue;
      if (!issued || compareInstant(issued, e.at) > 0 || compareInstant(issued, valid) > 0) {
        e.gap('missing_validity', code);
        continue;
      }
      const value = number(row.val);
      if (value === undefined) continue;
      const expiresAt = earlier(add(issued, (forecastSource === 'kaq' ? 15 : 9) * hour), add(valid, hour));
      const forecast = {
        basis: 'forecast' as const, coverage: 'instant' as const, source: forecastSource,
        from: valid, until: valid, issuedAt: issued, expiresAt,
      };
      e.add(forecastSource, { ...forecast, metric: code, unit: airUnit(code), value });
      const grade = number(row.grade, 1, standard.startsWith('airkorea') ? 4 : 6);
      if (unitsValid && grade !== undefined && Number.isInteger(grade)) {
        e.add(forecastSource, { ...forecast, metric: 'air_grade', pollutant: code, standard, value: grade, unit: 'grade' });
      }
    }
  }
}

export function readAirForecast(e: Evidence, raw: Wire, field: FactMetric) {
  const provider = raw.source;
  const source = knownSource(airSources, provider);
  if (!source || typeof provider !== 'string' || (source !== 'google_air' && source !== 'openweather')) {
    e.gap(raw.available === false ? 'provider_unavailable' : 'coverage_mismatch', field);
    return;
  }
  const retrieved = stamp(raw.retrievedAt);
  const credit = label(raw.attribution);
  if (!e.approved(source) || !credit) return e.gap('approval_missing', field);
  if (!retrieved || compareInstant(retrieved, e.now) > 0) return e.gap('missing_validity', field);

  for (const row of rows(raw.rows)) {
    const at = stamp(row.at);
    if (!at) continue;
    // The wire's Google UAQI and local indexes and OpenWeather 1–5 scale
    // have no verified equivalence to the assistant's four standards.
    for (const code of pollutants.filter(code => code !== 'aqi' && pollutantNeeded(e, code))) {
      const value = number(record(row.pollutants)[code]);
      if (value === undefined) continue;
      e.add(source, {
        metric: code, value, unit: airUnit(code), basis: 'forecast', coverage: 'instant', source: provider,
        from: at, until: at, expiresAt: earlier(add(retrieved, hour), add(at, hour)),
      }, { credit });
    }
  }
  if (!e.facts.some(fact => fact.metric === field && fact.basis === 'forecast')) {
    e.gap(field === 'aqi' ? 'coverage_mismatch' : 'gap', field);
  }
}

export function readPollenForecast(e: Evidence, raw: Wire, country: string | undefined) {
  const source = knownSource(pollenSources, raw.source);
  if (!source) return e.gap(raw.available === false ? 'provider_unavailable' : 'coverage_mismatch', 'pollen');
  const credit = label(raw.attribution);
  if (!e.approved(source) || !credit) return e.gap('approval_missing', 'pollen');
  if (!country || raw.region !== country) return e.gap('coverage_mismatch', 'pollen');
  const retrieved = stamp(raw.retrievedAt);
  if (!retrieved || compareInstant(retrieved, e.now) > 0) return e.gap('missing_validity', 'pollen');
  const expires = add(retrieved, day);
  if (compareInstant(expires, e.now) <= 0) return e.gap('expired', 'pollen');
  if (source === 'cams_europe') {
    // The assistant contract has no grains/m³ unit. Never expose this
    // concentration as a Google index or a KMA risk grade.
    for (const row of rows(raw.days)) {
      const span = calendarSpan(row.dateLocal, e.zone);
      if (span && overlaps(span, e.window)) e.gap('coverage_mismatch', 'pollen', span);
    }
    return;
  }
  for (const row of rows(raw.days)) {
    const span = calendarSpan(row.dateUtc, 'UTC');
    if (!span) continue;
    for (const [group, entries] of [['type', row.types], ['plant', row.plants]] as const) {
      for (const entry of rows(entries)) {
        const index = number(entry.index, 0, 5);
        if (index === undefined || !Number.isInteger(index) || typeof entry.code !== 'string' ||
          !/^[A-Z][A-Z0-9_]{0,63}$/.test(entry.code)) continue;
        e.add(source, {
          metric: 'pollen', value: group + '_' + entry.code + '_index_' + index, unit: 'category',
          basis: 'forecast', coverage: 'aggregate', source: 'google', ...span,
          expiresAt: earlier(expires, span.until),
        }, { credit, variant: group + ':' + entry.code });
      }
    }
  }
}

export function warningSource(country: string | undefined): 'AEMET' | 'meteo-france' | undefined {
  return country === 'FR' ? 'meteo-france' : country === 'ES' ? 'AEMET' : undefined;
}

export function readWarnings(e: Evidence, raw: Wire, target: WeatherTarget, issuer: 'AEMET' | 'meteo-france') {
  const source = rows(raw.sources).find(item => item.issuer === issuer);
  const checked = stamp(raw.checkedAt);
  if (!source || !checked || compareInstant(checked, e.now) > 0 ||
    !pointMatches(raw.location, target, false)) return e.gap('coverage_mismatch', 'warning', undefined, false);
  if (source.state === 'unsupported') return e.gap('unsupported_region', 'warning', undefined, false);
  const area = record(source.area);
  const code = label(area.code);
  if (!code || record(raw.location).country !== (issuer === 'AEMET' ? 'ES' : 'FR')) {
    return e.gap('coverage_mismatch', 'warning', undefined, false);
  }
  const sourceExpiry = stamp(source.freshUntil);
  if (!sourceExpiry) return e.gap('missing_validity', 'warning', undefined, false);
  const fresh = earlier(sourceExpiry, add(checked, 5 * 60));
  if (compareInstant(fresh, e.now) <= 0) return e.gap('expired', 'warning', undefined, false);
  if (source.state !== 'current') e.gap('provider_unavailable', 'warning', undefined, false);
  const warnings = rows(raw.warnings);
  for (const row of warnings) {
    if (row.issuer !== issuer || record(row.area).code !== code) {
      e.gap('coverage_mismatch', 'warning', undefined, false);
      continue;
    }
    const effective = stamp(row.effectiveAt);
    const start = row.timing === 'period-maximum' ? stamp(row.periodStartsAt) : stamp(row.onsetAt) ?? effective;
    const until = stamp(row.expiresAt);
    const issued = stamp(row.sentAt);
    const event = label(row.event);
    if (!start || !until || compareInstant(start, until) >= 0 || !event) {
      e.gap('missing_validity', 'warning', undefined, false);
      continue;
    }
    e.add(issuer, {
      metric: 'warning', value: event, unit: 'category', coverage: row.timing === 'period-maximum' ? 'aggregate' : 'period',
      basis: 'forecast', source: issuer, from: start, until, expiresAt: earlier(fresh, until),
      ...(issued && compareInstant(issued, e.at) <= 0 ? { issuedAt: issued } : {}),
    }, { variant: typeof row.id === 'string' ? row.id : event });
  }
  if (source.state === 'current' && Array.isArray(raw.warnings) && warnings.length === 0) {
    if (e.request.query.arguments.time.kind === 'now' && compareInstant(checked, e.at) <= 0) {
      e.add(issuer, {
        metric: 'warning', value: 'none', unit: 'category', coverage: 'instant', basis: 'derived',
        source: issuer, from: e.at, until: e.at, expiresAt: fresh,
      });
    } else {
      e.gap('coverage_mismatch', 'warning', undefined, false);
    }
  }
}
