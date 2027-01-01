import type { PageProvider } from "../build.ts";
import { cityIndexPage } from "../templates/city-index.ts";
import { cityAddress, cityPage } from "./page.ts";
import { cities as cityList, releasePolicy, siteRequest, type City, type SitePolicy } from "./policy.ts";
import type { CityView } from "./weather.ts";

/**
 * City pages and the index of every language in the list. A city without a view
 * has neither a page nor a link, and an index without a city is still built.
 * `policy` is the one the views were decided with: each page names its request.
 */
export function cityProvider(
  cities: readonly City[], views: ReadonlyMap<string, CityView>, policy: SitePolicy = releasePolicy,
): PageProvider {
  return () => {
    const shown = cities.flatMap((city) => {
      const view = views.get(city.slug);
      return view ? [{ city, view }] : [];
    });
    const links = shown.map(({ city }) => ({ name: city.name, address: cityAddress(city) }));
    const languages = new Set(cities.map(({ language }) => language));
    return [
      ...[...languages].map((language) => cityIndexPage(language, links)),
      ...shown.map(({ city, view }) => cityPage(siteRequest(city, policy), view)),
    ];
  };
}

/**
 * The city indexes of the source build. It has no answer, so every index has its empty text and there is no city page.
 * A publisher passes the views of its run to `cityProvider` instead.
 */
export const cityProviders: readonly PageProvider[] = [cityProvider(cityList, new Map())];
