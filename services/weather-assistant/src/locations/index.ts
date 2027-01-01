export { createLocationAdapter } from './resolver.js';
export { createNativePlacesHandler } from './native.js';
export { protectTerrainAdvice } from './terrain.js';
export type { NativePlaceEnvelope, NativePlacesOptions, VerifiedNativeGrant } from './native.js';
export type {
  LocationAdapter, LocationAdapterOptions, PublicCatalogPoint, PublicPlace, PublicPlaceProvider,
  ProviderApproval, TrustedLocationContext, VerifiedPointShare, WeatherTarget,
} from './types.js';
