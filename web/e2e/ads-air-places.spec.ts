/**
 * #3277 WA-5, fixture ads build, the `air` and `places` slots (spec "Verification"): EL-2, EL-3, EL-7; RQ-4 for
 * pollutant and station changes; RQ-9 for search on saved places; RQ-6 per placement and theme; LY-7 and LY-8. Runs
 * in the ads project of playwright.config.ts, like `ads-weather.spec.ts`.
 */
import type { Page } from "@playwright/test";
import { PLACES } from "@todayweather/core";
import { test, expect, type Stub } from "./ads-stub";
import fixture from "./ads-fixture.json" with { type: "json" };
import weather from "../src/demo/weather.json" with { type: "json" };

// Every case here can load the ad script; see ads-weather.spec.ts (CI-3296-1).
test.use({ serviceWorkers: "block" });

const PREFS = "tw.web.v1.preferences";
const DISPLAY = "tw.web.v1.display";
const API = "https://todayweather.wizardfactory.net";
const seoul = PLACES.find((p) => p.id === "seoul")!;
const busan = PLACES.find((p) => p.id === "busan")!;

type Placement = "air" | "places";
const slot = (page: Page, placement: Placement) => page.locator(`.ad-slot[data-ad-placement="${placement}"]`);
const ins = (page: Page, placement: Placement) => slot(page, placement).locator("ins.adsbygoogle");
/** Seeds the preferences once (a later document keeps what the app stored). */
async function seed(page: Page, places: object[], selectedId: string | null = null) {
  await page.context().addInitScript(
    ([key, value]) => {
      if (localStorage.getItem(key) === null) localStorage.setItem(key, value);
    },
    [PREFS, JSON.stringify({ version: 1, places, selectedId })] as const,
  );
}
/** Answers weather requests with the demo response changed by `edit` (air stations, hourly values). */
async function weatherWith(page: Page, edit: (raw: any) => void) {
  await page.route(API + "/weather/**", (route) => {
    const [lat, lon] = new URL(route.request().url()).pathname.split("/").at(-1)!.split(",").map(Number);
    const raw: any = { ...structuredClone(weather), name: "서울", country: "KR", address: "", location: { lat, long: lon } };
    edit(raw);
    return route.fulfill({ json: raw });
  });
}
async function openAir(page: Page, path = "/air/seoul") {
  await page.goto(path);
  await expect(page.getByRole("heading", { name: "대기질 관측", exact: true })).toBeVisible();
}
async function openPlaces(page: Page) {
  await page.goto("/locations");
  await expect(page.locator(".location-card").first()).toBeVisible();
}
const scrollTo = (page: Page, placement: Placement) =>
  slot(page, placement).evaluate((el) => el.scrollIntoView({ block: "center" }));
/** Waits for the visit's request and the fill. */
async function filled(page: Page, stub: Stub, placement: Placement, pushes = 1) {
  await scrollTo(page, placement);
  await expect.poll(() => stub.pushes().length).toBe(pushes);
  await expect(slot(page, placement)).toHaveClass(/filled/);
}
const settle = (page: Page) => page.waitForTimeout(500);
const mark = (page: Page, placement: Placement) =>
  ins(page, placement).evaluate((el) => el.setAttribute("data-test-mark", "first"));
async function openSettings(page: Page) {
  await page.getByRole("link", { name: "설정" }).first().click();
  await expect(page.getByRole("heading", { name: "설정", level: 1 })).toBeVisible();
}
/** The hourly pollutant panel: the section after the air detail panel. */
const HOURLY = ".air-detail + section.panel";

test.describe("air slot", () => {
  test.use({ viewport: { width: 1280, height: 400 } });

  test("EL-2 RQ-1 RQ-3: after the hourly pollutant panel, one script and one request at /air/<place>", async ({
    page,
    stub,
  }) => {
    await openAir(page);
    await expect(slot(page, "air")).toHaveCount(1);
    expect(
      await slot(page, "air").evaluate((el) => [
        el.previousElementSibling?.matches(".air-detail + section.panel"),
        !!el.previousElementSibling?.querySelector(".bar-chart"),
        el.nextElementSibling?.classList.contains("data-footer"),
      ]),
    ).toEqual([true, true, true]);
    await filled(page, stub, "air");
    expect(stub.scriptRequests.map((r) => r.address)).toEqual(["/air/seoul"]);
    expect(stub.pushes().map((p) => p.address)).toEqual(["/air/seoul"]);
    // One slot on the page: the weather placement is not on the air view.
    await expect(page.locator(".ad-slot")).toHaveCount(1);
  });

  test("EL-2: the slot also follows the panel when only its hourly chart is empty", async ({ page, stub }) => {
    await weatherWith(page, (raw) => {
      for (const p of Object.values<any>(raw.airInfoList[0].pollutants)) p.hourly = [];
    });
    await openAir(page);
    await expect(page.locator(HOURLY).getByText("시간별 대기질 자료가 없습니다")).toBeVisible();
    await expect(slot(page, "air")).toHaveCount(1);
    expect(await slot(page, "air").evaluate((el) => el.previousElementSibling?.matches(".air-detail + section.panel"))).toBe(true);
    await filled(page, stub, "air");
  });

  test("EL-7: no air data at all shows the empty state with no slot and no script", async ({ page, stub }) => {
    await weatherWith(page, (raw) => {
      raw.airInfoList = [];
    });
    await page.goto("/air/seoul");
    await expect(page.getByText("대기질 관측 자료가 없습니다")).toBeVisible();
    await settle(page);
    await expect(page.locator(".ad-slot")).toHaveCount(0);
    expect(stub.scriptRequests).toEqual([]);
    expect(stub.events).toEqual([]);
  });

  test("RQ-4: pollutant and station changes make no new request; the slot and its ad stay", async ({ page, stub }) => {
    await weatherWith(page, (raw) => {
      const [first] = raw.airInfoList;
      raw.airInfoList = [first, { ...structuredClone(first), last: { ...first.last, stationName: "중구 (가상 관측소)" } }];
    });
    await openAir(page);
    await filled(page, stub, "air");
    await mark(page, "air");
    // Pollutant by pointer and by keyboard: the address keeps an allowed `pollutant`.
    await page.getByRole("radio", { name: /^초미세먼지/ }).click();
    await expect(page).toHaveURL(/\/air\/seoul\?pollutant=pm25$/);
    // The address changes a moment before the selection; the arrow moves from the selected pollutant.
    await page.getByRole("radio", { name: /^초미세먼지/, checked: true }).press("ArrowRight");
    await expect(page).toHaveURL(/\/air\/seoul\?pollutant=pm10$/);
    // Station.
    await page.getByLabel("관측소").selectOption({ index: 1 });
    await expect(page.getByLabel("관측소")).toHaveValue("1");
    await page.getByRole("radio", { name: /^통합대기지수/ }).click();
    await expect(page).toHaveURL(/\/air\/seoul$/);
    await page.getByLabel("관측소").selectOption({ index: 0 });
    await scrollTo(page, "air");
    await settle(page);
    expect(stub.pushes()).toHaveLength(1);
    expect(stub.scriptRequests).toHaveLength(1);
    await expect(ins(page, "air")).toHaveAttribute("data-test-mark", "first");
    await expect(slot(page, "air")).toHaveClass(/filled/);
  });

  test("RQ-4: an air page opened with a pollutant is one visit with its other pollutants", async ({ page, stub }) => {
    await openAir(page, "/air/seoul?pollutant=o3");
    await filled(page, stub, "air");
    expect(stub.pushes()[0].address).toBe("/air/seoul?pollutant=o3");
    await page.getByRole("radio", { name: /^통합대기지수/ }).click();
    await expect(page).toHaveURL(/\/air\/seoul$/);
    await settle(page);
    expect(stub.pushes()).toHaveLength(1);
  });
});

test.describe("places slot", () => {
  test.use({ viewport: { width: 1280, height: 400 } });

  test("EL-3 RQ-1 RQ-3: below the last saved place, one script and one request at /locations", async ({
    page,
    stub,
  }) => {
    await seed(page, [seoul, busan], "seoul");
    await openPlaces(page);
    await expect(slot(page, "places")).toHaveCount(1);
    expect(
      await slot(page, "places").evaluate((el) => {
        const cards = document.querySelectorAll(".location-card");
        const last = cards[cards.length - 1];
        return [
          el.previousElementSibling?.classList.contains("location-grid"),
          !!(last.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING),
          el.getBoundingClientRect().top >= last.getBoundingClientRect().bottom,
        ];
      }),
    ).toEqual([true, true, true]);
    await filled(page, stub, "places");
    expect(stub.scriptRequests.map((r) => r.address)).toEqual(["/locations"]);
    expect(stub.pushes().map((p) => p.address)).toEqual(["/locations"]);
  });

  test("EL-3 EL-7: without a saved place there is no slot and no script", async ({ page, stub }) => {
    await seed(page, []);
    await page.goto("/locations");
    await expect(page.getByText("저장한 지역이 없습니다")).toBeVisible();
    await settle(page);
    await expect(page.locator(".ad-slot")).toHaveCount(0);
    expect(stub.scriptRequests).toEqual([]);
  });

  test("EL-6: the start page's embedded list has no slot", async ({ page, stub }) => {
    await seed(page, [seoul, busan], "seoul");
    await page.goto("/start");
    await expect(page.getByRole("textbox", { name: "지역 검색" })).toBeVisible();
    await settle(page);
    await expect(page.locator(".ad-slot")).toHaveCount(0);
    expect(stub.scriptRequests).toEqual([]);
  });

  test("RQ-9 EL-7: search text removes the slot and its ad; clearing the field does not create it again in the visit", async ({
    page,
    stub,
  }) => {
    await seed(page, [seoul, busan], "seoul");
    await openPlaces(page);
    await filled(page, stub, "places");
    const search = page.getByRole("textbox", { name: "지역 검색" });
    await search.fill("부산");
    await expect(slot(page, "places")).toHaveCount(0);
    await page.getByRole("button", { name: "검색 지우기" }).click();
    await expect(search).toHaveValue("");
    await settle(page);
    await expect(slot(page, "places")).toHaveCount(0);
    // Typing and deleting by keyboard is the same visit.
    await search.fill(" ");
    await search.fill("");
    await settle(page);
    await expect(slot(page, "places")).toHaveCount(0);
    expect(stub.pushes()).toHaveLength(1);
    // The next visit decides for itself.
    await openSettings(page);
    await page.goBack();
    await expect(page.locator(".location-card").first()).toBeVisible();
    await filled(page, stub, "places", 2);
  });

  test("RQ-10 EL-7: search text before the first request, then a cleared field, creates the slot; one request", async ({
    page,
    stub,
  }) => {
    stub.hold();
    await seed(page, [seoul, busan], "seoul");
    await openPlaces(page);
    await expect.poll(() => stub.scriptRequests.length).toBe(1);
    const search = page.getByRole("textbox", { name: "지역 검색" });
    await search.fill("서");
    await expect(slot(page, "places")).toHaveCount(0);
    await search.fill("");
    await expect(slot(page, "places")).toHaveCount(1);
    stub.release();
    await filled(page, stub, "places");
    await settle(page);
    expect(stub.pushes()).toHaveLength(1);
  });

  test("RQ-9: deleting the last saved place after the request removes the slot for the visit", async ({ page, stub }) => {
    await seed(page, [seoul], "seoul");
    await openPlaces(page);
    await filled(page, stub, "places");
    await page.getByRole("button", { name: "서울 삭제" }).click();
    await expect(page.getByText("저장한 지역이 없습니다")).toBeVisible();
    await expect(slot(page, "places")).toHaveCount(0);
  });
});

test.describe("theme units (RQ-6)", () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  for (const placement of ["air", "places"] as const)
    for (const theme of ["light", "dark"] as const)
      test(`RQ-6 RQ-4: ${placement} in the ${theme} theme uses its ${theme} unit and keeps it when the theme changes`, async ({
        page,
        stub,
      }) => {
        await page.emulateMedia({ colorScheme: theme });
        await seed(page, [seoul, busan], "seoul");
        if (placement === "air") await openAir(page);
        else await openPlaces(page);
        await expect(page.locator("html")).toHaveAttribute("data-resolved-appearance", theme);
        await filled(page, stub, placement);
        const unit = fixture.units[placement][theme];
        expect(stub.pushes()[0].ins).toEqual({
          client: fixture.client,
          slot: unit.slot,
          layoutKey: unit.layoutKey,
          format: "fluid",
        });
        await mark(page, placement);
        const other = theme === "light" ? "dark" : "light";
        await page.emulateMedia({ colorScheme: other });
        await expect(page.locator("html")).toHaveAttribute("data-resolved-appearance", other);
        await settle(page);
        expect(stub.pushes()).toHaveLength(1);
        await expect(ins(page, placement)).toHaveAttribute("data-test-mark", "first");
        await expect(ins(page, placement)).toHaveAttribute("data-ad-slot", unit.slot);
      });
});

/** The slot's box and the boxes the layout cases compare it with. */
const layout = (page: Page, placement: Placement) =>
  page.evaluate((placement) => {
    const el = document.querySelector(`.ad-slot[data-ad-placement="${placement}"]`)!;
    const box = (e: Element) => {
      const r = e.getBoundingClientRect();
      return { left: r.left, width: r.width, top: r.top + scrollY, height: r.height };
    };
    const column = placement === "air" ? document.querySelector(".air-detail + section.panel")! : document.querySelector(".location-grid")!;
    const insEl = el.querySelector("ins")!;
    const creative = insEl.firstElementChild;
    const s = getComputedStyle(el);
    const c = creative ? getComputedStyle(creative) : null;
    return {
      slot: box(el),
      ins: box(insEl),
      column: box(column),
      main: box(document.querySelector("main")!),
      sidebar: getComputedStyle(document.querySelector(".sidebar")!).position,
      inside: c && {
        fontSize: c.fontSize,
        lineHeight: c.lineHeight,
        fontFamily: c.fontFamily,
        colorScheme: c.colorScheme,
        backgroundImage: s.backgroundImage,
        animation: s.animationName,
      },
    };
  }, placement);

test.describe("layout (LY-7, LY-8)", () => {
  test("LY-7 C1: in the desktop layout each slot has the width of the main column's panels", async ({ page, stub }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await seed(page, [seoul, busan], "seoul");
    await openAir(page);
    await filled(page, stub, "air");
    const air = await layout(page, "air");
    expect(air.sidebar).toBe("fixed");
    expect(air.slot.left).toBe(air.column.left);
    expect(air.slot.width).toBe(air.column.width);
    expect(air.ins.width).toBe(air.column.width);
    await page.getByRole("link", { name: "관심지역" }).first().click();
    await expect(page.locator(".location-card").first()).toBeVisible();
    await filled(page, stub, "places", 2);
    const places = await layout(page, "places");
    expect(places.slot.left).toBe(places.column.left);
    expect(places.slot.width).toBe(places.column.width);
    // Three cards per row on this width; the slot spans the row, not one card.
    const card = await page.locator(".location-card").first().boundingBox();
    expect(places.slot.width).toBeGreaterThan(2 * card!.width);
  });

  test("LY-8 C3: the text size, theme, sky backgrounds and motion do not apply inside the ad", async ({ page, stub }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await seed(page, [seoul, busan], "seoul");
    await openAir(page);
    await filled(page, stub, "air");
    const before = await layout(page, "air");
    await page.evaluate((display) => {
      localStorage.setItem(
        display,
        JSON.stringify({ version: 1, appearance: "dark", heroStyle: "sky", textScale: 1.3, chartExpanded: false, motion: true }),
      );
      dispatchEvent(new StorageEvent("storage", { key: display }));
    }, DISPLAY);
    await expect(page.locator("html")).toHaveAttribute("data-resolved-appearance", "dark");
    await expect(page.locator("html")).toHaveAttribute("data-motion", "true");
    const after = await layout(page, "air");
    // The page's own text grows; the ad's does not.
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).fontSize)).not.toBe("16px");
    expect(after.inside).toEqual(before.inside);
    expect(after.inside!.colorScheme).toBe("normal");
    expect(after.inside!.backgroundImage).toBe("none");
    expect(after.inside!.animation).toBe("none");
    // The ad's own box: its height is the creative's; its width stays the column's (LY-1, LY-7).
    expect(after.ins.height).toBe(before.ins.height);
    expect(after.ins.width).toBe(after.column.width);
    expect(stub.pushes()).toHaveLength(1);
  });
});

test.describe("RX-2 TB-4 international address eligibility", () => {
  test.use({ locale: "en-US" });
  test("AD-3 AD-9 EL-4 EL-6 RQ-8 shared Air redirects and nationwide routes load no ads @candidate", async ({ page, stub }) => {
    test.setTimeout(90_000);
    for (const [source, destination] of [
      ["/air/tokyo?from=link&pollutant=o3", "/weather/tokyo/hourly?from=link"],
      ["/loc?lat=35.69&lon=139.692&view=air&from=link", "/weather/tokyo/hourly?from=link"],
      ["/place/tokyo?view=air", "/weather/tokyo/hourly?from=link"],
      ["/nation/weather", "/nation/weather"],
      ["/nation/air", "/nation/air"],
      ["/warnings", "/warnings"],
    ]) {
      await page.goto(source, { waitUntil: "commit" });
      await expect(page).toHaveURL(destination);
      await expect(page.locator("main h1").first()).toBeVisible();
      await expect(page.locator("ins.adsbygoogle")).toHaveCount(0);
    }
    expect(stub.scriptRequests).toEqual([]);
    expect(stub.pushes()).toEqual([]);
  });

  test("clean Air redirect never mounts an air slot and the weather slot still awaits consent @candidate", async ({ page, stub }) => {
    stub.options.privacy = "pending";
    await page.goto("/air/tokyo");
    await expect(page).toHaveURL("/weather/tokyo/hourly");
    const weather = page.locator("[data-ad-placement='weather']");
    await expect(weather).toHaveCount(1);
    await weather.evaluate((element) => element.scrollIntoView());
    await expect.poll(() => stub.loads().length).toBe(1);
    await expect(slot(page, "air")).toHaveCount(0);
    expect(stub.pushes()).toEqual([]);
    expect(stub.scriptRequests.map((request) => request.address)).toEqual(["/weather/tokyo/hourly"]);
    await page.evaluate(() => (window as Window & { __answerAdConsent: () => void }).__answerAdConsent());
    await expect.poll(() => stub.pushes().map((push) => push.address)).toEqual(["/weather/tokyo/hourly"]);
  });
});
