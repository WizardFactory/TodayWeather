import { asInstant, compareInstant } from '../instants.js';
import type { Fact, FactMetric, Gap, Language, ResultSite } from '../schema.js';
import type { ResultDraft } from '../service.js';
import { presentationCatalogs, type Phrases } from './catalog.js';

const limit = 2048;
export const localizedDisplay: Record<Language, readonly [string, string, string, string, string]> = {
  en: ['Location', 'Clear', 'Partly cloudy', 'Mostly cloudy', 'Overcast'],
  es: ['Lugar', 'Despejado', 'Parcialmente nublado', 'Mayormente nublado', 'Cubierto'],
  ja: ['場所', '晴れ', '時々曇り', '曇りがち', '曇り'],
  de: ['Ort', 'Klar', 'Teilweise bewölkt', 'Überwiegend bewölkt', 'Bedeckt'],
  pt: ['Local', 'Céu limpo', 'Parcialmente nublado', 'Predominantemente nublado', 'Encoberto'],
  fr: ['Lieu', 'Dégagé', 'Partiellement nuageux', 'Très nuageux', 'Couvert'],
  ko: ['장소', '맑음', '구름 조금', '구름 많음', '흐림'],
};
export const skyCodes: Readonly<Record<string, 1 | 2 | 3 | 4>> = {
  clear: 1, partly_cloudy: 2, mostly_cloudy: 3, overcast: 4,
};

// Kept self-contained so the offline MCP card can use the same formatter.
export function pollenReading(value: unknown, phrases: Pick<Phrases, 'pollenKinds' | 'levels' | 'labels' | 'metrics'>): string {
  if (typeof value !== 'string' || value.trim() !== value) return phrases.labels.noReading;
  const kma = /^kma_(oak|pine|weeds)_grade_([0-3])$/.exec(value);
  const google = /^((?:type|plant)_[A-Z][A-Z0-9_]{0,63})_index_([0-5])$/.exec(value);
  const code = kma
    ? kma[1] === 'weeds' ? 'kma_weeds' : 'plant_' + kma[1]?.toUpperCase()
    : google?.[1];
  if (!code) return phrases.labels.noReading;
  const levels = ['none', 'very_low', 'low', 'moderate', 'high', 'very_high'] as const;
  const level = levels[kma ? Number(kma[2]) + 2 : Number(google?.[2])];
  if (!level) return phrases.labels.noReading;
  const label = Object.hasOwn(phrases.pollenKinds, code) ? phrases.pollenKinds[code] : phrases.metrics.pollen;
  return label + ': ' + phrases.levels[level];
}

export interface FormatContext {
  current?: boolean;
  placeCount?: number;
}
const airStandards = { airkorea: 'AirKorea', airkorea_who: 'AirKorea WHO', airnow: 'AirNow', aqicn: 'AQICN' };

function localTime(at: string, zone: string) {
  return asInstant(at).toZonedDateTimeISO(zone).toString({ timeZoneName: 'never' }).replace('T', ' ');
}

function timeSpan(from: string, until: string, zone: string) {
  const start = localTime(from, zone);
  return compareInstant(from, until) === 0 ? start : start + ' – ' + localTime(until, zone);
}

type Extrema = { fact: Fact; min?: string; max?: string };

export function formatWeatherResult(result: Readonly<ResultDraft>, context: FormatContext = {}): string {
  const phrases = presentationCatalogs[result.language];
  const localized = localizedDisplay[result.language];
  const { statuses, metrics, reasons, labels } = phrases;
  const number = new Intl.NumberFormat(result.language, { maximumSignificantDigits: 6 });
  const places = result.places ?? [];
  const siteFor = (id?: string) => places.find(site => site.id === id);
  const parts: string[] = result.status === 'ok' ? [] : [statuses[result.status]];
  const extra: string[] = [];

  function siteText(site: ResultSite) {
    const { window, zone, label, resolution, limitations } = site;
    const windowZone = window?.zone ?? zone;
    const when = window ? ' · ' + (context.current ? localTime(window.from, windowZone)
      : timeSpan(window.from, window.until, windowZone)) : '';
    const qualifier = resolution === 'exact' && window ? '' : ' · ' + phrases.resolution[resolution];
    if (limitations) extra.push(...limitations.map(limitation => label + ' — ' + limitation));
    return label + ' (' + windowZone + when + qualifier + ')';
  }

  function perSite(site: ResultSite | undefined, text: string) {
    return site ? site.label + ' — ' + text : text;
  }

  function measurement(metric: FactMetric, pollutant?: Fact['pollutant']) {
    return metrics[metric] + (pollutant ? ' (' + metrics[pollutant] + ')' : '');
  }

  function gapText(gap: Gap) {
    const site = siteFor(gap.site);
    const field = gap.field ? measurement(gap.field) + ' · ' : '';
    const when = gap.from && gap.until ? timeSpan(gap.from, gap.until, site?.zone ?? 'UTC') + ' · ' : '';
    return perSite(site, field + when + reasons[gap.reason]);
  }

  function factText(fact: Fact) {
    const site = siteFor(fact.site);
    const { metric, pollutant, basis, value, unit, standard, source, credit } = fact;
    const sky = metric === 'sky' && typeof value === 'string' && Object.hasOwn(skyCodes, value) ? skyCodes[value] : undefined;
    const measured = metric === 'pollen' ? pollenReading(value, phrases) : sky ? localized[sky] : typeof value === 'number' ? number.format(value)
      : metric === 'precipitation_type'
        ? phrases.wetTypes[value as keyof typeof phrases.wetTypes] : value;
    const symbol = unit === 'C' || unit === 'F' ? '°' + unit
      : ['category', 'text', 'index', 'grade'].includes(unit) ? '' : unit;
    const scale = standard ? ' (' + airStandards[standard] + ')' : '';
    const when = timeSpan(fact.from, fact.until, site?.zone ?? 'UTC');
    const attribution = source + (credit && credit !== source ? ' / ' + credit : '');
    return perSite(site, measurement(metric, pollutant) + ' · ' + phrases.basis[basis] + ' · ' +
      measured + (symbol ? ' ' + symbol : '') + scale + ' (' + when + ' · ' + attribution + ')');
  }

  function extremaText({ fact, min, max }: Extrema) {
    const site = siteFor(fact.site);
    const zone = site?.zone ?? 'UTC';
    const start = asInstant(fact.from).toZonedDateTimeISO(zone);
    const end = asInstant(fact.until).toZonedDateTimeISO(zone);
    const day = start.toPlainDate();
    const daily = start.toPlainTime().toString() === '00:00:00' &&
      end.toPlainTime().toString() === '00:00:00' && end.toPlainDate().equals(day.add({ days: 1 }));
    const period = daily ? day.toString() : timeSpan(fact.from, fact.until, zone);
    const attribution = [fact.source, fact.credit === fact.source ? undefined : fact.credit].filter(Boolean).join(' / ');
    return perSite(site, period + ' · ' + [min, max].filter(Boolean).join(' / ') + ' (' +
      phrases.basis[fact.basis] + ' · ' + attribution + ')');
  }

  const { decision, precipitation, choices, timeChoices } = result;
  if (places.length) parts.push(...places.map(siteText));
  if (decision?.kind === 'recommend') {
    const chosen = siteFor(decision.site);
    if (chosen) parts.push(labels.recommend + ' · ' + chosen.label);
    if (decision.action) parts.push(phrases.actions[decision.action]);
  } else if (decision?.kind === 'tie') {
    parts.push(labels.tie);
  } else if (decision) {
    parts.push(phrases.actions[decision.action]);
  }
  if (decision) parts.push(...decision.reasons.map(reason => reasons[reason]));

  const gaps = result.gaps ?? [];
  // Group by affected location, measurement and reason. Prefer specific spans
  // over a second unbounded copy of the same notice.
  const gapGroups = new Map<string, Gap[]>();
  for (const gap of gaps) {
    const key = JSON.stringify([gap.site, gap.field, gap.reason]);
    const group = gapGroups.get(key) ?? [];
    group.push(gap);
    gapGroups.set(key, group);
  }
  const gapNotes = [...gapGroups.values()].map(group => {
    const [first] = group;
    if (!first) return '';
    const site = siteFor(first.site);
    const spans = new Set(group.flatMap(gap => gap.from && gap.until
      ? [timeSpan(gap.from, gap.until, site?.zone ?? 'UTC')] : []));
    return gapText(first.from && first.until && spans.size === 1 ? first : {
      reason: first.reason,
      ...(first.site && { site: first.site }),
      ...(first.field && { field: first.field }),
    }) + ((!first.from || spans.size > 1) && spans.size ? ' (' + [...spans].slice(0, 3).join(' / ') + (spans.size > 3 ? ' / …' : '') + ')' : '');
  });
  if (precipitation) {
    const zone = places[0]?.zone ?? 'UTC';
    parts.push(phrases.precipitation[precipitation.state]);
    if (precipitation.firstWetAt) parts.push(labels.firstWetAt + ' · ' + localTime(precipitation.firstWetAt, zone));
    if (precipitation.onsetAt) parts.push(labels.onsetAt + ' · ' + localTime(precipitation.onsetAt, zone));
  }
  if (choices) {
    let previous: number | undefined;
    const multi = (context.placeCount ?? new Set(choices.map(choice => choice.inputIndex)).size) > 1;
    for (const [index, choice] of choices.entries()) {
      if (multi && choice.inputIndex !== previous) parts.push(localized[0] + ' ' + (choice.inputIndex + 1));
      parts.push(labels.choices + ' · ' + (index + 1) + ' · ' +
        [choice.label, choice.locality, choice.country].filter(Boolean).join(', '));
      previous = choice.inputIndex;
    }
  }
  if (timeChoices) {
    for (const choice of timeChoices) {
      const text = choice.options.map(option => choice.clock + ' (' + option.offset + ')').join(' / ');
      parts.push(labels.choices + ' · ' + perSite(places.find(site => site.inputIndex === choice.inputIndex),
        choice.localDate + ' ' + choice.zone + ' · ' + text));
    }
  }

  const factGroups = new Map<string, string>();
  const supporting = new Set(decision && decision.kind !== 'abstain' ? decision.facts : []);
  const supportingFacts: string[] = [];
  const extrema = new Map<string, Extrema>();
  for (const fact of result.facts ?? []) {
    const { statistic } = fact;
    if (statistic && typeof fact.value === 'number') {
      const key = JSON.stringify([
        fact.site, fact.from, fact.until, fact.unit, fact.basis, fact.source, fact.credit, fact.issuedAt,
      ]);
      const group = extrema.get(key) ?? { fact };
      group[statistic] = phrases.statistics[statistic] + ' ' + number.format(fact.value) + ' °' + fact.unit;
      extrema.set(key, group);
      continue;
    }
    const key = [fact.site, fact.metric, fact.pollutant, fact.standard].join('|');
    const text = factText(fact);
    if (supporting.has(fact.id)) supportingFacts.push(text);
    else if (factGroups.has(key)) extra.push(text);
    else factGroups.set(key, text);
  }
  const dailyFacts = [...extrema.values()].sort((a, b) => compareInstant(a.fact.from, b.fact.from)).map(extremaText);
  const usefulFacts = [...supportingFacts, ...dailyFacts, ...factGroups.values()];
  parts.push(...usefulFacts.slice(0, 6), ...gapNotes, ...usefulFacts.slice(6), ...extra);
  return boundedText(parts.length ? parts : [statuses[result.status]], labels.more);
}

function boundedText(parts: string[], more: string) {
  const unique = [...new Set(parts)];
  const summary = unique.join(' · ');
  if (summary.length <= limit) return summary;

  const available = limit - more.length - 3;
  const included: string[] = [];
  let used = 0;
  for (const part of unique) {
    if (used + part.length > available) continue;
    included.push(part);
    used += part.length + 3;
  }
  return [...included, more].join(' · ');
}
