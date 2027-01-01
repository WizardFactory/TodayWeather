import { PLACES, type Weather } from "@todayweather/core";
import type { Catalog } from "../catalogs/ko.ts";
import { catalogs } from "../catalogs/index.ts";
import { sitePages } from "../content/index.ts";
import { sourceUrls } from "../content/sources.ts";
import type { WebCatalog } from "../content/types.ts";
import type { PageEntry } from "../manifest.ts";
import { escapeHtml as escape } from "../templates/escape.ts";
import { amountText, fill, formatsFor, type Formats } from "./format.ts";
import { requestDigest, type City, type SiteRequest } from "./policy.ts";
import type { CityView, CurrentAir, Current, PublicWeather, Row, Sky, Values } from "./weather.ts";

interface Texts {
  catalog: Catalog;
  web: WebCatalog;
  formats: Formats;
}

const snowNames = { KMA: "metric.snowDepth", VC: "metric.snowfall" } as const satisfies Record<Weather["source"], keyof WebCatalog>;

/**
 * The credit follows the source of the answer. Visual Crossing's is the exact English text that the WebApp links
 * (web/src/Weather.tsx). The WebApp's name for the source says "overseas", which is wrong on the page of a city there.
 */
export const credits: Record<Weather["source"], (web: WebCatalog) => string> = {
  KMA: (web) => `<a href="${escape(sourceUrls.kma)}">${escape(web["weather.source.kma"])}</a>`,
  VC: (web) => `<a lang="en" href="${escape(sourceUrls.visualCrossing)}">Weather Data Provided by Visual Crossing</a>`
    + `<p>${escape(web["nav.weather"])} · Visual Crossing</p>`,
};

export const cityAddress = ({ language, slug }: City): string => `/${language}/weather/${slug}/`;
export const cityTitle = ({ language, name }: City): string => fill(catalogs[language].cityTitle, { name });

/** The two link forms of the WebApp's share function (specs/deeplink.md). */
export function appLink({ slug, name, lat, lon }: Pick<City, "slug" | "name" | "lat" | "lon">): string {
  if (PLACES.some(({ id }) => id === slug)) return `https://link.todayweather.ai/place/${slug}`;
  const point = [lat, lon].map((value) => Math.round(value * 1000) / 1000);
  return `https://link.todayweather.ai/loc?lat=${point[0]}&lon=${point[1]}&name=${encodeURIComponent(name)}`;
}

const skyText = (sky: Sky, { catalog, web }: Texts): string =>
  sky === "mostly-cloudy" ? catalog.cityMostlyCloudy : web[`condition.${sky}`];

/** The sentence and rounding of the WebApp's hero card. */
function comparison({ current, yesterday, units }: PublicWeather, { web, formats }: Texts): string | undefined {
  if (yesterday === undefined) return undefined;
  const difference = current.temperature - yesterday;
  const delta = formats.number(Math.abs(difference), units.temperatureUnit === "F" ? 0 : 1);
  if (delta === formats.number(0)) return web["weather.yesterday.same"];
  return fill(web[difference > 0 ? "weather.yesterday.warmer" : "weather.yesterday.colder"], { delta });
}

const temperature = (value: number, unit: string, { formats }: Texts) => `${formats.number(value, unit === "F" ? 0 : 1)}°`;

function currentValues(current: Current, { units, source }: PublicWeather, texts: Texts): (readonly [string, string])[] {
  const { web, formats } = texts;
  const { feelsLike, humidity, wind, windDirection, rain, snow } = current;
  const values: (readonly [string, string])[] = [];
  if (feelsLike !== undefined) {
    values.push([web["metric.feelsLike"], temperature(feelsLike, units.temperatureUnit, texts) + units.temperatureUnit]);
  }
  if (humidity !== undefined) values.push([web["metric.humidity"], `${formats.number(humidity)}%`]);
  if (wind !== undefined) {
    const direction = windDirection ? `${web[`wind.${windDirection}`]} ` : "";
    values.push([web["metric.wind"], `${direction}${formats.number(wind, 1)} ${units.windSpeedUnit}`]);
  }
  if (rain) values.push([web["metric.precipitation"], amountText(rain, units.precipitationUnit, web, formats)]);
  if (snow && snow.value > 0) values.push([web[snowNames[source]], amountText(snow, units.precipitationUnit, web, formats)]);
  return values;
}

function nowSection(weather: PublicWeather, texts: Texts): string {
  const { web } = texts;
  const { current, units } = weather;
  const sky = current.sky && skyText(current.sky, texts);
  const sentence = comparison(weather, texts);
  const values = currentValues(current, weather, texts).map(([name, value]) =>
    `        <div><dt>${escape(name)}</dt><dd>${escape(value)}</dd></div>`);
  return [
    '    <section class="city-now">',
    `      <h2>${escape(web["weather.now"])}</h2>`,
    `      <p class="city-temperature"><strong>${escape(temperature(current.temperature, units.temperatureUnit, texts) + units.temperatureUnit)}</strong>${sky ? ` ${escape(sky)}` : ""}</p>`,
    ...(sentence ? [`      <p class="city-comparison">${escape(sentence)}</p>`] : []),
    ...(values.length ? ['      <dl class="city-values">', ...values, "      </dl>"] : []),
    "    </section>",
  ].join("\n");
}

interface Column {
  name: string;
  cell(row: Values): string[];
}

/** The text of a table cell, with a number and its unit, such as "1.2 mm" or "3 h", on one line. */
const cellText = (text: string) => escape(text.replace(/(\d) (?=\p{L})/gu, "$1\u00a0"));

/** The text of a row's date or hour. A browser would also break "09-23" at its hyphen. */
const timeCell = (text: string) =>
  text.split(" ").map((part) => part.includes("-") ? `<span>${escape(part)}</span>` : escape(part)).join(" ");

/** A table whose columns and cells are left out or empty where the answer has no value. */
function table(rows: readonly Row[], first: string, columns: readonly Column[], timeOf: (row: Row) => string, dayOf?: (row: Row) => string): string {
  const used = columns.filter(({ cell }) => rows.some((row) => cell(row).length));
  const headings = [first, ...used.map(({ name }) => name)].map((name) => `<th scope="col">${escape(name)}</th>`).join("");
  const groups = new Map<string, string[]>();
  for (const row of rows) {
    const cells = used.map(({ cell }) => `<td>${cell(row).map((text) => `<span>${cellText(text)}</span>`).join(" ")}</td>`).join("");
    const day = dayOf?.(row) ?? "";
    groups.set(day, [...(groups.get(day) ?? []),
      `          <tr><th scope="row"><time datetime="${escape(row.at)}">${timeCell(timeOf(row))}</time></th>${cells}</tr>`]);
  }
  const bodies = [...groups].map(([day, lines]) => [
    "        <tbody>",
    ...(day ? [`          <tr class="city-day"><th colspan="${used.length + 1}" scope="rowgroup">${escape(day)}</th></tr>`] : []),
    ...lines,
    "        </tbody>",
  ].join("\n"));
  return `      <table class="city-table">\n        <thead><tr>${headings}</tr></thead>\n${bodies.join("\n")}\n      </table>`;
}

function forecasts({ hourly, daily, units, source }: PublicWeather, texts: Texts): string[] {
  const { catalog, web, formats } = texts;
  const degrees = (name: string, key: "temperature" | "low" | "high"): Column => ({
    name: `${name} (°${units.temperatureUnit})`,
    cell: ({ [key]: value }) => value === undefined ? [] : [temperature(value, units.temperatureUnit, texts)],
  });
  const sky: Column = { name: web["nav.weather"], cell: (row) => row.sky ? [skyText(row.sky, texts)] : [] };
  const precipitation: Column = {
    name: catalog.cityPrecipitation,
    cell: ({ rainProbability, rain, snow }) => [
      ...(rainProbability === undefined ? [] : [`${formats.number(rainProbability)}%`]),
      ...(rain ? [amountText(rain, units.precipitationUnit, web, formats)] : []),
      ...(snow && snow.value > 0 ? [`${web[snowNames[source]]} ${amountText(snow, units.precipitationUnit, web, formats)}`] : []),
    ],
  };
  const section = (name: string, title: string, content: string) =>
    `    <section class="city-${name}">\n      <h2>${escape(title)}</h2>\n${content}\n    </section>`;
  return [
    ...(hourly.length ? [section("hourly", web["weather.hourly.title"], table(
      hourly, web["chart.col.time"],
      [sky, degrees(catalog.cityTemperature, "temperature"), precipitation],
      ({ at }) => formats.hour(at).replaceAll(" ", "\u00a0"), ({ at }) => formats.date(at),
    ))] : []),
    ...(daily.length ? [section("daily", web["daily.title"], table(
      daily, catalog.cityDate,
      [sky, degrees(catalog.cityLow, "low"), degrees(catalog.cityHigh, "high"), precipitation],
      ({ at }) => formats.date(at),
    ))] : []),
  ];
}

/** The tree check compares the marks of this section with `data-air-source` and the permission. */
function airSection(air: CurrentAir, timeText: (at: string) => string, { catalog, web, formats }: Texts): string {
  const particles = [["pm10", "PM10"], ["pm25", "PM2.5"]] as const;
  const values = particles.flatMap(([code, name]) => {
    const value = air[code];
    return value === undefined ? [] : [
      `        <div><dt>${escape(`${web[`pollutant.${code}`]} (${name})`)}</dt><dd data-air-value>${escape(`${formats.number(value, 1)} µg/m³`)}</dd></div>`,
    ];
  });
  return [
    `    <section class="city-air" data-air-section="${escape(air.source)}">`,
    `      <h2>${escape(web["weather.air.title"])}</h2>`,
    '      <dl class="city-values">', ...values, "      </dl>",
    `      <p>${escape(catalog.cityObserved)} <time data-air-time datetime="${escape(air.observedAt)}">${escape(timeText(air.observedAt))}</time></p>`,
    `      <p><a data-air-credit href="${escape(air.sourceUrl)}">${escape(air.credit)}</a></p>`,
    ...air.notices.map((notice) => `      <p data-air-notice>${escape(notice)}</p>`),
    "    </section>",
  ].join("\n");
}

export function cityPage(request: SiteRequest, { weather, air }: CityView): PageEntry {
  const { city } = request;
  const { language, country, name } = city;
  return {
    address: cityAddress(city),
    kind: "city",
    language,
    title: cityTitle(city),
    description: fill(catalogs[language].cityDescription, { name }),
    lastmod: weather.observedAt,
    main: { airSource: air?.source ?? "none", request: requestDigest(request) },
    body: ({ catalog }) => {
      const { web } = sitePages[language];
      const formats = formatsFor(language, country);
      const texts: Texts = { catalog, web, formats };
      const zone = web[country === "KR" ? "time.kst" : "time.local"];
      const timeText = (at: string) => `${formats.date(at)} ${formats.hour(at)} ${zone}`;
      const overseas = country !== "KR" || weather.source === "VC";
      return [
        `    <h1>${escape(cityTitle(city))}</h1>`,
        `    <p class="city-observed">${escape(catalog.cityObserved)} <time data-weather datetime="${escape(weather.observedAt)}">${escape(timeText(weather.observedAt))}</time></p>`,
        nowSection(weather, texts),
        ...forecasts(weather, texts),
        ...(air ? [airSection(air, timeText, texts)] : []),
        `    <p class="city-app-link"><a href="${escape(appLink(city))}">${escape(fill(catalog.cityAppLink, { name }))}</a></p>`,
        '    <section class="city-sources">',
        `      <h2>${escape(catalog.sourcesHeading)}</h2>`,
        `      <ul class="source-list"><li>${credits[weather.source](web)}</li></ul>`,
        `      <p>${escape(catalog.cityNotice)}</p>`,
        ...(overseas ? [`      <p>${escape(catalog.cityNoWarnings)}</p>`] : []),
        "    </section>",
        `    <p class="guide-back"><a href="/${language}/weather/">${escape(catalog.sectionWeather)}</a></p>`,
      ].join("\n");
    },
  };
}
