import { catalogs } from "../catalogs/index.ts";
import type { Language, PageEntry } from "../manifest.ts";

interface CityLink {
  name: string;
  address: string;
}

export function cityIndexPage(language: Language, cities: readonly CityLink[], lastmod: string): PageEntry {
  const address = `/${language}/weather/`;
  const links = cities.filter((city) => city.address.startsWith(address));
  return {
    address,
    kind: "city-index",
    language,
    title: catalogs[language].sectionWeather,
    description: catalogs[language].cityIndexDescription,
    lastmod,
    body: ({ catalog, escape }) => {
      const heading = `    <h1>${escape(catalog.sectionWeather)}</h1>\n`;
      if (!links.length) return heading + `    <p>${escape(catalog.emptyCityIndex)}</p>`;
      const items = links.map((city) =>
        `      <li><a href="${escape(city.address)}">${escape(city.name)}</a></li>`,
      );
      return heading + `    <p>${escape(catalog.cityIndexDescription)}</p>
    <ul class="city-list">
${items.join("\n")}
    </ul>`;
    },
  };
}
