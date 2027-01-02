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
        ...raw, country: "ES", name: "Madrid", address: "Madrid, España", location: { lat: 40.417, long: -3.704 },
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
    ...raw, name: madrid.name, address: "Madrid, España", country: madrid.country, location: {lat: madrid.lat, long: madrid.lon},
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
      await expect(page.locator(".weather-page-head")).toContainText("Madrid, España");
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

for (const mode of ["desktop", "standalone"]) {
  test(`C7 saved Madrid stored preview stays unopened during held weather in ${mode}`, async ({page}, info) => {
    await page.addInitScript(({place, mode}) => {
      if (!sessionStorage.getItem("madrid-fixture-seeded")) {
        localStorage.setItem("tw.web.v1.preferences", JSON.stringify({version:1,places:[place],selectedId:place.id,settings:{}}));
        sessionStorage.setItem("madrid-fixture-seeded","true");
      }
      if (mode === "standalone") {
        const existing = window.matchMedia.bind(window);
        window.matchMedia = (query) => query === "(display-mode: standalone)"
          ? new Proxy(existing(query), {
            get(target,key) {
              if (key === "matches") return true;
              const field = Reflect.get(target,key,target);
              return typeof field === "function" ? field.bind(target) : field;
            },
          }) : existing(query);
      }
    }, {place:madrid,mode});
    let release!: () => void;
    const hold = new Promise<void>((resolve)=>{release=resolve;});
    const ledger:string[] = [];
    let held = false;
    await page.route(coord, async (route) => {
      const id = ledger.filter((event)=>event.startsWith("weather-start:")).length;
      ledger.push(`weather-start:${id}`);
      if (held) await hold;
      const raw = madridWeather(false);
      const requested = new URL(route.request().url()).searchParams.get("airUnit");
      await route.fulfill({json:{...raw,units:{...raw.units,airUnit:requested ?? raw.units.airUnit}}});
      ledger.push(`weather-sent:${id}`);
    });
    await page.route((url)=>url.pathname.endsWith("/air-forecast"),async(route)=>{
      ledger.push("air");
      await route.fulfill({status:503,json:{}});
    });
    const seed = "/loc?lat=40.417&lon=-3.704&name=Madrid&view=hourly&from=link";
    await page.goto(seed);
    await expect(page).toHaveURL(/\/weather\/s_[^/]+\/hourly/);
    await expect(page.locator(".temperature")).toBeVisible();
    const seedStarts = ledger.filter((event)=>event.startsWith("weather-start:")).length;
    held = true;
    await page.goto(madridLink);
    const dialog=page.getByRole("dialog");
    try {
      await expect.poll(()=>ledger.filter((event)=>event.startsWith("weather-start:")).length).toBeGreaterThan(seedStarts);
      await expect(page.locator(".temperature")).toBeVisible();
      await expect(dialog).toHaveCount(0, { timeout: 1000 });
      expect(ledger.filter((event)=>event.startsWith("weather-sent:")).length).toBe(seedStarts);
      expect(ledger.includes("air")).toBe(false);
      await info.attach("held-weather", {body: JSON.stringify({ledger,seedStarts}),contentType:"application/json"});
    } finally {
      release();
    }
    await expect(dialog.getByText(/unavailable/i)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    expect(ledger.includes("air")).toBe(false);
    await info.attach("settlement-weather", {body: JSON.stringify({ledger,seedStarts}),contentType:"application/json"});
  });
}

test.describe("C7 linked attribution", () => {
  test.use({ locale: "en-KR", timezoneId: "Asia/Seoul" });

  for (const firstView of ["hourly", "daily", "air"]) {
    test(`C7 ordinary Air and save after a shared ${firstView} arrival`, async ({ page }) => {
      await page.route(coord, (route) => route.fulfill({ json: madridWeather(false) }));
      await page.goto(`/loc?lat=40.417&lon=-3.704&name=Madrid&view=${firstView}&pollutant=pm25&from=link`);
      const tabs = page.locator(".view-tabs");
      const air = tabs.getByRole("button", { name: "Air quality" });
      const status = page.locator("[data-air-entry-status]");
      if (firstView === "air") {
        await expect(status).toHaveText("PM2.5 data is unavailable.");
        await tabs.getByRole("button", { name: "Hourly" }).click();
      }
      await expect(air).toBeVisible();
      await air.click();
      await expect(page).toHaveURL(/view=air/);
      await expect(page).toHaveURL(/from=link/);
      await expect(page.getByRole("heading", { name: "Madrid", exact: true })).toBeVisible();
      await expect(status).toHaveCount(0);
      const documentLoad = page.waitForRequest((req) => req.isNavigationRequest() && new URL(req.url()).pathname.startsWith("/air/"));
      await page.getByRole("button", { name: "Add to favorites" }).click();
      await documentLoad;
      await expect(page).toHaveURL(/\/air\/s_.*from=link/);
      await expect(air).toHaveAttribute("aria-pressed", "true");
      await expect(status).toHaveCount(0);
    });
  }
});

test("C7 dismissing a linked preview before save consumes the request", async ({ page }) => {
  await page.route(coord, (route) => {
    const raw = madridWeather(false);
    const airUnit = new URL(route.request().url()).searchParams.get("airUnit") ?? raw.units.airUnit;
    return route.fulfill({ json: { ...raw, units: { ...raw.units, airUnit } } });
  });
  await page.goto(madridLink);
  const dialog = page.getByRole("dialog", { name: "Air details" });
  await expect(dialog.getByText("PM2.5 data is unavailable.")).toBeVisible();
  const documentLoad = page.waitForRequest((request) =>
    request.isNavigationRequest() && new URL(request.url()).pathname.startsWith("/weather/"));
  // The modal owns the page while open, so save from the dedicated tab in the companion test.
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await page.getByRole("button", { name: "Add to favorites" }).click();
  await documentLoad;
  await expect(page).toHaveURL(/\/weather\/s_.*\/hourly\?from=link/);
  await expect(dialog).toHaveCount(0);
});

test.describe("C7 deliberate Air tab save and station evidence", () => {
  test.use({ locale: "en-KR", timezoneId: "America/Los_Angeles" });

  test("explicit same-place save keeps the requested metric and reload consumes it", async ({ page }) => {
    await page.route(coord, (route) => route.fulfill({ json: madridWeather(false) }));
    await page.goto(madridLink);
    const status = page.locator("[data-air-entry-status]");
    await expect(status).toHaveText("PM2.5 data is unavailable.");
    const documentLoad = page.waitForRequest((request) =>
      request.isNavigationRequest() && new URL(request.url()).pathname.startsWith("/air/"));
    await page.getByRole("button", { name: "Add to favorites" }).click();
    await documentLoad;
    await expect(page).toHaveURL(/\/air\/s_.*pollutant=pm25.*from=link|\/air\/s_.*from=link.*pollutant=pm25/);
    await expect(status).toHaveText("PM2.5 data is unavailable.");
    await page.reload();
    await expect(page.getByRole("heading", { name: "Madrid", exact: true })).toBeVisible();
    await expect(status).toHaveCount(0);
  });

  test("the displayed station zero answers until the original last forecast instant", async ({ page }) => {
    const time = new Date("2027-01-02T11:16:00Z");
    await page.clock.install({ time });
    const point = "2027-01-02T12:17:23.250+01:00";
    const station = (name: string, value: number, date: string) => ({
      last: { stationName: name, attribution: "Madrid station fixture", dataTime: "2027-01-02T12:00:00+01:00" },
      pollutants: { pm25: { hourly: [{ date, pubDate: "2027-01-02T12:00:00+01:00", val: value }] } },
    });
    const events: string[] = [];
    await page.route(coord, (route) => {
      events.push("weather");
      return route.fulfill({ json: { ...madridWeather(false), airInfoList: [
        station("Madrid future zero", 0, point),
        station("Madrid elapsed model", 11, "2027-01-02T12:15:00+01:00"),
      ] } });
    });
    await page.route((url) => url.pathname.endsWith("/air-forecast"), (route) => {
      events.push("air");
      return route.fulfill({ status: 503, json: {} });
    });
    await page.goto(madridLink);
    const status = page.locator("[data-air-entry-status]");
    const picker = page.locator(".station-select select");
    await expect(picker).toHaveValue("0");
    // Rendering and request setup use the running clock. Pause only the settled view.
    const settledAt = await page.evaluate(() => Date.now());
    await page.clock.pauseAt(settledAt + 1000);
    await expect(page.locator(`.bar-chart [title^="${point} 0"]`)).toBeVisible();
    await expect(status).toHaveCount(0);
    await picker.selectOption("1");
    await expect(status).toHaveText("PM2.5 data is unavailable.");
    await picker.selectOption("0");
    await expect(status).toHaveCount(0);
    const baseline = [...events];

    const untilPoint = Date.parse(point) - await page.evaluate(() => Date.now());
    await page.clock.runFor(untilPoint - 1);
    await expect(status).toHaveCount(0);
    await page.clock.runFor(1);
    await expect(status).toHaveCount(0);
    await page.clock.runFor(1);
    await expect(status).toHaveText("PM2.5 data is unavailable.");
    expect(events).toEqual(baseline);
  });
});

test.describe("explicit AQI grades in Korean", () => {
  test.use({ locale: "ko-KR", timezoneId: "Asia/Seoul" });

  for (const standard of ["airkorea", "airkorea_who", "airnow", "aqicn"]) {
    test(`explicit AQI shows the selected valid ${standard} grade at narrow width`, async ({ page }) => {
      await page.setViewportSize({ width: 360, height: 780 });
      const six = standard === "airnow" || standard === "aqicn";
      await page.addInitScript((units) => {
        localStorage.setItem("tw.web.v1.preferences", JSON.stringify({
          version: 1, places: [], settings: { units, userUnits: ["airUnit"] },
        }));
      }, { ...weather.units, airUnit: standard });
      const events: string[] = [];
      const samples = [
        { aqiGrade: 3, aqiStr: "-", aqiValue: -100 },
        { aqiGrade: 4, aqiStr: "   " },
        { aqiGrade: 5 },
        { aqiGrade: 6, aqiStr: "" },
        { aqiGrade: 7, aqiStr: "Invalid grade" },
        { aqiGrade: 3.5, aqiStr: "Fractional grade" },
        { aqiGrade: 0, aqiStr: "Invalid zero grade" },
        { aqiGrade: -1, aqiValue: 0 },
      ];
      await page.route(coord, (route) => {
        const requested = new URL(route.request().url()).searchParams.get("airUnit");
        events.push(requested ?? "missing standard");
        const raw = madridWeather(false);
        return route.fulfill({ json: {
          ...raw,
          units: { ...raw.units, airUnit: standard },
          airInfoList: samples.map((sample, index) => ({
            last: { stationName: `Madrid ${index}`, dataTime: new Date().toISOString(), source: standard, ...sample },
          })),
        } });
      });
      await page.route(url => url.pathname.endsWith("/air-forecast"), (route) => {
        events.push("air");
        return route.fulfill({ status: 503, json: {} });
      });
      await page.goto(madridLink.replace("pollutant=pm25", "pollutant=aqi"));
      const picker = page.locator(".station-select select");
      const heading = page.locator(".air-detail-main h2");
      const status = page.locator("[data-air-entry-status]");
      await expect(picker).toHaveValue("0");
      expect(events).toEqual([standard]);

      const labels = six
        ? ["민감군주의", "나쁨", "매우나쁨", "위험"]
        : ["나쁨", "매우나쁨"];
      for (const [index, label] of labels.entries()) {
        await picker.selectOption(String(index));
        await expect(heading).toHaveText(label);
        await expect(status).toHaveCount(0);
        const orb = page.locator(".air-detail-main .air-orb");
        await expect(orb).toContainText(label);
        expect(await orb.evaluate(node => node.scrollHeight <= node.clientHeight + 1)).toBe(true);
      }
      for (let index = labels.length; index < samples.length - 1; index++) {
        await picker.selectOption(String(index));
        await expect(status).toHaveAttribute("data-air-entry-status", "unavailable");
        await expect(heading).not.toHaveText(/나쁨|위험|Invalid|Fractional/);
      }
      await picker.selectOption(String(samples.length - 1));
      await expect(page.locator(".air-detail-main strong")).toHaveText("0");
      await expect(status).toHaveCount(0);
      expect(events).toEqual([standard]);
    });
  }
});
