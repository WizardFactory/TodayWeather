import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { PLACES } from "@todayweather/core";
import vectors from "../../services/weather-assistant/fixtures/presentation-links.json" with { type: "json" };
import { test, expect } from "./fixtures";

const edge = runInNewContext(
  readFileSync(
    new URL("../../infra/deeplink/route-request.js", import.meta.url),
    "utf8",
  ) + "\nhandler",
);
const favorites = [
  {
    id: "tokyo",
    name: "도쿄",
    lat: 35.69,
    lon: 139.692,
    country: "JP",
    address: "Tokyo, Japan",
  },
];

for (const standalone of [false, true]) {
  test.describe(
    standalone
      ? "assistant preview in standalone PWA"
      : "assistant preview in desktop web",
    () => {
      test.use({
        viewport: standalone
          ? { width: 390, height: 844 }
          : { width: 1280, height: 800 },
      });

      test.beforeEach(async ({ page }) => {
        await page.addInitScript(
          ({ standalone, favorites }) => {
            if (standalone)
              Object.defineProperty(navigator, "standalone", { value: true });
            if (!localStorage.getItem("tw.web.v1.preferences")) {
              localStorage.setItem(
                "tw.web.v1.preferences",
                JSON.stringify({ version: 1, places: favorites }),
              );
            }
          },
          { standalone, favorites },
        );
        await page.context().route(
          (url) => url.origin !== "http://127.0.0.1:4174",
          (route) => route.abort(),
        );
      });

      for (const vector of vectors) {
        test(
          vector.name + " opens the requested preview on activation",
          async ({ page }) => {
            // Check the service's link fixture against the actual catalog used to render the web route.
            if (vector.target.slug) {
              const city = PLACES.find(({ id }) => id === vector.target.slug);
              expect(city).toMatchObject({
                lat: vector.target.lat,
                lon: vector.target.lon,
              });
            }
            await page.route(
              "https://link.todayweather.ai/**",
              async (route) => {
                const url = new URL(route.request().url());
                const result = edge({
                  request: {
                    uri: url.pathname,
                    method: route.request().method(),
                    querystring: Object.fromEntries(
                      [...url.searchParams].map(([key, value]) => [
                        key,
                        { value },
                      ]),
                    ),
                    headers: {},
                  },
                });
                expect(result.statusCode).toBe(302);
                const arrival = new URL(result.headers.location.value);
                expect(arrival.origin).toBe("https://app.todayweather.ai");
                expect(arrival.pathname + arrival.search).toBe(vector.arrival);
                await route.fulfill({
                  status: 302,
                  headers: {
                    location: "http://127.0.0.1:4174" + vector.arrival,
                  },
                });
              },
            );

            await page.route("**/assistant-preview-fixture", (route) =>
              route.fulfill({
                contentType: "text/html",
                body: `<main>Forecast available. <a href="${vector.url}">Weather details</a></main>`,
              }),
            );
            await page.goto("/assistant-preview-fixture");
            const link = page.getByRole("link", { name: "Weather details" });
            await expect(link).toHaveAttribute("href", vector.url);
            await expect(page).toHaveURL(/\/assistant-preview-fixture$/);
            await link.click();
            await expect(page).toHaveURL(
              new URL(vector.arrival, page.url()).href,
            );
            await expect(
              page.getByRole("heading", { name: vector.heading, exact: true }),
            ).toBeVisible();
            if (vector.tab) {
              await expect(
                page.getByRole("button", { name: vector.tab, exact: true }),
              ).toHaveAttribute("aria-pressed", "true");
            }
            if (vector.pollutantLabel) {
              await expect(
                page.getByRole("radio", { checked: true }),
              ).toContainText(vector.pollutantLabel);
            }
            const places = await page.evaluate(
              () =>
                JSON.parse(localStorage.getItem("tw.web.v1.preferences")!)
                  .places,
            );
            expect(places).toEqual(favorites);
            if (standalone)
              await expect(
                page.locator(".link-arrival, .app-qr-card"),
              ).toHaveCount(0);
            // Static messenger metadata is independent of the selected point or saved favorites.
            await expect(page.locator('meta[property="og:url"]')).toHaveCount(
              0,
            );
            await expect(
              page.locator('meta[property="og:title"]'),
            ).toHaveAttribute("content", "오늘날씨 · 어제와 비교하는 날씨");
          },
        );
      }

      test("an unknown public reference cannot match a saved favorite", async ({
        page,
      }) => {
        await page.goto("/weather/unknown-public-place/hourly?from=link");
        await expect(
          page.getByText("공유한 지역을 찾을 수 없습니다"),
        ).toBeVisible();
        await expect(
          page.getByRole("heading", { name: "도쿄", exact: true }),
        ).toHaveCount(0);
        const places = await page.evaluate(
          () =>
            JSON.parse(localStorage.getItem("tw.web.v1.preferences")!).places,
        );
        expect(places).toEqual(favorites);
      });
    },
  );
}
