# City weather pages

This folder turns one weather answer per city into a static page. The 62 cities
are in [`../cities.json`](../cities.json): each has one page, in its own
language, and there are no translations of it. Nothing here opens a connection or
writes a file on its own: the caller passes the transport, the clock and the
stored answers in.

| File | What it does |
| --- | --- |
| [`policy.ts`](policy.ts) | City list, recorded permissions, the request of a city and what identifies it, failure reasons |
| [`fetch.ts`](fetch.ts) | Requests cities, four at a time |
| [`time.ts`](time.ts) | Local wall times as instants in the city's time zone |
| [`answer.ts`](answer.ts) | Checks an answer against its request and permissions, and chooses between it, a stored one and none |
| [`weather.ts`](weather.ts) | The weather values a page may print, and the copy that may be stored |
| [`page.ts`](page.ts), [`format.ts`](format.ts) | The page and its texts, in the city's language and country formats |
| [`provider.ts`](provider.ts) | City pages and city indexes for `buildSite` |

## A run

1. `siteRequest(city, policy)` gives the coordinates, regional units and air
   source. `@todayweather/core/weather-request` builds the URL, for this site and
   for the WebApp. The site always adds `airProvider`; the WebApp never does.
2. `fetchAnswers(requests, { transport })` gives an answer or a failure for each
   city. A city has 15 seconds in total. Only a missing answer or HTTP 502 is
   tried again, once, after a second. A redirect is a failure.
3. `decideCity(...)` accepts the answer, falls back to a stored one, or fails.
   A city's problem never affects another city.
4. `cityProvider(cities, views)` gives the pages. A city without a view has
   neither a page nor a link from its index.

The outcome is `accepted`, `stored` (the stored answer is shown), `absent` (the
answer is older than the published page, and nothing newer is stored) or
`failed`. The publisher ([`../publish.ts`](../publish.ts)) runs these steps every hour
and decides what happens to the published page
([hourly publication](../../../docs/architecture/landing-site.md#hourly-publication)).

The `<main>` of a city page carries `data-request`, the digest of what identifies its
request (`requestDigest`). The next run compares it with the present request. If they
differ, the time of the old page doesn't hold back the new one. A new field in
`requestIdentity`, or another order of its fields, changes every digest.

`checkTree` holds each city page against its manifest entry and permission: one
valid weather time equal to `lastmod`, a declared air source, no air under
`none`, and the exact credit, link and notices under a permitted source. Pass
the permissions as `airGrants` and the digests of the requests as `cityRequests`.

## Rules for the data

- The time of a page is the observation time of its weather, with the city's
  UTC offset. An answer without a time, or from the future, is refused.
- The hourly table covers 24 hours from that time, both ends included. The
  daily table starts on the date of that time.
- A missing value is left out. No dash, zero or guess stands in for it.
- An answer that names a location must name the requested point, rounded to
  three decimals like the gateway does. Any other point, or an incomplete one,
  is refused (`location`). An answer without a location cannot be checked this
  way and is accepted.
- Only the values listed in `weather.ts` leave an answer. Its text is never
  printed or stored. The sky word is the WebApp's (`condition.*`), chosen by the
  icon name and, for now, the weather code. One word is the site's own: the WebApp
  calls `sun_bigcloud` partly cloudy, but the server means mostly cloudy, so the
  page prints `cityMostlyCloudy`. Haze has no word, so the page shows the sky of
  the icon. With neither known, the word is left out.
- The server draws a sun, a moon or a cloud even when it does not know the KMA sky.
  Such an icon counts only beside a `sky` of 1 to 4. Without one, the page keeps
  rain, snow and lightning, and for now also the phenomena of the weather code and
  the codes 1 and 2 of a dry observation. At the same hour, a known sky of
  `shortest` replaces the one of `short`; an unknown one does not. An overseas
  answer does not mark an unknown cloud cover, so the page can still call it clear.
- Only KMA answers have two forecasts to merge by hour. An overseas row keeps its
  own sky, also when the clock goes back and two rows have the same local time.
  Both rows then show the first of the two instants. A local time that a clock
  change skips has no instant, and its row is left out.

### Overseas zeroes

The server writes 0 for some overseas values that its source left out: cloud cover,
humidity, wind, and the chance and amount of rain. For cloud cover, both a missing
value and a real 0 become the same internal marker and then a clear sky. This holds
for the current weather, the hours and the days, and nothing else in the answer tells
the two apart. The page prints such a value as it comes. It does not treat every zero
as missing, because a clear sky and a dry hour are ordinary weather. Telling them
apart needs a change in the server, outside this folder.

A dry overseas row has no amount, so the page prints one only on rows that have it.

## Rules for the page

- The credit names the source of the weather. An overseas page prints Visual
  Crossing's own English sentence with its link, and the source in the page's language.
- Every page says that TodayWeather is not a government service. A page of an
  overseas city also says that it shows no official weather warnings.
- The link opens the city in the WebApp: `/place/<id>` for the cities of its
  own list, or `/loc` with the coordinates and the name for the others.
- Numbers, dates and hours follow the city's country. Weekdays and AM/PM are the
  words of the language alone, as in the WebApp.
- The tables fit a 320px screen in every language, with short column headings and
  smaller type below 352px. A number stays on one line with its unit.

## Permissions

`releasePolicy` has no permission: every city asks for `none`, no page shows
air quality and nothing is stored. A permission needs a recorded decision of the
source's owner. Add it to the policy with its credit, link, notices and end, and
raise `version`.

- **Air:** a page shows PM10 and PM2.5 only when the answer names the permitted
  source for its selection, its observation and each value, with a valid time
  and valid values. The credit, link and notices always come from a valid
  permission, never from the answer. Otherwise the page is weather only, and the
  outcome has a `fault`. The server gives no grade for a named source, so the
  page prints none.
- **Storage:** `storedWeather` gives a copy of the weather, never of the air, and
  only under a permission for the weather source. The copy is used until the
  permission ends or `maxHours` pass, for the same request only. `maxHours` must
  be a finite number above zero.

## Checks

`npm run test:site` runs the tests in [`tests/`](tests). They use synthetic
answers; [`provenance.json`](tests/fixtures/provenance.json) names their source.
The fixtures prove no permission. `npm run build:site` has no answer, so it
builds the seven empty city indexes and no city page.

To look at the pages, write the whole site with synthetic weather to a folder
outside the repository or under `reports/`:

```sh
node --import tsx landing/site/cities/tests/render.ts <output-folder>
```

Never publish that folder. No check here contacts the weather service. Don't start
`npm run publish:site` by hand either: only the build project does.
