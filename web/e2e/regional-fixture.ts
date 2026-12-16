import type { Page } from "@playwright/test";
import nation from "../src/demo/nation.json" with { type: "json" };
import weather from "../src/demo/weather.json" with { type: "json" };

const upstream = "https://todayweather.wizardfactory.net";
export const preferenceKey = "tw.web.v1.preferences";
export const atKoreanMidnight = new Date("2026-09-23T14:59:00Z");

export async function regionalFixture(
  page: Page,
  options: { missingForecast?: boolean } = {},
) {
  let missingMetric = true;
  let reversed = false;
  const observed = "2026-09-23 23:00";
  const warnings = [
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
    {
      name: "가상 특보 B",
      announcement: "2026-09-23T14:00:00Z",
      bulletin: "102",
      comment: "두 번째 안내",
      situationList: [
        {
          weatherStr: "강풍",
          levelStr: "주의보",
          info: [
            { location: "대구광역시 중구" },
            { location: "대구광역시 동구" },
          ],
        },
      ],
    },
  ];
  await page.route(upstream + "/v000903/nation/**", (route) =>
    route.fulfill({
      json: {
        ...nation,
        air: nation.air.map((row) =>
          row.sidoName === "충남"
            ? {
                ...row,
                pm25Value: 41,
                dataTime: observed,
                coverage: "province-average",
              }
            : row,
        ),
      },
    }),
  );
  await page.route(upstream + "/v000903/kma/special", (route) =>
    route.fulfill({
      json: reversed ? [...warnings].reverse() : warnings,
    }),
  );
  await page.route(upstream + "/weather/v000903/coord/**", (route) => {
    const [lat, lon] = new URL(route.request().url()).pathname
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
      name,
      address: name,
      location: { lat, long: lon },
      hourly: options.missingForecast
        ? body.hourly.filter(({ date }) => date !== "20260924")
        : body.hourly,
      daily: options.missingForecast
        ? body.daily.filter(({ date }) => date !== "20260924")
        : body.daily,
      airInfoList: body.airInfoList.map((station) => ({
        ...station,
        last: {
          ...station.last,
          pm25Value: missingMetric ? null : 24,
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
