import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { PLACES } from "@todayweather/core";
import { test, expect, legacyApiPath } from "./fixtures";
import { addressKey } from "../src/address-key";
import kma from "../../docs/rewrite/examples/client-kma-response.json" with { type: "json" };
import demo from "../src/demo/weather.json" with { type: "json" };

const api = "https://todayweather.wizardfactory.net";
const coordinateWarnings = legacyApiPath(/^\/weather\/v000903\/coord\/[^/]+\/warnings$/);
const prefs = "tw.web.v1.preferences";
const now = Date.parse("2026-04-15T01:00:00Z");
const stamp = (minutes: number) =>
  new Date(now + minutes * 60_000).toISOString();

async function weather(page: Page, country = "JP", extra = {}, point = {}) {
  await page.route(api + "/weather/v000903/coord/**", (route) => {
    const url = new URL(route.request().url());
    const coords = url.pathname.split("/").at(-1)!;
    if (!coords.includes(",")) return route.fulfill({ status: 404, json: {} });
    const [lat, long] = coords.split(",").map(Number);
    const row = {
      ...demo.thisTime[1],
      date: "20260415",
      time: 10,
      uvIndex: 1,
      ...point,
    };
    return route.fulfill({
      json: {
        ...demo,
        country,
        location: { lat, long },
        units: { ...demo.units, airUnit: url.searchParams.get("airUnit") },
        thisTime: [row, row],
        hourly: [{ ...row, time: 11 }],
        daily: [{ ...row, tmn: 21, tmx: 28, rn1: 12, pop: 65 }],
        timezone: { timezoneId: "Asia/Tokyo" },
        airInfoList: [],
        ...extra,
      },
    });
  });
}

test("SC-1 TB-1 TB-6 MN-1 MN-4 Korea shell keeps Air for Tokyo @candidate", async ({
  page,
}) => {
  await weather(page);
  await page.goto("/weather/tokyo/hourly");
  await expect(
    page.getByRole("navigation", { name: "날씨 화면" }).getByRole("button"),
  ).toHaveCount(4);
  await expect(page.locator(".sidebar a[href='/nation/air']")).toBeVisible();
  await expect(
    page.locator("a[href*='orthographic=139.69,35.69,3000']"),
  ).toBeVisible();
  await expect(
    page.locator("main a[href='https://www.jma.go.jp/bosai/warning/']"),
  ).toBeVisible();
  await page
    .locator(".view-tabs")
    .getByRole("button", { name: "미세먼지" })
    .click();
  await expect(page).toHaveURL(/\/air\/tokyo$/);
});

test("SC-1 MN-5 PL-3 KMA warning and pollen survive a foreign device and missing coordinate flags @candidate", async ({
  page,
}) => {
  const raw = structuredClone(kma.response);
  Object.assign(raw.current, {
    flowerWoody: 0,
    flowerPine: 2,
    specialInfo: [
      { weatherStr: "호우", levelStr: "주의보", locationName: "서울" },
    ],
  });
  await page.addInitScript(() =>
    Object.defineProperty(navigator, "languages", {
      get: () => ["en-SG", "en-GB"],
    }),
  );
  await page.route(api + "/weather/v000903/coord/*", (route) => {
    const unit = new URL(route.request().url()).searchParams.get("airUnit");
    return route.fulfill({
      json: { ...raw, units: { ...raw.units, airUnit: unit } },
    });
  });
  await page.goto("/weather/seoul/hourly");
  await expect(page.locator(".view-tabs button")).toHaveCount(3);
  const warning = page.getByRole("button", { name: /호우주의보/ });
  await warning.click();
  await expect(page.getByRole("dialog")).toContainText("서울");
  await page.keyboard.press("Escape");
  await page
    .locator("[data-weather-section='details']")
    .getByRole("button", { name: "Pollen", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toContainText("2/3");
  await expect(page.getByRole("dialog")).toContainText("0/3");
  await expect(page.locator(".coordinate-pollen")).toHaveCount(0);
});

test.describe("international device", () => {
  test.use({ locale: "en-US" });
  test("SC-2 SC-4 TB-2–4 MN-3 saved startup and hidden Air addresses @candidate", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const tokyo = PLACES.find((place) => place.id === "tokyo")!;
    const saved = {
      ...tokyo,
      id: "p_35.7_139.7",
      lat: 35.7,
      lon: 139.7,
      name: "Saved Tokyo",
    };
    await page.addInitScript(
      ({ prefs, tokyo, saved }) => {
        if (!localStorage.getItem(prefs))
          localStorage.setItem(
            prefs,
            JSON.stringify({
              version: 1,
              places: [tokyo, saved],
              selectedId: tokyo.id,
              settings: { startup: "air" },
            }),
          );
      },
      { prefs, tokyo, saved },
    );
    await weather(page);
    await page.goto("/");
    await expect(page).toHaveURL(/\/weather\/tokyo\/hourly$/);
    await expect(page.locator(".view-tabs button")).toHaveCount(3);
    await expect(page.locator(".sidebar a[href='/warnings']")).toHaveCount(0);
    await page.goto("/settings");
    await expect(
      page
        .locator("select")
        .filter({ has: page.locator("option[value='hourly']") }),
    ).toHaveValue("hourly");
    await expect(page.locator("option[value='air']")).toHaveCount(0);
    expect(
      await page.evaluate(
        (prefs) => JSON.parse(localStorage.getItem(prefs)!).settings.startup,
        prefs,
      ),
    ).toBe("air");
    const salt = await page.evaluate(() =>
      localStorage.getItem("tw.web.v1.address-salt"),
    );
    expect(salt).toBeTruthy();
    const segment = `s_${addressKey(salt!, saved)}`;
    for (const [source, target] of [
      [`/air/${segment}`, `/weather/${segment}/hourly`],
      ["/air/tokyo", "/weather/tokyo/hourly"],
      ["/air/tokyo?from=link&pollutant=o3", "/weather/tokyo/hourly?from=link"],
      ["/place/tokyo?view=air", "/weather/tokyo/hourly?from=link"],
      [
        "/loc?lat=35.69&lon=139.692&view=air&from=link",
        "/weather/tokyo/hourly?from=link",
      ],
    ]) {
      await page.goto(source, { waitUntil: "commit" });
      await expect(page).toHaveURL(target);
      await expect(page.locator(".view-tabs button")).toHaveCount(3);
      if (target.endsWith("from=link"))
        await expect(
          page.getByRole("dialog", { name: "Air details" }),
        ).toBeVisible();
    }
  });

  test("SC-3 SC-4 MN-5–8 expires a warning and its detail without refetch @candidate", async ({
    page,
  }) => {
    await page.clock.install({ time: now });
    await weather(page, "ES", { timezone: { timezoneId: "Europe/Madrid" } });
    await page.route(coordinateWarnings, (route) => {
      const [lat, lon] = new URL(route.request().url()).pathname
        .split("/")
        .at(-2)!
        .split(",")
        .map(Number);
      return route.fulfill({
        json: {
          location: { lat, lon, country: "ES" },
          checkedAt: stamp(0),
          sources: [
            {
              issuer: "AEMET",
              issuerLabel: "AEMET",
              state: "current",
              asOf: stamp(0),
              freshUntil: stamp(10),
            },
          ],
          warnings: [
            {
              id: "wind",
              issuer: "AEMET",
              event: "Strong coastal wind",
              description: "<b>Stay indoors</b>",
              severity: "Orange",
              effectiveAt: stamp(-5),
              expiresAt: stamp(3),
              sourceUrl: "https://www.aemet.es/en/eltiempo/prediccion/avisos",
            },
          ],
        },
      });
    });
    await page.goto("/loc?lat=40.4168&lon=-3.7038&view=daily&from=link");
    const banner = page.getByRole("button", { name: /Strong coastal wind/ });
    await expect(banner).toBeInViewport();
    await expect(page.locator("main .official-warning-link")).toHaveCount(0);
    await expect(page.locator(".daily-warning")).toHaveCount(1);
    await banner.click();
    const sheet = page.getByRole("dialog");
    await expect(sheet).toContainText("<b>Stay indoors</b>");
    await expect(sheet.getByRole("link")).toHaveAttribute(
      "href",
      /www\.aemet\.es/,
    );
    await page.clock.fastForward(181_000);
    await expect(sheet).toHaveCount(0);
    await expect(banner).toHaveCount(0);
    await expect(page.locator(".daily-warning")).toHaveCount(0);
    await expect(page.locator("main .official-warning-link")).toBeVisible();
    await expect(
      page.locator("a[href*='orthographic=-3.70,40.42,3000']"),
    ).toBeVisible();
  });

  test("SC-5 SC-6 SC-7 SC-8 FC-3 FC-6 FC-7 FC-10 PL-2 PL-5 forecast expansion, dated reading and air sheet @candidate", async ({
    page,
  }) => {
    await page.clock.install({ time: now });
    await weather(page, "JP", {
      hourlyDetails: [
        { at: stamp(60), wbgtC: 28, windGustMps: 12, uvIndex: 8 },
      ],
      airForecastAvailable: true,
      pollenForecastAvailable: true,
    });
    await page.route(api + "/weather/v000903/coord/*/air-forecast", (route) =>
      route.fulfill({
        json: {
          source: "openweather",
          attribution: "OpenWeather",
          retrievedAt: stamp(0),
          rows: [
            {
              at: stamp(60),
              pollutants: { pm25: 42, o3: 0.06 },
              indexes: { owm: 4 },
            },
          ],
        },
      }),
    );
    await page.route(
      api + "/weather/v000903/coord/*/pollen-forecast",
      (route) =>
        route.fulfill({
          json: {
            source: "google",
            region: "JP",
            attribution: "Google Maps",
            retrievedAt: stamp(0),
            days: [
              {
                dateUtc: "2026-04-15",
                plants: [{ code: "JAPANESE_CEDAR", index: 4, inSeason: true }],
              },
            ],
          },
        }),
    );
    await page.goto("/weather/tokyo/hourly");
    const pollen = page.locator(".coordinate-pollen");
    await expect(pollen).toContainText("4/5");
    expect(await page.locator("[data-forecast-message]").count()).toBeLessThanOrEqual(2);
    await expect(page.locator(".forecast-timed-evidence")).toContainText(/WBGT.*82/);
    const requests: string[] = [];
    page.on("request", (req) => {
      if (req.url().startsWith(api)) requests.push(req.url());
    });
    const wind = page.getByRole("button", { name: "Show wind and humidity" });
    await wind.click();
    await expect(page.getByRole("button", { name: "Show less" })).toHaveAttribute("aria-expanded", "true");
    const timeList = page.locator(".forecast-slot-list");
    await timeList.locator("summary").click();
    const gust = timeList.getByRole("button", { name: /11:00 AM/i }).first();
    await gust.click();
    const reading = page.getByRole("dialog");
    await expect(reading).toContainText("26.8 mph");
    await expect(reading).toContainText("WBGT");
    expect((await gust.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await page.keyboard.press("Escape");
    await expect(gust).toBeFocused();
    await pollen.getByRole("button", { name: "Forecast details" }).click();
    await expect(reading).toContainText("2026-04-15 (UTC)");
    await expect(reading).toContainText("Google Maps");
    await page.keyboard.press("Escape");
    expect(requests).toEqual([]);
    await page
      .locator(".view-tabs button")
      .filter({ hasText: "Daily" })
      .click();
    await expect(page.locator(".daily-chart .range")).toHaveCount(1);
    await expect(page.locator(".daily-chart")).toContainText("65%");
    await expect(page.locator(".daily-chart")).toContainText(/0.47\s*in/);
    await page
      .locator(".view-tabs button")
      .filter({ hasText: "Overview" })
      .click();
    await expect(page.locator("main a[href^='/air/']")).toHaveCount(0);
    const airDetails = page.locator('[data-weather-air="daily"]').getByRole("button", { name: "Air details", exact: true });
    await airDetails.click();
    await expect(page.getByRole("dialog")).toContainText("OpenWeather");
    await expect(page.getByRole("dialog")).toContainText("Forecast");
    await expect(
      page.getByRole("dialog").getByText("Observed", { exact: true }),
    ).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(airDetails).toBeFocused();
    const axe = await new AxeBuilder({ page })
      .include("[data-weather-section='hourly']")
      .analyze();
    expect(axe.violations).toEqual([]);
  });
});

test.describe("regional forecast smoke", () => {
  test.use({ locale: "en", viewport: { width: 390, height: 844 } });

  test("SC-2 SC-3 SC-4 SC-8 RG-2 MN-3 MN-8 switches cities while a warning is loading @candidate", async ({
    page,
  }) => {
    await page.clock.install({ time: now });
    const london = PLACES.find((place) => place.id === "london")!;
    const madrid = {
      id: "p_40.417_-3.704",
      name: "Madrid",
      country: "ES",
      address: "",
      lat: 40.417,
      lon: -3.704,
      warningLocation: { lat: 40.4168, lon: -3.7038 },
    };
    await weather(page, "ES", { timezone: { timezoneId: "Europe/Madrid" } });
    let unblock!: () => void;
    const pending = new Promise<void>((resolve) => {
      unblock = resolve;
    });
    let requested!: (path: string) => void;
    const started = new Promise<string>((resolve) => {
      requested = resolve;
    });
    await page.route(
      coordinateWarnings,
      async (route) => {
        const url = new URL(route.request().url());
        if (!url.pathname.includes("40.4168,-3.7038"))
          return route.fulfill({ status: 404, json: {} });
        requested(url.pathname);
        await pending;
        await route
          .fulfill({
            json: {
              location: { lat: 40.4168, lon: -3.7038, country: "ES" },
              checkedAt: stamp(0),
              sources: [
                {
                  issuer: "AEMET",
                  state: "current",
                  asOf: stamp(0),
                  freshUntil: stamp(10),
                },
              ],
              warnings: [
                {
                  id: "madrid",
                  issuer: "AEMET",
                  event: "Madrid alert",
                  effectiveAt: stamp(-5),
                  expiresAt: stamp(8),
                },
              ],
            },
          })
          .catch(() => {
            /* The city switch can cancel this request. */
          });
      },
    );
    try {
      await page.goto("/start");
      await page
        .locator(".topbar")
        .getByRole("button", { name: /menu/i })
        .click();
      await expect(
        page.locator("a[href='https://earth.nullschool.net/']").first(),
      ).toBeVisible();
      await page.evaluate(
        ({ prefs, london, madrid }) => {
          localStorage.setItem(
            prefs,
            JSON.stringify({
              version: 1,
              places: [madrid, london],
              selectedId: madrid.id,
              settings: { startup: "air" },
            }),
          );
        },
        { prefs, london, madrid },
      );
      await page.goto("/");
      await expect(page.locator("main h1")).toHaveText("Madrid");
      expect(await started).toContain("40.4168,-3.7038");
      await expect(page.locator("main .official-warning-link")).toHaveAttribute(
        "href",
        /aemet\.es/,
      );
      await page
        .locator(".topbar")
        .getByRole("button", { name: /menu/i })
        .click();
      await page
        .locator(".saved-city-list")
        .getByRole("button", { name: "London" })
        .click();
      await expect(page.locator("main h1")).toHaveText("London");
      unblock();
      await expect(page.locator("main .official-warning-link")).toHaveAttribute(
        "href",
        /weather\.metoffice\.gov\.uk/,
      );
      await expect(page.getByText("Madrid alert")).toHaveCount(0);
    } finally {
      unblock();
    }
  });

  test("SC-5 SC-7 FC-4 PL-1 PL-4 checks UV daylight and source-specific pollen with real UI @candidate", async ({
    page,
  }) => {
    await page.clock.install({ time: now });
    const date = "2026-04-15";
    await weather(page, "AU", {
      timezone: { timezoneId: "Australia/Sydney" },
      hourlyDetails: [0, 60, 120].map((minutes) => ({
        at: stamp(minutes),
        uvIndex: 4,
      })),
    });
    await page.goto("/loc?lat=-33.869&lon=151.209&from=link");
    await expect(
      page.locator(".forecast-timed-evidence dd").filter({ hasText: /UV ≥ 3/ }),
    ).toHaveCount(1);
    await expect(page.getByRole("button", { name: /show wind and humidity/i })).toBeVisible();
    await weather(page, "DE", {
      timezone: { timezoneId: "Europe/Berlin" },
      pollenForecastAvailable: true,
    });
    const cams = {
      source: "cams_europe",
      region: "DE",
      attribution: "CAMS · CC BY 4.0",
      retrievedAt: stamp(0),
      referenceTime: stamp(-60),
      unit: "grains/m3",
      timeZone: "Europe/Berlin",
      aggregation: "daily-max",
      days: [
        {
          dateLocal: date,
          hours: 24,
          plants: [{ code: "BIRCH", concentration: 85 }],
        },
      ],
    };
    await page.route(
      api + "/weather/v000903/coord/*/pollen-forecast",
      (route) => route.fulfill({ json: cams }),
    );
    await page.goto("/weather/berlin/hourly");
    const pollenSection = page.locator("section.coordinate-pollen");
    await expect(pollenSection).toContainText("85 grains/m³");
    const pollen = pollenSection.getByRole("button", { name: "Forecast details" });
    await pollen.click();
    await expect(page.getByRole("dialog")).toContainText("CC BY 4.0");
    await expect(page.getByRole("dialog")).toContainText("85 grains/m³");
    await expect(page.getByRole("dialog")).not.toContainText("/5");
    await page.keyboard.press("Escape");
    await expect(pollen).toBeFocused();
    await page.route(
      api + "/weather/v000903/coord/*/pollen-forecast",
      (route) =>
        route.fulfill({ json: { ...cams, retrievedAt: stamp(-1440) } }),
    );
    await page.reload();
    await expect(page.locator(".temperature")).toBeVisible();
    await expect(page.locator(".coordinate-pollen")).toHaveCount(0);
  });
});

test.describe("RX-2 review regressions in English", () => {
  test.use({ locale: "en-US" });

  test("RX2-REV-01 station-only hourly observations and mixed data show their provenance @candidate", async ({
    page,
  }) => {
    const pollutant = (val: number) => ({
      hourly: [{ date: "2026-04-15 09:00", val }] as {
        date: string;
        val: number;
        pubDate?: string;
      }[],
    });
    const station = {
      last: {
        stationName: "Tokyo sample station",
        dataTime: "2026-04-15 10:00",
        attribution: "Sample observations",
      },
      forecastSource: "sample-model",
      pollutants: {
        aqi: pollutant(47),
        pm25: pollutant(13),
        o3: pollutant(0.041),
      },
    };
    await weather(page, "JP", { airInfoList: [station] });
    await page.goto("/weather/tokyo/hourly");
    const toggle = page.locator('[data-weather-air="hourly"]').getByRole("button", { name: "Air details" });
    await toggle.click();
    const panel = page.getByRole("dialog", { name: "Air details" });
    const observed = panel.getByRole("table", {
      name: "Observed",
      exact: true,
    });
    const forecast = panel.getByRole("table", {
      name: "Forecast · sample-model",
      exact: true,
    });
    await expect(
      observed.getByRole("cell", { name: "47", exact: true }),
    ).toBeVisible();
    await expect(
      observed.getByRole("cell", { name: "13", exact: true }),
    ).toBeVisible();
    await expect(
      observed.getByRole("cell", { name: "0.041", exact: true }),
    ).toBeVisible();
    await expect(panel).toContainText("Sample observations");
    await expect(forecast).toHaveCount(0);

    // The provider may publish a forecast for the same hour as a station observation.
    station.pollutants.aqi.hourly.push({
      date: "2026-04-15 09:00",
      val: 89,
      pubDate: "2026-04-15 07:00",
    });
    await page.reload();
    await toggle.click();
    await expect(
      observed.getByRole("cell", { name: "47", exact: true }),
    ).toBeVisible();
    await expect(
      forecast.getByRole("cell", { name: "89", exact: true }),
    ).toBeVisible();
    await expect(
      forecast.getByRole("cell", { name: "47", exact: true }),
    ).toHaveCount(0);
  });

  test("RX2-REV-02 warning levels keep issuer text and distinct visual cues @candidate", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await page.clock.install({ time: now });
    await weather(page, "ES", { timezone: { timezoneId: "Europe/Madrid" } });
    let severity = "Yellow";
    await page.route(coordinateWarnings, (route) => {
      const [lat, lon] = new URL(route.request().url()).pathname
        .split("/")
        .at(-2)!
        .split(",")
        .map(Number);
      return route.fulfill({
        json: {
          location: { lat, lon, country: "ES" },
          checkedAt: stamp(0),
          sources: [
            {
              issuer: "AEMET",
              state: "current",
              asOf: stamp(0),
              freshUntil: stamp(10),
            },
          ],
          warnings: [
            {
              id: "wind",
              issuer: "AEMET",
              event: "Strong coastal wind",
              severity,
              effectiveAt: stamp(-5),
              expiresAt: stamp(8),
            },
          ],
        },
      });
    });

    const colors = new Set<string>();
    for (severity of ["Yellow", "naranja", "Red", "Issuer-only level"]) {
      await page.goto("/loc?lat=40.4168&lon=-3.7038&from=link", {
        waitUntil: "commit",
      });
      const banner = page.getByRole("button", {
        name: new RegExp(`Strong coastal wind.*${severity}`),
      });
      await expect(banner).toBeVisible();
      colors.add(
        await banner.evaluate(
          (element) => getComputedStyle(element).borderInlineStartColor,
        ),
      );
      await banner.click();
      await expect(page.getByRole("dialog")).toContainText(severity);
      await page.keyboard.press("Escape");
      await expect(banner).toBeFocused();
    }
    expect(colors.size).toBe(4);
    await page.emulateMedia({ colorScheme: "dark", forcedColors: "active" });
    await expect(
      page.getByRole("button", {
        name: /Strong coastal wind.*Issuer-only level/,
      }),
    ).toBeVisible();
  });

  test("RX2-REV-04 WBGT uses the next 24h peak and the unrounded Celsius risk category @candidate", async ({
    page,
  }) => {
    await page.clock.install({ time: now });
    await weather(page, "JP", {
      hourlyDetails: [
        { at: stamp(60), wbgtC: 25 },
        { at: stamp(120), wbgtC: 28 },
        { at: stamp(1441), wbgtC: 34 },
      ],
    });
    await page.goto("/weather/tokyo/hourly");
    await expect(
      page.locator(".forecast-timed-evidence dd").filter({ hasText: "WBGT" }),
    ).toHaveText(/Peak.*82\.4°F.*Severe warning/i);
    await weather(page, "JP", {
      hourlyDetails: [{ at: stamp(60), wbgtC: 27.99 }],
    });
    await page.reload();
    // Display rounds to the same Fahrenheit value as 28°C, but the risk stays below the boundary.
    await expect(
      page.locator(".forecast-timed-evidence dd").filter({ hasText: "WBGT" }),
    ).toHaveText(/82\.4°F · Warning$/);
  });
});

test("RX2-REV-03 station circle follows Korean Air route and foreign Air dialog with keyboard and pointer @candidate", async ({
  page,
}) => {
  await weather(page, "JP", { airInfoList: demo.airInfoList });
  await page.goto("/weather/tokyo/hourly?from=link");
  let orb = page.locator(".air-summary .air-orb");
  await orb.press("Enter");
  await expect(page).toHaveURL("/air/tokyo?from=link");
  await page.goBack();
  await orb.click();
  await expect(page).toHaveURL("/air/tokyo?from=link");

  await page.addInitScript(() =>
    Object.defineProperty(navigator, "languages", { get: () => ["en-US"] }),
  );
  await page.goto("/weather/tokyo/hourly?from=link");
  orb = page.locator(".air-summary .air-orb");
  await orb.press("Space");
  await expect(page.getByRole("dialog", { name: "Air details" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(orb).toBeFocused();
  await orb.click();
  await expect(page.getByRole("dialog", { name: "Air details" })).toBeVisible();
  await expect(page).toHaveURL("/weather/tokyo/hourly?from=link");
});

test("RX2-REV-04 Korean WBGT risk labels use Japanese guideline cutoffs @candidate", async ({
  page,
}) => {
  await page.clock.install({ time: now });
  await weather(page, "JP", { hourlyDetails: [{ at: stamp(60), wbgtC: 31 }] });
  await page.goto("/weather/tokyo/hourly");
  await expect(
    page.locator(".forecast-timed-evidence dd").filter({ hasText: "WBGT" }),
  ).toHaveText(/최고 31°C · 위험$/);
});

test("C3 chart gust announces Bft and opens the exact reading", async ({ page }) => {
  await page.addInitScript((key) => {
    Object.defineProperty(navigator, "languages", { get: () => ["en-US"] });
    localStorage.setItem(key, JSON.stringify({ version: 1, places: [], settings: {
      units: { temperatureUnit: "C", windSpeedUnit: "bft", pressureUnit: "hPa", distanceUnit: "km",
        precipitationUnit: "mm", airUnit: "airnow" },
    } }));
  }, prefs);
  await page.clock.install({ time: now });
  await weather(page, "JP", {
    units: { ...demo.units, windSpeedUnit: "m/s", airUnit: "airnow" },
    hourly: [10, 11].map(time => ({ ...demo.thisTime[1], date: "20260415", time })),
    hourlyDetails: [{ at: stamp(30), windGustMps: 12 }],
  });
  await page.goto("/weather/tokyo/hourly");
  await page.getByRole("button", { name: "Show wind and humidity" }).click();
  const gust = page.getByRole("button", { name: /gust.*10:30 AM.*6 Bft/i });
  const marker = page.locator(".chart-gust-marker").filter({ hasText: /6 Bft/ });
  await expect(marker).toHaveText("6 Bft");
  await gust.click();
  await expect(page.getByRole("dialog")).toContainText("10:30 AM");
  await expect(page.getByRole("dialog")).toContainText("6 Bft");
  await page.keyboard.press("Escape");
  await expect(gust).toBeFocused();
});
