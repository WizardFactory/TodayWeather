import { test, expect } from "./fixtures";
import type { Page } from "@playwright/test";
import weather from "../src/demo/weather.json" with { type: "json" };
import de from "../src/i18n/de";
import es from "../src/i18n/es";
import fr from "../src/i18n/fr";
import pt from "../src/i18n/pt";

// Browser language and the language setting (seven UI languages).
const API = "https://todayweather.wizardfactory.net";

test.describe("browser language", () => {
  test.use({ locale: "ja-JP" });
  test("a Japanese browser gets the Japanese UI and localized city names", async ({
    page,
  }) => {
    await page.goto("/weather/seoul/hourly");
    await expect(page.locator(".temperature")).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("lang", "ja");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(/ソウル/);
    await expect(
      page.getByRole("button", { name: "時間別", exact: true }),
    ).toBeVisible();
  });
});

test.describe("regional variant", () => {
  test.use({ locale: "pt-BR" });
  test("pt-BR selects Portuguese", async ({ page }) => {
    await page.goto("/settings");
    await expect(page.locator("html")).toHaveAttribute("lang", "pt");
    await expect(
      page.getByRole("heading", { name: "Configurações", level: 1 }),
    ).toBeVisible();
  });
});

test.describe("unsupported browser language", () => {
  test.use({ locale: "zh-CN" });
  test("falls back to English", async ({ page }) => {
    await page.goto("/settings");
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(
      page.getByRole("heading", { name: "Settings", level: 1 }),
    ).toBeVisible();
  });
});

test("the language setting switches, persists and is sent to the API", async ({
  page,
}) => {
  await page.addInitScript(() =>
    Object.defineProperty(navigator, "languages", { get: () => ["ko-KR"] }),
  );
  const languages: string[] = [];
  page.on("request", (r) => {
    if (r.url().startsWith(API + "/weather/"))
      languages.push(r.headers()["accept-language"] ?? "");
  });
  await page.goto("/weather/seoul/hourly");
  await expect(page.locator(".temperature")).toBeVisible();
  expect(languages.at(-1)).toBe("ko-KR");
  await page.goto("/settings");
  await page
    .getByRole("combobox", { name: "언어", exact: true })
    .selectOption("en");
  await expect(
    page.getByRole("heading", { name: "Settings", level: 1 }),
  ).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Settings", level: 1 }),
  ).toBeVisible();
  await page.goto("/weather/seoul/hourly");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/Seoul/);
  await expect.poll(() => languages.at(-1)).toBe("en-KR");
});

test("search matches localized, Korean and id city names", async ({ page }) => {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem("seeded")) {
      localStorage.setItem(
        "tw.web.v1.preferences",
        JSON.stringify({
          version: 1,
          places: [],
          selectedId: null,
          settings: {
            units: {
              temperatureUnit: "C",
              windSpeedUnit: "m/s",
              pressureUnit: "hPa",
              distanceUnit: "km",
              precipitationUnit: "mm",
              airUnit: "airkorea",
            },
            theme: "light",
            startup: "hourly",
            refreshMinutes: 30,
            language: "es",
          },
        }),
      );
      sessionStorage.setItem("seeded", "1");
    }
  });
  for (const term of ["Seúl", "서울", "seoul"]) {
    await page.goto("/locations");
    await page.locator(".search-field input").fill(term);
    await page.locator(".search-field input").press("Enter");
    await expect(page).toHaveURL(/\/weather\/seoul\//);
  }
});

test.describe("offline in another language", () => {
  test.use({ locale: "en-US" });
  test("the cached shell starts in English", async ({ page, context }) => {
    await page.goto("/weather/seoul/hourly");
    await expect(page.locator(".temperature")).toBeVisible();
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    await context.setOffline(true);
    await page.goto("/settings");
    await expect(
      page.getByRole("heading", { name: "Settings", level: 1 }),
    ).toBeVisible();
    await context.setOffline(false);
  });
});

for (const [locale, messages] of [["de-DE", de], ["fr-FR", fr], ["es-ES", es], ["pt-BR", pt]] as const)
  test.describe(`${locale} on a 320 px phone`, () => {
    test.use({ locale, viewport: { width: 320, height: 694 }, hasTouch: true });
    test("long translations fit", async ({ page }) => {
      await expect(async () => {
        await page.goto("/weather/seoul/hourly");
        await expect(page.locator(".temperature")).toBeVisible();
      }).toPass();
      await expect(page.locator("html")).toHaveAttribute(
        "lang",
        locale.slice(0, 2),
      );
      const head = page.locator(".weather-page-head");
      const names = ["weather.refresh", "weather.share", "link.addFavorite"] as const;
      const tops: number[] = [];
      for (const key of names) {
        const action = head.getByRole("button", { name: messages[key], exact: true });
        await expect(action).toBeVisible();
        const box = (await action.boundingBox())!;
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(320);
        expect(box.width).toBeGreaterThanOrEqual(44);
        expect(box.height).toBeGreaterThanOrEqual(44);
        tops.push(box.y);
      }
      expect(new Set(tops).size).toBe(1);
      for (const path of [
        "/weather/seoul/hourly",
        "/nation/air",
        "/settings",
        "/locations",
      ]) {
        await page.goto(path);
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth),
          path,
        ).toBeLessThanOrEqual(320);
        // Every tab stays on screen (tabs wrap instead of scrolling away).
        const rights = await page
          .locator(".view-tabs button")
          .evaluateAll((els) =>
            els.map((e) => e.getBoundingClientRect().right),
          );
        expect(Math.max(0, ...rights), path).toBeLessThanOrEqual(320);
      }
    });
  });

for (const scenario of [
  {
    locale: "de-DE",
    country: "DE",
    city: "Berlin",
    coords: "52.52,13.405",
    place: "p_52.520_13.405",
    zone: "Europe/Berlin",
    textSize: "Textgröße",
    suffix: "Uhr",
  },
  {
    locale: "pt-BR",
    country: "BR",
    city: "São Paulo",
    coords: "-23.55,-46.633",
    place: "p_-23.550_-46.633",
    zone: "America/Sao_Paulo",
    textSize: "Tamanho do texto",
    suffix: "h",
  },
]) {
  test.describe(scenario.locale, () => {
    test.use({ locale: scenario.locale });

    test("localized hourly labels fit at normal and large text sizes", async ({
      page,
    }) => {
      const row = { ...weather.thisTime[1], date: "20260415" };
      await page.route(
        API + "/weather/v000903/coord/" + scenario.coords + "*",
        (route) =>
          route.fulfill({
            json: {
              ...weather,
              name: scenario.city,
              country: scenario.country,
              address: "",
              units: {
                ...weather.units,
                airUnit: new URL(route.request().url()).searchParams.get(
                  "airUnit",
                ),
              },
              timezone: { timezoneId: scenario.zone },
              thisTime: [row, row],
              hourly: [10, 11, 12, 13, 14].map((time) => ({ ...row, time })),
            },
          }),
      );
      const chart = page.locator(".hourly-chart");
      const labels = chart.locator(".chart-hour");
      const hours = [10, 11, 12, 13, 14];
      const fontAtNormal = new Map<number, number>();
      for (const scale of [1, 1.3]) {
        await page.goto("/settings");
        await page
          .getByRole("combobox", { name: scenario.textSize })
          .selectOption(String(scale));
        await page.goto(`/weather/${scenario.place}/hourly`);
        await expect(labels).toHaveText(
          hours.map((hour) => `${hour}${scenario.suffix}`),
        );
        await page.evaluate(() => document.fonts.ready);
        for (const width of [1280, 390, 320]) {
          await page.setViewportSize({ width, height: 844 });
          const result = await labels.evaluateAll((elements) => {
            const bounds = elements.map((element) => {
              const range = document.createRange();
              range.selectNodeContents(element);
              return range.getBoundingClientRect();
            });
            return {
              gap: Math.min(
                ...bounds
                  .slice(1)
                  .map((next, index) => next.left - bounds[index].right),
              ),
              font: parseFloat(getComputedStyle(elements[0]).fontSize),
            };
          });
          expect
            .soft(result.gap, `${width}px at ${scale}×`)
            .toBeGreaterThanOrEqual(0);
          if (scale === 1) fontAtNormal.set(width, result.font);
          else
            expect(result.font).toBeCloseTo(
              fontAtNormal.get(width)! * scale,
              1,
            );
        }
      }

      const readout = page.locator(
        '[data-weather-section="hourly"] .cursor-readout',
      );
      await chart.focus();
      await chart.press("End");
      await expect(chart).toBeFocused();
      await expect(chart).toHaveAttribute("data-cursor", "4");
      await expect(readout).toContainText("14:00");
      await expect
        .poll(() =>
          labels.last().evaluate((label) => {
            const scroller = label.closest(".hourly-chart")!;
            const labelRight = label.getBoundingClientRect().right;
            return (
              labelRight -
              scroller.getBoundingClientRect().left -
              scroller.clientWidth
            );
          }),
        )
        .toBeLessThanOrEqual(0.5);
      await chart.press("ArrowLeft");
      await expect(readout).toContainText("13:00");
      await labels.first().click();
      await expect(readout).toContainText("10:00");
    });
  });
}

test.describe("secondary browser languages", () => {
  test.use({ locale: "de-DE" });
  test("an en-US fallback language does not make the user American (independent verification HIGH-1)", async ({
    page,
  }) => {
    await page.addInitScript(() =>
      Object.defineProperty(navigator, "languages", {
        get: () => ["de", "en-US", "en"],
      }),
    );
    await page.goto("/settings");
    await expect(page.locator("html")).toHaveAttribute("lang", "de");
    // No German country: the international standard (m/s, °C).
    await expect(
      page.getByRole("combobox", { name: "Windgeschwindigkeit" }),
    ).toHaveValue("m/s");
    await expect(
      page.getByRole("combobox", { name: "Temperatur" }),
    ).toHaveValue("C");
  });
});

test("switching language offline keeps the stored weather (independent verification LOW-1)", async ({
  page,
  context,
}) => {
  await page.goto("/weather/seoul/hourly");
  await expect(page.locator(".temperature")).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          new Promise<number>((resolve) => {
            const open = indexedDB.open("tw.web.v1.snapshots", 1);
            open.onsuccess = () => {
              const r = open.result
                .transaction("weather")
                .objectStore("weather")
                .count();
              r.onsuccess = () => resolve(r.result);
            };
          }),
      ),
    )
    .toBeGreaterThan(0);
  // English is precached by the service worker before going offline.
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await page.unroute("https://todayweather.wizardfactory.net/**");
  await context.setOffline(true);
  await page.goto("/settings");
  await page
    .getByRole("combobox", { name: "언어", exact: true })
    .selectOption("en");
  await expect(
    page.getByRole("heading", { name: "Settings", level: 1 }),
  ).toBeVisible();
  await page.goto("/weather/seoul/hourly");
  await expect(page.locator(".temperature")).toBeVisible();
  await context.setOffline(false);
});

test.describe("language choices while a language loads (PR #2616 review)", () => {
  // Routes must see the chunk requests, not the service worker cache.
  test.use({ serviceWorkers: "block" });
  const delayed = (page: Page, name: string, ms: number) =>
    page.route(new RegExp(`/assets/${name}-[\\w-]+\\.js$`), async (r) => {
      await new Promise((resolve) => setTimeout(resolve, ms));
      await r.continue();
    });
  const select = (page: Page) =>
    page.locator("select", { has: page.locator('option[value="ja"]') });

  test("returning to the current language cancels the pending load", async ({
    page,
  }) => {
    await delayed(page, "en", 1500);
    await page.goto("/settings");
    await expect(
      page.getByRole("heading", { name: "설정", level: 1 }),
    ).toBeVisible();
    await select(page).selectOption("en");
    await select(page).selectOption("ko");
    await page.waitForTimeout(2500);
    await expect(
      page.getByRole("heading", { name: "설정", level: 1 }),
    ).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("lang", "ko");
    await expect(select(page)).toHaveValue("ko");
  });

  test("an earlier choice that finishes later does not win", async ({
    page,
  }) => {
    await delayed(page, "de", 1500);
    await page.goto("/settings");
    await expect(
      page.getByRole("heading", { name: "설정", level: 1 }),
    ).toBeVisible();
    await select(page).selectOption("de");
    await select(page).selectOption("ja");
    await expect(
      page.getByRole("heading", { name: "設定", level: 1 }),
    ).toBeVisible();
    await page.waitForTimeout(2500);
    await expect(
      page.getByRole("heading", { name: "設定", level: 1 }),
    ).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("lang", "ja");
  });
});

test.describe("device formats with another UI language (#2613)", () => {
  test.use({ locale: "en-US" });
  test("an en-US device keeps US dates and the 12-hour clock in French", async ({
    page,
  }) => {
    await page.goto("/settings");
    await page
      .getByRole("combobox", { name: "Language", exact: true })
      .selectOption("fr");
    await expect(
      page.getByRole("heading", { name: "Réglages", level: 1 }),
    ).toBeVisible();
    await page.goto("/weather/seoul/hourly");
    await expect(page.locator(".temperature")).toBeVisible();
    // French words, US conventions: "12:00 PM", not "12:00".
    await expect(
      page.locator('[data-weather-section="hourly"] .cursor-readout'),
    ).toHaveText(/\d{1,2}:\d{2}\s?[AP]M/);
    // The chart columns keep the native app's compact hour labels ("21h").
    const labels = await page
      .locator(".hourly-columns .chart-hour")
      .allTextContents();
    expect(labels.every((l) => /^\d{1,2}h$/.test(l))).toBe(true);
  });
});
