import {
  convertValue,
  formatValue,
  type CoordinateWarnings,
  type ForecastSelection,
  type Weather,
} from "@todayweather/core";
import { language, t, type MessageKey } from "./i18n";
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

const vigilanceGrade = (severity: string | undefined) =>
  severity === "Rouge" || severity === "Orange" || severity === "Jaune" ? severity : undefined;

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
    warning.starts === period.startMs && vigilanceGrade(warning.severity) === period.severity &&
    warning.periodMaximum === (period.timing === "period-maximum") &&
    (warning.end ?? -Infinity) > Math.max(now, period.startMs)));
  const description = (period: Period) => [original(period)?.event, period.severity].filter(Boolean).join(" · ");
  const named = new Set<string>();
  const lead = original(decision.lead);
  const describePeriod = (period: Period) => period.timing === "period-maximum"
    ? [description(period), t("forecast.periodMax"), civilDate(period.startMs, zone)].filter(Boolean).join(" · ")
    : [description(period), time(period.startMs)].filter(Boolean).join(" · ");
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

function label(key: string, values?: Record<string, string>) {
  return t(`forecast.text.${key}` as MessageKey, values);
}

export function kmaWarningName(warning: ActiveWarning) {
  if (language() === "ko" || warning.weatherCode == null || !Number.isInteger(warning.weatherCode) ||
      warning.weatherCode < 1 || warning.weatherCode > 13 || warning.levelCode == null ||
      !Number.isInteger(warning.levelCode) || warning.levelCode < 1 || warning.levelCode > 4) return warning.event;
  return label("kma_name", { hazard: label(`kma_hazard_${warning.weatherCode}`), level: label(`kma_level_${warning.levelCode}`) });
}

const species = {
  flowerWoody: "oak", flowerPine: "pine", flowerWeeds: "weeds",
  BIRCH: "birch", ALDER: "alder", GRASS: "grass", MUGWORT: "mugwort", OLIVE: "olive",
  RAGWEED: "ragweed", JAPANESE_CEDAR: "japanese_cedar", TREE: "tree", WEED: "weed", OAK: "oak", PINE: "pine",
} as const;

export function pollenSpecies(code: string | undefined) {
  const name = species[code as keyof typeof species];
  return name ? label(`pollen_${name}`) : undefined;
}

const airGrades = ["grade_good", "grade_moderate", "grade_unhealthy", "grade_very_unhealthy"];
const owmCategories = ["grade_good", "owm_fair", "grade_moderate", "owm_poor", "owm_very_poor"];
const pollenGrades = ["pollen_low", "pollen_moderate", "pollen_high", "pollen_very_high"];
const sources: Record<string, string> = {
  airkorea: "AirKorea", openweather: "OpenWeather", google: "Google Maps", visualcrossing: "Visual Crossing", kma: "KMA", cams_europe: "CAMS",
};

const wetLabels = ["", "forecast.rain", "forecast.mixed", "forecast.snow", "forecast.shower",
  "forecast.rain", "forecast.mixed", "forecast.snow"] as const;

function textForFact(
  fact: Fact | undefined,
  row: Row,
  weather: Weather | undefined,
  clock: (at: number) => string,
  zone: string | undefined,
  weatherClock: ForecastSelection["weatherClock"],
  airClock: ForecastSelection["airClock"],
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
    case "aqi": {
      const basis = row.kind === "onset" ? "air_onset" : row.kind === "forecast" ? "air_forecast"
        : airClock?.atMs === row.atMs ? { reference: "air_reference", observation: "air_observed", modeled: "air_modeled", unknown: undefined }[airClock.basis ?? "unknown"] : undefined;
      const category = value == null ? undefined : (fact?.scale === "owm" ? owmCategories : airGrades)[value - 1];
      const reading = fact?.scale === "airkorea" || fact?.scale === "owm"
        ? category === undefined ? undefined : label(category)
        : fact?.scale === "epa" || fact?.scale === "uaqi" ? numeric(value) : undefined;
      const scale = fact?.scale === "owm" ? label("owm") : fact?.scale === "epa" ? "US EPA AQI"
        : fact?.scale === "uaqi" ? t("regional.uaqi") : "AirKorea";
      return next(fact?.scale ? scale : t("pollutant.aqi"), reading, basis && label(basis),
        fact?.source && fact.source !== "airkorea" && fact.source !== "openweather" ? sources[fact.source] : undefined, fact?.station, clock(row.atMs));
    }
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
        value == null ? undefined : `${formatValue(convertValue(value, "wind", "m/s", units?.windSpeedUnit ?? "m/s"), 1)} ${units?.windSpeedUnit === "bft" ? "Bft" : units?.windSpeedUnit ?? "m/s"}`, at);
    case "heat_feels":
      return next(t("metric.feelsLike"), temperature(fact?.feelsC, fact?.feelsF), at);
    case "comparison": {
      const delta = fact?.highC !== undefined && fact.lowC !== undefined
        ? (convertValue(fact.highC, "temperature", "C", units?.temperatureUnit ?? "C") ?? fact.highC) -
          (convertValue(fact.lowC, "temperature", "C", units?.temperatureUnit ?? "C") ?? fact.lowC)
        : fact?.highF !== undefined && fact.lowF !== undefined ? fact.highF - fact.lowF : undefined;
      const unit = fact?.highC !== undefined && fact.lowC !== undefined ? units?.temperatureUnit ?? "C" : "F";
      return next(t("forecast.priorHour"), delta === undefined ? undefined : `${delta > 0 ? "+" : ""}${formatValue(delta, 1)}°${unit}`, at);
    }
    case "uv":
      return next("UV", numeric(value), at, row.kind === "window" && row.untilMs ? clock(row.untilMs) : undefined);
    case "wbgt_heat":
      return next(t("regional.wbgt"), temperature(value ?? undefined), at);
    case "night_heat":
      return next(t("regional.nightHeat"), temperature(value ?? undefined), at, row.untilMs ? clock(row.untilMs) : undefined);
    case "pollen": {
      const grade = value == null ? undefined : pollenGrades[value];
      const quantity = fact?.scale === "kma" ? grade && label(grade)
        : fact?.scale === "cams" && value != null ? `${numeric(value)} ${label("pollen_concentration")}`
        : fact?.scale === "google" && value != null ? `${label("pollen_index")} ${numeric(value)}` : undefined;
      const date = fact?.dateBasis === "utc"
        ? t("regional.utcDate", { day: new Date(row.atMs).toISOString().slice(0, 10) }) : civilDate(row.atMs, zone);
      return next(t("regional.pollen"), pollenSpecies(fact?.species), quantity, fact?.source && sources[fact.source], date, fact?.attribution);
    }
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
  const clock = (at: number) => zone ? instantText(new Date(at), zone) : "";
  return selection.rows.map((row, index) => {
    const message = { id: row.id, action: row.action };
    if (selection.owner === "ranked") return { ...message, ranked: true, text: selection.rankedPhrases[index] };
    const fact = matchingFact(selection, row);
    if (row.topic !== "warning") return { ...message, text: textForFact(fact, row, weather, clock, zone, selection.weatherClock, selection.airClock) };
    if (selection.vigilance?.lead.id === row.id)
      return { ...message, severity: selection.vigilance.lead.severity, text: frenchText(selection, warnings, now, clock, zone) };
    const warning = fact?.source === "kma"
      ? warnings.find(warning => warning.weatherCode === fact.kmaWeather && warning.levelCode === fact.kmaLevel)
      : unique(warnings.filter(warning => warning.id === row.id && warning.issuerId === fact?.source));
    const until = warning?.issuerId !== "meteo-france" && warning?.hazardEnd !== undefined &&
      warning.hazardEnd === row.untilMs ? clock(warning.hazardEnd) : undefined;
    return { ...message, severity: warning?.severity, text: [
      warning ? (warning.issuerId === "kma" ? kmaWarningName(warning) : warning.event) : t("regional.warning"), warning?.severity, warning?.scope,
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
