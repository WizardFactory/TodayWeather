import { Temporal } from '@js-temporal/polyfill';

export function asInstant(value: string): Temporal.Instant {
  return Temporal.Instant.from(value);
}

export function compareInstant(left: string, right: string): number {
  return Temporal.Instant.compare(left, right);
}

export function validZone(zone: string): boolean {
  if (!/^[A-Za-z][A-Za-z0-9_+/-]*$/.test(zone)) return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

export function localDate(instant: string, zone: string): string {
  return asInstant(instant).toZonedDateTimeISO(zone).toPlainDate().toString();
}

/** The UTC instants which really display this clock time, ordered earlier first. */
export function civilInstants(day: string, clock: string, zone: string): Temporal.ZonedDateTime[] {
  const civil = Temporal.PlainDateTime.from(day + 'T' + clock);
  const earlier = civil.toZonedDateTime(zone, { disambiguation: 'earlier' });
  if (!earlier.toPlainDateTime().equals(civil)) return [];
  const later = civil.toZonedDateTime(zone, { disambiguation: 'later' });
  return earlier.equals(later) ? [earlier] : [earlier, later];
}
