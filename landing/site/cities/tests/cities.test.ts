import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PLACES } from "@todayweather/core";
import webKo from "../../../../web/src/i18n/ko.ts";
import { cities, releasePolicy, siteRequest } from "../policy.ts";

// The expected list, written down apart from cities.json. A slug is part of a published address and never changes.
// Offsets are the hours ahead of UTC in January and in July 2027.
type Expected = readonly [slug: string, name: string, language: string, country: string, zone: string, january: number, july: number];
const expected: readonly Expected[] = [
  ["new-york", "New York", "en", "US", "America/New_York", -5, -4],
  ["los-angeles", "Los Angeles", "en", "US", "America/Los_Angeles", -8, -7],
  ["chicago", "Chicago", "en", "US", "America/Chicago", -6, -5],
  ["miami", "Miami", "en", "US", "America/New_York", -5, -4],
  ["houston", "Houston", "en", "US", "America/Chicago", -6, -5],
  ["philadelphia", "Philadelphia", "en", "US", "America/New_York", -5, -4],
  ["dallas", "Dallas", "en", "US", "America/Chicago", -6, -5],
  ["washington-dc", "Washington DC", "en", "US", "America/New_York", -5, -4],
  ["atlanta", "Atlanta", "en", "US", "America/New_York", -5, -4],
  ["seattle", "Seattle", "en", "US", "America/Los_Angeles", -8, -7],
  ["detroit", "Detroit", "en", "US", "America/Detroit", -5, -4],
  ["san-jose", "San Jose", "en", "US", "America/Los_Angeles", -8, -7],
  ["minneapolis-saint-paul", "Minneapolis–Saint Paul", "en", "US", "America/Chicago", -6, -5],
  ["phoenix", "Phoenix", "en", "US", "America/Phoenix", -7, -7],
  ["london", "London", "en", "GB", "Europe/London", 0, 1],
  ["manchester", "Manchester", "en", "GB", "Europe/London", 0, 1],
  ["toronto", "Toronto", "en", "CA", "America/Toronto", -5, -4],
  ["sydney", "Sydney", "en", "AU", "Australia/Sydney", 11, 10],
  ["melbourne", "Melbourne", "en", "AU", "Australia/Melbourne", 11, 10],
  ["auckland", "Auckland", "en", "NZ", "Pacific/Auckland", 13, 12],
  ["dublin", "Dublin", "en", "IE", "Europe/Dublin", 0, 1],
  ["seoul", "서울", "ko", "KR", "Asia/Seoul", 9, 9],
  ["busan", "부산", "ko", "KR", "Asia/Seoul", 9, 9],
  ["daegu", "대구", "ko", "KR", "Asia/Seoul", 9, 9],
  ["incheon", "인천", "ko", "KR", "Asia/Seoul", 9, 9],
  ["daejeon", "대전", "ko", "KR", "Asia/Seoul", 9, 9],
  ["gwangju", "광주", "ko", "KR", "Asia/Seoul", 9, 9],
  ["ulsan", "울산", "ko", "KR", "Asia/Seoul", 9, 9],
  ["jeju", "제주", "ko", "KR", "Asia/Seoul", 9, 9],
  ["gangneung", "강릉", "ko", "KR", "Asia/Seoul", 9, 9],
  ["suwon", "수원", "ko", "KR", "Asia/Seoul", 9, 9],
  ["chuncheon", "춘천", "ko", "KR", "Asia/Seoul", 9, 9],
  ["cheongju", "청주", "ko", "KR", "Asia/Seoul", 9, 9],
  ["jeonju", "전주", "ko", "KR", "Asia/Seoul", 9, 9],
  ["pohang", "포항", "ko", "KR", "Asia/Seoul", 9, 9],
  ["mokpo", "목포", "ko", "KR", "Asia/Seoul", 9, 9],
  ["yeosu", "여수", "ko", "KR", "Asia/Seoul", 9, 9],
  ["andong", "안동", "ko", "KR", "Asia/Seoul", 9, 9],
  ["mexico-city", "Ciudad de México", "es", "MX", "America/Mexico_City", -6, -6],
  ["madrid", "Madrid", "es", "ES", "Europe/Madrid", 1, 2],
  ["barcelona", "Barcelona", "es", "ES", "Europe/Madrid", 1, 2],
  ["buenos-aires", "Buenos Aires", "es", "AR", "America/Argentina/Buenos_Aires", -3, -3],
  ["bogota", "Bogotá", "es", "CO", "America/Bogota", -5, -5],
  ["santiago", "Santiago", "es", "CL", "America/Santiago", -3, -4],
  ["montevideo", "Montevideo", "es", "UY", "America/Montevideo", -3, -3],
  ["berlin", "Berlin", "de", "DE", "Europe/Berlin", 1, 2],
  ["dortmund", "Dortmund", "de", "DE", "Europe/Berlin", 1, 2],
  ["cologne", "Köln", "de", "DE", "Europe/Berlin", 1, 2],
  ["frankfurt-am-main", "Frankfurt am Main", "de", "DE", "Europe/Berlin", 1, 2],
  ["zurich", "Zürich", "de", "CH", "Europe/Zurich", 1, 2],
  ["vienna", "Wien", "de", "AT", "Europe/Vienna", 1, 2],
  ["paris", "Paris", "fr", "FR", "Europe/Paris", 1, 2],
  ["lyon", "Lyon", "fr", "FR", "Europe/Paris", 1, 2],
  ["montreal", "Montréal", "fr", "CA", "America/Toronto", -5, -4],
  ["brussels", "Bruxelles", "fr", "BE", "Europe/Brussels", 1, 2],
  ["sao-paulo", "São Paulo", "pt", "BR", "America/Sao_Paulo", -3, -3],
  ["rio-de-janeiro", "Rio de Janeiro", "pt", "BR", "America/Sao_Paulo", -3, -3],
  ["recife", "Recife", "pt", "BR", "America/Recife", -3, -3],
  ["lisbon", "Lisboa", "pt", "PT", "Europe/Lisbon", 0, 1],
  ["tokyo", "東京", "ja", "JP", "Asia/Tokyo", 9, 9],
  ["osaka-kyoto", "大阪・京都", "ja", "JP", "Asia/Tokyo", 9, 9],
  ["nagoya", "名古屋", "ja", "JP", "Asia/Tokyo", 9, 9],
];

// The research record names a city in English and its country in three letters.
const research = new Map<string, { lat: number; lon: number }>(readFileSync(
  new URL("../../../../docs/evidence/research/mobile-markets-2026-11-20/city-comparison.csv", import.meta.url), "utf8",
).trim().split(/\r?\n/).slice(1).map((line) => {
  const [name, , country, lat, lon] = line.split(",");
  return [`${name}, ${country}`, { lat: Number(lat), lon: Number(lon) }] as const;
}));
const researchNames: Record<string, string> = {
  "los-angeles": "Los Angeles, USA", chicago: "Chicago, USA", miami: "Miami, USA", houston: "Houston, USA",
  philadelphia: "Philadelphia, USA", dallas: "Dallas, USA", "washington-dc": "Washington D.C., USA", atlanta: "Atlanta, USA",
  seattle: "Seattle, USA", detroit: "Detroit, USA", "san-jose": "San Jose, USA",
  "minneapolis-saint-paul": "Minneapolis [Saint Paul], USA", phoenix: "Phoenix, USA", manchester: "Manchester, GBR",
  toronto: "Toronto, CAN", sydney: "Sydney, AUS", melbourne: "Melbourne, AUS", auckland: "Auckland, NZL", dublin: "Dublin, IRL",
  "mexico-city": "Mexico City, MEX", madrid: "Madrid, ESP", barcelona: "Barcelona, ESP", "buenos-aires": "Buenos Aires, ARG",
  bogota: "Bogota, COL", santiago: "Santiago, CHL", montevideo: "Montevideo, URY", dortmund: "Dortmund, DEU", cologne: "Cologne, DEU",
  "frankfurt-am-main": "Frankfurt am Main, DEU", zurich: "Zurich, CHE", vienna: "Vienna, AUT", paris: "Paris, FRA", lyon: "Lyon, FRA",
  montreal: "Montreal, CAN", brussels: "Brussels, BEL", "sao-paulo": "São Paulo, BRA", "rio-de-janeiro": "Rio de Janeiro, BRA",
  recife: "Recife, BRA", lisbon: "Lisbon, PRT", "osaka-kyoto": "Osaka [Kyoto], JPN", nagoya: "Nagoya, JPN",
};
const countryCodes: Record<string, string> = {
  US: "USA", GB: "GBR", CA: "CAN", AU: "AUS", NZ: "NZL", IE: "IRL", MX: "MEX", ES: "ESP", AR: "ARG", CO: "COL", CL: "CHL", UY: "URY",
  DE: "DEU", CH: "CHE", AT: "AUT", FR: "FRA", BE: "BEL", BR: "BRA", PT: "PRT", JP: "JPN",
};
const inCatalog = (slug: string) => PLACES.find(({ id }) => id === slug);

describe("the city list", () => {
  it("holds the 62 cities with their name, language, country and time zone", () => {
    expect(cities.map(({ slug, name, language, country, timeZone }) => [slug, name, language, country, timeZone]))
      .toEqual(expected.map((city) => city.slice(0, 5)));
    const languages = cities.reduce<Record<string, number>>((count, { language }) => ({ ...count, [language]: (count[language] ?? 0) + 1 }), {});
    expect(languages).toEqual({ en: 21, ko: 17, es: 7, de: 6, fr: 4, pt: 4, ja: 3 });
  });

  it("has the fields of a city only, with names in composed characters", () => {
    for (const city of cities) {
      expect(Object.keys(city)).toEqual(["slug", "name", "country", "language", "timeZone", "lat", "lon"]);
      expect(city.name).toBe(city.name.normalize("NFC").trim());
      expect(city.slug).toMatch(/^[a-z]+(-[a-z]+)*$/);
    }
  });

  it("names every city and every point once", () => {
    expect(new Set(cities.map(({ slug }) => slug)).size).toBe(62);
    expect(new Set(cities.map(({ lat, lon }) => `${lat},${lon}`)).size).toBe(62);
  });

  it("takes the point and country of a WebApp city from the WebApp's catalog", () => {
    const shared = cities.filter(({ slug }) => inCatalog(slug));
    expect(shared).toHaveLength(21);
    for (const { slug, country, lat, lon } of shared) expect(inCatalog(slug), slug).toMatchObject({ country, lat, lon });
    // The catalog has one more place, which has no page.
    expect(PLACES.map(({ id }) => id).filter((id) => !cities.some(({ slug }) => slug === id))).toEqual(["singapore"]);
  });

  it("names a Korean city as the WebApp does", () => {
    const korean = cities.filter(({ country }) => country === "KR");
    expect(korean).toHaveLength(17);
    for (const { slug, name } of korean) expect(webKo[`city.${slug}` as keyof typeof webKo], slug).toBe(name);
  });

  it("takes every other point from the research record, rounded to three decimals", () => {
    const others = cities.filter(({ slug }) => !inCatalog(slug));
    expect(others.map(({ slug }) => slug).sort()).toEqual(Object.keys(researchNames).sort());
    expect(others).toHaveLength(41);
    for (const { slug, country, lat, lon } of others) {
      const name = researchNames[slug];
      expect(name.endsWith(`, ${countryCodes[country]}`), slug).toBe(true);
      const point = research.get(name)!;
      expect(point, name).toBeDefined();
      expect({ lat, lon }, slug).toEqual({ lat: Number(point.lat.toFixed(3)), lon: Number(point.lon.toFixed(3)) });
    }
  });

  it("uses zones that follow the local clock", () => {
    const hours = (at: string, timeZone: string) => {
      const wall = new Intl.DateTimeFormat("sv-SE", { timeZone, dateStyle: "short", timeStyle: "medium" }).format(new Date(at));
      return (Date.parse(`${wall.replace(" ", "T")}Z`) - Date.parse(at)) / 3_600_000;
    };
    for (const [slug, , , , , january, july] of expected) {
      const { timeZone } = cities.find((city) => city.slug === slug) ?? { timeZone: "" };
      expect([hours("2027-01-15T12:00:00Z", timeZone), hours("2027-07-15T12:00:00Z", timeZone)], slug).toEqual([january, july]);
    }
  });

  it("asks for no air and stores nothing under the release policy", () => {
    expect(releasePolicy).toEqual({ version: 1, air: {}, storage: {} });
    expect(new Set(cities.map((city) => siteRequest(city, releasePolicy).airProvider))).toEqual(new Set(["none"]));
  });
});
