import type { Language, Place } from '../schema.js';
import type { LocationOutcome, WeatherAssistantDependencies } from '../service.js';

type MaybePromise<T> = T | Promise<T>;
export type LocationChannel = 'assistant' | 'native';
export type PublicName = Extract<Place, { name: string }>;
export type PublicSelection = PublicName | Extract<Place, { ref: string }>;
export type Point = Extract<Place, { lat: number }>;

export interface WeatherTarget {
  lat: number;
  lon: number;
  country?: string;
  private: boolean;
  slug?: string;
}

export interface TrustedLocationContext<Evidence = unknown> {
  callerId: string;
  /** Server-established lookup flow. Keep it stable across explicit selection turns. */
  selectionScope: string;
  channel: LocationChannel;
  requestId?: string;
  evidence?: Evidence;
}

export interface VerifiedPointShare {
  callerId: string;
  requestId: string;
  purpose: 'weather';
  lat: number;
  lon: number;
  zone: string;
  country?: string;
  issuedAt: string;
  expiresAt: string;
}

export interface PublicPlace {
  id: string;
  label: string;
  names?: Partial<Record<Language, string>>;
  aliases?: readonly string[];
  country: string;
  locality: string;
  localityAliases?: readonly string[];
  zone: string;
  /** The actual weather point, including when coverage is approximate. */
  lat: number;
  lon: number;
  resolution: 'exact' | 'nearby' | 'approximate';
  forecastLabel?: string;
  forecastNames?: Partial<Record<Language, string>>;
  limitations?: readonly string[];
  source: string;
  /** A separately verified existing public preview slug. Catalog entries only. */
  slug?: string;
}

export interface ProviderApproval {
  source: string;
  attribution: string;
  termsUrl: string;
  channels: readonly LocationChannel[];
  languages: readonly Language[];
  expiresAt: string;
  requestsPerMinute: number;
}

export interface PublicPlaceProvider {
  // All usage rights and attribution requirements must have been reviewed for these channels.
  approval: ProviderApproval;
  enabled: () => boolean;
  search: (query: Readonly<PublicName>, language: Language, signal: AbortSignal) => MaybePromise<
    | { status: 'ok'; places: readonly PublicPlace[] }
    | { status: 'unavailable' | 'budget' }
  >;
}

export interface LocationAdapterOptions<Evidence = unknown> {
  clock: () => string;
  /** Independently reviewed public records. Defaults to the built-in catalog. */
  catalog?: readonly PublicPlace[];
  provider?: PublicPlaceProvider;
  /** Host verification uses trusted evidence only and must support idempotent verification. */
  verifySharing?: (context: Readonly<TrustedLocationContext<Evidence>>) => MaybePromise<readonly VerifiedPointShare[]>;
  referenceTtlMs?: number;
}

export interface PublicCatalogPoint {
  id: string;
  lat: number;
  lon: number;
  country: string;
}

export interface LocationAdapter<Evidence = unknown> extends Pick<
  WeatherAssistantDependencies<TrustedLocationContext<Evidence>, WeatherTarget>, 'resolve'
> {
  authorizePoint: NonNullable<WeatherAssistantDependencies<
    TrustedLocationContext<Evidence>, WeatherTarget
  >['authorizePoint']>;
  resolveNative: (
    place: PublicSelection, language: Language, scope: TrustedLocationContext<never>,
  ) => Promise<{ location: LocationOutcome<WeatherTarget>; catalogPoint?: PublicCatalogPoint }>;
  invalidateSelections: (channel: LocationChannel) => void;
}
