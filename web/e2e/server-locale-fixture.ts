import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { load, logger } = require("../../server/test/offline/harness.js");
const { resolve } = require("../../server/lib/i18n/locale.js");
// Stub the controller's unrelated dependencies. The pure formatter and
// catalog below are shipped server code; no server or collector is started.
const Controller = load(
  "controllers/controllerTown24h.js",
  {
    "../controllers/controllerTown": function () {},
    async: {},
    request: {},
    "../lib/kmaRankedSummary": {},
    "../lib/kmaObservedWeather": {},
    "./controller.weather.desc": {},
    "../lib/kmaTimeLib": {},
    "../lib/kmaPrecipitation": {},
    "../lib/history/observations": {},
    "../lib/unitConverter": {},
    "../lib/aqi.converter": {},
    "../controllers/kecoController": {},
    "../controllers/airkorea.hourly.forecast.controller": {},
    "../controllers/kaq.hourly.forecast.controller": {},
    "../controllers/kma.specialweather.controller": {},
    "../lib/AQI/airFallback": {},
    "../config/config": {},
  },
  { log: logger([]) },
);

export function serverAirSummary(header: string | undefined): string {
  const localeInfo = resolve(header);
  const catalog: Record<string, string> = require(
    `../../server/locales/${localeInfo.catalog}.json`,
  );
  return new Controller().makeSummaryAir(
    {
      arpltn: {
        o3Grade: 4,
        o3Value: 0.125,
        o3Index: 130,
        o3Str: catalog.LOC_UNHEALTHY,
      },
    },
    {},
    { localeInfo, __: (key: string) => catalog[key] },
  );
}
