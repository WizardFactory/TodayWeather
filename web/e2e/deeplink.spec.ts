import { test, expect } from "./fixtures";

const IPHONE_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";

test.describe("shared location", () => {
  test.use({ viewport: { width: 390, height: 844 }, userAgent: IPHONE_UA });

  test("previews coordinates, dismisses the app action, and saves explicitly", async ({
    page,
  }, info) => {
    await page.goto(
      "/loc?lat=0&lon=0&name=%EC%A0%81%EB%8F%84&view=daily&from=link",
    );
    await expect(page.getByRole("heading", { name: "적도" })).toBeVisible();
    await expect(
      page.getByRole("button", { name: "일별", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    const save = page.getByRole("button", { name: "즐겨찾기 추가" });
    await expect(save).toBeVisible();
    const places = () =>
      page.evaluate(
        () =>
          JSON.parse(localStorage.getItem("tw.web.v1.preferences") ?? "{}")
            .places ?? [],
      );
    expect(await places()).toEqual([]);
    await expect(
      page.getByRole("link", { name: "앱에서 보기" }),
    ).toHaveAttribute(
      "href",
      "https://link.todayweather.ai/loc?lat=0&lon=0&name=%EC%A0%81%EB%8F%84&view=daily&fallback=store",
    );
    await expect(page.locator(".app-qr-card")).toHaveCount(0);
    await page.locator(".topbar").scrollIntoViewIfNeeded();
    await info.attach("coordinate-preview", {
      body: await page.screenshot(),
      contentType: "image/png",
    });
    await page
      .locator(".link-arrival")
      .getByRole("button", { name: "닫기" })
      .click();
    await page.reload();
    await expect(page.locator(".link-arrival")).toHaveCount(0);
    await expect(save).toBeVisible();
    expect(await places()).toEqual([]);
    await save.click();
    // The saved preview opens at its coordinate-free address (#3277 AD-3); its key is not in the address bar's
    // coordinates, and the place keeps its p_… ID in the preferences.
    await expect(page).toHaveURL(/\/weather\/s_[a-z0-9]{8,}\/daily\?from=link$/);
    const segment = new URL(page.url()).pathname.split("/")[2];
    // The address names a saved place, so the screen shows it and the app link is its link (AD-7).
    await expect(
      page.locator('meta[name="apple-itunes-app"]'),
    ).toHaveAttribute(
      "content",
      "app-id=1041700694, app-argument=https://link.todayweather.ai/loc?lat=0&lon=0&name=%EC%A0%81%EB%8F%84&view=daily",
    );
    await expect.poll(places).toMatchObject([{ id: "p_0_0", lat: 0, lon: 0 }]);
    await page.reload();
    await expect(page.getByRole("heading", { name: "적도" })).toBeVisible();
    await page.goto("/loc?lat=0.005&lon=0.005&view=air&from=link");
    await expect(page).toHaveURL(new RegExp(`/air/${segment}\\?from=link$`));
    await expect(save).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "적도" })).toBeVisible();
  });

  // CODEX-3155-1: a coordinate id that is not saved still shows its forecast, and its app link keeps place and view.
  test("an unsaved coordinate route keeps its place in the app link", async ({
    page,
  }) => {
    await page.goto("/weather/p_0_0/daily");
    await expect(
      page.getByRole("button", { name: "일별", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(
      page.getByRole("link", { name: "앱에서 보기" }),
    ).toHaveAttribute(
      "href",
      "https://link.todayweather.ai/loc?lat=0&lon=0&view=daily&fallback=store",
    );
    await expect(
      page.locator('meta[name="apple-itunes-app"]'),
    ).toHaveAttribute(
      "content",
      "app-id=1041700694, app-argument=https://link.todayweather.ai/loc?lat=0&lon=0&view=daily",
    );
  });

  // CODEX-3155-3: a link arrival without router state (a new tab) shows no place, and its app link opens the app only.
  test("a link arrival that shows no place does not link to one", async ({
    page,
  }) => {
    await page.goto("/weather/p_0_0/daily?from=link");
    await expect(
      page.getByText("공유한 지역을 찾을 수 없습니다"),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "앱에서 보기" }),
    ).toHaveAttribute(
      "href",
      "https://link.todayweather.ai/open?fallback=store",
    );
  });

  test("invalid coordinates offer a recoverable route", async ({ page }) => {
    await page.goto("/loc/?lat=91&lon=0");
    await expect(
      page.getByText("공유된 위치를 확인할 수 없습니다."),
    ).toBeVisible();
    await expect(
      page.locator("main").getByRole("link", { name: "관심지역 관리로 이동" }),
    ).toHaveAttribute("href", "/locations");
  });

  test("resolves edge catalog arrivals independently of favorite IDs", async ({
    page,
  }) => {
    await page.addInitScript(() => {
      if (localStorage.getItem("tw.web.v1.preferences")) return;
      localStorage.setItem(
        "tw.web.v1.preferences",
        JSON.stringify({
          version: 1,
          places: [{ id: "future-city", name: "Imported", lat: 0, lon: 0 }],
        }),
      );
    });
    await page.goto("/weather/future-city/hourly?from=link");
    await expect(
      page.locator("main").getByRole("link", { name: "관심지역 관리로 이동" }),
    ).toBeVisible();
    await expect(page.getByRole("heading", { name: "Imported" })).toHaveCount(
      0,
    );
    await page.goto("/loc?lat=0.01&lon=0.01&from=link");
    // #3277: a stored ID is a catalog ID at its point or the place's own coordinate ID, so "future-city" is kept as
    // p_0_0 and the landing uses its coordinate-free address.
    await expect(page).toHaveURL(/\/weather\/s_[a-z2-7]{13}\/hourly\?from=link$/);
    await expect(page.getByRole("heading", { name: "Imported" })).toBeVisible();
  });

  test("catalog alias preserves air pollutant selection when sharing", async ({
    page,
    context,
  }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "share", { value: undefined });
    });
    await page.goto("/place/seoul?view=air&pollutant=pm25");
    await expect(page).toHaveURL(/\/air\/seoul\?pollutant=pm25$/);
    await expect(page.getByRole("radio", { checked: true })).toContainText(
      "초미세먼지",
    );
    await page
      .getByRole("radio", { name: /미세먼지/ })
      .filter({ hasText: /^미세먼지/ })
      .click();
    await page.getByRole("button", { name: "지역 공유" }).click();
    await expect
      .poll(() => page.evaluate(() => navigator.clipboard.readText()))
      .toBe("https://link.todayweather.ai/air/seoul?pollutant=pm10");
  });

  test("mobile Android uses intent URI preserving the current place and Play Store fallback", async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      userAgent:
        "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/130.0.0.0 Mobile Safari/537.36",
    });
    const page = await context.newPage();
    await page.goto("/weather/seoul/daily");
    await expect(
      page.getByRole("link", { name: "앱에서 보기" }),
    ).toHaveAttribute(
      "href",
      "intent://link.todayweather.ai/place/seoul?view=daily#Intent;scheme=todayweather;package=net.wizardfactory.todayweather;S.browser_fallback_url=https%3A%2F%2Fplay.google.com%2Fstore%2Fapps%2Fdetails%3Fid%3Dnet.wizardfactory.todayweather%26referrer%3Dutm_source%253Dapp.todayweather.ai%2526utm_medium%253Dweb%2526utm_campaign%253Dwebapp;end",
    );
    await expect(
      page.locator('meta[name="apple-itunes-app"]'),
    ).toHaveAttribute(
      "content",
      "app-id=1041700694, app-argument=https://link.todayweather.ai/place/seoul?view=daily",
    );
    await context.close();
  });
});

test.describe("desktop QR and default link preview metadata", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("shows fixed QR card on desktop, hides mobile banner, and exposes OG tags", async ({
    page,
  }) => {
    await page.goto("/weather/seoul/hourly");
    await expect(page.locator(".link-arrival")).toHaveCount(0);
    const qrCard = page.locator(".app-qr-card");
    await expect(qrCard).toBeVisible();
    await expect(
      qrCard.getByRole("img", {
        name: "오늘날씨 모바일 앱 열기 및 스토어 이동 QR 코드",
      }),
    ).toBeVisible();
    // The preview is the landing page's: its words and its 1200 × 630 share image (web/test/link-preview.test.ts).
    await expect(page.locator('meta[property="og:image"]')).toHaveAttribute(
      "content",
      "https://app.todayweather.ai/icons/share-ko-d785e0ab.png",
    );
    await expect(page.locator('meta[property="og:title"]')).toHaveAttribute(
      "content",
      "오늘날씨 · 어제와 비교하는 날씨",
    );
    await expect(page.locator('meta[name="twitter:card"]')).toHaveAttribute(
      "content",
      "summary_large_image",
    );
    // The host serves the share image and the store app icon as images.
    for (const path of [
      "/icons/share-ko-d785e0ab.png",
      "/icons/favicon.png",
      "/icons/apple-touch-icon.png",
      "/icons/icon-maskable-512.png",
    ]) {
      const response = await page.request.get(path);
      expect(response.status(), path).toBe(200);
      expect(response.headers()["content-type"], path).toBe("image/png");
    }
    await expect(page.locator('link[rel="icon"]')).toHaveAttribute(
      "href",
      "/icons/favicon.png",
    );
    // A static og:url would canonicalize every shared place to the home page.
    await expect(page.locator('meta[property="og:url"]')).toHaveCount(0);
  });

  test("a narrow desktop window shows neither the app bar nor the QR card", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/weather/seoul/daily");
    await expect(page.getByRole("heading", { name: "서울" })).toBeVisible();
    await expect(page.locator(".link-arrival")).toHaveCount(0);
    await expect(page.locator(".app-qr-card")).toHaveCount(0);
  });

  test("the installed PWA does not show the app bar", async ({ browser }) => {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      userAgent: IPHONE_UA,
    });
    await context.addInitScript(() => {
      Object.defineProperty(navigator, "standalone", { value: true });
    });
    const page = await context.newPage();
    await page.goto("/weather/seoul/daily");
    await expect(page.getByRole("heading", { name: "서울" })).toBeVisible();
    await expect(page.locator(".link-arrival")).toHaveCount(0);
    await context.close();
  });
});
