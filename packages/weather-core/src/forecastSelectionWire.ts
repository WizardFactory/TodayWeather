import {
  SELECTION_HOUR_MS as hour, type SelectionClock, type SelectionFact, type SelectionInput,
  type SelectionRankedRow, type SelectionScope, type SelectionTopic,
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
  if (!date || !/^\d{8}$/.test(date) || h === undefined || !Number.isInteger(h) || h < 0 || h > 23) return;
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
  return local(next + " 00:00", zone);
}

function currentAir(row: ObjectValue, scope: SelectionScope, airUnit: unknown, zone: Intl.DateTimeFormat | undefined, domestic: boolean) {
  const raw = object(row.arpltn);
  const explicitSource = text(raw.source);
  const provider = explicitSource ?? "unknown";
  const atMs = local(raw.dataTime, zone);
  if (atMs === undefined) return null;
  // The legacy world branch always supplies WAQI. Google with converted pollutant
  // fields is distinguishable on the normalized v000903 path.
  const converted = !domestic && scope.version === "v000903" && provider === "google" &&
    ["pm25", "pm10", "no2", "o3", "co", "so2"].some(key => {
      const value = num(raw[key + "Value"]);
      return value !== undefined && value >= 0 && num(raw[key + "Grade"]) !== undefined;
    }) && local(row.mTime, zone) === atMs;
  const station = domestic && provider === "airkorea" && !!text(raw.stationName ?? raw.mCity);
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
    atMs, eligibleUntilMs, source: provider, scale, action: "air", detailOnly: scale === "unknown",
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
  const result = unit === "F" ? (v - 32) * 5 / 9 : unit === "C" ? v : undefined;
  if (result !== undefined && result >= -273.15) return result;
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
  if (!decoded || decoded.location.country && decoded.location.country !== scope.country) return [];
  return decoded.warnings.flatMap((row, sourceOrder) => {
    const source = decoded.sources.find(item => item.issuer === row.issuer && item.state === "current");
    const fresh = absolute(source?.freshUntil);
    const atMs = absolute(row.effectiveAt);
    const expires = absolute(row.expiresAt);
    if (fresh === undefined || atMs === undefined || expires === undefined) return [];
    const endsAt = min(expires, absolute(row.endsAt));
    const code = object(row).eventCode;
    return [{
      id: row.id, topic: "warning", kind: "warning", canonicalValue: null, source: row.issuer, sourceOrder,
      atMs, untilMs: endsAt, eligibleUntilMs: min(endsAt, fresh), action: "warnings",
      hazard: warnTopic(row.issuer, code).length ? row.issuer + ":" + code : undefined, covers: warnTopic(row.issuer, code),
    }];
  });
}

function addWeatherFacts(
  target: SelectionFact[], row: ObjectValue, units: ObjectValue, clock: SelectionClock,
  kind: "observation" | "forecast", domestic: boolean, detail?: ObjectValue,
) {
  const atMs = clock.atMs;
  const tempC = temp(row.temp_c, "C", domestic) ?? temp(row.t1h ?? row.t3h ?? row.temperature, units.temperatureUnit, domestic);
  const feels = temp(row.ftemp_c, "C", domestic) ?? temp(row.sensorytem ?? row.apparentTemperature, units.temperatureUnit, domestic);
  if (tempC !== undefined && feels !== undefined) target.push({
    id: "feels:" + atMs, topic: "heat_feels", kind, canonicalValue: Math.abs(tempC - feels),
    atMs, eligibleUntilMs: clock.eligibleUntilMs,
  });
  if (kind === "observation") {
    const rain = num(row.rn1);
    if (rain !== undefined && rain > 0 && (num(row.pty) ?? 0) > 0) target.push({
      id: "rain:" + atMs, topic: "rain", kind, canonicalValue: rain, atMs, eligibleUntilMs: clock.eligibleUntilMs,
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
  const expiry = Math.min(retrievedAtMs + hour, absolute(wire.expiresAt) ?? Infinity);
  const facts: SelectionFact[] = [];
  for (const item of list(wire.rows).map(object)) {
    const atMs = absolute(item.at);
    if (atMs === undefined) continue;
    const indexes = object(item.indexes), local = object(indexes.local);
    const code = text(local.code);
    const explicit = code === "usa_epa" || code === "usa_epa_nowcast";
    const scale = source === "openweather" ? "owm" : explicit ? "epa" : "uaqi";
    const value = num(source === "openweather" ? indexes.owm : explicit ? local.aqi : indexes.uaqi);
    if (value === undefined || value < 0) continue;
    facts.push({
      id: "air-forecast:" + source + ":" + scale + ":" + atMs,
      topic: "aqi", kind: "forecast", atMs, canonicalValue: value, action: "air", source, scale,
      retrievedAtMs, publicationAtMs, standardCode: explicit ? code : undefined, eligibleUntilMs: expiry, eligibleFromMs: retrievedAtMs,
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
    if (lookup.get(pointKey(fact, fact.atMs)) && before && after && !elevated(before) && elevated(fact) && elevated(after)) {
      const horizon = fact.scale === "uaqi" ? 12 : 24;
      facts.push({ ...fact, id: fact.id + ":onset", kind: "onset",
        eligibleFromMs: Math.max(retrievedAtMs, fact.atMs - horizon * hour + 1),
        eligibleUntilMs: Math.min(expiry, fact.atMs) });
    }
  }
  return facts;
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
  const day = basis.format(now).slice(0, 10);
  const start = local(day + " 00:00", basis), end = nextLocalDay(basis, now);
  if (start === undefined || end === undefined) return [];
  const match = payload.days.find(row => ("dateLocal" in row ? row.dateLocal : row.dateUtc) === day);
  return (match ? [...match.plants, ...match.types] : []).flatMap(row => {
    const canonicalValue = cams ? row.concentration : row.index;
    if (canonicalValue === undefined) return [];
    return [{
      id: "pollen:" + payload.source + ":" + day + ":" + row.code, topic: "pollen", kind: "day",
      canonicalValue, atMs: start, untilMs: end, eligibleUntilMs: min(end, retrievedAtMs + 24 * hour),
      source: payload.source, scale: cams ? "cams" : "google", dateBasis: cams ? "local" : "utc",
      retrievedAtMs, publicationAtMs, attribution: payload.attribution, authority: cams ? 1 : 0,
    }];
  });
}

function localDate(value: unknown) {
  const date = text(value)?.replaceAll(".", "").replaceAll("-", "");
  return date && /^\d{8}$/.test(date) ? date.slice(0, 4) + "-" + date.slice(4, 6) + "-" + date.slice(6) : undefined;
}

function outlookFacts(wire: ObjectValue, row: ObjectValue, units: ObjectValue, zone: Intl.DateTimeFormat,
  weather: SelectionClock | null, scope: SelectionScope, now: number, domestic: boolean, verifiedForecast: boolean, hourlyIssue?: number,
) {
  const result: SelectionFact[] = [];
  const day = zone.format(now).slice(0, 10);
  const start = local(day + " 00:00", zone);
  const end = nextLocalDay(zone, now);
  if (start === undefined || end === undefined) return result;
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
      id: "yesterday:" + weather.atMs, topic: "comparison", kind: "comparison", canonicalValue: Math.abs(current - past),
      atMs: weather.atMs, eligibleUntilMs: Math.min(end, weather.eligibleUntilMs ?? end), lowC: past, highC: current,
    });
  }
  const low = temp(daily?.tempMin_c, "C", domestic) ?? temp(daily?.tmn, units.temperatureUnit, domestic);
  const high = temp(daily?.tempMax_c, "C", domestic) ?? temp(daily?.tmx, units.temperatureUnit, domestic);
  if (daily && verifiedForecast && low !== undefined && high !== undefined && low <= high) {
    const range = { id: "range:" + start, canonicalValue: high - low, atMs: start, untilMs: end, lowC: low, highC: high };
    result.push({ ...range, topic: high - low >= 12 ? "comparison" : "range", kind: "range" });
  }
  if (!verifiedForecast) return result;

  const periods = new Map<number, ObjectValue | null>();
  for (const value of list(wire.shortest)) {
    const item = object(value);
    const at = local(item.dateObj, zone) ?? slot(item, zone, domestic);
    if (at === undefined) continue;
    if (domestic && (hourlyIssue === undefined || at <= hourlyIssue || at % hour !== 0 ||
        (item.pubDate == null ? at > Math.floor(hourlyIssue / hour) * hour + 6 * hour
          : kmaStamp(item.pubDate, zone, true) !== hourlyIssue))) continue;
    const previous = periods.get(at);
    if (previous === undefined) periods.set(at, item);
    else if (previous && (previous.pty !== item.pty || previous.rn1 !== item.rn1)) periods.set(at, null);
  }
  const hours = [...periods.keys()].sort((a, b) => a - b);
  if (!domestic && viewedCityProfile(scope.country).priority.includes("night_heat")) {
    const wall = zone.format(now);
    const localHour = Number(wall.slice(11, 13));
    if (localHour >= 16 || localHour < 6) {
      const nightDay = localHour >= 16 ? day : new Date(Date.parse(day + "T00:00:00Z") - 24 * hour).toISOString().slice(0, 10);
      const morningDay = localHour < 6 ? day : new Date(Date.parse(day + "T00:00:00Z") + 24 * hour).toISOString().slice(0, 10);
      const night = local(nightDay + " 19:00", zone), morning = local(morningDay + " 09:00", zone);
      const reveal = local(nightDay + " 16:00", zone), cutoff = local(morningDay + " 06:00", zone);
      if (night !== undefined && morning !== undefined && reveal !== undefined && cutoff !== undefined) {
        const temperatures: number[] = [];
        let complete = true, first = night;
        if (now > night) {
          const current = weather && weather.atMs <= now ? temp(row.temp_c, "C", false) ?? temp(row.t1h, units.temperatureUnit, false) : undefined;
          complete = current !== undefined;
          if (current !== undefined) temperatures.push(current);
          first = night + Math.ceil((now - night) / hour) * hour;
        }
        for (let at = first; at < morning; at += hour) {
          const item = periods.get(at);
          const value = temp(item?.temp_c, "C", false) ?? temp(item?.t1h, units.temperatureUnit, false);
          if (value === undefined) { complete = false; break; }
          temperatures.push(value);
        }
        if (complete && temperatures.length) result.push({
          id: "night:" + night, topic: "night_heat", kind: "interval", canonicalValue: Math.min(...temperatures),
          atMs: night, untilMs: morning, eligibleFromMs: reveal,
          eligibleUntilMs: Math.min(cutoff, end, now >= night ? first > now ? first : first + hour : night),
        });
      }
    }
  }
  // A point with a known type is useful. Only label an onset when the preceding exact hour was dry.
  for (const at of hours) {
    if (at < now || at >= Math.max(end, now + 12 * hour)) continue;
    const item = periods.get(at);
    const type = num(item?.pty);
    if (type === undefined || !Number.isInteger(type) || type <= 0) continue;
    const prior = periods.get(at - hour);
    const transition = num(prior?.pty) === 0;
    const horizonHours = at < end ? 24 : 12;
    result.push({
      id: "rain-hour:" + at, topic: "rain", kind: transition ? "onset" : "forecast",
      canonicalValue: type, atMs: at, horizonHours,
      eligibleFromMs: Math.max(start, at - horizonHours * hour + 1),
      eligibleUntilMs: Math.min(transition ? at : at + 1, domestic && hourlyIssue !== undefined ? hourlyIssue + 3 * hour : Infinity),
    });
    break;
  }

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
    let window: { start: number; end: number; peak: number } | undefined;
    for (const [at, uv] of [...seen].sort((a, b) => a[0] - b[0])) {
      const from = Math.max(at, rise), until = Math.min(at + hour, set);
      if (uv === null || uv < minimum || from >= until || until <= now) continue;
      if (!window) window = { start: from, end: until, peak: uv };
      else if (from === window.end) window = { start: window.start, end: until, peak: Math.max(uv, window.peak) };
      else break;
    }
    if (window) result.push({
      id: "uv:" + window.start, topic: "uv", kind: "window", canonicalValue: window.peak,
      atMs: window.start, untilMs: window.end, eligibleFromMs: start,
    });
    else if (!windowProfile && weather && weather.atMs >= rise && weather.atMs < set && now >= rise && now < set) {
      const uv = num(row.uvIndex ?? row.ultrv);
      if (uv !== undefined) result.push({
        id: "uv-current:" + weather.atMs, topic: "uv", kind: "observation", canonicalValue: uv,
        atMs: weather.atMs, eligibleUntilMs: Math.min(set, weather.eligibleUntilMs ?? set),
      });
    }
  }
  return result;
}

function kmaWarnings(row: ObjectValue, clock: SelectionClock | null, zone: Intl.DateTimeFormat | undefined): SelectionFact[] {
  if (!clock || clock.eligibleUntilMs === undefined) return [];
  return list(row.specialInfo ?? row.special).flatMap((value, sourceOrder) => {
    const special = object(value);
    const weather = num(special.weather), level = num(special.level);
    if (weather === undefined || !Number.isInteger(weather) || weather <= 0 || ![1, 2, 4].includes(level ?? 0)
      || !text(special.weatherStr) || !text(special.levelStr) || special.cancelled === true) return [];
    const end = special.expiresAt == null ? undefined : num(special.expiresAt) !== undefined
      ? num(special.expiresAt)! * 1000 : kmaStamp(special.expiresAt, zone);
    if (special.expiresAt != null && end === undefined) return [];
    const issued = kmaStamp(special.issuedAt ?? special.sentAt, zone);
    const area = text(special.areaCode ?? object(special.area).code);
    // Use a provider bulletin key or typed area and issue. Preserve unkeyed rows in the existing details.
    const id = text(special.id) ?? (area && issued !== undefined ? ["kma", area, weather, level, issued].join(":") : undefined);
    if (!id) return [];
    const covers: SelectionTopic[] = weather === 1 || weather === 10 ? ["wind_gust"]
      : weather === 9 || weather === 12 || weather === 13 ? ["heat_feels", "night_heat", "wbgt_heat"] : [];
    return [{
      id, topic: "warning", kind: "warning", atMs: issued ?? clock.atMs, untilMs: end,
      canonicalValue: null, eligibleUntilMs: min(clock.eligibleUntilMs!, end), action: "warnings", source: "kma",
      sourceOrder: -(level ?? 0) * 100 - weather + sourceOrder / 1000, covers,
      hazard: area ? "kma:" + area + ":" + weather : undefined,
    }];
  });
}

/** Adapt the response before legacy conversions discard scale or absolute hourly identity. */
export function adaptForecastSelection(
  payload: unknown, scope: SelectionScope, asOfMs: number, extra: SelectionSupplements = {},
): SelectionInput {
  const wire = object(payload);
  const domestic = wire.source === "KMA" && scope.country === "KR";
  const world = scope.version === "v000903" && (wire.source === "VC" || (!wire.source && object(wire.pubDate).VC !== undefined));
  if (!world && !domestic) return { facts: coordinateWarnings(extra.warnings, scope) };
  const row = object(domestic ? wire.current : list(wire.thisTime)[1]);
  const units = object(wire.units);
  const zone = formatter(domestic ? "Asia/Seoul" : object(wire.timezone).timezoneId);
  const weatherClock = weatherTime(row, zone, domestic);
  if (weatherClock && domestic) {
    weatherClock.eligibleUntilMs = min(weatherClock.atMs + 3 * hour, nextLocalDay(zone, weatherClock.atMs));
  }
  const air = currentAir(row, scope, units.airUnit, zone, domestic);
  const facts = coordinateWarnings(extra.warnings, scope);
  if (air) facts.push(air.fact);
  facts.push(...supplementaryAir(extra.air, scope, asOfMs), ...supplementaryPollen(extra.pollen, scope, zone, asOfMs));
  if (weatherClock) addWeatherFacts(facts, row, units, weatherClock, "observation", domestic);
  const issue = absolute(object(wire.pubDate).VC);
  const verifiedWorld = world && issue !== undefined && issue <= asOfMs;
  if (domestic) facts.push(...kmaWarnings(row, weatherClock, zone));
  const hourlyIssue = domestic ? kmaStamp(wire.shortestPubDate, zone, true) : undefined;
  const shortIssue = domestic ? kmaStamp(wire.shortPubDate, zone, true) : undefined;
  const fresh = (published: number | undefined, hours: number) =>
    published !== undefined && published <= asOfMs && asOfMs < published + hours * hour;
  const verifiedDomestic = fresh(hourlyIssue, 3) || fresh(shortIssue, 6);
  if (zone) facts.push(...outlookFacts(wire, row, units, zone, weatherClock, scope, asOfMs, domestic, verifiedWorld || verifiedDomestic,
    fresh(hourlyIssue, 3) ? hourlyIssue : undefined));
  if (verifiedWorld) {
    const hourly = new Map<number, ObjectValue>();
    for (const value of list(wire.hourly)) {
      const item = object(value);
      const atMs = local(item.at, zone) ?? local(item.dateObj, zone) ?? slot(item, zone, false);
      if (atMs !== undefined) hourly.set(atMs, item);
    }
    const details = new Map<number, ObjectValue>();
    for (const value of list(wire.hourlyDetails)) {
      const detail = object(value);
      const atMs = absolute(detail.at);
      if (atMs !== undefined) details.set(atMs, detail);
    }
    for (const atMs of new Set([...hourly.keys(), ...details.keys()])) {
      addWeatherFacts(facts, hourly.get(atMs) ?? {}, units, {atMs}, "forecast", false, details.get(atMs));
    }
  }
  return {
    facts, weatherClock, airClock: air?.clock,
    rankedContext: domestic && scope.version === "v000903" && /^ko(?:[-_]|$)/i.test(scope.language),
    ranked: domestic ? rankRows(row) : undefined,
  };
}
