import { expect, test } from "./fixtures";
import {
  atKoreanMidnight,
  preferences,
  regionalFixture,
} from "./regional-fixture";

for (const standalone of [false, true]) {
  test(
    standalone ? "standalone PWA regional journey" : "desktop regional journey",
    async ({ page }, testInfo) => {
      await regionalFixture(page);
      await page.setViewportSize(
        standalone ? { width: 390, height: 844 } : { width: 1440, height: 990 },
      );
      if (standalone) {
        await page.addInitScript(() =>
          Object.defineProperty(navigator, "standalone", { value: true }),
        );
      }
      await page.clock.setFixedTime(atKoreanMidnight);
      await page.goto("/");
      await page
        .getByRole("button", { name: "서울", exact: true })
        .first()
        .click();
      const before = await preferences(page);
      await page.goto("/nation/weather");
      await page.getByRole("button", { name: "내일", exact: true }).click();
      await page.screenshot({
        path: testInfo.outputPath("nation-weather.png"),
      });
      await page
        .locator(".region-list")
        .getByRole("button", { name: "대구 상세 보기" })
        .click();
      await expect(
        page.locator(".hourly-columns [aria-current=date]"),
      ).toBeInViewport();
      await page.screenshot({
        path: testInfo.outputPath("forecast-preview.png"),
        fullPage: true,
      });
      await page.goBack();

      await page.goto("/nation/air");
      await page
        .locator(".region-list")
        .getByRole("button", { name: "충남 상세 보기" })
        .click();
      await expect(page.getByRole("heading", { name: "홍성" })).toBeVisible();
      const pm25 = page.getByRole("radio", { name: /초미세먼지/, checked: true });
      await expect(pm25).toContainText("—");
      await expect(pm25).not.toContainText("좋음");
      await expect(page.locator(".air-detail-main")).not.toContainText("초미세먼지 관측 안내 예시");
      await page.screenshot({
        path: testInfo.outputPath("regional-air-unavailable.png"),
      });
      await page.getByRole("radio", { name: /^미세먼지/ }).click();
      await expect(page.getByRole("radio", { name: /^미세먼지/, checked: true })).toContainText("47");
      expect(await preferences(page)).toEqual(before);
      await page.screenshot({
        path: testInfo.outputPath("regional-air-preview.png"),
      });
      await page
        .getByRole("button", { name: "즐겨찾기 추가", exact: true })
        .click();
      await expect(page).toHaveURL(/\/air\/s_[a-z2-7]+\?pollutant=pm10/);

      await page.goto("/warnings");
      await page
        .getByRole("button", { name: "대구광역시 동구", exact: true })
        .click();
      await expect(
        page.getByRole("heading", { name: "가상 특보 B" }),
      ).toBeVisible();
      await expect(page.getByText("현재 발효 여부 미확인")).toBeVisible();
      await page.screenshot({
        path: testInfo.outputPath("warning-detail.png"),
      });
    },
  );
}
