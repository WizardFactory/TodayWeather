import { expect, test } from "./fixtures";
import fr from "../src/i18n/fr";
import kma from "../../docs/rewrite/examples/client-kma-response.json" with { type: "json" };
import {
  atKoreanMidnight,
  preferences,
  regionalFixture,
} from "./regional-fixture";

test("a nationwide weather value opens a forecast preview without saving", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "서울", exact: true }).first().click();
  const original = await preferences(page);
  await page.goto("/nation/weather");
  const marker = page
    .locator("svg g")
    .filter({ has: page.locator(".map-name", { hasText: /^대구$/ }) });
  await marker.locator(".map-value").last().click();
  await expect(page).toHaveURL(/\/weather\/daegu\/hourly$/, { timeout: 3500 });
  await expect(page.getByRole("heading", { name: "대구" })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "즐겨찾기 추가", exact: true }),
  ).toBeVisible();
  expect(await preferences(page)).toEqual(original);
  await page.reload();
  await expect(
    page.getByRole("button", { name: "즐겨찾기 추가", exact: true }),
  ).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/nation\/weather$/);
  expect(await preferences(page)).toEqual(original);
  await page.getByRole("button", { name: "대구 상세 보기" }).first().focus();
  await page.keyboard.press("Enter");
  await page
    .getByRole("button", { name: "즐겨찾기 추가", exact: true })
    .click();
  await expect
    .poll(() => preferences(page))
    .toEqual({
      selected: "daegu",
      favorites: [...original.favorites, "daegu"],
    });
});

test("coordinate air preview retains the chosen pollutant across missing data and refresh", async ({
  page,
}) => {
  const fixture = await regionalFixture(page);
  await page.goto("/");
  await page.getByRole("button", { name: "서울", exact: true }).first().click();
  const original = await preferences(page);
  await page.goto("/nation/air");
  await page
    .locator(".region-list")
    .getByRole("button", { name: "충남 상세 보기" })
    .click();
  await expect(page).toHaveURL(/\/loc\?.*view=air.*pollutant=pm25/);
  await expect(page.getByRole("heading", { name: "홍성" })).toBeVisible();
  await expect(
    page.getByRole("note").filter({ hasText: "시·도 평균" }),
  ).toContainText("41");
  await expect(
    page.getByRole("radio", { name: /초미세먼지/, checked: true }),
  ).toContainText("—");
  const detail = page.locator(".air-detail-main");
  const pm25 = page.getByRole("radio", { name: /초미세먼지/, checked: true });
  await expect(pm25).not.toContainText("좋음");
  await expect(detail).not.toContainText(/좋음|초미세먼지 관측 안내 예시/);
  await expect(detail.locator(".air-orb")).toHaveClass(/grade-none/);
  fixture.recoverMetric();
  await page.getByRole("button", { name: /새로고침/ }).click();
  await expect(
    page.getByRole("radio", { name: /초미세먼지/, checked: true }),
  ).toContainText("24");
  await expect(pm25).toContainText("좋음");
  await expect(detail).toContainText("초미세먼지 관측 안내 예시");
  await page.getByRole("radio", { name: /^미세먼지/ }).click();
  await expect(
    page.getByRole("radio", { name: /^미세먼지/, checked: true }),
  ).toContainText("47");
  expect(await preferences(page)).toEqual(original);
  await page.reload();
  await expect(
    page.getByRole("radio", { name: /^미세먼지/, checked: true }),
  ).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/nation\/air$/);
  expect(await preferences(page)).toEqual(original);
  await page.getByRole("button", { name: "미세먼지", exact: true }).click();
  await page.locator(".region-list")
    .getByRole("button", { name: "충남 상세 보기" }).click();
  await expect(page.getByRole("radio", { name: /^미세먼지/, checked: true })).toBeVisible();
  await page
    .getByRole("button", { name: "즐겨찾기 추가", exact: true })
    .click();
  await expect(page).toHaveURL(/\/air\/s_[a-z2-7]+\?pollutant=pm10/);
  expect((await preferences(page)).favorites).toHaveLength(
    original.favorites.length + 1,
  );
});

test.describe("a region without an Air tab", () => {
  test.use({ locale: "fr-FR" });
  test("a nationwide air value opens the forecast with its pollutant and reading in the reader's language", async ({ page }) => {
    const fixture = await regionalFixture(page);
    fixture.recoverMetric();
    const languages: string[] = [];
    page.on("request", (request) => {
      if (request.url().includes("/weather/v000903/coord/36.601,"))
        languages.push(request.headers()["accept-language"] ?? "");
    });
    await page.goto("/nation/air");
    await page.locator(".region-list")
      .getByRole("button", { name: fr["nation.openRegion"].replace("{name}", fr["region.chungnam"]) }).click();
    await expect(page).toHaveURL(/\/loc\?.*view=hourly/);
    const detail = page.getByRole("dialog", { name: fr["regional.airDetails"] });
    await expect(detail).toBeVisible();
    const reading = detail.getByRole("note").filter({ hasText: fr["nation.provinceAverage"] });
    await expect(reading).toContainText(fr["region.chungnam"]);
    await expect(reading).toContainText("41");
    await expect(detail.getByRole("radio", { checked: true })).toContainText("24");
    await expect(page.locator("nav a[href*='/air']")).toHaveCount(0);
    expect(languages.length).toBeGreaterThan(0);
    expect(languages.every((value) => value.startsWith("fr"))).toBe(true);

    await page.keyboard.press("Escape");
    await expect(detail).toHaveCount(0);
    // The reading belongs to this visit only: a reload keeps the place, not the reading.
    await page.reload();
    await expect(page.locator(".temperature").first()).toBeVisible();
    await expect(page.getByRole("note").filter({ hasText: fr["nation.provinceAverage"] })).toHaveCount(0);
  });
});

for (const timezoneId of ["Asia/Seoul", "UTC", "America/Los_Angeles"]) {
  test.describe(`forecast dates in ${timezoneId}`, () => {
    test.use({ timezoneId });

    test("tomorrow remains the KST date captured on the map when detail loads after midnight", async ({
      page,
    }) => {
      await regionalFixture(page);
      await page.clock.setFixedTime(atKoreanMidnight);
      await page.goto("/");
      await page.getByRole("button", { name: "서울", exact: true }).first().click();
      await page.goto("/nation/weather");
      const tomorrow = page.getByRole("button", { name: "내일", exact: true });
      await tomorrow.click();
      await expect(tomorrow).toHaveClass(/active/);
      await expect(
        page.getByRole("button", { name: "오늘", exact: true }),
      ).not.toHaveClass(/active/);
      await page.route(
        "**/weather/v000903/coord/35.871,128.601?**",
        async (route) => {
          await page.clock.setFixedTime(new Date("2026-09-23T15:01:00Z"));
          await route.fallback();
        },
      );
      await page
        .locator(".region-list")
        .getByRole("button", { name: "대구 상세 보기" })
        .click();
      await expect(page).toHaveURL(/\/weather\/daegu\/hourly$/);
      const focus = page.locator(".hourly-columns [aria-current=date]");
      await expect(focus).toBeInViewport();
      await expect(focus).toHaveAttribute("data-forecast-date", "2026-09-24");
      await expect(focus).toHaveAttribute("data-forecast-at", "2026-09-24T00:00");
      const chart = page.locator(".hourly-chart");
      await expect(chart).toHaveAttribute(
        "data-cursor",
        (await focus.getAttribute("data-forecast-index"))!,
      );
      await expect(chart).toHaveAttribute("data-cursor-date", "2026-09-24");
      const readoutId = await chart.getAttribute("aria-describedby");
      await expect(page.locator(`[id="${readoutId}"]`)).toContainText(/(?:9\. 24\.|09-24)/);
      await chart.evaluate((el) => { el.scrollLeft = 0; });
      await expect.poll(() => chart.evaluate((el) => el.scrollLeft)).toBe(0);
      await page.getByRole("button", { name: /새로고침/ }).click();
      await expect(focus).toHaveAttribute("data-forecast-date", "2026-09-24");
      await expect.poll(() => chart.evaluate((el) => el.scrollLeft)).toBe(0);
    });

    test("a missing destination date is described without selecting another day", async ({
      page,
    }) => {
      await regionalFixture(page, { missingForecast: true });
      await page.clock.setFixedTime(atKoreanMidnight);
      await page.goto("/nation/weather");
      await page.getByRole("button", { name: "내일", exact: true }).click();
      await page
        .locator(".region-list")
        .getByRole("button", { name: "대구 상세 보기" })
        .click();
      await expect(
        page.getByRole("status").filter({ hasText: "2026-09-24" }),
      ).toBeVisible();
      await expect(page.locator(".hourly-columns [aria-current=date]")).toHaveCount(
        0,
      );
    });
  });
}

test.describe("KMA midnight abroad", () => {
  test.use({ timezoneId: "America/Los_Angeles" });
  test("a 24-hour row belongs to the next Korean forecast date", async ({ page }) => {
    await regionalFixture(page);
    await page.clock.setFixedTime(atKoreanMidnight);
    await page.route("**/weather/v000903/coord/35.871,128.601?**", (route) => route.fulfill({ json: {
      ...kma.response,
      name: "대구",
      location: { lat: 35.871, long: 128.601 },
      current: { ...kma.response.current, date: "20260923", time: 21 },
      shortest: [],
      short: [
        { date: "20260923", time: 21, t3h: 21 },
        { date: "20260923", time: 24, t3h: 19 },
        { date: "20260924", time: 3, t3h: 18 },
      ],
    } }));
    await page.goto("/nation/weather");
    await page.getByRole("button", { name: "내일", exact: true }).click();
    await page.locator(".region-list").getByRole("button", { name: "대구 상세 보기" }).click();
    const chart = page.locator(".hourly-chart");
    const focus = chart.locator("[aria-current=date]");
    // The chart starts just below a 720 px window; its own scroll position is what shows the date.
    await chart.scrollIntoViewIfNeeded();
    await expect(focus).toBeInViewport();
    await expect(focus).toHaveAttribute("data-forecast-at", "2026-09-24T00:00");
    await expect(chart).toHaveAttribute("data-cursor-date", "2026-09-24");
    const readout = page.locator(`[id="${await chart.getAttribute("aria-describedby")}"]`);
    await expect(readout).toContainText(/(?:9\. 24\.|09-24)/);
    await expect(readout).toContainText("19°C");
  });
});

for (const [city, label] of [["Hongseong", "홍성"], ["Future City", "Future City"]]) {
  test(`representative point keeps the correct name for ${city}`, async ({ page }) => {
    await regionalFixture(page, { representativeCity: city });
    await page.goto("/nation/air");
    const region = page.locator(".region-list").getByRole("button", { name: "충남 상세 보기" });
    await expect(region).toContainText(`대표 관측 지점 · ${label}`);
    await region.click();
    await expect(page.getByRole("note").filter({ hasText: "대표 관측 지점" }))
      .toContainText(`대표 관측 지점 · ${label}`);
  });
}

test("the selected bulletin retains the second area when the available list changes", async ({
  page,
}) => {
  const fixture = await regionalFixture(page);
  await page.goto("/warnings");
  await page
    .getByRole("button", { name: "대구광역시 동구", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "가상 특보 B" }),
  ).toBeVisible();
  await expect(
    page.getByText("대상 지역 · 대구광역시 동구", { exact: true }),
  ).toBeVisible();
  fixture.reorderWarnings();
  await expect(
    page.getByRole("heading", { name: "가상 특보 B" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "특보 목록" }).click();
  await expect(page.locator(".bulletin")).toHaveCount(2);
});

test("daily starts on tomorrow's column even when hourly lacks that date", async ({
  page,
}) => {
  await regionalFixture(page, { missingForecast: "hourly" });
  await page.clock.setFixedTime(atKoreanMidnight);
  await page.goto("/settings");
  await page.getByRole("combobox", { name: "시작 화면" }).selectOption("daily");
  await page.goto("/nation/weather");
  await page.getByRole("button", { name: "내일", exact: true }).click();
  await page
    .locator(".region-list")
    .getByRole("button", { name: "대구 상세 보기" })
    .click();
  await expect(page).toHaveURL(/\/weather\/daegu\/daily$/);
  const chart = page.locator(".daily-chart");
  await expect(page.locator(".hourly-chart")).toBeVisible();
  await expect(page.locator(".hourly-columns [aria-current=date]")).toHaveCount(0);
  await expect(page.getByRole("status").filter({ hasText: "2026-09-24 예보를 제공할 수 없습니다." }))
    .toHaveCount(0);
  const focused = chart.locator("[aria-current=date]");
  await expect(focused).toBeInViewport();
  await expect(chart).toHaveAttribute(
    "data-cursor",
    (await focused.getAttribute("data-forecast-index"))!,
  );
  await expect(chart).toHaveAttribute("data-cursor-date", "2026-09-24");
  const readoutId = await chart.getAttribute("aria-describedby");
  await expect(page.locator(`[id="${readoutId}"]`)).toContainText(/24/);
});
