type Row = Record<string, unknown>;
const record = (v: unknown): Row =>
  v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Row) : {};
const array = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
export type PollenEntry = {
  code: string;
  index?: number;
  inSeason?: boolean;
  concentration?: number;
};
export type CoordinatePollenForecast =
  | {
      source: "google";
      attribution: string;
      region: string;
      retrievedAt: string;
      days: { dateUtc: string; plants: PollenEntry[]; types: PollenEntry[] }[];
    }
  | {
      source: "cams_europe";
      attribution: string;
      region: string;
      timeZone: string;
      unit: "grains/m3";
      aggregation: "daily-max";
      referenceTime: string;
      retrievedAt: string;
      days: { dateLocal: string; hours: number; plants: PollenEntry[]; types: PollenEntry[] }[];
    };

export function normalizeCoordinatePollenForecast(
  value: unknown,
  now = Date.now(),
): CoordinatePollenForecast | undefined {
  const data = record(value);
  const { source, attribution, region, retrievedAt } = data;
  if (typeof attribution !== "string" || !attribution.trim() ||
      typeof region !== "string" || !/^[A-Z]{2}$/.test(region) || typeof retrievedAt !== "string") return;
  const age = now - Date.parse(retrievedAt);
  if (!Number.isFinite(age) || age >= 86_400_000 || age < -60_000) return;
  const pollenEntries = (value: unknown, allowConcentration: boolean): PollenEntry[] => array(value).flatMap((item) => {
    const { code, index, inSeason, concentration } = record(item);
    if (typeof code !== "string" || !/^[A-Z][A-Z0-9_]{0,63}$/.test(code)) return [];
    return [{
      code,
      ...(!allowConcentration && typeof index === "number" && Number.isInteger(index) && index >= 0 && index <= 5 ? { index } : {}),
      ...(!allowConcentration && typeof inSeason === "boolean" ? { inSeason } : {}),
      ...(allowConcentration && typeof concentration === "number" && Number.isFinite(concentration) && concentration >= 0 ? { concentration } : {}),
    }];
  });
  if (source === "google") {
    const days = array(data.days).flatMap((item) => {
      const row = record(item), dateUtc = row.dateUtc;
      if (typeof dateUtc !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(dateUtc)) return [];
      const plants = pollenEntries(row.plants, false), types = pollenEntries(row.types, false);
      return plants.length || types.length ? [{dateUtc, plants, types}] : [];
    });
    return days.length ? {source, attribution, region, retrievedAt, days} : undefined;
  }
  if (source === "cams_europe") {
    const { timeZone, unit, aggregation, referenceTime } = data;
    if (typeof timeZone !== "string" || !timeZone.trim() || unit !== "grains/m3" ||
        aggregation !== "daily-max" || typeof referenceTime !== "string" ||
        !Number.isFinite(Date.parse(referenceTime))) return;
    const days = array(data.days).flatMap((item) => {
      const row = record(item), dateLocal = row.dateLocal, hours = row.hours;
      if (typeof dateLocal !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(dateLocal) ||
          typeof hours !== "number" || !Number.isInteger(hours) || hours < 23 || hours > 25) return [];
      const plants = pollenEntries(row.plants, true), types = pollenEntries(row.types, true);
      return plants.length || types.length ? [{dateLocal, hours, plants, types}] : [];
    });
    return days.length ? {source, attribution, region, timeZone, unit, aggregation, referenceTime, retrievedAt, days} : undefined;
  }
  return;
}
