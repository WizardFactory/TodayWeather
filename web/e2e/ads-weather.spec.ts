/**
 * #3277 WA-4, fixture ads build, weather slot (spec "Verification"): EL-1, EL-4 to EL-9, RQ-1 to RQ-5, RQ-7 to RQ-11,
 * AD-13 with the stub running, LY-1 to LY-6. Runs in the ads project of playwright.config.ts (an artifact whose
 * release.json has "ads": true, served under the reduced header). Tests tagged @candidate also run against an ads
 * deployment candidate, whose units are not the fixture's.
 */
import type { Page } from "@playwright/test";
import { PLACES } from "@todayweather/core";
import { test, expect, type Stub } from "./ads-stub";
import fixture from "./ads-fixture.json" with { type: "json" };
import { addressKey } from "../src/address-key";
import kma from "../../docs/rewrite/examples/client-kma-response.json" with { type: "json" };

// Every case here can load the ad script. With a service worker in control, WebKit's routes do not see the page's
// requests (CI-3296-1), so the stub would be bypassed; these cases run with service workers blocked, so every ad
// request goes through the stub's routes in every engine.
test.use({ serviceWorkers: "block" });

const PREFS = "tw.web.v1.preferences";
const DISPLAY = "tw.web.v1.display";
const SALT = "tw.web.v1.address-salt";
const API = "https://todayweather.wizardfactory.net";
const seoul = PLACES.find((p) => p.id === "seoul")!;
const busan = PLACES.find((p) => p.id === "busan")!;
const home = { id: "p_37.5_127.1", name: "우리 동네", lat: 37.5, lon: 127.1, address: "", country: "KR" };

const slot = (page: Page) => page.locator('.ad-slot[data-ad-placement="weather"]');
const ins = (page: Page) => slot(page).locator("ins.adsbygoogle");
/** Seeds the preferences once (a later document keeps what the app stored). */
async function seed(page: Page, places: object[], selectedId: string | null = null) {
  await page.context().addInitScript(
    ([key, value]) => {
      if (localStorage.getItem(key) === null) localStorage.setItem(key, value);
    },
    [PREFS, JSON.stringify({ version: 1, places, selectedId })] as const,
  );
}
async function openWeather(page: Page, path = "/weather/seoul/hourly") {
  await page.goto(path);
  await expect(page.locator(".temperature")).toBeVisible();
}
/** Scrolls so the slot is in the middle of the visible area. */
const scrollToSlot = (page: Page) =>
  page.evaluate(() => document.querySelector(".ad-slot")!.scrollIntoView({ block: "center" }));
/** Waits for the one request of the visit and the fill. */
async function filled(page: Page, stub: Stub, pushes = 1) {
  await scrollToSlot(page);
  await expect.poll(() => stub.pushes().length).toBe(pushes);
  await expect(slot(page)).toHaveClass(/filled/);
}
/** Opens Settings, a page without a slot, from the menu and waits until it is shown (the route shell reported it). */
async function openSettings(page: Page) {
  await page.getByRole("link", { name: "설정" }).first().click();
  await expect(page.getByRole("heading", { name: "설정", level: 1 })).toBeVisible();
}
/** Nothing more happens for a while: no new request. */
const settle = (page: Page) => page.waitForTimeout(500);
const docId = (page: Page) => page.evaluate(() => (window as any).__docId as string);
/** The page's own layout boxes around the slot. */
const boxes = (page: Page) =>
  page.evaluate(() => {
    const rect = (selector: string) => {
      const r = document.querySelector(selector)!.getBoundingClientRect();
      return { top: r.top + scrollY, bottom: r.bottom + scrollY, left: r.left, width: r.width, height: r.height };
    };
    const style = getComputedStyle(document.querySelector(".ad-slot")!);
    const insStyle = getComputedStyle(document.querySelector(".ad-slot ins")!);
    return {
      air: rect(".air-summary"),
      slot: rect(".ad-slot"),
      metrics: rect(".metrics-grid"),
      margin: [style.marginTop, style.marginBottom],
      border: style.borderTopWidth + " " + style.borderBottomWidth,
      display: [style.display, insStyle.display],
      airMargin: parseFloat(getComputedStyle(document.querySelector(".air-summary")!).marginBottom),
    };
  });

test.describe("weather slot", () => {
  test.use({ viewport: { width: 1280, height: 400 } });

  test("EL-1 RQ-1 RQ-2 RQ-3 LY-3: one script after the content, one request within one viewport of lead, after the air summary @candidate", async ({
    page,
    stub,
  }) => {
    await openWeather(page);
    // EL-1: directly after the air summary panel, before the grid of detail tiles.
    await expect(slot(page)).toHaveCount(1);
    expect(
      await slot(page).evaluate((el) => [
        el.previousElementSibling?.classList.contains("air-summary"),
        el.nextElementSibling?.classList.contains("metrics-grid"),
      ]),
    ).toEqual([true, true]);
    // RQ-1: the script once, after the weather content rendered.
    await expect.poll(() => stub.loads().length).toBe(1);
    expect(stub.scriptRequests).toHaveLength(1);
    expect(stub.scriptRequests[0].url).toMatch(
      /^https:\/\/pagead2\.googlesyndication\.com\/pagead\/js\/adsbygoogle\.js\?client=ca-pub-\d{16}$/,
    );
    expect(stub.scriptRequests[0].address).toBe("/weather/seoul/hourly");
    // RQ-2: the slot is more than one viewport height below the visible area: no request yet.
    const { top, height } = await page.evaluate(() => ({
      top: document.querySelector(".ad-slot")!.getBoundingClientRect().top,
      height: innerHeight,
    }));
    expect(top).toBeGreaterThan(2 * height);
    await settle(page);
    expect(stub.pushes()).toEqual([]);
    // RQ-3: within one viewport height below the visible area, not yet visible: one request.
    await page.evaluate(() => {
      const r = document.querySelector(".ad-slot")!.getBoundingClientRect();
      scrollBy(0, r.top - 1.5 * innerHeight);
    });
    await expect.poll(() => stub.pushes().length).toBe(1);
    expect(
      await page.evaluate(() => document.querySelector(".ad-slot")!.getBoundingClientRect().top > innerHeight),
    ).toBe(true);
    const [push] = stub.pushes();
    expect(push.address).toBe("/weather/seoul/hourly");
    expect(push.ins).toMatchObject({ client: expect.stringMatching(/^ca-pub-\d{16}$/), format: "fluid" });
    expect(push.ins!.slot).toMatch(/^\d+$/);
    // LY-3: filled, with the accessible name in the UI language and no label of its own.
    await scrollToSlot(page);
    await expect(slot(page)).toHaveClass(/filled/);
    await expect(page.getByRole("region", { name: "광고" })).toBeVisible();
    expect(await slot(page).evaluate((el) => el.textContent)).toBe("Sample ad");
    await settle(page);
    expect(stub.pushes()).toHaveLength(1);
    expect(stub.scriptRequests).toHaveLength(1);
  });

  test("RQ-6 RQ-3: the slot uses the unit of the theme at creation, the fixture's light unit", async ({ page, stub }) => {
    await openWeather(page);
    await filled(page, stub);
    expect(stub.pushes()[0].ins).toEqual({
      client: fixture.client,
      slot: fixture.units.weather.light.slot,
      layoutKey: fixture.units.weather.light.layoutKey,
      format: "fluid",
    });
  });

  test("RQ-4: timer, refetch, focus, visibility, theme, language, text size, resize, menu, view switch and scrolling make no new request", async ({
    page,
    stub,
  }) => {
    await page.clock.install();
    await seed(page, [seoul], "seoul");
    const weatherCalls: string[] = [];
    page.on("request", (r) => {
      if (r.url().startsWith(API + "/weather/")) weatherCalls.push(r.url());
    });
    await openWeather(page);
    await filled(page, stub);
    await ins(page).evaluate((el) => el.setAttribute("data-test-mark", "first"));
    const before = weatherCalls.length;
    // Timer: the refresh interval (30 minutes by default).
    await page.clock.fastForward("31:00");
    await expect.poll(() => weatherCalls.length).toBeGreaterThan(before);
    // Refetch, focus and visibility.
    await page.getByRole("button", { name: "날씨 새로고침" }).click();
    await page.evaluate(() => {
      dispatchEvent(new Event("focus"));
      document.dispatchEvent(new Event("visibilitychange"));
    });
    // Theme from the system, then text size and language as another tab stores them.
    await page.emulateMedia({ colorScheme: "dark" });
    await page.evaluate(
      ([display, prefs]) => {
        localStorage.setItem(display, JSON.stringify({ version: 1, appearance: "dark", heroStyle: "plain", textScale: 1.3, motion: false }));
        dispatchEvent(new StorageEvent("storage", { key: display }));
        const stored = JSON.parse(localStorage.getItem(prefs)!);
        stored.settings = { ...stored.settings, language: "en" };
        localStorage.setItem(prefs, JSON.stringify(stored));
        dispatchEvent(new StorageEvent("storage", { key: prefs }));
      },
      [DISPLAY, PREFS],
    );
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page.getByRole("region", { name: "Advertisement" })).toBeAttached();
    // Resize and rotation, the menu, the view tabs with Back and Forward, scrolling out and back.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("button", { name: "Open menu" }).click();
    await page.getByRole("button", { name: "Close menu" }).first().click();
    await page.setViewportSize({ width: 844, height: 390 });
    await page.setViewportSize({ width: 1280, height: 400 });
    await page.getByRole("button", { name: "Daily", exact: true }).click();
    await expect(page).toHaveURL(/\/weather\/seoul\/daily$/);
    await page.getByRole("button", { name: "Overview", exact: true }).click();
    await page.goBack();
    await page.goBack();
    await page.goForward();
    await page.evaluate(() => scrollTo(0, 0));
    await scrollToSlot(page);
    await settle(page);
    expect(stub.pushes()).toHaveLength(1);
    expect(stub.scriptRequests).toHaveLength(1);
    // The same element with its ad, created once.
    await expect(ins(page)).toHaveAttribute("data-test-mark", "first");
    await expect(slot(page)).toHaveClass(/filled/);
  });

  test("RQ-5: Back and Forward among the views keep the visit; another place or page starts one, also by Back and Forward", async ({
    page,
    stub,
  }) => {
    await seed(page, [seoul, busan], "seoul");
    await openWeather(page);
    const doc = await docId(page);
    await filled(page, stub);
    await page.getByRole("button", { name: "일별", exact: true }).click();
    await page.getByRole("button", { name: "시간별", exact: true }).click();
    await page.goBack();
    await page.goForward();
    await scrollToSlot(page);
    await settle(page);
    expect(stub.pushes()).toHaveLength(1);
    // Another place from the saved list: a new visit and its own request.
    await page.locator(".saved-city-list button", { hasText: "부산" }).click();
    await expect(page).toHaveURL(/\/weather\/busan\/hourly$/);
    await expect(page.locator(".temperature")).toBeVisible();
    await filled(page, stub, 2);
    expect(stub.pushes()[1].address).toBe("/weather/busan/hourly");
    // Back and Forward between the two places, then a page without a slot and back.
    await page.goBack();
    await expect(page).toHaveURL(/\/weather\/seoul\/hourly$/);
    await filled(page, stub, 3);
    await page.goForward();
    await expect(page).toHaveURL(/\/weather\/busan\/hourly$/);
    await filled(page, stub, 4);
    await openSettings(page);
    await expect(slot(page)).toHaveCount(0);
    await page.goBack();
    await filled(page, stub, 5);
    expect(stub.pushes().map((p) => p.address)).toEqual([
      "/weather/seoul/hourly",
      "/weather/busan/hourly",
      "/weather/seoul/hourly",
      "/weather/busan/hourly",
      "/weather/busan/hourly",
    ]);
    // All in one document, with the script loaded once.
    expect(await docId(page)).toBe(doc);
    expect(stub.scriptRequests).toHaveLength(1);
  });

  test("RQ-9: an error state during a refetch removes the slot and its ad; it is not created again in the visit", async ({
    page,
    stub,
  }) => {
    await seed(page, [seoul], "seoul");
    await openWeather(page);
    await filled(page, stub);
    // Another tab changes the units: the page loads again and the API fails.
    await page.route(API + "/weather/**", (route) => route.abort());
    await page.evaluate((prefs) => {
      const stored = JSON.parse(localStorage.getItem(prefs)!);
      stored.settings = { ...stored.settings, units: { ...stored.settings.units, temperatureUnit: "F" } };
      localStorage.setItem(prefs, JSON.stringify(stored));
      dispatchEvent(new StorageEvent("storage", { key: prefs }));
    }, PREFS);
    await expect(page.getByRole("alert")).toBeVisible();
    await expect(slot(page)).toHaveCount(0);
    // The content returns in the same visit: no slot, no request.
    await page.unroute(API + "/weather/**");
    await page.getByRole("button", { name: "다시 시도" }).click();
    await expect(page.locator(".temperature")).toBeVisible();
    await page.getByRole("button", { name: "일별", exact: true }).click();
    await settle(page);
    await expect(slot(page)).toHaveCount(0);
    expect(stub.pushes()).toHaveLength(1);
    // The next visit decides for itself.
    await openSettings(page);
    await page.goBack();
    await expect(page.locator(".temperature")).toBeVisible();
    await filled(page, stub, 2);
  });

  test("RQ-10 EL-8: offline, a new visit has no slot; the connection returns before its first request and the slot is created; a filled slot stays offline", async ({
    page,
    context,
    stub,
  }) => {
    await seed(page, [seoul], "seoul");
    await openWeather(page);
    await filled(page, stub);
    // EL-8: a slot filled earlier stays when the connection drops.
    await context.setOffline(true);
    await settle(page);
    await expect(slot(page)).toHaveClass(/filled/);
    // A new visit while offline shows the stored weather and no slot.
    await openSettings(page);
    await page.getByRole("link", { name: "날씨" }).first().click();
    await expect(page.locator(".temperature")).toBeVisible();
    await settle(page);
    await expect(slot(page)).toHaveCount(0);
    // RQ-10: the connection returns before the first request of the visit.
    await context.setOffline(false);
    await expect(slot(page)).toHaveCount(1);
    await filled(page, stub, 2);
    expect(stub.scriptRequests).toHaveLength(1);
  });

  test("RQ-7 LY-4: a script that fails to load leaves no content, no message and no gap, and is not retried in the visit; the next visit tries again", async ({
    page,
    stub,
  }) => {
    stub.options.fail = true;
    await seed(page, [seoul, busan], "seoul");
    await openWeather(page);
    await expect.poll(() => stub.scriptRequests.length).toBe(1);
    await scrollToSlot(page);
    await settle(page);
    const box = await boxes(page);
    expect(box.slot.height).toBe(0);
    expect(box.metrics.top - box.air.bottom).toBe(box.airMargin);
    expect(await slot(page).textContent()).toBe("");
    await page.getByRole("button", { name: "일별", exact: true }).click();
    await settle(page);
    expect(stub.scriptRequests).toHaveLength(1);
    expect(stub.pushes()).toEqual([]);
    // The next visit may try again, and the script now loads.
    stub.options.fail = false;
    await page.locator(".saved-city-list button", { hasText: "부산" }).click();
    await expect(page.locator(".temperature")).toBeVisible();
    await expect.poll(() => stub.scriptRequests.length).toBe(2);
    await filled(page, stub, 1);
  });

  test("RQ-11: leaving while the delayed script loads makes no request for the visit that ended; the new page decides for itself", async ({
    page,
    stub,
  }) => {
    await page.setViewportSize({ width: 1280, height: 3000 });
    stub.hold();
    await seed(page, [seoul], "seoul");
    await openWeather(page);
    await expect.poll(() => stub.scriptRequests.length).toBe(1);
    // The slot is within reach, but the script has not arrived: leave for a page without a slot.
    await openSettings(page);
    stub.release();
    await expect.poll(() => stub.loads().length).toBe(1);
    await settle(page);
    expect(stub.pushes()).toEqual([]);
    await page.getByRole("link", { name: "날씨" }).first().click();
    await expect(page.locator(".temperature")).toBeVisible();
    await expect.poll(() => stub.pushes().length).toBe(1);
    expect(stub.scriptRequests).toHaveLength(1);
  });
});

/** Changes the UI language as another tab stores it (a `storage` event for the preferences). */
const changeLanguage = (page: Page, language: string) =>
  page.evaluate(
    ([prefs, language]) => {
      const stored = JSON.parse(localStorage.getItem(prefs)!);
      stored.settings = { ...stored.settings, language };
      localStorage.setItem(prefs, JSON.stringify(stored));
      dispatchEvent(new StorageEvent("storage", { key: prefs }));
    },
    [PREFS, language],
  );
const mark = (page: Page) => ins(page).evaluate((el) => el.setAttribute("data-test-mark", "first"));

test.describe("review round 1 (PR #3296)", () => {
  test.use({ viewport: { width: 1280, height: 400 } });

  test("CODEX-3296-1 RQ-3 RQ-4: an encoded address and the plain address of the same place are one visit: the same ins, one request", async ({
    page,
    stub,
  }) => {
    await seed(page, [seoul], "seoul");
    await openWeather(page, "/weather/s%65oul/hourly");
    await filled(page, stub);
    await mark(page);
    await page.getByRole("button", { name: "일별", exact: true }).click();
    await expect(page).toHaveURL(/\/weather\/seoul\/daily$/);
    await scrollToSlot(page);
    await settle(page);
    await expect(ins(page)).toHaveAttribute("data-test-mark", "first");
    expect(stub.pushes()).toHaveLength(1);
    expect(stub.pushes()[0].address).toBe("/weather/s%65oul/hourly");
  });

  test("CODEX-3296-2 RQ-11: a script that arrives after the address moved to another place makes no request for the old slot", async ({
    page,
    stub,
  }) => {
    await page.setViewportSize({ width: 1280, height: 3000 });
    stub.hold();
    await seed(page, [seoul, busan], "seoul");
    await openWeather(page);
    await expect.poll(() => stub.scriptRequests.length).toBe(1);
    // The router has moved the address to another place of the same placement; the route shell has not reported the
    // new page yet (the gap between the address change and the commit).
    await page.evaluate(() => history.pushState(null, "", "/weather/busan/hourly"));
    stub.release();
    await expect.poll(() => stub.loads().length).toBe(1);
    await settle(page);
    expect(stub.pushes()).toEqual([]);
  });

  test("CODEX-3296-3 RQ-4: an ad filled while a stored snapshot is shown stays when the language changes before the first answer", async ({
    page,
    stub,
  }) => {
    await seed(page, [seoul], "seoul");
    await openWeather(page);
    await openSettings(page);
    // A new document whose first network answer never comes: the stored snapshot is shown.
    let answer = () => {};
    const gate = new Promise<void>((resolve) => (answer = resolve));
    await page.route(API + "/weather/**", async (route) => {
      await gate;
      return route.abort();
    });
    await page.goto("/weather/seoul/hourly");
    await expect(page.locator(".temperature")).toBeVisible();
    const before = stub.pushes().length;
    await filled(page, stub, before + 1);
    await mark(page);
    await changeLanguage(page, "en");
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await settle(page);
    await expect(page.locator(".temperature")).toBeVisible();
    await expect(ins(page)).toHaveAttribute("data-test-mark", "first");
    await expect(slot(page)).toHaveClass(/filled/);
    expect(stub.pushes()).toHaveLength(before + 1);
    answer();
  });

  test("CODEX-3296-4 RQ-4: while the answer in the new language loads, the old language's day summary is gone and the weather and its ad stay", async ({
    page,
    stub,
  }) => {
    await page.clock.install({ time: new Date("2026-09-23T03:00:00Z") });
    const korean = "오늘 최저 18℃, 최고 26℃, 추분";
    const english = "Low 18℃, high 26℃, autumn equinox";
    let answer = () => {};
    const gate = new Promise<void>((resolve) => (answer = resolve));
    await page.route(API + "/weather/**", async (route) => {
      const en = (route.request().headers()["accept-language"] ?? "").startsWith("en");
      if (en) await gate;
      return route.fulfill({
        json: {
          ...kma.response,
          current: { ...kma.response.current, summary: en ? english : korean, summaryForDate: "2026-09-23" },
        },
      });
    });
    await seed(page, [seoul], "seoul");
    await openWeather(page);
    const hero = page.locator('[data-weather-section="hero"]');
    await expect(hero.getByText(korean, { exact: true })).toBeVisible();
    await filled(page, stub);
    await mark(page);
    await changeLanguage(page, "en");
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(hero).not.toContainText(korean);
    await expect(page.locator(".temperature")).toBeVisible();
    await expect(ins(page)).toHaveAttribute("data-test-mark", "first");
    answer();
    await expect(hero.getByText(english, { exact: true })).toBeVisible();
    await expect(ins(page)).toHaveAttribute("data-test-mark", "first");
    expect(stub.pushes()).toHaveLength(1);
  });

  test("CODEX-3296-6 RQ-10: a slot prepared online and reached offline keeps the visit's request until the connection returns", async ({
    page,
    context,
    stub,
  }) => {
    await seed(page, [seoul], "seoul");
    await openWeather(page);
    await expect.poll(() => stub.loads().length).toBe(1);
    expect(stub.pushes()).toEqual([]);
    await context.setOffline(true);
    await scrollToSlot(page);
    await settle(page);
    expect(stub.pushes()).toEqual([]);
    await expect(slot(page)).not.toHaveClass(/filled/);
    await context.setOffline(false);
    await expect.poll(() => stub.pushes().length).toBe(1);
    await expect(slot(page)).toHaveClass(/filled/);
    await settle(page);
    expect(stub.pushes()).toHaveLength(1);
  });
});

test.describe("addresses and documents", () => {
  test.use({ viewport: { width: 1280, height: 3000 } });

  test("AD-2 RQ-8: a saved coordinate place at its s_<key> address shows the slot and its request names that address", async ({
    page,
    stub,
  }) => {
    await seed(page, [home], home.id);
    await page.goto("/locations");
    const placesSlot = page.locator('.ad-slot[data-ad-placement="places"]');
    await placesSlot.evaluate((el) => el.scrollIntoView({ block: "center" }));
    await expect.poll(() => stub.pushes().length).toBe(1);
    await expect(placesSlot).toHaveClass(/filled/);
    await page.locator(".location-card-main").filter({ hasText: home.name }).click();
    const salt = await page.evaluate((k) => localStorage.getItem(k), SALT);
    const address = `/weather/s_${addressKey(salt!, home)}/hourly`;
    await expect(page).toHaveURL(new RegExp(address + "$"));
    await expect(page.locator(".temperature")).toBeVisible();
    await filled(page, stub, 2);
    expect(stub.scriptRequests.map((r) => r.address)).toEqual(["/locations"]);
    expect(stub.pushes().map((p) => p.address)).toEqual(["/locations", address]);
    expect(JSON.stringify(stub.events)).not.toMatch(/37\.5|127\.1|p_/);
  });

  test("RQ-8 EL-4 AD-9: no script load or request in a document that is not clean, nor at an address outside the table", async ({
    page,
    stub,
  }) => {
    for (const path of [
      // Not clean documents: an unsaved coordinate place, a parameter that is not listed, a fragment.
      "/weather/p_35.1_129.0/hourly",
      "/weather/seoul/hourly?utm_source=x",
      "/weather/seoul/hourly?lat=37.5&lon=127.1",
      "/weather/seoul/hourly#top",
      // A clean document at an address outside the slot table: a link arrival.
      "/weather/seoul/hourly?from=link",
    ]) {
      await openWeather(page, path);
      await settle(page);
      await expect(slot(page), path).toHaveCount(0);
    }
    expect(stub.scriptRequests).toEqual([]);
    expect(stub.events).toEqual([]);
  });

  test("EL-5 EL-6 EL-7: previews, other pages, loading and error states have no slot and add no script", async ({
    page,
    stub,
  }) => {
    for (const path of [
      "/place/seoul",
      "/loc?lat=37.5&lon=127.1&name=x",
      "/",
      "/start",
      "/nation/weather",
      "/nation/air",
      "/warnings",
      "/settings",
      "/notifications/seoul",
      "/help",
      "/membership",
      "/settings/display",
    ]) {
      await page.goto(path);
      await expect(page.locator("main").getByRole("heading").first(), path).toBeVisible();
      await settle(page);
      await expect(page.locator(".ad-slot"), path).toHaveCount(0);
    }
    // EL-7: loading, then an error state, at an allowed address.
    let answer: () => void = () => {};
    const gate = new Promise<void>((resolve) => (answer = resolve));
    await page.route(API + "/weather/**", async (route) => {
      await gate;
      return route.abort();
    });
    await page.goto("/weather/seoul/hourly");
    await expect(page.locator(".empty-state.skeleton")).toBeVisible();
    await settle(page);
    await expect(page.locator(".ad-slot")).toHaveCount(0);
    answer();
    await expect(page.getByRole("alert")).toBeVisible();
    await settle(page);
    await expect(page.locator(".ad-slot")).toHaveCount(0);
    expect(stub.scriptRequests).toEqual([]);
    expect(stub.events).toEqual([]);
  });
});

test.describe("typed fragment (AD-13)", () => {
  test.use({ viewport: { width: 1280, height: 400 } });

  test("AD-13 RQ-8: after a fill, a typed fragment loads a new document with no request in between", async ({
    page,
    stub,
  }) => {
    await openWeather(page);
    await filled(page, stub);
    const before = await docId(page);
    await page.goto("/weather/seoul/hourly#lat=37.5&lon=127.1");
    await expect.poll(() => docId(page).catch(() => before)).not.toBe(before);
    await expect(page.locator(".temperature")).toBeVisible();
    await settle(page);
    // The new document is not clean: no script, no slot; the old one made no second request.
    expect(stub.pushes()).toHaveLength(1);
    expect(stub.loads()).toHaveLength(1);
    expect(stub.scriptRequests).toHaveLength(1);
    await expect(slot(page)).toHaveCount(0);
  });

  test("AD-13 RQ-8: with the script loaded and the first request pending, a typed fragment while the slot comes into reach makes no request", async ({
    page,
    stub,
  }) => {
    await openWeather(page);
    await expect.poll(() => stub.loads().length).toBe(1);
    const before = await docId(page);
    // The fragment changes and the slot comes into reach in the same moment.
    await page.evaluate(() => {
      location.hash = "lat=37.5&lon=127.1";
      document.querySelector(".ad-slot")!.scrollIntoView({ block: "center" });
    });
    await expect.poll(() => docId(page).catch(() => before)).not.toBe(before);
    await expect(page.locator(".temperature")).toBeVisible();
    await settle(page);
    expect(stub.pushes()).toEqual([]);
    expect(stub.loads()).toHaveLength(1);
    await expect(slot(page)).toHaveCount(0);
  });
});

test.describe("layout (LY-1 to LY-6)", () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  test("LY-2 LY-3 LY-5: no height or margin before the fill; the fill takes the panel gap and moves only content below", async ({
    page,
    stub,
  }) => {
    stub.hold();
    await openWeather(page);
    await scrollToSlot(page);
    const before = await boxes(page);
    expect(before.slot.height).toBe(0);
    expect(before.margin).toEqual(["0px", "0px"]);
    expect(before.border).toBe("0px 0px");
    expect(before.display).toEqual(["block", "block"]);
    expect(before.metrics.top - before.air.bottom).toBe(before.airMargin);
    stub.release();
    await expect.poll(() => stub.pushes().length).toBe(1);
    await expect(slot(page)).toHaveClass(/filled/);
    const after = await boxes(page);
    expect(after.air).toEqual(before.air);
    expect(after.slot.height).toBe(stub.options.height);
    expect(after.slot.top - after.air.bottom).toBe(before.airMargin);
    expect(after.metrics.top - after.slot.bottom).toBe(before.airMargin);
    expect(after.metrics.top - before.metrics.top).toBe(stub.options.height + before.airMargin);
  });

  test("LY-4: an unfilled slot keeps no height and no margin; the page looks like an ad-free build", async ({
    page,
    stub,
  }) => {
    stub.options.fill = "unfilled";
    await openWeather(page);
    await scrollToSlot(page);
    await expect.poll(() => stub.pushes().length).toBe(1);
    await expect(ins(page)).toHaveAttribute("data-ad-status", "unfilled");
    const box = await boxes(page);
    expect(box.slot.height).toBe(0);
    expect(box.margin).toEqual(["0px", "0px"]);
    expect(box.metrics.top - box.air.bottom).toBe(box.airMargin);
    // No empty landmark for assistive technology.
    await expect(page.getByRole("region", { name: "광고" })).toHaveCount(0);
  });

  test("LY-1 LY-6: full panel width, at least 250 px at 320 px; in the vertical scroll, away from controls, not sticky", async ({
    page,
    stub,
  }) => {
    for (const width of [1280, 320]) {
      await page.setViewportSize({ width, height: 900 });
      await openWeather(page);
      await filled(page, stub, width === 1280 ? 1 : 2);
      const layout = await page.evaluate(() => {
        const el = document.querySelector(".ad-slot")!;
        const r = el.getBoundingClientRect();
        const air = document.querySelector(".air-summary")!.getBoundingClientRect();
        const ancestors: string[] = [];
        for (let a: Element | null = el; a; a = a.parentElement) {
          const s = getComputedStyle(a);
          ancestors.push(`${s.position} ${s.overflowX}`);
        }
        let nearest = Infinity;
        let nearestControl = "";
        for (const c of document.querySelectorAll("main a, main button, main [tabindex], main input, main select")) {
          const b = c.getBoundingClientRect();
          if (!b.width || !b.height) continue;
          const gap = b.bottom <= r.top ? r.top - b.bottom : b.top >= r.bottom ? b.top - r.bottom : -1;
          if (c !== document.querySelector("main") && gap < nearest) {
            nearest = gap;
            nearestControl = [
              c.outerHTML.split(">")[0] + ">",
              c.parentElement?.className, c.parentElement?.parentElement?.className,
              `button ${b.top}–${b.bottom}, ad ${r.top}–${r.bottom}, air ${air.top}–${air.bottom}`,
            ].join(" ");
          }
        }
        return { width: r.width, airWidth: air.width, ancestors, nearest, nearestControl };
      });
      expect(layout.width, `${width}`).toBe(layout.airWidth);
      if (width === 320) expect(layout.width).toBeGreaterThanOrEqual(250);
      // Not inside a horizontal scroller, not sticky or fixed.
      for (const a of layout.ancestors) expect(a).not.toMatch(/sticky|fixed|auto|scroll/);
      const airMargin = await page.evaluate(() =>
        parseFloat(getComputedStyle(document.querySelector(".air-summary")!).marginBottom),
      );
      expect(layout.nearest, `${width}px: ${layout.nearestControl}`).toBeGreaterThanOrEqual(airMargin);
    }
  });
});
