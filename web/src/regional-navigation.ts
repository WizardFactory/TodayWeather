import { PLACES, type Place, type Pollutant } from "@todayweather/core";
import { nearbySaved } from "./deeplink";

const catalogCities = Object.fromEntries(
  PLACES.map((place) => [place.name, place]),
);
const weatherNames = [
  "서울",
  "춘천",
  "강릉",
  "대전",
  "청주",
  "전주",
  "광주",
  "대구",
  "부산",
  "제주",
  "인천",
  "목포",
  "여수",
  "안동",
  "울산",
];

type AirRegion = readonly [
  region: string,
  city: string,
  latitude: number,
  longitude: number,
  englishName: string,
];
// Representative points from server/lib/air/nationAir.js, kept independent of localized display text.
const airRegions: AirRegion[] = [
  ["서울", "서울", 37.5665, 126.978, "Seoul"],
  ["부산", "부산", 35.1796, 129.0756, "Busan"],
  ["대구", "대구", 35.8714, 128.6014, "Daegu"],
  ["인천", "인천", 37.4563, 126.7052, "Incheon"],
  ["광주", "광주", 35.1595, 126.8526, "Gwangju"],
  ["대전", "대전", 36.3504, 127.3845, "Daejeon"],
  ["울산", "울산", 35.5384, 129.3114, "Ulsan"],
  ["경기", "수원", 37.2636, 127.0286, "Suwon"],
  ["강원", "춘천", 37.8813, 127.7298, "Chuncheon"],
  ["충북", "청주", 36.6424, 127.489, "Cheongju"],
  ["충남", "홍성", 36.6012, 126.6608, "Hongseong"],
  ["전북", "전주", 35.8242, 127.148, "Jeonju"],
  ["전남", "목포", 34.8118, 126.3922, "Mokpo"],
  ["경북", "안동", 36.5684, 128.7294, "Andong"],
  ["경남", "창원", 35.228, 128.6811, "Changwon"],
  ["제주", "제주", 33.4996, 126.5312, "Jeju"],
  ["세종", "세종", 36.48, 127.289, "Sejong"],
];

export const regionNames = (air: boolean) =>
  air ? airRegions.map(([region]) => region) : weatherNames;

export function regionAnchor(region: string, air: boolean) {
  if (!air) {
    const catalog = weatherNames.includes(region)
      ? catalogCities[region]
      : undefined;
    return (
      catalog && {
        catalog,
        name: catalog.name,
        latitude: catalog.lat,
        longitude: catalog.lon,
      }
    );
  }
  const row = airRegions.find(([name]) => name === region);
  if (!row) return;
  const [, name, latitude, longitude, englishName] = row;
  return { catalog: catalogCities[name], name, latitude, longitude, englishName };
}

export function savedRegion(
  places: Place[],
  anchor: NonNullable<ReturnType<typeof regionAnchor>>,
) {
  return (
    places.find((place) => place.id === anchor.catalog?.id) ??
    nearbySaved(places, anchor.latitude, anchor.longitude)
  );
}

export const regionalMetrics = [
  "pm25",
  "pm10",
  "o3",
  "no2",
  "so2",
  "co",
] as const;

export type RegionalReading = {
  region: string;
  metric: Pollutant;
  value: number | null;
  at?: string;
  scope?: "province-average" | "representative-point";
  city?: string;
};
export type RegionalVisit =
  | { kind: "forecast"; date: string }
  | { kind: "air"; reading: RegionalReading };

// Forecast rows are already normalized wall times at the forecast location.
export const forecastDate = (at: string) => at.slice(0, 10);

export function koreanTomorrow(now = Date.now()) {
  const date = new Date(now + 86_400_000);
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

const warningAreaSuffixes = ["", "시", "도", "광역시", "특별시", "특별자치시", "특별자치도"];

// A subordinate occurrence makes the hint ambiguous, even with one top-level match.
export function warningAreaWeight(hint: string, area: string) {
  const names = new Set(warningAreaSuffixes.map((suffix) => hint + suffix));
  let depth = 0;
  let first = true;
  let weight = 0;
  for (const token of area.match(/[(),]|[^(),\s]+/g) ?? []) {
    switch (token) {
      case "(": depth++; break;
      case ")": depth--; first = false; break;
      case ",": first = depth === 0; break;
      default:
        if (names.has(token)) {
          const ambiguousCity = hint === "광주" && token === "광주시";
          weight += depth === 0 && first && !ambiguousCity ? 1 : 2;
        }
        first = false;
    }
  }
  return weight > 0 && depth !== 0 ? 2 : weight;
}
