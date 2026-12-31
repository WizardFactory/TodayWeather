import { test, expect, legacyApiPath } from "./fixtures";
import kma from "../../docs/rewrite/examples/client-kma-response.json" with { type: "json" };

const api = "https://todayweather.wizardfactory.net/weather/**";
const heroSelector = '[data-weather-section="hero"]';
const date = "2026-09-23";
const time = new Date(date + "T14:59:30Z");
const validFrom = time.getTime() / 1000;
const interval = { validFrom, expiresAt: validFrom + 60 };
const air = "초미세먼지 나쁨, " + "야외 활동을 줄이고 대기질 예보를 확인하세요. ".repeat(12).trimEnd();
const warning = "서울 강풍주의보";
const comparison = "어제보다 -2℃, <흐림>";
const range = "최고 26℃, 최저 18℃";
const ranked = {
  summary1st: air,
  summary1stMeta: { ...interval, kind: "air", id: "air" },
  summary2nd: warning,
  summary2ndMeta: { ...interval, kind: "warning", id: "warning" },
};

for (const width of [390, 1280]) {
  test(`undated rows wrap in order and link from either position at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 850 });
    await page.clock.install({ time });
    const rows = width === 390 ? ranked : {
      summary1st: ranked.summary2nd,
      summary1stMeta: ranked.summary2ndMeta,
      summary2nd: ranked.summary1st,
      summary2ndMeta: ranked.summary1stMeta,
    };
    await page.route(api, (route) => route.fulfill({ json: {
      ...kma.response, current: { ...kma.response.current, ...rows },
    } }));
    await page.goto(`/weather/seoul/${width === 390 ? "hourly" : "daily"}`);
    const hero = page.locator(heroSelector);
    const airLink = hero.getByRole("link", { name: air, exact: true });
    const warningLink = hero.getByRole("link", { name: warning, exact: true });
    await expect(airLink).toHaveAttribute("href", "/air/seoul");
    await expect(warningLink).toHaveAttribute("href", "/warnings");
    await expect(hero.getByRole("link")).toHaveText([rows.summary1st, rows.summary2nd]);
    expect(await airLink.evaluate((link) => link.getClientRects().length)).toBeGreaterThan(2);
    expect(await airLink.evaluate((link) => {
      const row = link.parentElement!;
      return row.scrollHeight === row.clientHeight && row.scrollWidth === row.clientWidth;
    })).toBe(true);
    const link = width === 390 ? airLink : warningLink;
    await link.focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(width === 390 ? /\/air\/seoul$/ : /\/warnings$/);
  });
}

test("near-start rows survive offline reload and expire at KST midnight on resume", async ({ page, context }) => {
  await page.clock.install({ time });
  const future = { validFrom: validFrom + 10, expiresAt: validFrom + 90 };
  const legacy = "이전 버전 오늘 요약";
  const providerAir = "관측값이 없는 제공사 대기질 요약";
  await page.route(api, (route) => route.fulfill({ json: {
    ...kma.response,
    airInfoList: [],
    current: {
      ...kma.response.current,
      summary: legacy,
      summaryForDate: date,
      summaryAir: providerAir,
      summary1st: comparison,
      summary1stMeta: { ...future, kind: "comparison", id: "comparison" },
      summary2nd: range,
      summary2ndMeta: { ...future, kind: "range", id: "range" },
    },
  } }));
  await page.goto("/weather/seoul/overview");
  const hero = page.locator(heroSelector);
  await expect(hero.getByText(legacy, { exact: true })).toBeVisible();
  await expect(hero).not.toContainText(providerAir);
  await expect(page.getByRole("note")).toContainText(providerAir);
  await page.clock.fastForward(10001);
  await expect(hero.locator(".hero-ranked-rows p")).toHaveText([comparison, range]);
  await expect(hero.getByRole("link")).toHaveCount(0);
  await expect(hero).not.toContainText(legacy);

  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await context.setOffline(true);
  await page.reload();
  await expect(hero.locator(".hero-ranked-rows p")).toHaveText([comparison, range]);
  await page.clock.setSystemTime(new Date(date + "T15:00:00Z"));
  await page.evaluate(() => window.dispatchEvent(new Event("pageshow")));
  await expect(hero.locator(".hero-ranked-rows")).toHaveCount(0);
  await expect(hero).not.toContainText(legacy);
  await expect(hero.locator(".hero-bottom")).toBeVisible();
  await expect(page.getByRole("note")).toContainText(providerAir);
});

test("a coordinate preview links back to air for the same coordinates", async ({ page }) => {
  await page.clock.install({ time });
  const lat = 37.512, lon = 127.05;
  await page.route(api, (route) => route.fulfill({ json: {
    ...kma.response, location: { lat, long: lon },
    current: { ...kma.response.current, ...ranked },
  } }));
  await page.goto(`/loc?lat=${lat}&lon=${lon}&from=link`);
  const link = page.locator(heroSelector).getByRole("link", { name: air, exact: true });
  const href = await link.getAttribute("href");
  const url = new URL(href!, page.url());
  expect(url.pathname).toBe("/loc");
  expect(url.searchParams.get("lat")).toBe(String(lat));
  expect(url.searchParams.get("lon")).toBe(String(lon));
  expect(url.searchParams.get("view")).toBe("air");
  expect(url.searchParams.get("from")).toBe("link");
});

test.describe("ranked weather context", () => {
  test.use({ serviceWorkers: "block" });

  test("hides ranked rows during a pending language change and after a unit switch", async ({ page }) => {
    await page.clock.install({ time });
    const english = "Autumn equinox, high 26℃";
    let releaseEnglish = () => {};
    const englishChunk = new Promise<void>((resolve) => { releaseEnglish = resolve; });
    await page.route(/\/assets\/en-[\w-]+\.js$/, async (route) => {
      await englishChunk;
      await route.continue();
    });
    const requestedUnits: string[] = [];
    await page.route(api, (route) => {
      const request = route.request();
      const en = /^en\b/.test(request.headers()["accept-language"] ?? "");
      requestedUnits.push(new URL(request.url()).searchParams.get("temperatureUnit")!);
      return route.fulfill({ json: {
        ...kma.response,
        current: {
          ...kma.response.current,
          ...ranked,
          ...(en ? { summary: english, summaryForDate: date } : {}),
        },
      } });
    });
    const setPreferences = (language: string, temperatureUnit: string) => page.evaluate(
      ([language, temperatureUnit]) => {
        const key = "tw.web.v1.preferences";
        const saved = JSON.parse(localStorage.getItem(key)!);
        saved.settings.language = language;
        saved.settings.units.temperatureUnit = temperatureUnit;
        saved.settings.userUnits = ["temperatureUnit"];
        localStorage.setItem(key, JSON.stringify(saved));
        window.dispatchEvent(new StorageEvent("storage", { key }));
      },
      [language, temperatureUnit],
    );

    await page.goto("/weather/seoul/hourly");
    const hero = page.locator(heroSelector);
    await expect(hero.getByRole("link", { name: air, exact: true })).toBeVisible();
    try {
      await setPreferences("en", "C");
      await expect(hero.getByRole("link")).toHaveCount(0);
      await expect(page.locator("html")).toHaveAttribute("lang", "ko");
      await expect(hero.locator(".temperature")).toBeVisible();
    } finally {
      releaseEnglish();
    }
    await expect(hero.getByText(english, { exact: true })).toBeVisible();
    await expect(hero.getByRole("link")).toHaveCount(0);
    await setPreferences("ko", "C");
    await expect(hero.getByRole("link", { name: air, exact: true })).toBeVisible();
    await setPreferences("ko", "F");
    await expect(hero.locator(".temperature")).toContainText("°F");
    await expect(hero.getByRole("link")).toHaveCount(0);
    expect(requestedUnits).toEqual(["C", "C", "C"]);
  });
});

for (const { areas, expected } of [
  { areas: ["경기도(광주, 하남)"], expected: null },
  { areas: ["광주광역시"], expected: "광주광역시" },
  { areas: ["광주시"], expected: null },
  { areas: ["광주시", "광주광역시"], expected: null },
  { areas: ["경기도(광주, 하남)", "광주광역시"], expected: null },
  { areas: ["광주광역시", "광주광역시 북구"], expected: null },
]) {
  test(`warning summary resolves only an unambiguous top-level area (${areas.join(" + ")})`, async ({ page }) => {
    await page.clock.setFixedTime(new Date("2026-09-23T14:59:00Z"));
    await page.route(api, (route) => route.fulfill({ json: {
      ...kma.response,
      name: "광주",
      address: "광주광역시 서구",
      location: { lat: 35.16, long: 126.852 },
      current: {
        ...kma.response.current,
        summary1st: "광주 강풍주의보",
        summary1stMeta: { kind: "warning", id: "warning", validFrom: validFrom - 30, expiresAt: validFrom + 30 },
      },
    } }));
    await page.route(legacyApiPath("/v000903/kma/special"), (route) => route.fulfill({ json:
      areas.map((location, index) => ({
        name: `특보 ${index + 1}`, announcement: "2026-09-23T13:00:00Z",
        bulletin: String(index + 1), comment: "가상 공지",
        situationList: [{ weatherStr: "강풍", levelStr: "주의보", info: [{ location }] }],
      })),
    }));
    await page.goto("/weather/gwangju/hourly");
    await page.getByRole("link", { name: "광주 강풍주의보" }).click();
    if (expected) {
      await expect(page.getByRole("button", { name: "특보 목록", exact: true })).toBeVisible();
      await expect(page.getByText(`대상 지역 · ${expected}`, { exact: true })).toBeVisible();
    } else {
      await expect(page.getByRole("button", { name: areas[0], exact: true })).toBeVisible();
      await expect(page.getByRole("button", { name: "특보 목록", exact: true })).toHaveCount(0);
    }
  });
}
