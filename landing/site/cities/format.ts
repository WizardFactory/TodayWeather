import type { WebCatalog } from "../content/types.ts";
import type { Language } from "../manifest.ts";
import type { Amount } from "./weather.ts";

/**
 * A date or an hour in the form of the country, with its weekday and AM/PM in the words of the language alone:
 * "qui." and not "quinta" in Portugal, "AM" and not "a.m." in Canada.
 */
function writer(language: Language, locale: string, options: Intl.DateTimeFormatOptions): (ms: number) => string {
  const local = new Intl.DateTimeFormat(locale, options);
  const { hourCycle } = local.resolvedOptions();
  const common = new Intl.DateTimeFormat(language, { ...options, hourCycle });
  return (ms) => {
    const words = new Map(common.formatToParts(ms).map(({ type, value }) => [type, value]));
    return local.formatToParts(ms).map(({ type, value }) =>
      type === "weekday" || type === "dayPeriod" ? words.get(type) ?? value : value).join("");
  };
}

/**
 * Numbers, dates and hours of a city in its language and country. The WebApp's
 * web/src/locale.ts applies the same rules to one language at a time, which a
 * build of pages in several languages cannot use. A test compares the two.
 */
export function formatsFor(language: Language, country: string) {
  const locale = `${language}-${country}`;
  // The text is already local time, so it is read and written as UTC.
  const hours = writer(language, locale, { hour: "numeric", minute: "2-digit", timeZone: "UTC" });
  const dates = writer(language, locale, { month: "numeric", day: "numeric", weekday: "short", timeZone: "UTC" });
  return {
    number(value: number, digits = 0): string {
      // Never "-0", as in the core's formatValue.
      const safe = value <= 0 && Math.abs(value) * 10 ** digits < 0.5 ? 0 : value;
      return new Intl.NumberFormat(locale, { maximumFractionDigits: digits }).format(safe);
    },
    hour: (at: string): string => hours(Date.parse(`${at.slice(0, 16)}Z`)),
    date: (at: string): string => dates(Date.parse(`${at.slice(0, 10)}T12:00Z`)),
  };
}

export type Formats = ReturnType<typeof formatsFor>;

/** Fills the `{name}` places of a catalog text. */
export function fill(text: string, values: Readonly<Record<string, string>>): string {
  return text.replace(/\{(\w+)\}/g, (place, name: string) => values[name] ?? place);
}

/**
 * A rain or snow amount with the hours it covers, worded as in web/src/format.ts:
 * a positive amount never reads as zero, and a KMA category reads as its range.
 */
export function amountText({ value, hours, basis }: Amount, unit: string, web: WebCatalog, { number }: Formats): string {
  const digits = unit === "in" ? 2 : 1;
  const floor = 10 ** -digits;
  const plain = (amount: number) => amount > 0 && amount < floor ? `<${number(floor, digits)}` : number(amount, digits);
  if (value === 0) return `0 ${unit}`;
  let text = `${plain(value)} ${unit}`;
  if (basis === "category" && value >= 50) text = fill(web["amount.atLeast"], { value: plain(50), unit });
  else if (basis === "category" && value >= 30) text = `${plain(30)}~${plain(50)} ${unit}`;
  else if (basis === "category" && value <= 1) text = fill(web["amount.atMost"], { value: plain(1), unit });
  else if (basis !== "exact") text = fill(web["amount.about"], { value: plain(value), unit });
  return hours ? `${text} (${fill(web["rain.suffix.hours"], { hours: number(hours) })})` : text;
}
