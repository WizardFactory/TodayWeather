import { expect, test } from "./fixtures";

for (const locale of ["ko", "en", "ja", "de", "es", "fr", "pt"]) {
  test.describe(locale, () => {
    test.use({ locale });

    test("CP-4 CP-6 Settings and Help link to the language's policy on an ad-free build", async ({ page }) => {
      const path = locale === "ko" ? "privacy.html" : locale === "ja" ? "privacy.ja.html" : "privacy.en.html";
      for (const view of ["/settings", "/help"]) {
        await page.goto(view);
        await expect(page.locator(`a[href="https://todayweather.ai/mobile/${path}#webapp"]`)).toBeVisible();
        await expect(page.locator('a[href*="adssettings.google.com"]')).toBeVisible();
        await expect(page.locator('script[src*="googlesyndication.com"], .ad-slot')).toHaveCount(0);
      }
      await page.goto("/settings");
      await expect(page.locator('[data-ad-privacy-choices]')).toHaveCount(0);
    });
  });
}
