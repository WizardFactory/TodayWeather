import { test, expect, legacyApiPath } from "./fixtures";
import paris from "../../specs/issue-3464-selection-fixtures/paris-neutral.json" with { type: "json" };
import seoul from "../../specs/issue-3464-selection-fixtures/seoul-air.json" with { type: "json" };
import vectors from "../../specs/issue-3464-selection.golden.json" with { type: "json" };
import kma from "../../docs/rewrite/examples/client-kma-response.json" with { type: "json" };

test.use({ locale: "en-US", serviceWorkers: "block" });

const weather = legacyApiPath(/^\/weather\/v000903\/coord\/[^/]+$/);
const warnings = legacyApiPath(/^\/weather\/v000903\/coord\/[^/]+\/warnings$/);

test("C2 verified Seoul air has one promotion on either forecast tab", async ({ page }) => {
  const sample = vectors.vectors.find(({ id }) => id === "seoul-air")!;
  await page.clock.install({ time: new Date(sample.asOfMs) });
  await page.addInitScript(() => Object.defineProperty(navigator, "languages", { get: () => ["en-KR"] }));
  await page.route(weather, (route) => route.fulfill({ json: seoul }));
  await page.goto("/weather/seoul/hourly");
  const hero = page.locator('[data-weather-section="hero"]');
  await expect(hero).toContainText(/AirKorea/i);
  await expect(hero.locator("[data-forecast-message]").filter({ hasText: /AirKorea/i })).toHaveCount(1);
  await expect(page.locator(".regional-context")).toHaveCount(0);
  await page.locator(".view-tabs").getByRole("button", { name: /daily/i }).click();
  await expect(hero).toContainText(/AirKorea/i);
});

test("C12 Paris keeps the applicable yellow lead and names the later red peak", async ({ page }) => {
  const sample = vectors.vectors.find(({ id }) => id === "b-fr-next-peak")!;
  const bulletin = sample.inputs!.warnings!;
  const place = { lat: 48.85, lon: 2.35 };
  await page.route(legacyApiPath(/^\/geocode\/v000903\/coord\//), (route) => route.fulfill({
    json: { name: "Paris", country: "FR", address: "Paris", location: { lat: place.lat, long: place.lon } },
  }));
  await page.clock.install({ time: new Date(sample.asOfMs) });
  await page.route(weather, (route) => route.fulfill({
    json: { ...paris, location: { lat: place.lat, long: place.lon } },
  }));
  await page.route(warnings, (route) => {
    const [lat, lon] = new URL(route.request().url()).pathname.split("/").at(-2)!.split(",").map(Number);
    return route.fulfill({ json: { ...bulletin, location: { lat, lon, country: "FR" } } });
  });
  await page.goto("/loc?lat=48.85&lon=2.35&name=Paris");
  const hero = page.locator('[data-weather-section="hero"]');
  const warning = hero.getByRole("button", { name: /Orages.*Jaune.*Rouge/i });
  await expect(warning).toBeVisible();
  await warning.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.locator(".warning-detail")).toHaveCount(3);
  await expect(dialog).toContainText("Orange");
  await page.keyboard.press("Escape");
  await expect(warning).toBeFocused();
});

test("C5 opens a dated dialog from the daily chart and restores the opener", async ({ page }) => {
  await page.route(weather, (route) => route.fulfill({ json: {
    ...kma.response, units: { ...kma.response.units, airUnit: new URL(route.request().url()).searchParams.get("airUnit") },
  } }));
  await page.goto("/weather/seoul/daily");
  const date = page.locator('[data-weather-section="daily"] .chart-scroll .chart-column').first();
  await expect(date).toBeVisible();
  await date.locator(".chart-day-primary").click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(date.getByRole("button")).toBeFocused();
});

for (const standalone of [false, true]) {
  test(`C7 returns to the forecast chart and Air control in ${standalone ? "installed" : "desktop"} mode`, async ({ page }) => {
    await page.setViewportSize({ width: standalone ? 393 : 1280, height: 850 });
    await page.addInitScript((installed) => {
      Object.defineProperty(navigator, "languages", { get: () => ["en-KR"] });
      if (installed) Object.defineProperty(navigator, "standalone", { get: () => true });
    }, standalone);
    await page.clock.install({ time: new Date("2026-09-24T00:00:00Z") });
    const calls: string[] = [];
    await page.route(weather, (route) => {
      calls.push(route.request().url());
      const baseline = Date.parse("2026-09-24T00:00:00Z");
      const short = Array.from({ length: 36 }, (_, index) => {
        const slot = new Date(baseline + index * 3 * 3_600_000).toISOString();
        return { date: slot.slice(0, 10).replace(/-/g, ""), time: Number(slot.slice(11, 13)), t3h: 20, wsd: 3 };
      });
      return route.fulfill({ json: { ...kma.response, short } });
    });
    await page.goto("/weather/seoul/hourly");
    const chart = page.locator(".hourly-chart");
    const air = page.locator('[data-air-return="hourly-air"]');
    const expansion = page.getByRole("button", { name: /show wind and humidity/i });
    await expansion.click();
    await expect(page.locator(".chart-extras")).toBeVisible();
    await chart.evaluate((element) => { element.scrollLeft += 74; });
    await air.scrollIntoViewIfNeeded();
    await air.evaluate((element) => {
      element.addEventListener("click", () => {
        const plot = document.querySelector(".hourly-chart")!;
        sessionStorage.setItem("c7-test-origin", JSON.stringify({ x: plot.scrollLeft, y: scrollY }));
      }, { capture: true, once: true });
    });
    const count = calls.length;
    await air.click();
    await expect(page).toHaveURL(/\/air\/seoul/);
    const pm25 = page.getByRole("radio", { name: /PM2\.5|fine particulate/i }).first();
    await pm25.click();
    await expect(pm25).toHaveAttribute("aria-checked", "true");
    if (standalone) {
      await page.locator(".view-tabs").getByRole("button", { name: "Hourly", exact: true }).click();
    } else {
      await page.goBack();
      if (!page.url().endsWith("/hourly")) await page.goBack();
    }
    await expect(page).toHaveURL(/\/weather\/seoul\/hourly$/);
    await expect(page.locator(".chart-extras")).toBeVisible();
    await expect(air).toBeFocused();
    const origin = await page.evaluate(() => JSON.parse(sessionStorage.getItem("c7-test-origin")!));
    expect(origin?.x).toBeGreaterThan(0);
    expect(origin?.y).toBeGreaterThan(0);
    await expect.poll(() => chart.evaluate((element) => ({ x: element.scrollLeft, y: scrollY }))).toEqual(origin);
    expect(calls.length).toBe(count);
  });
}

for (const scenario of [
  { id: "b-fr-unknown", text: /Orages.*Rouge/i, coverage: false },
  { id: "b-fr-tier", text: /Autres phénomènes\s*:\s*1/, coverage: false },
  { id: "b-fr-flood", text: /Crues.*Rouge.*Niveau maximal de la période|Crues.*Orange.*Niveau maximal de la période/, coverage: true },
]) {
  test(`C12 French warning wording for ${scenario.id}`, async ({ page }) => {
    const sample = vectors.vectors.find(({ id }) => id === scenario.id)!;
    await page.addInitScript(() => Object.defineProperty(navigator, "languages", { get: () => ["fr-FR"] }));
    await page.clock.install({ time: new Date(sample.asOfMs) });
    await page.route(legacyApiPath(/^\/geocode\/v000903\/coord\//), (route) => route.fulfill({
      json: { name: "Paris", country: "FR", address: "Paris", location: { lat: 48.85, long: 2.35 } },
    }));
    await page.route(weather, (route) => route.fulfill({ json: paris }));
    await page.route(warnings, (route) => route.fulfill({ json: sample.inputs!.warnings! }));
    await page.goto("/loc?lat=48.85&lon=2.35&name=Paris");
    const action = page.locator('[data-weather-section="hero"]').getByRole("button", { name: scenario.text });
    await expect(action).toBeVisible();
    if (scenario.coverage) {
      await expect(action).not.toContainText(/maximum quotidien|\d{1,2}:\d{2}/i);
      await action.click();
      await expect(page.getByRole("dialog")).toContainText(/Niveau maximal de la période · .*[0-9]:[0-9]{2}.*[–-].*[0-9]:[0-9]{2}/);
    }
  });
}

test("C10 opens the independent saved-city warning before weather and after the first failure", async ({ page }) => {
  const sample = vectors.vectors.find(({ id }) => id === "b-fr-next-peak")!;
  const bulletin = sample.inputs!.warnings!;
  const point = { lat: 48.85, long: 2.35 };
  await page.addInitScript(() => Object.defineProperty(navigator, "languages", { get: () => ["fr-FR"] }));
  await page.addInitScript(() => {
    const saved = { id: "p_48.85_2.35", lat: 48.85, lon: 2.35, name: "Paris", address: "Paris", country: "FR" };
    localStorage.setItem("tw.web.v1.preferences", JSON.stringify({
      version: 1, places: [saved], selectedId: saved.id, settings: { startup: "overview" },
    }));
  });
  await page.clock.install({ time: new Date(sample.asOfMs) });
  await page.route(legacyApiPath(/^\/geocode\/v000903\/coord\//), route => route.fulfill({
    json: { name: "Paris", country: "FR", address: "Paris", location: point },
  }));
  let releaseWeather!: () => void;
  const pendingWeather = new Promise<void>(resolve => { releaseWeather = resolve; });
  let warningStarts = 0;
  await page.route(weather, async route => {
    await pendingWeather;
    await route.fulfill({ status: 503, body: "fixture unavailable" });
  });
  await page.route(warnings, route => {
    warningStarts += 1;
    return route.fulfill({ json: bulletin });
  });
  await page.goto("/weather/p_48.85_2.35/overview");
  const action = page.getByRole("button", { name: /Orages.*Jaune.*Rouge/i });
  await expect(action).toBeVisible();
  await action.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Orange");
  await expect(dialog).toContainText("UTC");
  await page.keyboard.press("Escape");
  await expect(action).toBeFocused();
  releaseWeather();
  await expect(page.getByRole("button", { name: /réessayer/i })).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(action).toBeVisible();
  await action.click();
  await expect(dialog).toContainText("Orange");
  expect(warningStarts).toBe(1);
});

for (const { hour, code, locale, name } of [
  { hour: "12", code: 1, locale: "en-KR", name: "Advisory: Strong winds" },
  { hour: "23", code: 1, locale: "en-KR", name: "Advisory: Strong winds" },
  { hour: "23", code: 99, locale: "en-KR", name: "강풍주의보" },
  { hour: "23", code: 1, locale: "ko-KR", name: "강풍주의보" },
]) {
  test(`C1 fallback warning at the KST ${hour} observation boundary (${locale}, ${code})`, async ({ page }) => {
    const observed = Date.parse(`2026-09-24T${hour}:00:00+09:00`);
    const edge = Math.min(observed + 3 * 3_600_000, Date.parse("2026-09-25T00:00:00+09:00"));
    await page.addInitScript((language) => Object.defineProperty(navigator, "languages", { get: () => [language] }), locale);
    await page.clock.install({ time: edge - 10_000 });
    await page.clock.pauseAt(edge - 9_000);
    let requests = 0;
    await page.route(weather, async route => {
      requests++;
      const current = { ...kma.response.current, date: "20260924", time: Number(hour),
        dateObj: `2026.09.24 ${hour}:00`, stnDateTime: `2026.09.24.${hour}:00`,
        specialInfo: [{ weather: code, level: 1, weatherStr: "강풍", levelStr: "주의보", locationName: "서울특별시 중구" }] };
      await route.fulfill({ json: { ...kma.response, current } });
    });
    await page.goto("/weather/seoul/hourly");
    const hero = page.locator('[data-weather-section="hero"]');
    const promotion = hero.locator("[data-forecast-message] .regional-warning");
    await expect.poll(async () => {
      await page.clock.runFor(20);
      return requests;
    }).toBeGreaterThan(0);
    await expect.poll(async () => {
      await page.clock.runFor(20);
      return hero.isVisible();
    }).toBe(true);
    const before = locale === "en-KR" && code === 1 ? promotion : page.getByRole("button", { name: new RegExp(name) });
    await expect(before).toContainText(name);
    await page.clock.runFor(edge - 1 - await page.evaluate(() => Date.now()));
    await expect(before).toContainText(name);
    const count = requests;
    await page.clock.runFor(1);
    const fallback = page.getByRole("button", { name, exact: true });
    await expect(fallback).toBeVisible();
    await page.clock.runFor(1);
    await fallback.click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("heading", { name, exact: true })).toBeVisible();
    await expect(dialog).toContainText("강풍주의보");
    await expect(dialog).toContainText("서울특별시 중구");
    await page.keyboard.press("Escape");
    await expect(fallback).toBeFocused();
    expect(requests).toBe(count);
  });
}

for (const scenario of [
  { id: "b-fr-join", caption: true },
  { id: "b-fr-gap", caption: false },
  { id: "b-fr-not-join", caption: false },
]) {
  test(`C12 dated warning continuation from original evidence (${scenario.id})`, async ({ page }) => {
    const sample = vectors.vectors.find(({ id }) => id === scenario.id)!;
    await page.addInitScript(() => Object.defineProperty(navigator, "languages", { get: () => ["en-US"] }));
    await page.clock.install({ time: sample.asOfMs });
    await page.route(legacyApiPath(/^\/geocode\/v000903\/coord\//), route => route.fulfill({
      json: { name: "Paris", country: "FR", location: { lat: 48.85, long: 2.35 } },
    }));
    await page.route(weather, route => route.fulfill({
      json: { ...paris, daily: [27, 28, 29].map(day => ({ date: `202609${day}`, time: 0, tmn: 9, tmx: 19 })) },
    }));
    await page.route(warnings, route => route.fulfill({ json: sample.inputs!.warnings! }));
    await page.goto("/loc?lat=48.85&lon=2.35&name=Paris&view=daily");
    const day = page.getByRole("group", { name: "Daily forecast", exact: true }).getByRole("button", { name: /9\/28/ });
    await day.click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.locator(".warning-detail").first()).toBeVisible();
    await expect(dialog.getByText("Coverage continues", { exact: true })).toHaveCount(scenario.caption ? 1 : 0);
    await page.keyboard.press("Escape");
    const later = page.getByRole("group", { name: "Daily forecast", exact: true }).getByRole("button", { name: /9\/29/ });
    await later.click();
    await expect(dialog.locator(".warning-detail")).toHaveCount(0);
  });
}
