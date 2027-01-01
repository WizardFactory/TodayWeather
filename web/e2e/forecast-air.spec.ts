import { test, expect } from "./fixtures";
import fixture from "../../docs/rewrite/examples/client-kma-response.json" with { type: "json" };
import dsf from "../src/demo/weather.json" with { type: "json" };
import nationFixture from "../src/demo/nation.json" with { type: "json" };
test("KMA mixed intervals and unverified air summary survive static offline reload", async ({
  page,
  context,
}) => {
  const raw: any = structuredClone(fixture.response);
  raw.current = {
    ...raw.current,
    date: "20260924",
    time: 23,
    t1h: 20,
    summaryAir: "<b>대기상태가 좋아요</b>",
  };
  delete raw.airInfoList;
  delete raw.airInfo;
  delete raw.current.arpltn;
  raw.short = [
    { date: "20260925", time: 0, t3h: 9, r06: 3 },
    { date: "20260925", time: 3, t3h: 14, r06: 6 },
    { date: "20260925", time: 6, t3h: 16, r06: 9 },
  ];
  raw.shortest = [
    { date: "20260925", time: "0000", t1h: 10, rn1: 0 },
    { date: "20260925", time: "0100", t1h: 11, rn1: -1 },
    { date: "20260925", time: "0200", t1h: 12, rn1: 1 },
    { date: "20260925", time: "0300", t1h: 13, rn1: -1 },
  ];
  await page.route(
    "https://todayweather.wizardfactory.net/weather/**",
    (route) => route.fulfill({ json: raw }),
  );
  await page.goto("/weather/seoul/hourly");
  await expect(page.locator(".temperature")).toBeVisible();
  await page.locator('[data-weather-section="hourly"]').getByText("차트 데이터 표", { exact: true }).click();
  const rows = page.locator('[data-weather-section="hourly"] .data-table tbody tr');
  // The chart and its table keep the native three-hour rows; the one-hour
  // rows remain in the rain and snow card below.
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(1)).toContainText("3:00");
  await expect(rows.nth(1).locator("td").nth(0)).toHaveText("14°");
  const rain = page.locator("section.panel").filter({
    has: page.getByRole("heading", { name: "강수·눈 예보", exact: true }),
  });
  // Shortest rn1 is an approximate 1-hour category; short r06 is the server's
  // three-hour forecast where no shortest amount replaces it.
  await expect(rain).toContainText("강수 0 mm · 1시간 예보(근사)");
  await expect(rain).toContainText("강수 1 mm 이하 · 1시간 예보(근사)");
  await expect(rain).toContainText("강수 6 mm · 3시간 예보");
  await expect(rain).toContainText("강수 9 mm · 3시간 예보");
  const note = page.getByRole("note");
  await expect(note).toContainText("<b>대기상태가 좋아요</b>");
  await expect(note.locator("b")).toHaveCount(0);
  await expect(note).toContainText("관측 시각 미확인");
  await page.getByRole("button", { name: "미세먼지", exact: true }).click();
  await expect(
    page.getByText("대기질 관측 자료가 없습니다", { exact: true }),
  ).toBeVisible();
  await expect(note).toContainText("측정값이 아닌 제공사 요약");
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await page.unroute("https://todayweather.wizardfactory.net/**");
  await page.unroute("https://todayweather.wizardfactory.net/weather/**");
  await context.setOffline(true);
  await page.reload();
  await expect(
    page.getByText("연결하지 못해 저장된 자료를 표시합니다"),
  ).toBeVisible();
  await expect(note).toContainText("관측 시각 미확인");
  await context.setOffline(false);
});
test("measured air remains primary and does not show the summary fallback", async ({
  page,
}) => {
  const raw = structuredClone(dsf) as any;
  raw.thisTime[1].summaryAir = "Fallback must not replace observations";
  await page.route(
    "https://todayweather.wizardfactory.net/weather/**",
    (route) => route.fulfill({ json: raw }),
  );
  await page.goto("/weather/seoul/hourly");
  await expect(page.locator(".temperature")).toBeVisible();
  await expect(page.getByRole("note")).toHaveCount(0);
  await page.getByRole("button", { name: "미세먼지", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "대기질 관측", exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("note")).toHaveCount(0);
});

test("air from another provider credits that provider and hides the station picker (#2628)", async ({
  page,
}) => {
  const raw: any = structuredClone(fixture.response);
  const last = { ...raw.airInfoList[0].last };
  delete last.stationName;
  delete last.sidoName;
  Object.assign(last, { source: "google", attribution: "Google Air Quality" });
  raw.airInfoList = [{ source: "google", last, pollutants: {} }];
  await page.route("https://todayweather.wizardfactory.net/weather/**", (r) =>
    r.fulfill({ json: raw }),
  );
  await page.goto("/weather/seoul/hourly");
  const credit = page.locator(".air-summary .source-credit");
  await expect(credit).toHaveText("대기질 정보: Google Air Quality");
  await page.getByRole("button", { name: "미세먼지", exact: true }).click();
  await expect(page.locator(".air-attribution")).toContainText(
    "대기질 정보: Google Air Quality",
  );
  await expect(page.locator(".air-attribution")).not.toContainText("환경공단");
  await expect(page.locator(".station-select")).toHaveCount(0);
});

test("an empty nationwide air list shows an empty state", async ({ page }) => {
  const nation: any = structuredClone(nationFixture);
  nation.air = [];
  await page.route(
    "https://todayweather.wizardfactory.net/v000903/nation/**",
    (r) => r.fulfill({ json: nation }),
  );
  await page.goto("/nation/air");
  await expect(
    page.locator(".region-list .empty-state", {
      hasText: "지역별 관측 자료가 없습니다",
    }),
  ).toBeVisible();
  await expect(page.locator(".region-row")).toHaveCount(0);
});
