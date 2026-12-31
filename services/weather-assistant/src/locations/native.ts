import { contractVersion } from '../schema.js';
import type { Language, Result } from '../schema.js';
import { parseCall, parseResult } from '../validation.js';
import { countryCode, placeId, publicNameText, validPoint } from './catalog.js';
import { freshGrant, instantMs, validScope } from './resolver.js';
import type { LocationAdapter, PublicCatalogPoint, PublicSelection, TrustedLocationContext } from './types.js';

const path = '/v1/places/resolve';
const minute = 60_000;
const maxGrantMs = 5 * minute;
const waitMs = 2000;
const lookupHeaders = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };

export interface VerifiedNativeGrant {
  callerId: string;
  /** Server-assigned flow from verified app authorization, independent of the JSON body. */
  selectionScope: string;
  audience: string;
  issuedAt: string;
  expiresAt: string;
}

export interface NativePlacesOptions {
  origin?: string;
  enabled?: () => boolean;
  verifyBearer?: (bearer: string, audience: string, signal: AbortSignal) =>
    VerifiedNativeGrant | undefined | Promise<VerifiedNativeGrant | undefined>;
  adapter: Pick<LocationAdapter, 'resolveNative' | 'invalidateSelections'>;
  clock: () => string;
  maxBodyBytes?: number;
  requestsPerMinute?: number;
}

export interface NativePlaceEnvelope {
  result: Result;
  catalogPoint?: PublicCatalogPoint;
}

type NativeHandler = ((request: Request) => Promise<Response>) & { invalidateSelections: () => void };
type Window = { from: number; count: number };

function error(code: string, status: number, headers?: Record<string, string>): Response {
  return Response.json({ error: code }, { status, headers: { ...lookupHeaders, ...headers } });
}

function configuredOrigin(origin: string | undefined): string | undefined {
  try {
    if (origin && new URL(origin).origin === origin && origin.startsWith('https://')) return origin;
  } catch {
    // Invalid deployment configuration leaves the route disabled.
  }
  return undefined;
}

function integerBound(value: number, min: number, max: number): number {
  if (!Number.isInteger(value) || value < min || value > max) throw new Error('Invalid native place lookup limit');
  return value;
}

function deadline<T>(pending: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    // The caller creates the work before supplying it here. Observe late failure.
    void pending.catch(() => {});
    return Promise.reject(new Error('Place lookup deadline exceeded'));
  }
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(new Error('Place lookup deadline exceeded'));
    signal.addEventListener('abort', abort, { once: true });
    void pending.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}

async function readBody(
  request: Request, maxBytes: number, signal: AbortSignal,
): Promise<{ value: unknown } | Response> {
  const length = request.headers.get('content-length');
  if (length !== null) {
    if (!/^\d+$/.test(length)) return error('invalid_request', 400);
    if (Number(length) > maxBytes) return error('body_too_large', 413);
  }
  const encoding = request.headers.get('content-encoding');
  if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(request.headers.get('content-type') ?? '') ||
    (encoding !== null && encoding.toLowerCase() !== 'identity')) return error('unsupported_media_type', 415);
  if (!request.body) return error('invalid_request', 400);
  const reader = request.body.getReader();
  const data = new Uint8Array(maxBytes);
  let size = 0;
  let complete = false;
  try {
    while (!complete) {
      const { done, value } = await deadline(reader.read(), signal);
      complete = done;
      if (done) break;
      if (size + value.byteLength > maxBytes) return error('body_too_large', 413);
      data.set(value, size);
      size += value.byteLength;
    }
    const body = new TextDecoder('utf-8', { fatal: true }).decode(data.subarray(0, size));
    return { value: JSON.parse(body) as unknown };
  } catch {
    return signal.aborted ? error('request_timeout', 408) : error('invalid_request', 400);
  } finally {
    if (!complete) void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

function nativeCall(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid place request');
  const input = value as Record<string, unknown>;
  const selection = Object.hasOwn(input, 'ref');
  const keys = selection ? ['language', 'ref'] : ['language', 'query', 'country', 'locality'];
  if (Object.keys(input).some(key => !keys.includes(key))) throw new Error('Invalid place request');
  const { language, ref, query, country, locality } = input;
  const place = selection ? { ref } : {
    name: query,
    ...(country === undefined ? {} : { country }),
    ...(locality === undefined ? {} : { locality }),
  };
  const call = parseCall({ name: 'resolve_location', arguments: { language, place } });
  if (call.name !== 'resolve_location' || 'lat' in call.arguments.place) throw new Error('Invalid place request');
  const publicPlace: PublicSelection = call.arguments.place;
  if ('name' in publicPlace && (!publicNameText(publicPlace.name) ||
    publicPlace.locality !== undefined && !publicNameText(publicPlace.locality))) throw new Error('Invalid place request');
  return { call, place: publicPlace };
}

const messages: Record<Language, readonly [choose: string, retry: string]> = {
  en: ['Choose or enter a public place.', 'Place lookup is unavailable. Try again or use a local place.'],
  es: ['Elige o escribe un lugar público.', 'La búsqueda no está disponible. Inténtalo de nuevo o usa un lugar local.'],
  ja: ['公共の場所を選ぶか入力してください。', '場所を検索できません。再試行するか、端末内の場所を使用してください。'],
  de: ['Wähle einen öffentlichen Ort oder gib einen ein.', 'Die Ortssuche ist nicht verfügbar. Versuche es erneut oder verwende einen lokalen Ort.'],
  pt: ['Escolha ou digite um local público.', 'A busca está indisponível. Tente novamente ou use um local do dispositivo.'],
  fr: ['Choisissez ou saisissez un lieu public.', 'La recherche est indisponible. Réessayez ou utilisez un lieu enregistré sur l’appareil.'],
  ko: ['공개 장소를 선택하거나 입력하세요.', '장소를 검색할 수 없습니다. 다시 시도하거나 기기에 저장된 장소를 이용하세요.'],
};

/** Mount on a trusted HTTPS listener. Never derive the Request origin from forwarding headers. */
export function createNativePlacesHandler(options: NativePlacesOptions): NativeHandler {
  const origin = configuredOrigin(options.origin);
  const verify = options.verifyBearer;
  const maxBytes = integerBound(options.maxBodyBytes ?? 2048, 1, 8192);
  const perCaller = integerBound(options.requestsPerMinute ?? 20, 1, 120);
  const callers = new Map<string, Window>();
  let globalWindow: Window | undefined;
  let inFlight = 0;
  let generation = 0;

  function invalidateSelections() {
    generation++;
    options.adapter.invalidateSelections('native');
    callers.clear();
    globalWindow = undefined;
  }

  function enabled(): boolean {
    try { return !!origin && !!verify && options.enabled?.() === true; }
    catch { return false; }
  }

  function callerAdmitted(id: string, now: number): boolean {
    for (const [key, window] of callers) {
      if (now >= window.from + minute) callers.delete(key);
    }
    const window = callers.get(id);
    if (window) {
      if (window.count >= perCaller) return false;
      window.count++;
    } else {
      if (callers.size >= 1024) return false;
      callers.set(id, { from: now, count: 1 });
    }
    return true;
  }

  async function handle(request: Request): Promise<Response> {
    if (!origin || !verify || !enabled()) {
      invalidateSelections();
      return error('lookup_disabled', 503);
    }
    const target = new URL(request.url);
    const requestOrigin = request.headers.get('origin');
    if (target.href !== origin + path || (requestOrigin !== null && requestOrigin !== origin) ||
      (request.headers.has('host') && request.headers.get('host') !== target.host)) return error('not_found', 404);
    if (request.method !== 'POST') return error('method_not_allowed', 405, { Allow: 'POST' });

    const bearer = /^Bearer ([A-Za-z0-9._~+/=-]{1,2048})$/i.exec(request.headers.get('authorization') ?? '')?.[1];
    if (!bearer) return error('unauthorized', 401, { 'WWW-Authenticate': 'Bearer' });
    const now = instantMs(options.clock());
    if (!Number.isFinite(now)) return error('lookup_unavailable', 503);
    if (!globalWindow || now >= globalWindow.from + minute) globalWindow = { from: now, count: 0 };
    if (inFlight >= 16 || globalWindow.count >= 300) return error('rate_limited', 429, { 'Retry-After': '60' });
    globalWindow.count++;
    inFlight++;
    const epoch = generation;

    try {
      const signal = AbortSignal.any([request.signal, AbortSignal.timeout(waitMs)]);
      let grant: VerifiedNativeGrant | undefined;
      try {
        grant = await deadline(Promise.resolve().then(() => verify(bearer, origin, signal)), signal);
      } catch {
        return error('unauthorized', 401, { 'WWW-Authenticate': 'Bearer' });
      }
      const scope: TrustedLocationContext<never> | undefined = grant && {
        callerId: grant.callerId, selectionScope: grant.selectionScope, channel: 'native',
      };
      function authorized(at: number): boolean {
        return !!grant && grant.audience === origin && freshGrant(grant.issuedAt, grant.expiresAt, at, maxGrantMs);
      }

      const authAt = instantMs(options.clock());
      if (!validScope(scope) || !authorized(authAt)) return error('unauthorized', 401, { 'WWW-Authenticate': 'Bearer' });
      if (!callerAdmitted(scope.callerId, authAt)) return error('rate_limited', 429, { 'Retry-After': '60' });

      const body = await readBody(request, maxBytes, signal);
      if (body instanceof Response) return body;
      let parsed: ReturnType<typeof nativeCall>;
      try { parsed = nativeCall(body.value); }
      catch { return error('invalid_request', 400); }

      if (!enabled() || epoch !== generation) return error('lookup_disabled', 503);
      if (!authorized(instantMs(options.clock()))) return error('unauthorized', 401, { 'WWW-Authenticate': 'Bearer' });
      const language = parsed.call.arguments.language;
      const { location, catalogPoint } = await deadline(options.adapter.resolveNative(parsed.place, language, scope), signal);
      if (!enabled() || epoch !== generation) {
        if (!enabled()) invalidateSelections();
        return error('lookup_disabled', 503);
      }

      const at = options.clock();
      if (!authorized(instantMs(at))) return error('unauthorized', 401, { 'WWW-Authenticate': 'Bearer' });
      const [choose, retry] = messages[language];
      const fields = location.status === 'ok' ? {
        status: location.status,
        places: [{ ...location.site, inputIndex: 0 }],
        summary: location.site.label,
        ...(location.publicPreview ? { detailUrl: location.publicPreview } : {}),
      } : {
        status: location.status,
        summary: location.choices?.length ? choose + ' ' + location.choices.map(choice =>
          choice.label + ' (' + [choice.locality, choice.country].filter(Boolean).join(', ') + ')').join(' / ')
          : location.status === 'needs_location' ? choose : retry,
        gaps: [{ reason: location.reason }],
        ...(location.choices?.length ? { choices: location.choices.map(choice => ({ ...choice, inputIndex: 0 })) } : {}),
      };
      const result = parseResult({ ...fields, language, contractVersion, policyVersion: 'public-places-1' },
        { call: parsed.call, at });
      const envelope: NativePlaceEnvelope = { result };
      if (location.status === 'ok' && location.site.resolution === 'exact' && location.target?.private === false &&
        catalogPoint && validPoint(catalogPoint) && placeId.test(catalogPoint.id) && countryCode.test(catalogPoint.country) &&
        catalogPoint.lat === location.target.lat && catalogPoint.lon === location.target.lon &&
        catalogPoint.country === location.target.country) {
        const { id, lat, lon, country } = catalogPoint;
        envelope.catalogPoint = { id, lat, lon, country };
      }
      return Response.json(envelope, { headers: lookupHeaders });
    } catch {
      return error('lookup_unavailable', 503);
    } finally {
      inFlight--;
    }
  }

  return Object.assign(handle, { invalidateSelections });
}
