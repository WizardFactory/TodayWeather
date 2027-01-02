import type { Page } from "@playwright/test";
import { legacyApiPath } from "./fixtures";
import nation from "../src/demo/nation.json" with { type: "json" };
import weather from "../src/demo/weather.json" with { type: "json" };

const upstream = "https://todayweather.wizardfactory.net";
export const preferenceKey = "tw.web.v1.preferences";
export const atKoreanMidnight = new Date("2026-09-23T14:59:00Z");

export async function regionalFixture(
  page: Page,
  options: {
    missingForecast?: boolean | "hourly";
    representativeCity?: string;
    representativeValue?: number;
    observedAt?: string;
    omitLocalAir?: boolean;
  } = {},
) {
  let missingMetric = true;
  let reversed = false;
  const observed = options.observedAt ?? "2026-09-23 23:00";
  // Bulletin A is a row from before the raw codes: no type, hazard or level code. Bulletin B carries them, as the
  // server sends them in every language (#2613 DR-10); only its words follow the request language.
  type Bulletin = Record<string, unknown> & { announcement: string };
  let editB: ((row: Bulletin) => Bulletin | Bulletin[] | null) | undefined;
  let held: Promise<void> | undefined;
  let failing = false;
  const warningRequests: { language: string; query: string }[] = [];
  const warnings = (language: string): Bulletin[] => {
    const english = language.toLowerCase().startsWith("en");
    const b: Bulletin = {
      type: 1,
      name: english ? "Sample warning B" : "가상 특보 B",
      announcement: "2026-09-23T14:00:00Z",
      bulletin: "102",
      comment: english ? "Second notice" : "두 번째 안내",
      situationList: [
        {
          weather: 1,
          weatherStr: english ? "Strong wind" : "강풍",
          level: 1,
          levelStr: english ? "Advisory" : "주의보",
          info: [
            { location: "대구광역시 중구" },
            { location: "대구광역시 동구" },
          ],
        },
      ],
    };
    const edited = editB ? editB(b) : b;
    return [
      {
        name: "가상 특보 A",
        announcement: "2026-09-23T13:00:00Z",
        bulletin: "101",
        comment: "첫 번째 안내",
        situationList: [
          {
            weatherStr: "강풍",
            levelStr: "주의보",
            info: [{ location: "대구광역시 북구" }],
          },
        ],
      },
      ...(Array.isArray(edited) ? edited : edited ? [edited] : []),
    ];
  };
  await page.route(upstream + "/v000903/nation/**", (route) =>
    route.fulfill({
      json: {
        ...nation,
        air: nation.air.map((row) =>
          row.sidoName === "충남"
            ? {
                ...row,
                pm25Value: options.representativeValue ?? 41,
                dataTime: observed,
                coverage: options.representativeCity ? "representative-point" : "province-average",
                representativeCity: options.representativeCity,
              }
            : row,
        ),
      },
    }),
  );
  await page.route(legacyApiPath("/v000903/kma/special"), async (route) => {
    const language = route.request().headers()["accept-language"] ?? "";
    warningRequests.push({ language, query: new URL(route.request().url()).search });
    // The answer is what the server held when the request arrived.
    const rows = warnings(language);
    const fails = failing;
    await held;
    if (fails) return route.fulfill({ status: 500, contentType: "text/plain", body: "x" });
    return route.fulfill({ json: reversed ? rows.reverse() : rows });
  });
  await page.route(upstream + "/weather/v000903/coord/**", (route) => {
    const url = new URL(route.request().url());
    const [lat, lon] = url.pathname
      .split("/")
      .at(-1)!
      .split(",")
      .map(Number);
    const name =
      Math.abs(lat - 35.871) < 0.01
        ? "대구"
        : Math.abs(lat - 36.6012) < 0.01
          ? "홍성"
          : Math.abs(lat - 37.567) < 0.01
            ? "서울"
            : undefined;
    if (!name) return route.abort();
    const body = structuredClone(weather);
    const local = {
      ...body,
      // The API answers in the requested air standard, which follows the browser's country.
      units: { ...body.units, airUnit: url.searchParams.get("airUnit") ?? body.units.airUnit },
      name,
      address: name,
      location: { lat, long: lon },
      hourly: options.missingForecast
        ? body.hourly.filter(({ date }) => date !== "20260924")
        : body.hourly,
      ...(options.omitLocalAir ? { airForecastAvailable: false } : {}),
      daily: options.missingForecast === true
        ? body.daily.filter(({ date }) => date !== "20260924")
        : body.daily,
      airInfoList: options.omitLocalAir ? [] : body.airInfoList.map((station) => ({
        ...station,
        last: {
          ...station.last,
          stationName: `${name} (가상)`,
          pm25Value: missingMetric ? null : 24,
          pm25Grade: 1,
          pm25Str: "좋음",
          pm25ActionGuide: "초미세먼지 관측 안내 예시",
          pm10Value: 47,
          dataTime: observed,
        },
      })),
    };
    return route.fulfill({ json: local });
  });
  return {
    recoverMetric() {
      missingMetric = false;
    },
    reorderWarnings() {
      reversed = true;
    },
    /** Later answers carry bulletin B as edited; null leaves it out and a list stands in its place. */
    editWarning(edit: (row: Bulletin) => Bulletin | Bulletin[] | null) {
      editB = edit;
    },
    /** Later requests fail, or succeed again. */
    failWarnings(fail: boolean) {
      failing = fail;
    },
    /** Answers wait until the returned function is called. */
    holdWarnings() {
      let release = () => {};
      held = new Promise((resolve) => {
        release = resolve;
      });
      return () => {
        held = undefined;
        release();
      };
    },
    warningRequests,
  };
}

export async function preferences(page: Page) {
  return page.evaluate((key) => {
    const value = JSON.parse(localStorage.getItem(key) ?? "{}");
    return {
      selected: value.selectedId,
      favorites: (value.places ?? []).map(
        (place: { id: string }) => place.id,
      ) as string[],
    };
  }, preferenceKey);
}
