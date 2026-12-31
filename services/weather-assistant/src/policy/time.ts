import { Temporal } from '@js-temporal/polyfill';
import { asInstant, civilInstants, localDate, validZone } from '../instants.js';
import type { Site, Time } from '../schema.js';
import type { TimeOutcome, WeatherAssistantDependencies } from '../service.js';
import { ContractError, validateTime } from '../validation.js';

export interface TimeResolverOptions<Context> {
  weekendConvention?: (zone: string, context: Context | undefined) => 'saturday-sunday' | undefined;
}

type CivilTime = Extract<Time, { kind: 'civil' }>;

const saturdaySundayZones = new Set([
  'Asia/Seoul', 'Asia/Tokyo', 'Asia/Singapore', 'Asia/Hong_Kong', 'Asia/Shanghai',
  'America/New_York', 'America/Los_Angeles', 'Europe/London', 'Europe/Paris', 'Europe/Berlin',
]);

const defaultWeekendConvention = (zone: string) => saturdaySundayZones.has(zone) ? 'saturday-sunday' : undefined;

function calendarDate(day: NonNullable<CivilTime['endDay']>, today: Temporal.PlainDate): Temporal.PlainDate {
  if (day === 'today') return today;
  if (day === 'tomorrow') return today.add({ days: 1 });
  if (day === 'weekend') return today.add({ days: 6 - today.dayOfWeek });
  return Temporal.PlainDate.from(day);
}

function windowFor(site: Site, start: Temporal.Instant, end: Temporal.Instant): TimeOutcome {
  if (Temporal.Instant.compare(start, end) >= 0) {
    throw new ContractError('request', 'Resolved time interval must increase');
  }
  const from = start.toString();
  return { status: 'ok', window: {
    zone: site.zone, from, until: end.toString(), localDate: localDate(from, site.zone),
    endLocalDate: localDate(end.subtract({ nanoseconds: 1 }).toString(), site.zone),
  } };
}

function clarifyClock(day: string, clock: string, zone: string, candidates: Temporal.ZonedDateTime[]): TimeOutcome {
  if (!candidates.length) return { status: 'needs_time', reason: 'time_gap' };
  // The wire timestamp supports minute offsets. Historical sub-minute offsets
  // require the caller to supply an absolute instant.
  if (candidates.some(item => item.offset.length !== 6)) return { status: 'needs_time', reason: 'time_choices' };
  return { status: 'needs_time', reason: 'time_fold', choices: {
    zone, localDate: day, clock,
    options: candidates.map(item => ({
      at: item.toString({ timeZoneName: 'never', calendarName: 'never' }), offset: item.offset,
    })),
  } };
}

export function createTimeResolver<Context = unknown>(
  options: TimeResolverOptions<Context> = {},
): WeatherAssistantDependencies<Context>['resolveTime'] {
  const weekendConvention = options.weekendConvention ?? defaultWeekendConvention;
  return (time, site, requestAt, context) => {
    const zone = time.kind === 'civil' ? time.zone ?? site.zone : site.zone;
    if (!validZone(zone) || !validZone(site.zone)) return { status: 'needs_time', reason: 'unknown_zone' };
    validateTime(time, site.zone, requestAt);
    if (time.kind === 'interval') return windowFor(site, asInstant(time.from), asInstant(time.until));
    if (time.kind !== 'civil') {
      const at = asInstant(time.kind === 'now' ? requestAt : time.at);
      return windowFor(site, at, at.add({ milliseconds: 1 }));
    }
    if (time.day === 'weekend' && weekendConvention(zone, context) !== 'saturday-sunday') {
      return { status: 'needs_time', reason: 'weekend_convention' };
    }
    const today = asInstant(requestAt).toZonedDateTimeISO(zone).toPlainDate();
    const day = calendarDate(time.day, today);
    const clock = time.clock ?? '00:00';
    const starts = civilInstants(day.toString(), clock, zone);
    const start = starts[time.fold === 'later' ? 1 : 0];
    if (!start || (starts.length > 1 && !time.fold)) return clarifyClock(day.toString(), clock, zone, starts);
    if (time.clock && !time.endDay) {
      return windowFor(site, start.toInstant(), start.toInstant().add({ hours: 1 }));
    }
    const endDay = time.endDay ? calendarDate(time.endDay, today) : day.add({ days: time.day === 'weekend' ? 2 : 1 });
    const endClock = time.endClock ?? '00:00';
    const ends = civilInstants(endDay.toString(), endClock, zone);
    if (ends.length !== 1 || !ends[0]) return clarifyClock(endDay.toString(), endClock, zone, ends);
    return windowFor(site, start.toInstant(), ends[0].toInstant());
  };
}
