import { readFileSync } from "node:fs";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { test, expect } from "./fixtures";
import type { Page } from "@playwright/test";
import weather from "../src/demo/weather.json" with { type: "json" };
import { addressKey } from "../src/address-key";
import { readDocument, templateCsp } from "../../scripts/web-csp.mjs";
import { DIST } from "./artifact";

// #3277 WA-3: coordinate-free addresses for saved coordinate places and the clean-document rule (spec AD-1 to AD-14).
// Every document records its own load (CODEX-3285-11): an init script appends the address it was loaded at to a
// per-tab log and gives the window an ID. A document load adds an entry; in-document navigation does not.

const PREFS = "tw.web.v1.preferences";
const SALT = "tw.web.v1.address-salt";
const API = "https://todayweather.wizardfactory.net";

const home = { id: "p_37.5_127.1", name: "우리 동네", lat: 37.5, lon: 127.1, address: "", country: "KR" };
const work = { id: "p_35.2_129.1", name: "회사", lat: 35.2, lon: 129.1, address: "", country: "KR" };
const seoul = { id: "seoul", name: "서울", lat: 37.567, lon: 126.978, address: "", country: "KR" };
const fullList = Array.from({ length: 30 }, (_, i) => ({
  id: `p_${10 + i}_10`,
  name: `장소 ${i}`,
  lat: 10 + i,
  lon: 10,
  address: "",
  country: "KR",
}));

test.beforeEach(async ({ page }) => {
  await page.context().addInitScript(() => {
    if (!location.protocol.startsWith("http")) return;
    (window as any).__docId = Math.random().toString(36).slice(2);
    const log = JSON.parse(sessionStorage.getItem("__loads") ?? "[]");
    log.push(location.pathname + location.search + location.hash);
    sessionStorage.setItem("__loads", JSON.stringify(log));
    // CODEX-3285-38: every in-document destination as well.
    for (const method of ["pushState", "replaceState"] as const) {
      const original = history[method];
      history[method] = function (this: History, ...args: Parameters<History["pushState"]>) {
        const url = args[2];
        if (url !== undefined && url !== null) {
          const to = new URL(String(url), location.href);
          const seen = JSON.parse(sessionStorage.getItem("__history") ?? "[]");
          seen.push(to.pathname + to.search + to.hash);
          sessionStorage.setItem("__history", JSON.stringify(seen));
        }
        return original.apply(this, args);
      };
    }
  });
});
/** Every address this tab's documents were loaded at or moved to in-document. */
const visited = (page: Page) =>
  page.evaluate(() => [
    ...(JSON.parse(sessionStorage.getItem("__loads") ?? "[]") as string[]),
    ...(JSON.parse(sessionStorage.getItem("__history") ?? "[]") as string[]),
  ]);

/** Seed the preferences once per test (a later reload or a second tab keeps what the app stored). */
async function seed(page: Page, places: object[], selectedId: string | null = null) {
  await page.context().addInitScript(
    ([key, value]) => {
      if (localStorage.getItem(key) === null) localStorage.setItem(key, value);
    },
    [PREFS, JSON.stringify({ version: 1, places, selectedId })] as const,
  );
}
const saltOf = (page: Page) => page.evaluate((k) => localStorage.getItem(k), SALT);
/** The address segment this browser derives for a saved place (AD-1). */
const segmentFor = async (page: Page, place: { id: string; current?: boolean }) =>
  `s_${addressKey((await saltOf(page))!, place)}`;
const savedIds = (page: Page) =>
  page.evaluate(
    (k) => (JSON.parse(localStorage.getItem(k) ?? "{}").places ?? []).map((p: { id: string }) => p.id),
    PREFS,
  );
/** The addresses at which this tab's documents were loaded, in order. */
const loads = (page: Page) =>
  page.evaluate(() => JSON.parse(sessionStorage.getItem("__loads") ?? "[]") as string[]);
const docId = (page: Page) => page.evaluate(() => (window as any).__docId as string);
const segmentOf = (page: Page) => new URL(page.url()).pathname.split("/")[2];
const failWrites = (page: Page, key: string) =>
  page.evaluate((key) => {
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k: string, v: string) {
      if (k === key) throw new DOMException("full", "QuotaExceededError");
      return set.call(this, k, v);
    };
  }, key);
const snapshotOwners = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<string[]>((resolve) => {
        const open = indexedDB.open("tw.web.v1.snapshots", 1);
        open.onupgradeneeded = () => open.result.createObjectStore("weather");
        open.onsuccess = () => {
          const req = open.result.transaction("weather").objectStore("weather").getAllKeys();
          req.onsuccess = () => {
            open.result.close();
            resolve(req.result.map((k) => JSON.parse(String(k))[0]));
          };
        };
      }),
  );

test("AD-5 AD-2 saved coordinate places get derived addresses at the first start and open at s_<key>", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.addInitScript(() => Object.defineProperty(navigator, "share", { value: undefined }));
  await seed(page, [home, { ...work, current: true }], home.id);
  await page.goto("/locations");
  // AD-5: one salt for the browser; place IDs and preferences unchanged; no key is stored anywhere.
  const salt = await saltOf(page);
  expect(salt).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(await savedIds(page)).toEqual([home.id, work.id]);
  const key = addressKey(salt!, home);
  const stored = await page.evaluate(() => JSON.stringify({ ...localStorage }));
  expect(stored).not.toContain(key);
  // AD-2: list, view tabs, air link, pollutant, notifications: all at s_<key>, all in one clean document.
  await page.locator(".location-card-main").filter({ hasText: home.name }).click();
  await expect(page).toHaveURL(new RegExp(`/weather/s_${key}/hourly$`));
  await page.getByRole("button", { name: "일별", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/weather/s_${key}/daily$`));
  await page.getByRole("button", { name: "미세먼지", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/air/s_${key}$`));
  await page.getByRole("radio", { name: /미세먼지/ }).filter({ hasText: /^미세먼지/ }).click();
  await expect(page).toHaveURL(new RegExp(`/air/s_${key}\\?pollutant=pm10$`));
  // AD-7: sharing builds the link from the stored place, never from the key.
  await page.getByRole("button", { name: "지역 공유" }).click();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toBe("https://link.todayweather.ai/loc?lat=37.5&lon=127.1&name=%EC%9A%B0%EB%A6%AC%20%EB%8F%99%EB%84%A4&view=air&pollutant=pm10");
  await page.getByRole("link", { name: "지역 알림 안내" }).click();
  await expect(page).toHaveURL(new RegExp(`/notifications/s_${key}$`));
  await page.getByRole("link", { name: "날씨 보기" }).click();
  await expect(page).toHaveURL(new RegExp(`/weather/s_${key}/hourly$`));
  expect(await loads(page)).toEqual(["/locations"]);
  // The current-location entry is addressed by HMAC(salt, "current") (AD-6).
  await page.goto("/locations");
  await expect(page.getByRole("link", { name: `${work.name} 알림 안내` })).toHaveAttribute(
    "href",
    `/notifications/s_${addressKey(salt!, { id: "any", current: true })}`,
  );
});

test("AD-9 same-kind moves, Back and Forward stay in the document", async ({ page }) => {
  await seed(page, [home], home.id);
  await page.goto("/locations");
  await page.locator(".location-card-main").filter({ hasText: home.name }).click();
  await expect(page).toHaveURL(/\/weather\/s_[a-z0-9]+\/hourly$/);
  await page.getByRole("button", { name: "일별", exact: true }).click();
  await page.goBack();
  await expect(page).toHaveURL(/\/weather\/s_[a-z0-9]+\/hourly$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/locations$/);
  await page.goForward();
  await expect(page).toHaveURL(/\/weather\/s_[a-z0-9]+\/hourly$/);
  expect(await loads(page)).toEqual(["/locations"]);
  // Not clean to not clean: a preview's view tabs stay in the preview's document.
  await page.goto("/loc?lat=1&lon=1&name=preview");
  await page.getByRole("button", { name: "일별", exact: true }).click();
  await expect(page).toHaveURL(/\/loc\?.*view=daily/);
  expect(await loads(page)).toEqual(["/locations", "/loc?lat=1&lon=1&name=preview"]);
});

test("AD-3 an old p_… address of a saved place moves to s_<key> by replacing the document", async ({ page }) => {
  await seed(page, [home], home.id);
  await page.goto(`/weather/${home.id}/daily`);
  await expect(page).toHaveURL(/\/weather\/s_[a-z0-9]{8,}\/daily$/);
  await expect(page.getByRole("heading", { name: home.name })).toBeVisible();
  const segment = segmentOf(page);
  expect(await loads(page)).toEqual([`/weather/${home.id}/daily`, `/weather/${segment}/daily`]);
  await page.goto(`/air/${home.id}?pollutant=pm25`);
  await expect(page).toHaveURL(new RegExp(`/air/${segment}\\?pollutant=pm25$`));
  expect((await loads(page)).slice(2)).toEqual([
    `/air/${home.id}?pollutant=pm25`,
    `/air/${segment}?pollutant=pm25`,
  ]);
  // Replaced, not added: Back skips the old address.
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`/weather/${segment}/daily$`));
  // An old link-arrival address keeps from=link, and the s_<key> address shows the saved place.
  await page.goto(`/weather/${home.id}/overview?from=link`);
  await expect(page).toHaveURL(new RegExp(`/weather/${segment}/overview\\?from=link$`));
  await expect(page.getByRole("heading", { name: home.name })).toBeVisible();
  expect((await loads(page)).slice(-2)).toEqual([
    `/weather/${home.id}/overview?from=link`,
    `/weather/${segment}/overview?from=link`,
  ]);
});

test("AD-3 a /loc link landing on a saved place keeps the view, pollutant and from=link", async ({ page }) => {
  await seed(page, [home], home.id);
  await page.goto("/locations");
  await page.goto("/loc?lat=37.503&lon=127.098&view=air&pollutant=o3&from=link");
  await expect(page).toHaveURL(/\/air\/s_[a-z0-9]{8,}\?pollutant=o3&from=link$/);
  // The address names the saved place: the screen shows it although the arrival came from a link.
  await expect(page.getByRole("heading", { name: home.name })).toBeVisible();
  expect(await loads(page)).toEqual([
    "/locations",
    "/loc?lat=37.503&lon=127.098&view=air&pollutant=o3&from=link",
    `/air/${segmentOf(page)}?pollutant=o3&from=link`,
  ]);
  await page.goBack();
  await expect(page).toHaveURL(/\/locations$/);
});

test("CODEX-3285-5 an imported place with a catalog ID but another point opens as itself; a catalog link opens the city", async ({
  page,
}) => {
  // An imported favorite whose ID is a catalog ID but whose point is elsewhere: it is stored under its coordinate ID.
  await seed(page, [{ ...seoul, name: "Imported", lat: 44, lon: 21 }], "seoul");
  const linked = page.waitForRequest((r) => /\/weather\/v000903\/coord\/44,21$/.test(new URL(r.url()).pathname));
  await page.goto("/loc?lat=44&lon=21&from=link");
  await expect(page).toHaveURL(/\/weather\/s_[a-z2-7]{13}\/hourly\?from=link$/);
  await expect(page.getByRole("heading", { name: "Imported" })).toBeVisible();
  await linked;
  expect(segmentOf(page)).toBe(await segmentFor(page, { id: "p_44_21" }));
  expect(await savedIds(page)).toEqual(["p_44_21"]);
  // A public catalog link opens the catalog city.
  const tab = await page.context().newPage();
  const requested: string[] = [];
  tab.on("request", (r) => {
    if (r.url().includes("/weather/v000903/coord/")) requested.push(new URL(r.url()).pathname);
  });
  await tab.goto("/weather/seoul/hourly?from=link");
  await expect(tab.getByRole("heading", { name: "서울", exact: true })).toBeVisible();
  await expect.poll(() => requested).toEqual(["/weather/v000903/coord/37.567,126.978"]);
  await tab.close();
});

test.describe("without a service worker, so the test sees the navigation request", () => {
  test.use({ serviceWorkers: "block" });
  const imported = { ...seoul, name: "Imported", lat: 44, lon: 21 };
  const coordinateRequests = (page: Page) => {
    const requested: string[] = [];
    page.on("request", (r) => {
      if (r.url().includes("/weather/v000903/coord/")) requested.push(new URL(r.url()).pathname);
    });
    return requested;
  };

  test("CODEX-3285-16 a cancelled navigation's hand-over never decides which place a later visit opens", async ({
    page,
  }) => {
    await seed(page, [imported], "seoul");
    // The /loc landing's document replacement is aborted, so no document consumes its hand-over.
    let aborted!: () => void;
    const abort = new Promise<void>((resolve) => (aborted = resolve));
    const landing = (url: URL) => url.pathname.startsWith("/weather/");
    await page.route(landing, async (route) => {
      await route.abort();
      aborted();
    });
    await page.goto("/loc?lat=44&lon=21&from=link");
    await abort;
    await page.unroute(landing);
    // The browser shows its error page for the aborted load.
    await expect.poll(() => page.url()).toContain("chrome-error://");
    // At once, the public catalog address is opened directly: it opens the catalog city.
    const requested = coordinateRequests(page);
    await page.goto("/weather/seoul/hourly?from=link");
    await expect(page.locator(".temperature")).toBeVisible();
    expect(requested).toEqual(["/weather/v000903/coord/37.567,126.978"]);
    expect(await page.evaluate(() => sessionStorage.getItem("tw.web.v1.navigation"))).toBeNull();
  });

  test("CODEX-3285-21 a /loc landing that takes longer than the hand-over window still opens the saved place", async ({
    page,
  }) => {
    test.slow();
    await seed(page, [imported], "seoul");
    const landing = (url: URL) => url.pathname.startsWith("/weather/");
    await page.route(landing, async (route) => {
      await new Promise((r) => setTimeout(r, 10_500));
      await route.continue();
    });
    const requested = coordinateRequests(page);
    await page.goto("/loc?lat=44&lon=21&from=link");
    await expect(page).toHaveURL(/\/weather\/s_[a-z2-7]{13}\/hourly\?from=link$/, { timeout: 20_000 });
    await expect(page.getByRole("heading", { name: "Imported" })).toBeVisible();
    await expect.poll(() => requested).toEqual(["/weather/v000903/coord/44,21"]);
  });
});

test("AD-3 a saved preview replaces the preview document", async ({ page }) => {
  await page.goto("/locations");
  await page.goto("/loc?lat=1.25&lon=2.5&name=%EB%AF%B8%EB%A6%AC%EB%B3%B4%EA%B8%B0&view=daily&from=link");
  await page.getByRole("button", { name: "즐겨찾기 추가" }).click();
  await expect(page).toHaveURL(/\/weather\/s_[a-z0-9]{8,}\/daily\?from=link$/);
  await expect(page.getByRole("heading", { name: "미리보기" })).toBeVisible();
  expect((await loads(page)).at(-1)).toBe(`/weather/${segmentOf(page)}/daily?from=link`);
  expect(segmentOf(page)).toBe(await segmentFor(page, { id: "p_1.25_2.5" }));
  await page.goBack();
  await expect(page).toHaveURL(/\/locations$/);
});

test("AD-4 AD-8 unsaved coordinate addresses stay; an unknown key shows the unknown-place state", async ({ page }) => {
  await page.goto("/weather/p_9.5_9.5/hourly");
  await expect(page.getByRole("heading", { name: "선택한 지역" })).toBeVisible();
  await expect(page).toHaveURL(/\/weather\/p_9\.5_9\.5\/hourly$/);
  // A well-formed key that no stored place derives (another browser's salt, or a deleted place).
  const foreign = `s_${addressKey("ZGVmZ2hpamtsbW5vcHFyc3R1dnd4eXp7fH1-f4CBgoM", home)}`;
  await page.goto(`/weather/${foreign}/hourly?from=link`);
  await expect(page.getByText("먼저 지역을 선택해 주세요")).toBeVisible();
  await page.goto("/air/s_abcdefgh23456");
  await expect(page.getByText("먼저 지역을 선택해 주세요")).toBeVisible();
  expect(await loads(page)).toHaveLength(3);
});

test("AD-9 an address with something extra loads a clean document on the next move", async ({ page }) => {
  await seed(page, [seoul], "seoul");
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/settings?center=37.55%2C126.98");
  await page.locator(".sidebar").getByRole("link", { name: "날씨", exact: true }).click();
  await expect(page).toHaveURL(/\/weather\/seoul\/hourly$/);
  await expect(page.getByRole("heading", { name: "서울" })).toBeVisible();
  // That document is clean: moving on stays in it.
  await page.locator(".sidebar").getByRole("link", { name: "관심지역", exact: true }).click();
  await expect(page).toHaveURL(/\/locations$/);
  expect(await loads(page)).toEqual(["/settings?center=37.55%2C126.98", "/weather/seoul/hourly"]);
});

test("CODEX-3285-8 an in-app move across kinds from the mobile menu focuses the page; a direct load does not", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/settings?center=37.55%2C126.98");
  await page.getByRole("button", { name: "메뉴 열기" }).click();
  await page.locator(".sidebar").getByRole("link", { name: "관심지역", exact: true }).click();
  await expect(page).toHaveURL(/\/locations$/);
  expect(await loads(page)).toEqual(["/settings?center=37.55%2C126.98", "/locations"]);
  await expect(page.locator("#main-content")).toBeFocused();
  await page.goto("/locations");
  await expect(page.getByRole("heading", { name: "관심지역", exact: true })).toBeVisible();
  await expect(page.locator("#main-content")).not.toBeFocused();
});

test("AD-9 CODEX-3285-7 a full list opens an address result unsaved in a new document with the notice; Back and Forward cross documents", async ({
  page,
}) => {
  await seed(page, fullList, "p_10_10");
  await page.goto("/locations");
  const clean = await docId(page);
  await page.getByLabel("지역 검색").fill("중구");
  await page.getByLabel("지역 검색").press("Enter");
  await expect(page).toHaveURL(/\/weather\/p_37\.567_126\.978\/hourly$/);
  await expect(page.getByRole("heading", { name: "서울" })).toBeVisible();
  // The new document shows that the place was not saved.
  await expect(page.locator(".toast")).toContainText("관심지역이 가득 차 저장하지 않고 표시합니다.");
  expect(await loads(page)).toEqual(["/locations", "/weather/p_37.567_126.978/hourly"]);
  expect(await savedIds(page)).toEqual(fullList.map((p) => p.id));
  const unclean = await docId(page);
  await page.goBack();
  await expect(page).toHaveURL(/\/locations$/);
  await expect(page.getByRole("heading", { name: "관심지역", exact: true })).toBeVisible();
  expect(await docId(page)).not.toBe(unclean);
  await page.goForward();
  await expect(page).toHaveURL(/\/weather\/p_37\.567_126\.978\/hourly$/);
  expect(await docId(page)).not.toBe(clean);
  // A reload is not an in-app move: the notice is not shown again.
  await page.reload();
  await expect(page.getByRole("heading", { name: "서울" })).toBeVisible();
  await expect(page.locator(".toast")).toHaveCount(0);
});

test("CODEX-3285-7 saving a preview with a full list keeps the preview and says so", async ({ page }) => {
  await seed(page, fullList, "p_10_10");
  await page.goto("/loc?lat=1&lon=1&name=preview");
  await page.getByRole("button", { name: "즐겨찾기 추가" }).click();
  await expect(page.locator(".toast")).toContainText("관심지역이 가득 차 저장하지 않고 표시합니다.");
  await expect(page).toHaveURL(/\/loc\?lat=1&lon=1&name=preview$/);
  expect(await savedIds(page)).toEqual(fullList.map((p) => p.id));
  expect(await loads(page)).toEqual(["/loc?lat=1&lon=1&name=preview"]);
});

test("CODEX-3285-4 the install help never puts a fragment in the address", async ({ page }) => {
  // A short window, so the install section starts below the top of the help page.
  await page.setViewportSize({ width: 1280, height: 360 });
  const install = page.getByRole("heading", { name: "홈 화면에 추가하기" });
  const scrolled = () => page.evaluate(() => scrollY > 0);
  await page.goto("/weather/seoul/hourly");
  await page.getByRole("button", { name: /설치 안내/ }).click();
  await expect(page).toHaveURL(/\/help$/);
  await expect(install).toBeInViewport();
  expect(await scrolled()).toBe(true);
  // On /help the button scrolls in place: no address change, no fragment event.
  await page.evaluate(() => {
    (window as any).__hashchanges = 0;
    addEventListener("hashchange", () => (window as any).__hashchanges++);
    scrollTo(0, 0);
  });
  await page.getByRole("button", { name: /설치 안내/ }).click();
  await expect(install).toBeInViewport();
  expect(await scrolled()).toBe(true);
  expect(page.url()).toMatch(/\/help$/);
  expect(await page.evaluate(() => (window as any).__hashchanges)).toBe(0);
  expect(await loads(page)).toEqual(["/weather/seoul/hourly"]);
  // From a document that is not clean, /help loads as a new document and still opens at the section.
  await page.goto("/settings?x=1");
  await page.getByRole("button", { name: /설치 안내/ }).click();
  await expect(page).toHaveURL(/\/help$/);
  await expect(install).toBeInViewport();
  expect(await scrolled()).toBe(true);
  expect((await loads(page)).slice(-2)).toEqual(["/settings?x=1", "/help"]);
});

test("AD-13 a fragment typed into a clean document's address loads it as a new document", async ({ page }) => {
  await page.goto("/weather/seoul/hourly");
  await expect(page.getByRole("heading", { name: "서울" })).toBeVisible();
  // Same as typing "#lat=37.55" after the address: the browser changes only the fragment of the open document.
  await page.evaluate(() => {
    location.hash = "lat=37.55";
  });
  await expect(page).toHaveURL(/\/weather\/seoul\/hourly#lat=37\.55$/);
  await expect
    .poll(() => loads(page).catch(() => []))
    .toEqual(["/weather/seoul/hourly", "/weather/seoul/hourly#lat=37.55"]);
  await expect(page.getByRole("heading", { name: "서울" })).toBeVisible();
  // In a document that is not clean, the fragment changes nothing.
  await page.evaluate(() => {
    location.hash = "x";
  });
  await expect(page).toHaveURL(/#x$/);
  await page.waitForTimeout(300);
  expect(await loads(page)).toHaveLength(2);
});

test("AD-12 two tabs starting together create one salt and show the same address", async ({ page, context }) => {
  await seed(page, [home]);
  const other = await context.newPage();
  await Promise.all([page.goto("/locations"), other.goto("/locations")]);
  const salt = await saltOf(page);
  expect(await saltOf(other)).toBe(salt);
  const href = `/notifications/${await segmentFor(page, home)}`;
  for (const tab of [page, other])
    await expect(tab.getByRole("link", { name: `${home.name} 알림 안내` })).toHaveAttribute("href", href);
  await other.close();
});

test("AD-12 a tab starting while another creates the salt waits for it and uses it", async ({ page, context }) => {
  await seed(page, [home]);
  await page.goto("/locations");
  // This tab removes the salt and creates it again inside the lock, slowly (a first start in progress).
  await page.evaluate(
    (key) =>
      new Promise<void>((acquired) => {
        localStorage.removeItem(key);
        void navigator.locks.request(key, async () => {
          acquired();
          await new Promise<void>((finish) => ((window as any).__finishSalt = finish));
          localStorage.setItem(key, "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8");
        });
      }),
    SALT,
  );
  const other = await context.newPage();
  await other.goto("/locations", { waitUntil: "commit" });
  await other.waitForTimeout(500);
  await expect(other.locator(".location-card")).toHaveCount(0);
  await page.evaluate(() => (window as any).__finishSalt());
  await expect(other.getByRole("link", { name: `${home.name} 알림 안내` })).toHaveAttribute(
    "href",
    `/notifications/s_${addressKey("AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8", home)}`,
  );
  expect(await saltOf(other)).toBe("AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8");
  await other.close();
});

test("AD-12 AD-8 a place deleted in one tab while the other shows its address", async ({ page, context }) => {
  await seed(page, [home, work], home.id);
  await page.goto(`/weather/${home.id}/hourly`);
  await expect(page).toHaveURL(/\/weather\/s_[a-z2-7]{13}\/hourly$/);
  await expect(page.getByRole("heading", { name: home.name })).toBeVisible();
  const other = await context.newPage();
  await other.goto("/locations");
  await other.getByRole("button", { name: `${home.name} 삭제` }).click();
  await expect(page.getByText("먼저 지역을 선택해 주세요")).toBeVisible();
  await other.close();
});

for (const reason of [
  "no Web Locks",
  "an unreadable salt",
  "a salt that cannot be written",
  "a stored salt that is not canonical",
] as const)
  test(`AD-12 with ${reason}, saved coordinate places keep their p_… addresses`, async ({ page }) => {
    await seed(page, [home], home.id);
    await page.context().addInitScript(
      ([reason, key]) => {
        if (reason === "no Web Locks")
          Object.defineProperty(Navigator.prototype, "locks", { get: () => undefined, configurable: true });
        const get = Storage.prototype.getItem,
          set = Storage.prototype.setItem;
        if (reason === "an unreadable salt")
          Storage.prototype.getItem = function (k: string) {
            if (k === key) throw new DOMException("denied", "SecurityError");
            return get.call(this, k);
          };
        if (reason === "a salt that cannot be written")
          Storage.prototype.setItem = function (k: string, v: string) {
            if (k === key) throw new DOMException("full", "QuotaExceededError");
            return set.call(this, k, v);
          };
      },
      [reason, SALT] as const,
    );
    if (reason === "an unreadable salt")
      await page.context().addInitScript((key) => localStorage.setItem(key, "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8"), SALT);
    // CODEX-3285-22: decodes to 31 bytes, so it is not a 43-character canonical salt.
    if (reason === "a stored salt that is not canonical")
      await page.context().addInitScript((key) => localStorage.setItem(key, "a".repeat(41)), SALT);
    await page.goto("/locations");
    await expect(page.getByRole("link", { name: `${home.name} 알림 안내` })).toHaveAttribute(
      "href",
      `/notifications/${home.id}`,
    );
    // A read failure never replaces the salt.
    if (reason === "an unreadable salt")
      expect(await page.evaluate((k) => Object.getOwnPropertyDescriptor(localStorage, k)?.value, SALT)).toBe(
        "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8",
      );
    if (reason === "a salt that cannot be written")
      expect(await page.evaluate((k) => Object.keys(localStorage).includes(k), SALT)).toBe(false);
    // An invalid stored value is never overwritten.
    if (reason === "a stored salt that is not canonical") expect(await saltOf(page)).toBe("a".repeat(41));
  });

test("CODEX-3285-23 two entries marked current each open their own point", async ({ page }) => {
  const first = { ...home, name: "첫째", current: true };
  const second = { ...work, name: "둘째", current: true };
  await seed(page, [first, second], first.id);
  await page.goto("/locations");
  const salt = (await saltOf(page))!;
  const hrefs = await Promise.all(
    [first, second].map((p) => page.getByRole("link", { name: `${p.name} 알림 안내` }).getAttribute("href")),
  );
  expect(hrefs).toEqual([
    `/notifications/s_${addressKey(salt, { id: first.id, current: true })}`,
    `/notifications/s_${addressKey(salt, { id: second.id })}`,
  ]);
  for (const [i, place] of [first, second].entries()) {
    await page.goto(`/weather/${hrefs[i]!.split("/")[2]}/hourly`);
    await expect(page.getByRole("heading", { name: place.name })).toBeVisible();
  }
});

test("AD-14 a preview save whose preferences write fails stays unsaved after a reload; a later save succeeds", async ({
  page,
}) => {
  await page.goto("/locations");
  await page.goto("/loc?lat=0.5&lon=0.25&name=%EC%A0%80%EC%9E%A5&view=daily");
  const save = page.getByRole("button", { name: "즐겨찾기 추가" });
  await expect(save).toBeVisible();
  await failWrites(page, PREFS);
  await save.click();
  await expect(page.getByText("브라우저 저장소를 사용할 수 없어")).toBeVisible();
  await expect(page).toHaveURL(/\/loc\?/);
  expect(await savedIds(page)).toEqual([]);
  // Reload: still a preview, nothing saved.
  await page.reload();
  await expect(save).toBeVisible();
  expect(await savedIds(page)).toEqual([]);
  // A later save succeeds and lands on the s_<key> address (AD-3); re-entry finds it.
  await save.click();
  await expect(page).toHaveURL(/\/weather\/s_[a-z2-7]{13}\/daily$/);
  const segment = segmentOf(page);
  expect(segment).toBe(await segmentFor(page, { id: "p_0.5_0.25" }));
  await expect(page.getByRole("heading", { name: "저장", exact: true })).toBeVisible();
  await page.goto("/loc?lat=0.5&lon=0.25&view=daily");
  await expect(page).toHaveURL(new RegExp(`/weather/${segment}/daily$`));
});

test("AD-7 AD-11 the backup has no key or salt, an imported place resolves, and clearing removes the salt", async ({
  page,
}) => {
  await seed(page, [home], home.id);
  await page.goto("/settings");
  const salt = (await saltOf(page))!;
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "내보내기" }).click();
  const backup = readFileSync(await (await download).path(), "utf8");
  expect(JSON.parse(backup).places.map((p: { id: string }) => p.id)).toEqual([home.id]);
  expect(backup).not.toContain(salt);
  expect(backup).not.toContain(addressKey(salt, home));
  expect(backup).not.toMatch(/s_[a-z2-7]{13}/);
  await page.locator('input[type="file"]').setInputFiles({
    name: "backup.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ version: 1, places: [home, work] })),
  });
  await page.getByRole("dialog").getByRole("button", { name: "확인", exact: true }).click();
  await expect(page.locator(".toast")).toContainText("가져왔습니다");
  await page.goto("/locations");
  await expect(page.getByRole("link", { name: `${work.name} 알림 안내` })).toHaveAttribute(
    "href",
    `/notifications/s_${addressKey(salt, work)}`,
  );
  await page.goto("/settings");
  await page.getByRole("button", { name: /데이터 삭제/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: "확인", exact: true }).click();
  await expect(page.locator(".toast")).toContainText("데이터를 삭제했습니다");
  // A new salt is created for the next places; the old one is gone.
  await expect.poll(() => saltOf(page)).not.toBe(salt);
  expect(await savedIds(page)).toEqual([]);
});

test("CODEX-3285-18 clearing that cannot remove the preferences says so and keeps showing what is stored", async ({
  page,
}) => {
  await seed(page, [home], home.id);
  await page.goto("/settings");
  const salt = await saltOf(page);
  await page.evaluate((key) => {
    const remove = Storage.prototype.removeItem;
    Storage.prototype.removeItem = function (k: string) {
      if (k === key) throw new DOMException("denied", "SecurityError");
      return remove.call(this, k);
    };
  }, PREFS);
  await page.getByRole("button", { name: /데이터 삭제/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: "확인", exact: true }).click();
  await expect(page.locator(".toast")).toContainText("모두 삭제하지 못했습니다");
  await expect(page.getByText("데이터를 삭제했습니다")).toHaveCount(0);
  // The screen and a restart show the place that is still stored.
  await page.locator(".sidebar").getByRole("button", { name: home.name }).waitFor();
  await page.reload();
  expect(await savedIds(page)).toEqual([home.id]);
  await expect(page.locator(".sidebar").getByRole("button", { name: home.name })).toBeVisible();
  // The salt was removed; the place keeps its ID and gets an address from the new salt.
  expect(await saltOf(page)).not.toBe(salt);
});

test("CODEX-3285-25 clearing when storage cannot be reached at all says so", async ({ page }) => {
  await seed(page, [home], home.id);
  await page.goto("/settings");
  await page.evaluate(() =>
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      get() {
        throw new DOMException("denied", "SecurityError");
      },
    }),
  );
  await page.getByRole("button", { name: /데이터 삭제/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: "확인", exact: true }).click();
  await expect(page.locator(".toast")).toContainText("모두 삭제하지 못했습니다");
  // The screen keeps what it showed: the place was not removed.
  await expect(page.locator(".sidebar").getByRole("button", { name: home.name })).toBeVisible();
});

test("CODEX-3285-26 a tab whose salt another tab removed stops using it and adopts only the new stored salt", async ({
  page,
  context,
}) => {
  await seed(page, [home], home.id);
  await page.goto("/locations");
  const old = (await saltOf(page))!;
  const link = page.getByRole("link", { name: `${home.name} 알림 안내` });
  await expect(link).toHaveAttribute("href", `/notifications/s_${addressKey(old, home)}`);
  // The other tab clears the data, but the preferences cannot be removed: the place stays, the salt goes.
  const other = await context.newPage();
  await other.goto("/settings");
  await other.evaluate((key) => {
    const remove = Storage.prototype.removeItem;
    Storage.prototype.removeItem = function (k: string) {
      if (k === key) throw new DOMException("denied", "SecurityError");
      return remove.call(this, k);
    };
  }, PREFS);
  await other.getByRole("button", { name: /데이터 삭제/ }).click();
  await other.getByRole("dialog").getByRole("button", { name: "확인", exact: true }).click();
  await expect(other.locator(".toast")).toContainText("모두 삭제하지 못했습니다");
  await expect.poll(() => saltOf(page)).not.toBe(old);
  const fresh = (await saltOf(page))!;
  // This tab follows the stored salt; the old one makes no address any more.
  await expect(link).toHaveAttribute("href", `/notifications/s_${addressKey(fresh, home)}`);
  await page.goto(`/weather/s_${addressKey(old, home)}/hourly`);
  await expect(page.getByText("먼저 지역을 선택해 주세요")).toBeVisible();
  await other.close();
});

for (const locks of [true, false])
  test(`CODEX-3285-6 an import whose preferences do not store keeps the list and the stored weather (${locks ? "Web Locks" : "no Web Locks"})`, async ({
    page,
  }) => {
    if (!locks)
      await page.context().addInitScript(() =>
        Object.defineProperty(Navigator.prototype, "locks", { get: () => undefined, configurable: true }),
      );
    await seed(page, [seoul], "seoul");
    await page.goto("/weather/seoul/hourly");
    await expect(page.locator(".temperature")).toBeVisible();
    await expect.poll(() => snapshotOwners(page)).toContain("seoul");
    await page.goto("/settings");
    await failWrites(page, PREFS);
    // A catalog-only backup needs no key.
    await page.locator('input[type="file"]').setInputFiles({
      name: "backup.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify({ version: 1, places: [{ ...seoul, id: "busan", name: "부산", lat: 35.179, lon: 129.076 }] })),
    });
    await page.getByRole("dialog").getByRole("button", { name: "확인", exact: true }).click();
    await expect(page.getByText("브라우저 저장소를 사용할 수 없어")).toBeVisible();
    await expect(page.getByText("관심지역과 설정을 가져왔습니다.")).toHaveCount(0);
    expect(await savedIds(page)).toEqual(["seoul"]);
    expect(await snapshotOwners(page)).toContain("seoul");
    await page.reload();
    expect(await savedIds(page)).toEqual(["seoul"]);
  });

/**
 * A copy of the build served by its own server, whose worker is the one from before this change: it does not answer
 * PLACE_KEYS. The callback gets a Korean browser context with the weather API stubbed.
 */
async function withOlderWorker(
  browser: import("@playwright/test").Browser,
  run: (origin: string, context: import("@playwright/test").BrowserContext) => Promise<void>,
) {
  const root = await mkdtemp(join(tmpdir(), "tw-old-worker-"));
  await cp(DIST, root, { recursive: true });
  const sw = await readFile(join(root, "sw.js"), "utf8");
  const old = sw
    .replace(/\n\s*\/\/ This worker's shell resolves[^\n]*\n[^\n]*PLACE_KEYS[^\n]*/, "")
    .replace(/\/\*\s*PLACE_KEYS_ANNOUNCE_START\s*\*\/[\s\S]*?\/\*\s*PLACE_KEYS_ANNOUNCE_END\s*\*\//, "");
  expect(old).not.toContain("PLACE_KEYS");
  await writeFile(join(root, "sw.js"), old);
  // The bridge header with this build's bootstrap hash, as the preview and update-flow.spec.ts send it (CODEX-3285-37).
  const csp: string = templateCsp("bridge", [
    readDocument(await readFile(join(root, "index.html"), "utf8")).bootstrapHash,
  ]);
  expect(csp).toContain("script-src");
  const types: Record<string, string> = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json",
    ".webmanifest": "application/manifest+json",
    ".png": "image/png",
    ".woff2": "font/woff2",
  };
  const server = createServer(async (req, res) => {
    const path = new URL(req.url!, "http://local").pathname;
    const file = path.startsWith("/assets/") || extname(path) ? path : "/index.html";
    try {
      const body = await readFile(join(root, file === "/" ? "/index.html" : file));
      res.setHeader("Content-Type", types[extname(file)] ?? "application/octet-stream");
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("Content-Security-Policy", csp);
      res.end(body);
    } catch {
      res.statusCode = 404;
      res.end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = "http://127.0.0.1:" + (server.address() as any).port;
  const context = await browser.newContext({ locale: "ko-KR" });
  await context.route(API + "/**", (r) => r.fulfill({ json: { ...weather, name: "선택한 지역" } }));
  try {
    await run(origin, context);
  } finally {
    await context.close();
    server.close();
    await rm(root, { recursive: true, force: true });
  }
}

test("CODEX-3285-9 with an older worker in control, an offline save keeps the p_… address the old shell can open", async ({
  browser,
}) => {
  await withOlderWorker(browser, async (origin, context) => {
    const page = await context.newPage();
    await page.goto(origin + "/locations");
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    // A page of this build, controlled by the older worker.
    await page.goto(origin + "/loc?lat=1.5&lon=2.5&name=old-worker&view=daily");
    await expect(page.getByRole("heading", { name: "old-worker" })).toBeVisible();
    expect(await page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
    const doc = await page.evaluate(() => ((window as any).__doc = 1));
    await context.setOffline(true);
    await page.getByRole("button", { name: "즐겨찾기 추가" }).click();
    // Saved, but opened at its p_… address in the same document: no load the old shell would answer.
    await expect(page).toHaveURL(new RegExp(`^${origin}/weather/p_1\\.5_2\\.5/daily$`));
    await expect(page.getByRole("heading", { name: "old-worker" })).toBeVisible();
    expect(await page.evaluate(() => (window as any).__doc)).toBe(doc);
    expect(await savedIds(page)).toEqual(["p_1.5_2.5"]);
  });
});

test("an older worker that never answers: a /loc landing gets the p_ address after the start's bound, without hanging", async ({
  browser,
}) => {
  await withOlderWorker(browser, async (origin, context) => {
    await context.addInitScript(
      ([key, value]) => {
        if (localStorage.getItem(key) === null) localStorage.setItem(key, value);
      },
      [PREFS, JSON.stringify({ version: 1, places: [home], selectedId: home.id })] as const,
    );
    const page = await context.newPage();
    await page.goto(origin + "/locations");
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    const requests: string[] = [];
    page.on("request", (r) => {
      if (r.url().includes("/weather/v000903/coord/")) requests.push(new URL(r.url()).pathname);
    });
    const started = Date.now();
    await page.goto(origin + "/loc?lat=37.5&lon=127.1");
    await expect(page).toHaveURL(`${origin}/weather/${home.id}/hourly`);
    await expect(page.getByRole("heading", { name: home.name })).toBeVisible();
    expect(Date.now() - started).toBeLessThan(5000);
    await page.waitForTimeout(500);
    expect(requests).toEqual(["/weather/v000903/coord/37.5,127.1"]);
  });
});

test("CODEX-3285-24 with an older worker in control, a view tab on an s_ link arrival opens the saved place at p_…", async ({
  browser,
}) => {
  await withOlderWorker(browser, async (origin, context) => {
    await context.addInitScript(
      ([key, value]) => {
        if (localStorage.getItem(key) === null) localStorage.setItem(key, value);
      },
      [PREFS, JSON.stringify({ version: 1, places: [home], selectedId: home.id })] as const,
    );
    const page = await context.newPage();
    await page.goto(origin + "/locations");
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    const segment = await segmentFor(page, home);
    await page.goto(`${origin}/weather/${segment}/hourly?from=link`);
    await expect(page.getByRole("heading", { name: home.name })).toBeVisible();
    // The older worker cannot answer s_ addresses, so the next view opens the place's p_… address as a new document,
    // without router state: the stored place with exactly that coordinate ID is still the one shown.
    await page.getByRole("button", { name: "일별", exact: true }).click();
    await expect(page).toHaveURL(`${origin}/weather/${home.id}/daily?from=link`);
    await expect(page.getByRole("heading", { name: home.name })).toBeVisible();
    await expect(page.getByText("공유한 지역을 찾을 수 없습니다")).toHaveCount(0);
  });
});

test("CODEX-3285-28 an imported place with a catalog ID 0.03° from the city opens its own point; the city's link opens the city", async ({
  page,
}) => {
  // Within 0.04° of Seoul but not at its point: stored under its coordinate ID, so links name one point each.
  await seed(page, [{ ...seoul, name: "Imported", lat: 37.597, lon: 126.978 }], "seoul");
  const requests: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("/weather/v000903/coord/")) requests.push(new URL(r.url()).pathname);
  });
  // A shared link (from=link) and a direct /loc visit both open the matched point.
  for (const search of ["lat=37.597&lon=126.978&from=link", "lat=37.597&lon=126.978"]) {
    requests.length = 0;
    await page.goto(`/loc?${search}`);
    await expect(page).toHaveURL(/\/weather\/s_[a-z2-7]{13}\/hourly(\?from=link)?$/);
    await expect(page.getByRole("heading", { name: "Imported" })).toBeVisible();
    await expect.poll(() => requests).toEqual(["/weather/v000903/coord/37.597,126.978"]);
    // CODEX-3285-38: the visit never passes through the p_ address, as a document or in-document.
    expect((await visited(page)).filter((a) => a.startsWith("/weather/p_"))).toEqual([]);
  }
  expect(await savedIds(page)).toEqual(["p_37.597_126.978"]);
  // The city's own point opens the catalog city.
  requests.length = 0;
  await page.goto("/loc?lat=37.567&lon=126.978&from=link");
  await expect(page).toHaveURL(/\/weather\/seoul\/hourly\?from=link$/);
  await expect.poll(() => requests).toEqual(["/weather/v000903/coord/37.567,126.978"]);
});

test.describe("an English start, so the language file can be delayed", () => {
  // No service worker, so the language file always comes over the network the test can hold.
  test.use({ locale: "en-US", serviceWorkers: "block" });
  test("CODEX-3285-29 a tab whose start overlaps a clear in another tab uses the salt stored when it renders", async ({
    page,
    context,
  }) => {
    await page.goto("/settings");
    const before = (await saltOf(page))!;
    // The second tab reads the salt, then waits for its language file.
    const other = await context.newPage();
    let requested!: () => void;
    const languageRequested = new Promise<void>((r) => (requested = r));
    let release!: () => void;
    const released = new Promise<void>((r) => (release = r));
    await other.route(/\/assets\/en-[^/]+\.js$/, async (route) => {
      requested();
      await released;
      await route.continue();
    });
    void other.goto("/loc?lat=1.5&lon=2.5&name=later", { waitUntil: "commit" });
    await languageRequested;
    // Meanwhile the first tab clears the data: the salt is removed and created again.
    await page.getByRole("button", { name: "Delete TodayWeather data in this browser" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Confirm", exact: true }).click();
    await expect.poll(() => saltOf(page)).not.toBe(before);
    await expect.poll(() => saltOf(page)).not.toBeNull();
    release();
    // The second tab saves a place; its address uses the salt stored now, so it resolves after a restart.
    await other.getByRole("button", { name: "Add to favorites" }).click();
    await expect(other).toHaveURL(/\/weather\/s_[a-z2-7]{13}\/hourly$/);
    const stored = (await saltOf(other))!;
    expect(stored).not.toBe(before);
    expect(new URL(other.url()).pathname.split("/")[2]).toBe(`s_${addressKey(stored, { id: "p_1.5_2.5" })}`);
    await other.reload();
    await expect(other.getByRole("heading", { name: "later" })).toBeVisible();
    await other.close();
  });
});

test("CODEX-3285-31 without Web Locks a salt stored in advance is never used, also after a storage event", async ({
  page,
  context,
}) => {
  await seed(page, [home], home.id);
  await context.addInitScript(
    ([key, value]) => {
      Object.defineProperty(Navigator.prototype, "locks", { get: () => undefined, configurable: true });
      if (localStorage.getItem(key) === null) localStorage.setItem(key, value);
    },
    [SALT, "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8"] as const,
  );
  // Record the link of the first render, before any later change could correct it.
  await page.addInitScript(() => {
    new MutationObserver((_, observer) => {
      const link = document.querySelector<HTMLAnchorElement>('a[href^="/notifications/"]');
      if (!link) return;
      (window as any).__firstHref = link.getAttribute("href");
      observer.disconnect();
    }).observe(document, { childList: true, subtree: true });
  });
  await page.goto("/locations");
  const link = page.getByRole("link", { name: `${home.name} 알림 안내` });
  await expect(link).toHaveAttribute("href", `/notifications/${home.id}`);
  expect(await page.evaluate(() => (window as any).__firstHref)).toBe(`/notifications/${home.id}`);
  // Another tab replaces the salt: still no s_ address.
  const other = await context.newPage();
  await other.goto("/settings");
  await other.evaluate(
    ([key, value]) => localStorage.setItem(key, value),
    [SALT, "ZGVmZ2hpamtsbW5vcHFyc3R1dnd4eXp7fH1-f4CBgoM"] as const,
  );
  await page.waitForTimeout(300);
  await expect(link).toHaveAttribute("href", `/notifications/${home.id}`);
  await page.goto(`/weather/s_${addressKey("ZGVmZ2hpamtsbW5vcHFyc3R1dnd4eXp7fH1-f4CBgoM", home)}/hourly`);
  await expect(page.getByText("먼저 지역을 선택해 주세요")).toBeVisible();
  await other.close();
});

test("CODEX-3285-32 a stored p_ ID that names another point is replaced; only a matching p_ ID opens from a link", async ({
  page,
}) => {
  await seed(page, [{ ...home, id: "p_0_0", name: "Mismatch", lat: 44, lon: 21 }, home], "p_0_0");
  await page.goto("/locations");
  expect(await savedIds(page)).toEqual(["p_44_21", home.id]);
  // The address says 0,0: no stored place is at that point, so the link arrival shows nothing.
  await page.goto("/weather/p_0_0/hourly?from=link");
  await expect(page.getByText("공유한 지역을 찾을 수 없습니다")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Mismatch" })).toHaveCount(0);
  // A stored p_ ID at its own point still opens (and moves to its s_ address).
  await page.goto(`/weather/${home.id}/hourly?from=link`);
  await expect(page).toHaveURL(/\/weather\/s_[a-z2-7]{13}\/hourly\?from=link$/);
  await expect(page.getByRole("heading", { name: home.name })).toBeVisible();
});

test.describe("a fresh document with a controlling worker names saved places by s_ at once", () => {
  const point = "/weather/v000903/coord/37.5,127.1";
  async function controlled(page: Page, places: object[]) {
    await seed(page, places, (places[0] as { id: string }).id);
    await page.goto("/locations");
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    await page.evaluate(() => sessionStorage.setItem("__loads", "[]"));
    const requests: string[] = [];
    page.on("request", (r) => {
      if (r.url().includes("/weather/v000903/coord/")) requests.push(new URL(r.url()).pathname);
    });
    return requests;
  }

  test("a /loc landing on a saved coordinate place loads two documents and requests the weather once", async ({
    page,
  }) => {
    const requests = await controlled(page, [home]);
    await page.goto("/loc?lat=37.5&lon=127.1");
    await expect(page).toHaveURL(/\/weather\/s_[a-z2-7]{13}\/hourly$/);
    await expect(page.locator(".temperature")).toBeVisible();
    await page.waitForTimeout(500);
    expect(await loads(page)).toEqual(["/loc?lat=37.5&lon=127.1", `/weather/${segmentOf(page)}/hourly`]);
    expect((await visited(page)).filter((a) => a.startsWith("/weather/p_"))).toEqual([]);
    expect(requests).toEqual([point]);
  });

  test("app start at / with a selected current-location entry opens s_ in one document and requests once", async ({
    page,
  }) => {
    const requests = await controlled(page, [{ ...home, current: true }]);
    await page.goto("/");
    await expect(page).toHaveURL(/\/weather\/s_[a-z2-7]{13}\/hourly$/);
    expect(segmentOf(page)).toBe(await segmentFor(page, { id: home.id, current: true }));
    await expect(page.locator(".temperature")).toBeVisible();
    await page.waitForTimeout(500);
    expect(await loads(page)).toEqual(["/"]);
    expect(requests).toEqual([point]);
  });

  test("#3426 initial service worker claim never flashes p_ links or detours a click at controllerchange", async ({
    page,
  }) => {
    await seed(page, [home], home.id);
    await page.addInitScript(() => {
      const seenHrefs: string[] = [];
      (window as any).__seenNotifHrefs = seenHrefs;
      const record = () => {
        for (const a of document.querySelectorAll<HTMLAnchorElement>('a[href*="/notifications/"]')) {
          const href = a.getAttribute("href");
          if (href && !seenHrefs.includes(href)) seenHrefs.push(href);
        }
      };
      const observer = new MutationObserver(record);
      const start = () => {
        if (!document.documentElement) return;
        observer.observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ["href"] });
        record();
      };
      if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true });
      else start();
      navigator.serviceWorker?.addEventListener(
        "controllerchange",
        () => {
          record();
          // Click on the next animation frame so React has had a turn to commit any controllerchange state update (#3426).
          requestAnimationFrame(() => {
            record();
            document.querySelector<HTMLElement>(".location-card-main")?.click();
          });
        },
        { once: true },
      );
    });
    await page.goto("/locations");
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    const segment = await segmentFor(page, home);
    await expect(page).toHaveURL(new RegExp(`/weather/${segment}/hourly$`));
    expect(await loads(page)).toEqual(["/locations"]);
    expect((await visited(page)).filter((a) => a.includes("/p_"))).toEqual([]);
    const seen = await page.evaluate(() => (window as any).__seenNotifHrefs as string[]);
    expect(seen.filter((h) => h.includes("/p_"))).toEqual([]);
    expect(seen).toContain(`/notifications/${segment}`);
  });
});

test.describe("a fake controlling worker, so the test decides when and whether it answers", () => {
  // No real worker, so the fake controller below is the only one the page sees.
  test.use({ serviceWorkers: "block" });
  /** Worker A answers PLACE_KEYS (at once, or when the test calls `__answer`); worker B never answers. */
  async function fakeWorkers(context: import("@playwright/test").BrowserContext, holdAnswer: boolean) {
    await context.addInitScript((hold) => {
      const w = window as any;
      const make = (name: string) => ({
        name,
        postMessage(data: { type?: string }, ports?: MessagePort[]) {
          if (data?.type !== "PLACE_KEYS") return;
          w.__asked = [...(w.__asked ?? []), name];
          if (name !== "A") return;
          if (hold) w.__answer = () => ports?.[0]?.postMessage(true);
          else ports?.[0]?.postMessage(true);
        },
      });
      w.__workers = { A: make("A"), B: make("B") };
      w.__current = w.__workers.A;
      Object.defineProperty(ServiceWorkerContainer.prototype, "controller", {
        configurable: true,
        get: () => w.__current,
      });
    }, holdAnswer);
  }

  test.describe("an English start, so the language file can be held", () => {
    test.use({ locale: "en-US" });
    test("CODEX-3285-35 a worker change after the start's answer and before the first render gets no s_ address", async ({
      page,
      context,
    }) => {
      await seed(page, [home], home.id);
      await fakeWorkers(context, false);
      let requested!: () => void;
      const languageRequested = new Promise<void>((r) => (requested = r));
      let release!: () => void;
      const released = new Promise<void>((r) => (release = r));
      await page.route(/\/assets\/en-[^/]+\.js$/, async (route) => {
        requested();
        await released;
        await route.continue();
      });
      void page.goto("/loc?lat=37.5&lon=127.1", { waitUntil: "commit" });
      await languageRequested;
      // A has answered; now B takes control while the start still waits for the language.
      await expect.poll(() => page.evaluate(() => (window as any).__asked)).toEqual(["A"]);
      await page.evaluate(() => {
        const w = window as any;
        w.__current = w.__workers.B;
        navigator.serviceWorker.dispatchEvent(new Event("controllerchange"));
      });
      release();
      await expect(page).toHaveURL(/\/weather\/p_37\.5_127\.1\/hourly$/);
      await expect(page.getByRole("heading", { name: home.name })).toBeVisible();
      // B never answers: no s_ address at any point, also after its check runs out.
      await page.waitForTimeout(2000);
      expect((await visited(page)).filter((a) => a.includes("/s_"))).toEqual([]);
      await expect(page).toHaveURL(/\/weather\/p_37\.5_127\.1\/hourly$/);
    });
  });

  test("CODEX-3285-36 a salt replaced in another tab while the start waits for the worker is the one used", async ({
    page,
    context,
  }) => {
    const OLD = "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8";
    const NEW = "ZGVmZ2hpamtsbW5vcHFyc3R1dnd4eXp7fH1-f4CBgoM";
    await seed(page, [home], home.id);
    await context.addInitScript(
      ([key, value]) => {
        if (localStorage.getItem(key) === null) localStorage.setItem(key, value);
      },
      [SALT, OLD] as const,
    );
    await fakeWorkers(context, true);
    const other = await context.newPage();
    await other.goto("/help");
    // Every document navigation the page starts, also one a later navigation overtakes before it commits.
    const navigations: string[] = [];
    page.on("request", (r) => {
      if (r.isNavigationRequest() && r.frame() === page.mainFrame()) navigations.push(new URL(r.url()).pathname);
    });
    void page.goto("/loc?lat=37.5&lon=127.1", { waitUntil: "commit" });
    // The start has asked A and waits for its answer (at most 300 ms).
    await page.waitForFunction(() => typeof (window as any).__answer === "function", undefined, { polling: "raf" });
    await other.evaluate(([key, value]) => localStorage.setItem(key, value), [SALT, NEW] as const);
    await page.evaluate(() => (window as any).__answer());
    await expect(page).toHaveURL(new RegExp(`/weather/s_${addressKey(NEW, home)}/hourly$`));
    await expect(page.getByRole("heading", { name: home.name })).toBeVisible();
    expect((await visited(page)).filter((a) => a.includes(addressKey(OLD, home)))).toEqual([]);
    // No attempt to open the place at an address of the replaced salt, and no detour through p_.
    expect(navigations).toEqual(["/loc", `/weather/s_${addressKey(NEW, home)}/hourly`]);
    await other.close();
  });
});
