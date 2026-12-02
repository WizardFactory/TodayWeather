import { readFileSync } from "node:fs";
import { test, expect } from "./fixtures";
import type { Page } from "@playwright/test";

// #3277 WA-3: coordinate-free addresses for saved coordinate places and the clean-document rule (spec AD-1 to AD-14).
// A "document marker" is a random value stored on `window`: it survives in-document navigation and is gone after a
// document load, so each test can tell the two apart.

const PREFS = "tw.web.v1.preferences";
const KEYS = "tw.web.v1.place-keys";
const KEY_ADDRESS = /^s_[a-z0-9]{8,}$/;

const home = { id: "p_37.5_127.1", name: "우리 동네", lat: 37.5, lon: 127.1, address: "", country: "KR" };
const work = { id: "p_35.2_129.1", name: "회사", lat: 35.2, lon: 129.1, address: "", country: "KR" };

/** Seed the preferences once per test (a later reload or a second tab keeps what the app stored). */
async function seed(page: Page, places: object[], selectedId: string | null = null) {
  await page.context().addInitScript(
    ([key, value]) => {
      if (localStorage.getItem(key) === null) localStorage.setItem(key, value);
    },
    [PREFS, JSON.stringify({ version: 1, places, selectedId })] as const,
  );
}
const keysRecord = (page: Page) =>
  page.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? "null"), KEYS);
const savedIds = (page: Page) =>
  page.evaluate(
    (k) => (JSON.parse(localStorage.getItem(k) ?? "{}").places ?? []).map((p: { id: string }) => p.id),
    PREFS,
  );
async function mark(page: Page) {
  return page.evaluate(() => ((window as any).__document = Math.random().toString(36)));
}
const marker = (page: Page) => page.evaluate(() => (window as any).__document as string | undefined);
const segmentOf = (page: Page) => new URL(page.url()).pathname.split("/")[2];

test("AD-5 AD-2 saved coordinate places get keys before the first render and open at s_<key>", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.addInitScript(() => Object.defineProperty(navigator, "share", { value: undefined }));
  await seed(page, [home, { ...work, current: true }], home.id);
  await page.goto("/locations");
  // AD-5: one key per saved coordinate place, in their own record; place IDs unchanged.
  const record = await keysRecord(page);
  expect(Object.keys(record.places)).toEqual([home.id]);
  expect(record.current).toMatch(/^[a-z0-9]{8,}$/);
  expect(await savedIds(page)).toEqual([home.id, work.id]);
  expect(await page.evaluate((k) => localStorage.getItem(k), PREFS)).not.toContain(record.current);
  // AD-2: list, view tabs, air link, pollutant, notifications: all at s_<key>, all in one clean document.
  const doc = await mark(page);
  await page.locator(".location-card-main").filter({ hasText: home.name }).click();
  await expect(page).toHaveURL(new RegExp(`/weather/s_${record.places[home.id]}/hourly$`));
  await page.getByRole("button", { name: "일별", exact: true }).click();
  await expect(page).toHaveURL(/\/weather\/s_[a-z0-9]+\/daily$/);
  await page.getByRole("button", { name: "미세먼지", exact: true }).click();
  await expect(page).toHaveURL(/\/air\/s_[a-z0-9]+$/);
  await page.getByRole("radio", { name: /미세먼지/ }).filter({ hasText: /^미세먼지/ }).click();
  await expect(page).toHaveURL(/\/air\/s_[a-z0-9]+\?pollutant=pm10$/);
  // AD-7: sharing builds the link from the stored place, never from the key.
  await page.getByRole("button", { name: "지역 공유" }).click();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toBe("https://link.todayweather.ai/loc?lat=37.5&lon=127.1&name=%EC%9A%B0%EB%A6%AC%20%EB%8F%99%EB%84%A4&view=air&pollutant=pm10");
  await page.getByRole("link", { name: "지역 알림 안내" }).click();
  await expect(page).toHaveURL(new RegExp(`/notifications/s_${record.places[home.id]}$`));
  await page.getByRole("link", { name: "날씨 보기" }).click();
  await expect(page).toHaveURL(new RegExp(`/weather/s_${record.places[home.id]}/hourly$`));
  // The current-location entry is addressed by its own key.
  await page.goto("/locations");
  await expect(
    page.getByRole("link", { name: `${work.name} 알림 안내` }),
  ).toHaveAttribute("href", `/notifications/s_${record.current}`);
  expect(await marker(page)).toBeUndefined();
  void doc;
});

test("AD-9 in-document moves stay within one kind; the sidebar keeps the clean document", async ({ page }) => {
  await seed(page, [home], home.id);
  await page.goto("/locations");
  const doc = await mark(page);
  await page.locator(".location-card-main").filter({ hasText: home.name }).click();
  await expect(page).toHaveURL(/\/weather\/s_[a-z0-9]+\/hourly$/);
  await page.getByRole("button", { name: "일별", exact: true }).click();
  await page.goBack();
  await expect(page).toHaveURL(/\/weather\/s_[a-z0-9]+\/hourly$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/locations$/);
  await page.goForward();
  await expect(page).toHaveURL(/\/weather\/s_[a-z0-9]+\/hourly$/);
  expect(await marker(page)).toBe(doc);
  // Not clean to not clean: a preview's view tabs stay in the preview's document.
  await page.goto("/loc?lat=1&lon=1&name=preview");
  const previewDoc = await mark(page);
  await page.getByRole("button", { name: "일별", exact: true }).click();
  await expect(page).toHaveURL(/\/loc\?.*view=daily/);
  expect(await marker(page)).toBe(previewDoc);
});

test("AD-3 an old p_… address of a saved place moves to s_<key> by replacing the document", async ({ page }) => {
  await seed(page, [home], home.id);
  await page.goto(`/weather/${home.id}/daily`);
  await expect(page).toHaveURL(/\/weather\/s_[a-z0-9]{8,}\/daily$/);
  await expect(page.getByRole("heading", { name: home.name })).toBeVisible();
  const segment = segmentOf(page);
  await page.goto(`/air/${home.id}?pollutant=pm25`);
  await expect(page).toHaveURL(new RegExp(`/air/${segment}\\?pollutant=pm25$`));
  // Replaced, not added: Back skips the old address.
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`/weather/${segment}/daily$`));
  // An old link-arrival address keeps from=link, and the s_<key> address shows the saved place.
  await page.goto(`/weather/${home.id}/overview?from=link`);
  await expect(page).toHaveURL(new RegExp(`/weather/${segment}/overview\\?from=link$`));
  await expect(page.getByRole("heading", { name: home.name })).toBeVisible();
});

test("AD-3 a /loc link landing on a saved place keeps the view, pollutant and from=link", async ({ page }) => {
  await seed(page, [home], home.id);
  await page.goto("/locations");
  await page.goto("/loc?lat=37.503&lon=127.098&view=air&pollutant=o3&from=link");
  await expect(page).toHaveURL(/\/air\/s_[a-z0-9]{8,}\?pollutant=o3&from=link$/);
  // The address names the saved place: the screen shows it although the arrival came from a link.
  await expect(page.getByRole("heading", { name: home.name })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/locations$/);
});

test("AD-3 a saved preview replaces the preview document", async ({ page }) => {
  await page.goto("/locations");
  await page.goto("/loc?lat=1.25&lon=2.5&name=%EB%AF%B8%EB%A6%AC%EB%B3%B4%EA%B8%B0&view=daily&from=link");
  const doc = await mark(page);
  await page.getByRole("button", { name: "즐겨찾기 추가" }).click();
  await expect(page).toHaveURL(/\/weather\/s_[a-z0-9]{8,}\/daily\?from=link$/);
  await expect(page.getByRole("heading", { name: "미리보기" })).toBeVisible();
  expect(await marker(page)).not.toBe(doc);
  expect((await keysRecord(page)).places).toEqual({ "p_1.25_2.5": segmentOf(page).slice(2) });
  await page.goBack();
  await expect(page).toHaveURL(/\/locations$/);
});

test("AD-4 AD-8 unsaved coordinate addresses stay; an unknown key shows the unknown-place state", async ({ page }) => {
  await page.goto("/weather/p_9.5_9.5/hourly");
  await expect(page.getByRole("heading", { name: "선택한 지역" })).toBeVisible();
  await expect(page).toHaveURL(/\/weather\/p_9\.5_9\.5\/hourly$/);
  await page.goto("/weather/s_unknownkey1/hourly?from=link");
  await expect(page.getByText("먼저 지역을 선택해 주세요")).toBeVisible();
  await expect(page.getByRole("link", { name: "앱에서 보기" })).toHaveCount(0);
  await page.goto("/air/s_unknownkey1");
  await expect(page.getByText("먼저 지역을 선택해 주세요")).toBeVisible();
});

test("AD-9 an address with something extra loads a clean document on the next move", async ({ page }) => {
  await seed(page, [{ id: "seoul", name: "서울", lat: 37.567, lon: 126.978, address: "", country: "KR" }], "seoul");
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/settings?center=37.55%2C126.98");
  const doc = await mark(page);
  await page.locator(".sidebar").getByRole("link", { name: "날씨", exact: true }).click();
  await expect(page).toHaveURL(/\/weather\/seoul\/hourly$/);
  await expect(page.getByRole("heading", { name: "서울" })).toBeVisible();
  expect(await marker(page)).not.toBe(doc);
  // That document is clean: moving on stays in it.
  const clean = await mark(page);
  await page.locator(".sidebar").getByRole("link", { name: "관심지역", exact: true }).click();
  await expect(page).toHaveURL(/\/locations$/);
  expect(await marker(page)).toBe(clean);
});

test("AD-9 a clean document loads a not-clean address as a new document, and Back and Forward cross documents", async ({
  page,
}) => {
  // 30 saved places: an address-search result is shown without saving, at its coordinate address.
  const places = Array.from({ length: 30 }, (_, i) => ({
    id: `x${i}`,
    name: `장소 ${i}`,
    lat: 10 + i,
    lon: 10,
    address: "",
    country: "KR",
  }));
  await seed(page, places, "x0");
  await page.goto("/locations");
  const clean = await mark(page);
  await page.getByLabel("지역 검색").fill("중구");
  await page.getByLabel("지역 검색").press("Enter");
  await expect(page).toHaveURL(/\/weather\/p_37\.567_126\.978\/hourly$/);
  await expect(page.getByRole("heading", { name: "서울" })).toBeVisible();
  expect(await marker(page)).not.toBe(clean);
  const unclean = await mark(page);
  await page.goBack();
  await expect(page).toHaveURL(/\/locations$/);
  await expect(page.getByRole("heading", { name: "관심지역", exact: true })).toBeVisible();
  expect(await marker(page)).not.toBe(unclean);
  await page.goForward();
  await expect(page).toHaveURL(/\/weather\/p_37\.567_126\.978\/hourly$/);
  expect(await marker(page)).not.toBe(clean);
});

test("AD-13 a fragment typed into a clean document's address loads it as a new document", async ({ page }) => {
  await page.goto("/weather/seoul/hourly");
  await expect(page.getByRole("heading", { name: "서울" })).toBeVisible();
  const doc = await mark(page);
  // Same as typing "#lat=37.55" after the address: the browser changes only the fragment of the open document.
  await page.evaluate(() => {
    location.hash = "lat=37.55";
  });
  await expect(page).toHaveURL(/\/weather\/seoul\/hourly#lat=37\.55$/);
  await expect.poll(() => marker(page).catch(() => doc)).toBeUndefined();
  await expect(page.getByRole("heading", { name: "서울" })).toBeVisible();
  // In a document that is not clean, the fragment changes nothing.
  const unclean = await mark(page);
  await page.evaluate(() => {
    location.hash = "x";
  });
  await expect(page).toHaveURL(/#x$/);
  await page.waitForTimeout(300);
  expect(await marker(page)).toBe(unclean);
});

test("AD-12 two tabs starting together end with one key", async ({ page, context }) => {
  await seed(page, [home]);
  const other = await context.newPage();
  await Promise.all([page.goto("/locations"), other.goto("/locations")]);
  const record = await keysRecord(page);
  expect(Object.keys(record.places)).toEqual([home.id]);
  const href = `/notifications/s_${record.places[home.id]}`;
  for (const tab of [page, other])
    await expect(tab.getByRole("link", { name: `${home.name} 알림 안내` })).toHaveAttribute("href", href);
  await other.close();
});

test("AD-12 AD-8 a place deleted in one tab while the other shows its address", async ({ page, context }) => {
  await seed(page, [home, work], home.id);
  await page.goto(`/weather/${home.id}/hourly`);
  await expect(page).toHaveURL(/\/weather\/s_[a-z0-9]{8,}\/hourly$/);
  await expect(page.getByRole("heading", { name: home.name })).toBeVisible();
  const other = await context.newPage();
  await other.goto("/locations");
  await other.getByRole("button", { name: `${home.name} 삭제` }).click();
  await expect(page.getByText("먼저 지역을 선택해 주세요")).toBeVisible();
  await expect.poll(async () => Object.keys((await keysRecord(page)).places)).toEqual([work.id]);
  await other.close();
});

test("AD-12 an issue in one tab overlapping a delete in the other leaves one consistent record", async ({
  page,
  context,
}) => {
  await seed(page, [home, work], home.id);
  await page.goto("/loc?lat=3.5&lon=4.5&name=new");
  const other = await context.newPage();
  await other.goto("/locations");
  const before = await keysRecord(page);
  await Promise.all([
    page.getByRole("button", { name: "즐겨찾기 추가" }).click(),
    other.getByRole("button", { name: `${home.name} 삭제` }).click(),
  ]);
  await expect(page).toHaveURL(/\/weather\/s_[a-z0-9]{8,}\/hourly$/);
  await expect.poll(async () => Object.keys((await keysRecord(page)).places).includes("p_3.5_4.5")).toBe(true);
  const after = await keysRecord(page);
  // The other place's key is untouched and every key is unique.
  expect(after.places[work.id]).toBe(before.places[work.id]);
  const values = Object.values(after.places) as string[];
  expect(new Set(values).size).toBe(values.length);
  // After the next start, every key belongs to a saved place and every saved coordinate place has one.
  await other.reload();
  await expect(other.getByRole("heading", { name: "관심지역", exact: true })).toBeVisible();
  const ids = await savedIds(other);
  expect(Object.keys((await keysRecord(other)).places).sort()).toEqual(
    ids.filter((id: string) => id.startsWith("p_")).sort(),
  );
  await other.close();
});

test("AD-12 a tab starting while another saves does not remove the key being saved", async ({ page, context }) => {
  await page.goto("/locations");
  // This tab holds the keys lock as a save does: key written first, preferences after a pause.
  await page.evaluate(
    ([keys, prefs]) =>
      new Promise<void>((acquired) => {
        void navigator.locks.request(keys, async () => {
          localStorage.setItem(keys, JSON.stringify({ version: 1, places: { "p_4.5_5.5": "savingkey001" } }));
          acquired();
          await new Promise<void>((finish) => ((window as any).__finishSave = finish));
          localStorage.setItem(
            prefs,
            JSON.stringify({
              version: 1,
              places: [{ id: "p_4.5_5.5", name: "저장 중", lat: 4.5, lon: 5.5, address: "", country: "KR" }],
              selectedId: "p_4.5_5.5",
            }),
          );
        });
      }),
    [KEYS, PREFS],
  );
  const other = await context.newPage();
  await other.goto("/locations", { waitUntil: "commit" });
  // The starting tab waits for the lock before its first render.
  await other.waitForTimeout(500);
  await expect(other.locator(".location-card")).toHaveCount(0);
  await page.evaluate(() => (window as any).__finishSave());
  await expect(other.getByRole("link", { name: "저장 중 알림 안내" })).toHaveAttribute(
    "href",
    "/notifications/s_savingkey001",
  );
  expect((await keysRecord(other)).places).toEqual({ "p_4.5_5.5": "savingkey001" });
  await other.close();
});

for (const failing of [KEYS, PREFS])
  test(`AD-14 a preview save whose ${failing === KEYS ? "key" : "preferences"} write fails stays unsaved after a reload; a later save succeeds`, async ({
    page,
  }) => {
    await page.goto("/locations");
    await page.goto("/loc?lat=0.5&lon=0.25&name=%EC%A0%80%EC%9E%A5&view=daily");
    const save = page.getByRole("button", { name: "즐겨찾기 추가" });
    await expect(save).toBeVisible();
    await page.evaluate((key) => {
      const set = Storage.prototype.setItem;
      Storage.prototype.setItem = function (k: string, v: string) {
        if (k === key) throw new DOMException("full", "QuotaExceededError");
        return set.call(this, k, v);
      };
    }, failing);
    await save.click();
    await expect(page.getByText("브라우저 저장소를 사용할 수 없어")).toBeVisible();
    await expect(page).toHaveURL(/\/loc\?/);
    expect(await savedIds(page)).toEqual([]);
    const orphan = await keysRecord(page);
    expect(orphan?.places ?? {}).toEqual(failing === KEYS ? {} : { "p_0.5_0.25": expect.any(String) });
    // Reload: still a preview, nothing saved; an orphan key is removed at the start.
    await page.reload();
    await expect(save).toBeVisible();
    expect(await savedIds(page)).toEqual([]);
    expect((await keysRecord(page))?.places ?? {}).toEqual({});
    // A later save succeeds and lands on the s_<key> address (AD-3); re-entry finds it.
    await save.click();
    await expect(page).toHaveURL(/\/weather\/s_[a-z0-9]{8,}\/daily$/);
    const segment = segmentOf(page);
    await expect(page.getByRole("heading", { name: "저장", exact: true })).toBeVisible();
    await page.goto("/loc?lat=0.5&lon=0.25&view=daily");
    await expect(page).toHaveURL(new RegExp(`/weather/${segment}/daily$`));
  });

test("AD-7 AD-11 the backup has no keys, an import issues new ones, and clearing removes the record", async ({
  page,
}) => {
  await seed(page, [home], home.id);
  await page.goto("/settings");
  const record = await keysRecord(page);
  const key = record.places[home.id];
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "내보내기" }).click();
  const backup = readFileSync(await (await download).path(), "utf8");
  expect(JSON.parse(backup).places.map((p: { id: string }) => p.id)).toEqual([home.id]);
  expect(backup).not.toContain(key);
  expect(backup).not.toMatch(/s_[a-z0-9]{8,}/);
  // Import a coordinate place this browser has not saved: it receives a new key.
  await page.locator('input[type="file"]').setInputFiles({
    name: "backup.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ version: 1, places: [home, work] })),
  });
  await page.getByRole("dialog").getByRole("button", { name: "확인", exact: true }).click();
  await expect(page.locator(".toast")).toContainText("가져왔습니다");
  const imported = await keysRecord(page);
  expect(imported.places[home.id]).toBe(key);
  expect(imported.places[work.id]).toMatch(/^[a-z0-9]{8,}$/);
  expect(imported.places[work.id]).not.toBe(key);
  // Clearing the browser data removes the whole record.
  await page.getByRole("button", { name: /데이터 삭제/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: "확인", exact: true }).click();
  await expect.poll(() => keysRecord(page)).toBeNull();
  void KEY_ADDRESS;
});
