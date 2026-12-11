/**
 * #3277 BC-1 and EL-9 for the ad-free build (the default test project). The page fixture of `./fixtures` also fails
 * any test of this suite whose pages request an ad host.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PLACES } from "@todayweather/core";
import { test, expect } from "./fixtures";
import { DIST } from "./artifact";
import { readDocument } from "../../scripts/web-csp.mjs";

test("BC-1 EL-9: the ad-free build has no ad script, slot or ad element on any page, and says so in release.json", async ({
  page,
}) => {
  expect(JSON.parse(readFileSync(join(DIST, "release.json"), "utf8")).ads).toBe(false);
  expect(readDocument(readFileSync(join(DIST, "index.html"), "utf8")).kind).toBe("ad-free");
  const seoul = PLACES.find((p) => p.id === "seoul")!;
  await page.addInitScript((value) => {
    if (localStorage.getItem("tw.web.v1.preferences") === null)
      localStorage.setItem("tw.web.v1.preferences", value);
  }, JSON.stringify({ version: 1, places: [seoul], selectedId: "seoul" }));
  await page.setViewportSize({ width: 1280, height: 3000 });
  for (const path of [
    "/weather/seoul/hourly",
    "/weather/seoul/daily",
    "/weather/seoul/overview",
    "/air/seoul",
    "/locations",
    "/settings",
    "/nation/weather",
    "/warnings",
    "/help",
  ]) {
    await page.goto(path);
    await expect(page.locator("main h1").first(), path).toBeVisible();
    await page.waitForTimeout(200);
    await expect(page.locator(".ad-slot, ins.adsbygoogle"), path).toHaveCount(0);
    expect(
      await page.evaluate(() => [...document.scripts].map((s) => s.src).filter((s) => s && !s.startsWith(location.origin))),
      path,
    ).toEqual([]);
  }
});
