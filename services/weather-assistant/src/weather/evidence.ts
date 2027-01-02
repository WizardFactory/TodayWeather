import { createHash } from 'node:crypto';
import { Temporal } from '@js-temporal/polyfill';
import { asInstant, civilInstants, compareInstant } from '../instants.js';
import { airEvidenceInScope, airForecastWindow, isAirMetric, overlaps, validateFact } from '../validation.js';
import type { EvidenceBundle, RankedRow } from '../evidence.js';
import type { Fact, FactMetric, Gap, GapReason } from '../schema.js';
import type { ReadRequest } from '../service.js';

export interface WeatherTarget {
  lat: number;
  lon: number;
  country?: string;
  private: boolean;
  slug?: string;
}

export const credits = {
  KMA: 'Korea Meteorological Administration',
  VC: 'Visual Crossing',
  MFDS: 'Ministry of Food and Drug Safety',
  airkorea: 'AirKorea',
  kaq: 'KAQ',
  google_air: 'Google Air Quality',
  google_pollen: 'Google Maps',
  openweather: 'OpenWeather',
  visualcrossing: 'Visual Crossing',
  waqi: 'World Air Quality Index Project',
  cams_europe: 'CAMS / Open-Meteo (CC BY 4.0)',
  AEMET: 'Agencia Estatal de Meteorología',
  'meteo-france': 'Météo-France',
} as const;

export type WeatherSource = keyof typeof credits;
export interface SourceApproval {
  dataUse: boolean;
  attribution: boolean;
}
export type SourceApprovals = Readonly<Partial<Record<WeatherSource, Readonly<SourceApproval>>>>;
export type Wire = Record<string, unknown>;
export type Request = ReadRequest<WeatherTarget>;
export type Span = Pick<Fact, 'from' | 'until'>;
type Candidate = Omit<Fact, 'id' | 'site' | 'retrievedAt' | 'credit' | 'expiresAt'> & {
  expiresAt?: string;
};

export const KST = 'Asia/Seoul';
export const hour = 3_600;
export const day = 24 * hour;

export function record(value: unknown): Wire {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Wire : {};
}

export function rows(value: unknown): Wire[] {
  return Array.isArray(value) ? value.map(record) : [];
}

export function number(value: unknown, min = 0, max = Infinity): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max ? value : undefined;
}

export function label(value: unknown): string | undefined {
  if (typeof value !== 'string' || !value.trim() || value.length > 160 ||
    /[\p{Cc}]|(?:\b[a-z][a-z0-9+.-]*:\/\/)|\b(?:https?|file|data|javascript):|[+-]?\d+\.\d+\s*[,/]\s*[+-]?\d+\.\d+/iu.test(value)) {
    return undefined;
  }
  return value.trim();
}

export function stamp(value: unknown): string | undefined {
  if (typeof value !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:[0-5]\d(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/u.test(value)) return;
  try {
    return asInstant(value).toString();
  } catch {
    return undefined;
  }
}

export function secondsStamp(value: unknown): string | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 253402300799
    ? asInstant(new Date(value * 1000).toISOString()).toString() : undefined;
}

export function add(at: string, seconds: number): string {
  return asInstant(at).add({ seconds }).toString();
}

export function earlier(left: string, right: string): string {
  return compareInstant(left, right) <= 0 ? left : right;
}

function calendarDate(value: unknown): string | undefined {
  if (typeof value !== 'string') return;
  const iso = /^\d{8}$/.test(value) ? value.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3') : value;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return;
  try {
    return Temporal.PlainDate.from(iso).toString();
  } catch {
    return undefined;
  }
}

export function calendarSpan(value: unknown, zone: string): Span | undefined {
  const date = calendarDate(value);
  if (!date) return;
  const start = Temporal.PlainDate.from(date);
  const from = start.toZonedDateTime(zone).toInstant().toString();
  const until = start.add({ days: 1 }).toZonedDateTime(zone).toInstant().toString();
  return compareInstant(from, until) < 0 ? { from, until } : undefined;
}

const civilTimePattern = /^(\d{4})[.-]?(\d{2})[.-]?(\d{2})[ T]?(\d{2}):?(\d{2})$/;

export function isCivilStamp(value: unknown): boolean {
  return typeof value === 'string' && civilTimePattern.test(value);
}

export function wall(value: unknown, zone: string | undefined): string | undefined {
  const iso = stamp(value);
  if (iso) return iso;
  if (!zone || typeof value !== 'string') return;
  const match = civilTimePattern.exec(value);
  if (!match) return;
  const date = calendarDate(match[1] + '-' + match[2] + '-' + match[3]);
  if (!date) return;
  if (match[4] === '24' && match[5] === '00') return calendarSpan(date, zone)?.until;
  if (Number(match[4]) >= 24 || Number(match[5]) >= 60) return;
  const options = civilInstants(date, match[4] + ':' + match[5], zone);
  return options.length === 1 ? options[0]?.toInstant().toString() : undefined;
}

export function slot(row: Wire, zone: string): string | undefined {
  if (typeof row.date !== 'string') return wall(row.dateObj, zone);
  const date = calendarDate(row.date);
  const time = typeof row.time === 'number' && Number.isInteger(row.time) && row.time >= 0 && row.time <= 24
    ? String(row.time) : row.time;
  const clock = typeof time === 'string' && /^\d{1,2}$/.test(time)
    ? time.padStart(2, '0') + ':00' : time;
  return date && typeof clock === 'string' ? wall(date + ' ' + clock, zone) : wall(row.dateObj, zone);
}

export function pointMatches(value: unknown, target: WeatherTarget, rounded: boolean): boolean {
  const location = record(value);
  const lat = number(location.lat, -90, 90);
  const lon = number(location.lon ?? location.long, -180, 180);
  if (lat === undefined || lon === undefined || !rounded) return lat === target.lat && lon === target.lon;
  return (lat === target.lat && lon === target.lon) ||
    (lat === Number(target.lat.toFixed(3)) && lon === Number(target.lon.toFixed(3)));
}

// Five sites share a 1,000-fact and 1,000-gap wire ceiling. Keep room
// for the evaluator's per-fact timing gaps.
const maxFacts = 144;
const maxGaps = 44;

export class Evidence {
  readonly facts: Fact[] = [];
  readonly gaps: Gap[] = [];
  readonly rankedRows: RankedRow[] = [];
  private readonly seenGaps = new Map<string, number>();
  private readonly seenFacts = new Map<string, Fact>();
  private readonly conflicts = new Set<string>();
  private exhausted = false;

  constructor(
    readonly request: Request,
    readonly now: string,
    private readonly approvals: SourceApprovals,
    readonly metrics: ReadonlySet<FactMetric>,
  ) {}

  get window() { return this.request.site.window; }
  get at() { return this.request.requestAt; }
  get zone() { return this.request.site.zone; }

  approved(source: WeatherSource) {
    return this.approvals[source]?.dataUse === true && this.approvals[source]?.attribution === true;
  }

  key(value: string) {
    return 'weather_' + createHash('sha256').update(this.request.site.id + '\0' + value).digest('hex').slice(0, 32);
  }

  wants(metric: FactMetric) {
    return this.metrics.has(metric);
  }

  gap(reason: GapReason, field?: FactMetric, span?: Span, essential?: boolean) {
    const key = JSON.stringify([reason, field, span?.from, span?.until]);
    const gap = {
      site: this.request.site.id, reason, ...(field ? { field } : {}), ...span,
      ...(essential === undefined ? {} : { essential }),
    };
    const previous = this.seenGaps.get(key);
    if (previous !== undefined) {
      if (this.gaps[previous]?.essential === false && essential !== false) this.gaps[previous] = gap;
      return;
    }
    if (this.gaps.length >= maxGaps - 1) return;
    this.seenGaps.set(key, this.gaps.length);
    this.gaps.push(gap);
  }

  add(
    approval: WeatherSource, candidate: Candidate,
    options: { credit?: string; allowOutside?: boolean; variant?: string } = {},
  ) {
    if (!this.wants(candidate.metric) ||
      (!options.allowOutside && candidate.basis !== 'observed' && !overlaps(candidate, this.window))) return;
    const isAir = isAirMetric(candidate.metric);
    const time = this.request.query.arguments.time;
    if (isAir && !airEvidenceInScope(candidate, time, this.window, this.at,
      this.request.query.name === 'compare_locations')) return;
    const essential = isAir && candidate.basis === 'observed' && airForecastWindow(time, this.window, this.at)
      ? false : undefined;
    const span = compareInstant(candidate.from, candidate.until) < 0 ? { from: candidate.from, until: candidate.until } : undefined;
    if (!this.approved(approval)) return this.gap('approval_missing', candidate.metric, span, essential);
    if (!candidate.expiresAt) return this.gap('missing_validity', candidate.metric, span, essential);
    if (compareInstant(candidate.expiresAt, this.now) <= 0) return this.gap('expired', candidate.metric, span, essential);
    if (this.facts.length >= maxFacts) {
      this.exhausted = true;
      return;
    }

    const key = JSON.stringify([
      candidate.metric, candidate.source, candidate.basis, candidate.coverage, candidate.statistic,
      candidate.standard, candidate.pollutant,
      candidate.from, candidate.until, options.variant,
    ]);
    const fact: Fact = {
      ...candidate, id: this.key(key), site: this.request.site.id,
      expiresAt: candidate.expiresAt, retrievedAt: this.at, credit: options.credit ?? credits[approval],
    };
    try {
      validateFact(fact);
    } catch {
      return this.gap('coverage_mismatch', candidate.metric, span, essential);
    }
    const previous = this.seenFacts.get(key);
    if (this.conflicts.has(key)) return;
    if (previous) {
      if (JSON.stringify(previous) !== JSON.stringify(fact)) {
        this.facts.splice(this.facts.indexOf(previous), 1);
        this.seenFacts.delete(key);
        this.conflicts.add(key);
        this.gap('coverage_mismatch', candidate.metric, span, essential);
      }
      return;
    }
    this.seenFacts.set(key, fact);
    this.facts.push(fact);
    if (fact.basis === 'forecast' && !fact.issuedAt) this.gap('unknown_issue', fact.metric);
    if (fact.basis === 'observed' && !fact.observedAt) this.gap('unknown_observation', fact.metric);
  }

  result(): EvidenceBundle {
    if (this.exhausted) this.gaps.push({ reason: 'budget', site: this.request.site.id });
    return { facts: this.facts, gaps: this.gaps, rankedRows: this.rankedRows };
  }
}
