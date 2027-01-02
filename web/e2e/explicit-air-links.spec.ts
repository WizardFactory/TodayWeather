import { test, expect } from "./fixtures";
import weather from "../src/demo/weather.json" with { type: "json" };

for (const mode of ["browser", "standalone"]) {
  test(`Madrid explicit PM2.5 waits for applicable Air in ${mode}`, async ({ page, context }) => {
    context.setDefaultTimeout(10000);
    await page.addInitScript((display) => {
      if (display !== "standalone") return;
      const original = window.matchMedia.bind(window);
      window.matchMedia = (query) => query === "(display-mode: standalone)"
        ? new Proxy(original(query), {
            get(target, key) {
              if (key === "matches") return true;
              const value = Reflect.get(target, key, target);
              return typeof value === "function" ? value.bind(target) : value;
            },
          })
        : original(query);
    }, mode);
    const events: string[] = [];
    let release!: () => void;
    const hold = new Promise<void>((resolve) => { release = resolve; });
    const coordinate = "https://todayweather.wizardfactory.net/weather/v000903/coord/**";
    const inlet = "/loc?lat=40.417&lon=-3.704&name=Madrid&view=air&pollutant=pm25&from=link";
    await page.route(coordinate, (route) => {
      events.push("weather");
      const { airInfoList: _air, ...raw } = structuredClone(weather);
      const units = new URL(route.request().url()).searchParams.get("airUnit");
      return route.fulfill({ json: {
        ...raw, country: "ES", name: "Madrid", location: { lat: 40.417, long: -3.704 },
        units: { ...raw.units, airUnit: units ?? raw.units.airUnit },
        thisTime: raw.thisTime.map(({ arpltn: _a, summaryAir: _s, ...point }) => point),
        airForecastAvailable: true, timezone: { timezoneId: "Europe/Madrid" },
      } });
    });
    await page.route((url) => url.pathname.endsWith("/air-forecast"), async (route) => {
      events.push("air-start");
      await hold;
      const time = Date.now();
      await route.fulfill({ json: { source: "openweather", attribution: "Madrid fixture model",
        retrievedAt: new Date(time).toISOString(),
        rows: [{ at: new Date(time + 3600000).toISOString(), indexes: { owm: 4 }, pollutants: { pm25: 36 } }],
      } });
      events.push("air-finish");
    });
    await page.goto(inlet);
    const destination = page.getByRole("dialog");
    try {
      await expect.poll(() => events).toEqual(["weather", "weather", "air-start"]);
      await expect(destination).toBeVisible();
      await expect.soft(destination.locator(".empty-state")).toHaveCount(0, { timeout: 1000 });
      await expect(destination.locator("[data-air-entry-status]")).toHaveText("Loading PM2.5 data…");
    } finally {
      release();
    }
    await expect(destination.getByText(/Madrid fixture model/)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(destination).toHaveCount(0);
    expect(events).toEqual(["weather", "weather", "air-start", "air-finish"]);
  });
}

test.use({ locale: "en-US" });

const madrid = {
  id: "p_40.417_-3.704", lat: 40.417, lon: -3.704, name: "Madrid", country: "ES", address: "",
};
const madridLink = "/loc?lat=40.417&lon=-3.704&name=Madrid&view=air&pollutant=pm25&from=link";
const coord = "https://todayweather.wizardfactory.net/weather/v000903/coord/**";

function madridWeather(withFeed: boolean) {
  const { airInfoList: _air, ...raw } = structuredClone(weather);
  return {
    ...raw, name: madrid.name, country: madrid.country, location: {lat: madrid.lat, long: madrid.lon},
    thisTime: raw.thisTime.map(({ arpltn: _a, summaryAir: _s, ...point }) => point),
    timezone: { timezoneId: "Europe/Madrid" }, airForecastAvailable: withFeed,
  };
}

test("saved Madrid keeps explicit Air through canonicalization and consumes it on close and reload", async ({ page }, info) => {
  const events: string[] = [];
  await page.addInitScript((place) => {
    if (!sessionStorage.getItem("madrid-fixture-seeded")) {
      localStorage.setItem("tw.web.v1.preferences", JSON.stringify({ version: 1, places: [place], selectedId: place.id, settings: {} }));
      sessionStorage.setItem("madrid-fixture-seeded", "true");
    }
  }, madrid);
  await page.route(coord, (route) => {
    events.push("weather");
    return route.fulfill({ json: madridWeather(false) });
  });
  await page.route((url) => url.pathname.endsWith("/air-forecast"), (route) => {
    events.push("air");
    return route.fulfill({ json: {} });
  });
  await page.goto(madridLink);
  await expect(page).toHaveURL(/\/weather\/s_[^/]+\/hourly\?from=link$/);
  await expect(page.getByRole("heading", {name: "Madrid", exact: true})).toBeVisible();
  const dialog = page.getByRole("dialog");
  const status = dialog.locator("[data-air-entry-status]");
  await expect(status).toHaveText("PM2.5 data is unavailable.");
  await page.screenshot({ path: info.outputPath("madrid-pm25-unavailable.png") });
  expect(events).toEqual(["weather", "weather"]);
  const beforeClose = [...events];
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(page.locator("#main-content")).toBeFocused();
  expect(events).toEqual(beforeClose);
  await page.reload();
  await expect(page.getByRole("heading", {name: "Madrid", exact: true})).toBeVisible();
  await expect(dialog).toHaveCount(0);
  await page.goto(madridLink);
  await expect(status).toHaveText("PM2.5 data is unavailable.");
  expect(events.every((event) => event === "weather")).toBe(true);
});

test.describe("Korean device region", () => {
  test.use({ locale: "ko-KR", timezoneId: "Asia/Seoul" });
  test("Madrid explicit PM2.5 remains in the Air tab during loading and settles in place", async ({ page }, info) => {
    const events: string[] = [];
    let release!: () => void;
    const hold = new Promise<void>((resolve) => { release = resolve; });
    await page.route(coord, (route) => {
      events.push("weather");
      return route.fulfill({ json: madridWeather(true) });
    });
    await page.route((url) => url.pathname.endsWith("/air-forecast"), async (route) => {
      events.push("air-start");
      await hold;
      await route.fulfill({ status: 503, json: {} });
      events.push("air-finish");
    });
    await page.goto(madridLink);
    const status = page.locator("[data-air-entry-status]");
    try {
      await expect(status).toHaveAttribute("data-air-entry-status", "loading");
      await expect(status).toContainText(/PM2\.5|초미세먼지/);
      expect(events).toEqual(["weather", "air-start"]);
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await page.screenshot({ path: info.outputPath("madrid-kr-pm25-loading.png") });
    } finally {
      release();
    }
    await expect(status).toHaveAttribute("data-air-entry-status", "unavailable");
    await expect(page.locator(".view-tabs [aria-pressed=true]")).toHaveCount(1);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(events).toEqual(["weather", "air-start", "air-finish"]);
  });
});
