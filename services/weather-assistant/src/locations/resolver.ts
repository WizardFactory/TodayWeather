import { randomUUID } from 'node:crypto';
import { asInstant, validZone } from '../instants.js';
import type { GapReason, Language, LocationChoice, Site } from '../schema.js';
import type { LocationOutcome } from '../service.js';
import { parseCall } from '../validation.js';
import {
  builtInCatalog, canSearchPublicName, countryCode, forecastLabel, isPersonalAlias, matches, nameLabel,
  normalized, publicNameText, validPoint, validPublicPlace, validScopePart,
} from './catalog.js';
import type {
  LocationAdapter, LocationAdapterOptions, LocationChannel, Point, ProviderApproval, PublicName, PublicPlace,
  PublicSelection, TrustedLocationContext, VerifiedPointShare, WeatherTarget,
} from './types.js';

const minute = 60_000;
const maxShareMs = 5 * minute;
const maxReferences = 4096;
const maxChoices = 5;
const maxProviderRows = 25;
const providerTimeoutMs = 1500;

type Scope = Pick<TrustedLocationContext, 'callerId' | 'selectionScope' | 'channel'>;
type Resolution = LocationOutcome<WeatherTarget>;
type NativeResolution = Awaited<ReturnType<LocationAdapter['resolveNative']>>;
type Candidate = { place: PublicPlace; source: 'catalog' | 'provider' };
type Selection = { candidate: Candidate; scope: Scope; issuedAt: number; expiresAt: number };
type AuthorizedPoint = { candidate: Candidate } | { proof: VerifiedPointShare };

export function instantMs(value: string): number {
  try { return asInstant(value).epochMilliseconds; }
  catch { return NaN; }
}

export function freshGrant(issuedAt: string, expiresAt: string, now: number, maxAge: number): boolean {
  const issued = instantMs(issuedAt);
  const expires = instantMs(expiresAt);
  return issued <= now && now < expires && expires - issued <= maxAge;
}

export function validScope(scope: Scope | undefined): scope is Scope {
  return !!scope && validScopePart(scope.callerId) && validScopePart(scope.selectionScope) &&
    (scope.channel === 'assistant' || scope.channel === 'native');
}

function failure(status: Exclude<Resolution['status'], 'ok'>, reason: GapReason): Resolution {
  return { status, reason };
}

function goodApproval(approval: ProviderApproval): boolean {
  try {
    const terms = new URL(approval.termsUrl);
    return terms.protocol === 'https:' && !terms.username && !terms.password &&
      typeof approval.source === 'string' && publicNameText(approval.source) &&
      typeof approval.attribution === 'string' && publicNameText(approval.attribution) &&
      Number.isInteger(approval.requestsPerMinute) && approval.requestsPerMinute > 0 &&
      Number.isFinite(instantMs(approval.expiresAt));
  } catch {
    return false;
  }
}

function uniqueCatalog(rows: readonly PublicPlace[]): boolean {
  return rows.every(validPublicPlace) && new Set(rows.map(row => row.id)).size === rows.length;
}

export function createLocationAdapter<Evidence = unknown>(
  options: LocationAdapterOptions<Evidence>,
): LocationAdapter<Evidence> {
  const catalog = structuredClone(options.catalog ?? builtInCatalog);
  if (!uniqueCatalog(catalog)) throw new Error('Invalid public place catalog');
  const provider = options.provider;
  const approval = provider && structuredClone(provider.approval);
  const approvalValid = !!approval && goodApproval(approval);
  const ttl = options.referenceTtlMs ?? 2 * minute;
  if (!Number.isInteger(ttl) || ttl < 1 || ttl > 5 * minute) throw new Error('Invalid place reference lifetime');
  const references = new Map<string, Selection>();
  const generation: Record<LocationChannel, number> = { assistant: 0, native: 0 };
  let providerWindow = -Infinity;
  let providerRequests = 0;
  let providerInFlight = 0;

  function providerPermitted(channel: LocationChannel, language: Language, now: number): boolean {
    try {
      return !!provider && !!approval && approvalValid && provider.enabled() === true &&
        approval.channels.includes(channel) && approval.languages.includes(language) && now < instantMs(approval.expiresAt);
    } catch {
      return false;
    }
  }

  function invalidateSelections(channel: LocationChannel) {
    generation[channel]++;
    for (const [ref, selection] of references) {
      if (selection.scope.channel === channel) references.delete(ref);
    }
  }

  function issue(candidate: Candidate, scope: Scope, now: number) {
    for (const [ref, selection] of references) {
      if (selection.expiresAt <= now) references.delete(ref);
    }
    if (references.size >= maxReferences) references.delete(references.keys().next().value!);
    const ref = randomUUID();
    const expiresAt = candidate.source === 'provider' && approval
      ? Math.min(now + ttl, instantMs(approval.expiresAt)) : now + ttl;
    references.set(ref, {
      candidate, scope: { callerId: scope.callerId, selectionScope: scope.selectionScope, channel: scope.channel },
      issuedAt: now, expiresAt,
    });
    return { ref, expiresAt: new Date(expiresAt).toISOString() };
  }

  function matched(candidate: Candidate, language: Language, reference: Pick<Site, 'ref' | 'expiresAt'>): NativeResolution {
    const { place, source } = candidate;
    const slug = source === 'catalog' && place.resolution === 'exact' ? place.slug : undefined;
    const limitations = place.resolution === 'exact' ? [] : [...place.limitations ?? []];
    if (source === 'provider' && approval) limitations.push(approval.attribution);
    const site: Site = {
      id: 'public_place_' + place.id,
      label: forecastLabel(place, language),
      zone: place.zone,
      resolution: place.resolution,
      ...reference,
      ...(limitations.length ? { limitations } : {}),
    };
    const target: WeatherTarget = {
      lat: place.lat, lon: place.lon, country: place.country, private: false, ...(slug ? { slug } : {}),
    };
    return {
      location: { status: 'ok', site, target, ...(slug ? { publicPreview: 'https://link.todayweather.ai/place/' + slug } : {}) },
      ...(source === 'catalog' && place.resolution === 'exact' ? { catalogPoint: {
        id: place.id, lat: place.lat, lon: place.lon, country: place.country,
      } } : {}),
    };
  }

  function choose(candidates: readonly Candidate[], scope: Scope, language: Language, now: number): NativeResolution {
    const candidate = candidates[0];
    if (!candidate) return { location: failure('needs_location', 'unknown_name') };
    if (candidates.length === 1) return matched(candidate, language, issue(candidate, scope, now));

    const labels = new Set(candidates.map(({ place }) =>
      normalized(nameLabel(place, language)) + '\0' + normalized(place.locality) + '\0' + place.country));
    if (labels.size !== candidates.length || candidates.length > maxChoices) {
      return { location: failure('needs_location', 'ambiguous') };
    }

    const choices: LocationChoice[] = candidates.map(item => ({
      label: nameLabel(item.place, language),
      locality: item.place.locality,
      country: item.place.country,
      ...issue(item, scope, now),
    }));
    return { location: { status: 'needs_location', reason: 'ambiguous', choices } };
  }

  async function searchProvider(query: PublicName, language: Language, scope: Scope, now: number): Promise<NativeResolution> {
    if (!provider || !approval || !providerPermitted(scope.channel, language, now)) {
      return { location: failure('unavailable', 'approval_missing') };
    }
    if (now >= providerWindow + minute) {
      providerWindow = now;
      providerRequests = 0;
    }
    if (providerRequests >= approval.requestsPerMinute || providerInFlight >= 4) {
      return { location: failure('unavailable', 'budget') };
    }
    providerRequests++;
    providerInFlight++;
    const epoch = generation[scope.channel];
    const aborter = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const pending = Promise.resolve().then(() => provider.search(query, language, aborter.signal))
        .finally(() => providerInFlight--);
      const deadline = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          aborter.abort();
          reject(new Error('Place search deadline exceeded'));
        }, providerTimeoutMs);
      });
      const result = await Promise.race([pending, deadline]);
      const completedAt = instantMs(options.clock());
      if (completedAt < now || epoch !== generation[scope.channel] ||
        !providerPermitted(scope.channel, language, completedAt)) {
        return { location: failure('unavailable', 'approval_missing') };
      }
      if (result.status === 'budget') return { location: failure('unavailable', 'budget') };
      if (result.status !== 'ok' || !Array.isArray(result.places) || result.places.length > maxProviderRows ||
        !uniqueCatalog(result.places) || result.places.some(place => place.source !== approval.source ||
          (place.limitations?.length ?? 0) >= 8 || catalog.some(known => known.id === place.id))) {
        return { location: failure('unavailable', 'provider_unavailable') };
      }
      const candidates = result.places.filter(place => matches(place, query))
        .map((place): Candidate => ({ source: 'provider', place: structuredClone(place) }));
      return choose(candidates, scope, language, completedAt);
    } catch {
      return { location: failure('unavailable', 'provider_unavailable') };
    } finally {
      clearTimeout(timer);
    }
  }

  async function withPublicSelection(
    place: PublicSelection, language: Language, scope: Scope | undefined,
  ): Promise<NativeResolution> {
    const now = instantMs(options.clock());
    if (!Number.isFinite(now)) return { location: failure('unavailable', 'provider_unavailable') };

    if ('ref' in place) {
      const selection = references.get(place.ref);
      if (!selection || !validScope(scope) || now < selection.issuedAt || now >= selection.expiresAt ||
        scope.callerId !== selection.scope.callerId || scope.selectionScope !== selection.scope.selectionScope ||
        scope.channel !== selection.scope.channel ||
        (selection.candidate.source === 'provider' && !providerPermitted(scope.channel, language, now))) {
        return { location: failure('needs_location', 'expired_ref') };
      }
      const reference = { ref: place.ref, expiresAt: new Date(selection.expiresAt).toISOString() };
      return matched(selection.candidate, language, reference);
    }

    if (!publicNameText(place.name) || (place.locality !== undefined && !publicNameText(place.locality)) ||
      isPersonalAlias(place)) return { location: failure('needs_location', 'unknown_name') };
    if (!validScope(scope)) return { location: failure('permission_required', 'no_permission') };

    const rows = catalog.filter(row => matches(row, place));
    if (rows.length) return choose(rows.map(row => ({ place: row, source: 'catalog' })), scope, language, now);
    if (!canSearchPublicName(place)) return { location: failure('needs_location', 'unknown_name') };
    return searchProvider(place, language, scope, now);
  }

  async function authorizedPoint(
    point: Point, context: TrustedLocationContext<Evidence> | undefined, requestAt: string,
  ): Promise<AuthorizedPoint | undefined> {
    if (!validPoint(point) || !validScope(context) || context.channel !== 'assistant' ||
      (point.origin !== 'public_point' && point.origin !== 'explicit_share')) return undefined;

    if (point.origin === 'public_point') {
      const hits = catalog.filter(row => row.resolution === 'exact' && row.lat === point.lat && row.lon === point.lon);
      if (hits.length === 1 && hits[0]) return { candidate: { place: hits[0], source: 'catalog' } };
      if (hits.length > 1) return undefined;
    }

    if (!options.verifySharing || !validScopePart(context.requestId)) return undefined;
    const now = instantMs(requestAt);
    try {
      const verified = await options.verifySharing(context);
      const matching = verified.filter(proof => proof.callerId === context.callerId &&
        proof.requestId === context.requestId && proof.purpose === 'weather' &&
        proof.lat === point.lat && proof.lon === point.lon);
      const proof = matching[0];
      if (matching.length !== 1 || !proof || !freshGrant(proof.issuedAt, proof.expiresAt, now, maxShareMs) ||
        !freshGrant(proof.issuedAt, proof.expiresAt, instantMs(options.clock()), maxShareMs) ||
        typeof proof.zone !== 'string' || proof.zone.length > 80 || !validZone(proof.zone) ||
        (proof.country !== undefined && (typeof proof.country !== 'string' || !countryCode.test(proof.country)))) return undefined;
      return { proof };
    } catch {
      return undefined;
    }
  }

  const privateLabels: Record<Language, string> = {
    en: 'Shared location', es: 'Ubicación compartida', ja: '共有された場所', de: 'Geteilter Standort',
    pt: 'Local compartilhado', fr: 'Lieu partagé', ko: '공유한 위치',
  };

  return {
    async authorizePoint(point, context, requestAt) {
      return !!await authorizedPoint(point, context, requestAt);
    },
    async resolve(place, language, context) {
      const parsed = parseCall({ name: 'resolve_location', arguments: { language, place } });
      if (parsed.name !== 'resolve_location') throw new Error('Invalid location operation');
      if (!('lat' in place)) return (await withPublicSelection(place, language, context)).location;
      const requestAt = options.clock();
      const now = instantMs(requestAt);
      const permission = await authorizedPoint(place, context, requestAt);
      if (!permission || !validScope(context) || !Number.isFinite(now)) return failure('permission_required', 'no_permission');
      if ('candidate' in permission) {
        return matched(permission.candidate, language, issue(permission.candidate, context, now)).location;
      }
      const { proof } = permission;
      // The wire schema requires opaque site/ref values. Private refs are never stored or redeemable.
      const site: Site = {
        id: randomUUID(), ref: randomUUID(), label: privateLabels[language], zone: proof.zone, resolution: 'exact',
        expiresAt: new Date(Math.min(now + ttl, instantMs(proof.expiresAt))).toISOString(),
      };
      return { status: 'ok', site, target: {
        lat: proof.lat, lon: proof.lon, private: true, ...(proof.country ? { country: proof.country } : {}),
      } };
    },
    async resolveNative(place, language, scope) {
      if (scope.channel !== 'native') return { location: failure('permission_required', 'no_permission') };
      const parsed = parseCall({ name: 'resolve_location', arguments: { language, place } });
      if (parsed.name !== 'resolve_location' || 'lat' in parsed.arguments.place) {
        return { location: failure('permission_required', 'no_permission') };
      }
      return withPublicSelection(parsed.arguments.place, language, scope);
    },
    invalidateSelections,
  };
}
