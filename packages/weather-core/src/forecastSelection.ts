import { viewedCityProfile, type Tier1Key } from "./regionalPolicy";

export const SELECTION_HOUR_MS = 3_600_000;

export type SelectionTopic = Tier1Key | "immediate" | "rain" | "comparison" | "observed" | "range";
export type SelectionKind = "warning" | "observation" | "forecast" | "gust" | "sustained" |
  "interval" | "window" | "day" | "comparison" | "onset" | "range" | "air" | "weather" | "thermal" | "uv" | "term";
export type SelectionAction = "warnings" | "air";
export type SelectionScope = {
  placeId: string;
  country: string | null;
  generation: string;
  language: string;
  airUnit: string;
  version: string;
  status: "live" | "failed" | "cache" | "offline" | "unavailable";
};

/** Instants are absolute. Reference time is available even where measurement time is unproven. */
export type SelectionClock = {
  atMs: number;
  eligibleUntilMs?: number;
  precision?: "hour" | "minute" | "instant";
  basis?: "reference" | "observation" | "modeled";
};

/** Facts admitted by the adapters retain original source and scope, including detail-only evidence. */
export type HazardPeriod = { start: number; end?: number };

export type VigilancePeriod = {
  id: string;
  department: string;
  eventCode: string;
  severity?: "Jaune" | "Orange" | "Rouge";
  timing: "interval" | "period-maximum";
  startMs: number;
  endsAtMs?: number;
};

type VigilanceUpgrade = { next: VigilancePeriod; peak?: VigilancePeriod };
type VigilanceDecision = { lead: VigilancePeriod; upgrades: VigilanceUpgrade[]; continuationIds: string[] };

export type SelectionFact = {
  vigilance?: VigilancePeriod;
  id: string;
  topic: SelectionTopic;
  kind: SelectionKind;
  atMs: number;
  untilMs?: number;
  eligibleFromMs?: number;
  eligibleUntilMs?: number;
  canonicalValue: number | null;
  action?: SelectionAction;
  source?: string;
  sourceOrder?: number;
  placeId?: string;
  generation?: string;
  scale?: string;
  standardCode?: string;
  authority?: number;
  identity?: string;
  revision?: number;
  kmaWeather?: number;
  kmaLevel?: number;
  hazard?: string;
  covers?: readonly SelectionTopic[];
  horizonHours?: number;
  local?: boolean;
  detailOnly?: boolean;
  lowC?: number;
  highC?: number;
  dateBasis?: "utc" | "local";
  attribution?: string;
  retrievedAtMs?: number;
  publicationAtMs?: number;
  temperatureC?: number;
  feelsC?: number;
  previousAtMs?: number;
  temperatureF?: number;
  feelsF?: number;
  lowF?: number;
  highF?: number;
  wetType?: number;
  lastSampleMs?: number;
  peakAtMs?: number;
  species?: string;
  station?: string;
  periodStartMs?: number;
  updateMs?: number;
  dependsOnCurrent?: boolean;
  coverage?: HazardPeriod[];
};

export type SelectionRankedRow = {
  id: string;
  text: string;
  kind: SelectionKind;
  validFrom: number;
  expiresAt: number;
};

export type SelectionInput = {
  /** New evidence can become eligible even when there is no current candidate. */
  reevaluateAtMs?: number;
  facts: readonly SelectionFact[];
  rankedContext?: boolean;
  ranked?: readonly SelectionRankedRow[];
  weatherClock?: SelectionClock | null;
  airClock?: SelectionClock | null;
};

export type SelectionRow = {
  id: string;
  topic: SelectionTopic;
  kind: SelectionKind;
  atMs: number;
  untilMs: number | null;
  eligibleUntilMs: number | null;
  canonicalValue: number | null;
  action: SelectionAction | null;
};

export type SelectionDecision = {
  owner: "ranked" | "structured" | "compatibility";
  rows: SelectionRow[];
  supportingIds: string[];
  groupedIds: string[];
  nextChangeMs: number | null;
  pairing: "matched" | "distinct" | "unknown";
  weatherAtMs: number | null;
  airAtMs: number | null;
  weatherEligibleUntilMs: number | null;
  airEligibleUntilMs: number | null;
  weatherPrecision: SelectionClock["precision"] | null;
};

export type ForecastSelection = SelectionDecision & {
  vigilance?: VigilanceDecision;
  supportingFacts: SelectionFact[];
  rankedPhrases: string[];
  additionalWarningCount: number;
  weatherClock: SelectionClock | null;
  airClock: SelectionClock | null;
};

const hour = SELECTION_HOUR_MS;
const sameScope = (fact: SelectionFact, scope: SelectionScope) =>
  (fact.placeId === undefined || fact.placeId === scope.placeId) &&
  (fact.generation === undefined || fact.generation === scope.generation);
const lexical = (a: string, b: string) => a < b ? -1 : a === b ? 0 : 1;
const thermal: readonly SelectionTopic[] = ["heat_feels", "night_heat", "wbgt_heat"];
const observation = (fact: SelectionFact) => fact.kind === "observation";
const forecastPoint = (fact: SelectionFact) =>
  fact.kind === "forecast" || fact.kind === "gust" || fact.kind === "sustained";
const number = (value: number | null, threshold: number) =>
  value !== null && Number.isFinite(value) && value >= threshold;

function airQualified(fact: SelectionFact) {
  const value = fact.canonicalValue;
  switch (fact.scale) {
    case "epa": return number(value, 101);
    case "airkorea": return value === 3 || value === 4;
    case "owm": return value === 4 || value === 5;
    case "uaqi": return !observation(fact) && number(value, 0) && value! <= 39;
    default: return false;
  }
}

function urgency(fact: SelectionFact, profile: readonly Tier1Key[]) {
  switch (fact.topic) {
    case "warning": return 0;
    case "immediate": return 1;
    case "aqi": if (observation(fact)) return 2; break;
    case "rain": return 3;
    case "comparison": return 20;
    case "observed": return 21;
    case "range": return 22;
  }
  const rank = profile.indexOf(fact.topic as Tier1Key);
  return rank < 0 ? Infinity : 4 + rank;
}

function qualified(fact: SelectionFact, country: string | null) {
  if (fact.kind === "onset" && (fact.eligibleFromMs == null || fact.eligibleUntilMs == null ||
      fact.eligibleUntilMs > fact.atMs)) return false;
  if (fact.detailOnly || (fact.canonicalValue !== null && !Number.isFinite(fact.canonicalValue))) return false;
  const value = fact.canonicalValue;
  switch (fact.topic) {
    case "aqi": return airQualified(fact);
    case "wind_gust": return fact.scale !== "bft" && number(value, 10.8);
    case "heat_feels": return number(value, 3);
    case "wbgt_heat": return number(value, 25);
    case "night_heat": return fact.kind === "interval" && number(value, 20);
    case "uv": return number(value, fact.kind === "window" && ["AU", "NZ", "CL"].includes(country ?? "") ? 3 : 6);
    case "pollen": return number(value, fact.scale === "cams" ? 10 : fact.scale === "kma" ? 2 : 3);
    case "rain": return fact.lastSampleMs !== undefined || !!fact.wetType || number(value, Number.MIN_VALUE) || fact.kind === "onset";
    case "comparison": return number(value, fact.kind === "range" ? 12 : 0);
    default: return true;
  }
}

function bounds(fact: SelectionFact): readonly [number, number] {
  const point = forecastPoint(fact);
  const horizon = Math.min(24, Math.max(0, fact.horizonHours ?? (fact.topic === "heat_feels" || fact.scale === "uaqi" ? 12 : 24)));
  const start = point || fact.kind === "onset" ? Math.max(fact.eligibleFromMs ?? -Infinity, fact.atMs - horizon * hour + 1) : fact.eligibleFromMs ?? fact.atMs;
  const end = Math.min(fact.eligibleUntilMs ?? Infinity, fact.untilMs ?? Infinity, point ? fact.atMs + 1 : Infinity);
  return [start, end];
}

function row(fact: SelectionFact): SelectionRow {
  const end = bounds(fact)[1];
  return {
    id: fact.id, topic: fact.topic, kind: fact.kind, atMs: fact.atMs,
    untilMs: fact.untilMs ?? null, eligibleUntilMs: Number.isFinite(end) ? end : null,
    canonicalValue: fact.canonicalValue, action: fact.action ?? null,
  };
}

function currentClock(clock: SelectionClock | null | undefined, scope: SelectionScope, now: number) {
  return scope.status === "live" && clock && Number.isSafeInteger(clock.atMs) && clock.atMs <= now &&
    now < (clock.eligibleUntilMs ?? Infinity) ? clock : null;
}

const rankedKinds = new Set(["air", "warning", "weather", "thermal", "uv", "term", "range", "comparison"]);
const rankedInterval = (ranked: SelectionRankedRow) => {
  return !!ranked.id?.trim() && !!ranked.text?.trim() && rankedKinds.has(ranked.kind) &&
    Number.isSafeInteger(ranked.validFrom) && Number.isSafeInteger(ranked.expiresAt) &&
    ranked.validFrom >= 0 && ranked.validFrom < ranked.expiresAt && ranked.expiresAt - ranked.validFrom <= 600;
};

function rankedAt(input: SelectionInput, now: number) {
  const [first, second] = input.ranked ?? [];
  if (!first || !rankedInterval(first)) return { rows: [], boundary: Infinity };
  const start = first.validFrom * 1000;
  const midnight = start + (24 * hour - (start + 9 * hour) % (24 * hour));
  const end = Math.min(first.expiresAt * 1000, midnight);
  if (now < start) return { rows: [], boundary: start - now <= 600_000 ? start : Infinity };
  if (now >= end) return { rows: [], boundary: Infinity };
  const rows = second && rankedInterval(second) && second.id !== first.id && second.text !== first.text &&
    second.validFrom === first.validFrom && second.expiresAt === first.expiresAt ? [first, second] : [first];
  return { rows, boundary: end };
}

function displayKey(fact: SelectionFact) {
  return [fact.topic, fact.kind, fact.atMs, fact.untilMs ?? "", fact.scale ?? "", fact.standardCode ?? "", fact.canonicalValue ?? ""].join("|");
}

/** Keep revisions and contradictory readings as detail, then select one lead for each covered family. */
function distinctFacts(facts: readonly SelectionFact[], grouped: Set<string>) {
  const equivalent = new Set<string>();
  const lineage = new Map<string, SelectionFact[]>();
  const candidates = facts.filter(fact => {
    const key = fact.topic === "warning" ? fact.id : displayKey(fact);
    if (equivalent.has(key)) {
      grouped.add(fact.id);
      return false;
    }
    equivalent.add(key);
    if (fact.identity) {
      const rows = lineage.get(fact.identity) ?? [];
      rows.push(fact);
      lineage.set(fact.identity, rows);
    }
    return true;
  });
  return candidates.filter(fact => {
    if (!fact.identity) return true;
    const siblings = lineage.get(fact.identity)!;
    const better = siblings.some(other => (other.revision ?? 0) > (fact.revision ?? 0) ||
      (other.revision ?? 0) === (fact.revision ?? 0) && (other.authority ?? 0) > (fact.authority ?? 0));
    const conflict = siblings.some(other => other !== fact && (other.revision ?? 0) === (fact.revision ?? 0) &&
      (other.authority ?? 0) === (fact.authority ?? 0) && displayKey(other) !== displayKey(fact));
    if (better || conflict) grouped.add(fact.id);
    return !better && !conflict;
  });
}

const level = (period: VigilancePeriod) => ["Jaune", "Orange", "Rouge"].indexOf(period.severity ?? "") + 1;

// Only reorder the French bulletin slots. Preserve detail and all other issuers in source order.
function orderVigilance(candidates: SelectionFact[], now: number) {
  const french = (fact: SelectionFact) => fact.source === "meteo-france" && fact.topic === "warning";
  const ordered = candidates.filter(french).sort((a, b) => {
    const x = a.vigilance, y = b.vigilance;
    if (!x || !y) return Number(!!y) - Number(!!x);
    return Number(x.startMs > now) - Number(y.startMs > now) || level(y) - level(x) || x.startMs - y.startMs;
  });
  let index = 0;
  return candidates.map(f => french(f) ? ordered[index++] : f);
}

function vigilanceDecision(warnings: SelectionFact[], now: number): VigilanceDecision | undefined {
  const lead = warnings[0]?.vigilance;
  if (!lead) return;
  const periods = warnings.flatMap(f => f.vigilance ? [f.vigilance] : []);
  const byHazard = new Map<string, VigilancePeriod[]>();
  for (const period of periods) {
    const key = period.department + ":" + period.eventCode;
    const group = byHazard.get(key) ?? [];
    group.push(period);
    byHazard.set(key, group);
  }
  const upgrades: VigilanceUpgrade[] = [];
  for (const group of byHazard.values()) {
    const baseline = group.find(p => p.startMs <= now && level(p));
    if (!baseline) continue;
    // Already ranked by severity, start, source order and ID. Keep that order for ties.
    const higher = group.filter(p => p.startMs > now && level(p) > level(baseline) && p.id !== baseline.id);
    const peak = higher[0];
    if (!peak) continue;
    const next = higher.reduce((a, b) => b.startMs < a.startMs ? b : a);
    upgrades.push(peak.id === next.id ? {next} : {next, peak});
  }
  upgrades.sort((a, b) => level(b.peak ?? b.next) - level(a.peak ?? a.next) || a.next.startMs - b.next.startMs ||
    lexical(a.next.department, b.next.department) || lexical(a.next.eventCode, b.next.eventCode));
  const continuationIds: string[] = [];
  let end = lead.endsAtMs;
  while (lead.severity && end !== undefined) {
    const following = periods.find(p => p.department === lead.department && p.eventCode === lead.eventCode &&
      p.severity === lead.severity && p.startMs === end && p.timing === "interval" && p.id !== lead.id);
    if (!following || continuationIds.includes(following.id)) break;
    continuationIds.push(following.id);
    end = following.endsAtMs;
  }
  return {lead, upgrades, continuationIds};
}

/** Evaluate one scope at the caller's time. No formatting, clocks, transport, or state changes. */
export function selectForecast(scope: SelectionScope, input: SelectionInput, asOfMs: number): ForecastSelection {
  const profile = viewedCityProfile(scope.country).priority;
  const supportingFacts = input.facts.filter(fact => sameScope(fact, scope));
  const weatherClock = currentClock(input.weatherClock, scope, asOfMs);
  const airClock = currentClock(input.airClock, scope, asOfMs);
  const changes = [weatherClock?.eligibleUntilMs ?? Infinity, airClock?.eligibleUntilMs ?? Infinity];
  if (scope.status === "live") {
    for (const clock of [input.weatherClock, input.airClock]) {
      if (clock && Number.isSafeInteger(clock.atMs) && asOfMs < clock.atMs && clock.atMs < (clock.eligibleUntilMs ?? Infinity)) {
        changes.push(clock.atMs);
      }
    }
  }
  if ((scope.status === "live" || scope.status === "failed") && input.reevaluateAtMs !== undefined && input.reevaluateAtMs > asOfMs) {
    changes.push(input.reevaluateAtMs);
  }
  const grouped = new Set<string>();
  const canEvaluate = scope.status === "live" || scope.status === "failed";
  const preservePair = input.rankedContext === true && scope.country === "KR" &&
    /^ko(?:[-_,;]|$)/i.test(scope.language) && scope.version === "v000903";
  const active = supportingFacts.filter(fact => {
    if (!canEvaluate || (scope.status !== "live" && (observation(fact) || fact.kind === "comparison" || fact.dependsOnCurrent)) ||
        !Number.isSafeInteger(fact.atMs) || !qualified(fact, scope.country) ||
        !Number.isFinite(urgency(fact, profile)) || (preservePair && fact.topic !== "warning")) return false;
    const [start, end] = bounds(fact);
    if (start >= end || asOfMs >= end) return false;
    if (asOfMs < start) {
      if (!observation(fact)) changes.push(start);
      return false;
    }
    changes.push(end);
    for (const edge of [fact.updateMs, fact.periodStartMs]) {
      if (edge !== undefined && edge > asOfMs) changes.push(edge);
    }
    return true;
  });
  const compareMagnitude = (a: SelectionFact, b: SelectionFact) => {
    if (a.topic !== b.topic || a.topic === "warning" || a.topic === "aqi" &&
        (a.scale !== b.scale || a.standardCode !== b.standardCode)) return 0;
    const delta = (b.canonicalValue ?? 0) - (a.canonicalValue ?? 0);
    return a.scale === "uaqi" ? -delta : delta;
  };
  active.sort((a, b) =>
    urgency(a, profile) - urgency(b, profile) ||
    Number(observation(b)) - Number(observation(a)) ||
    (a.topic === "rain" && b.topic === "rain" ? a.atMs - b.atMs : 0) ||
    Number(b.kind === "gust" || b.kind === "onset") - Number(a.kind === "gust" || a.kind === "onset") ||
    Number(a.kind === "range") - Number(b.kind === "range") ||
    (a.topic === "pollen" && b.topic === "pollen" ? (b.authority ?? 0) - (a.authority ?? 0) : 0) ||
    compareMagnitude(a, b) ||
    (a.topic === "warning" && b.topic === "warning" ? (a.sourceOrder ?? 0) - (b.sourceOrder ?? 0) : a.atMs - b.atMs) ||
    (a.sourceOrder ?? 0) - (b.sourceOrder ?? 0) || lexical(a.id, b.id));

  const distinct = distinctFacts(active, grouped);
  const candidates = scope.country === "FR" ? orderVigilance(distinct, asOfMs) : distinct;
  const warnings = candidates.filter(fact => fact.topic === "warning");
  const vigilance = vigilanceDecision(warnings, asOfMs);
  const selected: SelectionFact[] = [];
  const quiet = (f: SelectionFact) => f.kind === "comparison" && !number(f.canonicalValue, 3);
  for (const fact of candidates) {
    if (quiet(fact) || fact.topic === "range") continue;
    const already = selected.some(previous => previous.topic === fact.topic ||
      thermal.includes(previous.topic) && thermal.includes(fact.topic));
    const covered = warnings.some(warning => {
      if (!warning.covers?.some(topic => topic === fact.topic || thermal.includes(topic) &&
          fact.kind === "comparison" && warning === warnings[0])) return false;
      const periods = warning.coverage ?? [{ start: warning.periodStartMs ?? warning.atMs, end: warning.untilMs }];
      return periods.some(({start, end}) => start < (end ?? Infinity) &&
        start < (fact.untilMs ?? fact.atMs + 1) && fact.atMs < (end ?? Infinity));
    });
    if (already || covered || fact.topic === "comparison" && selected.some(previous => thermal.includes(previous.topic))) {
      grouped.add(fact.id);
    } else selected.push(fact);
  }
  const fallback = candidates.find(quiet);
  if (!selected.length && fallback) selected.push(fallback);
  if (selected.length < 2 && !selected.some(f => f.kind === "range")) {
    const filler = candidates.find(f => f.kind === "range" && (f.topic === "range" ||
      f.lowC != null && f.highC != null && f.lowC <= f.highC ||
      f.lowF != null && f.highF != null && f.lowF <= f.highF));
    if (filler) selected.push({ ...filler, topic: "range" });
  }
  for (const fact of selected.slice(0, 2)) grouped.delete(fact.id);

  const ranked = preservePair && scope.status === "live" ? rankedAt(input, asOfMs) : null;
  // Ranked rows are the sole headline owner even if a valid second row is missing.
  const rankedRows = ranked?.rows ?? [];
  const rows = preservePair ? rankedRows.map(original => ({
    ...row({
      id: original.id, kind: original.kind, canonicalValue: null,
      topic: original.kind === "warning" ? "warning" : original.kind === "air" ? "aqi" : "observed",
      atMs: original.validFrom * 1000, untilMs: original.expiresAt * 1000, eligibleUntilMs: ranked?.boundary,
      action: original.kind === "warning" ? "warnings" : original.kind === "air" ? "air" : undefined,
    }),
  })) : selected.slice(0, 2).map(row);
  const next = Math.min(...changes, ranked?.boundary ?? Infinity);
  return {
    owner: rankedRows.length ? "ranked" : rows.length ? "structured" : "compatibility",
    rows,
    supportingIds: [...new Set(supportingFacts.map(fact => fact.id))].sort(lexical),
    groupedIds: preservePair ? [] : [...grouped].sort(lexical),
    nextChangeMs: Number.isFinite(next) ? next : null,
    pairing: weatherClock && airClock ? Math.abs(weatherClock.atMs - airClock.atMs) <= hour ? "matched" : "distinct" : "unknown",
    weatherAtMs: weatherClock?.atMs ?? null,
    airAtMs: airClock?.atMs ?? null,
    weatherEligibleUntilMs: weatherClock?.eligibleUntilMs ?? null,
    airEligibleUntilMs: airClock?.eligibleUntilMs ?? null,
    weatherPrecision: weatherClock?.precision ?? null,
    supportingFacts,
    ...(vigilance ? {vigilance} : {}),
    rankedPhrases: rankedRows.map(item => item.text),
    additionalWarningCount: new Set(warnings.map(f => f.hazard).filter(h => h && h !== warnings[0]?.hazard)).size,
    weatherClock, airClock,
  };
}
