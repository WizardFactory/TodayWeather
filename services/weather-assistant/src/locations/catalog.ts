import { validZone } from '../instants.js';
import type { Language } from '../schema.js';
import { disneylandParks } from './disneyland.js';
import type { PublicName, PublicPlace } from './types.js';

// City points and preview IDs from packages/weather-core/src/index.ts (PLACES).
const koreanCities = [
  ['seoul', 'Seoul', '서울', '서울특별시', 37.567, 126.978],
  ['busan', 'Busan', '부산', '부산광역시', 35.179, 129.076],
  ['incheon', 'Incheon', '인천', '인천광역시', 37.456, 126.705],
  ['daegu', 'Daegu', '대구', '대구광역시', 35.871, 128.601],
  ['daejeon', 'Daejeon', '대전', '대전광역시', 36.35, 127.385],
  ['ulsan', 'Ulsan', '울산', '울산광역시', 35.539, 129.311],
  ['jeju', 'Jeju City', '제주시', '제주특별자치도', 33.499, 126.531],
  ['gangneung', 'Gangneung', '강릉', '강원특별자치도', 37.752, 128.876],
  ['suwon', 'Suwon', '수원', '경기도', 37.263, 127.029],
  ['chuncheon', 'Chuncheon', '춘천', '강원특별자치도', 37.881, 127.73],
  ['cheongju', 'Cheongju', '청주', '충청북도', 36.642, 127.489],
  ['jeonju', 'Jeonju', '전주', '전북특별자치도', 35.824, 127.148],
  ['pohang', 'Pohang', '포항', '경상북도', 36.019, 129.343],
  ['mokpo', 'Mokpo', '목포', '전라남도', 34.811, 126.392],
  ['yeosu', 'Yeosu', '여수', '전라남도', 34.761, 127.662],
  ['andong', 'Andong', '안동', '경상북도', 36.569, 128.729],
] as const;

type KoreanCityId = typeof koreanCities[number][0];

const koreanCityNames: Partial<Record<KoreanCityId, PublicPlace['names']>> = {
  seoul: { es: 'Seúl', ja: 'ソウル', pt: 'Seul', fr: 'Séoul' },
  busan: { ja: '釜山' },
};

const koreanCityAliases: Partial<Record<KoreanCityId, readonly string[]>> = {
  seoul: ['서울시', '서울특별시'],
  busan: ['부산시', '부산광역시', 'Busán', 'プサン'],
  jeju: ['Jeju', '제주'],
};

const worldCities: readonly PublicPlace[] = [
  { id: 'tokyo', label: 'Tokyo', names: { ja: '東京', ko: '도쿄', es: 'Tokio', de: 'Tokio', pt: 'Tóquio' },
    aliases: ['東京都'],
    locality: 'Tokyo', country: 'JP', zone: 'Asia/Tokyo', lat: 35.69, lon: 139.692,
    resolution: 'exact', slug: 'tokyo', source: 'TodayWeather city catalog' },
  { id: 'london', label: 'London', names: { ko: '런던', es: 'Londres', pt: 'Londres', fr: 'Londres', ja: 'ロンドン' },
    locality: 'Greater London', country: 'GB', zone: 'Europe/London', lat: 51.507, lon: -0.128,
    resolution: 'exact', slug: 'london', source: 'TodayWeather city catalog' },
  { id: 'new-york', label: 'New York', names: { ko: '뉴욕', es: 'Nueva York', pt: 'Nova York', ja: 'ニューヨーク' },
    aliases: ['New York City', 'NYC', 'Nova Iorque'],
    locality: 'New York', country: 'US', zone: 'America/New_York', lat: 40.713, lon: -74.006,
    resolution: 'exact', slug: 'new-york', source: 'TodayWeather city catalog' },
  { id: 'berlin', label: 'Berlin', names: { ko: '베를린', es: 'Berlín', ja: 'ベルリン' },
    locality: 'Berlin', country: 'DE', zone: 'Europe/Berlin', lat: 52.52, lon: 13.405,
    resolution: 'exact', slug: 'berlin', source: 'TodayWeather city catalog' },
  { id: 'singapore', label: 'Singapore', names: { ko: '싱가포르', es: 'Singapur', de: 'Singapur', pt: 'Singapura', fr: 'Singapour', ja: 'シンガポール' },
    locality: 'Singapore', country: 'SG', zone: 'Asia/Singapore', lat: 1.352, lon: 103.82,
    resolution: 'exact', slug: 'singapore', source: 'TodayWeather city catalog' },
];

export const builtInCatalog: readonly PublicPlace[] = [
  ...koreanCities.map(([id, label, ko, locality, lat, lon]): PublicPlace => ({
    id, label, names: { ko, ...koreanCityNames[id] }, locality,
    aliases: koreanCityAliases[id] ?? [ko + '시'],
    lat, lon, slug: id, zone: 'Asia/Seoul', country: 'KR', resolution: 'exact', source: 'TodayWeather city catalog',
  })),
  { id: 'gwangju-metro', label: 'Gwangju Metropolitan City', names: { ko: '광주광역시', ja: '光州広域市' },
    aliases: ['Gwangju', '광주', '光州'], locality: 'Gwangju', localityAliases: ['광주광역시', '전라도', 'Jeolla'],
    lat: 35.16, lon: 126.852, slug: 'gwangju', zone: 'Asia/Seoul', country: 'KR', resolution: 'exact',
    source: 'TodayWeather city catalog' },
  // The municipality point comes from ios/Core/Sources/TWResources/Client/data/towns.json (areaNo 4161000000).
  { id: 'gwangju-gyeonggi', label: 'Gwangju-si', names: { ko: '광주시', ja: '広州市' },
    aliases: ['Gwangju', '광주', '広州'], locality: 'Gyeonggi-do', localityAliases: ['경기', '경기도', 'Gyeonggi'],
    lat: 37.43, lon: 127.26, zone: 'Asia/Seoul', country: 'KR', resolution: 'exact',
    source: 'TodayWeather domestic town catalog' },
  ...worldCities,
  ...disneylandParks,
];

const scopeText = /^[A-Za-z0-9._:-]{1,160}$/;
export const countryCode = /^[A-Z]{2}$/;
export const placeId = /^[a-z0-9-]{1,64}$/;

export function validScopePart(value: unknown): value is string {
  return typeof value === 'string' && scopeText.test(value);
}

export function validPoint(point: { lat?: unknown; lon?: unknown }): point is { lat: number; lon: number } {
  return typeof point.lat === 'number' && Number.isFinite(point.lat) && Math.abs(point.lat) <= 90 &&
    typeof point.lon === 'number' && Number.isFinite(point.lon) && Math.abs(point.lon) <= 180;
}

export function normalized(value: string): string {
  return value.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase();
}

function safeText(value: unknown): value is string {
  return typeof value === 'string' && Array.from(value).length <= 160 && !!value.trim() &&
    !/[\p{Cc}\p{Cf}]|(?:\b[a-z][a-z0-9+.-]*:\/\/)|\b(?:https?|file|data|javascript):/iu.test(value);
}

export function publicNameText(value: string): boolean {
  const name = normalized(value);
  return safeText(value) && /\p{L}/u.test(name) && !name.startsWith('//') &&
    !/\d\s*°|[?&](?:lat|lon|lng)=|[+-]?\d+(?:\.\d+)?\s*[,;]\s*[+-]?\d+(?:\.\d+)?/iu.test(name) &&
    !/^[+-]?\d[\d.]*\s*[nsew]\b/i.test(name);
}

const personalAliases = new Set([
  'home', 'my home', 'house', 'my house', 'work', 'my work', 'workplace', 'my workplace',
  'office', 'my office', 'school', 'my school', 'current location', 'my location', 'here',
  '집', '우리 집', '우리집', '내 집', '내집', '직장', '내 직장', '회사', '우리 회사',
  '사무실', '내 사무실', '학교', '우리 학교', '내 학교', '여기', '현재 위치', '현 위치', '내 위치',
  '自宅', '家', '私の家', '職場', '私の職場', '会社', 'オフィス', '私のオフィス', '事務所',
  '学校', '私の学校', '現在地', '現在の場所', 'ここ',
  'casa', 'mi casa', 'hogar', 'mi hogar', 'trabajo', 'mi trabajo', 'oficina', 'mi oficina',
  'escuela', 'mi escuela', 'colegio', 'mi colegio', 'ubicación actual', 'mi ubicación', 'aquí',
  'zuhause', 'zu hause', 'mein zuhause', 'arbeit', 'meine arbeit', 'arbeitsplatz', 'mein arbeitsplatz',
  'büro', 'mein büro', 'buero', 'mein buero', 'schule', 'meine schule', 'aktueller standort', 'mein standort', 'hier',
  'minha casa', 'lar', 'meu lar', 'trabalho', 'meu trabalho', 'escritório', 'meu escritório',
  'escola', 'minha escola', 'localização atual', 'minha localização', 'aqui',
  'maison', 'ma maison', 'chez moi', 'domicile', 'mon domicile', 'travail', 'mon travail',
  'bureau', 'mon bureau', 'école', 'mon école', 'position actuelle', 'ma position', 'ici',
]);

export function isPersonalAlias(query: PublicName): boolean {
  if (personalAliases.has(normalized(query.name))) return true;
  const locality = normalized(query.locality ?? '');
  return locality.split(/[,;/、]/u).some(component => personalAliases.has(component.trim()));
}

const sign = '[-+−]?';
const digits = String.raw`\p{Nd}+`;
const decimal = String.raw`(?:\p{Nd}+|(?<![\p{L}\p{M}\p{Nd}]))[.٫]\p{Nd}+`;
const number = sign + '(?:' + decimal + '|' + digits + ')';
const separators = ' *[,;/、،؛ ] *';
const coordinate = new RegExp([
  digits + ' *°',
  number + ' *[,;] *' + number,
  sign + decimal + separators + number,
  number + separators + sign + decimal,
].join('|'), 'u');

function privacyParts(value: string): string[] {
  return value.normalize('NFKC').normalize('NFD').replace(/\p{M}/gu, '')
    .toLowerCase().toUpperCase().toLowerCase().split(/[,;/、،]/u)
    .map(part => part.replace(/\p{White_Space}+/gu, ' ').replace(/^[\p{P} ]+|[\p{P} ]+$/gu, ''))
    .filter(Boolean);
}

const privateAliasParts = [...personalAliases].map(privacyParts);

export function canSearchPublicName(query: PublicName): boolean {
  const fields = [query.name, query.locality ?? ''];
  if (fields.some(value => coordinate.test(value.normalize('NFKC').replace(/\p{White_Space}+/gu, ' ')))) return false;
  const parts = new Set(fields.flatMap(privacyParts));
  return !privateAliasParts.some(alias => alias.every(part => parts.has(part)));
}

function publicStrings(values: unknown, limit: number): values is string[] {
  return Array.isArray(values) && values.length <= limit && values.every(safeText);
}

function publicNames(value: unknown): boolean {
  return value === undefined || (value !== null && typeof value === 'object' && !Array.isArray(value) &&
    Object.entries(value).every(([language, name]) => /^(en|es|ja|de|pt|fr|ko)$/.test(language) && safeText(name)));
}

export function validPublicPlace(place: PublicPlace): boolean {
  return !!place && typeof place.id === 'string' && placeId.test(place.id) && safeText(place.label) &&
    safeText(place.locality) && typeof place.country === 'string' && countryCode.test(place.country) &&
    safeText(place.zone) && place.zone.length <= 80 && validZone(place.zone) && validPoint(place) &&
    safeText(place.source) && publicNames(place.names) && publicNames(place.forecastNames) &&
    (place.aliases === undefined || publicStrings(place.aliases, 32)) &&
    (place.localityAliases === undefined || publicStrings(place.localityAliases, 32)) &&
    (place.slug === undefined || typeof place.slug === 'string' && placeId.test(place.slug)) &&
    (place.resolution === 'exact' || (place.resolution === 'nearby' || place.resolution === 'approximate') &&
      safeText(place.forecastLabel) && !!place.limitations?.length && publicStrings(place.limitations, 8));
}

export function matches(place: PublicPlace, query: PublicName): boolean {
  const name = normalized(query.name);
  const locality = query.locality && normalized(query.locality);
  return (!query.country || place.country === query.country) &&
    (!locality || [place.locality, ...place.localityAliases ?? []].some(value => normalized(value) === locality)) &&
    [place.label, ...Object.values(place.names ?? {}), ...place.aliases ?? []].some(value => normalized(value) === name);
}

export function nameLabel(place: PublicPlace, language: Language): string {
  return place.names?.[language] ?? place.label;
}

export function forecastLabel(place: PublicPlace, language: Language): string {
  return place.resolution === 'exact' ? nameLabel(place, language) : place.forecastNames?.[language] ?? place.forecastLabel!;
}
