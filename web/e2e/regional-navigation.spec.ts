import { expect, test } from "./fixtures";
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
  fixture.recoverMetric();
  await page.getByRole("button", { name: /새로고침/ }).click();
  await expect(
    page.getByRole("radio", { name: /초미세먼지/, checked: true }),
  ).toContainText("24");
  await page.getByRole("radio", { name: /^미세먼지/ }).click();
  await expect(
    page.getByRole("radio", { name: /^미세먼지/, checked: true }),
  ).toContainText("47");
  expect(await preferences(page)).toEqual(original);
  await page.reload();
  await expect(
    page.getByRole("radio", { name: /^미세먼지/, checked: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "즐겨찾기 추가", exact: true })
    .click();
  await expect(page).toHaveURL(/\/air\/s_[a-z2-7]+\?pollutant=pm10/);
  expect((await preferences(page)).favorites).toHaveLength(
    original.favorites.length + 1,
  );
});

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
  const chart = page.locator(".hourly-chart");
  await expect(chart).toHaveAttribute(
    "data-cursor",
    (await focus.getAttribute("data-forecast-index"))!,
  );
  await expect(chart).toHaveAttribute("data-cursor-date", "2026-09-24");
  const readoutId = await chart.getAttribute("aria-describedby");
  await expect(page.locator(`[id="${readoutId}"]`)).toContainText(/내일|24일/);
  await page.getByRole("button", { name: /새로고침/ }).click();
  await expect(focus).toHaveAttribute("data-forecast-date", "2026-09-24");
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

test("daily starts on tomorrow's column and reads that date", async ({
  page,
}) => {
  await regionalFixture(page);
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
