import {
  SELECTION_HOUR_MS as hour, type SelectionClock, type SelectionFact, type SelectionInput,
  type SelectionRankedRow, type SelectionScope, type SelectionTopic, type VigilancePeriod,
} from "./forecastSelection";
import { decodeCoordinateWarnings } from "./warnings";
import { normalizeCoordinatePollenForecast } from "./pollen";
import { viewedCityProfile } from "./regionalPolicy";

type ObjectValue = Record<string, unknown>;
const object = (v: unknown): ObjectValue => v !== null && typeof v === "object" && !Array.isArray(v) ? v as ObjectValue : {};
const list = (v: unknown): unknown[] => Array.isArray(v) ? v : [];
const num = (v: unknown) => typeof v === "number" && Number.isFinite(v) ? v : undefined;
const text = (v: unknown) => typeof v === "string" && v.trim() ? v : undefined;
const min = (a: number, b?: number) => b === undefined ? a : Math.min(a, b);

function absolute(value: unknown) {
  const stamp = text(value);
  if (!stamp || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?(?:Z|[+-]\d\d:\d\d)$/.test(stamp)) return;
  const result = Date.parse(stamp);
  const calendar = Date.parse(stamp.slice(0, 10) + "T00:00:00Z");
  if (Number.isFinite(result) && Number.isFinite(calendar) &&
      new Date(calendar).toISOString().startsWith(stamp.slice(0, 10))) return result;
}

function formatter(zone: unknown) {
  if (!text(zone) || !/^(?:[A-Za-z_+-]+\/[^ ]+|UTC)$/.test(zone as string)) return;
  try {
    return new Intl.DateTimeFormat("sv-SE", {
      timeZone: zone as string, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit",
    });
  } catch {
    return;
  }
}

/** Resolve only unique local instants. Check both offsets at a civil-time transition. */
function local(value: unknown, zone: Intl.DateTimeFormat | undefined) {
  const instant = absolute(value);
  if (instant !== undefined) return instant;
  const stamp = text(value)?.replace(/^(\d{4})[.\-](\d{2})[.\-](\d{2})[.T ]/, "$1-$2-$3 ");
  if (!zone || !stamp || !/^\d{4}-\d\d-\d\d \d\d:\d\d(?::\d\d)?$/.test(stamp)) return;
  const seconds = stamp.length === 16 ? stamp + ":00" : stamp;
  if (seconds.endsWith(" 24:00:00") && zone.resolvedOptions().timeZone === "Asia/Seoul") {
    const day = Date.parse(seconds.slice(0, 10) + "T00:00:00Z");
    if (!Number.isFinite(day) || !new Date(day).toISOString().startsWith(seconds.slice(0, 10))) return;
    const next = new Date(day + 24 * hour).toISOString().slice(0, 10);
    return local(next + " 00:00", zone);
  }
  const utc = Date.parse(seconds.replace(" ", "T") + "Z");
  if (!Number.isFinite(utc) || new Date(utc).toISOString().slice(0, 19).replace("T", " ") !== seconds) return;
  const matches = new Set<number>();
  for (const probe of [utc - 24 * hour, utc, utc + 24 * hour]) {
    const asWall = zone.format(probe);
    const offset = Date.parse(asWall.replace(" ", "T") + "Z") - probe;
    const candidate = utc - offset;
    if (zone.format(candidate) === seconds) matches.add(candidate);
  }
  return matches.size === 1 ? [...matches][0] : undefined;
}

/** KMA issue/expiry carrier. Calendar numbers are not timestamps. */
function kmaStamp(value: unknown, zone: Intl.DateTimeFormat | undefined, allowEndOfDay = false) {
  const stamp = text(value);
  if (!stamp || !/^\d{12}$/.test(stamp)) return local(value, zone);
  const hours = Number(stamp.slice(8, 10)), minutes = Number(stamp.slice(10));
  if (minutes > 59 || hours > 23 && !(allowEndOfDay && hours === 24 && minutes === 0)) return;
  return local(stamp.slice(0, 4) + "-" + stamp.slice(4, 6) + "-" + stamp.slice(6, 8) +
    " " + stamp.slice(8, 10) + ":" + stamp.slice(10), zone);
}

function slot(row: ObjectValue, zone: Intl.DateTimeFormat | undefined, domestic: boolean) {
  if (!zone) return;
  const date = text(row.date)?.replaceAll("-", "").replaceAll(".", "");
  const h = domestic && typeof row.time === "string" && /^\d{4}$/.test(row.time)
    ? Number(row.time.slice(0, 2)) : num(row.time);
  const minute = domestic && typeof row.time === "string" ? row.time.slice(2) : "00";
  if (!date || !/^\d{8}$/.test(date) || h === undefined || !Number.isInteger(h) || h < 0 || h > (domestic ? 24 : 23)) return;
  const prefix = date.slice(0, 4) + "-" + date.slice(4, 6) + "-" + date.slice(6);
  return local(prefix + " " + String(h).padStart(2, "0") + ":" + minute, zone);
}

function weatherTime(row: ObjectValue, zone: Intl.DateTimeFormat | undefined, domestic: boolean): SelectionClock | null {
  const full = [row.dateObj, row.stnDateTime].filter(field => field !== undefined && field !== null);
  const reduced = slot(row, zone, domestic);
  if (full.length && !domestic) {
    const stamps = full.map(field => local(field, zone));
    const atMs = stamps[0];
    if (atMs === undefined || stamps.some(stamp => stamp !== atMs)) return null;
    if (reduced !== undefined && zone && zone.format(reduced).slice(0, 13) !== zone.format(atMs).slice(0, 13)) return null;
    return { atMs, precision: "minute", basis: "reference" };
  }
  const station = domestic ? local(row.stnDateTime, zone) : undefined;
  const current = domestic ? local(row.dateObj, zone) : undefined;
  if (station !== undefined && current !== undefined && station !== current) return null;
  const atMs = station ?? current ?? reduced;
  return atMs === undefined ? null : { atMs, precision: domestic ? "minute" : "hour", basis: domestic ? "observation" : "reference" };
}

function nextLocalDay(zone: Intl.DateTimeFormat | undefined, atMs: number) {
  if (!zone) return;
  const date = zone.format(atMs).slice(0, 10);
  const next = new Date(Date.parse(date + "T00:00:00Z") + 24 * hour).toISOString().slice(0, 10);
  return civilStart(next, zone);
}

function civilStart(day: string, zone: Intl.DateTimeFormat) {
  return local(day + " 00:00", zone) ?? local(day + " 01:00", zone);
}

function currentAir(wire: ObjectValue, row: ObjectValue, scope: SelectionScope, airUnit: unknown, zone: Intl.DateTimeFormat | undefined, domestic: boolean) {
  const raw = object(row.arpltn);
  const atMs = local(raw.dataTime, zone);
  if (atMs === undefined) return null;
  const index = num(raw.aqiValue), grade = num(raw.aqiGrade);
  const valid = index !== undefined && index >= 0 && Number.isInteger(grade) && grade! >= 1 && grade! <= (domestic ? 4 : 6);
  const name = text(raw.stationName);
  const stations = [wire.airInfo, ...list(wire.airInfoList)].map(object)
    .filter(info => name && object(info.last).stationName === name && local(object(info.last).dataTime, zone) === atMs);
  const station = domestic && valid && !!name && (raw.source == null || raw.source === "airkorea") &&
    (stations.length === 0 ? raw.source === "airkorea" : stations.length === 1 && stations.every(info => {
      const last = object(info.last);
      return info.source === "airkorea" && (last.source == null || last.source === info.source) &&
        last.aqiValue === index && last.aqiGrade === grade;
    }));
  const provider = station ? "airkorea" : text(raw.source) ?? "unknown";
  const last = object(object(wire.airInfo).last);
  const converted = !domestic && valid && ["google", "openweather", "visualcrossing"].includes(provider) &&
    (row.airSource === provider || provider === "google" && row.airSource == null) &&
    local(row.mTime, zone) === atMs && (last.dataTime == null || local(last.dataTime, zone) === atMs) &&
    (last.source == null || last.source === provider) &&
    [row, raw, last].every(item => ["aqiValue", "aqiIndex", "khaiValue"].every(key => item[key] == null || item[key] === index) &&
      ["aqiGrade", "khaiGrade"].every(key => item[key] == null || item[key] === grade)) &&
    ["pm25", "pm10", "no2", "o3", "co", "so2"].some(key =>
      (num(raw[key + "Value"]) ?? -1) >= 0 && (num(raw[key + "Grade"]) ?? 0) > 0 && (num(raw[key + "Index"]) ?? -1) >= 0);
  const matching = airUnit === scope.airUnit;
  const owm = !domestic && provider === "openweather" ? num(raw.owm) : undefined;
  const scale = matching && owm !== undefined && Number.isInteger(owm) && owm >= 1 && owm <= 5 ? "owm"
    : matching && converted && airUnit === "airnow" ? "epa"
    : matching && (converted || station) && airUnit === "airkorea" ? "airkorea"
    : "unknown";
  const eligibleUntilMs = atMs + 8 * hour;
  const clock: SelectionClock = { atMs, eligibleUntilMs, precision: "minute", basis: station ? "observation" : converted ? "modeled" : undefined };
  const value = num(scale === "airkorea" ? raw.aqiGrade : scale === "owm" ? owm : raw.aqiValue);
  const fact: SelectionFact = {
    id: "air:" + provider + ":" + atMs, topic: "aqi", kind: "observation", canonicalValue: value ?? null,
    atMs, eligibleUntilMs, station: name, source: provider, scale, action: "air", detailOnly: scale === "unknown",
  };
  return { clock, fact };
}

function rankRows(row: ObjectValue): SelectionRankedRow[] {
  return (["1st", "2nd"] as const).map(suffix => {
    const meta = object(row["summary" + suffix + "Meta"]);
    return {
      id: text(meta.id) ?? "", text: text(row["summary" + suffix]) ?? "",
      kind: meta.kind as SelectionRankedRow["kind"],
      validFrom: num(meta.validFrom) ?? -1, expiresAt: num(meta.expiresAt) ?? -1,
    };
  });
}

function wind(value: unknown, unit: unknown) {
  const v = num(value);
  if (v === undefined || v < 0) return;
  switch (unit) {
    case "m/s": return v;
    case "km/h": return v / 3.6;
    case "mph": return v * 0.44704;
    case "kt": return v * 1852 / 3600;
  }
}

function temp(value: unknown, unit: unknown, domestic: boolean) {
  const v = num(value);
  if (v === undefined || (domestic && v === -50)) return;
  if (domestic && unit === "F") return Number.isInteger(v) && v >= -459 ? v : undefined;
  const result = unit === "F" ? (v - 32) * 5 / 9 : unit === "C" ? v : undefined;
  if (result !== undefined && result >= -273.15) return result;
}

// KMA floors after rounding to tenths. Use the minimum gap, never a precise inverse.
function gap(a: number, b: number, rounded: boolean) {
  if (rounded) return Math.max(0, Math.abs(a - b) - 1) * 5 / 9;
  if (Number.isSafeInteger(a * 10) && Number.isSafeInteger(b * 10)) return Math.abs(a * 10 - b * 10) / 10;
  // Only recover Fahrenheit tenths that round-trip exactly. Never quantize a higher precision pair.
  const x = Math.round(a * 18 + 320), y = Math.round(b * 18 + 320);
  return (x / 10 - 32) * 5 / 9 === a && (y / 10 - 32) * 5 / 9 === b ? Math.abs(x - y) / 18 : Math.abs(a - b);
}

function warnTopic(issuer: string, code: unknown): SelectionTopic[] {
  if (issuer !== "meteo-france") return [];
  switch (code) {
    case 1: case "1": return ["wind_gust"];
    case 6: case "6": case 7: case "7": return ["heat_feels", "night_heat", "wbgt_heat"];
    default: return [];
  }
}

export type SelectionSupplement = {
  payload: unknown;
  generation: string;
  placeId: string;
  lat: number;
  lon: number;
};

export type SelectionSupplements = {
  warnings?: SelectionSupplement;
  air?: SelectionSupplement;
  pollen?: SelectionSupplement;
};

function aligned(supplement: SelectionSupplement | undefined, scope: SelectionScope) {
  return supplement?.generation === scope.generation && supplement.placeId === scope.placeId;
}

function coordinateWarnings(supplement: SelectionSupplement | undefined, scope: SelectionScope): SelectionFact[] {
  if (!supplement || !aligned(supplement, scope)) return [];
  const decoded = decodeCoordinateWarnings(supplement.payload, {lat: supplement.lat, lon: supplement.lon});
  if (!decoded || !scope.country || scope.country === "KR" || decoded.location.country !== scope.country) return [];
  return decoded.warnings.flatMap((row, sourceOrder) => {
    const source = decoded.sources.find(item => item.issuer === row.issuer && item.state === "current");
    const fresh = absolute(source?.freshUntil);
    const atMs = absolute(row.effectiveAt);
    const expires = absolute(row.expiresAt);
    if (fresh === undefined || atMs === undefined || expires === undefined) return [];
    const exactEnd = absolute(row.endsAt);
    const endsAt = min(expires, exactEnd);
    const detail = object(row), area = object(detail.area);
    const code = detail.eventCode;
    const known = scope.country === "FR" && row.issuer === "meteo-france" && area.type === "department" && text(area.code) &&
      (typeof code === "number" || typeof code === "string") && /^[1-9]$/.test(String(code));
    if (known && detail.severity === "Vert") return [];
    const onset = row.onsetAt ?? detail.periodStartsAt;
    const periodStartMs = absolute(onset);
    const timed = onset == null || periodStartMs !== undefined && periodStartMs < endsAt;
    const severity = detail.severity;
    const vigilance: VigilancePeriod | undefined = known && timed && periodStartMs !== undefined ? {
      id: row.id, department: String(area.code), eventCode: String(code),
      ...(severity === "Rouge" || severity === "Orange" || severity === "Jaune" ? {severity} : {}),
      startMs: periodStartMs, timing: row.onsetAt != null ? "interval" : "period-maximum",
      ...(row.onsetAt != null && exactEnd === endsAt ? {endsAtMs: exactEnd} : {}),
    } : undefined;
    return [{
      id: row.id, topic: "warning", kind: "warning", canonicalValue: null, source: row.issuer, sourceOrder,
      atMs, untilMs: endsAt, eligibleUntilMs: min(endsAt, fresh), action: "warnings",
      vigilance, periodStartMs: timed ? periodStartMs : undefined,
      hazard: known ? [row.issuer, area.code, code].join(":") : undefined,
      covers: known && timed ? warnTopic(row.issuer, code) : [],
    }];
  });
}

function addWeatherFacts(
  target: SelectionFact[], row: ObjectValue, units: ObjectValue, clock: SelectionClock,
  kind: "observation" | "forecast", domestic: boolean, detail?: ObjectValue,
) {
  const atMs = clock.atMs;
  const rounded = domestic && units.temperatureUnit === "F";
  const tempC = temp(row.temp_c, "C", domestic) ?? temp(row.t1h ?? row.t3h ?? row.temperature, units.temperatureUnit, domestic);
  const feels = temp(row.ftemp_c, "C", domestic) ?? temp(row.sensorytem ?? row.apparentTemperature, units.temperatureUnit, domestic);
  if (tempC !== undefined && feels !== undefined) target.push({
    id: "feels:" + atMs, topic: "heat_feels", kind, canonicalValue: gap(tempC, feels, rounded),
    ...(rounded ? { temperatureF: tempC, feelsF: feels } : { temperatureC: tempC, feelsC: feels }),
    atMs, eligibleUntilMs: clock.eligibleUntilMs,
  });
  if (kind === "observation") {
    const wetType = num(row.pty);
    const rain = domestic ? units.precipitationUnit === "mm" ? num(row.rn1) : undefined : num(row.precip);
    const amount = rain !== undefined && rain > 0 ? rain : null;
    if (wetType && Number.isInteger(wetType) && wetType >= 1 && wetType <= (domestic ? 7 : 3) && (domestic || amount)) target.push({
      id: "rain:" + atMs, topic: "rain", kind, wetType, canonicalValue: amount, atMs, eligibleUntilMs: clock.eligibleUntilMs,
    });
    return;
  }
  const wbgt = num(detail?.wbgtC ?? row.wbgtC);
  if (wbgt !== undefined) target.push({
    id: "wbgt:" + atMs, topic: "wbgt_heat", kind, canonicalValue: wbgt, atMs,
  });
  const gust = num(detail?.windGustMps ?? row.windGustMps);
  const sustained = wind(row.windSpd_ms, "m/s") ?? wind(row.wsd ?? row.windSpeed, units.windSpeedUnit);
  if (gust !== undefined && gust >= 0 || sustained !== undefined) target.push({
    id: (gust !== undefined && gust >= 0 ? "gust:" : "wind:") + atMs, topic: "wind_gust",
    kind: gust !== undefined && gust >= 0 ? "gust" : "sustained", canonicalValue: gust !== undefined && gust >= 0 ? gust : sustained!,
    atMs, scale: "m/s", eligibleUntilMs: clock.eligibleUntilMs,
  });
}

function supplementaryAir(supplement: SelectionSupplement | undefined, scope: SelectionScope, now: number): SelectionFact[] {
  if (!supplement || !aligned(supplement, scope)) return [];
  const wire = object(supplement.payload);
  const source = text(wire.source), attribution = text(wire.attribution);
  const retrievedAtMs = absolute(wire.retrievedAt);
  const publicationAtMs = absolute(wire.issuedAt);
  if (!attribution || retrievedAtMs === undefined || retrievedAtMs > now ||
      source !== "google" && source !== "openweather") return [];
  if (wire.issuedAt != null && (publicationAtMs === undefined || publicationAtMs > now) ||
      wire.expiresAt != null && absolute(wire.expiresAt) === undefined) return [];
  const expiry = Math.min(retrievedAtMs + hour, absolute(wire.expiresAt) ?? Infinity);
  const series = new Map<number, string | null>();
  const facts: SelectionFact[] = [];
  for (const item of list(wire.rows).map(object)) {
    const atMs = absolute(item.at);
    if (atMs === undefined) continue;
    const indexes = object(item.indexes), local = object(indexes.local);
    const code = text(local.code);
    const explicit = code === "usa_epa" || code === "usa_epa_nowcast";
    const scale = source === "openweather" ? "owm" : explicit ? "epa" : "uaqi";
    const value = num(source === "openweather" ? indexes.owm : explicit ? local.aqi : indexes.uaqi);
    const pollutants = ["pm25", "pm10", "o3", "no2", "so2", "co"].filter(k => (num(object(item.pollutants)[k]) ?? -1) >= 0);
    if (!pollutants.length || value === undefined || value < 0 ||
        scale === "owm" && (!Number.isInteger(value) || value < 1 || value > 5) || scale === "uaqi" && value > 100) continue;
    const signature = JSON.stringify([item.source ?? source, item.station ?? wire.station, item.stationName ?? wire.stationName, item.model ?? wire.model, item.issuedAt ?? wire.issuedAt, pollutants]);
    series.set(atMs, series.has(atMs) && series.get(atMs) !== signature ? null : signature);
    facts.push({
      id: "air-forecast:" + source + ":" + scale + ":" + atMs,
      topic: "aqi", kind: "forecast", atMs, canonicalValue: value, action: "air", source, scale,
      retrievedAtMs, publicationAtMs, attribution, standardCode: explicit ? code : undefined, eligibleUntilMs: expiry, eligibleFromMs: retrievedAtMs,
    });
  }
  const elevated = (fact: SelectionFact) => fact.scale === "epa" ? fact.canonicalValue! >= 101
    : fact.scale === "uaqi" ? fact.canonicalValue! <= 39 : fact.canonicalValue === 4 || fact.canonicalValue === 5;
  const lookup = new Map<string, SelectionFact | null>();
  const pointKey = (fact: SelectionFact, at: number) => (fact.standardCode ?? fact.scale) + ":" + at;
  for (const fact of facts) {
    const key = pointKey(fact, fact.atMs);
    const old = lookup.get(key);
    lookup.set(key, old === null || old && old.canonicalValue !== fact.canonicalValue ? null : fact);
  }
  for (const fact of [...facts]) {
    const before = lookup.get(pointKey(fact, fact.atMs - hour));
    const after = lookup.get(pointKey(fact, fact.atMs + hour));
    const signature = series.get(fact.atMs);
    if (lookup.get(pointKey(fact, fact.atMs)) && before && after && signature &&
        signature === series.get(before.atMs) && signature === series.get(after.atMs) && !elevated(before) && elevated(fact) && elevated(after)) {
      const horizon = fact.scale === "uaqi" ? 12 : 24;
      facts.push({ ...fact, id: fact.id + ":onset", kind: "onset",
        eligibleFromMs: Math.max(retrievedAtMs, fact.atMs - horizon * hour + 1),
        eligibleUntilMs: Math.min(expiry, fact.atMs) });
    }
  }
  return facts.filter(f => f.kind === "onset" || lookup.get(pointKey(f, f.atMs)) === f);
}

function supplementaryPollen(supplement: SelectionSupplement | undefined, scope: SelectionScope,
  zone: Intl.DateTimeFormat | undefined, now: number): SelectionFact[] {
  if (!supplement || !aligned(supplement, scope)) return [];
  const payload = normalizeCoordinatePollenForecast(supplement.payload, now);
  if (!payload || payload.region !== scope.country) return [];
  const retrievedAtMs = absolute(payload.retrievedAt);
  if (retrievedAtMs === undefined || retrievedAtMs > now) return [];
  const cams = payload.source === "cams_europe";
  const basis = cams ? zone : formatter("UTC");
  const publicationAtMs = cams ? absolute(payload.referenceTime) : undefined;
  if (!basis || cams && (formatter(payload.timeZone)?.resolvedOptions().timeZone !== zone?.resolvedOptions().timeZone ||
      publicationAtMs === undefined || publicationAtMs > now)) return [];
  const facts: SelectionFact[] = [];
  // A later day may start before the original receipt expires, even across a DST change.
  const expiry = retrievedAtMs + 24 * hour;
  for (let cursor = now; cursor < expiry;) {
    const day = basis.format(cursor).slice(0, 10);
    const start = civilStart(day, basis), end = nextLocalDay(basis, cursor);
    if (start === undefined || end === undefined || end <= cursor) break;
    cursor = end;
    const match = payload.days.find(row => ("dateLocal" in row ? row.dateLocal : row.dateUtc) === day);
    if (!match) continue;
    for (const row of [...match.plants, ...match.types]) {
      const canonicalValue = cams ? row.concentration : row.index;
      if (canonicalValue === undefined) continue;
      facts.push({
        id: "pollen:" + payload.source + ":" + day + ":" + row.code, topic: "pollen", kind: "day",
        canonicalValue, atMs: start, untilMs: end, eligibleFromMs: Math.max(start, retrievedAtMs), eligibleUntilMs: min(end, expiry),
        source: payload.source, species: row.code, scale: cams ? "cams" : "google", dateBasis: cams ? "local" : "utc",
        retrievedAtMs, publicationAtMs, attribution: payload.attribution, authority: cams ? 1 : 0,
      });
    }
  }
  return facts;
}

function localDate(value: unknown) {
  const date = text(value)?.replaceAll(".", "").replaceAll("-", "");
  return date && /^\d{8}$/.test(date) ? date.slice(0, 4) + "-" + date.slice(4, 6) + "-" + date.slice(6) : undefined;
}

function outlookFacts(wire: ObjectValue, row: ObjectValue, units: ObjectValue, zone: Intl.DateTimeFormat,
  weather: SelectionClock | null, scope: SelectionScope, now: number, domestic: boolean,
  forecastUntil: number | undefined, hourlyIssue: number | undefined, shortIssue: number | undefined,
  schedule: (edge: number) => void,
) {
  const result: SelectionFact[] = [];
  const day = zone.format(now).slice(0, 10);
  const start = civilStart(day, zone);
  const end = nextLocalDay(zone, now);
  if (start === undefined || end === undefined) return result;
  const rounded = domestic && units.temperatureUnit === "F";
  const dailyRows = domestic ? list(object(wire.midData).dailyData) : list(wire.daily);
  const daily = dailyRows.map(object).find(item => localDate(item.date) === day);
  if (weather && weather.atMs <= now && now < (weather.eligibleUntilMs ?? Infinity)) {
    const last = object(domestic ? row.yesterday : list(wire.thisTime)[0]);
    const yesterday = new Date(Date.parse(day + "T00:00:00Z") - 24 * hour).toISOString().slice(0, 10);
    const current = temp(row.temp_c, "C", domestic) ?? temp(row.t1h, units.temperatureUnit, domestic);
    const past = temp(last.temp_c, "C", domestic) ?? temp(last.t1h, units.temperatureUnit, domestic);
    const at = local(last.dateObj, zone) ?? slot(last, zone, domestic);
    if (zone.format(weather.atMs).slice(0, 10) === day && at !== undefined &&
        zone.format(at).slice(0, 13) === yesterday + " " + zone.format(weather.atMs).slice(11, 13) &&
        current !== undefined && past !== undefined) result.push({
      id: "yesterday:" + weather.atMs, topic: "comparison", kind: "comparison", canonicalValue: gap(current, past, rounded),
      detailOnly: rounded && gap(current, past, true) < 3 && (Math.abs(current - past) + 1) * 5 >= 27,
      previousAtMs: at, ...(rounded ? {lowF: past, highF: current} : {lowC: past, highC: current}),
      atMs: weather.atMs, eligibleUntilMs: Math.min(end, weather.eligibleUntilMs ?? end),
    });
  }
  const low = temp(daily?.tempMin_c, "C", domestic) ?? temp(daily?.tmn, units.temperatureUnit, domestic);
  const high = temp(daily?.tempMax_c, "C", domestic) ?? temp(daily?.tmx, units.temperatureUnit, domestic);
  if (forecastUntil === undefined) return result;
  // A sample can switch from the overnight limit to the current-day horizon before it rolls into range.
  const scheduleDayChange = (at: number, cutoff: number) => {
    if (at < end + 12 * hour) return;
    const dayStart = civilStart(zone.format(at).slice(0, 10), zone);
    if (dayStart !== undefined && dayStart <= at - 12 * hour && dayStart < cutoff) schedule(dayStart);
  };
  const dailyUntil = Math.min(end, forecastUntil);
  if (end < forecastUntil && dailyRows.some(item => localDate(object(item).date) === zone.format(end).slice(0, 10))) {
    schedule(end);
  }
  if (daily && low !== undefined && high !== undefined && low <= high) {
    const range = { id: "range:" + start, canonicalValue: gap(high, low, rounded), atMs: start, untilMs: end, eligibleUntilMs: dailyUntil,
      ...(rounded ? {lowF: low, highF: high} : {lowC: low, highC: high}) };
    result.push({ ...range, topic: range.canonicalValue >= 12 ? "comparison" : "range", kind: "range" });
  }

  if (domestic && daily) {
    for (const species of ["flowerWoody", "flowerPine", "flowerWeeds"]) {
      const grade = num(daily[species + "Grade"]);
      if (num(daily[species]) !== undefined && (grade === 2 || grade === 3)) result.push({
        id: "pollen:kma:" + day + ":" + species, topic: "pollen", kind: "day", atMs: start, untilMs: end,
        eligibleUntilMs: dailyUntil, canonicalValue: grade, source: "kma", scale: "kma", species, dateBasis: "local",
      });
    }
  }
  const periods = new Map<number, ObjectValue | null>();
  for (const value of list(wire.shortest)) {
    const item = object(value);
    const at = item.dateObj != null ? local(item.dateObj, zone) : slot(item, zone, domestic);
    if (at === undefined || item.time != null && slot(item, zone, domestic) !== at) continue;
    if (domestic && (hourlyIssue === undefined || at <= hourlyIssue || at % hour !== 0 ||
        typeof item.time !== "string" || at > Math.floor(hourlyIssue / hour) * hour + 6 * hour ||
        item.pubDate != null && kmaStamp(item.pubDate, zone, true) !== hourlyIssue)) continue;
    if (!domestic && item.pubDate != null && absolute(item.pubDate) !== absolute(object(wire.pubDate).VC)) continue;
    const previous = periods.get(at);
    if (previous === undefined) periods.set(at, item);
    else if (previous && ["pty", "rn1", "t1h", "temp_c", "precip"].some(k => previous[k] !== item[k])) periods.set(at, null);
  }
  const hours = [...periods.keys()].sort((a, b) => a - b);
  if (!domestic && viewedCityProfile(scope.country).priority.includes("night_heat")) {
    const wall = zone.format(now);
    const localHour = Number(wall.slice(11, 13));
    if (localHour < 6) {
      const from = local(day + " 19:00", zone), until = local(zone.format(end).slice(0, 10) + " 09:00", zone);
      const reveal = local(day + " 16:00", zone);
      if (from !== undefined && until !== undefined && reveal !== undefined) {
        let at = from;
        for (; at < until; at += hour) {
          const point = periods.get(at);
          if ((temp(point?.temp_c, "C", false) ?? temp(point?.t1h, units.temperatureUnit, false) ?? -Infinity) < 20) break;
        }
        if (at === until) schedule(reveal);
      }
    }
    const nightDay = localHour >= 6 ? day : new Date(Date.parse(day + "T00:00:00Z") - 24 * hour).toISOString().slice(0, 10);
    const morningDay = localHour < 6 ? day : new Date(Date.parse(day + "T00:00:00Z") + 24 * hour).toISOString().slice(0, 10);
    const night = local(nightDay + " 19:00", zone), morning = local(morningDay + " 09:00", zone);
    const reveal = local(nightDay + " 16:00", zone), cutoff = local(morningDay + " 06:00", zone);
    if (night !== undefined && morning !== undefined && reveal !== undefined && cutoff !== undefined) {
      const temperatures: number[] = [];
      let complete = true, first = night, lastGap: number | undefined;
      const current = weather && weather.atMs <= now
        ? temp(row.temp_c, "C", false) ?? temp(row.t1h, units.temperatureUnit, false) : undefined;
      if (now >= night) {
        complete = current !== undefined;
        if (current !== undefined) temperatures.push(current);
        first = night + Math.ceil((now - night) / hour) * hour;
      }
      for (let at = first; at < morning; at += hour) {
        const item = periods.get(at);
        const value = temp(item?.temp_c, "C", false) ?? temp(item?.t1h, units.temperatureUnit, false);
        if (value === undefined || value < 20) lastGap = at;
        if (value === undefined) complete = false;
        else temperatures.push(value);
      }
      if (scope.status === "live" && lastGap !== undefined && lastGap < cutoff && current !== undefined && current >= 20) schedule(lastGap + 1);
      // At exact equality the first sample is still part of the minimum.
      if (scope.status === "live" && complete && now >= night && first === now &&
          temperatures[1] < Math.min(temperatures[0], ...temperatures.slice(2))) schedule(now + 1);
      if (complete && temperatures.length) result.push({
        id: "night:" + night, topic: "night_heat", kind: "interval", canonicalValue: Math.min(...temperatures),
        dependsOnCurrent: now >= night, atMs: night, untilMs: morning, eligibleFromMs: reveal,
        eligibleUntilMs: Math.min(cutoff, end, now >= night ? first > now ? first : first + hour : night),
      });
    }
  }
  // A point with a known type is useful. Only label an onset when the preceding exact hour was dry.
  for (const at of hours) {
    if (at < now) continue;
    const item = periods.get(at);
    const type = num(item?.pty);
    if (type === undefined || !Number.isInteger(type) || type <= 0 || type > (domestic ? 7 : 3)) continue;
    const prior = periods.get(at - hour);
    const amount = domestic ? units.precipitationUnit === "mm" ? num(item?.rn1) : undefined : num(item?.precip);
    const transition = at > now && num(prior?.pty) === 0 && (amount ?? 0) > 0;
    const horizonHours = at < end ? 24 : 12;
    scheduleDayChange(at, hourlyIssue === undefined ? Infinity : hourlyIssue + 3 * hour);
    result.push({
      id: "rain-hour:" + at, topic: "rain", kind: transition ? "onset" : "forecast",
      canonicalValue: type, wetType: type, atMs: at, horizonHours,
      ...(domestic ? {publicationAtMs: hourlyIssue} : {}),
      eligibleFromMs: Math.max(start, at - horizonHours * hour + 1),
      eligibleUntilMs: Math.min(transition ? at : at + 1, domestic && hourlyIssue !== undefined ? hourlyIssue + 3 * hour : Infinity),
    });
    break;
  }

  if (domestic && (shortIssue === undefined || wire.shortest != null && !Array.isArray(wire.shortest))) return result;
  // Server1 can overwrite part of a short group. Expiry cannot undo this merge.
  let covered = -Infinity;
  if (domestic) for (const value of list(wire.shortest)) {
    const item = object(value), at = slot(item, zone, true);
    if (at === undefined || typeof item.time !== "string" || at % hour ||
        item.dateObj != null && local(item.dateObj, zone) !== at) return result;
    covered = Math.max(covered, at);
  }
  const groups = new Map<number, number | null>();
  for (const item of list(domestic ? wire.short : wire.hourly).map(object)) {
    const last = slot(item, zone, domestic), type = num(item.pty);
    if (last === undefined || last - 2 * hour < now || (num(item.time) ?? -1) % 3 !== 0) continue;
    const valid = (item.dateObj == null || local(item.dateObj, zone) === last) &&
      (item.pubDate == null || (domestic ? kmaStamp(item.pubDate, zone, true) === shortIssue
        : absolute(item.pubDate) === absolute(object(wire.pubDate).VC)));
    groups.set(last, !valid || groups.has(last) && groups.get(last) !== type ? null : type ?? null);
  }
  for (const [last, type] of [...groups].sort((a, b) => a[0] - b[0])) {
    const first = last - 2 * hour;
    if (!type || !Number.isInteger(type) || type < 1 || type > (domestic ? 7 : 3) ||
        first <= covered || hours.some(at => first <= at && at <= last)) continue;
    const horizon = last < end ? 24 : 12;
    const cutoff = shortIssue === undefined ? Infinity : shortIssue + 6 * hour;
    scheduleDayChange(last, cutoff);
    result.push({id: "rain-group:" + first, topic: "rain", kind: "interval", atMs: first, lastSampleMs: last,
      eligibleFromMs: Math.max(start, last - horizon * hour + 1), eligibleUntilMs: Math.min(first + 1, cutoff),
      ...(domestic ? {publicationAtMs: shortIssue} : {}), canonicalValue: null});
    break;
  }
  if (domestic) return result;
  const rise = local(daily?.sunrise, zone);
  const set = local(daily?.sunset, zone);
  if (rise !== undefined && set !== undefined && rise >= start && set <= end && rise < set) {
    const windowProfile = scope.country === "AU" || scope.country === "NZ" || scope.country === "CL";
    const minimum = windowProfile ? 3 : 6;
    const seen = new Map<number, number | null>();
    for (const value of list(wire.hourlyDetails)) {
      const detail = object(value), at = absolute(detail.at), uv = num(detail.uvIndex);
      if (at !== undefined && uv !== undefined) seen.set(at, seen.has(at) && seen.get(at) !== uv ? null : uv);
    }
    let window: { start: number; end: number; peak: number; peakAt: number } | undefined;
    for (const [at, uv] of [...seen].sort((a, b) => a[0] - b[0])) {
      const from = Math.max(at, rise), until = Math.min(at + hour, set);
      if (uv === null || uv < minimum || from >= until) continue;
      if (!window || from !== window.end) {
        if (window && window.end > now) break;
        window = { start: from, end: until, peak: -1, peakAt: at };
      }
      window.end = until;
      if (until > now && uv > window.peak) { window.peak = uv; window.peakAt = at; }
    }
    if (window && window.end > now) result.push({
      id: "uv:" + window.start, topic: "uv", kind: "window", canonicalValue: window.peak,
      atMs: window.start, untilMs: window.end, eligibleFromMs: start, peakAtMs: window.peakAt,
      updateMs: window.start > now ? window.start : Math.min(window.end, window.peakAt + hour),
    });
    if (!windowProfile && weather && weather.atMs >= rise && weather.atMs < set && now >= rise && now < set) {
      const uv = num(row.uvIndex ?? row.ultrv);
      if (uv !== undefined) result.push({
        id: "uv-current:" + weather.atMs, topic: "uv", kind: "observation", canonicalValue: uv,
        atMs: weather.atMs, eligibleUntilMs: Math.min(set, weather.eligibleUntilMs ?? set),
      });
    }
  }
  return result;
}

function kmaWarnings(now: number, row: ObjectValue, clock: SelectionClock | null,
  zone: Intl.DateTimeFormat | undefined, schedule: (edge: number) => void): SelectionFact[] {
  if (!clock || clock.eligibleUntilMs === undefined) return [];
  if (clock.atMs > now || now >= clock.eligibleUntilMs) return [];
  const groups = new Map<string, SelectionFact>();
  list(row.specialInfo ?? row.special).forEach((value, sourceOrder) => {
    const special = object(value);
    const weather = num(special.weather), level = num(special.level);
    if (weather === undefined || !Number.isInteger(weather) || weather <= 0 || weather > 100 || ![1, 2, 4].includes(level ?? 0)
      || !text(special.weatherStr) || !text(special.levelStr) || special.cancelled === true) return;
    const end = special.expiresAt == null ? undefined : num(special.expiresAt) !== undefined
      ? num(special.expiresAt)! * 1000 : kmaStamp(special.expiresAt, zone);
    if (special.expiresAt != null && end === undefined) return;
    const issued = kmaStamp(special.issuedAt ?? special.sentAt, zone);
    if (issued !== undefined && issued > now && issued < min(clock.eligibleUntilMs!, end)) schedule(issued);
    const area = text(special.areaCode ?? object(special.area).code);
    if ((special.issuedAt ?? special.sentAt) != null && issued === undefined ||
        (issued ?? clock.atMs) > now || (end ?? Infinity) <= now) return;
    const id = text(special.id) ?? (area && issued !== undefined ? ["kma", area, weather, level, issued].join(":")
      : ["kma", "local", weather, level].join(":"));
    const onset = special.onsetAt ?? special.periodStartsAt;
    const start = onset == null ? issued ?? clock.atMs : kmaStamp(onset, zone);
    const period = start !== undefined && start < (end ?? Infinity) ? {start, end} : undefined;
    const existing = groups.get(id);
    if (existing) {
      if (period) existing.coverage!.push(period);
      if (existing.untilMs !== end) existing.untilMs = undefined;
      existing.eligibleUntilMs = min(existing.eligibleUntilMs!, end);
      if (period && period.start > now) existing.updateMs = Math.min(existing.updateMs ?? period.start, period.start);
      return;
    }
    const covers: SelectionTopic[] = weather === 1 || weather === 10 ? ["wind_gust"]
      : weather === 9 || weather === 12 || weather === 13 ? ["heat_feels", "night_heat", "wbgt_heat"] : [];
    groups.set(id, {
      id, topic: "warning", kind: "warning", atMs: issued ?? clock.atMs, untilMs: end,
      canonicalValue: null, eligibleUntilMs: min(clock.eligibleUntilMs!, end), action: "warnings", source: "kma",
      sourceOrder: -(level ?? 0) * 100_000 - weather * 1_000 + sourceOrder, covers,
      hazard: "kma:" + weather, kmaWeather: weather, kmaLevel: level, dependsOnCurrent: true, coverage: period ? [period] : [],
      updateMs: period && period.start > now ? period.start : undefined,
    });
  });
  return [...groups.values()];
}

/** Adapt the response before legacy conversions discard scale or absolute hourly identity. */
export function adaptForecastSelection(
  payload: unknown, scope: SelectionScope, asOfMs: number, extra: SelectionSupplements = {},
): SelectionInput {
  if (scope.version !== "v000903") return { facts: [] };
  const wire = object(payload);
  if (text(wire.country) && wire.country !== scope.country) return {facts: []};
  const domestic = wire.source === "KMA" && scope.country === "KR";
  const world = scope.version === "v000903" && (wire.source === "VC" || (wire.source == null && object(wire.pubDate).VC != null));
  if (!world && !domestic) return { facts: coordinateWarnings(extra.warnings, scope) };
  const row = object(domestic ? wire.current : list(wire.thisTime)[1]);
  const units = object(wire.units);
  const zone = formatter(domestic ? "Asia/Seoul" : object(wire.timezone).timezoneId);
  const weatherClock = weatherTime(row, zone, domestic);
  if (weatherClock && domestic) {
    weatherClock.eligibleUntilMs = min(weatherClock.atMs + 3 * hour, nextLocalDay(zone, weatherClock.atMs));
  }
  const air = currentAir(wire, row, scope, units.airUnit, zone, domestic);
  const facts = coordinateWarnings(extra.warnings, scope);
  if (air) facts.push(air.fact);
  facts.push(...supplementaryAir(extra.air, scope, asOfMs), ...supplementaryPollen(extra.pollen, scope, zone, asOfMs));
  if (weatherClock) addWeatherFacts(facts, row, units, weatherClock, "observation", domestic);
  const issue = absolute(object(wire.pubDate).VC);
  const verifiedWorld = world && issue !== undefined && issue <= asOfMs;
  let reevaluateAtMs: number | undefined;
  function schedule(edge: number) {
    reevaluateAtMs = Math.min(reevaluateAtMs ?? edge, edge);
  }
  if (world && issue !== undefined && issue > asOfMs) schedule(issue);
  if (domestic) facts.push(...kmaWarnings(asOfMs, row, weatherClock, zone, edge => {
    if (scope.status === "live") schedule(edge);
  }));
  const hourlyIssue = domestic ? kmaStamp(wire.shortestPubDate, zone, true) : undefined;
  const shortIssue = domestic ? kmaStamp(wire.shortPubDate, zone, true) : undefined;
  const fresh = (published: number | undefined, hours: number) =>
    published !== undefined && published <= asOfMs && asOfMs < published + hours * hour;
  const hourly = fresh(hourlyIssue, 3) ? hourlyIssue : undefined;
  const short = fresh(shortIssue, 6) ? shortIssue : undefined;
  const forecastUntil = verifiedWorld ? Infinity : Math.max(
    hourly === undefined ? 0 : hourly + 3 * hour, short === undefined ? 0 : short + 6 * hour);
  if (zone) facts.push(...outlookFacts(wire, row, units, zone, weatherClock, scope, asOfMs, domestic,
    forecastUntil || undefined, hourly, short, schedule));
  if (domestic && zone) {
    const chosen = new Map<string, SelectionFact | null>();
    for (const [series, published, life] of [["shortest", hourlyIssue, 3], ["short", shortIssue, 6]] as const) {
      if (published === undefined) continue;
      if (published > asOfMs && list(wire[series]).some(item => (slot(object(item), zone, true) ?? 0) > published)) {
        schedule(published);
      }
      if (!fresh(published, life)) continue;
      const samples = new Map<string, SelectionFact | null>();
      for (const item of list(wire[series]).map(object)) {
        const atMs = slot(item, zone, true);
        if (atMs === undefined || atMs < asOfMs || atMs <= published || atMs % hour !== 0 ||
            (series === "shortest" ? typeof item.time !== "string" || atMs > Math.floor(published / hour) * hour + 6 * hour
              : typeof item.time !== "number") ||
            item.dateObj != null && local(item.dateObj, zone) !== atMs ||
            item.pubDate != null && kmaStamp(item.pubDate, zone, true) !== published) continue;
        const slotFacts: SelectionFact[] = [];
        addWeatherFacts(slotFacts, item, units, {atMs, eligibleUntilMs: published + life * hour}, "forecast", true);
        for (const fact of slotFacts) {
          const key = fact.topic + ":" + atMs;
          const previous = samples.get(key);
          samples.set(key, previous === null || previous && JSON.stringify(previous) !== JSON.stringify(fact) ? null : fact);
        }
      }
      for (const [key, fact] of samples) if (!chosen.has(key)) {
        if (fact) fact.publicationAtMs = published;
        chosen.set(key, fact);
      }
    }
    for (const fact of chosen.values()) if (fact) facts.push(fact);
  }
  if (verifiedWorld) {
    const samples: SelectionFact[] = [];
    for (const value of list(wire.hourly)) {
      const item = object(value);
      const atMs = local(item.at, zone) ?? local(item.dateObj, zone) ?? slot(item, zone, false);
      if (atMs !== undefined) addWeatherFacts(samples, item, units, {atMs}, "forecast", false);
    }
    for (const value of list(wire.hourlyDetails)) {
      const detail = object(value);
      const atMs = absolute(detail.at);
      if (atMs !== undefined) addWeatherFacts(samples, {}, units, {atMs}, "forecast", false, detail);
    }
    // Resolve each metric independently. Conflicting or low gusts still preclude sustained fallback.
    const unique = new Map<string, SelectionFact | null>();
    for (const sample of samples) {
      const previous = unique.get(sample.id);
      unique.set(sample.id, previous === undefined || JSON.stringify(previous) === JSON.stringify(sample) ? sample : null);
    }
    for (const sample of unique.values()) {
      if (sample && !(sample.kind === "sustained" && unique.has("gust:" + sample.atMs))) facts.push(sample);
    }
  }
  return {
    facts: facts.map(f => f.source ? f : { source: domestic ? "kma" : "VC", publicationAtMs: issue, ...f }),
    weatherClock, airClock: air?.clock, reevaluateAtMs,
    rankedContext: domestic && scope.version === "v000903" && /^ko(?:[-_,;]|$)/i.test(scope.language),
    ranked: domestic ? rankRows(row) : undefined,
  };
}

/** Re-evaluate a dispatch using its original scope. No weather generation is adopted here. */
export function selectionProductFacts(
  product: keyof SelectionSupplements, reply: SelectionSupplement, dispatch: SelectionScope, now: number, timeZone?: string,
) {
  switch (product) {
    case "warnings": return coordinateWarnings(reply, dispatch);
    case "air": return supplementaryAir(reply, dispatch, now);
    case "pollen": return supplementaryPollen(reply, dispatch, formatter(timeZone), now);
  }
}
