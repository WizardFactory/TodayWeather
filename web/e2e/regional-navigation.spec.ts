import { expect, test } from "./fixtures";
import fr from "../src/i18n/fr";
import kma from "../../docs/rewrite/examples/client-kma-response.json" with { type: "json" };
import {
  atKoreanMidnight,
  preferenceKey,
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
  // #2613 A1: the reordered answer is in fact read, and the detail is still the second area of bulletin B.
  const answers = fixture.warningRequests.length;
  await page.getByRole("button", { name: "날씨 새로고침" }).click();
  await expect.poll(() => fixture.warningRequests.length).toBe(answers + 1);
  await expect(
    page.getByRole("heading", { name: "가상 특보 B" }),
  ).toBeVisible();
  await expect(
    page.getByText("대상 지역 · 대구광역시 동구", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "특보 목록" }).click();
  await expect(page.locator(".bulletin")).toHaveCount(2);
});

// #2613 A1 (S12): a manually opened warning follows the notice, not the words or the position it had.
const selectionLost = "선택한 특보를 최신 목록에서 찾을 수 없습니다.";
function setPreferences(page: import("@playwright/test").Page, language: string, temperatureUnit: string) {
  return page.evaluate(
    ([key, language, temperatureUnit]) => {
      const saved = JSON.parse(localStorage.getItem(key)!);
      saved.settings.language = language;
      saved.settings.units.temperatureUnit = temperatureUnit;
      saved.settings.userUnits = ["temperatureUnit"];
      localStorage.setItem(key, JSON.stringify(saved));
      window.dispatchEvent(new StorageEvent("storage", { key }));
    },
    [preferenceKey, language, temperatureUnit],
  );
}
for (const standalone of [false, true]) {
  const layout = standalone ? "standalone PWA" : "desktop";
  test.describe(`warning detail, ${layout}`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize(
        standalone ? { width: 390, height: 844 } : { width: 1440, height: 990 },
      );
      if (standalone) {
        await page.addInitScript(() =>
          Object.defineProperty(navigator, "standalone", { value: true }),
        );
      }
    });

    test("a selected area follows its notice into another language and unit", async ({ page }) => {
      const fixture = await regionalFixture(page);
      await page.goto("/warnings");
      await page.getByRole("button", { name: "대구광역시 동구", exact: true }).click();
      await expect(page.getByRole("heading", { name: "가상 특보 B", level: 1 })).toBeVisible();
      await expect(page.getByRole("heading", { name: "강풍 · 주의보", level: 2 })).toBeVisible();
      const release = fixture.holdWarnings();
      const before = fixture.warningRequests.length;
      await setPreferences(page, "en", "F");
      // While the English answer is pending the Korean one is not shown as current.
      await expect(page.getByRole("button", { name: "Back to warnings" })).toBeVisible();
      await expect(page.getByRole("status").filter({ hasText: "Loading weather" })).toBeVisible();
      await expect(page.getByText("가상 특보 B")).toHaveCount(0);
      await expect(page.getByText("강풍 · 주의보")).toHaveCount(0);
      await expect(page.getByText("두 번째 안내")).toHaveCount(0);
      release();
      await expect(page.getByRole("heading", { name: "Sample warning B", level: 1 })).toBeVisible();
      await expect(page.getByRole("heading", { name: "Strong wind · Advisory", level: 2 })).toBeVisible();
      await expect(page.getByText("Affected area · 대구광역시 동구", { exact: true })).toBeVisible();
      await expect(page.getByText("Second notice")).toBeVisible();
      await expect(page.getByText("가상 특보 B")).toHaveCount(0);
      // One request for each scope the page passed through: the unit applies at once, the language when its words
      // have loaded. The answer for the scope in between is not the one shown.
      const requests = fixture.warningRequests.slice(before);
      expect(new Set(requests.map(({ language, query }) => language + query)).size).toBe(requests.length);
      expect(requests.length).toBeLessThanOrEqual(2);
      expect(requests.at(-1)!.language).toMatch(/^en/);
      expect(requests.every(({ query }) => query.includes("temperatureUnit=F"))).toBe(true);
    });

    test("a section selection follows its notice and never becomes one area", async ({ page }) => {
      const fixture = await regionalFixture(page);
      await page.goto("/warnings");
      await page.locator(".bulletin").filter({ hasText: "가상 특보 B" })
        .getByRole("button", { name: "강풍 · 주의보", exact: true }).click();
      await expect(page.getByRole("heading", { name: "가상 특보 B", level: 1 })).toBeVisible();
      await expect(page.getByText("대상 지역", { exact: false })).toHaveCount(0);
      fixture.reorderWarnings();
      await setPreferences(page, "en", "C");
      await expect(page.getByRole("heading", { name: "Sample warning B", level: 1 })).toBeVisible();
      await expect(page.getByText("Affected area", { exact: false })).toHaveCount(0);
      await expect(page.getByText("대구광역시 중구", { exact: true })).toBeVisible();
      await expect(page.getByText("대구광역시 동구", { exact: true })).toBeVisible();
    });

    for (const [change, edit, remaining] of [
      ["replaced by a newer bulletin", (row: { announcement: string }) => ({ ...row, announcement: "2026-09-23T15:00:00Z" }), 2],
      ["removed", () => null, 1],
      ["no longer naming the area", (row: { situationList: unknown }) => ({
        ...row,
        situationList: [{ ...(row.situationList as { info: unknown }[])[0], info: [{ location: "대구광역시 중구" }] }],
      }), 2],
    ] as const) {
      test(`a notice ${change} returns to the list and says so`, async ({ page }) => {
        const fixture = await regionalFixture(page);
        await page.goto("/warnings");
        await page.getByRole("button", { name: "대구광역시 동구", exact: true }).click();
        await expect(page.getByRole("heading", { name: "가상 특보 B", level: 1 })).toBeVisible();
        fixture.editWarning(edit as never);
        await page.getByRole("button", { name: "날씨 새로고침" }).click();
        // The list, never another bulletin's detail.
        await expect(page.getByRole("status").filter({ hasText: selectionLost })).toBeVisible();
        await expect(page.locator(".bulletin")).toHaveCount(remaining);
        await expect(page.getByRole("button", { name: "특보 목록" })).toHaveCount(0);
        await expect(page.getByRole("heading", { level: 1, name: /가상 특보/ })).toHaveCount(0);
        // The notice goes with the next choice, and Back says nothing.
        await page.getByRole("button", { name: "대구광역시 북구", exact: true }).click();
        await expect(page.getByRole("heading", { name: "가상 특보 A", level: 1 })).toBeVisible();
        await expect(page.getByText(selectionLost)).toHaveCount(0);
        await page.getByRole("button", { name: "특보 목록" }).click();
        await expect(page.locator(".bulletin")).toHaveCount(remaining);
        await expect(page.getByText(selectionLost)).toHaveCount(0);
      });
    }

    test("a notice without codes opens on tap and is not carried into another answer", async ({ page }) => {
      const fixture = await regionalFixture(page);
      await page.goto("/warnings");
      await page.getByRole("button", { name: "대구광역시 북구", exact: true }).click();
      await expect(page.getByRole("heading", { name: "가상 특보 A", level: 1 })).toBeVisible();
      await expect(page.getByText("대상 지역 · 대구광역시 북구", { exact: true })).toBeVisible();
      // The same answer again: still the tapped row.
      let answers = fixture.warningRequests.length;
      await page.getByRole("button", { name: "날씨 새로고침" }).click();
      await expect.poll(() => fixture.warningRequests.length).toBe(answers + 1);
      await expect(page.getByRole("heading", { name: "가상 특보 A", level: 1 })).toBeVisible();
      // A different answer holds a row with the same words in another place. It is not taken for the selection.
      fixture.reorderWarnings();
      answers = fixture.warningRequests.length;
      await page.getByRole("button", { name: "날씨 새로고침" }).click();
      await expect(page.getByRole("status").filter({ hasText: selectionLost })).toBeVisible();
      await expect(page.locator(".bulletin")).toHaveCount(2);
      await expect(page.getByRole("heading", { level: 1, name: /가상 특보/ })).toHaveCount(0);
    });

    test("a failed refresh does not leave the earlier detail on screen as current", async ({ page }) => {
      const fixture = await regionalFixture(page);
      await page.goto("/warnings");
      await page.getByRole("button", { name: "대구광역시 동구", exact: true }).click();
      await expect(page.getByRole("heading", { name: "가상 특보 B", level: 1 })).toBeVisible();
      fixture.failWarnings(true);
      await page.getByRole("button", { name: "날씨 새로고침" }).click();
      // The page's own error state, with a way back and a retry; the kept answer is not shown as fresh.
      await expect(page.getByRole("alert")).toBeVisible();
      await expect(page.getByRole("button", { name: "특보 목록" })).toBeVisible();
      await expect(page.getByText("가상 특보 B")).toHaveCount(0);
      await expect(page.getByText("두 번째 안내")).toHaveCount(0);
      fixture.failWarnings(false);
      await page.getByRole("button", { name: "다시 시도", exact: true }).click();
      await expect(page.getByRole("heading", { name: "가상 특보 B", level: 1 })).toBeVisible();
      await expect(page.getByText("대상 지역 · 대구광역시 동구", { exact: true })).toBeVisible();
      await expect(page.getByRole("alert")).toHaveCount(0);
      // Back from the error state closes the detail for good.
      fixture.failWarnings(true);
      await page.getByRole("button", { name: "날씨 새로고침" }).click();
      await expect(page.getByRole("alert")).toBeVisible();
      await page.getByRole("button", { name: "특보 목록" }).click();
      fixture.failWarnings(false);
      await page.getByRole("button", { name: "다시 시도", exact: true }).click();
      await expect(page.locator(".bulletin")).toHaveCount(2);
      await expect(page.getByRole("heading", { level: 1, name: /가상 특보/ })).toHaveCount(0);
      await expect(page.getByText(selectionLost)).toHaveCount(0);
    });

    test("a failed answer for a new language shows the error, then the notice in that language", async ({ page }) => {
      const fixture = await regionalFixture(page);
      await page.goto("/warnings");
      await page.getByRole("button", { name: "대구광역시 동구", exact: true }).click();
      await expect(page.getByRole("heading", { name: "가상 특보 B", level: 1 })).toBeVisible();
      fixture.failWarnings(true);
      await setPreferences(page, "en", "C");
      await expect(page.getByRole("alert")).toBeVisible();
      await expect(page.getByRole("button", { name: "Back to warnings" })).toBeVisible();
      await expect(page.getByText("가상 특보 B")).toHaveCount(0);
      await expect(page.getByText("두 번째 안내")).toHaveCount(0);
      await expect(page.getByRole("status").filter({ hasText: /not found/ })).toHaveCount(0);
      fixture.failWarnings(false);
      await page.getByRole("button", { name: "Retry", exact: true }).click();
      await expect(page.getByRole("heading", { name: "Sample warning B", level: 1 })).toBeVisible();
      await expect(page.getByText("Affected area · 대구광역시 동구", { exact: true })).toBeVisible();
    });

    test("Back before a late answer keeps the detail closed", async ({ page }) => {
      const fixture = await regionalFixture(page);
      await page.goto("/warnings");
      await page.getByRole("button", { name: "대구광역시 동구", exact: true }).click();
      await expect(page.getByRole("heading", { name: "가상 특보 B", level: 1 })).toBeVisible();
      const release = fixture.holdWarnings();
      await setPreferences(page, "en", "C");
      await page.getByRole("button", { name: "Back to warnings" }).click();
      release();
      await expect(page.locator(".bulletin")).toHaveCount(2);
      await expect(page.getByRole("heading", { name: "Sample warning B", level: 2 })).toBeVisible();
      await expect(page.getByRole("heading", { level: 1, name: /warning B/ })).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Back to warnings" })).toHaveCount(0);
      await expect(page.getByRole("status").filter({ hasText: /not found/ })).toHaveCount(0);
    });
  });
}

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
