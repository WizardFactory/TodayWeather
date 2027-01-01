import {
  convertValue,
  formatValue,
  type CoordinateWarnings,
  type ForecastSelection,
  type Weather,
} from "@todayweather/core";
import { t } from "./i18n";
import { dateText, hourText, instantText } from "./locale";
import type { ActiveWarning } from "./regional-weather";

type Row = ForecastSelection["rows"][number];
type Fact = ForecastSelection["supportingFacts"][number];
type Period = NonNullable<ForecastSelection["vigilance"]>["lead"];

export type ForecastMessage = {
  id: string;
  text: string;
  action: Row["action"];
  ranked?: boolean;
  severity?: string;
};

export function presentationChange(selection: ForecastSelection, now: number, ...deadlines: number[]) {
  return Math.min(...[selection.nextChangeMs ?? Infinity, ...deadlines,
    ...selection.supportingFacts.map(fact => fact.eligibleUntilMs ?? Infinity)]
    .filter(at => Number.isFinite(at) && at > now));
}

export function hasWarningAuthority(response: CoordinateWarnings, country: string | null, now: number) {
  return !!country && country !== "KR" && response.location.country === country &&
    response.sources.some(source => source.state === "current" &&
      (country !== "FR" || source.issuer === "meteo-france") &&
      (country !== "ES" || source.issuer.toLowerCase() === "aemet") &&
      Date.parse(source.asOf ?? "") <= now && Date.parse(source.freshUntil ?? "") > now);
}

function unique<T>(values: T[]) {
  return values.length === 1 ? values[0] : undefined;
}

function matchingFact(selection: ForecastSelection, row: Row) {
  return unique(selection.supportingFacts.filter(fact =>
    fact.id === row.id && fact.kind === row.kind && fact.atMs === row.atMs &&
    (fact.topic === row.topic || row.kind === "range") && !fact.detailOnly &&
    fact.canonicalValue === row.canonicalValue));
}

const grade = (period: Period) => period.severity === "Rouge" ? 3
  : period.severity === "Orange" ? 2 : period.severity === "Jaune" ? 1 : 0;
const hazard = (period: Period) => `${period.department}:${period.eventCode}`;

function civilDate(at: number, zone?: string) {
  if (!zone) return undefined;
  const parts = new Intl.DateTimeFormat("en", {
    timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date(at));
  const civil = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return dateText(`${civil.year}-${civil.month}-${civil.day}`, true);
}

function frenchText(
  selection: ForecastSelection,
  warnings: ActiveWarning[],
  now: number,
  time: (at: number) => string,
  zone: string | undefined,
) {
  const decision = selection.vigilance!;
  const original = (period: Period) => unique(warnings.filter(warning =>
    warning.id === period.id && warning.issuerId === "meteo-france" &&
    warning.department === period.department && warning.eventCode === period.eventCode &&
    warning.starts === period.startMs && warning.severity === period.severity));
  const description = (period: Period) => [original(period)?.event, period.severity].filter(Boolean).join(" · ");
  const named = new Set<string>();
  const lead = original(decision.lead);
  const describePeriod = (period: Period) => period.timing === "period-maximum"
    ? [description(period), t("forecast.periodMax"), civilDate(period.startMs, zone)].filter(Boolean).join(" · ")
    : [description(period), time(period.startMs)].join(" · ");
  const leadText = lead ? describePeriod(decision.lead) : t("regional.warning");
  const clauses = [lead && decision.lead.startMs > now ? t("forecast.laterAlert", { alert: leadText }) : leadText];
  const strongest = decision.upgrades[0];
  const escalation = strongest?.peak ?? strongest?.next;
  const confirmedEscalation = escalation && original(escalation) ? escalation : undefined;
  if (confirmedEscalation) {
    named.add(hazard(confirmedEscalation));
    clauses.push(t("forecast.escalation", { alert: describePeriod(confirmedEscalation) }));
  }
  if (lead && lead.starts !== undefined && lead.starts <= now && (lead.end ?? -Infinity) > now) {
    const periods = selection.supportingFacts.map(fact => fact.vigilance).filter((period): period is Period => !!period);
    const active = new Set(periods.filter(period => {
      const warning = original(period);
      return grade(period) > 0 && period.startMs <= now && (warning?.end ?? -Infinity) > now;
    }).map(hazard));
    const later = periods.filter(period => {
      const warning = original(period);
      return period.startMs > now && grade(period) > grade(decision.lead) &&
        (warning?.end ?? -Infinity) > period.startMs && !active.has(hazard(period));
    }).sort((a, b) => grade(b) - grade(a) || a.startMs - b.startMs ||
      warnings.indexOf(original(a)!) - warnings.indexOf(original(b)!) || a.id.localeCompare(b.id))[0];
    if (later && (!confirmedEscalation || grade(later) > grade(confirmedEscalation))) {
      named.add(hazard(later));
      clauses.push(t("forecast.laterAlert", { alert: describePeriod(later) }));
    }
  }
  named.delete(hazard(decision.lead));
  // B counts hazards only in its eligible warning set, including future periods.
  const counted = new Set(warnings.filter(warning => warning.department && warning.eventCode)
    .map(warning => `${warning.department}:${warning.eventCode}`));
  const remaining = Math.max(0, selection.additionalWarningCount - [...named].filter(key => counted.has(key)).length);
  if (remaining) clauses.push(t("forecast.moreWarnings", { count: remaining }));
  return clauses.join(" · ");
}

const wetLabels = ["", "forecast.rain", "forecast.mixed", "forecast.snow", "forecast.shower",
  "forecast.rain", "forecast.mixed", "forecast.snow"] as const;

function textForFact(
  fact: Fact | undefined,
  row: Row,
  weather: Weather | undefined,
  clock: (at: number) => string,
  zone: string | undefined,
  weatherClock: ForecastSelection["weatherClock"],
) {
  const units = weather?.units;
  const at = weatherClock?.basis === "reference" && weatherClock.atMs === row.atMs &&
    (row.kind === "observation" || row.kind === "comparison")
    ? t("forecast.reference", { time: clock(row.atMs) }) : clock(row.atMs);
  const value = fact?.canonicalValue;
  const next = (label: string, ...parts: (string | undefined)[]) => [label, ...parts].filter(Boolean).join(" · ");
  const numeric = (number: number | undefined | null) => number == null ? undefined : formatValue(number, 1);
  const temperature = (c: number | undefined, f?: number) => c !== undefined
    ? `${formatValue(convertValue(c, "temperature", "C", units?.temperatureUnit ?? "C"), 1)}°${units?.temperatureUnit ?? "C"}`
    : f !== undefined ? `${formatValue(f)}°F` : undefined;
  if (row.kind === "range") {
    const high = temperature(fact?.highC, fact?.highF);
    const low = temperature(fact?.lowC, fact?.lowF);
    return next(high && low ? t("forecast.rangeValues", { high, low }) : t("forecast.range"), civilDate(row.atMs, zone));
  }
  switch (row.topic) {
    case "aqi":
      return next(t("pollutant.aqi"),
        row.kind === "onset" ? t("forecast.airOnset") : row.kind === "forecast" ? t("regional.pollutantTime") : undefined,
        fact?.source === "airkorea" ? "AirKorea" : fact?.source,
        fact?.station, fact?.standardCode ?? fact?.scale, numeric(value), at);
    case "rain": {
      if (row.kind === "interval")
        return next(t("forecast.precipitationSamples"), at, fact?.lastSampleMs === undefined ? undefined : clock(fact.lastSampleMs));
      const wet = fact?.wetType === undefined ? undefined : wetLabels[fact.wetType];
      const label = wet ? t(wet) : t("forecast.precipitation");
      return next(row.kind === "onset" ? t("forecast.onset", { event: label }) : label, at,
        row.kind === "observation" && value != null
          ? `${formatValue(convertValue(value, "precipitation", "mm", units?.precipitationUnit ?? "mm"), 1)} ${units?.precipitationUnit ?? "mm"}`
          : undefined);
    }
    case "wind_gust":
      return next(t(row.kind === "gust" ? "regional.gust" : "regional.sustained"),
        value == null ? undefined : `${formatValue(convertValue(value, "wind", "m/s", units?.windSpeedUnit ?? "m/s"), 1)} ${units?.windSpeedUnit ?? "m/s"}`, at);
    case "heat_feels":
      return next(t("metric.feelsLike"), temperature(fact?.feelsC, fact?.feelsF), at);
    case "comparison": {
      const delta = fact?.highC !== undefined && fact.lowC !== undefined
        ? (convertValue(fact.highC, "temperature", "C", units?.temperatureUnit ?? "C") ?? fact.highC) -
          (convertValue(fact.lowC, "temperature", "C", units?.temperatureUnit ?? "C") ?? fact.lowC)
        : fact?.highF !== undefined && fact.lowF !== undefined ? fact.highF - fact.lowF : undefined;
      const unit = fact?.highF !== undefined ? "F" : units?.temperatureUnit ?? "C";
      return next(t("forecast.priorHour"), delta === undefined ? undefined : `${delta > 0 ? "+" : ""}${formatValue(delta, 1)}°${unit}`, at);
    }
    case "uv":
      return next("UV", numeric(value), at, row.kind === "window" && row.untilMs ? clock(row.untilMs) : undefined);
    case "wbgt_heat":
      return next(t("regional.wbgt"), temperature(value ?? undefined), at);
    case "night_heat":
      return next(t("regional.nightHeat"), temperature(value ?? undefined), at, row.untilMs ? clock(row.untilMs) : undefined);
    case "pollen":
      return next(t("regional.pollen"), fact?.species, numeric(value), fact?.scale, fact?.source,
        fact?.dateBasis === "utc" ? t("regional.utcDate", { day: new Date(row.atMs).toISOString().slice(0, 10) }) : at);
    default:
      return next(t("weather.now"), at);
  }
}

export function forecastMessages(
  selection: ForecastSelection,
  weather: Weather | undefined,
  warnings: ActiveWarning[],
  zone: string | undefined,
  now: number,
): ForecastMessage[] {
  const clock = (at: number) => zone ? instantText(new Date(at), zone) : new Date(at).toISOString();
  return selection.rows.map((row, index) => {
    const message = { id: row.id, action: row.action };
    if (selection.owner === "ranked") return { ...message, ranked: true, text: selection.rankedPhrases[index] };
    const fact = matchingFact(selection, row);
    if (row.topic !== "warning") return { ...message, text: textForFact(fact, row, weather, clock, zone, selection.weatherClock) };
    if (selection.vigilance?.lead.id === row.id)
      return { ...message, severity: selection.vigilance.lead.severity, text: frenchText(selection, warnings, now, clock, zone) };
    const warning = fact?.source === "kma"
      ? warnings.find(warning => warning.weatherCode === fact.kmaWeather && warning.levelCode === fact.kmaLevel)
      : unique(warnings.filter(warning => warning.id === row.id && warning.issuerId === fact?.source));
    const until = warning?.issuerId !== "meteo-france" && warning?.hazardEnd !== undefined &&
      warning.hazardEnd === row.untilMs ? clock(warning.hazardEnd) : undefined;
    return { ...message, severity: warning?.severity, text: [
      warning?.event ?? t("regional.warning"), warning?.severity, warning?.scope,
      fact?.periodStartMs === undefined ? undefined : clock(fact.periodStartMs), until,
      selection.additionalWarningCount ? t("forecast.moreWarnings", { count: selection.additionalWarningCount }) : undefined,
    ].filter(Boolean).join(" · ") };
  });
}

export function forecastSlotLabel(at: string) {
  return `${dateText(at, true)} · ${hourText(at)}`;
}

export function forecastHourLabels(times: number[], time: { zone: string; wallStamp: (at: number) => string }) {
  const stamps = new Map([...new Set(times)].map(at => [at, time.wallStamp(at)]));
  const counts = new Map<string, number>();
  for (const stamp of stamps.values()) counts.set(stamp, (counts.get(stamp) ?? 0) + 1);
  const offset = new Intl.DateTimeFormat("en", { timeZone: time.zone, timeZoneName: "shortOffset" });
  return new Map([...stamps].map(([at, stamp]) => {
    const suffix = counts.get(stamp) === 1 ? "" : offset.formatToParts(at).find(part => part.type === "timeZoneName")?.value;
    return [at, [forecastSlotLabel(stamp), suffix].filter(Boolean).join(" · ")];
  }));
}
