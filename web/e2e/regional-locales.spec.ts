import { serverAirSummary } from "./server-locale-fixture";
import { test, expect, legacyApiPath } from "./fixtures";
import demo from "../src/demo/weather.json" with { type: "json" };

const api = "https://todayweather.wizardfactory.net";
const paris = api + "/weather/v000903/coord/48.857,2.352";
const now = "2026-04-15T10:00:00Z";

const rows = [
  [
    "ko-KR",
    "바람 지도",
    "현지 공식 기상특보",
    "시간별 예보 항목",
    "바람·돌풍",
    "대기질 상세",
    "기상특보",
    "공식 출처",
    "닫기",
  ],
  [
    "en-US",
    "Wind map",
    "Official warnings",
    "Hourly metrics",
    "Wind & Gusts",
    "Air details",
    "Weather warning",
    "Official source",
    "Close",
  ],
  [
    "ja-JP",
    "風の地図",
    "気象機関の警報・注意報",
    "時間別予報の項目",
    "風と突風",
    "大気質の詳細",
    "公式の気象警報",
    "公式情報源",
    "閉じる",
  ],
  [
    "fr-FR",
    "Carte des vents",
    "Alertes météo officielles",
    "Indicateurs horaires",
    "Vent et rafales",
    "Détails sur la qualité de l’air",
    "Alerte météo officielle",
    "Source officielle",
    "Fermer",
  ],
  [
    "es-ES",
    "Mapa del viento",
    "Avisos meteorológicos oficiales",
    "Indicadores por hora",
    "Viento y rachas",
    "Detalles de la calidad del aire",
    "Aviso meteorológico oficial",
    "Fuente oficial",
    "Cerrar",
  ],
  [
    "de-DE",
    "Windkarte",
    "Amtliche Wetterwarnungen",
    "Stündliche Messgrößen",
    "Wind und Böen",
    "Details zur Luftqualität",
    "Amtliche Wetterwarnung",
    "Offizielle Quelle",
    "Schließen",
  ],
  [
    "pt-BR",
    "Mapa de ventos",
    "Alertas meteorológicos oficiais",
    "Indicadores por hora",
    "Vento e rajadas",
    "Detalhes da qualidade do ar",
    "Alerta meteorológico oficial",
    "Fonte oficial",
    "Fechar",
  ],
] as const;

for (const [
  locale,
  windMap,
  official,
  metric,
  wind,
  air,
  warning,
  source,
  close,
] of rows) {
  test.describe(locale, () => {
    test.use({ locale, viewport: { width: 1280, height: 900 } });
    const localized = expect.configure({ soft: true, timeout: 1500 });
    test("INT-2613-01 localizes regional visible and accessible names", async ({
      page,
    }) => {
      await page.clock.install({ time: now });
      let warningActive = false;
      const warningRequests: { language: string; queryKeys: string[] }[] = [];
      await page.route(legacyApiPath(new URL(paris).pathname + "/warnings"), (route) => {
        warningRequests.push({
          language: route.request().headers()["accept-language"],
          queryKeys: [...new URL(route.request().url()).searchParams.keys()].sort(),
        });
        return route.fulfill({
          json: {
            location: { lat: 48.857, lon: 2.352, country: "FR" },
            checkedAt: now,
            sources: [
              {
                issuer: "meteo-france",
                state: "current",
                asOf: now,
                freshUntil: "2026-04-15T12:00:00Z",
              },
            ],
            warnings: warningActive
              ? [
                  {
                    id: "wind",
                    issuer: "meteo-france",
                    event: "Vent violent",
                    headline: "Vent fort à Paris",
                    description: "Évitez les déplacements.",
                    severity: "Orange",
                    effectiveAt: now,
                    expiresAt: "2026-04-15T12:00:00Z",
                    sourceUrl: "https://vigilance.meteofrance.fr/",
                  },
                ]
              : [],
          },
        });
      });
      await page.route(paris + "?*", (route) =>
        route.fulfill({
          json: parisWeather(route.request().url(), "Fixture air summary"),
        }),
      );
      await page.goto("/weather/p_48.857_2.352/hourly");
      await expect(page.locator(".temperature")).toBeVisible();
      const windLink = page.getByRole("link", { name: windMap, exact: true });
      const tablist = page.getByRole("tablist", { name: metric });
      await localized(windLink).toHaveAttribute(
        "href",
        /earth\.nullschool\.net/,
      );
      await localized(
        page.locator("main").getByRole("link", { name: official, exact: true }),
      ).toBeVisible();
      if (locale !== "ko-KR")
        await localized(
          page
            .locator(".sidebar")
            .getByRole("link", { name: official, exact: true }),
        ).toBeVisible();
      await localized(tablist).toBeVisible();
      const windTab = tablist.getByRole("tab", { name: wind, exact: true });
      await localized(windTab).toBeVisible();
      if (await windTab.count()) {
        await windTab.click();
        await expect(
          page.getByRole("tabpanel", { name: wind, exact: true }),
        ).toBeVisible();
        await windTab.press("ArrowLeft");
      }
      if (locale !== "ko-KR") {
        await page.locator(".air-summary button").press("Enter");
        const dialog = page.getByRole("dialog");
        await localized(dialog).toHaveAccessibleName(air);
        await localized(
          dialog.getByRole("button", { name: close, exact: true }),
        ).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(page.locator(".air-summary button")).toBeFocused();
      }
      warningActive = true;
      await page.reload();
      const banner = page.getByRole("button", { name: /Vent violent/ });
      await banner.click();
      expect(warningRequests.at(-1)).toEqual({
        language: locale,
        queryKeys: ["distanceUnit", "precipitationUnit", "pressureUnit", "temperatureUnit", "windSpeedUnit"],
      });
      const warningDialog = page.getByRole("dialog");
      await localized(warningDialog).toHaveAccessibleName(warning);
      await localized(
        warningDialog.getByRole("link", { name: source, exact: true }),
      ).toBeVisible();
      await expect(warningDialog).toContainText("Évitez les déplacements.");
      await expect(warningDialog).toContainText("Orange");
    });
  });
}

function parisWeather(requestUrl: string, summaryAir: string) {
  const row = {
    ...demo.thisTime[1],
    date: "20260415",
    time: 12,
    summaryAir,
    t1h: 12.5,
    wsd: 3,
    visibility: 12.5,
  };
  return {
    ...demo,
    name: "Paris",
    country: "FR",
    location: { lat: 48.857, long: 2.352 },
    timezone: { timezoneId: "Europe/Paris" },
    units: {
      ...demo.units,
      ...Object.fromEntries(new URL(requestUrl).searchParams),
    },
    thisTime: [row, row],
    airInfoList: [],
    hourly: [{ ...row, time: 13 }],
    hourlyDetails: [{ at: "2026-04-15T11:00:00Z", windMps: 3, windGustMps: 5 }],
  };
}

const transport = [
  { tags: ["es-MX"], tag: "es-MX", prose: "O3 0.125 Mala", local: "12.5" },
  { tags: ["es-ES"], tag: "es-ES", prose: "O3 0,125 Mala", local: "12,5" },
  {
    tags: ["de-CH"],
    tag: "de-CH",
    prose: "Ozon 0.125 Ungesund",
    local: "12.5",
  },
  { tags: ["fr-CA"], tag: "fr-CA", prose: "O3 0,125 Mauvaise", local: "12,5" },
  {
    tags: ["es-MX"],
    selection: "de",
    tag: "de-MX",
    prose: "Ozon 0,125 Ungesund",
    local: "12.5",
  },
  {
    tags: ["zh-TW", "es-MX"],
    tag: "es",
    prose: "O3 0,125 Mala",
    local: "12.5",
  },
  { tags: ["zh-CA"], tag: "en-CA", prose: "O3 0.125 Unhealthy", local: "12.5" },
  {
    tags: ["fr-CA"],
    selection: "es",
    tag: "es-CA",
    prose: "O3 0,125 Mala",
    local: "12,5",
  },
  { tags: ["en-MX"], tag: "en-MX", prose: "O3 0.125 Unhealthy", local: "12.5" },
  { tags: ["en-CL"], tag: "en-CL", prose: "O3 0.125 Unhealthy", local: "12.5" },
];
for (const { tags, selection, tag, prose, local } of transport) {
  test(`INT-2613-02 ${tags.join(", ")}${selection ? " with " + selection + " selected" : ""} sends ${tag} and renders server prose`, async ({
    page,
  }) => {
    await page.addInitScript(
      (tags) =>
        Object.defineProperty(navigator, "languages", { get: () => tags }),
      tags,
    );
    const headers: (string | undefined)[] = [];
    await page.route(paris + "?*", async (route) => {
      const header = (await route.request().allHeaders())["accept-language"];
      headers.push(header);
      await route.fulfill({
        json: parisWeather(route.request().url(), serverAirSummary(header)),
      });
    });
    if (selection) {
      await page.goto("/settings");
      await page
        .locator("select")
        .filter({ has: page.locator('option[value="de"]') })
        .selectOption(selection);
      await expect(page.locator("html")).toHaveAttribute("lang", selection);
    }
    await page.goto("/weather/p_48.857_2.352/hourly");
    await expect
      .soft(page.locator("html"))
      .toHaveAttribute("lang", tag.split("-")[0]);
    await expect.soft(page.locator(".details-panel")).toContainText(local);
    expect.soft(headers).toEqual([tag]);
    await page.locator(".air-summary button").click();
    await expect(
      page.getByRole("dialog").locator(".provider-air-summary"),
    ).toContainText(prose, { timeout: 2000 });
  });
}
